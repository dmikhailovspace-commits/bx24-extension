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

// Expose the existing entry points in the isolated page. All storage, time,
// sorting and identity decisions still run in the extension under test.
const injected = source.replace(boot, boot + `
  window.identityProbe = {
    scope: _getDialogTimeIdentityScopeKey,
    open: _openDialogAutomation,
    save: items => _saveDialogControlItemsForMode('tasks', items),
    config: () => _dialogAutomationKey('tasks'),
    review: () => _applyDialogAutomation('tasks', _getDialogControlItemsForMode('tasks'), null, null, true),
    merge: (rows, readAt = Date.now()) => _mergeDialogTaskCatalogRows(rows, {
      scope: _getDialogTimeIdentityScopeKey(), readAt, revisions: new Map(_dialogAutomationTaskRevisions)
    }),
    replica: rows => _applyReviewReplica(_getDialogTimeIdentityScopeKey(), rows),
    title: id => _getDialogRecentMeta('chat' + id)?.displayTitle,
    fresh: _getFreshDialogTimeTaskEligibility,
    ttl: _DIALOG_TIME_TASK_ELIGIBILITY_TTL_MS,
    keys: () => ({
      timer: _getDialogTimeScopedStorageKey(_PENA_TIME_TRACKER_KEY),
      draft: _getDialogTimeScopedStorageKey(_PENA_TIME_MANUAL_DRAFT_KEY)
    }),
    time: () => ({
      timer: _readDialogTimeTracker({fresh:true})?.title || '',
      draft: _readDialogTimeManualDraft()?.title || ''
    })
  };`);

const failures = [];
const server = await startHarnessServer();
let browser;
async function scenario(name, run) {
  const bx = await browser.newPage();
  const errors = collectPageErrors(bx);
  bx.setDefaultTimeout(6000);
  try {
    await bx.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin !== server.baseUrl) {
        errors.push('Unexpected external request to ' + url.origin);
        return route.abort();
      }
      if (url.pathname === '/extension/injected.js') {
        return route.fulfill({contentType:'application/javascript', body:injected});
      }
      return route.continue();
    });
    await bx.goto(server.baseUrl + '/tests/native-consistency-harness.html?mode=tasks&nativeCatalog=1&passThrough=1&lazyNative=1&skipInitialMount=1');
    await bx.waitForFunction(() => window.identityProbe && window.nativeCustomEventHandlers.get('onPullEvent-tasks')?.length);
    assert.equal(await bx.evaluate(() => identityProbe.scope()), new URL(server.baseUrl).host + '~7');
    await run(bx);
    assert.deepEqual(errors, []);
    console.log('PASS', name);
  } catch (error) {
    failures.push(name);
    console.error('FAIL', name, error.message, errors);
  } finally {
    await bx.close();
  }
}

function seedReview() {
  const p = identityProbe;
  const rules = ['3', '5'].map(status => ({
    id:'rule-' + status, enabled:true, folderId:'folder:' + status, name:'State ' + status, match:'all',
    conditions:[{field:'status', op:'eq', value:status}]
  }));
  const tasks = Array.from({length:61}, (_, i) => ({
    id:String(870000 + i), chatId:String(870000 + i), title:'Private task ' + i, status:'5',
    createdBy:'7', responsibleId:'7', auditors:[], accomplices:[], groupId:'1', priority:'1', deadline:'',
    changedDate:new Date(Date.now()-1000).toISOString()
  }));
  localStorage.setItem(p.config(), JSON.stringify({version:1, rules, excludedIds:[], autoAcceptTransfers:false}));
  p.save([
    ...rules.map(rule => ({id:rule.folderId, type:'folder', title:rule.name})),
    ...tasks.map(task => ({id:'chat' + task.chatId, taskId:task.id, title:task.title,
      folderId:rules[0].folderId, automationHandled:true}))
  ]);
  p.merge(tasks);
  p.review();
  p.open();
}

async function replaceLogin(bx) {
  await bx.evaluate(() => window.replaceNativeAuditSource('8'));
  const live = await bx.evaluate(() => [BX.message('USER_ID'), identityProbe.scope()]);
  assert.equal(live[0], '8');
  assert.notEqual(live[1], new URL(server.baseUrl).host + '~7');
}

try {
  browser = await chromium.launch({headless:true});

  await scenario('A replacement login clears all 61 previous proposals', async bx => {
    await bx.evaluate(seedReview);
    await bx.getByRole('tab', {name:'Пересортировка', exact:true}).click();
    const visible = bx.locator('.pena-automation-ticket-heading:visible');
    await bx.waitForFunction(() => document.querySelectorAll('.pena-automation-ticket-heading input:enabled').length === 61);
    assert.equal(await visible.count(), 61);
    assert.match(await visible.first().textContent(), /Private task/);
    await replaceLogin(bx);
    await visible.first().waitFor({state:'hidden', timeout:4500});
    assert.equal(await visible.count(), 0);
    assert.equal(await bx.locator('.pena-automation-overlay').filter({hasText:'Private task'}).count(), 0);
  });

  await scenario('A replacement login cannot read the previous timer or draft', async bx => {
    const keys = await bx.evaluate(() => {
      const keys = identityProbe.keys();
      localStorage.setItem(keys.timer, JSON.stringify({taskId:'870000', title:'Private timer', startedAt:Date.now()-100000}));
      localStorage.setItem(keys.draft, JSON.stringify({taskId:'870001', title:'Private draft', minutes:'40'}));
      return keys;
    });
    assert.deepEqual(await bx.evaluate(() => identityProbe.time()), {timer:'Private timer', draft:'Private draft'});
    await replaceLogin(bx);
    const after = await bx.evaluate(() => ({keys:identityProbe.keys(), data:identityProbe.time()}));
    assert.deepEqual(after.data, {timer:'', draft:''});
    assert.notEqual(after.keys.timer, keys.timer);
    assert.notEqual(after.keys.draft, keys.draft);
  });

  for (const path of ['merge', 'replica']) {
    if (path === 'replica' && process.env.PENA_EXTENSION_DIR && !source.includes('_applyReviewReplica(')) {
      console.log('SKIP: the comparison build predates cross-window replicas');
      continue;
    }
    await scenario('Rule-only ' + path + ' cannot renew time permissions', async bx => {
      await bx.clock.install();
      const initial = await bx.evaluate(() => {
        const p = identityProbe;
        window.timeTasks = ['870101', '870102'].map(id => ({
          id, chatId:id, title:'Original', status:'5', createdBy:'7',
          changedDate:new Date(Date.now()-1000).toISOString()
        }));
        p.merge(timeTasks.map((row, i) => ({...row, ALLOW_TIME_TRACKING:i ? 'N' : 'Y'})));
        return {expires:Date.now()+p.ttl+1000, flags:timeTasks.map(row => p.fresh(row.id))};
      });
      assert.deepEqual(initial.flags, [true, false]);
      await bx.clock.setSystemTime(new Date(initial.expires));
      const result = await bx.evaluate(path => {
        const p = identityProbe, at = Date.now();
        const flags = () => timeTasks.map(row => p.fresh(row.id));
        const expired = flags();
        const rows = timeTasks.map(row => ({...row, title:'Rules only', changedDate:new Date(at-500).toISOString()}));
        if (path === 'merge') p.merge(rows);
        else p.replica(rows.map(row => ({
          id:'chat' + row.id, taskId:row.id, at, changedAt:Date.parse(row.changedDate),
          facts:{title:row.title, status:row.status, createdBy:row.createdBy}
        })));
        const updated = timeTasks.map(row => p.title(row.id));
        const afterRules = flags();
        const response = rows.map(row => ({...row, changedDate:new Date(at-100).toISOString()}));
        p.merge(response.map((row, i) => ({...row, ALLOW_TIME_TRACKING:i ? 'Y' : 'N'})));
        const confirmed = flags();
        // The portal can assign the same CHANGED_DATE to overlapping reads.
        p.merge(response.map((row, i) => ({...row, ALLOW_TIME_TRACKING:i ? 'N' : 'Y'})), at-100);
        return {expired, updated, afterRules, confirmed, afterLateReply:flags()};
      }, path);
      assert.deepEqual(result.expired, [null, null], 'The initial permissions must expire before the rules refresh');
      assert.deepEqual(result.updated, ['Rules only', 'Rules only']);
      assert.deepEqual(result.afterRules, [null, null], 'Rule-only data renewed the previous permission');
      assert.deepEqual(result.confirmed, [false, true], 'An explicit time flag must update both tasks');
      assert.deepEqual(result.afterLateReply, [false, true], 'An older reply replaced a fresh time flag');
    });
  }
} finally {
  await browser?.close();
  await server.close();
}
assert.deepEqual(failures, [], 'Failed identity and tracking checks: ' + failures.join(', '));
