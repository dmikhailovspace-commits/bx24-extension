import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {collectPageErrors,startHarnessServer} from './lib/harness-server.mjs';
import {report} from './lib/report-fixture.mjs';

const server=await startHarnessServer();
const browser=await chromium.launch({headless:true});
const bx=await browser.newPage({viewport:{width:1280,height:820}});
const errors=collectPageErrors(bx);
bx.setDefaultTimeout(6000);
await bx.route('**/*',route=>{
 const url=new URL(route.request().url());
 if(url.origin!==server.baseUrl)return route.abort();
 if(url.pathname==='/services/timecontrol-new/')return route.fulfill({
  contentType:'text/html',body:report(url.searchParams.get('date_from'),url.searchParams.get('user_id[]'))
 });
 return route.continue();
});

// Hold the empty list response and the eligibility checks independently.
// The test only observes the real inputs and results. Reading the tracker's
// internal search state would itself clear it on a change of account.
function installPortal(){
 const rest=BX.rest.callMethod.bind(BX.rest),batch=BX24.callBatch.bind(BX24);
 const api=window.searchFixture={empty:[],checks:[],requests:[],delivered:0};
 const tasks=new Map();
 const answer=data=>({data:()=>data,error:()=>null});
 BX.rest.callMethod=(method,params,callback,...args)=>{
  if(method!=='tasks.task.list'||!params.filter?.TITLE)return rest(method,params,callback,...args);
  const text=params.filter.TITLE.replaceAll('%','');
  api.requests.push([BX.message('USER_ID'),text]);
  const send=rows=>callback(answer({tasks:rows,hasMore:false}));
  if(text.startsWith('Пустой'))return api.empty.push(()=>send([]));
  const pending=text.startsWith('Персональный');
  const base=text.endsWith('трекер')?99200:99100;
  const rows=Array.from({length:pending?3:1},(_,index)=>{
   const id=String(base+(pending?10:0)+index);
   const title=text.startsWith('Длинный')?text+' '+('Проект '.repeat(80)).trim():text+' '+index;
   const row={ID:id,CHAT_ID:String(Number(id)+1000),TITLE:title,GROUP_ID:'1'};
   if(!pending)row.ALLOW_TIME_TRACKING='Y';
   tasks.set(id,row);
   return row;
  });
  send(rows);
 };
 BX24.callBatch=(jobs,callback,...args)=>{
  const entries=Object.entries(jobs);
  if(!entries.every(([,job])=>job.method==='tasks.task.get'&&tasks.has(String(job.params.taskId))))return batch(jobs,callback,...args);
  const replies=Object.fromEntries(entries.map(([key,job])=>[key,answer({
   task:{...tasks.get(String(job.params.taskId)),ALLOW_TIME_TRACKING:'Y'}
  })]));
  api.checks.push(()=>{api.delivered++;callback(replies);});
 };
}
const fields=['manual','tracker'];
const name=target=>target==='tracker'?'трекер':'вручную';
const input=target=>bx.locator('.pena-native-time-'+target+'-search');
const results=target=>bx.locator('.pena-native-time-'+target+'-results');
const tip=bx.locator('.pena-native-time-title-tooltip');
const paint=()=>bx.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
async function assertTipGone(target){
 assert.equal(await tip.isVisible(),false,'The old tooltip is still visible for '+target);
 assert.equal(await tip.textContent(),'');
 assert.equal(await bx.locator('[aria-describedby~="pena-time-title-tooltip"]').count(),0);
 assert.equal(await input(target).getAttribute('aria-activedescendant'),null,'The removed task is still referenced');
}
async function changeQuery(target){
 await input(target).fill('Длинный '+name(target));
 const option=results(target).getByRole('option');
 await option.hover();
 await tip.waitFor({state:'visible'});
 assert.equal(await tip.innerText(),await option.getAttribute('data-pena-full-task-title'));
 assert.equal(await option.getAttribute('aria-describedby'),'pena-time-title-tooltip');
 // Keep the pointer stationary as the old option disappears.
 await input(target).fill('Пустой '+name(target));
 await paint();
 await assertTipGone(target);
 await bx.waitForFunction(()=>searchFixture.empty.length===1);
 await bx.evaluate(()=>searchFixture.empty.shift()());
 await results(target).getByText('Подходящие задачи не найдены',{exact:true}).waitFor();
 await assertTipGone(target);
 await input(target).fill('');
}
async function assertCleared(){
 const state=await bx.evaluate(fields=>fields.map(target=>{
  const find=part=>document.querySelector('.pena-native-time-'+target+'-'+part);
  const field=find('search'),results=find('results');
  return [target,field.value,field.getAttribute('aria-expanded'),field.getAttribute('aria-activedescendant'),
   results.hidden,results.textContent,find('selected').hidden];
 }),fields);
 assert.deepEqual(state,fields.map(target=>[target,'','false',null,true,'',true]));
}
async function assertBlocked(){
 await assertCleared();
 const panel=bx.locator('.pena-native-time-panel');
 assert.equal(await panel.locator('.pena-native-time-loading-overlay').isVisible(),true);
 assert.equal(await panel.locator('.pena-native-time-loading-continue').isVisible(),false);
 assert.equal(await panel.locator('.pena-native-time-total-value').isVisible(),false);
 for(const part of ['panel-head','scroll','tracker'])assert.equal(await panel.locator('.pena-native-time-'+part).evaluate(node=>node.inert),true);
 assert.equal(await tip.isVisible(),false);
 assert.equal(await tip.textContent(),'');
}
async function switchAccount(id){
 await bx.evaluate(user=>{window.currentBitrixUserId=user;window.dispatchEvent(new Event('focus'));},id);
 await paint();
}
async function delayedChecks(afterReturn){
 for(const target of fields)await input(target).fill('Персональный '+(afterReturn?'позже ':'')+name(target));
 await bx.waitForFunction(()=>searchFixture.checks.length===2);
 for(const target of fields)assert.match(await results(target).innerText(),/Поиск/);
 if(afterReturn){
  await switchAccount('8');
  await assertBlocked();
  await switchAccount('7');
 }else{
  await bx.evaluate(()=>{window.currentBitrixUserId='8';});
 }
 await bx.evaluate(()=>searchFixture.checks.splice(0).forEach(finish=>finish()));
 await paint();
 await assertCleared();
 if(!afterReturn){
  await switchAccount('7');
  await assertCleared();
 }
}
try{
 await bx.addInitScript(()=>{
  for(const user of ['7','8'])localStorage.setItem('pena.timeProjects.v1.'+location.host+'~'+user,
   JSON.stringify({version:1,all:false,ids:['1'],includeUnassigned:false}));
 });
 await bx.goto(server.baseUrl+'/tests/native-consistency-harness.html?mode=tasks&nativeCatalog=1&passThrough=1&nativeFirst=1&lazyNative=1');
 await bx.locator('.pena-native-time-button').click();
 await input('manual').waitFor();
 await bx.evaluate(installPortal);
 for(const target of fields)await changeQuery(target);
 console.log('PASS long task tooltips disappear on input, including before an empty response');

 await delayedChecks(false);
 await delayedChecks(true);
 const log=await bx.evaluate(()=>({delivered:searchFixture.delivered,users:searchFixture.requests.map(([user])=>user)}));
 assert.equal(log.delivered,4);
 assert.deepEqual([...new Set(log.users)],['7']);
 console.log('PASS old search batches cannot leave either field busy or return after a second account switch');

 for(const target of fields){
  const query='Новый '+name(target);
  await input(target).fill(query);
  await results(target).getByRole('option').filter({hasText:query}).waitFor();
  assert.doesNotMatch(await results(target).innerText(),/Персональный|Поиск…/);
 }
 // No callbacks are pending now. The identity change itself must clear both lists.
 await bx.waitForFunction(()=>window.__PENA_REST_DIAGNOSTICS__.snapshot().active===0);
 await paint();
 await switchAccount('8');
 await assertBlocked();
 await switchAccount('7');
 await input('manual').fill('Длинный вручную');
 await results('manual').getByRole('option').hover();
 await tip.waitFor({state:'visible'});
 await switchAccount('');
 await assertBlocked();
 assert.deepEqual(errors,[]);
 console.log('PASS ready results and text also disappear on account change without a pending response');
}finally{
 await browser.close();
 await server.close();
}
