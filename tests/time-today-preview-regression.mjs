import {installTimeVmDependencies} from './lib/time-vm-dependencies.mjs';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {createRequire} from 'node:module';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
const model=createRequire(import.meta.url)('../extension/native-time-control.js');
const source=readFileSync(new URL('../extension/injected.js',import.meta.url),'utf8');
const extract=name=>{const at=source.search(new RegExp('\\t(?:async )?function '+name+'\\('));assert(at>=0,name);return source.slice(at,source.indexOf('\n\t}',at)+4);};
const report={sourceSha:createHash('sha256').update(source).digest('hex'),phases:[]};
async function phase(name,fn){try{report.phases.push({name,status:'PASS',evidence:await fn()});}catch(error){report.phases.push({name,status:'FAIL',error:error.stack});}}
const task=(taskId='1',seconds=600)=>({taskId,seconds});
const entry={ID:'502',TASK_ID:'1',USER_ID:'7',SECONDS:1229,CREATED_DATE:'2026-09-08T12:00:00Z',COMMENT_TEXT:'Editor only'};
const day='2026-09-08', identity='portal.test~7';
function fixture(storage=new Map()){
 const state={now:Date.parse(day+'T12:00:00Z'),day,identity,selection:'10',generation:1,storage,
  zone:{utcOffsetMinutes:0},timers:new Map(),sequence:0,writes:[],attempts:0,reads:0,elapsed:[],reports:[],
  rows:[{...task('1',1200),groupId:'10',title:'Private title'},{...task('2',3000),groupId:'20'}]};
 class Clock extends Date{static now(){return state.now;}}
 const today={from:day,to:day};
 // Only the HTML parser needs a browser. The URL, user, date, project filter,
 // report summary and separate editor details use the production read path.
 const c=vm.createContext({
  Date:Clock,Map,Set,Promise,URL,URLSearchParams,AbortController,TextDecoder,location:{origin:'https://portal.test'},
  localStorage:{
   getItem(key){state.reads++;if(state.readError)throw Error('storage read');return storage.get(key)??null;},
   setItem(key,value){state.attempts++;if(state.writeError)throw Error('storage write');state.writes.push({key,value});storage.set(key,value);}
  },
  setTimeout(fn,ms){if([7350,12350,14700,24700].includes(ms))return 'report';assert.equal(ms,250);const id=++state.sequence;state.timers.set(id,fn);return id;},
  clearTimeout:id=>state.timers.delete(id),
  fetch:async(url,options)=>{
   state.reports.push([url,options.credentials,options.cache]);
   return new Response('<html></html>',{status:state.httpStatus||200,headers:{'content-type':'text/html'}});
  },
  _PENA_TIME_CONTROL:{...model,parseDailyReport:()=>structuredClone(state.rows)},
  document:{visibilityState:'visible'},navigator:{onLine:true},
  _dialogTimeTodayPreviewReadKey:'',_dialogTimeTodayPreviewWriteKey:'',_dialogTimeTodayPreviewTimer:null,
  _dialogTimeTodayPreviewPendingKey:'',_dialogTimeTodayPreviewRetry:null,_dialogTimePortalUtcOffsetMinutes:0,
  _getDialogTimeCalendarZone:()=>state.zone,_getDialogTimeCalendarNow:()=>state.now,
  _readDialogTimeProjectPreference:()=>state.selection?{ids:[state.selection],all:false,includeUnassigned:false}:null,
  get _dialogTimeProjectGeneration(){return state.generation;},
  _getDialogTimeIdentityScopeKey:()=>state.identity,_getCurrentBitrixUserId:()=>state.identity.split('~')[1],
  _getDialogTimeTodayKey:()=>state.day,_dialogTimeRange:today,_dialogTimePortalDateKey:today.from,
  _dialogTimeView:'day',_dialogControlNativeWorkspaceTab:'time',_dialogTimeBootstrapToken:null,
  _dialogTimeCache:new Map(),_dialogTimeRangeRevisions:new Map(),_dialogTimeTaskRevisions:{version:1},
  _dialogTimeTaskTitles:new Map(),_dialogTimeProjectCatalogDirty:false,_ensureDialogTimeProjectCatalog:async()=>{},
  _getDialogTimeWorkingTaskIds:()=>[],_queueDialogTimeUiSync:()=>{},_getDialogTimeFriendlyError:e=>e.code,
  _callDialogTimeElapsedPages:async jobs=>{
   state.elapsed.push(...jobs.map(p=>String(p[0])));
   return jobs.map(()=>({data:[{...entry}]}));
  }
 });
 installTimeVmDependencies(c,source);
 vm.runInContext(['_syncDialogTimeTodayPreview','_getDialogTimeProjectScopeKey','_getDialogTimeCalendarZoneKey',
  '_getDialogTimeCacheKey','_getDialogTimeRecord','_setDialogTimeCacheRecord','_hasDialogTimeVerifiedData',
  '_fetchDialogDayReport','_conflictingDialogDayReport','_readDialogDayReport','_loadDialogReportEntries','_loadDialogTimeRange'].map(extract).join('\n'),c);
 const record=()=>c._getDialogTimeRecord(today);
 const seed=(tasks=[task()],extra={})=>c._setDialogTimeCacheRecord(c._getDialogTimeCacheKey(today),{
  data:model.reportSummary(tasks,today),range:today,status:'ready',hasVerifiedData:true,hasCompleteSnapshot:true,
  updatedAt:state.now,dayReportVersion:1,taskFreshness:{},...extra});
 const payload=()=>({version:2,calendar:'user-v1',zone:'offset:0',scope:'portal.test~7:projects:10:0',
  userId:'7',day:state.day,offset:0,savedAt:state.now,totalSeconds:600,tasks:[task()]});
 return {state,c,today,record,seed,payload,sync:()=>c._syncDialogTimeTodayPreview(today),
  flush:async()=>{const jobs=[...state.timers.values()];state.timers.clear();for(const fn of jobs)await fn();},
  saveRaw:value=>storage.set('pena.timeToday.v1.'+state.identity,typeof value==='string'?value:JSON.stringify(value))};
}
async function reconcile(f){
 await f.c._loadDialogTimeRange(f.today);
 await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(f.state.reports,[['https://portal.test/services/timecontrol-new/?date_from=08.09.2026&date_to=08.09.2026&user_id%5B%5D=7','same-origin','no-store']]);
 assert.deepEqual(f.state.elapsed,['1']);
 const {data,hasCompleteSnapshot}=f.record();
 assert.equal(hasCompleteSnapshot,true);
 assert.equal(data.moduleReport,true);
 assert.equal(data.totalSeconds,1200);
 assert.equal(data.items[0].seconds,1229);
 assert.equal(data.tasks[0].seconds,1200);
}
await phase('restore only a provisional total and reconcile it with the personal report',async()=>{
 const original=fixture();original.seed();original.sync();
 assert.equal(original.state.writes.length,0);assert.equal(original.state.timers.size,1);
 await original.flush();assert.equal(original.state.writes.length,1);
 const saved=original.state.writes[0];
 assert.equal(saved.key,'pena.timeToday.v1.portal.test~7');assert.deepEqual(JSON.parse(saved.value),original.payload());
 const f=fixture(original.state.storage);f.state.generation=9;f.sync();
 assert.equal(f.record().data.totalSeconds,600);assert.equal(f.record().restored,true);
 assert.equal(f.record().hasCompleteSnapshot,false);assert.equal(f.record().data.coverage.complete,false);
 assert.equal(Object.keys(f.record().taskFreshness).length,0);assert.equal(f.state.elapsed.length+f.state.reports.length,0);
 await reconcile(f);
 f.sync();await f.flush();
 assert.deepEqual(JSON.parse(f.state.writes[0].value),{...f.payload(),totalSeconds:1200,tasks:[task('1',1200)]});
 return {preview:600,moduleSeconds:1200,editorSeconds:1229,reportReads:1};
});
await phase('ignore valid legacy journals and never save editor totals',async()=>{
 const f=fixture(),legacy=f.payload();
 delete legacy.tasks;delete legacy.totalSeconds;delete legacy.userId;
 legacy.version=1;legacy.items=[model.normalizeElapsedItem(entry)];
 f.saveRaw(legacy);f.sync();assert.equal(f.record(),null);
 f.seed([],{data:model.aggregateElapsedItems(legacy.items)});f.sync();await f.flush();
 assert.equal(f.state.attempts,0);
 const other=fixture();other.saveRaw({...other.payload(),version:1});other.sync();assert.equal(other.record(),null);
 return {legacyJournalSeconds:1229,writes:0};
});
await phase('reject mismatched user, portal, project, calendar, zone and saved time',async()=>{
 const variants={
  identity:{scope:'portal.test~8:projects:10:0'},user:{userId:'8'},noUser:{userId:undefined},userType:{userId:7},
  portal:{scope:'other.test~7:projects:10:0'},project:{scope:'portal.test~7:projects:20:0'},
  pendingType:{scopeSelectionPending:'false'},unassigned:{scope:'portal.test~7:projects:10:1'},calendar:{calendar:'portal'},zone:{zone:'offset:180'},
  day:{day:'2026-09-07'},stale:{savedAt:Date.parse(day+'T12:00:00Z')-86400000},
  previousEvening:{savedAt:Date.parse('2026-09-07T23:59:59Z')},
  future:{savedAt:Date.parse(day+'T12:00:00Z')+1},savedAtString:{savedAt:String(Date.parse(day+'T12:00:00Z'))},
  offsetNull:{offset:null},offsetString:{offset:'0'},offsetWrongDay:{offset:840},version:{version:3}
 };
 for(const [label,change] of Object.entries(variants)){
  const f=fixture();f.saveRaw({...f.payload(),...change});f.sync();
  assert.equal(f.record(),null,label);assert.equal(f.state.timers.size,0,label);
 }
 const f=fixture();f.state.zone={utcOffsetMinutes:840};f.saveRaw({...f.payload(),offset:840,zone:'offset:840'});
 f.sync();assert.equal(f.record(),null,'The user calendar already advanced to tomorrow');
 const pending=fixture();pending.saveRaw({...pending.payload(),scopeSelectionPending:true});pending.sync();
 assert.equal(pending.c._hasDialogTimeVerifiedData(pending.record()),false);assert.equal(pending.record().hasCompleteSnapshot,false);
 return {rejected:Object.keys(variants).length+1,pendingCertified:false};
});
await phase('the same calendar date in a new time zone requires its own preview read',async()=>{
 const f=fixture();
 const zone={timeZone:'Europe/Moscow',utcOffsetMinutes:180};
 const saved={...f.payload(),zone:zone.timeZone,offset:180,savedAt:Date.parse('2026-09-07T21:00:00Z')};
 f.saveRaw(saved);f.sync();assert.equal(f.record(),null);
 f.state.zone=zone;f.c._dialogTimePortalUtcOffsetMinutes=180;f.sync();
 assert.equal(f.record()?.data.totalSeconds,600,'Midnight in the selected zone belongs to today');
 assert.equal(f.record().hasCompleteSnapshot,false);
 f.sync();assert.equal(f.state.reads,2);assert.equal(f.state.attempts,0);
 const past=fixture();past.state.zone=zone;past.c._dialogTimePortalUtcOffsetMinutes=180;
 past.saveRaw({...saved,savedAt:saved.savedAt-1});past.sync();
 assert.equal(past.record(),null,'A timestamp one millisecond before local midnight belongs to yesterday');
 return {zones:2,reads:f.state.reads};
});
await phase('reject corrupt report rows, duplicate task IDs and inconsistent totals',async()=>{
 const variants={
  nullRow:{tasks:[null]},badType:{tasks:{}},zeroId:{tasks:[task('0')]},numericId:{tasks:[task(1)]},
  invalidId:{tasks:[task('x')]},unsafeId:{tasks:[task('9007199254740992')]},
  negative:{tasks:[task('1',-60)],totalSeconds:-60},stringSeconds:{tasks:[task('1','600')]},
  subminute:{tasks:[task('1',601)],totalSeconds:601},fraction:{tasks:[task('1',1.2)],totalSeconds:1.2},
  duplicate:{tasks:[task(),task()],totalSeconds:1200},missingTotal:{totalSeconds:undefined},
  inflated:{totalSeconds:1200},stringTotal:{totalSeconds:'600'},emptyWithTotal:{tasks:[]}
 };
 for(const [label,change] of Object.entries(variants)){
  const f=fixture();f.saveRaw({...f.payload(),...change});f.sync();assert.equal(f.record(),null,label);
 }
 return {rejected:Object.keys(variants).length};
});
const rows=n=>Array.from({length:n},(_,i)=>task(String(i+1),60));
await phase('enforce task and storage limits and tolerate a broken storage backend',async()=>{
 const valid=fixture();valid.saveRaw({...valid.payload(),tasks:rows(2000),totalSeconds:120000});valid.sync();
 assert.equal(valid.record().data.taskCount,2000);assert.equal(valid.record().data.totalSeconds,120000);
 for(const kind of ['tasks','bytes','json','readError']){
  const f=fixture(),data=f.payload();
  if(kind==='tasks'){data.tasks=rows(2001);data.totalSeconds=120060;}
  if(kind==='bytes')data.padding='x'.repeat(524288);
  f.saveRaw(kind==='json'?'{broken':data);f.state.readError=kind==='readError';
  assert.doesNotThrow(()=>f.sync());assert.equal(f.record(),null,kind);
 }
 return {acceptedTasks:2000,rejectedStorageVariants:4};
});
await phase('unverified, partial, loading and failed reports never schedule writes',async()=>{
 const partial=model.reportSummary([task()],{from:day,to:day});partial.coverage.complete=false;
 const variants=[{hasCompleteSnapshot:false},{hasVerifiedData:false},{data:partial},{status:'loading'},
  {status:'error'},{error:'failed'},{updatedAt:0},{updatedAt:Date.parse(day+'T12:00:00Z')+1}];
 for(const extra of variants){const f=fixture();f.seed([task()],extra);f.sync();assert.equal(f.state.timers.size,0);assert.equal(f.state.attempts,0);}
 const f=fixture();f.saveRaw(f.payload());f.sync();f.state.httpStatus=403;
 await assert.rejects(f.c._loadDialogTimeRange(f.today),{code:'REPORT_HTTP_403'});
 f.sync();await f.flush();assert.equal(f.state.attempts,0);assert.equal(f.state.elapsed.length,0);
 return {nonFinalVariants:variants.length,failedReportReads:f.state.reports.length,writes:0};
});
await phase('deferred writes recheck identity, project, date, completeness and size',async()=>{
 const mutations={
  user:f=>f.state.identity='portal.test~8',portal:f=>f.state.identity='other.test~7',
  project:f=>f.state.selection='20',generation:f=>f.state.generation++,
  day:f=>f.state.day='2026-09-09',zone:f=>f.state.zone={utcOffsetMinutes:180},
  invalidOffset:f=>f.c._dialogTimePortalUtcOffsetMinutes=null,
  partial:f=>f.record().hasCompleteSnapshot=false,coverage:f=>f.record().data.coverage.complete=false,
  tasks:f=>f.record().data.tasks=rows(2001),bytes:f=>f.record().data.tasks[0].taskId='1'.repeat(524288)
 };
 for(const [label,mutate] of Object.entries(mutations)){
  const f=fixture();f.seed();f.sync();assert.equal(f.state.timers.size,1,label);mutate(f);await f.flush();
  assert.equal(f.state.attempts,0,label);
 }
 return {deferredFenceVariants:Object.keys(mutations).length,writes:0};
});
await phase('repeated UI refreshes share one deadline and store only the latest report',async()=>{
 const f=fixture(),locks=[];
 f.c.navigator.locks={request:async(name,run)=>{locks.push(name);await Promise.resolve();return run();}};
 for(const seconds of [600,1200,1800]){
  f.state.now++;f.seed([task('1',seconds)]);
  for(let i=0;i<100;i++)f.sync();
 }
 assert.equal(f.state.sequence,1);assert.equal(f.state.timers.size,1);assert.equal(f.state.reads,0,'A report in memory needs no restore');await f.flush();
 assert.equal(f.state.writes.length,1);const saved=JSON.parse(f.state.writes[0].value);
 assert.equal(saved.tasks[0].seconds,1800);assert.equal(saved.totalSeconds,1800);
 for(let i=0;i<100;i++)f.sync();
 assert.deepEqual(locks,['pena.timeToday.v1.portal.test~7']);
 assert.equal(f.state.reads,1,'Only one pre-write freshness check is needed');
 assert.equal(f.state.timers.size,0);
 return {syncs:400,reads:f.state.reads,writes:f.state.attempts,finalSeconds:saved.totalSeconds};
});
await phase('a saved zero needs a report refresh and project changes replace the same user key',async()=>{
 const f=fixture();f.seed([]);f.sync();await f.flush();assert.equal(f.state.storage.size,1);
 const reopened=fixture(f.state.storage);reopened.sync();assert.equal(reopened.record().data.totalSeconds,0);
 assert.equal(reopened.record().hasCompleteSnapshot,false);assert.equal(Object.keys(reopened.record().taskFreshness).length,0);
 await reconcile(reopened);
 f.state.selection='20';f.state.now++;f.seed([task('503',900)]);f.sync();await f.flush();assert.equal(f.state.storage.size,1);
 const saved=JSON.parse([...f.state.storage.values()][0]);assert.equal(saved.scope,'portal.test~7:projects:20:0');
 assert.equal(saved.tasks[0].seconds,900);
 return {restoredZeroCertifiedFresh:false,zeroReconciliationRequests:reopened.state.reports.length,keysPerUser:1};
});
await phase('a second account supersedes a pending timer without overwriting another user',async()=>{
 const f=fixture();f.saveRaw(f.payload());f.seed([task('1',1800)]);f.sync();
 f.state.identity='portal.test~8';f.seed([task('2',300)]);f.sync();
 assert.equal(f.state.timers.size,1);await f.flush();
 assert.equal(f.state.writes.length,1);assert.equal(f.state.writes[0].key,'pena.timeToday.v1.portal.test~8');
 const saved=JSON.parse(f.state.writes[0].value);
 assert.equal(saved.userId,'8');assert.equal(saved.scope,'portal.test~8:projects:10:0');
 assert.equal(saved.totalSeconds,300);
 assert.equal(JSON.parse(f.state.storage.get('pena.timeToday.v1.portal.test~7')).totalSeconds,600);
 return {keys:f.state.storage.size,writes:f.state.attempts};
});
await phase('storage failure backs off for 15 seconds without losing a retry',async()=>{
 const f=fixture();f.seed();f.state.writeError=true;f.sync();await assert.doesNotReject(f.flush());
 assert.equal(f.state.writes.length,0);f.state.writeError=false;
 for(let i=0;i<100;i++)f.sync();
 assert.equal(f.state.timers.size,0);assert.equal(f.state.attempts,1);
 f.state.now+=14999;f.sync();assert.equal(f.state.timers.size,0);
 f.state.now++;f.sync();assert.equal(f.state.timers.size,1);await f.flush();assert.equal(f.state.writes.length,1);
 assert.equal(f.state.attempts,2);
 return {failedWrites:1,laterSuccessfulWrites:1};
});
function previewStore() {
 const request={}, io={}, saved=[], closed=[];
 let timeout;
 const db={
  close:()=>closed.push('close'),
  transaction(name,mode){
   assert.equal(name,'reads');assert.equal(mode,'readwrite');
   return io.tx={
    objectStore:()=>({
     get:key=>{io.key=key;return io.read={};},
     put:(value,key)=>saved.push({value,key})
    })
   };
  }
 };
 const persist=vm.runInNewContext('('+model.persistDayPreview.toString()+')',{
  indexedDB:{open:()=>request},
  setTimeout:fn=>{timeout=fn;return 1;},clearTimeout:()=>{timeout=null;}
 });
 return {request,io,saved,closed,persist,
  timeout:()=>timeout(),open:()=>{request.result=db;request.onsuccess();},
  reply:stamp=>{io.read.result=stamp;io.read.onsuccess();}
 };
}

await phase('commit the report timestamp only after a verified write and wait for transaction completion',async()=>{
 const f=fixture(),db=previewStore();
 f.c._PENA_TIME_CONTROL.persistDayPreview=db.persist;
 f.seed();f.sync();
 let finished=false;
 const work=f.flush().then(()=>{finished=true;});
 db.open();assert.equal(f.state.attempts,0);
 assert.equal(db.io.key,'pena.timeToday.v1.portal.test~7');
 db.reply();
 assert.equal(f.state.writes.length,1);
 assert.deepEqual(db.saved,[{key:db.io.key,value:f.state.now}]);
 await Promise.resolve();assert.equal(finished,false);
 db.io.tx.oncomplete();await work;
 assert.equal(finished,true);assert.deepEqual(db.closed,['close']);
 return {writes:1,metadata:'timestamp only'};
});

await phase('a newer preview wins before its storage event, and a changed account cancels the write',async()=>{
 for(const reason of ['newer','different user','different day','different project','failed report','quota']){
  const f=fixture(),db=previewStore();
  f.c._PENA_TIME_CONTROL.persistDayPreview=db.persist;
  f.seed([task('101',3600)],{requestedAt:f.state.now-300});f.sync();
  const work=f.flush();
  db.open();
  if(reason==='different user')f.state.identity='portal.test~8';
  if(reason==='different day')f.state.day='2026-09-09';
  if(reason==='different project')f.state.selection='20';
  if(reason==='failed report')f.record().status='error';
  if(reason==='quota')f.state.writeError=true;
  db.reply(reason==='newer'?f.state.now-100:undefined);
  db.io.tx.oncomplete();await work;
  assert.equal(f.state.attempts,reason==='quota'?1:0,reason);
  assert.equal(f.state.writes.length,0,reason);
  assert.deepEqual(db.saved,[],reason);
 }
});

await phase('blocked or slow IndexedDB does not lose the local comparison or write twice',async()=>{
 for(const path of ['blocked','denied','open timeout','read timeout','abort','abort after write']){
  const db=previewStore(),f=fixture();
  f.c._PENA_TIME_CONTROL.persistDayPreview=db.persist;
  f.seed();f.sync();
  const work=f.flush();
  if(path==='blocked')db.request.onblocked();
  if(path==='denied')db.request.onerror();
  if(path==='open timeout')db.timeout();
  if(path!=='denied')db.open();
  if(path==='read timeout'){db.timeout();db.reply();db.io.tx.oncomplete();}
  if(path==='abort after write')db.reply();
  if(path.startsWith('abort'))db.io.tx.onabort();
  await work;
  assert.equal(f.state.writes.length,1,path);
  assert.equal(f.state.attempts,1,path);
  assert.equal(db.closed.length,path==='denied'?0:1,path);
  if(path!=='abort after write')assert.equal(db.saved.length,0,path);
 }
});

mkdirSync('tests/artifacts',{recursive:true});
const json=JSON.stringify(report,null,2);
writeFileSync(process.env.PENA_TIME_TODAY_REPORT||'tests/artifacts/time-today-preview-report.json',json);
console.log(json);
if(report.phases.some(p=>p.status==='FAIL'))process.exitCode=1;
