import {installTimeVmDependencies} from './lib/time-vm-dependencies.mjs';
import {report as moduleReport} from './lib/report-fixture.mjs';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
const require=createRequire(import.meta.url), model=require('../extension/native-time-control.js');
const source=readFileSync(new URL('../extension/injected.js',import.meta.url),'utf8');
const day='2026-09-08', range={from:day,to:day}, at=Date.parse(day+'T10:00:00Z');
const plain=value=>JSON.parse(JSON.stringify(value));
function extract(name) {
 const start=source.search(new RegExp('\\t(?:async )?function '+name+'\\('));
 assert.ok(start>=0,name);
 const next=/\n\t(?:async )?function /.exec(source.slice(start+1));
 return source.slice(start,next?start+1+next.index:undefined);
}
function fixture(storage=new Map()) {
 const s={user:'7',portal:'portal.test',configured:true,reads:0,eligibility:true,checks:[],writes:[],draft:{},tracker:null,hold:null,clock:at,finishCalls:0};
 const key=(prefix,date='')=>s.user?`${s.portal}:${prefix}.${s.user}.${date}`:'';
 const a={Date:class extends Date {static now(){return s.clock;}},Map,Set,Promise,Number,String,Math,Array,JSON,setTimeout:()=>0,clearTimeout:()=>{},
  _PENA_TIME_CONTROL:model,_PENA_TIME_VISITS_KEY:'visits',_PENA_TIME_MANUAL_DRAFT_KEY:'manual',
  localStorage:{getItem:k=>{s.reads++;return storage.get(k)||null;}},
  _getDialogTimeScopedStorageKey:key,_getDialogTimeIdentityScopeKey:()=>s.user?`${s.portal}~${s.user}`:'',
  _getDialogTimeProjectScopeKey:()=>s.configured&&s.user?`${s.portal}~${s.user}:projects:1:g0`:'',
  _dialogTimeCatalogCursor:1,_dialogTimeCatalogScope:'portal.test~7:projects:1:g0',_dialogTimeProjectTaskIds:new Set(['101']),
  _getDialogTimeSelectedRange:()=>range,_getDialogTimeTodayKey:()=>day,_dialogTimeRange:range,
  _readDialogTimeManualDraft:()=>structuredClone(s.draft),_readDialogTimeTracker:opts=>{if(opts?.fresh)s.freshTrackerRead=true;return structuredClone(s.tracker);},
  _dialogTimeTaskTitles:new Map(),_getDialogTimeTaskEligibilityForDisplay:()=>true,_getFreshDialogTimeTaskEligibility:()=>true,
  _getDialogRecentUniqueMeta:()=>[],_getDialogControlItemsForMode:()=>[],_isDialogControlFolder:()=>false,
  _extractTaskIdFromTaskUrl:()=>'',normId:id=>String(id||''),
  _getDialogTimeEligibleTaskIds:()=>[...a._dialogTimeTaskTitles.keys()],_dialogTimeTaskChatDialogIds:new Map(),
  _isDialogTimePlaceholderTaskTitle:(_id,title)=>!title,_getDialogTimeTaskTitle:(id,title)=>a._dialogTimeTaskTitles.get(id)||title||`Задача #${id}`,
  _getDialogTimeTaskChatDialogId:()=>'',_dialogTimeManualSelectedTask:null,
  _dialogTimeActionInFlight:false,_dialogTimeManualError:'',_dialogTimeManualRetryConfirmKey:'',
  _dialogTimeActiveManualWriteIntent:null,_dialogTimeAcknowledgedManualMemory:null,
  _dialogTimeManualSearchQuery:'',_dialogTimeManualSearchResults:[],_dialogControlNativeSwitcherNode:null,_dialogTimeView:'day',
  _queueDialogTimeUiSync:()=>{},_showDialogDockToast:()=>{},_scheduleDialogTimeAccountingRecovery:()=>{},
  navigator:{locks:{request:async(_name,options,action)=>{s.lockOptions=options;if(s.lockHold)await s.lockHold;return action({});}}},
  _recoverDialogTimeContactAccounting:async()=>true,
  _finishDialogTimeAcknowledgedManualWrite:async()=>{s.finishCalls++;return s.finishGate||true;},
  _ensureDialogTimeTaskEligibility:async(id,options)=>{s.checks.push({id,options});if(s.hold)await s.hold;return s.eligibility;},
  _writeDialogTimeManualDraft:draft=>{s.draft=structuredClone(draft);return true;},_getDialogTimeWriteIntentKey:()=>'',
  _callBxRestMethod:async(method,params)=>{s.writes.push({method,params});return '901';},
  _buildDialogTimeWriteFields:seconds=>({SECONDS:seconds}),_getDialogTimeSavedItemId:id=>String(id),
  _invalidateDialogTimeCachesForDates:(...args)=>{s.invalidated=plain(args);},
  _isDialogTimeDefiniteWriteFailure:()=>true,_getDialogTimeFriendlyError:e=>e.message,_loadDialogTimeRange:async selected=>{s.refreshed=plain(selected);},
  _withDialogTimeTrackerLock:async action=>action(s.tracker),_writeDialogTimeTracker:value=>{s.tracker=value;return true;},
  _rememberDialogTimeTaskVisit:()=>{},_ensureDialogTimeTrackerTick:()=>{},_dialogTimeTrackerCancelConfirmTaskId:'',
 };
 vm.createContext(a);
 const names=['_readDialogTimeVisits','_isDialogTimeProjectTask','_getDialogTimeContactExceptionTaskIds','_getDialogTimeWritableTaskIds','_isDialogTimeWritableTask','_getDialogTimeWorkingTaskIds','_getDialogTimeLocalTaskSearchResults','_getDialogTimeTaskCandidates','_withDialogTimeManualWriteLock','_addDialogTimeManualEntry','_commitDialogTimeManualEntry','_startDialogTimeTracker'];
 installTimeVmDependencies(a, source); vm.runInContext(names.map(extract).join('\n'),a);
 return {a,s,storage,visits:(rows,date=day)=>storage.set(key('visits',date),JSON.stringify(rows))};
}
const contact=(id,count=1,last=at)=>({taskId:String(id),title:`Задача ${id}`,visits:count,lastQualifiedAt:last,visitedAt:last});
const report={sourceSha256:createHash('sha256').update(source).digest('hex'),phases:[],limitations:['Controlled SDK and local Chromium; no live Bitrix portal was used.']};
async function phase(name,fn){try{const result=await fn();report.phases.push({name,status:'PASS',...result});}catch(e){report.phases.push({name,status:'FAIL',error:e.stack});throw e;}}
try {
 await phase('qualified foreign contact is writable without expanding project membership',()=>{
  const {a,visits}=fixture();visits([contact(5)]);
  assert.equal(a._isDialogTimeProjectTask('5'),false);assert.equal(a._isDialogTimeWritableTask('5',day),true);
  assert.deepEqual(plain(a._getDialogTimeWorkingTaskIds(range)),['5','101']);assert.deepEqual([...a._dialogTimeProjectTaskIds],['101']);
 });
 await phase('unqualified counters, open-only rows and accounting placeholders cannot authorize writes',()=>{
  const {a,visits}=fixture();visits([contact(5,3,0),contact(6,0),{taskId:'7',visits:0,accountedEntries:[{id:'77',cutoffAt:at}]}]);
  for(const id of ['5','6','7','8'])assert.equal(a._isDialogTimeWritableTask(id,day),false,id);
  assert.deepEqual(plain(a._getDialogTimeWorkingTaskIds(range)),['7','101']);
 });
 await phase('contact permission is day-, portal-, user- and setup-scoped',()=>{
  const {a,s,visits}=fixture();visits([contact(5)]);assert.equal(a._isDialogTimeWritableTask('5','2026-09-09'),false);
  s.user='8';assert.equal(a._isDialogTimeWritableTask('5',day),false);s.user='7';s.portal='other.test';assert.equal(a._isDialogTimeWritableTask('5',day),false);
  s.portal='portal.test';s.configured=false;assert.equal(a._isDialogTimeWritableTask('5',day),false);assert.deepEqual(plain(a._getDialogTimeWorkingTaskIds(range)),[]);
 });
 await phase('accounted contact and next-day receipt survive reload without granting receipt-only writes',()=>{
  const f=fixture();f.visits(model.markActivityAccounted([contact(5)],'task:5',at+1000,{itemId:'901'}));
  f.visits(model.markActivityAccounted([],'task:9',at+1000,{itemId:'902'}),'2026-09-09');
  const {a}=fixture(f.storage);assert.equal(a._isDialogTimeWritableTask('5',day),true);
  assert.ok(a._getDialogTimeWorkingTaskIds({from:'2026-09-09',to:'2026-09-09'}).includes('9'));
  assert.equal(a._isDialogTimeWritableTask('9','2026-09-09'),false);
 });
 await phase('ordinary draft is excluded; scoped intent and persisted timer are read-only exceptions',()=>{
  const {a,s}=fixture();s.draft={taskId:'12',dateKey:day};assert.deepEqual(plain(a._getDialogTimeWorkingTaskIds(range)),['101']);
  s.draft.pendingWrite={taskId:'12',dateKey:day,scope:'other~7'};assert.deepEqual(plain(a._getDialogTimeWorkingTaskIds(range)),['101']);
  s.draft.pendingWrite.scope='portal.test~7';s.tracker={taskId:'13',dateKey:day};
  assert.deepEqual(plain(a._getDialogTimeWorkingTaskIds(range)),['12','13','101']);assert.equal(s.freshTrackerRead,true);
  assert.equal(a._isDialogTimeWritableTask('12',day),false);assert.equal(a._isDialogTimeWritableTask('13',day),false);
 });
 await phase('4149 titles use one contact ledger read per search and no reads for supplied render visits',()=>{
  const {a,s,visits}=fixture();const rows=[contact(4000)];visits(rows);
  a._dialogTimeProjectTaskIds=new Set(Array.from({length:149},(_,i)=>String(i+1)));
  a._dialogTimeTaskTitles=new Map(Array.from({length:4149},(_,i)=>[String(i+1),`Задача ${i+1}`]));
  a._dialogTimeTaskChatDialogIds.set('4000','chat4400');
  s.reads=0;const found=a._getDialogTimeLocalTaskSearchResults('4000');assert.deepEqual(found.map(x=>x.taskId).join(','),'4000');assert.equal(s.reads,1);
  s.reads=0;const candidates=a._getDialogTimeTaskCandidates(null,rows);assert.equal(candidates.length,150);assert.equal(s.reads,0);
  return {titles:4149,selected:149,contactExceptions:1,searchLedgerReads:1,renderLedgerReads:0};
 });
 await phase('pending count wins over recency; ties use qualification time then task ID',()=>{
  const rows=[contact(9,1,at+9000),contact(4,3,at),contact(10,2,at+1000),contact(2,2,at+1000),contact(3,2,at+2000)];
  assert.deepEqual(model.selectUntrackedVisits(rows).map(x=>x.taskId),['4','3','2','10','9']);
  const withCutoff=model.selectUntrackedVisits([contact(4,3,at),contact(9,2,at+1000)], [{taskId:'4',recordedEntries:[{id:'90',recordedAt:at+1}]}]);
  assert.deepEqual(withCutoff.map(x=>x.taskId),['9']);
 });
 await phase('ADD revalidates fresh eligibility and writes exactly once for a qualified foreign task',async()=>{
  const {a,s,visits}=fixture();visits([contact(5)]);await a._commitDialogTimeManualEntry({taskId:'5'},0,10,day);
  assert.deepEqual(plain(s.checks),[{id:'5',options:{force:true}}]);
  assert.deepEqual(plain(s.writes),[{method:'task.elapseditem.add',params:{TASKID:5,ARFIELDS:{SECONDS:600}}}]);
  const {status,taskId,itemId,dateKey,seconds}=s.draft.pendingWrite;
  assert.deepEqual({status,taskId,itemId,dateKey,seconds},{status:'acknowledged',taskId:'5',itemId:'901',dateKey:day,seconds:600});
  assert.deepEqual(s.invalidated,[day,{taskId:'5'}]);assert.deepEqual(s.refreshed,range);
  assert.equal(a._isDialogTimeProjectTask('5'),false);
 });
 await phase('disabled or unavailable tracking rejects ADD despite a prior contact',async()=>{
  for(const eligibility of [false,null]){const {a,s,visits}=fixture();visits([contact(5)]);s.eligibility=eligibility;await a._commitDialogTimeManualEntry({taskId:'5'},0,10,day);assert.equal(s.writes.length,0);assert.equal(s.checks[0].options.force,true);}
 });
 await phase('scope change while fresh validation is held prevents the mutation',async()=>{
  const {a,s,visits}=fixture();visits([contact(5)]);let release;s.hold=new Promise(r=>release=r);
  const work=a._commitDialogTimeManualEntry({taskId:'5'},0,10,day);s.user='8';release();await work;assert.equal(s.writes.length,0);
 });
 await phase('tracker permits a qualified foreign task, with fresh validation, but rejects unqualified and disabled ones',async()=>{
  for(const [qualified,eligible]of [[true,true],[false,true],[true,false]]){
   const {a,s,visits}=fixture();visits([contact(5,1,qualified?at:0)]);s.eligibility=eligible;
   await a._startDialogTimeTracker({taskId:'5'});assert.equal(!!s.tracker,qualified&&eligible);assert.equal(s.checks[0].options.force,true);
  }
 });
 await phase('two queued ADD calls are admitted once and validate only after the lock',async()=>{
  const {a,s,visits}=fixture();visits([contact(5)]);let release;s.lockHold=new Promise(r=>release=r);
  const first=a._addDialogTimeManualEntry({taskId:'5'},0,10,day),second=a._addDialogTimeManualEntry({taskId:'5'},0,10,day);
  assert.equal(a._dialogTimeActionInFlight,true);assert.equal(s.checks.length,0);assert.equal(s.writes.length,0);assert.equal(s.lockOptions.ifAvailable,false);
  release();await Promise.all([first,second]);assert.equal(s.checks.length,1);assert.equal(s.writes.length,1);assert.equal(a._dialogTimeActionInFlight,false);
 });
 await phase('queued ADD is cancelled when user or portal changes before lock acquisition',async()=>{
  for(const changed of ['user','portal']){
   const {a,s,visits}=fixture();visits([contact(5)]);let release;s.lockHold=new Promise(r=>release=r);
   const work=a._addDialogTimeManualEntry({taskId:'5'},0,10,day);s[changed]=changed==='user'?'8':'other.test';release();await work;
   assert.equal(s.checks.length,0);assert.equal(s.writes.length,0);assert.equal(a._dialogTimeActionInFlight,false);
  }
 });
 await phase('contacts qualified while ADD waits remain pending after the accepted write',async()=>{
  const {a,s,visits}=fixture();visits([contact(5,1,at-20000)]);let release;s.lockHold=new Promise(r=>release=r);
  const work=a._addDialogTimeManualEntry({taskId:'5'},0,10,day);
  const during=model.applyQualifiedContact(a._readDialogTimeVisits(day),{eventId:'during-lock',taskId:'5',qualifiedAt:at+1000,reason:'message'});
  visits(during);s.clock=at+5000;release();await work;
  assert.equal(s.writes.length,1);assert.equal(s.draft.pendingWrite.contactCutoffAt,at);
  const accounted=model.markActivityAccounted(during,'task:5',s.draft.pendingWrite.contactCutoffAt,{itemId:'901'});
  const remaining=model.selectUntrackedVisits(accounted);assert.equal(remaining.length,1);assert.equal(remaining[0].pendingContacts,1);
  return {clickedAt:at,lockGrantedAt:at+5000,cutoffAt:s.draft.pendingWrite.contactCutoffAt,remainingContacts:1};
 });
 await phase('acknowledged metadata recovery retains busy admission and cannot enqueue a second user operation',async()=>{
  const {a,s}=fixture();s.draft={pendingWrite:{status:'acknowledged',taskId:'5',dateKey:day,seconds:600,itemId:'901'}};
  let release;s.finishGate=new Promise(r=>release=r);const first=a._addDialogTimeManualEntry({taskId:'5'},0,10,day);
  for(let i=0;i<10&&!s.finishCalls;i++)await Promise.resolve();assert.equal(s.finishCalls,1);assert.equal(a._dialogTimeActionInFlight,true);
  const second=a._addDialogTimeManualEntry({taskId:'5'},0,10,day);assert.equal(s.finishCalls,1);release(true);await Promise.all([first,second]);
  assert.equal(s.finishCalls,1);assert.equal(s.writes.length,0);assert.equal(s.checks.length,0);assert.equal(a._dialogTimeActionInFlight,false);
 });
 if(process.env.PENA_CONTACT_EXCEPTION_VM_ONLY!=='1') {
  await phase('Chromium: foreign-project contact enables the real form, revalidates permission, preserves ACK and reload totals',async()=>{
   const {chromium}=await import('playwright');
   const {startHarnessServer,collectPageErrors}=await import('./lib/harness-server.mjs');
   const server=await startHarnessServer(),browser=await chromium.launch({headless:true});
   const page=await browser.newPage({viewport:{width:1000,height:800}}),errors=collectPageErrors(page);
   if(Number(process.env.PENA_CONTACT_EXCEPTION_CPU)>1) {
    const cdp=await page.context().newCDPSession(page);await cdp.send('Emulation.setCPUThrottlingRate',{rate:Number(process.env.PENA_CONTACT_EXCEPTION_CPU)});
    report.cpuThrottle=Number(process.env.PENA_CONTACT_EXCEPTION_CPU);
   }
   const snapshots=[],moduleReads=[];
   let gate;
   const holdReport=()=>{
    gate=Promise.withResolvers();
    return page.waitForRequest('**/services/timecontrol-new/**');
   };
   const releaseReport=()=>{gate?.resolve();gate=null;};
   const waitForReport=seconds=>page.waitForFunction(expected=>{
    const record=window.contactExceptionProbe.record();
    return window.contactExceptionProbe.project('101') && record?.hasCompleteSnapshot && record.data?.moduleReport && record.data.totalSeconds===expected &&
     !record.data.detailsPending && record.data.items?.length===(expected===5400?2:3) &&
     document.querySelector('.pena-native-time-total-value')?.textContent===(expected===5400?'1 ч 30 мин':'1 ч 40 мин');
   },seconds);
   const snapshot=async label=>{const state=await page.evaluate(()=>window.contactExceptionProbe?.snapshot());snapshots.push({label,...state});return state;};
   try {
    const anchor='\tconst _PENA_TIME_CONTROL = window.__PENA_TIME_CONTROL__ || null;';
    assert.equal(source.split(anchor).length,2);
    const exposed=source.replace(anchor,anchor+`
     window.contactExceptionProbe={
      record:()=>_getDialogTimeRecord(_getDialogTimeSelectedRange()),
      visits:()=>_readDialogTimeVisits(_getDialogTimeSelectedRange().from),
      project:id=>_isDialogTimeProjectTask(id), writable:id=>_isDialogTimeWritableTask(id),
      working:()=>_getDialogTimeWorkingTaskIds(_getDialogTimeSelectedRange()),
      sync:()=>_syncDialogTimeUi(_dialogControlNativeSwitcherNode),
      prepare:task=>_prepareDialogTimeManualEntry(task),
      saveProjects:value=>_saveDialogTimeProjectPreference(value),
      busy:()=>_dialogTimeActionInFlight,
      reloadRange:()=>_loadDialogTimeRange(_getDialogTimeSelectedRange(),{force:true}),
      snapshot:()=>({record:_getDialogTimeRecord(_getDialogTimeSelectedRange()),range:_getDialogTimeSelectedRange(),
       selected:_dialogTimeManualSelectedTask,error:_dialogTimeManualError,inFlight:_dialogTimeActionInFlight,draft:_readDialogTimeManualDraft(),
       visits:_readDialogTimeVisits(_getDialogTimeSelectedRange().from),working:_getDialogTimeWorkingTaskIds(_getDialogTimeSelectedRange()),
       revisions:[..._dialogTimeTaskRevisions],eligibility:[..._dialogTimeTaskEligibility],eligibilityInFlight:[..._dialogTimeTaskEligibilityInFlight.keys()],
       addCalls:window.timeAddCalls,backend:window.timeAddedItems,readCalls:window.timeRestCalls,taskGetCalls:window.nativeRestCalls?.filter(call=>call.method==='tasks.task.get'),rest:window.__PENA_REST_DIAGNOSTICS__?.snapshot(),
       trace:window.contactExceptionTrace||[],ui:{submitDisabled:document.querySelector('.pena-native-time-manual-submit')?.disabled,
        hours:document.querySelector('.pena-native-time-manual-hours')?.value,minutes:document.querySelector('.pena-native-time-manual-minutes')?.value,activeElement:document.activeElement?.className,total:document.querySelector('.pena-native-time-total-value')?.textContent}}),
     };`);
    const fixtureHtml=readFileSync(new URL('./native-consistency-harness.html',import.meta.url),'utf8')
     .replace('{ version:1, all:true, ids:[], includeUnassigned:true }','{ version:1, all:false, ids:["1"], includeUnassigned:false }')
     // Journal rows have seconds. The module already reports whole minutes per task.
     .replaceAll("SECONDS: '3600'","SECONDS: '3635'").replaceAll("SECONDS: '1800'","SECONDS: '1835'")
     .replaceAll("'time-1'","'2001'").replaceAll("'time-2'","'2002'")
     .replace('window.timeAddCalls = [];','window.timeAddCalls = window.__contactAcceptedBackend?.calls || [];')
     .replace('window.timeAddedItems = [];','window.timeAddedItems = window.__contactAcceptedBackend?.added || [];')
     .replace('window.timeFixtureTaskGroup =','window.timeTaskGroupOverrides={"5":"2"}; window.timeFixtureTaskGroup =');
    await page.route(/^https?:\/\/(?!127\.0\.0\.1:)/,route=>route.abort());
    await page.route('**/services/timecontrol-new/**',async route=>{
     const params=new URL(route.request().url()).searchParams;
     const day=params.get('date_from'),user=params.get('user_id[]');
     const waiting=gate;
     const saved=await page.evaluate(()=>window.timeAddedItems?.some(item=>item.ID==='900001'&&item.TASK_ID==='5'&&item.USER_ID==='7'&&item.SECONDS==='600'));
     moduleReads.push({day,to:params.get('date_to'),user,saved});
     if(waiting)await waiting.promise;
     const rows=[['101','1','1 : 00'],['102','1','0 : 30']];
     if(saved)rows.push(['5','2','0 : 10']);
     await route.fulfill({contentType:'text/html',body:moduleReport(day,'7',rows,saved?'1 : 40':'1 : 30')});
    });
    await page.route('**/extension/injected.js*',route=>route.fulfill({contentType:'application/javascript',body:exposed}));
    await page.route('**/tests/native-consistency-harness.html*',route=>route.fulfill({contentType:'text/html',body:fixtureHtml}));
    await page.goto(server.baseUrl+'/tests/native-consistency-harness.html?mode=tasks');
    await page.locator('.pena-native-time-button').click();
    await waitForReport(5400);
    const reportDay=await page.evaluate(()=>window.contactExceptionProbe.record().range.from.split('-').reverse().join('.'));
    await page.evaluate(()=>{
     window.contactExtraCatalogCalls=0;
     window.contactExceptionTrace=[];
     const method=BX.rest.callMethod,batch=BX24.callBatch;
     BX.rest.callMethod=function(name,...args){if(name==='tasks.task.list')window.contactExtraCatalogCalls++;
      if(['tasks.task.get','task.elapseditem.add'].includes(name))window.contactExceptionTrace.push({event:'dispatch',at:performance.now(),method:name,params:args[0],fixtureFlag:window.timeTaskEligibilityOverrides['5']});
      return method.call(this,name,...args);};
     BX24.callBatch=function(calls,...args){window.contactExtraCatalogCalls+=Object.values(calls).filter(call=>call?.method==='tasks.task.list').length;return batch.call(this,calls,...args);};
     window.dispatchNativeTaskMessage('chat5');
    });
    await page.waitForFunction(()=>window.contactExceptionProbe.visits().some(visit=>visit.taskId==='5'&&visit.visits>0&&visit.lastQualifiedAt>0));
    await page.locator('.pena-native-time-suggestions-list button').filter({hasText:'Добавить'}).first().click();
    const minutes=page.locator('.pena-native-time-manual-minutes'),submit=page.locator('.pena-native-time-manual-submit');
    const assertTenMinutes=async label=>{
     const state=await snapshot(label);
     assert.deepEqual({hours:Number(state.ui.hours),minutes:state.ui.minutes},{hours:0,minutes:'10'},'The actual form must contain 0 hours and 10 minutes; deferred focus must not redirect typing');
    };
    await minutes.fill('10');
    await assertTenMinutes('immediately-after-first-minutes-fill');
    assert.equal(await submit.isEnabled(),true,'Qualified foreign contact must not have a gray submit button');
    assert.equal(await page.evaluate(()=>window.contactExceptionProbe.project('5')),false);
    await snapshot('before-N-submit');
    await page.evaluate(()=>{window.timeTaskEligibilityOverrides['5']='N';});
    await assertTenMinutes('immediately-before-N-submit');
    await submit.click();
    await page.waitForFunction(()=>document.querySelector('.pena-native-time-manual-error')?.textContent.includes('выключен'));
    assert.equal(await page.evaluate(()=>window.timeAddCalls.length),0,'Fresh N must block actual ADD');
    await snapshot('after-N-rejection');
    await page.evaluate(()=>{window.timeTaskEligibilityOverrides['5']='Y';});
    const holdManualLock=async()=>{
     await page.evaluate(()=>{window.contactTestLockHeld=false;navigator.locks.request(`pena-time-manual:${location.host.toLowerCase()}~7`,async()=>{window.contactTestLockHeld=true;await new Promise(resolve=>{window.contactTestLockRelease=resolve;});});});
     await page.waitForFunction(()=>window.contactTestLockHeld===true);
    };
    await phase('Chromium: queued ADD remains busy and two clicks produce one fresh validation and one write',async()=>{
     await holdManualLock();const before=await snapshot('before-held-Y-submit');
     await assertTenMinutes('immediately-before-Y-doubleclick');
     await submit.dblclick({delay:30});
     const queued=await snapshot('queued-Y-doubleclick');
     assert.equal(queued.inFlight,true);assert.equal(queued.ui.submitDisabled,true);assert.equal(queued.addCalls.length,0);
     assert.equal(queued.trace.filter(x=>x.method==='tasks.task.get').length,before.trace.filter(x=>x.method==='tasks.task.get').length,'Queued writes must validate after acquiring the lock');
     const nextReport=holdReport();
     await page.evaluate(()=>window.contactTestLockRelease());
     await nextReport;
     const accepted=await snapshot('awaiting-module-after-ack');
     assert.equal(accepted.addCalls.length,1);assert.equal(accepted.backend.length,1);
     assert.equal(accepted.backend[0].TASK_ID,'5');assert.equal(accepted.backend[0].SECONDS,'600');
     assert.equal(accepted.record.data.totalSeconds,5400,'An ADD acknowledgement alone cannot change the module total');
     assert.equal(accepted.ui.total,'1 ч 30 мин');
     releaseReport();
     await waitForReport(6000);
     const finished=await snapshot('held-Y-accepted');
     assert.equal(finished.addCalls.length,1);
     assert.deepEqual(finished.record.data.items.map(item=>item.seconds).sort((a,b)=>a-b),[600,1835,3635]);
     assert.equal(finished.record.data.items.filter(item=>item.id==='900001'&&item.taskId==='5').length,1);
     assert.equal(finished.ui.total,'1 ч 40 мин');
     assert.equal(finished.trace.filter(x=>x.method==='tasks.task.get'&&x.fixtureFlag==='Y').length,1);
     return {queuedBusy:true,writesBeforeUnlock:0,acceptedWrites:1};
    });
    const readsBeforeRefresh=moduleReads.length;
    await page.evaluate(()=>window.contactExceptionProbe.reloadRange());
    await waitForReport(6000);
    assert.ok(moduleReads.length>readsBeforeRefresh&&moduleReads.at(-1).saved);
    assert.equal(await page.evaluate(()=>window.contactExceptionProbe.record()?.data?.totalSeconds),6000,'Reconciliation must retain foreign contact time');
    assert.equal(await page.evaluate(()=>window.contactExceptionProbe.project('5')),false);
    assert.equal(await page.evaluate(()=>window.contactExtraCatalogCalls),0,'Contact and ADD must not broaden the selected catalog');
    await page.waitForFunction(()=>window.contactExceptionProbe.visits().some(v=>v.taskId==='5'&&v.accountedEntries?.some(item=>item.id==='900001')));
    const backend=await page.evaluate(()=>({calls:window.timeAddCalls,added:window.timeAddedItems}));
    // The harness backend is page-local. Preserve its accepted server rows when
    // reloading the client, without manufacturing extension cache or contacts.
    await page.addInitScript(state=>{window.__contactAcceptedBackend=state;},backend);
    const readsBeforeReload=moduleReads.length;
    await page.reload();await page.locator('.pena-native-time-button').click();
    await waitForReport(6000);
    assert.ok(moduleReads.length>readsBeforeReload&&moduleReads.at(-1).saved);
    assert.equal(await page.evaluate(()=>window.timeAddCalls.length),1);
    assert.equal(await page.evaluate(()=>window.contactExceptionProbe.project('5')),false);
    assert.ok((await page.evaluate(()=>window.contactExceptionProbe.working())).includes('5'));
    const visitsBeforeSave=await page.evaluate(()=>window.contactExceptionProbe.visits());
    const visit=visitsBeforeSave.find(row=>row.taskId==='5');
    assert.equal(visit.sessionActive,false);
    assert.deepEqual(visit.accountedEntries.map(item=>item.id),['900001']);
    await page.locator('.pena-native-time-project-button').click();
    await page.locator('.pena-native-time-project-save:enabled').waitFor();
    await page.locator('.pena-native-time-project-all input').check();
    const expandedReport=holdReport();
    await page.locator('.pena-native-time-project-save').click();
    await expandedReport;
    const pendingSave=await page.evaluate(()=>{window.contactExceptionProbe.sync();return{seconds:window.contactExceptionProbe.record()?.data?.totalSeconds,verified:window.contactExceptionProbe.record()?.hasVerifiedData,total:document.querySelector('.pena-native-time-total-value')?.textContent,visits:window.contactExceptionProbe.visits()};});
    assert.equal(pendingSave.seconds,6000);assert.equal(pendingSave.verified,true);assert.equal(pendingSave.total,'≥ 1 ч 40 мин','Retain the confirmed lower bound while the expanded scope is pending');assert.deepEqual(pendingSave.visits,visitsBeforeSave);
    releaseReport();
    await waitForReport(6000);
    assert.deepEqual(await page.evaluate(()=>window.contactExceptionProbe.visits()),visitsBeforeSave);
    await phase('Chromium: changing project selection cancels a queued ADD before validation or mutation',async()=>{
     await page.evaluate(()=>window.contactExceptionProbe.prepare({taskId:'5',title:'Задача 5'}));await minutes.fill('10');
     await assertTenMinutes('immediately-after-queued-minutes-fill');
     await holdManualLock();const before=await snapshot('before-project-change-queue');
     await assertTenMinutes('immediately-before-project-change-submit');
     await submit.click();assert.equal(await page.evaluate(()=>window.contactExceptionProbe.busy()),true);
     // This is the production preference writer used by the actual Settings
     // form and a concurrent-frame selection update; no state flag is forged.
     await page.evaluate(()=>window.contactExceptionProbe.saveProjects({version:1,all:false,ids:['1'],includeUnassigned:false}));
     await page.evaluate(()=>window.contactTestLockRelease());
     await page.waitForFunction(()=>!window.contactExceptionProbe.busy());
     const after=await snapshot('queued-project-change-cancelled');
     assert.equal(after.addCalls.length,before.addCalls.length);
     assert.equal(after.taskGetCalls.length,before.taskGetCalls.length);
     return {extraWrites:0,extraEligibilityReads:0};
    });
    assert.equal(await page.evaluate(()=>window.timeAddCalls.length),1);
    assert.ok(moduleReads.every(r=>r.user==='7'&&r.day===reportDay&&r.to===reportDay));
    assert.deepEqual(errors,[]);
    report.browserSnapshots=snapshots;
    return {initialSeconds:5400,acceptedSeconds:6000,reloadedSeconds:6000,pendingSaveAllSeconds:6000,finalSaveAllSeconds:6000,addCalls:1,additionalCatalogRequestsBeforeSettings:0};
   } catch(error) {
    await snapshot('failure').catch(e=>snapshots.push({label:'snapshot-failed',error:e.message}));
    report.browserSnapshots=snapshots;report.browserErrors=errors;
    await page.screenshot({path:new URL('./artifacts/time-contact-project-exception-failure.png',import.meta.url).pathname.replace(/^\/([A-Za-z]:)/,'$1')}).catch(()=>{});
    throw error;
   } finally {releaseReport();report.moduleReads=moduleReads;await browser.close();await server.close();}
  });
 }
} finally {
 mkdirSync(new URL('./artifacts/',import.meta.url),{recursive:true});
 writeFileSync(new URL('./artifacts/time-contact-project-exception-report.json',import.meta.url),JSON.stringify(report,null,2));
 console.log(JSON.stringify({sourceSha256:report.sourceSha256,phases:report.phases,diagnostics:'tests/artifacts/time-contact-project-exception-report.json'},null,2));
}
