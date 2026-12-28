import {installTimeVmDependencies} from './lib/time-vm-dependencies.mjs';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {createRequire} from 'node:module';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
const model=createRequire(import.meta.url)('../extension/native-time-control.js');
const source=readFileSync(process.env.PENA_COUNTER_SOURCE || new URL('../extension/injected.js',import.meta.url),'utf8');
const extract=name=>{const at=source.search(new RegExp('\\t(?:async )?function '+name+'\\('));assert(at>=0,name);return source.slice(at,source.indexOf('\n\t}',at)+4);};
const range={from:'2026-09-07',to:'2026-09-07'},report={sourceSha:createHash('sha256').update(source).digest('hex'),phases:[]};
const entry=(seconds=60)=>({ID:'501',TASK_ID:'1',USER_ID:'7',SECONDS:seconds,CREATED_DATE:'2026-09-07T12:00:00'});
async function phase(name,fn){try{report.phases.push({name,status:'PASS',evidence:await fn()});}catch(error){report.phases.push({name,status:'FAIL',error:error.stack});}}
const selected={version:1,all:false,ids:['10'],includeUnassigned:false};
const previewKey='pena.timeToday.v1.portal.test~7';
const minute=(seconds=60,groupId='10')=>({taskId:'1',groupId,seconds,title:'Task 1'});
const settle=()=>new Promise(resolve=>setImmediate(resolve));

function fixture(){
 const base=selectionFixture(),{c,state}=base;
 c._saveDialogTimeProjectPreference(selected);
 Object.assign(state,{calls:[],reports:[],rows:[entry()],tasks:[minute()]});
 Object.assign(c,{
  document:{visibilityState:'visible'},navigator:{onLine:true},_dialogControlNativeWorkspaceTab:'time',
  _dialogTimeRangeRevisions:new Map(),_dialogTimeTaskChangedAt:new Map(),_dialogTimeTaskLogEvidence:new Map(),
  _dialogTimeTaskTitles:new Map(),_dialogTimeProjectTaskIds:new Set(['1']),_dialogTimeCatalogCursor:1,
  _dialogTimeCatalogScope:c._getDialogTimeProjectScopeKey(),_dialogTimeProjectCatalogDirty:false,_dialogTimeBootstrapToken:null,
  _getDialogTimeContactExceptionTaskIds:()=>new Set(),_readDialogTimeManualDraft:()=>({}),_readDialogTimeTracker:()=>null,_ensureDialogTimeTrackerTick:()=>{},
  _ensureDialogTimeProjectCatalog:async()=>true,_scheduleDialogTimeElapsedRefresh:()=>{},_sleepDialogControl:async()=>{},
  _getDialogTimeFriendlyError:error=>error.code,_parseDialogRecentDate:value=>Date.parse(value)||0,
  _readDialogTaskTimeTrackingFlag:()=>true,_rememberDialogTimeTaskChat:()=>{},_setDialogTimeTaskEligibility:()=>{},
  // Exercise the production request and validation flow. Only HTML parsing requires a DOM.
  URL,URLSearchParams,TextDecoder,AbortController,
  _PENA_TIME_CONTROL:{...model,parseDailyReport:html=>JSON.parse(html)},
  fetch:async(url,options)=>{
   const {origin,pathname,searchParams}=new URL(url),date=key=>searchParams.get(key).split('.').reverse().join('-');
   const request={origin,pathname,user:searchParams.get('user_id[]'),day:date('date_to'),from:date('date_from'),mode:options.mode,cache:options.cache};
   state.reports.push(request);
   const body=JSON.stringify(state.tasks);
   if(state.hold)await state.hold;
   return new Response(body,{status:state.httpStatus||200,headers:{'content-type':'text/html'}});
  },
  _callDialogTimeElapsedPages:async requests=>{
   state.calls.push(...requests.map(p=>String(p[0])));
   return requests.map(p=>({data:structuredClone(state.rows.filter(r=>String(r.USER_ID)===String(p[2].USER_ID)&&String(r.TASK_ID)===String(p[0]))),requestedAt:state.now}));
  }
 });
 installTimeVmDependencies(c,source);
 const revisions=source.match(/const _dialogTimeTaskRevisions = new class extends Map \{[\s\S]*?\n\t\}\(\);/);
 assert.ok(revisions,'The real task revision clock is needed for report invalidation');
 vm.runInContext(revisions[0],c);
 const names=['_fetchDialogDayReport','_getDialogTimeRange','_getDialogDayRead','_syncDialogTimeUi','_getDialogTimeWorkingTaskIds','_publishDialogTimeTaskIndexRows','_conflictingDialogDayReport','_readDialogDayReport','_loadDialogReportEntries',
  '_loadDialogTimeRange','_invalidateDialogTimeCachesForDates','_pruneDialogTimeProjectSnapshots'];
 vm.runInContext(names.map(extract).join('\n'),c);
 const capture=()=>({scope:c._getDialogTimeIdentityScopeKey(),at:state.now,revisions:vm.runInContext('new Map(_dialogTimeTaskRevisions)',c)});
 const publish=(fields={},proof=capture())=>c._publishDialogTimeTaskIndexRows([{ID:'1',TITLE:'Task 1',...fields}],proof);
 const load=async(options,r=range)=>{
  const result=await c._loadDialogTimeRange(r,options);
  await settle();
  return result;
 };
 const label={},button={querySelector:selector=>selector==='.pena-native-time-button-label'?label:null,classList:{toggle:()=>{}}};
 const toolbar=()=>{
  c._syncDialogTimeUi({querySelector:selector=>selector==='.pena-native-time-button'?button:null});
  return label.textContent;
 };
 return {...base,capture,publish,load,toolbar};
}
await phase('an ACK and a null catalog sum wait for the module before changing the total',async()=>{
 const f=fixture();await f.load();
 assert.deepEqual(f.state.reports,[{origin:'https://portal.test',pathname:'/services/timecontrol-new/',user:'7',day:range.from,from:range.from,mode:'same-origin',cache:'no-store'}]);
 assert.equal(f.record().data.totalSeconds,60);
 f.c._invalidateDialogTimeCachesForDates(range.from,{taskId:'1'});
 f.state.rows.push({...entry(120),ID:'502'});f.state.tasks=[minute(180)];
 assert.equal(f.record().data.totalSeconds,60);
 assert.equal(f.record().data.items.length,0,'An invalidated journal cannot offer the old entry again');
 f.state.now+=100;f.publish({TIME_SPENT_IN_LOGS:null});
 const gate=Promise.withResolvers();f.state.hold=gate.promise;
 const pending=f.load({force:true}),joined=f.load();
 assert.equal(f.record().data.totalSeconds,60);
 assert.equal(f.state.reports.length,2);assert.deepEqual(f.state.calls,['1']);
 gate.resolve();await Promise.all([pending,joined]);
 assert.equal(f.record().data.totalSeconds,180);
 assert.equal(f.record().data.entryCount,2);
 assert.equal(f.record().hasCompleteSnapshot,true);
 assert.deepEqual(f.state.calls,['1','1']);
 return{beforeAck:60,duringRead:60,afterRead:180,verificationRequests:1};
});
await phase('deletion requires a confirmed empty module report and warm reads stay deduplicated',async()=>{
 const f=fixture();await f.load();f.state.rows=[];f.state.tasks=[];f.state.now+=10;
 f.publish({TIME_SPENT_IN_LOGS:null});
 assert.equal(f.record().data.totalSeconds,60);
 await f.load();
 assert.equal(f.record().data.totalSeconds,0);assert.equal(f.record().data.entryCount,0);assert.equal(f.toolbar(),'Сегодня 0:00');
 assert.equal(f.record().hasCompleteSnapshot,true);assert.equal(f.c._hasDialogTimeVerifiedData(f.record()),true);
 assert.deepEqual(f.state.reports.map(r=>r.from),[range.from,range.from,'2026-09-04']);
 assert.deepEqual(f.state.calls,['1']);
 await f.load();assert.equal(f.state.reports.length,3);assert.equal(f.state.calls.length,1);
 return{emptyDayCrossChecked:true,confirmedEmpty:true,warmExtraRequests:0};
});
await phase('a zero-duration module row still has a real journal ID',async()=>{
 const f=fixture();f.state.rows=[entry(0)];f.state.tasks=[minute(0)];await f.load();
 f.publish({TIME_SPENT_IN_LOGS:null});await f.load();
 assert.equal(f.state.calls.length,2);assert.equal(f.record().data.entryCount,1);
 assert.equal(f.record().data.items[0].id,'501');assert.equal(f.record().data.totalSeconds,0);
 assert.equal(f.record().data.detailsError,undefined);
 return{seconds:0,entryCount:1,itemId:'501'};
});
await phase('a null catalog field cannot erase the module preview or replace live verification',async()=>{
 const f=fixture();f.publish({TIME_SPENT_IN_LOGS:null});
 const seed=selectionFixture(f.state.storage);seed.seed(60);
 f.c._syncDialogTimeTodayPreview(range);
 assert.equal(f.record().restored,true);assert.equal(f.record().data.totalSeconds,60);
 assert.equal(f.record().hasCompleteSnapshot,false);assert.equal(f.toolbar(),'Сегодня …');
 await f.load();assert.equal(f.toolbar(),'Сегодня 0:01');assert.equal(f.state.calls.length,1);assert.equal(f.record().data.totalSeconds,60);
 assert.equal(f.record().hasCompleteSnapshot,true);assert.equal(f.state.reports.length,1);
 return{restoredSeconds:60,verifiedSeconds:60,elapsedRequests:1};
});
await phase('a confirmed empty day needs no journal requests',async()=>{
 const f=fixture();f.state.rows=[];f.state.tasks=[];f.publish({TIME_SPENT_IN_LOGS:null});await f.load();
 assert.equal(f.state.calls.length,0);assert.equal(f.record().data.totalSeconds,0);
 assert.equal(f.record().hasVerifiedData,true);assert.equal(f.record().hasCompleteSnapshot,true);
 assert.equal(f.state.reports.length,2);
 return{elapsedRequests:0,verifiedEmpty:true};
});
await phase('a module failure never invents zero or falls back to journal totals',async()=>{
 const f=fixture();
 f.state.httpStatus=503;
 await assert.rejects(f.load(),{code:'REPORT_HTTP_503'});
 assert.equal(f.record().status,'error');assert.equal(f.c._hasDialogTimeVerifiedData(f.record()),false);
 assert.equal(f.toolbar(),'Сегодня --:--');
 assert.equal(f.record().data,undefined);assert.equal(f.state.calls.length,0);assert.equal(f.state.reports.length,2);
 f.state.httpStatus=200;await f.load();
 assert.equal(f.record().data.totalSeconds,60);
 f.state.tasks=null;
 await assert.rejects(f.load({force:true}),{code:'REPORT_INVALID'});
 assert.equal(f.record().status,'error');assert.equal(f.record().data.totalSeconds,60);
 assert.equal(f.state.calls.length,1);
});
await phase('a rejected module response before mounting the toolbar cannot be replaced by an old snapshot',async()=>{
 const f=fixture();selectionFixture(f.state.storage).seed(3600);
 f.state.httpStatus=403;
 await assert.rejects(f.load(),{code:'REPORT_HTTP_403'});
 assert.equal(f.record().status,'error');
 const failed=f.record();
 assert.equal(f.toolbar(),'Сегодня --:--');
 assert.equal(f.record(),failed);
 assert.equal(f.record().status,'error');assert.equal(f.record().errorCode,'REPORT_HTTP_403');
 assert.equal(f.record().data,undefined);assert.equal(f.state.calls.length,0);
});
await phase('a late preview cannot replace an active module read before the toolbar mounts',()=>{
 const f=fixture();selectionFixture(f.state.storage).seed(3600);
 const pending={range,status:'loading',data:null,readProgress:{completedTasks:0,totalTasks:1}};
 f.c._setDialogTimeCacheRecord(f.c._getDialogTimeCacheKey(range),pending);
 assert.equal(f.toolbar(),'Сегодня …');
 assert.equal(f.record(),pending);assert.equal(f.record().status,'loading');assert.equal(f.record().data,null);
 assert.equal(f.state.calls.length,0);
});
await phase('a delayed module reply cannot cross a user, project or date change',async()=>{
 for(const changed of ['user','project','day']){
  const f=fixture(),gate=Promise.withResolvers();f.state.hold=gate.promise;
  const key=f.c._getDialogTimeCacheKey(range);
  const pending=f.load();assert.equal(f.state.reports.length,1);
  if(changed==='user')f.state.user='8';
  if(changed!=='day')f.c._saveDialogTimeProjectPreference({...selected,ids:['20']});
  else f.c._dialogTimeRange=model.normalizeRange('2026-09-06','2026-09-06');
  gate.resolve();assert.equal(await pending,null);
  assert.equal(f.c._dialogTimeCache.has(key),false);assert.equal(f.state.calls.length,0);
  f.state.tasks=[minute(60,'30')];
  await f.load({},f.c._dialogTimeRange);
  assert.equal(f.c._getDialogTimeRecord().data.totalSeconds,0);
  assert.equal(f.state.reports.at(-1).user,f.state.user);
 }
});
const putRange=(f,r)=>f.c._setDialogTimeCacheRecord(f.c._getDialogTimeCacheKey(r),{
 range:r,status:'ready',data:model.reportSummary([],r),hasVerifiedData:true,hasCompleteSnapshot:true});
await phase('browsing twelve past days cannot evict today before the next acknowledged ADD',async()=>{
 const f=fixture();await f.load();const sizes=[];
 for(let offset=1;offset<=12;offset++){
  const day=model.addDays(range.from,-offset);f.c._dialogTimeRange=model.normalizeRange(day,day);
  putRange(f,f.c._dialogTimeRange);sizes.push(f.c._dialogTimeCache.size);
  assert.ok(f.record(),'Today was evicted by history navigation');
  assert.ok(f.c._dialogTimeCache.has(f.c._getDialogTimeCacheKey(f.c._dialogTimeRange)));
  assert.ok(f.c._dialogTimeCache.size<=8);
 }
 f.c._invalidateDialogTimeCachesForDates(range.from,{taskId:'1'});
 assert.equal(f.record().data.totalSeconds,60);
 f.state.rows.push({...entry(120),ID:'502'});f.state.tasks=[minute(180)];f.c._dialogTimeRange=range;
 await f.load();
 assert.equal(f.record().data.totalSeconds,180);assert.equal(f.record().hasCompleteSnapshot,true);
 return{previousSeconds:60,addedSeconds:120,actualSeconds:180,sizes};
});
await phase('selected day and its visible statistics range stay pinned alongside today with at most eight records',async()=>{
 const f=fixture();await f.load();
 f.c._dialogTimeRange=model.normalizeRange('2026-09-04','2026-09-04');f.c._dialogTimeView='stats';
 const stats=model.normalizeRange('2026-08-29','2026-09-04');putRange(f,f.c._dialogTimeRange);putRange(f,stats);
 for(let offset=10;offset<=22;offset++){
  const day=model.addDays(range.from,-offset);putRange(f,model.normalizeRange(day,day));
  assert.ok(f.record());assert.ok(f.c._dialogTimeCache.has(f.c._getDialogTimeCacheKey(stats)));
  assert.ok(f.c._dialogTimeCache.has(f.c._getDialogTimeCacheKey(f.c._dialogTimeRange)));
  assert.ok(f.c._dialogTimeCache.size<=8);
 }
 return{pinnedRanges:3,size:f.c._dialogTimeCache.size};
});
await phase('in-flight historical snapshots cannot grow retained cache beyond eight',async()=>{
 const f=fixture();await f.load();
 const reads=f.c._readDialogDayReport.pending;
 for(let offset=1;offset<=20;offset++){
  const day=model.addDays(range.from,-offset),r=model.normalizeRange(day,day);
  reads.set(f.c._getDialogTimeCacheKey(r),{promise:Promise.resolve()});
  putRange(f,r);assert.ok(f.c._dialogTimeCache.size<=8);assert.ok(f.record());
 }
 return{inFlightKeys:reads.size,retainedRecords:f.c._dialogTimeCache.size,todayRetained:true};
});
await phase('switching identity releases the old today pin and never leaks its total',async()=>{
 const f=fixture();await f.load();const oldKey=f.c._getDialogTimeCacheKey(range);
 f.state.host='other.test';f.state.user='8';f.c._saveDialogTimeProjectPreference(selected);
 assert.equal(f.record(),null);f.state.tasks=[];await f.load();
 for(let offset=1;offset<=12;offset++){
  const day=model.addDays(range.from,-offset);putRange(f,model.normalizeRange(day,day));
 }
 assert.equal(f.c._dialogTimeCache.has(oldKey),false);
 assert.equal(f.record().data.totalSeconds,0);assert.ok(f.c._dialogTimeCache.size<=8);
 return{oldIdentityRetained:false,currentSeconds:0,size:f.c._dialogTimeCache.size};
});
function selectionFixture(existingStorage=null){
 const storage=existingStorage || new Map();const state={storage,user:'7',host:'portal.test',now:Date.parse('2026-09-07T12:30:00Z'),timers:[]};
 class Clock extends Date{constructor(...args){super(...(args.length?args:[state.now]));}static now(){return state.now;}}
 const c=vm.createContext({Date:Clock,Map,Set,_PENA_TIME_CONTROL:model,_dialogIdentityFromMessage:false,window:{BX:{message:()=>state.liveUser??state.user}},navigator:{},
  location:{get host(){return state.host;},get origin(){return 'https://'+state.host;}},_getCurrentBitrixUserId:()=>state.user,
  localStorage:{getItem:key=>storage.get(key)||null,setItem:(key,value)=>{if(state.failStorage)throw new Error('Storage failed');storage.set(key,String(value));}},
  _dialogTimeProjectPreference:null,_dialogTimeProjectGeneration:0,_dialogTimeRange:range,_dialogTimeView:'day',_dialogTimePortalDateKey:range.from,
  _dialogTimePortalUtcOffsetMinutes:0,_dialogTimeCache:new Map(),_dialogTimeTaskEligibility:new Map([['42',true]]),
  _dialogTimeManualSearchToken:0,_dialogTimeManualSelectedTask:null,_dialogTimeManualSearchQuery:'',_dialogTimeManualSearchResults:[],_dialogTimeManualSearchTimer:null,
  _dialogTimeTodayPreviewReadKey:'',_dialogTimeTodayPreviewWriteKey:'',_dialogTimeTodayPreviewTimer:null,_dialogTimeTodayPreviewPendingKey:'',_dialogTimeTodayPreviewRetry:null,
  _queueDialogTimeUiSync:()=>{},clearTimeout:id=>{state.timers[id-1]=null;},setTimeout:fn=>state.timers.push(fn),_getDialogTimeTodayKey:()=>model.calendarDateKey(state.now,{utcOffsetMinutes:0}),
  _getDialogTimeCalendarZone:()=>({utcOffsetMinutes:0}),_getDialogTimeCalendarZoneKey:()=> 'offset:0',_getDialogTimeCalendarNow:()=>state.now
 });
 for(const name of ['_getDialogTimeIdentityScopeKey','_normalizeDialogTimeProjectPreference','_getDialogTimeProjectStorageKey',
  '_readDialogTimeProjectPreference','_getDialogTimeProjectScopeKey','_migrateDialogTimeProjectSnapshots','_saveDialogTimeProjectPreference',
  '_getDialogTimeCacheKey','_getDialogTimeRecord','_setDialogTimeCacheRecord','_hasDialogTimeVerifiedData','_syncDialogTimeTodayPreview']){
  // Frozen before sources have no migration helper. Run their actual save path
  // unchanged so the negative control fails on the missing user-visible snapshot.
  if(name==='_migrateDialogTimeProjectSnapshots' && process.env.PENA_COUNTER_SOURCE && !source.includes('function '+name+'('))continue;
  vm.runInContext(extract(name),c);
 }
 const record=()=>c._getDialogTimeRecord(range);
 const seed=(seconds=3600,defer=false)=>{
  c._saveDialogTimeProjectPreference(selected);
  const data=model.reportSummary(seconds?[minute(seconds)]:[],range);
  // The preview must come from the module even if the editor has a different number of seconds.
  data.items=seconds?[model.normalizeElapsedItem(entry(seconds+35),{utcOffsetMinutes:0})]:[];
  data.detailsPending=false;
  c._setDialogTimeCacheRecord(c._getDialogTimeCacheKey(range),{range,status:'ready',data,updatedAt:state.now,dayReportVersion:0,
   hasVerifiedData:true,hasCompleteSnapshot:true,globalSnapshotRead:true,readForce:true,failedTaskRevisions:{'1':0},taskFreshness:{'1':{at:state.now,revision:0}}});
  c._syncDialogTimeTodayPreview(range);
  const writer=state.timers.find(Boolean);
  assert.equal(typeof writer,'function');
  if(!defer)writer();
  storage.set('pena.timeActiveTracker.v1.7',JSON.stringify({taskId:'42',startedAt:state.now-45000,dateKey:range.from}));
  storage.set('pena.timeVisitedTasks.v1.7.2026-09-07',JSON.stringify([{taskId:'42',visits:2,lastQualifiedAt:state.now}]));
  return writer;
 };
 return{c,state,seed,record};
}
await phase('changing one project to all immediately retains the confirmed hour, contacts, eligibility and tracker',async()=>{
 const f=selectionFixture();f.seed();
 const tracker=f.state.storage.get('pena.timeActiveTracker.v1.7'),contacts=f.state.storage.get('pena.timeVisitedTasks.v1.7.2026-09-07');
 f.c._saveDialogTimeProjectPreference({version:1,all:true,ids:[],includeUnassigned:true});
 assert.ok(f.record(),'Changing to all projects discarded the confirmed current-day snapshot');
 assert.equal(f.record().data.totalSeconds,3600);assert.equal(f.record().hasVerifiedData,true);
 assert.equal(f.record().hasCompleteSnapshot,false);assert.equal(f.record().status,'loading');
 assert.equal(Object.keys(f.record().taskFreshness).length,0);
 assert.equal(f.record().globalSnapshotRead,false,'A global read for the old selection cannot suppress the new scope global audit');
 assert.equal(f.record().readForce,false);assert.equal(f.record().failedTaskRevisions,null);
 assert.equal(f.state.storage.get('pena.timeActiveTracker.v1.7'),tracker);
 assert.equal(f.state.storage.get('pena.timeVisitedTasks.v1.7.2026-09-07'),contacts);
 assert.equal(f.c._dialogTimeTaskEligibility.get('42'),true);
 const reload=selectionFixture(new Map(f.state.storage));reload.c._syncDialogTimeTodayPreview(range);
 assert.equal(reload.record().data.totalSeconds,3600);assert.equal(reload.record().hasVerifiedData,true);
 assert.equal(reload.record().hasCompleteSnapshot,false);
 return{immediateSeconds:3600,reloadedSeconds:3600,fullSnapshotClaimed:false,contactsAndTrackerUnchanged:true};
});
await phase('excluding the old project keeps an explicit unverified preview instead of displaying its sum or false zero',async()=>{
 const f=selectionFixture();f.seed();f.c._saveDialogTimeProjectPreference({version:1,all:false,ids:['20'],includeUnassigned:false});
 assert.equal(f.record().data.totalSeconds,3600,'Keep raw snapshot for scoped reconciliation');
 assert.equal(f.c._hasDialogTimeVerifiedData(f.record()),false,'Old selected total is not a verified total for the new project');
 assert.equal(f.record().status,'loading');assert.equal(f.record().hasCompleteSnapshot,false);
 const reload=selectionFixture(new Map(f.state.storage));reload.c._syncDialogTimeTodayPreview(range);
 assert.equal(reload.c._hasDialogTimeVerifiedData(reload.record()),false);
 assert.equal(reload.record().hasCompleteSnapshot,false);
 return{oldRawSeconds:3600,presentedAsVerified:false,reloadPresentedAsVerified:false};
});
await phase('legacy server-calendar preview is rejected while the user-calendar preview restores',async()=>{
 const f=selectionFixture();f.seed();const key='pena.timeToday.v1.portal.test~7',saved=JSON.parse(f.state.storage.get(key));
 const valid=selectionFixture(new Map(f.state.storage));valid.c._syncDialogTimeTodayPreview(range);
 assert.equal(valid.record().data.totalSeconds,3600);assert.equal(valid.record().hasCompleteSnapshot,false);
 delete saved.calendar;delete saved.zone;f.state.storage.set(key,JSON.stringify(saved));
 const legacy=selectionFixture(new Map(f.state.storage));legacy.c._syncDialogTimeTodayPreview(range);
 assert.equal(legacy.record(),null,'Pre-user-calendar cache must not provide a current-day total');
 return{validRestoredSeconds:3600,legacyRestored:false};
});
await phase('project migration retains calendar suffix and an old pending preview writer cannot overwrite the new scope',async()=>{
 const f=selectionFixture();f.seed();
 f.state.now+=20;f.record().updatedAt=f.state.now;f.c._syncDialogTimeTodayPreview(range);
 const write=f.state.timers.at(-1);assert.equal(typeof write,'function');
 const previousScope=f.c._getDialogTimeProjectScopeKey();
 f.c._saveDialogTimeProjectPreference({version:1,all:true,ids:[],includeUnassigned:true});
 const nextScope=f.c._getDialogTimeProjectScopeKey(),cacheKey=f.c._getDialogTimeCacheKey(range);
 assert.notEqual(previousScope,nextScope);assert.ok(cacheKey.endsWith(':tz=offset:0'));
 assert.equal(f.c._dialogTimeCache.get(cacheKey).data.totalSeconds,3600);
 const key='pena.timeToday.v1.portal.test~7',migrated=f.state.storage.get(key);write();
 assert.equal(f.state.storage.get(key),migrated,'Old writer changed the migrated preview after scope change');
 assert.equal(JSON.parse(migrated).scope,nextScope.replace(/:g\d+$/,''));
 return{seconds:3600,calendarFenceRetained:true,oldWriterIgnored:true};
});
await phase('failed project preference write leaves old scope, total and storage intact',async()=>{
 const f=selectionFixture();f.seed();const scope=f.c._getDialogTimeProjectScopeKey(),before=Array.from(f.state.storage);
 f.state.failStorage=true;
 assert.throws(()=>f.c._saveDialogTimeProjectPreference({version:1,all:true,ids:[],includeUnassigned:true}),/Storage failed/);
 assert.equal(f.c._getDialogTimeProjectScopeKey(),scope);assert.equal(f.record().data.totalSeconds,3600);
 assert.deepEqual(Array.from(f.state.storage),before);
 return{savedScopeUnchanged:true,totalSeconds:3600};
});
await phase('migration refuses cached data and saved preview from another identity',async()=>{
 const f=selectionFixture();f.seed();const oldScope=f.c._getDialogTimeProjectScopeKey();
 f.state.user='8';f.c._saveDialogTimeProjectPreference({version:1,all:true,ids:[],includeUnassigned:true});
 f.c._migrateDialogTimeProjectSnapshots({all:false,ids:['10'],includeUnassigned:false},{all:true,ids:[],includeUnassigned:true},oldScope,f.c._getDialogTimeProjectScopeKey());
 assert.equal(f.record(),null);f.c._syncDialogTimeTodayPreview(range);assert.equal(f.record(),null);
 assert.equal(f.state.storage.has('pena.timeToday.v1.portal.test~8'),false);
 return{foreignTotalRestored:false};
});
await phase('preview schema 2 restores a verified zero but rejects raw journals, invalid rows and stale scopes',()=>{
 const zero=selectionFixture();zero.seed(0);
 const reloaded=selectionFixture(new Map(zero.state.storage));reloaded.c._syncDialogTimeTodayPreview(range);
 assert.equal(reloaded.record().data.totalSeconds,0);assert.equal(reloaded.record().data.moduleReport,true);
 assert.equal(reloaded.record().hasCompleteSnapshot,false);
 const f=selectionFixture();f.seed();const saved=JSON.parse(f.state.storage.get(previewKey));
 assert.equal(saved.version,2);assert.equal(saved.totalSeconds,3600);
 assert.deepEqual(saved.tasks,[{taskId:'1',seconds:3600}]);assert.equal('items' in saved,false);
 for(const invalid of [
  {version:1,items:[model.normalizeElapsedItem(entry(3635),{utcOffsetMinutes:0})]},
  {userId:'8'},{scope:'other.test~7:projects:10:0'},{day:'2026-09-06'},{savedAt:f.state.now+1},
  {savedAt:f.state.now-86400000},{offset:180},{zone:'offset:180'},{totalSeconds:42},
  {tasks:[...saved.tasks,...saved.tasks],totalSeconds:7200},{tasks:[{taskId:'1',seconds:3635}],totalSeconds:3635},
  {tasks:[{taskId:'0',seconds:3600}]}
 ]){
  const stale=selectionFixture(new Map(f.state.storage));stale.state.storage.set(previewKey,JSON.stringify({...saved,...invalid}));
  stale.c._syncDialogTimeTodayPreview(range);assert.equal(stale.record(),null,JSON.stringify(invalid));
 }
});
for(const locked of [false,true]){
 await phase('a suspended tab cannot replace a newer confirmed zero with a stale hour '+(locked?'under a queued Web Lock':'without Web Locks'),async()=>{
  const a=selectionFixture(),b=selectionFixture(a.state.storage),grant=Promise.withResolvers();
  const late=a.seed(3600,true);let waiting,lockKey;
  if(locked){
   a.c.navigator.locks={request:async(key,write)=>{lockKey=key;await grant.promise;return write();}};
   waiting=late();assert.equal(lockKey,previewKey);
  }
  b.state.now+=100;b.seed(0);
  const newer=b.state.storage.get(previewKey);assert.equal(JSON.parse(newer).totalSeconds,0);
  a.state.now+=1200;grant.resolve();await (locked?waiting:late());
  assert.equal(a.state.storage.get(previewKey),newer,'A delayed writer restored an older report');
  const reload=selectionFixture(new Map(a.state.storage));reload.state.now=a.state.now;
  reload.c._syncDialogTimeTodayPreview(range);assert.equal(reload.record().data.totalSeconds,0);
  return {locked,restoredSeconds:0};
 });
}
await phase('day rollover and user logout cancel a scheduled preview write',async()=>{
 for(const change of ['day','user','logout']){
  const f=selectionFixture(),late=f.seed(3600,true);
  if(change==='day')f.state.now+=86400000;
  if(change==='user')f.state.user='8';
  if(change==='logout')f.state.liveUser='';
  await late();assert.equal(f.state.storage.has(previewKey),false,change);
 }
});
await phase('today button hides old minutes on account, project or calendar change',async()=>{
 for(const change of ['day','user','project','logout']){
  const f=fixture();await f.load();assert.equal(f.toolbar(),'Сегодня 0:01');
  if(change==='day')f.state.now+=86400000;
  if(change==='user')f.state.user='8';
  if(change==='logout')f.state.liveUser='';
  if(change==='project')f.c._saveDialogTimeProjectPreference({...selected,ids:['20']});
  assert.equal(f.toolbar(),change==='project'?'Сегодня …':change==='day'?'Сегодня --:--':'Учёт времени',change);
 }
});
mkdirSync(new URL('./artifacts/',import.meta.url),{recursive:true});
writeFileSync(new URL('./artifacts/time-counter-reset-report.json',import.meta.url),JSON.stringify(report,null,2));
console.log(JSON.stringify(report,null,2));
if(report.phases.some(item=>item.status!=='PASS'))process.exitCode=1;
