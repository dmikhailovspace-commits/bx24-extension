import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { chromium } from 'playwright';
import { waitForReviewState } from './lib/resorting-confirmations.mjs';
import { chromeFiles } from '../tools/build-chrome.mjs';
import { report } from './lib/report-fixture.mjs';
import { openTransferSettings } from './lib/settings-transfer-ui.mjs';

const origin = 'https://resorting.example.test';
const count = 61, user = '7', changed = new Date(Date.now() - 600_000).toISOString();
const work = 'folder:work-7', done = 'folder:done-7';
const { files, manifest } = chromeFiles();
const fixture = readFileSync(new URL('native-consistency-harness.html', import.meta.url), 'utf8')
  .replace(/<link[^>]+injected\.css[^>]*>/g, '').replace(/<script src="\.\.\/extension\/[^>]+><\/script>/g, '');

// Only the first fixture may seed the profile. Production scripts are loaded
// by the MV3 worker and never instrumented or rewritten by the harness.
function portal({ seed, userId, count, changed, work, done, hold, packets, missing, restart }) {
  window.currentBitrixUserId = userId;
  // Keep delayed task pages separate from the general recent-task catalog.
  const rows = packets ? Array.from({length: count}, (_, i) =>
    ({ID: String(940000 + i), CHAT_ID: String(940000 + i), TITLE: 'Задача ' + (i + 1)}))
    : taskCatalogEntries.slice(0, count);
  const batches = [], absent = new Map();
  const byId = new Map(rows.map(row => [row.ID, row]));
  for (const row of rows) {
    Object.assign(row, { STATUS: missing ? '3' : '5', CREATED_BY: '7', RESPONSIBLE_ID: '7', ACCOMPLICES: [], AUDITORS: [],
      GROUP_ID: '1', PRIORITY: '1', DEADLINE: '', CHANGED_DATE: changed });
    if (restart && row.ID === '50007') Object.assign(row, {STATUS: '3', CHANGED_DATE: new Date(Date.now() - 350).toISOString()});
    if ((restart === 'no-pair' || restart === 'pull') && row.ID === '50006') delete row.CHAT_ID;
    const chat = { dialog_id: 'chat' + row.ID, chat_id: Number(row.ID), type: 'chat', title: row.TITLE,
      entity_type: 'TASKS', entity_id: row.ID, chat: { id: row.ID, entity_type: 'TASKS', entity_id: row.ID },
      counter: 0, message: { id: Number(row.ID) + 40000, text: 'Обновлено', date: changed } };
    if (missing) { absent.set(row.ID, chat); continue; }
    recentEntries.push(chat);
    apiRecentEntries.push(chat);
  }
  if (seed) {
    const key = 'pena.automation.v1.' + location.host + '~' + userId + '.tasks';
    const storage = 'pena.dialogControl.v1.tasks';
    const existing = JSON.parse(localStorage.getItem(storage));
    const rule = (folderId, value) => ({ id: 'status-' + value, enabled: true, folderId, name: 'Статус ' + value,
      match: 'all', conditions: [{field: 'status', op: 'eq', value}] });
    localStorage.setItem(key, JSON.stringify({ version: 1, rules: [rule(work, '3'), rule(done, '5')], excludedIds: [],
      ...(missing === 'auto' ? {autoAcceptTransfers: true} : {}) }));
    localStorage.setItem(key + '.locks', JSON.stringify(existing.map(item => item.id)));
    localStorage.setItem(storage, JSON.stringify([...existing,
      { id: work, type: 'folder', title: 'В работе' }, { id: done, type: 'folder', title: 'Завершены' },
      ...rows.map(t => ({id: 'chat' + t.ID, taskId: t.ID, title: t.TITLE, folderId: work, automationHandled: true}))]));
  }

  // Inspect every write by the restarted window, including an incorrect
  // move immediately reverted after the first successful list response.
  const stored = [], answered = [];
  if (restart) {
    if (restart !== 'manual') {
      const key = 'pena.automation.v1.' + location.host + '~' + userId + '.tasks';
      localStorage.setItem(key, JSON.stringify({...JSON.parse(localStorage.getItem(key)), autoAcceptTransfers: true}));
    }
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === 'pena.dialogControl.v1.tasks') {
        stored.push(JSON.parse(value).filter(item => item.folderId === done).map(item => item.taskId));
      }
      return write.call(this, key, value);
    };
  }
  // Keep the first tab's initial responses in flight until the second tab
  // has built its own catalog placeholders and opened the review panel.
  let waiting = hold ? [] : null;
  const deliver = respond => waiting ? waiting.push(respond) : setTimeout(respond, 175);
  const releaseResponses = () => {
    const queued = waiting;
    waiting = null;
    queued.forEach(deliver);
  };
  const calls = [], catalogStarts = [], catalogIds = [], original = BX.rest.callMethod.bind(BX.rest), batch = BX24.callBatch.bind(BX24);
  const query = (method, params) => {
    if (method === 'tasks.task.get') {
      const id = String(params.taskId ?? params.id);
      if (!byId.has(id)) return;
      calls.push({kind: 'detail', ids: [id]});
      return {task: byId.get(id)};
    }
    if (method !== 'tasks.task.list') return;
    const filter = params.filter || {};
    if (filter['>=CHANGED_DATE']) {
      const tasks = rows.filter(t => Date.parse(t.CHANGED_DATE) >= Date.parse(filter['>=CHANGED_DATE'])).slice(0, 50);
      calls.push({kind: 'delta', ids: tasks.map(t => t.ID)});
      return {tasks};
    }
    if (filter.ID != null) {
      const requested = [filter.ID].flat().map(String);
      const ids = requested.filter(id => byId.has(id));
      if (ids.length) calls.push({kind: 'list', ids});
      // A mixed ID page can contain unrelated rows from the native list.
      // Never answer that filter with the unfiltered first catalog page.
      if (ids.length) return {tasks: ids.map(id => byId.get(id))};
    } else if (params.order?.ACTIVITY_DATE) {
      // The leader also reads the head of the general task catalog.
      catalogStarts.push(params.start ?? 0);
    }
  };
  const answer = payload => {
    const copy = structuredClone(payload);
    return {error: () => null, data: () => copy, answer: {}};
  };
  const captureCatalog = (params, response) => {
    if (params?.order?.ACTIVITY_DATE && !response?.error?.()) {
      for (const task of response?.data?.()?.tasks || []) {
        const id = String(task.ID);
        if (byId.has(id) && String(task.CHAT_ID) === id && task.STATUS === byId.get(id).STATUS) catalogIds.push(id);
      }
    }
    return response;
  };
  BX.rest.callMethod = (method, params, callback, ...args) => {
    const payload = query(method, params);
    if (method === 'tasks.task.list' && params?.order?.ACTIVITY_DATE) {
      const receive = callback;
      callback = value => receive(captureCatalog(params, value));
    }
    if (!payload && waiting && method === 'tasks.task.list') {
      return deliver(() => original(method, params, callback, ...args));
    }
    if (!payload) return original(method, params, callback, ...args);
    const result = answer(payload);
    deliver(() => {
      callback(result);
      if (method === 'tasks.task.get') answered.push(String(params.taskId ?? params.id));
    });
  };
  BX24.callBatch = (jobs, callback, ...args) => {
    const records = Object.entries(jobs).map(([k, job]) => [k, query(job.method, job.params)]);
    if (records.some(([,value]) => !value)) return batch(jobs, result => {
      for (const [key, job] of Object.entries(jobs)) captureCatalog(job.params, result?.[key]);
      callback(result);
    }, ...args);
    const pages = Object.fromEntries(records.map(([k, value]) => [k, answer(value)]));
    // Only the initial reader's responses are held. A successor can request
    // missing tasks normally, even before the old page has finished closing.
    if (packets && seed) {
      const ids = records.flatMap(([, value]) => (value.tasks || [value.task]).map(row => row.ID));
      batches.push({ids, reply: () => callback(pages)});
    } else deliver(() => callback(pages));
  };
  const moves = [], failures = [];
  new MutationObserver(entries => {
    for (const entry of entries) for (const element of entry.addedNodes) {
      if (element.matches?.('.pena-native-toast.--danger')) failures.push(element.textContent);
    }
  }).observe(document.body, {childList: true});
  window.addEventListener('storage', event => {
    if (event.key !== 'pena.dialogControl.v1.tasks') return;
    const prior = new Map(JSON.parse(event.oldValue || '[]').map(item => [item.id, item.folderId]));
    for (const {id, folderId} of JSON.parse(event.newValue || '[]')) {
      if (prior.get(id) && prior.get(id) !== folderId) moves.push([id, prior.get(id), folderId]);
    }
  });
  window.testPortal = { rows, calls, stored, answered, batches, catalogStarts, catalogIds, moves, failures, releaseResponses,
    releasePage() { waiting.shift()(); },
    async restore(id) {
      const chat = absent.get(id);
      recentEntries.unshift(chat);
      apiRecentEntries.unshift(chat);
      absent.delete(id);
      await window.__PENA_NATIVE_PREFETCH__.refreshHead();
    },
    change(id, status, date, notify) {
      Object.assign(byId.get(id), { STATUS: status, CHANGED_DATE: date });
      if (!notify) return;
      for (const handler of nativeCustomEventHandlers.get('onPullEvent-tasks') || []) {
        handler('task_update', {TASK_ID: id, FIELDS_AFTER: {ID: id, STATUS: status}});
      }
    }
  };
}

const errors = [];
async function openPortal(context, {seed = false, userId = user, hold = false, packets = false, missing = false, restart = '', native = false} = {}) {
  const bx = await context.newPage();
  bx.setDefaultTimeout(15_000);
  bx.on('pageerror', e => errors.push(e.message));
  const template = seed ? fixture : fixture.replaceAll('localStorage.setItem(', 'void (').replaceAll('localStorage.removeItem(', 'void (');
  const size = packets ? 650 : missing ? 850 : count;
  const args = JSON.stringify({seed, userId, count: size, changed, work, done, hold, packets, missing, restart});
  const html = template.replace('</body>', () => '<script>(' + portal.toString() + ')(' + args + ')</script></body>');
  await bx.route(/^https?:/, route => {
    const url = new URL(route.request().url());
    if (url.origin === origin) {
      if (url.pathname === '/online/') return route.fulfill({contentType: 'text/html', body: html});
      if (url.pathname === '/services/timecontrol-new/') {
        return route.fulfill({contentType: 'text/html', body: report(url.searchParams.get('date_to'), userId)});
      }
      if (url.pathname === '/favicon.ico') return route.fulfill({status: 204});
    }
    errors.push('Unexpected request: ' + url.href);
    return route.abort();
  });
  const catalog = packets ? 'nativeFirst=1' : 'taskCatalogRows=' + size + (native ? '&nativeFirst=1' : '');
  await bx.goto(origin + '/online/?mode=tasks&nativeCatalog=1&lazyNative=1&passThrough=1&' + catalog);
  await bx.waitForFunction(() => window.__ANITREC_RUNNING__ && window.nativeCustomEventHandlers.get('onPullEvent-tasks')?.length);
  assert.equal(await bx.evaluate(() => window.__ANITREC_RUNNING__), manifest.version);
  assert.equal(await bx.evaluate(() => BX.message('USER_ID')), userId);
  return bx;
}

async function review(bx) {
  await bx.getByRole('button', {name: 'Правила', exact: true}).click();
  const panel = bx.getByRole('dialog', {name: 'Автосортировка'});
  await panel.getByRole('tab', {name: 'Пересортировка'}).click();
  return panel;
}

async function watch(bx, primary = false) {
  await review(bx);
  if (primary) await bx.waitForFunction(n => document.querySelectorAll('.pena-automation-ticket-heading input:enabled').length === n, count);
  return bx.evaluate(() => {
    const list = document.querySelector('.pena-automation-tickets');
    const trace = [], ids = testPortal.rows.map(t => '№' + t.ID);
    function record(final = false) {
      const headings = [...list.querySelectorAll('.pena-automation-ticket-heading')];
      const labels = new Set(headings.map(row => row.textContent.split(' ')[0]));
      const ready = headings.filter(row => row.querySelector('input:enabled')).length;
      if (!final && !trace.length && ready !== ids.length) return;
      const text = list.querySelector('.pena-automation-bulk [role=status]')?.textContent || '';
      const state = {ready, missing: ids.filter(id => !labels.has(id)), total: headings.length, text};
      if (JSON.stringify(state) !== JSON.stringify(trace.at(-1))) trace.push(state);
    }
    const observer = new MutationObserver(() => record());
    observer.observe(list, {subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['disabled', 'hidden']});
    record();
    testPortal.finish = () => {
      observer.disconnect();
      record(true);
      return {trace, calls: testPortal.calls, catalogStarts: testPortal.catalogStarts, catalogIds: testPortal.catalogIds};
    };
    return testPortal.rows;
  });
}

async function exported(bx, id) {
  await bx.bringToFront();
  const reviewPanel = bx.getByRole('dialog', {name: 'Автосортировка'});
  if (await reviewPanel.isVisible()) await reviewPanel.getByRole('button', {name: 'Закрыть', exact: true}).click();
  await openTransferSettings(bx);
  const panel = bx.getByRole('dialog', {name: 'Перенос настроек'});
  const file = bx.waitForEvent('download');
  await panel.getByRole('button', {name: 'Скачать файл'}).click();
  const data = JSON.parse(readFileSync(await (await file).path(), 'utf8'));
  assert.equal(data.scope, new URL(origin).host + '~' + id);
  await panel.getByRole('button', {name: 'Закрыть', exact: true}).click();
  return data.modes.tasks;
}

const row = (bx, id) => bx.locator('.pena-automation-ticket').filter({hasText: '№' + id});
const accept = (bx, id) => row(bx, id).getByRole('button', {name: 'Подтвердить перенос', exact: true});
const reads = calls => calls.flatMap(call => call.ids);
const readLog = bx => bx.evaluate(() => testPortal.calls);
const summarize = calls => ({requests: calls.length, ids: reads(calls).length, details: calls.filter(c => c.kind === 'detail').length});

async function expectCount(bx, id, present, total = present ? count : count - 1) {
  await bx.locator('.pena-automation-bulk [role=status]').filter({hasText: new RegExp('^Выбрано: 0 из ' + total + '$')}).waitFor();
  if (present) await accept(bx, id).waitFor();
  else await row(bx, id).waitFor({state: 'hidden'});
}

async function serverChange(tabs, id, status, pull) {
  const date = new Date(Date.now() - 300).toISOString();
  for (const [index, bx] of tabs.entries()) {
    await bx.evaluate(args => testPortal.change(...args), [id, status, date, pull && index === 1]);
  }
}

async function expectOneRead(tabs, id, action, act) {
  const before = await Promise.all(tabs.map(readLog));
  await act();
  const changes = (await Promise.all(tabs.map(readLog))).map((calls, i) => calls.slice(before[i].length));
  console.log(JSON.stringify({action, id, changes: changes.map(summarize)}));
  assert.deepEqual(changes.map(reads), [[id], []], 'Only the owner should read the target task once');
  if (action.endsWith('approval')) assert.equal(changes[0][0].kind, 'list');
}

// The mock server has the same new row in both tabs. Only the second receives Pull.
async function changeFromPassiveTab(tabs, id, status) {
  await expectOneRead(tabs, id, 'pull-' + status, async () => {
    await serverChange(tabs, id, status, true);
    await Promise.all(tabs.map(bx => expectCount(bx, id, status === '5')));
  });
}

// No Pull arrives. A stale proposal must be withdrawn without moving its chat.
async function rejectStale(tabs, id) {
  await serverChange(tabs, id, '3', false);
  await expectOneRead(tabs, id, 'stale-approval', async () => {
    await accept(tabs[1], id).click();
    await Promise.all(tabs.map(bx => expectCount(bx, id, false)));
  });
  for (const bx of tabs) {
    const folder = await bx.evaluate(id => JSON.parse(localStorage.getItem('pena.dialogControl.v1.tasks'))
      .find(item => item.id === 'chat' + id)?.folderId, id);
    assert.equal(folder, work, 'An outdated transfer was committed');
  }
  await changeFromPassiveTab(tabs, id, '5');
}

// Queue both real clicks behind the same Web Lock. Neither can win before
// the other request has been submitted, even on a slow CI runner.
async function confirmTwice(tabs, id, order, remaining) {
  const [first] = tabs;
  await Promise.all(tabs.map(bx => bx.evaluate(() => { testPortal.failures.length = 0; })));
  const name = 'pena-sorting-transfer:' + new URL(origin).host + '~' + user;
  await first.evaluate(name => new Promise(ready => {
    testPortal.barrier = navigator.locks.request(name, () => new Promise(release => {
      testPortal.release = release;
      ready();
    }));
  }), name);
  try {
    for (const [index, bx] of order.entries()) {
      await bx.bringToFront();
      await accept(bx, id).click();
      await waitForReviewState(first, async ({name, n}) => {
        const {pending} = await navigator.locks.query();
        return pending.filter(lock => lock.name === name).length === n;
      }, {name, n: index + 1});
    }
  } finally {
    await first.evaluate(async name => {
      // A final lock queued behind both clicks ensures both handlers have finished.
      const finished = navigator.locks.request(name, () => {});
      testPortal.release();
      await Promise.all([testPortal.barrier, finished]);
    }, name);
  }
  await Promise.all(tabs.map(bx => expectCount(bx, id, false, remaining)));
  // The other document only receives a storage event when a placement changes.
  const moves = await Promise.all(tabs.map(bx => bx.evaluate(() => testPortal.moves)));
  const chat = 'chat' + id;
  assert.deepEqual(moves.flat().filter(([key]) => key === chat), [[chat, work, done]]);
  const failures = await Promise.all(tabs.map(bx => bx.evaluate(() => testPortal.failures)));
  assert.deepEqual(failures.flat(), [], 'A successful concurrent approval reported a save error');
}

async function checkPlacements(bx) {
  const {items, automation} = await exported(bx, user);
  assert.equal(automation.autoAcceptTransfers, false);
  assert.deepEqual(automation.rules.map(rule => rule.folderId), [work, done]);
  const rows = items.filter(item => /^chat50\d{3}$/.test(item.id));
  assert.equal(rows.length, count);
  assert.deepEqual(rows.filter(item => item.folderId === done).map(item => item.id).sort(), ['chat50000', 'chat50003']);
  assert.equal(rows.filter(item => item.folderId === work).length, count - 2);
}

async function checkBothWindows(tabs, initial, scenario) {
  const windows = await Promise.all(tabs.map(bx => bx.evaluate(() => testPortal.finish())));
  console.log(JSON.stringify({version: manifest.version, scenario, windows: windows.map(({trace, calls, catalogStarts}) => ({
    ready: trace.map(s => s.ready), counts: trace.map(s => s.text), sorting: summarize(calls), catalogStarts
  }))}));
  for (const {trace} of windows) {
    assert.deepEqual(trace.map(s => s.ready), [count], 'An unchanged list must keep every proposal actionable');
    assert.equal(trace[0].total, count);
    assert.deepEqual(trace[0].missing, []);
    assert.equal(trace[0].text, 'Выбрано: 0 из ' + count);
  }
  // The head may have arrived before the first ID batch. Check the actual
  // task/chat pairs from both paths and reject repeated ID reads.
  const ids = reads(windows[0].calls);
  const covered = new Set([...ids, ...windows[0].catalogIds]);
  assert.deepEqual([...covered].sort(), initial.map(row => row.ID).sort(), 'Missing portal proof');
  assert.equal(ids.length, new Set(ids).size, 'Duplicate ID read');
  assert.equal(windows[0].catalogIds.length, new Set(windows[0].catalogIds).size, 'Duplicate catalog ID');
  assert.deepEqual(windows[1].catalogIds, []);
  assert.equal(windows[0].calls.filter(c => c.kind === 'detail').length, 0);
  assert.deepEqual(windows[1].calls, [], 'The second window should reuse the existing result');
  const starts = windows[0].catalogStarts;
  assert.equal(starts.length, new Set(starts).size, 'Repeated pages in the initial task catalog');
  assert.deepEqual(windows[1].catalogStarts, [], 'A second window must not repeat the shared head scan');
}

async function restartWithoutPagehide(context, restart = '') {
  const id = '50007';
  const first = await openPortal(context, {seed: true});
  await watch(first, true);
  const key = 'pena.sort.v1.' + new URL(origin).host + '~' + user + '.reader';
  await first.waitForFunction(k => JSON.parse(localStorage.getItem(k))?.guarded === true, key);
  if (restart) {
    // Wait for actual persistence, independently of machine speed.
    await waitForReviewState(first, async userId => {
      const snapshot = await window.__PENA_DIALOG_REPOSITORY__.get({portalHost: location.host, userId});
      return ['50006', '50007', '50060'].every(id => snapshot.records?.some(row =>
        row.id === 'chat' + id && row.state?.automationFacts?.status === '5'));
    }, user, 100);
  }
  const lease = await first.evaluate(k => JSON.parse(localStorage.getItem(k)), key);
  const lock = 'pena-review-reader:' + lease.token;
  assert.ok(await first.evaluate(async name => (await navigator.locks.query()).held.some(l => l.name === name), lock));
  await first.close();
  // Restore the exact record an interrupted process would leave behind.
  // Its original Web Lock must now be free, even with time on the lease.
  await context.addInitScript(({key, lease, origin}) => {
    if (location.origin !== origin || window !== window.top) return;
    localStorage.setItem(key, JSON.stringify({...lease, until: Date.now() + 10_000}));
  }, {key, lease, origin});
  const bx = await openPortal(context, {restart, hold: !!restart});
  await bx.waitForFunction(({key, old}) => {
    const next = JSON.parse(localStorage.getItem(key));
    return next?.guarded && next.token !== old;
  }, {key, old: lease.token}, {timeout: 4500});
  if (restart) {
    await watch(bx);
    await bx.waitForFunction(() => testPortal.calls.some(call => call.ids.includes('50007')) || testPortal.catalogStarts.length);
    assert.equal(await row(bx, id).count(), 0, 'A restored proposal appeared before a live read');
    assert.deepEqual(await bx.evaluate(() => testPortal.stored.flat()), [], 'Moved on cached facts alone');
    if (restart === 'pull') {
      await bx.evaluate(() => testPortal.change('50006', '5', new Date(Date.now() - 200).toISOString(), true));
    }
    await bx.evaluate(() => testPortal.releaseResponses());
    const noPair = restart === 'no-pair' || restart === 'pull';
    const forbidden = noPair ? [id, '50006'] : [id];
    if (restart === 'manual') {
      await expectCount(bx, id, false);
      assert.equal(await row(bx, '50008').count(), 1);
      await accept(bx, '50008').click();
      await expectCount(bx, '50008', false, count - 2);
    } else {
      await bx.waitForFunction(n => testPortal.stored.at(-1)?.length >= n, count - forbidden.length);
      if (noPair) {
        await bx.waitForFunction(() => testPortal.answered.includes('50006'));
        await bx.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
      }
    }
    const {trace, stored} = await bx.evaluate(() => ({trace: testPortal.finish().trace, stored: testPortal.stored}));
    assert.ok(trace.every(frame => frame.missing.includes('№' + id)), 'Offered a task changed while closed');
    assert.ok(stored.every(ids => !ids.some(item => forbidden.includes(item))), 'A stale move was written and then reverted');
    const moved = stored.at(-1).sort();
    const expected = restart === 'manual' ? ['50008'] : await bx.evaluate(skip =>
      testPortal.rows.map(item => item.ID).filter(id => !skip.includes(id)).sort(), forbidden);
    assert.deepEqual(moved, expected);
    assert.deepEqual(errors, []);
    console.log('PASS persisted list after an offline edit, ' + restart + ', moved=' + moved.length);
    return;
  }
  await watch(bx, true);
  await expectCount(bx, id, true);
  // A silent server edit must be caught by the first click.
  await serverChange([bx], id, '3', false);
  const before = (await readLog(bx)).length;
  await accept(bx, id).click();
  await expectCount(bx, id, false);
  assert.deepEqual(reads((await readLog(bx)).slice(before)), [id]);
  assert.ok(await bx.evaluate(({id, work}) => JSON.parse(localStorage.getItem('pena.dialogControl.v1.tasks'))
    .some(item => item.id === 'chat' + id && item.folderId === work), {id, work}));
  // A different, still valid decision also needs just one click.
  await accept(bx, '50008').click();
  await expectCount(bx, '50008', false, count - 2);
  assert.deepEqual(reads((await readLog(bx)).slice(before)), [id, '50008']);
  assert.deepEqual(await bx.evaluate(done => JSON.parse(localStorage.getItem('pena.dialogControl.v1.tasks'))
    .filter(item => item.folderId === done).map(item => item.taskId), done), ['50008']);
  assert.deepEqual(errors, []);
  console.log('PASS restart with interrupted reader, stale and current first clicks');
}

// The review journal is synchronous. A process may close before the
// corresponding delayed IndexedDB commit, with zero or only one page saved.
async function interruptedCache(context, saved, restart) {
  const first = await openPortal(context, {seed: true, native: true, hold: true});
  await review(first);
  await first.waitForFunction(n => testPortal.calls.flatMap(c => c.ids).length === n, count);
  if (saved) await first.evaluate(() => testPortal.releasePage());
  const persisted = async ({userId,saved}) => {
    const data = await window.__PENA_DIALOG_REPOSITORY__.get({portalHost:location.host,userId});
    return !!data.records?.length && data.records.filter(r => r.state?.automationFacts?.status === '5').length === saved;
  };
  await waitForReviewState(first, persisted, {userId:user, saved}, 100);
  await first.evaluate(() => {
    document.addEventListener('pena-dialog-repository-request', event => {
      if (['catalog.commit','catalog.patch'].includes(JSON.parse(event.detail).command)) event.stopImmediatePropagation();
    }, true);
    testPortal.releaseResponses();
  });
  await expectCount(first, '50007', true);
  assert.equal(await first.evaluate(persisted, {userId:user, saved}), true);
  await first.close();

  const bx = await openPortal(context, {native: true, hold: true, restart});
  const panel = await review(bx);
  await bx.waitForFunction(n => testPortal.calls.flatMap(c => c.ids).length === n, count);
  assert.equal(await panel.locator('.pena-automation-ticket-heading').count(), 0);
  assert.doesNotMatch(await panel.locator('.pena-automation-bulk [role=status]').innerText(), /из 0$/);
  assert.deepEqual(await bx.evaluate(() => testPortal.stored.flat()), []);
  if (restart === 'pull') await bx.evaluate(() => testPortal.change('50006','5',new Date(Date.now()-200).toISOString(),true));
  await bx.evaluate(() => testPortal.releaseResponses());
  if (restart === 'manual') {
    await expectCount(bx, '50007', false);
    assert.deepEqual(await bx.evaluate(() => testPortal.stored.flat()), []);
  } else {
    await bx.waitForFunction(n => testPortal.stored.at(-1)?.length === n, count - 2);
    await bx.waitForFunction(() => testPortal.answered.includes('50006'));
    const history = await bx.evaluate(() => testPortal.stored);
    assert.ok(history.every(ids => !ids.includes('50007') && !ids.includes('50006')));
  }
  const lists = (await readLog(bx)).filter(call => call.kind === 'list');
  assert.deepEqual(reads(lists).sort(), await bx.evaluate(() => testPortal.rows.map(t=>t.ID).sort()));
  assert.deepEqual(errors, []);
  console.log('PASS interrupted cache, saved=' + saved + ', ' + restart);
}

async function searchWhileRestoring(context) {
  const first = await openPortal(context, {seed: true, native: true});
  await watch(first, true);
  await waitForReviewState(first, async userId => {
    const scope = {portalHost: location.host, userId};
    const snapshot = await window.__PENA_DIALOG_REPOSITORY__.get(scope);
    return snapshot.records?.filter(r => r.state?.automationFacts?.status === '5').length === testPortal.rows.length;
  }, user, 100);
  await first.close();

  // Keep both task pages pending. A typed query must not depend on
  // either of them returning, and must not trigger another review.
  const bx = await openPortal(context, {native: true, hold: true});
  await bx.waitForFunction(n => testPortal.calls.flatMap(r => r.ids).length >= n &&
    window.__PENA_REST_DIAGNOSTICS__.snapshot().active === 2, count);
  await bx.evaluate(() => {
    const original = BX.rest.callMethod.bind(BX.rest);
    testPortal.searches = [];
    BX.rest.callMethod = (method, params, callback, ...args) => {
      if (method !== 'im.search.user.list') return original(method, params, callback, ...args);
      testPortal.searches.push(params.FIND);
      callback({error: () => null, data: () => ({42: {id: 42, name: 'Тестовый участник'}})});
    };
  });
  await bx.getByRole('button', {name:'Правила', exact:true}).click();
  const panel = bx.getByRole('dialog', {name:'Автосортировка'});
  await panel.getByRole('tab', {name:'Правила', exact:true}).click();
  await panel.getByRole('button', {name:'Добавить правило', exact:true}).click();
  await panel.getByLabel('Поле условия').last().selectOption('responsibleId');
  await panel.getByLabel('Значение условия').last().fill('Тест');
  await bx.getByRole('button', {name:/Тестовый участник/}).waitFor({timeout:4000});
  const result = await bx.evaluate(() => {
    const state = window.__PENA_REST_DIAGNOSTICS__.snapshot();
    return {active:state.active, peak:state.peak, searches:testPortal.searches, moved:testPortal.moves};
  });
  assert.deepEqual(result, {active:2, peak:3, searches:['Тест'], moved:[]});
  assert.deepEqual(reads(await readLog(bx)).sort(), await bx.evaluate(() => testPortal.rows.map(t=>t.ID).sort()));
  await bx.evaluate(() => testPortal.releaseResponses());
  await bx.waitForFunction(() => window.__PENA_REST_DIAGNOSTICS__.snapshot().active === 0);
  assert.deepEqual(errors, []);
  console.log('PASS employee search during two held review pages, no duplicate reads');
}

async function coldStart(context) {
  const first = await openPortal(context, {seed: true, hold: true});
  const second = await openPortal(context);
  await first.waitForFunction(() => testPortal.catalogStarts.length);
  const initial = await watch(second);
  await first.evaluate(() => testPortal.releaseResponses());
  await first.bringToFront();
  assert.deepEqual(await watch(first, true), initial);
  await expectCount(second, '50000', true);
  await checkBothWindows([first, second], initial, 'cold');
  // Exercise embedded Chromium without Web Locks and the inverse case
  // where a site policy blocks opening IndexedDB but Web Locks still work.
  const tabs = [first, second];
  await second.evaluate(() => { Object.defineProperty(navigator, 'locks', {value: undefined}); });
  await first.evaluate(() => { Object.defineProperty(window, 'indexedDB', {value: undefined}); });
  for (const [bx, id, label, remaining] of [[second, '50000', 'idb-approval', count - 1], [first, '50001', 'web-lock-approval', count - 2]]) {
    await expectOneRead(tabs, id, label, async () => {
      await bx.bringToFront();
      await accept(bx, id).click();
      await Promise.all(tabs.map(target => expectCount(target, id, false, remaining)));
    });
    for (const target of tabs) {
      const placement = await target.evaluate(id => JSON.parse(localStorage.getItem('pena.dialogControl.v1.tasks'))
        .find(item => item.id === 'chat' + id).folderId, id);
      assert.equal(placement, done);
    }
  }
}

// Record every visible denominator, including the frame between a replica
// update and the storage event that commits the matching approval journal.
async function observeSelection(bx) {
  await bx.evaluate(() => {
    const states = [];
    const sample = () => {
      const label = document.querySelector('.pena-automation-bulk [role=status]');
      if (!label || label.textContent === states.at(-1) || !label.checkVisibility({checkOpacity: true, checkVisibilityCSS: true})) return;
      const rect = label.getBoundingClientRect();
      if (rect.width && rect.height && rect.top < innerHeight && rect.bottom > 0) states.push(label.textContent);
    };
    new MutationObserver(sample).observe(document.body, {subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['hidden']});
    const frame = () => { sample(); requestAnimationFrame(frame); };
    frame();
    testPortal.states = states;
  });
  await review(bx);
}

async function largePackets(context, {size, late = false, handoff = false}) {
  const first = await openPortal(context, {seed: true, packets: true});
  await observeSelection(first);
  await first.waitForFunction(() => testPortal.batches.length === 2);
  const release = n => first.evaluate(n => testPortal.batches.find(batch => batch.ids.length === n).reply(), n);
  if (late) {
    await release(size);
    await first.waitForFunction(n => document.querySelectorAll('.pena-automation-ticket-heading input:enabled').length === n, size);
  }
  const second = await openPortal(context, {packets: true});
  await observeSelection(second);
  if (handoff && size === 0) {
    assert.deepEqual(await readLog(second), []);
    await first.close();
    const label = second.locator('.pena-automation-bulk [role=status]');
    await label.filter({hasText: 'Выбрано: 0 из 650'}).waitFor();
    const ids = reads(await readLog(second));
    assert.equal(ids.length, 650);
    assert.equal(new Set(ids).size, 650);
    assert.equal(await second.locator('.pena-automation-ticket-heading input:enabled').count(), 650);
    assert.deepEqual(await second.evaluate(() => testPortal.states.filter(text => text.includes(' из '))), ['Выбрано: 0 из 650']);
    assert.deepEqual(await second.evaluate(() => [testPortal.moves, testPortal.failures]), [[], []]);
    console.log('PASS first window closed before any of its 650 answers arrived');
    return;
  }
  if (late) {
    const progress = second.locator('.pena-review-toast progress:visible');
    await progress.waitFor({timeout: 4500});
    assert.deepEqual(await progress.evaluate(el => [el.value, el.max]), [size, 650],
      'Joining a review must include the packet that the first tab already verified');
  } else await release(size);

  const tabs = [first, second];
  const bulk = bx => bx.locator('.pena-automation-bulk');
  const status = bx => bulk(bx).locator('[role=status]');
  const selected = bx => bx.locator('.pena-automation-ticket-heading input:checked')
    .evaluateAll(boxes => boxes.map(box => box.closest('.pena-automation-ticket-heading').textContent.split(' ')[0]).sort());
  const widths = bx => bx.evaluate(() => ['.pena-automation-panel', '.pena-automation-bulk', '.pena-automation-ticket-heading']
    .map(selector => Math.round(document.querySelector(selector).getBoundingClientRect().width)));
  const choices = [], layout = [];
  for (const [i, bx] of tabs.entries()) {
    await bx.bringToFront();
    await status(bx).filter({hasText: /^Выбрано: 0$/}).waitFor();
    layout.push(await widths(bx));
    const selectAll = handoff ? bx === first : bx === second;
    const box = selectAll ? bulk(bx).locator('input') : bx.locator('.pena-automation-ticket-heading input:enabled').first();
    await box.check();
    const ids = await selected(bx);
    assert.equal(ids.length, selectAll ? size : 1);
    choices.push(ids);
    assert.equal(await status(bx).innerText(), 'Выбрано: ' + ids.length);
    assert.deepEqual(await widths(bx), layout[i], 'Selection changed the panel width');
  }
  let missing = [], calls;
  if (handoff) {
    // Lose the owner's outstanding response. The second tab must preserve
    // both the already verified rows and its own selection.
    calls = await readLog(first);
    assert.deepEqual(await readLog(second), []);
    missing = await first.evaluate(n => testPortal.batches.find(batch => batch.ids.length === n).ids, 650 - size);
    await first.close();
  } else await release(650 - size);
  for (const [i, bx] of tabs.entries()) {
    if (handoff && bx === first) continue;
    const final = 'Выбрано: ' + choices[i].length + ' из 650';
    await status(bx).filter({hasText: final}).waitFor();
    assert.equal(await bx.locator('.pena-automation-ticket-heading input:enabled').count(), 650);
    assert.deepEqual(await selected(bx), choices[i], 'The last packet changed the selected tasks');
    assert.deepEqual(await widths(bx), layout[i], 'The last packet changed the panel width');
    const states = await bx.evaluate(() => testPortal.states);
    console.log(JSON.stringify({size, late, handoff, tab: i + 1, states}));
    assert.deepEqual(states, ['Выбрано: 0', 'Выбрано: ' + choices[i].length, final], 'A partial packet was shown as a final result');
  }
  calls ||= await readLog(first);
  assert.equal(calls.length, 13);
  assert.equal(new Set(reads(calls)).size, 650);
  const successor = await readLog(second);
  if (handoff) console.log(JSON.stringify({received: size, late, successor: summarize(successor)}));
  assert.deepEqual(reads(successor).sort(), missing.sort(), 'A successor should read exactly the missing task IDs, once each');
  assert.equal(successor.length, missing.length / 50);
  assert.deepEqual(await second.evaluate(() => [testPortal.moves, testPortal.failures]), [[], []]);
}

// An ordinary startup can have placeholders for saved chats absent from
// the current portal. It must not inherit a different window's privileges.
async function missingChat(context, missing, handoff) {
  const early = handoff === 'immediate';
  const lead = await openPortal(context, {seed: true, missing, hold: early});
  if (!early) await lead.waitForFunction(() => testPortal.catalogStarts.length);
  const bx = handoff ? await openPortal(context, {missing}) : lead;
  if (early) await lead.close();
  else if (handoff) await review(lead);
  await bx.waitForTimeout(1150);
  const panel = await review(bx);
  if (handoff && !early) {
    const status = panel.locator('.pena-automation-bulk [role=status]');
    await status.filter({hasText: 'Выбрано: 0 из 0'}).waitFor({state: 'attached'});
    assert.equal(await panel.locator('.pena-automation-auto-accept input').isEnabled(), true);
    assert.deepEqual(await readLog(bx), []);
    await lead.close();
    await bx.waitForTimeout(950);
    assert.deepEqual(await readLog(bx), [], 'Unrequested placeholders turned into a second batch');
    assert.equal(await status.innerText(), 'Выбрано: 0 из 0');
  }
  const id = await bx.evaluate(() => testPortal.rows.at(-1).ID);
  assert.ok(!reads(await readLog(bx)).includes(id), 'An absent chat must not be inherited as an unfinished check');
  const moved = () => bx.evaluate(done => JSON.parse(localStorage.getItem('pena.dialogControl.v1.tasks'))
    .filter(item => item.folderId === done).map(item => item.taskId), done);
  await bx.evaluate(id => testPortal.change(id, '5', new Date(Date.now() - 300).toISOString(), true), id);
  await bx.waitForTimeout(950);
  assert.deepEqual(await moved(), []);
  assert.equal(await panel.locator('.pena-automation-ticket-heading').count(), 0);
  await bx.evaluate(id => testPortal.restore(id), id);
  if (missing === 'manual') {
    await accept(bx, id).waitFor();
    assert.deepEqual(await moved(), []);
    await accept(bx, id).click();
  }
  await bx.waitForFunction(done => JSON.parse(localStorage.getItem('pena.dialogControl.v1.tasks'))
    .some(item => item.folderId === done), done);
  assert.deepEqual(await moved(), [id]);
  assert.deepEqual(errors, []);
  console.log('PASS missing chat restored once, ' + missing + ', handoff=' + handoff);
}

async function launchProfile() {
  context = await chromium.launchPersistentContext('', {channel: 'chromium', headless: true,
    args: ['--disable-extensions-except=' + dir, '--load-extension=' + dir]});
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  const popup = await context.newPage();
  await popup.goto('chrome-extension://' + new URL(worker.url()).host + '/popup.html');
  assert.ok(await popup.evaluate(async () => (await chrome.runtime.sendMessage({channel: 'pena.chrome.portal.v1', action: 'sync'})).ok));
  await popup.close();
}

const dir = mkdtempSync(join(tmpdir(), 'bx24-resorting-'));
let context;
try {
  // The only consent granted in this copy is the intercepted fixture origin.
  files.set('manifest.json', Buffer.from(JSON.stringify({...manifest, host_permissions: [origin + '/*']})));
  for (const [name, bytes] of files) {
    const path = join(dir, name);
    mkdirSync(dirname(path), {recursive: true});
    writeFileSync(path, bytes);
  }
  for (const [missing, handoff] of [
    ['manual', false], ['manual', true], ['auto', true], ['manual', 'immediate'], ['auto', 'immediate']
  ]) {
    await launchProfile();
    await missingChat(context, missing, handoff);
    await context.close();
  }
  for (const scenario of [
    {size: 350}, {size: 300, late: true},
    {size: 0, handoff: true}, {size: 350, handoff: true}, {size: 300, late: true, handoff: true}
  ]) {
    await launchProfile();
    await largePackets(context, scenario);
    await context.close();
  }
  for (const restart of ['', 'manual', 'auto', 'no-pair', 'pull']) {
    await launchProfile();
    await restartWithoutPagehide(context, restart);
    await context.close();
  }
  for (const [saved, restart] of [[0, 'manual'], [50, 'pull']]) {
    await launchProfile();
    await interruptedCache(context, saved, restart);
    await context.close();
  }
  await launchProfile();
  await searchWhileRestoring(context);
  await context.close();
  await launchProfile();
  await coldStart(context);
  await context.close();

  await launchProfile();

  const first = await openPortal(context, {seed: true});
  const initial = await watch(first, true);
  const second = await openPortal(context);
  assert.deepEqual(await watch(second), initial);
  // The old feedback loop issues its first unsolicited detail read after ~3s.
  await second.waitForTimeout(4500);
  const tabs = [first, second];
  await checkBothWindows(tabs, initial, 'warm');

  await changeFromPassiveTab(tabs, '50001', '3');
  await changeFromPassiveTab(tabs, '50001', '5');
  await rejectStale(tabs, '50002');
  await expectOneRead(tabs, '50000', 'owner-first-approval', () => confirmTwice(tabs, '50000', [first, second], count - 1));
  await expectOneRead(tabs, '50003', 'follower-first-approval', () => confirmTwice(tabs, '50003', [second, first], count - 2));
  for (const bx of tabs) await checkPlacements(bx);
  assert.deepEqual(await readLog(second), [], 'The follower started its own verification');
  await first.close();
  await second.evaluate(() => testPortal.change('50000', '3', new Date(Date.now() - 300).toISOString(), true));
  await second.waitForFunction(() => testPortal.calls.some(call => call.ids.includes('50000')));
  await review(second);
  await row(second, '50000').getByText(/Завершены.*В работе/).waitFor();
  await accept(second, '50000').waitFor();
  const handoff = await readLog(second);
  console.log(JSON.stringify({action: 'handoff', sorting: summarize(handoff)}));
  assert.deepEqual(reads(handoff), ['50000'], 'The new owner reloaded unchanged tasks');
  await second.close();

  const other = await openPortal(context, {userId: '8'});
  const data = await exported(other, '8');
  assert.ok(!data.items.some(item => [work, done].includes(item.id) || [work, done].includes(item.folderId)), 'A different user inherited placements');
  assert.equal(data.automation.rules.length, 0);
  assert.deepEqual(data.locks, []);
  assert.deepEqual(data.automation.excludedIds, []);
  assert.equal(data.automation.autoAcceptTransfers, false);
  await other.close();
  const returned = await openPortal(context);
  await checkPlacements(returned);
  assert.deepEqual(errors, []);
  console.log('PASS: stable cross-window review, passive Pull, concurrent approval, owner handoff and account isolation');
} finally {
  await context?.close();
  rmSync(dir, {recursive: true, force: true, maxRetries: 3});
}
