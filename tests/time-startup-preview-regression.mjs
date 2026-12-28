import assert from 'node:assert/strict';
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {chromium} from 'playwright';
import {collectPageErrors} from './lib/harness-server.mjs';
import {report} from './lib/report-fixture.mjs';

const root=resolve(import.meta.dirname,'..');
const extension=resolve(process.env.PENA_EXTENSION_DIR||resolve(root,'extension'));
const artifacts=resolve(process.env.PENA_TEST_ARTIFACTS||resolve(root,'tests/artifacts'));
mkdirSync(artifacts,{recursive:true});
const raw=readFileSync(resolve(extension,'injected.js'),'utf8');
const anchor='const _PENA_TIME_CONTROL = window.__PENA_TIME_CONTROL__ || null;';
assert.equal(raw.split(anchor).length-1,1);
// Expose a read-only snapshot. Reload, rendering, storage and Pull use production code.
function snapshot(){
 const range=_getDialogTimeRange('today'),r=_getDialogTimeRecord(range),data=r?.data;
 return {range,scope:_getDialogTimeProjectScopeKey(),restored:r?.restored===true,verified:r?.hasVerifiedData===true,
  complete:r?.hasCompleteSnapshot===true,coverage:data?.coverage?.complete,seconds:data?.totalSeconds??null,
  module:data?.moduleReport===true,reading:!!_getDialogDayRead(range),error:r?.errorCode,detailsPending:data?.detailsPending,
  items:data?.items?.map(({id,userId,seconds})=>({id,userId,seconds})),tasks:data?.tasks?.map(({taskId,seconds})=>({taskId,seconds})),
  userId:_getCurrentBitrixUserId(),pending:!!_dialogTimeElapsedEventTimer,tab:_dialogControlNativeWorkspaceTab};
}
const source=raw.replace(anchor,()=>anchor+'window.startupPreviewProbe='+snapshot.toString()+';');
const fixture=readFileSync(resolve(root,'tests/native-consistency-harness.html'),'utf8');
const scriptAnchor='  <script src="../extension/injected.js"></script>';
assert.equal(fixture.split(scriptAnchor).length-1,1);
function seed(){
 const query=new URLSearchParams(location.search),user=query.get('previewUser')||'7';
 if(user!=='7'){
  window.currentBitrixUserId=user;
  localStorage.setItem('pena.timeProjects.v1.'+location.host.toLowerCase()+'~'+user,JSON.stringify({version:1,all:true,ids:[],includeUnassigned:true}));
 }
 // Install malformed inputs inside the new document, after the old
 // document's deferred save can no longer replace them.
 const fixtureKey='preview-fixture-next-navigation';
 const next=JSON.parse(sessionStorage.getItem(fixtureKey)||'null');
 if(next){
  sessionStorage.removeItem(fixtureKey);
  const host=location.host.toLowerCase();
  localStorage.setItem('pena.timeProjects.v1.'+host+'~7',JSON.stringify(next.projects));
  localStorage.setItem('pena.timeToday.v1.'+host+'~'+user,JSON.stringify(next.saved));
  window.previewSeed=next.mismatch;
 }
 window.timeTaskGroupOverrides={'102':'2'};
 const day=window.timePortalDateKey();
 // The module reports whole minutes per task. Editable entries preserve seconds.
 window.timeSeedItems=[
  {ID:'5001',TASK_ID:'101',USER_ID:'7',SECONDS:'3635',CREATED_DATE:day+'T10:00:00+03:00'},
  {ID:'5002',TASK_ID:'102',USER_ID:'7',SECONDS:'1835',CREATED_DATE:day+'T12:00:00+03:00'},
  {ID:'5003',TASK_ID:'101',USER_ID:'8',SECONDS:'900',CREATED_DATE:day+'T12:00:00+03:00'}
 ];
 window.previewFrames=[];
 const observe=()=>{
  const label=document.querySelector('.pena-native-time-button-label')?.textContent||'';
  const total=document.querySelector('.pena-native-time-total-value');
  const visible=total?.getClientRects().length && getComputedStyle(total).visibility==='visible';
  const value=[label,visible?total.textContent:''];
  if(String(previewFrames.at(-1))!==String(value))previewFrames.push(value);
 };
 new MutationObserver(observe).observe(document.body,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['class','hidden','inert']});
}
const html=fixture.replace(scriptAnchor,()=>'<script>('+seed.toString()+')()</script>\n'+scriptAnchor);
const origin='https://preview.example.test';
const url=query=>origin+'/tests/native-consistency-harness.html?mode=chats&passThrough=1&nativeCatalog=1&lazyNative=1&nativeFirst=1&taskCatalogRows=4'+query;
const browser=await chromium.launch({headless:true});
const phases=[],errors=[],unexpected=[];
const services=new WeakMap();
async function createPage(iso){
 const page=await browser.newPage({viewport:{width:1100,height:800},timezoneId:'UTC'});
 page.setDefaultTimeout(5000);
 errors.push(collectPageErrors(page));
 await installDateClock(page,iso);
 const service={hours:1,requests:[],gate:null};
 services.set(page,service);
 await page.route('**/*',async route=>{
  const request=route.request(),u=new URL(request.url()),path=u.pathname;
  if(u.origin===origin){
   if(path==='/services/timecontrol-new/'){
    const params=Object.fromEntries(u.searchParams);
    service.requests.push(params);
    if(service.gate)await service.gate;
    if(service.denied)return route.fulfill({status:403,contentType:'text/html',body:'Denied'});
    const id=params['user_id[]'],hours=service.hours;
    const body=id==='8'?report(params.date_to,id,[['101','1','0 : 15']],'0 : 15'):
     report(params.date_to,id,[['101','1',hours+' : 00'],['102','2','0 : 30']],hours+' : 30');
    return route.fulfill({contentType:'text/html',body});
   }
   if(path==='/tests/native-consistency-harness.html')return route.fulfill({contentType:'text/html',body:html});
   if(path==='/extension/injected.css')return route.fulfill({contentType:'text/css',body:readFileSync(resolve(extension,'injected.css'))});
   if(/^\/extension\/fonts\/[\w-]+\.ttf$/.test(path))return route.fulfill({contentType:'font/ttf',body:readFileSync(resolve(extension,path.slice(11)))});
   if(/^\/extension\/[\w-]+\.js$/.test(path))return route.fulfill({contentType:'application/javascript',
    body:path==='/extension/injected.js'?source:readFileSync(resolve(extension,path.slice(11)))});
  }
  unexpected.push(request.url());
  return route.abort();
 });
 return page;
}
const state=page=>page.evaluate(()=>({...startupPreviewProbe(),toolbar:document.querySelector('.pena-native-time-button-label')?.textContent,
 elapsed:timeRestCalls.map(params=>String(params[0])),
 full:nativeRestCalls.filter(c=>c.method==='tasks.task.list'&&c.params?.order?.ID==='asc'&&!c.params?.filter?.['>=CHANGED_DATE']).length,
 frames:previewFrames}));
const paint=page=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
async function ready(page,seconds){
 await page.waitForFunction(seconds=>{
  const s=startupPreviewProbe();
  return document.querySelector('.pena-native-time-button-label')&&s.complete&&s.module&&s.coverage&&s.seconds===seconds&&!s.pending&&!s.reading&&!window.__PENA_TIME_LOAD_DIAGNOSTICS__.snapshot().active;
 },seconds);
 await paint(page);
 return state(page);
}
const saved=async(page,seconds)=>{
 await page.waitForFunction(seconds=>JSON.parse(localStorage.getItem('pena.timeToday.v1.'+location.host+'~7')||'null')?.totalSeconds===seconds,seconds);
 return page.evaluate(()=>JSON.parse(localStorage.getItem('pena.timeToday.v1.'+location.host+'~7')));
};
function assertHiddenPreview(snapshot){
 assert.deepEqual(snapshot.elapsed,[]);
 assert.match(snapshot.toolbar,/…|--:--/);
 assert.ok(snapshot.frames.every(([label,total])=>!/\d+:\d+/.test(label)&&!total),'A cached total appeared before verification');
}
async function held(page,navigate=()=>page.reload()){
 const service=services.get(page),before=service.requests.length;
 service.gate=new Promise(resolve=>{
  service.resume=()=>{service.gate=null;resolve();};
 });
 await Promise.all([page.waitForRequest(r=>r.url().startsWith(origin+'/services/timecontrol-new/')),navigate()]);
 await page.waitForFunction(()=>startupPreviewProbe().reading&&document.querySelector('.pena-native-time-button-label')?.textContent.startsWith('Сегодня'));
 await paint(page);
 const s=await state(page);
 assert.equal(service.requests.length,before+1);
 assert.equal(s.complete,false);
 assertHiddenPreview(s);
 return s;
}
async function emitPull(page,events){
 await page.evaluate(events=>{
  const handlers=nativeCustomEventHandlers.get('onPullEvent-tasks')||[];
  if(!handlers.length)throw Error('Missing task Pull handler');
  for(let i=0;i<12;i++)for(const event of events)for(const fn of handlers)fn(...event);
 },events);
}
async function ignorePull(page,events){
 const count=services.get(page).requests.length,before=await state(page);
 await emitPull(page,events);
 await page.waitForTimeout(500);
 const s=await state(page);
 assert.equal(services.get(page).requests.length,count);assert.equal(s.pending,false);
 assert.equal(s.seconds,before.seconds);assert.deepEqual(s.elapsed,before.elapsed);
 return s;
}
const phase=async(name,fn)=>{const began=performance.now();try{const detail=await fn();phases.push({name,status:'PASS',ms:performance.now()-began,detail});}catch(error){phases.push({name,status:'FAIL',error:String(error)});throw error;}};
// Shift only wall-clock dates. Native timers and RAF retain their real cadence;
// the fixed offset also preserves clock continuity across page reloads.
const installDateClock=(page,iso)=>page.addInitScript(offset=>{
 const NativeDate=Date;
 function ShiftedDate(...args){
  if(!new.target)return new NativeDate(NativeDate.now()+offset).toString();
  return Reflect.construct(NativeDate,args.length?args:[NativeDate.now()+offset],new.target);
 }
 Object.setPrototypeOf(ShiftedDate,NativeDate);ShiftedDate.prototype=NativeDate.prototype;
 ShiftedDate.now=()=>NativeDate.now()+offset;window.Date=ShiftedDate;
},Date.parse(iso)-Date.now());
const page=await createPage('2026-09-08T10:00:00Z');
const service=services.get(page);
let initialSaved;
try{
 await phase('closed startup uses the module and saves only minute totals for the resolved identity',async()=>{
  await page.goto(url('&timeUserCurrentFallback=1&timeUserCurrentDelay=120'));
  const s=await ready(page,5400);
  assert.notEqual(s.tab,'time');assert.equal(s.userId,'7');assert.match(s.toolbar,/1:30/);
  assert.equal(s.full,0);assert.deepEqual(s.elapsed,[]);
  assert.deepEqual(service.requests,[{date_from:'08.09.2026',date_to:'08.09.2026','user_id[]':'7'}]);
  initialSaved=await saved(page,5400);
  assert.equal(initialSaved.version,2);assert.equal(initialSaved.calendar,'user-v1');assert.equal(initialSaved.zone,'offset:180');
  assert.equal(initialSaved.offset,180);assert.equal(initialSaved.day,'2026-09-08');assert.equal(initialSaved.userId,'7');
  assert.deepEqual(initialSaved.tasks,[{taskId:'101',seconds:3600},{taskId:'102',seconds:1800}]);
  assert.ok(!('items' in initialSaved));
  return s;
 });
 await phase('reload keeps a valid preview private and blocks the editor until the module responds',async()=>{
  const s=await held(page);
  assert.equal(s.restored,true);assert.equal(s.verified,true);assert.equal(s.module,true);assert.equal(s.coverage,false);
  assert.equal(s.seconds,5400);assert.deepEqual(s.items,[]);assert.deepEqual(s.tasks,initialSaved.tasks);
  await page.locator('.pena-native-time-button').click();
  const panel=page.locator('.pena-native-time-panel');
  await panel.locator('.pena-native-time-loading-overlay').waitFor({state:'visible'});
  await paint(page);
  assert.equal(await panel.getAttribute('aria-busy'),'true');
  assert.equal(await panel.locator('.pena-native-time-total-value').isVisible(),false);
  for(const name of ['panel-head','scroll','tracker'])assert.equal(await panel.locator('.pena-native-time-'+name).evaluate(el=>el.inert),true,name);
  assert.equal(await panel.locator('.pena-native-time-row-delete:visible,.pena-native-time-entry-row:visible').count(),0);
  const blocked=await state(page);
  assertHiddenPreview(blocked);
  assert.equal(service.requests.length,2);
  await page.screenshot({path:resolve(artifacts,'time-startup-preview-restored.png')});
  service.resume();
  return blocked;
 });
 await phase('the editor preserves 3635 and 1835 seconds while the module total stays at 5400',async()=>{
  await ready(page,5400);
  await page.waitForFunction(()=>startupPreviewProbe().items?.length===2);
  const panel=page.locator('.pena-native-time-panel:not(.--read-blocked)');
  const toggle=panel.locator('.pena-native-time-tracked-toggle');
  if(await toggle.getAttribute('aria-expanded')==='false')await toggle.click();
  await panel.locator('.pena-native-time-entry-row').first().waitFor();
  const s=await state(page);
  assert.equal(s.seconds,5400);assert.equal(s.restored,false);assert.deepEqual(s.tasks,initialSaved.tasks);
  assert.deepEqual(s.items.sort((a,b)=>a.id.localeCompare(b.id)),[{id:'5001',userId:'7',seconds:3635},{id:'5002',userId:'7',seconds:1835}]);
  assert.equal(await panel.locator('.pena-native-time-total-value').innerText(),'1 ч 30 мин');
  assert.match(s.toolbar,/1:30/);
  assert.ok(s.frames.every(([label,total])=>(!/\d+:\d+/.test(label)||label.endsWith('1:30'))&&(!total||total==='1 ч 30 мин')));
  await page.waitForFunction(at=>JSON.parse(localStorage.getItem('pena.timeToday.v1.'+location.host+'~7')).savedAt>at,initialSaved.savedAt);
  assert.deepEqual((await saved(page,5400)).tasks,initialSaved.tasks);
  assert.deepEqual(s.elapsed.sort(),['101','102']);assert.equal(service.requests.length,2);
  await panel.getByRole('button',{name:'Закрыть учёт времени',exact:true}).click();
  return s;
 });
 await phase('a changed report replaces the restored total while the panel stays closed',async()=>{
  const s=await held(page);
  assert.equal(s.restored,true);assert.equal(s.seconds,5400);
  service.hours=2;service.resume();
  const current=await ready(page,9000);
  assert.ok(current.frames.every(([label])=>!/\d+:\d+/.test(label)||label.endsWith('2:30')));
  assert.match(current.toolbar,/2:30/);assert.notEqual(current.tab,'time');assert.deepEqual(current.elapsed,[]);
  assert.equal(current.restored,false);assert.equal(service.requests.length,3);await saved(page,9000);
  return current;
 });
 await phase('comments, checklists, titles and unrelated tasks do not trigger time requests',async()=>{
  return ignorePull(page,[
   ['task_comment_update',{TASK_ID:'101',ID:'102'}],
   ['task_checklist_update',{TASK_ID:'101',ID:'102'}],
   ['task_update',{TASK_ID:'101',FIELDS_AFTER:{ID:'101',TITLE:'Updated title'}}],
   ['task_update',{TASK_ID:'90901'}],
   ['task_add',{TASK_ID:'90902'}],
   ['task_elapsed_delete',{ID:'101'}]
  ]);
 });
 for(const [command,params,hours,seconds] of [
  ['task_update',{TASK_ID:'101'},3,12600],
  ['task_update',{FIELDS_AFTER:{ID:'101',TIME_SPENT_IN_LOGS:14435}},4,16200],
  ['elapsed_update',{TASK_ID:'101'},5,19800]
 ])await phase('coalesce closed '+command+' events into one report for '+hours+' hours and 30 minutes',async()=>{
  const before=service.requests.length;
  service.hours=hours;
  await page.evaluate(hours=>{timeSeedItems[0].SECONDS=String(hours*3600+35);},hours);
  await emitPull(page,[[command,params]]);
  const s=await ready(page,seconds);
  await saved(page,seconds);
  assert.equal(service.requests.length,before+1);assert.deepEqual(s.elapsed,[]);assert.equal(s.full,0);
  assert.notEqual(s.tab,'time');assert.equal(s.toolbar,'Сегодня '+hours+':30');
  return s;
 });
 await phase('opening a confirmed report loads only the two editable journals',async()=>{
  const before=service.requests.length;
  await page.locator('.pena-native-time-button').click();
  await page.waitForFunction(()=>startupPreviewProbe().items?.length===2);
  const s=await state(page);
  assert.equal(service.requests.length,before);assert.deepEqual(s.elapsed.sort(),['101','102']);
  assert.equal(await page.locator('.pena-native-time-total-value').innerText(),'5 ч 30 мин');
  return s;
 });
 await phase('a rejected module report must not expose any cached estimate',async()=>{
  const s=await held(page);
  assert.equal(s.restored,true);assert.equal(s.seconds,19800);
  service.denied=true;
  await page.locator('.pena-native-time-button').click();
  await page.locator('.pena-native-time-loading-overlay').waitFor();
  service.resume();
  await page.waitForFunction(()=>startupPreviewProbe().error==='REPORT_HTTP_403');
  await paint(page);const failed=await state(page);
  assert.equal(failed.seconds,null);assert.equal(failed.verified,false);
  assertHiddenPreview(failed);
  assert.equal(await page.locator('.pena-native-time-scroll').evaluate(el=>el.inert),true);
  assert.equal(await page.locator('.pena-native-time-total-value').isVisible(),false);
  return failed;
 });
 service.denied=false;
 for(const mismatch of ['projects','identity','host','journal-v1','non-minute','duplicate','wrong-total','zone','day'])await phase('reject preview with '+mismatch,async()=>{
  await page.evaluate(({saved,mismatch})=>{
   const host=location.host.toLowerCase();
   const projects={version:1,all:mismatch!=='projects',ids:mismatch==='projects'?['2']:[],includeUnassigned:mismatch!=='projects'};
   if(mismatch==='identity')saved.scope=saved.scope.replace('~7:','~8:');
   if(mismatch==='host')saved.scope=saved.scope.replace(host,'foreign.example.test');
   if(mismatch==='journal-v1')Object.assign(saved,{version:1,items:[{id:'5001',taskId:'101',userId:'7',seconds:3635}]});
   if(mismatch==='non-minute'){saved.tasks[0].seconds=3635;saved.totalSeconds=5435;}
   if(mismatch==='duplicate')saved.tasks[1].taskId='101';
   if(mismatch==='wrong-total')saved.totalSeconds=9000;
   if(mismatch==='zone')saved.zone='UTC';
   if(mismatch==='day')saved.day='2026-09-07';
   sessionStorage.setItem('preview-fixture-next-navigation',JSON.stringify({projects,saved,mismatch}));
  },{saved:initialSaved,mismatch});
  const s=await held(page,()=>page.goto(url(mismatch==='identity'?'&previewUser=8':'')));
  assert.equal(await page.evaluate(()=>window.previewSeed),mismatch);
  assert.equal(s.restored,false);assert.equal(s.seconds,null);
  assert.equal(service.requests.at(-1)['user_id[]'],mismatch==='identity'?'8':'7');
  service.resume();
  await ready(page,mismatch==='identity'?900:mismatch==='projects'?1800:19800);
  if(mismatch==='projects')await ignorePull(page,[['task_update',{TASK_ID:'101',FIELDS_AFTER:{ID:'101',GROUP_ID:'1'}}]]);
  return s;
 });
 await phase('a UTC browser reloads the next date in the Bitrix user timezone',async()=>{
  const midnight=await createPage('2026-09-08T22:30:00Z');
  try{
   await midnight.goto(url(''));await ready(midnight,5400);
   const stored=await saved(midnight,5400);assert.equal(stored.day,'2026-09-09');assert.equal(stored.offset,180);
   const s=await held(midnight);
   assert.equal(s.range.from,'2026-09-09');assert.equal(s.restored,true);assert.equal(s.seconds,5400);
   const clock=services.get(midnight);assert.equal(clock.requests.at(-1).date_from,'09.09.2026');clock.resume();
   const current=await ready(midnight,5400);assert.match(current.toolbar,/1:30/);
   return {preview:s,current};
  }finally{services.get(midnight).resume?.();await midnight.close();}
 });
 assert.deepEqual(errors.flat(),[]);assert.deepEqual(unexpected,[]);console.log('PASS time startup preview, '+phases.length+' phases');
}catch(error){console.error(JSON.stringify({phase:phases.at(-1),last:await state(page).catch(()=>null),requests:service.requests,errors:errors.flat(),unexpected},null,2));throw error;}
finally{
 service.resume?.();
 writeFileSync(resolve(artifacts,'time-startup-preview-report.json'),JSON.stringify({phases,errors:errors.flat()},null,2));
 await browser.close();
}
