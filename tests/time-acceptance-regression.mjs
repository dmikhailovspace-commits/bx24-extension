import {installTimeVmDependencies} from './lib/time-vm-dependencies.mjs';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { performance } from 'node:perf_hooks';

// Independent server oracle: positional legacy API, a hard 50-row page, no
// synthetic next/total metadata, and entries belonging to several users/dates.
// Baseline mode reads the immutable release tag; it never changes runtime.
const baseline = process.env.PENA_TIME_ACCEPTANCE_BASELINE === '1';
const readRuntime = file => baseline
  ? execFileSync('git', ['-C', 'E:/Codex/ReleaseStaging/bx24-v7.5.85', 'show', `v7.5.93:extension/${file}`], { encoding: 'utf8', maxBuffer: 8000000 })
  : readFileSync(new URL(`../extension/${file}`, import.meta.url), 'utf8');
const injected = readRuntime('injected.js');
const core = vm.createContext({ module: { exports: {} }, Date, setTimeout, clearTimeout });
vm.runInContext(readRuntime('native-time-control.js'), core);
const time = core.module.exports;
const phases = [];
const section = (a, b) => {
  const start = injected.indexOf(a), end = injected.indexOf(b, start);
  assert.ok(start >= 0 && end > start, `Runtime boundary unavailable: ${a}`);
  return injected.slice(start, end);
};
const run = async (name, fn) => {
  const start = performance.now();
  try { phases.push({ name, status: 'PASS', evidence: await fn(), ms: performance.now() - start }); }
  catch (error) { phases.push({ name, status: 'FAIL', error: error.message, ms: performance.now() - start }); }
};
const raw = (id, taskId, seconds = 60, date = '2026-09-07', userId = '7') => ({
  ID: String(id), TASK_ID: String(taskId), USER_ID: userId, SECONDS: seconds,
  CREATED_DATE: `${date}T12:00:00+03:00`, COMMENT_TEXT: ''
});

function loadFixture() {
  // The report and the editable entries are independent responses.
  const state = { now: Date.parse('2026-09-07T12:00:00Z'), scope: 'portal:7',
    report: new Map([['40',600],['41',1200]]), reports: 0, rows: [raw(1,'40',635),raw(2,'41',1235)],
    calls: [], denied:new Set(), missing:false, hold:null };
  class Clock extends Date { static now() { return state.now; } }
  const range = { from: '2026-09-07', to: '2026-09-07' };
  const eligibility = new Map(Array.from({ length: 41 }, (_, i) => [String(i + 1), i !== 40]));
  const context = vm.createContext({ Date: Clock, document: { visibilityState: 'visible' }, navigator: { onLine: true },
    _PENA_TIME_CONTROL: time, _dialogTimeRange: range, _dialogTimePortalDateKey: range.from, _dialogTimeView: 'day', _dialogControlNativeWorkspaceTab: 'time',
    _dialogTimeCache: new Map(), _dialogTimeInFlight: new Map(), _dialogTimeRangeRevisions: new Map(), _dialogTimeTaskRevisions: new Map(), _dialogTimeTaskLogEvidence:new Map(),
    _dialogTimeForcedRefreshes: new Map(), _dialogTimeRangeRechecks: new Map(), _dialogTimePanelRefreshes: new Map(),
    // Simulate a selected project with 41 eligible or historical tasks.
    // Actual first-run/settings gates are covered by time-project-scope-regression.
    _dialogTimeCatalogCursor: 1, _dialogTimeCatalogScope: 'portal:7',
    _getDialogTimeProjectScopeKey: () => state.scope,
    _getDialogTimeCalendarZone: () => ({utcOffsetMinutes:180}),
    _readDialogTimeProjectPreference: () => ({all:false,ids:['10']}),
    _dialogTimeBootstrapToken:null, _dialogTimeProjectCatalogDirty:false, _scheduleDialogTimeElapsedRefresh:()=>{},
    _fetchDialogDayReport: async (end,user,from,period) => {
      assert.equal(from,range.from); assert.equal(end,range.to); assert.equal(user,'7'); assert.equal(period,false);
      state.reports++;
      const rows = Array.from(state.report,([taskId,seconds])=>({taskId,seconds,groupId:'10'}));
      rows.push({taskId:'5000',seconds:3600,groupId:'15'});
      if (state.hold) {const hold=state.hold;state.hold=null;await hold;}
      if (state.error) return {error:state.error};
      return {rows};
    },
    _dialogTimeProjectTaskIds: new Set(eligibility.keys()),
    _isDialogTimeProjectTask: id => eligibility.has(String(id)),
    _isDialogTimeWritableTask: id => eligibility.has(String(id)),
    _getDialogTimeContactExceptionTaskIds: () => new Set(), _readDialogTimeManualDraft: () => ({}),
    _ensureDialogTimeProjectCatalog: async () => true,
    _DIALOG_TIME_LOGGED_TTL_MS: 10000, _DIALOG_TIME_EMPTY_TTL_MS: 120000, _DIALOG_TIME_FIRST_WAVE_SIZE: 16, _DIALOG_TIME_WAVE_SIZE: 50,
    _PENA_TIME_CACHE_TTL_MS: 120000, _getCurrentBitrixUserId: () => '7', _getDialogNativeSharedAuditScopeKey: () => state.scope,_getDialogTimeIdentityScopeKey:()=>state.scope,
    _dialogTimeTaskEligibility: eligibility, _dialogTimeTaskTitles: new Map([...eligibility.keys()].map(id => [id, `Task ${id}`])),
    _getDialogTimeTaskEligibilityForDisplay: id => eligibility.get(id) === true,
    _readDialogTimeVisits: () => [], _dialogTimeManualSelectedTask: null, _readDialogTimeTracker: () => null, _getActiveDialogTimeActivity: () => null,
    _getDialogRecentUniqueMeta: () => [], _queueDialogTimeUiSync: () => {}, _loadDialogTimeTaskTitles: async () => {},
    _getDialogTimeFriendlyError: e => e.message, _isBxRestBatchPressureError: e => /TIMEOUT|LIMIT|NETWORK/.test(e.code || ''),
    _sleepDialogControl: async () => {},
    _buildDialogTimeWriteFields: (seconds, date) => ({ SECONDS: seconds, CREATED_DATE: `${date}T12:00:00+03:00` }),
    _callDialogTimeElapsedPages: async paramsList => {
      state.calls.push(paramsList.map(p => String(p[0])));
      const pages = paramsList.map(p => {
        assert.ok(Array.isArray(p));
        const rows = state.rows.filter(r => String(r.TASK_ID) === String(p[0]) && r.CREATED_DATE >= p[2]['>=CREATED_DATE'] && r.CREATED_DATE < p[2]['<CREATED_DATE'] && Number(r.USER_ID) === p[2].USER_ID);
        return { data: structuredClone(rows.slice((p[4].NAV_PARAMS.iNumPage - 1) * 50, p[4].NAV_PARAMS.iNumPage * 50)) };
      });
      if (state.missing) return pages.map((page, i) => i === 0 ? undefined : page);
      if (paramsList.some(p => state.denied.has(String(p[0])))) throw Object.assign(new Error('Denied'), {
        code: 'ACCESS_DENIED', partialPages: pages.map((p, i) => state.denied.has(String(paramsList[i][0])) ? undefined : p),
        partialErrors: paramsList.map(p => state.denied.has(String(p[0])) ? Object.assign(new Error('Denied'), { code: 'ACCESS_DENIED' }) : null)
      });
      return pages;
    }
  });
  installTimeVmDependencies(context, injected);
  context._dialogTimeTaskRevisions.version = 0;
  const names = ['_conflictingDialogDayReport','_readDialogDayReport','_loadDialogReportEntries', '_getDialogTimeWorkingTaskIds', '_getDialogTimeCacheKey', '_setDialogTimeCacheRecord', '_hasDialogTimeVerifiedData', '_loadDialogTimeRange', '_invalidateDialogTimeCachesForDates'];
  for (const name of names) {
    const marker = new RegExp(`\\t(?:async )?function ${name}\\(`).exec(injected);
    assert.ok(marker, `Missing function ${name}`);
    const end = injected.indexOf('\n\t}', marker.index) + 4;
    vm.runInContext(injected.slice(marker.index, end), context);
  }
  const load = async options => {
    const data = await context._loadDialogTimeRange(range,options);
    await new Promise(resolve => setImmediate(resolve));
    assert.ok(!data?.reading, 'Editor should settle on this turn');
    return data;
  };
  return { state, context, range, load, record: () => context._dialogTimeCache.get(context._getDialogTimeCacheKey(range)) };
}

await run('legacy getlist accepts positional payload and reaches all 127 own entries without pagination hints', async () => {
  const database = Array.from({ length: 127 }, (_, i) => raw(i + 1, '400', 60));
  database.push(raw(800, '400', 9000, '2026-09-07', '8'), raw(801, '400', 9000, '2026-09-06'));
  const calls = [];
  const data = await time.loadElapsedItems({ from: '2026-09-07', to: '2026-09-07', userId: '7', taskIds: ['400'], callPages: async jobs => jobs.map(params => {
    assert.ok(Array.isArray(params), 'Bitrix legacy getlist parameters must be positional, not named');
    assert.equal(params.length, 5); assert.equal(params[0], 400);
    const filter = params[2], nav = params[4]?.NAV_PARAMS;
    assert.equal(filter.USER_ID, 7); assert.equal(nav.nPageSize, 50);
    assert.equal(filter['>=CREATED_DATE'], '2026-09-07T00:00:00');
    assert.equal(filter['<CREATED_DATE'], '2026-09-08T00:00:00');
    assert.ok(Number.isInteger(nav.iNumPage) && nav.iNumPage >= 1);
    assert.ok(params[3].includes('USER_ID'));
    calls.push(nav.iNumPage);
    const rows = database.filter(r => Number(r.USER_ID) === filter.USER_ID && r.CREATED_DATE >= filter['>=CREATED_DATE'] && r.CREATED_DATE < filter['<CREATED_DATE']);
    return { data: rows.slice((nav.iNumPage - 1) * 50, nav.iNumPage * 50) };
  }) });
  assert.equal(data.entryCount, 127); assert.equal(data.totalSeconds, 127 * 60);
  assert.deepEqual(calls, [1, 2, 3]);
  return { entries: data.entryCount, totalSeconds: data.totalSeconds, pageRequests: calls };
});

await run('defensive author/date filtering does not count foreign or out-of-range elapsed records', async () => {
  const data = await time.loadElapsedItems({ from: '2026-09-07', to: '2026-09-07', userId: '7', taskIds: ['400'], callPages: async () => [{ data: [raw(1, '400'), raw(2, '400', 900, '2026-09-07', '8'), raw(3, '400', 900, '2026-09-06'), raw(4, '999', 900)] }] });
  assert.equal(data.entryCount, 1); assert.equal(data.totalSeconds, 60);
  return { acceptedOwnEntries: 1, rejectedForeignDateOrTaskEntries: 3 };
});

await run('confirmed historical elapsed remains visible when task time tracking is now disabled', async () => {
  const context = vm.createContext({ _getDialogTimeIdentityScopeKey:()=> 'portal:7', _PENA_TIME_CONTROL: time, _getDialogTimeTaskEligibilityForDisplay: id => id !== '401' });
  installTimeVmDependencies(context, injected);
  vm.runInContext(section('\tfunction _hasDialogTimeVerifiedData(', '\n\tfunction _formatDialogTimeDate('), context);
  const actual = time.reportSummary([{taskId:'400',seconds:600},{taskId:'401',seconds:1200}],{from:'2026-09-07',to:'2026-09-07'});
  const journal = time.aggregateElapsedItems([raw(1, '400', 635), raw(2, '401', 1235)]);
  assert.equal(context._hasDialogTimeVerifiedData({data:journal,hasVerifiedData:true}),false);
  Object.assign(actual,{items:journal.items,entryCount:journal.entryCount,detailsPending:false});
  assert.equal(context._hasDialogTimeVerifiedData({data:actual,hasVerifiedData:true}),true);
  assert.equal(actual.entryCount,2,'Changing ALLOW_TIME_TRACKING to N must not erase existing own time');
  assert.equal(actual.totalSeconds,1800);
  return { enabledTaskSeconds: 600, historicalDisabledTaskSeconds: 1200, totalSeconds: actual.totalSeconds };
});

if (!baseline) {
  await run('repeating full page fails after two requests instead of consuming 100 pages', async () => {
    let calls = 0;
    await assert.rejects(time.loadElapsedItems({ from: '2026-09-07', to: '2026-09-07', userId: '7', taskIds: ['400'], callPages: async jobs => jobs.map(() => { calls++; return { data: Array.from({ length: 50 }, (_, i) => raw(i + 1, '400')) }; }) }));
    assert.equal(calls, 2); return { requestsBeforeFailure: calls, baselineRequests: 100 };
  });
  await run('one module report covers 41 tasks including unseen and historical; only reported rows need an editor read', async () => {
    const f = loadFixture();
    const data = await f.load();
    assert.equal(data.totalSeconds,1800); assert.equal(data.entryCount,2);
    assert.equal(data.coverage.complete,true); assert.equal(data.coverage.checkedTasks,2);
    assert.equal(f.state.reports,1);
    assert.deepEqual([...new Set(f.state.calls.flat())].sort(),['40','41']);
    assert.equal(data.items.reduce((n,item)=>n+item.seconds,0),1870);
    const calls=f.state.calls.length; await f.load();
    assert.equal(f.state.reports,1);assert.equal(f.state.calls.length,calls);
    return {expectedSeconds:1800,actualSeconds:data.totalSeconds,reportedTasks:2,projectTasks:41,freshReopenRequests:0};
  });
  await run('fresh report is reused, then a revision, expiry and manual refresh catch missed events', async () => {
    const f=loadFixture();await f.load();
    f.state.rows[0].SECONDS=900; f.state.report.set('40',900);
    f.state.now+=29999;
    assert.equal((await f.load()).totalSeconds,1800); assert.equal(f.state.reports,1);
    f.context._dialogTimeTaskRevisions.version++;
    assert.equal((await f.load()).totalSeconds,2100); assert.equal(f.state.reports,2);
    f.state.rows.push(raw(3,'30',300)); f.state.report.set('30',300);
    f.state.now+=30000;
    const renewed=await f.load();
    assert.equal(renewed.totalSeconds,2400);assert.equal(renewed.entryCount,3);
    f.state.rows.push(raw(4,'29',60)); f.state.report.set('29',60);
    const manual=await f.load({force:true}); assert.equal(manual.totalSeconds,2460); assert.equal(manual.entryCount,4);
    assert.equal(f.state.reports,4);
    return {moduleReads:f.state.reports, freshRequests:0, actualFinalSeconds:manual.totalSeconds};
  });
  for (const failure of ['denied','missing']) await run(failure+' editor responses never replace the module total or present partial edits', async () => {
    const f=loadFixture();
    if (failure==='missing') f.state.missing=true; else f.state.denied.add('40');
    const data=await f.load();
    assert.equal(data.totalSeconds,1800); assert.equal(data.detailsError,true);
    assert.equal(data.items.length,0); assert.equal(data.entryCount,null);
    assert.equal(f.record().status,'ready');assert.equal(f.state.reports,1);
    return {totalSeconds:1800,editorAvailable:false};
  });
  await run('a module failure never falls back to journal data or a false zero', async () => {
    const f=loadFixture();f.state.error='REPORT_INVALID';
    await assert.rejects(f.load()); assert.equal(f.record().status,'error');
    assert.ok(!f.record().data);assert.equal(f.state.calls.length,0);
    f.state.error='';assert.equal((await f.load()).totalSeconds,1800);
    f.state.error='REPORT_INVALID';await assert.rejects(f.load({force:true}));
    assert.equal(f.record().status,'error');assert.equal(f.record().data.totalSeconds,1800);
    return {retained:1800};
  });
  await run('a late read cannot erase a post-write module confirmation', async () => {
    const f=loadFixture(); await f.load();
    let release;f.state.hold=new Promise(resolve=>{release=resolve;});
    const oldRead=f.context._loadDialogTimeRange(f.range,{force:true});
    await Promise.resolve(); assert.equal(f.state.reports,2);
    f.context._invalidateDialogTimeCachesForDates(f.range.from,{taskId:'40'});
    assert.equal(f.record().data.totalSeconds,1800);assert.equal(f.record().data.entryCount,null);
    f.state.rows[0].SECONDS=900; f.state.report.set('40',900);
    assert.equal((await f.load({force:true})).totalSeconds,2100);
    release(); assert.equal(await oldRead,null);
    assert.equal(f.record().data.totalSeconds,2100);assert.equal(f.record().data.entryCount,2);
    return {expectedConfirmedSeconds:2100,actualConfirmedSeconds:f.record().data.totalSeconds};
  });
  await run('identity switch during a read discards the old response', async () => {
    const f = loadFixture(); await f.load();
    const previousKey = f.context._getDialogTimeCacheKey(f.range);
    f.state.rows[0].SECONDS = 900; f.state.report.set('40',900);
    let release; f.state.hold = new Promise(resolve => { release = resolve; });
    const oldRead = f.context._loadDialogTimeRange(f.range, { force: true });
    await Promise.resolve(); assert.equal(f.state.reports,2); f.state.scope = 'portal:8'; release(); assert.equal(await oldRead,null);
    assert.equal(f.context._dialogTimeCache.get(previousKey).data.totalSeconds, 1800);
    assert.equal(f.record(), undefined, 'New identity must not inherit the old confirmed total');
    return { previousConfirmedSeconds: 1800, lateDataPublished: false };
  });
}

// This diagnostic records the old discovery hole without demanding that a fast
// first-paint working set itself become a full scan. Full-load acceptance belongs
// at _loadDialogTimeRange, which is allowed to resolve a bounded background scan.
if (baseline) await run('baseline coverage observation: unseen task 40 and historical task 41', async () => {
  const eligibility = new Map(Array.from({ length: 41 }, (_, i) => [String(i + 1), i !== 40]));
  const context = vm.createContext({ _PENA_TIME_CONTROL: time, _dialogTimeCache: new Map(), _dialogTimeRange: { from: '2026-09-07', to: '2026-09-07' },
    _getDialogTimeTaskEligibilityForDisplay: id => eligibility.get(id) === true,
    _getDialogTimeEligibleTaskIds: () => [...eligibility].filter(([, enabled]) => enabled).map(([id]) => id),
    _readDialogTimeVisits: () => [], _dialogTimeManualSelectedTask: null,
    _readDialogTimeTracker: () => null, _getActiveDialogTimeActivity: () => null,
    _getDialogRecentUniqueMeta: () => Array.from({ length: 41 }, (_, i) => ({ taskId: String(i + 1), isTask: true, lastMessageTs: 100 - i }))
  });
  vm.runInContext(section('\tfunction _getDialogTimeWorkingTaskIds(', '\n\tfunction _getDialogTaskKeysetCursor('), context);
  const taskIds = context._getDialogTimeWorkingTaskIds();
  const data = await time.loadElapsedItems({ taskIds, from: '2026-09-07', to: '2026-09-07', userId: '7', callPages: async jobs => jobs.map(params => ({ data: Number(params.TASKID ?? params[0]) === 40 ? [raw(1, '40', 600)] : Number(params.TASKID ?? params[0]) === 41 ? [raw(2, '41', 1200)] : [] })) });
  return { accessibleTasks: 41, queriedTasks: taskIds.length, expectedSeconds: 1800, actualSeconds: data.totalSeconds, unseenEligibleQueried: taskIds.includes('40'), historicalDisabledQueried: taskIds.includes('41') };
});

if (baseline) await run('baseline freshness observation: external write remains stale through seven 15-second polls', async () => {
  let now = 1000000, serverSeconds = 600, restCalls = 0;
  const range = { from: '2026-09-07', to: '2026-09-07' };
  class Clock extends Date { static now() { return now; } }
  const cache = new Map();
  const context = vm.createContext({ Date: Clock, _PENA_TIME_CONTROL: time, _dialogTimeRange: range,
    _getCurrentBitrixUserId: () => '7', _getDialogTimeCacheKey: () => '7:2026-09-07:2026-09-07',
    _dialogTimeCache: cache, _dialogTimeInFlight: new Map(), _PENA_TIME_CACHE_TTL_MS: 120000,
    _getDialogTimeWorkingTaskIds: () => ['1'], _queueDialogTimeUiSync: () => {},
    _loadDialogTimeTaskTitles: async () => {}, _getDialogTimeFriendlyError: e => e.message,
    _setDialogTimeCacheRecord: (key, record) => cache.set(key, record),
    _callDialogTimeElapsedPages: async () => { restCalls++; return [{ data: [raw(1, '1', serverSeconds)] }]; }
  });
  vm.runInContext(section('\tconst _dialogTimeForcedRefreshes = ', '\n\tfunction _setDialogTimeRange('), context);
  await context._loadDialogTimeRange(range);
  serverSeconds = 1800;
  const polls = [];
  for (let seconds = 15; seconds <= 120; seconds += 15) {
    now = 1000000 + seconds * 1000;
    const data = await context._loadDialogTimeRange(range);
    polls.push({ secondsAfterExternalWrite: seconds, displayedSeconds: data.totalSeconds, elapsedRequests: restCalls });
  }
  return { externalExpectedSeconds: 1800, firstFreshPollSeconds: polls.find(p => p.displayedSeconds === 1800)?.secondsAfterExternalWrite, polls, timing: 'Virtual clock; no network latency or browser wall-time measurement.' };
});

if (baseline) await run('baseline pagination observation: repeated server page consumes the entire 100-page allowance', async () => {
  let requests = 0, rejected = '';
  const page = Array.from({ length: 50 }, (_, i) => raw(i + 1, '400'));
  try {
    await time.loadElapsedItems({ from: '2026-09-07', to: '2026-09-07', userId: '7', taskIds: ['400'], callPages: async jobs => jobs.map(() => { requests++; return { data: page }; }) });
  } catch (error) { rejected = error.message; }
  assert.ok(rejected, 'A repeating full page must never become complete data');
  return { requests, uniqueServerEntries: 50, rejected, timing: 'Immediate in-memory server responses; request count is the measured cost.' };
});

mkdirSync('tests/artifacts', { recursive: true });
const report = { runtime: baseline ? 'v7.5.93 immutable tag' : 'current workspace', baseline, phases, limitations: 'VM/API contract acceptance; no live Bitrix or user-visible browser timing.' };
writeFileSync(`tests/artifacts/time-acceptance-${baseline ? 'baseline-v7.5.93' : 'current'}.json`, JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
if (!baseline && phases.some(p => p.status === 'FAIL')) process.exitCode = 1;
