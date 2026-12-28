import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {join} from 'node:path';
import { chromium } from 'playwright';
import { collectPageErrors, startHarnessServer } from './lib/harness-server.mjs';
import { report } from './lib/report-fixture.mjs';
const server=await startHarnessServer(), browser=await chromium.launch({headless:true});
const bx=await browser.newPage({viewport:{width:1280,height:820}});
const errors=collectPageErrors(bx);bx.setDefaultTimeout(7000);
const injection=readFileSync(join(process.env.PENA_EXTENSION_DIR || 'extension','injected.js'),'utf8').replace('async function boot() {', `async function boot() {
window.rev={
 state:_getDialogTimeTaskSearchState,
 fresh:_getFreshDialogTimeTaskEligibility,
 expire:id=>_dialogTimeTaskEligibilityCheckedAt.delete(id),
 writable:_isDialogTimeWritableTask,
};`);
await bx.route('**/*',route=>route.request().url().startsWith(server.baseUrl+'/')?route.continue():route.abort());
await bx.route('**/extension/injected.js*', route=>route.fulfill({contentType:'application/javascript',body:injection}));
await bx.route('**/services/timecontrol-new/**', route=>route.fulfill({contentType:'text/html',body:report(new URL(route.request().url()).searchParams.get('date_from'),'7')}));
try{
await bx.addInitScript(()=>localStorage.setItem('pena.timeProjects.v1.'+location.host+'~7',JSON.stringify({version:1,all:false,ids:['1'],includeUnassigned:false})));
await bx.goto(server.baseUrl+'/tests/native-consistency-harness.html?mode=tasks');
await bx.locator('.pena-native-time-button').click();
await bx.locator('.pena-native-time-manual-search').waitFor();
await bx.evaluate(()=>{
 const rest=BX.rest.callMethod.bind(BX.rest),batch=BX24.callBatch.bind(BX24);
 const R=window.R={log:[],gate:null,jobs:[],lists:[]};
 const row=id=>({ID:id,CHAT_ID:String(1000+Number(id)),TITLE:'Проба '+id,GROUP_ID:'1',ALLOW_TIME_TRACKING:'Y'});
 const reply=data=>({data:()=>data,error:()=>null});
 const send=(what,ids,fn)=>{R.log.push(what+':'+ids.join(','));if(R.gate===what)R.jobs.push(fn);else fn();};
 R.release=()=>R.jobs.splice(0).forEach(job=>job());
 R.emit=(id,cmd='task_update',after={ALLOW_TIME_TRACKING:'N'})=>(nativeCustomEventHandlers.get('onPullEvent-tasks')||[]).forEach(handler=>handler(cmd,{FIELDS_AFTER:{ID:id,...after}}));
 BX.rest.callMethod=(m,p,cb,...args)=>{
  if(m==='task.elapseditem.add'){R.log.push('ADD');return cb(reply(2));}
  if(m==='tasks.task.list'&&p.filter?.TITLE){const tasks=R.lists.shift()||[];return send('list',tasks.map(t=>t.ID),()=>cb(reply({tasks,hasMore:false})));}
  if(m==='tasks.task.get'&&/^991/.test(String(p.taskId))){const task={...row(p.taskId),...R.getFields};return send('get',[p.taskId],()=>cb(reply({task})));}
  return rest(m,p,cb,...args);
 };
 BX24.callBatch=(j,cb,...args)=>{
  const ids=Object.values(j).map(v=>v.params?.taskId);
  if(ids.every(id=>/^991/.test(String(id)))){
    const answers=Object.fromEntries(Object.entries(j).map(([k,v])=>[k,reply({task:{...row(v.params.taskId),...R.batchFields}})]));
    return send('batch',ids,()=>cb(answers));
  }
  return batch(j,cb,...args);
 };
 R.page=(base,number,fields={})=>R.lists.push(Array.from({length:number},(_,i)=>({...row(String(base+i)),ALLOW_TIME_TRACKING:undefined,...fields})));
});
const input=t=>bx.locator('.pena-native-time-'+t+'-search');
const manual=input('manual'),tracker=input('tracker');
const option=(id,target='manual')=>bx.locator((target==='manual'?'#pena-time-task-option-':'#pena-time-tracker-task-option-')+id);
const wait=()=>bx.waitForFunction(()=>R.jobs.length>0);
const finish=target=>bx.waitForFunction(t=>{const state=rev.state(t);return !state.timer&&!state.loading},target);
const release=()=>bx.evaluate(()=>{R.gate=null;R.release();});
const log=()=>bx.evaluate(()=>R.log.splice(0));

// Two fields ask for the same task while the page of checks is pending.
await bx.evaluate(()=>{R.gate='batch';R.page(99103,2);});
await manual.fill('Проба');await wait();
await tracker.fill('99103');
await bx.waitForFunction(()=>!rev.state('tracker').timer);
await release();await finish('manual');await finish('tracker');
await option('99103','tracker').waitFor();
await option('99103').waitFor();
assert.deepEqual((await log()).filter(s=>!s.startsWith('list:')),['batch:99103,99104']);
console.log('PASS manual and tracker searches share a pending page even for an exact ID');

// A fresh task change must win over the old list, including its title and flag.
await bx.evaluate(()=>{R.gate='list';R.page(99105,2,{ALLOW_TIME_TRACKING:'Y'});});
await manual.fill('Проба 9910');await wait();
await bx.evaluate(()=>{R.gate=null;R.getFields={ALLOW_TIME_TRACKING:'N'};R.emit('99105');});
await bx.waitForFunction(()=>rev.fresh('99105')===false);
await release();await finish('manual');
assert.equal(await bx.evaluate(()=>rev.fresh('99105')),false);
assert.equal(await option('99105').count(),0);
await option('99106').waitFor();
assert.deepEqual(await log(),['list:99105,99106','get:99105']);
console.log('PASS a delayed list cannot replace a newer task change');

// A task that left this project or has no usable chat cannot be added.
await bx.evaluate(()=>{R.batchFields={GROUP_ID:'2'};R.page(99110,2);});
await manual.fill('Проба 9911');await finish('manual');
assert.equal(await bx.evaluate(()=>rev.writable('99110')),false);
assert.equal(await option('99110').count(),0);
await bx.evaluate(()=>{
  R.batchFields={CHAT_ID:null};R.getFields={CHAT_ID:null};
  R.page(99120,2,{CHAT_ID:null});R.page(99120,2,{CHAT_ID:null});
});
for (const text of ['Проба 991','Проба 9912']) {
  await manual.fill(text);await finish('manual');assert.equal(await option('99120').count(),0);
}
assert.equal((await log()).includes('ADD'),false);
console.log('PASS repeated input omits tasks outside the selection or without a chat');

// A newer title search can also settle before an older page of missing flags.
await bx.evaluate(()=>{R.gate='batch';R.batchFields={};R.page(99140,2);});
await manual.fill('Проба 9914');await wait();
await bx.evaluate(()=>{R.getFields={ALLOW_TIME_TRACKING:'N'};R.page(99140,1,{ALLOW_TIME_TRACKING:'N'});});
await tracker.fill('Проба 99140');await finish('tracker');
assert.equal(await bx.evaluate(()=>rev.fresh('99140')),false);
await release();await finish('manual');
assert.equal(await bx.evaluate(()=>rev.fresh('99140')),false);
assert.equal(await option('99140').count(),0);
await option('99141').waitFor();
await log();
console.log('PASS a late batch cannot undo a newer result from the other search field');

// The task remains selected in the form while a different field fetches suggestions.
await bx.evaluate(()=>{R.batchFields={};R.getFields={};R.page(99130,1,{ALLOW_TIME_TRACKING:'Y'});});
await manual.fill('Проба 9913');await finish('manual');await option('99130').click();
await bx.locator('.pena-native-time-manual-minutes').fill('5');
await bx.evaluate(()=>{rev.expire('99130');R.gate='batch';R.page(99130,2);});
await tracker.fill('Проба 9913');await wait();
await bx.evaluate(()=>{R.getFields={ALLOW_TIME_TRACKING:'N'};});
await bx.locator('.pena-native-time-manual-submit').click();
await release();await finish('tracker');
await bx.waitForFunction(()=>rev.fresh('99130')===false);
await bx.locator('.pena-native-time-manual-submit:enabled').waitFor();
assert.deepEqual((await log()).filter(v=>!v.startsWith('list:')),['batch:99130,99131','get:99130']);
await option('99130','tracker').waitFor({state:'detached'});
assert.deepEqual(errors,[]);
console.log('PASS a pending suggestion cannot double as the fresh check for Add');
}finally{await browser.close();await server.close();}
