import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { collectPageErrors, startHarnessServer } from './lib/harness-server.mjs';

const extension = process.env.PENA_EXTENSION_DIR || fileURLToPath(new URL('../extension/', import.meta.url));
const source = readFileSync(join(extension, 'injected.js'), 'utf8');
const boot = '\tasync function boot() {';
assert.ok(source.includes(boot), 'Missing extension bootstrap');
const injected = source.replace(boot, boot + `
  window.selectionProbe = {
    items: () => _getDialogControlItemsForMode('tasks'),
    storage: () => typeof _dialogControlItemsKey === 'function' ? _dialogControlItemsKey('tasks') : 'pena.dialogControl.v1.tasks',
    save: items => _saveDialogControlItemsForMode('tasks', items),
    config: () => _dialogAutomationKey('tasks'),
    prime: (rows, age) => _mergeDialogTaskCatalogRows(rows, {
      scope: _getDialogTimeIdentityScopeKey(), readAt: Date.now() - age, revisions: new Map()
    }),
    audit: ids => {
      const scope = _getDialogTimeIdentityScopeKey();
      for (const id of ids) _dialogAutomationVerifiedTasks.get(scope + ':' + id).at -= _DIALOG_AUTOMATION_AUDIT_MS;
      _scheduleDialogAutomationRefresh(scope, 0);
    },
    open: _openDialogAutomation, schedule: _scheduleDialogAutomation,
    apply: () => _applyDialogAutomation('tasks', _getDialogControlItemsForMode('tasks'), null, null, true),
    tickets: () => _dialogAutomationTickets('tasks')
  };`);

// Install only the Bitrix fixture and observation hooks. The extension owns
// the proposals, controls, clocks for renewals and all writes to storage.
function setup(kind) {
  const p = window.selectionProbe, key = p.config();
  const rules = ['3', '5', '2'].map((value, i) => ({
    id: 'status-' + value, enabled: true, name: 'Status ' + value, match: 'all',
    folderId: 'folder:' + ['work', 'done', 'other'][i],
    conditions: [{field:'status', op:'eq', value}]
  }));
  const race = kind === 'race';
  // 650 pending moves and 50 other tasks already filed correctly.
  const rows = Array.from({length:race ? 700 : kind === 'large' ? 129 : 61}, (_, i) => ({
    id: String(930000 + i), chatId: String(940000 + i), title:'Same task title', status:i >= 650 ? '3' : '5', createdBy:'7',
    groupId:'1', responsibleId:'7', accomplices:[], auditors:[], priority:'1', deadline:'',
    changedDate:race ? undefined : new Date(Date.now()-60000).toISOString()
  }));
  const byId = new Map(rows.map(task => [task.id, task]));
  const affected = rows.slice(0, 11), affectedIds = new Set(affected.map(task => task.id));
  const pending = [], calls = [], counts = [], packets = [];
  let recovered = false;
  const original = BX.rest.callMethod.bind(BX.rest);
  if (race) {
    const originalBatch = BX24.callBatch.bind(BX24);
    BX24.callBatch = (jobs, callback, ...args) => {
      const pages = Object.entries(jobs);
      if (!pages.every(([, job]) => job.method === 'tasks.task.list' && Array.isArray(job.params.filter?.ID))) {
        return originalBatch(jobs, callback, ...args);
      }
      const ids = pages.flatMap(([, job]) => job.params.filter.ID.map(String));
      packets.push(ids);
      const send = () => callback(Object.fromEntries(pages.map(([key, job]) => {
        const tasks = job.params.filter.ID.map(id => ({...byId.get(String(id))}));
        return [key, {error:() => null, data:() => ({tasks})}];
      })));
      if (packets.length === 2) pending.push(send);
      else setTimeout(send, 15);
    };
  } else BX.rest.callBatch = BX24.callBatch = undefined;
  BX.rest.callMethod = (method, params, callback, ...args) => {
    const detail = method === 'tasks.task.get';
    const raw = detail ? [params.taskId] : method === 'tasks.task.list' && params.filter?.ID;
    if (!Array.isArray(raw) || !raw.every(id => byId.has(String(id)))) return original(method, params, callback, ...args);
    const ids = raw.map(String), slow = ids.some(id => affectedIds.has(id));
    if (race) packets.push(ids);
    const tasks = ids.map(id => ({...byId.get(id)}));
    const deny = slow && kind === 'denied' && !recovered;
    calls.push({ids, deny});
    const deliver = () => callback({
      error: () => deny ? {error:'ACCESS_DENIED'} : null,
      data: () => detail ? {task:tasks[0]} : {tasks}
    });
    if (slow && kind === 'delayed' && !recovered) pending.push(deliver);
    else setTimeout(deliver, 35);
  };

  localStorage.setItem(key, JSON.stringify({version:1, rules, excludedIds:[], autoAcceptTransfers:false}));
  p.save([
    ...rules.map(rule => ({id:rule.folderId, type:'folder', title:rule.name})),
    ...rows.map(task => ({id:'chat' + task.chatId, title:task.title, taskId:task.id,
      folderId:'folder:work', automationHandled:true}))
  ]);
  p.prime(affected, kind === 'delayed' ? 119000 : kind === 'denied' ? 3000 : 0);
  p.prime(rows.slice(11), 0);
  p.apply();
  p.open();
  if (kind === 'denied' || kind === 'healthy') p.schedule(0);

  const panel = document.querySelector('.pena-automation-tickets');
  const toolbar = () => panel.querySelector('.pena-automation-bulk');
  const actions = () => Array.from(toolbar().querySelectorAll('button'));
  const action = type => actions().find(b => (type === 'move' ? /подтверд|перенест/i : /исключени/i).test(b.textContent));
  const visible = el => !!el?.getClientRects().length;
  function click(el) {
    if (!visible(el) || el.disabled) throw new Error('Expected an enabled, visible review control: ' + el?.outerHTML);
    el.click();
  }
  function sample() {
    const text = toolbar()?.querySelector('[role=status]')?.textContent || '';
    const match = text.match(/(\d+)\s+из\s+(\d+)/);
    const value = visible(toolbar()) && match ? match[1] + '/' + match[2] : 'hidden';
    if (counts.at(-1) !== value) counts.push(value);
    return value;
  }
  window.reviewQA = {
    observe() {
      sample();
      new MutationObserver(sample).observe(panel, {subtree:true, childList:true, characterData:true, attributes:true, attributeFilter:['hidden']});
    },
    all() { click(toolbar().querySelector('input[type=checkbox]')); },
    pick(id) {
      const label = Array.from(panel.querySelectorAll('.pena-automation-ticket-heading'))
        .find(el => el.textContent.includes('№' + id));
      click(label?.querySelector('input[type=checkbox]'));
    },
    commit(type, changeLast = false) {
      const last = rows.at(-1);
      click(action(type));
      if (panel.getAttribute('aria-busy') !== 'true') throw new Error('The commit did not start');
      // Deliver a fresh Bitrix response in the same turn, after the selection
      // was captured but before the queued lock callback can start writing.
      if (changeLast) {
        last.status = '2';
        last.changedDate = new Date(Date.now()-1000).toISOString();
        p.prime([last], 0);
      }
    },
    recover() { recovered = true; pending.splice(0).forEach(deliver => deliver()); },
    audit() { p.audit(byId.keys()); },
    changeHeld() { byId.get(packets[1].at(-1)).status = '2'; },
    packets,
    pull(status) {
      rows[0].status = status;
      rows[0].changedDate = new Date(Date.now()-1000).toISOString();
      for (const fn of nativeCustomEventHandlers.get('onPullEvent-tasks') || []) {
        fn('task_update', {TASK_ID:rows[0].id, FIELDS_AFTER:{ID:rows[0].id, STATUS:status}});
      }
    },
    snapshot() {
      const stored = JSON.parse(localStorage.getItem(p.storage()) || '[]');
      const last = byId.get(packets[1]?.at(-1)) || rows.at(-1);
      const tickets = p.tickets();
      return {
        ...(race && {packetSizes:packets.map(ids => ids.length)}),
        count:sample(), counts:[...counts], held:pending.length, denied:calls.filter(c => c.deny).length,
        read:calls.length, requestedIds:[...new Set(calls.flatMap(c => c.ids))], move:!!action('move') && !action('move').disabled,
        exclude:!!action('exclude') && !action('exclude').disabled,
        checked:Array.from(panel.querySelectorAll('.pena-automation-ticket-heading input:checked'),
          input => input.closest('label').textContent.match(/№(\d+)/)?.[1]),
        moved:stored.filter(i => i.taskId && i.folderId !== 'folder:work').map(i => [i.id,i.folderId]),
        locked:JSON.parse(localStorage.getItem(key + '.locks') || '[]'),
        lastDestination:tickets.find(([id]) => id === 'chat' + last.chatId)?.[1].ticket.to,
        ticketCount:tickets.length,
        firstDestination:tickets.find(([id]) => id === 'chat940000')?.[1].ticket.to
      };
    }
  };
}

const server = await startHarnessServer();
const browser = await chromium.launch({headless:true});
const failures = [];
let ran = 0;
async function scenario(name, kind, test) {
  const bx = await browser.newPage();
  const errors = collectPageErrors(bx);
  const snapshot = () => bx.evaluate(() => reviewQA.snapshot());
  try {
    await bx.route('**/extension/injected.js*', route => route.fulfill({contentType:'application/javascript', body:injected}));
    await bx.goto(server.baseUrl + '/tests/native-consistency-harness.html?mode=tasks&nativeCatalog=1&passThrough=1&lazyNative=1&skipInitialMount=1' +
      (kind === 'race' ? '&skipTestOutput=1' : ''));
    await bx.waitForFunction(() => window.selectionProbe && window.nativeCustomEventHandlers.get('onPullEvent-tasks')?.length);
    await bx.clock.install();
    await bx.evaluate(setup, kind);
    await bx.getByRole('tab', {name:'Пересортировка', exact:true}).click({timeout:5000});
    await bx.evaluate(() => reviewQA.observe());
    assert.equal((await snapshot()).count, kind === 'race' ? '0/650' : kind === 'large' ? '0/129' : '0/61');
    await test(bx, snapshot);
    assert.deepEqual(errors, []);
    console.log('PASS', name);
  } catch (error) {
    const trace = await snapshot().catch(() => ({}));
    const failure = {name, message:error.message, errors, trace};
    failures.push(failure);
    const {requestedIds, ...summary} = trace;
    for (const field of ['checked','moved','locked']) {
      if (summary[field]?.length > 15) summary[field] = summary[field].length;
    }
    console.error('FAIL', JSON.stringify({...failure, trace: summary}));
  } finally {
    ran++;
    await bx.close();
  }
}

async function commit(bx, action, changeLast = false) {
  await bx.evaluate(({action, changeLast}) => reviewQA.commit(action, changeLast), {action, changeLast});
  // The simulated clock cannot advance native Web Locks.
  await bx.locator('.pena-automation-tickets:not([aria-busy="true"])').waitFor({state:'visible', timeout:5000});
}

async function expire(bx) {
  await bx.clock.runFor(1400);
  await bx.evaluate(() => selectionProbe.schedule(0));
  await bx.clock.runFor(300);
}
function stable(trace) {
  assert.ok(trace.counts.every(value => value.endsWith('/61')), 'Proposal total changed: ' + trace.counts.join(', '));
}
function blocked(trace) {
  assert.equal(trace.move, false, 'Pending choices must block confirmation');
  assert.equal(trace.exclude, false, 'Pending choices must block exclusion');
}

try {
  for (const kind of ['healthy','denied']) {
    await scenario('Unchanged tasks for 195 seconds: ' + kind, kind, async (bx, snapshot) => {
      await bx.clock.runFor(129000);
      const during = await snapshot();
      assert.ok(during.read > 1, 'Background renewal did not run');
      if (kind === 'denied') assert.ok(during.denied >= 2, 'Expected repeated access denials');
      await bx.evaluate(() => reviewQA.recover());
      await bx.clock.runFor(66000);
      const after = await snapshot();
      assert.deepEqual(after.counts, ['0/61']);
      assert.deepEqual(after.moved, []);
      assert.deepEqual(after.locked, []);
    });
  }

  await scenario('A selected task stays selected during repeated denials', 'denied', async (bx, snapshot) => {
    await bx.evaluate(() => reviewQA.pick(930000));
    await bx.clock.runFor(129000);
    const during = await snapshot();
    await bx.evaluate(() => reviewQA.recover());
    await bx.clock.runFor(66000);
    const after = await snapshot();
    assert.ok(during.denied >= 2);
    assert.equal(during.count, '1/61');
    blocked(during);
    assert.deepEqual(after.counts, ['0/61','1/61']);
    assert.deepEqual(after.checked, ['930000']);
    assert.ok(after.move && after.exclude);
    assert.deepEqual(after.moved, []);
    assert.deepEqual(after.locked, []);
  });

  await scenario('Fast Pull and manual selection then cancellation', 'fast', async (bx, snapshot) => {
    await bx.evaluate(() => reviewQA.pick(930000));
    const pending = await bx.evaluate(() => {reviewQA.pull('5'); return reviewQA.snapshot();});
    await bx.clock.runFor(1000);
    const restored = await snapshot();
    await bx.evaluate(() => reviewQA.pick(930000));
    const reset = await snapshot();
    assert.ok(restored.read > 0);
    assert.equal(pending.count, '1/61');
    blocked(pending);
    assert.equal(restored.count, '1/61');
    assert.equal(restored.move, true);
    assert.deepEqual(reset.counts, ['0/61','1/61','0/61']);
    assert.deepEqual(reset.checked, []);
  });

  await scenario('61 selected, 11 waiting: no partial move or exclusion', 'delayed', async (bx, snapshot) => {
    await bx.evaluate(() => reviewQA.all());
    await bx.evaluate(()=>document.fonts.ready);
    const rects=()=>bx.evaluate(()=>{
      const cards=document.querySelectorAll('.pena-automation-tickets .pena-automation-ticket');
      return [document.querySelector('.pena-automation-bulk'),cards[0],cards[11]].map(el=>{
        const r=el.getBoundingClientRect();
        return [r.x,r.y,r.width,r.height];
      });
    });
    const before=await rects();
    await expire(bx);
    await bx.clock.runFor(720);
    assert.deepEqual(await rects(),before,'Rechecking eleven rows moved a ready card');
    assert.equal(await bx.locator('.pena-automation-scroll progress').count(),0);
    assert.ok(await bx.locator('.pena-review-toast progress:visible').count()<=1);
    const during = await snapshot();
    assert.ok(during.held > 0);
    assert.equal(during.requestedIds.filter(id => +id < 930011).length, 11);
    blocked(during);
    assert.equal(during.count, '61/61');
    await bx.evaluate(() => reviewQA.recover());
    await bx.clock.runFor(1300);
    const after = await snapshot();
    assert.deepEqual(await rects(),before,'Finishing verification moved the selection toolbar or cards');
    stable(after);
    assert.equal(after.checked.length, 61);
    assert.ok(after.move && after.exclude);
    assert.deepEqual(after.moved, []);
    assert.deepEqual(after.locked, []);
  });

  for (const action of ['move','exclude']) {
    await scenario('Clear all during renewal, then ' + action + ' one', 'delayed', async (bx, snapshot) => {
      await bx.evaluate(() => reviewQA.all());
      await expire(bx);
      const during = await snapshot();
      assert.ok(during.held > 0);
      await bx.evaluate(() => reviewQA.all());
      const cleared = await snapshot();
      await bx.evaluate(() => reviewQA.pick(930044));
      const one = await snapshot();
      await bx.evaluate(() => reviewQA.recover());
      await bx.clock.runFor(1400);
      const restored = await snapshot();
      // Also exercise the real write path on the affected release, even when the count drifted.
      await commit(bx, action);
      const after = await snapshot();
      assert.deepEqual(after.moved, action === 'move' ? [['chat940044','folder:done']] : []);
      assert.deepEqual(after.locked, action === 'exclude' ? ['chat940044'] : []);
      assert.equal(cleared.count, '0/61');
      assert.equal(one.count, '1/61');
      assert.deepEqual(restored.checked, ['930044']);
      stable(restored);
      assert.deepEqual(restored.counts, ['0/61','61/61','0/61','1/61']);
    });
  }

  for (const action of ['move', 'exclude']) {
    await scenario('Changed last task aborts all 129 decisions: ' + action, 'large', async (bx, snapshot) => {
      await bx.evaluate(() => reviewQA.all());
      const selected = await snapshot();
      assert.equal(selected.count, '129/129');
      assert.equal(selected.checked.at(-1), '930128');
      assert.equal(selected.lastDestination, 'folder:done');
      await commit(bx, action, true);
      const after = await snapshot();
      assert.equal(after.lastDestination, 'folder:other');
      assert.equal(after.moved.length, 0, 'Earlier rows were moved despite a conflict');
      assert.equal(after.locked.length, 0, 'Earlier rows were excluded despite a conflict');
      assert.equal(after.ticketCount, 129);
    });
  }

  await scenario('Fresh selection of 129 can commit in full', 'large', async (bx, snapshot) => {
    await bx.evaluate(() => reviewQA.all());
    await commit(bx, 'move');
    const after = await snapshot();
    assert.equal(after.moved.length, 129);
    assert.equal(new Set(after.moved.map(([id]) => id)).size, 129);
    assert.ok(after.moved.every(([, folder]) => folder === 'folder:done'));
    assert.equal(after.ticketCount, 0);
  });

  for (const changed of [false, true]) {
    const name = changed ? 'A change in the held packet cancels all 650 moves' : 'One click moves 650 tasks during a background audit';
    await scenario(name, 'race', async (bx, snapshot) => {
      const selected = Array.from({length:650}, (_, i) => String(930000 + i));
      const others = Array.from({length:50}, (_, i) => String(930650 + i));
      await bx.evaluate(() => { reviewQA.all(); reviewQA.commit('move'); });
      await bx.waitForFunction(() => reviewQA.packets.length >= 2, null, {timeout:5000});
      // Make every task due only after the second decision request has started.
      // The second response stays gated regardless of host or CI load.
      await bx.evaluate(() => reviewQA.audit());
      await bx.clock.runFor(1150);
      const during = await snapshot();
      const packets = await bx.evaluate(() => reviewQA.packets);
      assert.deepEqual(during.packetSizes.slice(0, 2), [350, 300]);
      assert.deepEqual(packets.slice(0, 2).flat().sort(), selected);
      assert.equal(during.held, 1);
      assert.equal(during.count, '650/650');
      assert.deepEqual(during.moved, []);
      await bx.evaluate(change => {
        if (change) reviewQA.changeHeld();
        reviewQA.recover();
      }, changed);
      await bx.locator('.pena-automation-tickets:not([aria-busy="true"])').waitFor({state:'visible', timeout:5000});
      await bx.clock.runFor(300);
      const after = await snapshot();
      assert.equal(after.moved.length, changed ? 0 : 650, 'Unexpected number of moves for one click');
      assert.deepEqual(after.locked, []);
      assert.equal(after.ticketCount, changed ? 650 : 0);
      if (changed) {
        assert.equal(after.lastDestination, 'folder:other');
        await bx.clock.runFor(31000);
        const audited = new Set(await bx.evaluate(n => reviewQA.packets.slice(n).flat(), packets.length));
        assert.ok(selected.every(id => audited.has(id)), 'Cancelled selection stayed outside the audit');
        assert.deepEqual((await snapshot()).moved, []);
      } else {
        assert.deepEqual(after.moved.sort(), selected.map(id => ['chat' + (+id + 10000), 'folder:done']));
      }
      assert.deepEqual(packets.slice(2).flat().sort(), others, 'Only unrelated tasks should renew while verifying');
    });
  }

  await scenario('A new destination cannot inherit the previous selection', 'fast', async (bx, snapshot) => {
    await bx.evaluate(() => {reviewQA.pick(930000); reviewQA.pull('2');});
    await bx.clock.runFor(1500);
    const after = await snapshot();
    assert.equal(after.firstDestination, 'folder:other');
    assert.equal(after.move, false);
    assert.equal(after.exclude, false);
    assert.deepEqual(after.moved, []);
    assert.deepEqual(after.locked, []);
    stable(after);
  });
} finally {
  await browser.close();
  await server.close();
}
assert.equal(failures.length, 0, failures.length + ' / ' + ran + ' review scenarios failed');
console.log('PASS', ran, 'review selection scenarios');
