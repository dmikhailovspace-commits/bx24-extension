import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { collectPageErrors, startHarnessServer } from './lib/harness-server.mjs';
import { report } from './lib/report-fixture.mjs';

const server = await startHarnessServer();
const browser = await chromium.launch({headless:true});
const bx = await browser.newPage({viewport:{width:1280,height:820}});
const errors = collectPageErrors(bx);
bx.setDefaultTimeout(8000);
const source = readFileSync(join(process.env.PENA_EXTENSION_DIR || 'extension','injected.js'),'utf8');
const start = '\tasync function boot() {';
assert.ok(source.includes(start));
const instrumented = source.replace(start, start + `
  window.timeSearchProbe = {
    review: id => _readDialogAutomationList([id], () => true),
    background: id => _ensureDialogTimeTaskEligibility(id),
    flag: id => _getFreshDialogTimeTaskEligibility(id),
    results: target => _getDialogTimeTaskSearchState(target),
    projectList: () => _loadDialogTimeProjects(),
    expireProjects: () => { _dialogTimeProjectListOwner.loadedAt -= 61000; },
    active: () => _dialogRestQueue.snapshot().active
  };`);
await bx.route('**/extension/injected.js*', route => route.fulfill({contentType:'application/javascript', body:instrumented}));
await bx.route('**/services/timecontrol-new/**', route => route.fulfill({
  contentType:'text/html',body:report(new URL(route.request().url()).searchParams.get('date_from'),'7')
}));

function installPortal() {
  const rest = BX.rest.callMethod.bind(BX.rest), batch = BX24.callBatch.bind(BX24);
  const log = window.searchLog = {lists:[], gets:[], batches:[], projects:0, holds:[]};
  const task = (id, title) => ({ID:String(id),CHAT_ID:String(Number(id)+1000),TITLE:title,GROUP_ID:'1'});
  const reply = data => ({data:()=>data, error:()=>null});
  const rows = new Map();
  const page = (from,size,title,flag) => Array.from({length:size},(_,i) => {
    const entry=task(from+i,title+' '+(i+1));
    rows.set(entry.ID,entry);
    return flag ? {...entry,ALLOW_TIME_TRACKING:flag} : entry;
  });
  BX.rest.callMethod = (method,params,callback,...args) => {
    if (method === 'sonet_group.get') {
      const projects = [{ID:'1',NAME:'Проект '+(++log.projects)}];
      if (log.holdProject) log.releaseProject=()=>callback(reply(projects));
      else callback(reply(projects));
      return;
    }
    if (method === 'tasks.task.list') {
      if (String(params.filter?.ID).startsWith('7700')) {
        log.holds.push(()=>callback(reply({tasks:[]})));
        return;
      }
      const text=String(params.filter?.TITLE||'').replaceAll('%','');
      if (text) {
        log.lists.push([text,params.start]);
        let tasks=[];
        if (['Зап','Запу'].includes(text)) tasks=page(81000,1,'Запуск');
        if (text==='Каталог') tasks=page(82000+params.start,50,'Каталог');
        if (text==='Проверка') tasks=page(83000,5,'Проверка');
        if (text==='Включено') tasks=page(84000,50,'Включено','Y');
        if (text==='Пусто') tasks=page(85000,3,'Пусто');
        if (text==='Пропуск') tasks=page(86000+params.start,50,'Пропуск');
        if (text==='Обычный') tasks=page(87000,4,'Обычный');
        if (text==='Совпадает') tasks=page(88000,1,'Совпадает');
        const next=(text==='Каталог'||text==='Пропуск') && params.start===0 ? 50 : null;
        callback({...reply({tasks,hasMore:next!=null}),answer:{next}});
        return;
      }
    }
    if (method === 'tasks.task.get' && Number(params.taskId)>=81000 && Number(params.taskId)<90000) {
      const id=String(params.taskId);
      log.gets.push(id);
      const send=()=>callback(reply({task:{...(rows.get(id)||task(id,'Название')),ALLOW_TIME_TRACKING:'Y'}}));
      if (id==='81000') log.releaseGet=send;
      else send();
      return;
    }
    return rest(method,params,callback,...args);
  };
  BX24.callBatch=(jobs,callback,...args)=>{
    const ids=Object.values(jobs).map(job=>String(job.params?.taskId));
    if (!ids.every(id=>rows.has(id))) return batch(jobs,callback,...args);
    log.batches.push(ids);
    const replies={};
    for(const [key,job] of Object.entries(jobs)){
      const id=job.params.taskId;
      if (id==='83002'||id.startsWith('85')) continue;
      if (id==='83003') { replies[key]={error:()=> 'ACCESS_DENIED'};continue; }
      const row=rows.get(id);
      const flag=(id==='83001'||id==='86000'||id==='86001')?'N':'Y';
      replies[key]=reply({task:{...row,ID:id==='83004'?'81000':id,ALLOW_TIME_TRACKING:flag}});
    }
    callback(replies);
  };
}
const search = async (text,target='manual')=>{
  await bx.locator('.pena-native-time-'+target+'-search').fill(text);
  await bx.waitForFunction(({text,target})=>{
    const state=timeSearchProbe.results(target);
    return state.query===text&&!state.timer&&!state.loading;
  },{text,target});
  return bx.evaluate(target=>timeSearchProbe.results(target).results.map(item=>item.taskId),target);
};
try {
  await bx.goto(server.baseUrl+'/tests/native-consistency-harness.html?mode=tasks');
  await bx.locator('.pena-native-time-button').click();
  await bx.locator('.pena-native-time-manual-search').waitFor();
  await bx.evaluate(installPortal);
  const input=bx.locator('.pena-native-time-manual-search');
  await input.fill('Зап');
  await bx.waitForFunction(()=>!!searchLog.releaseGet);
  await input.fill('Запу');
  await bx.waitForFunction(()=>searchLog.lists.length===2);
  await bx.evaluate(()=>searchLog.releaseGet());
  await bx.locator('#pena-time-task-option-81000').waitFor();
  assert.deepEqual(await bx.evaluate(()=>searchLog.gets), ['81000']);
  console.log('PASS longer input keeps the same pending tracking check');

  await bx.evaluate(()=>{searchLog.background=Promise.all(['77001','77002'].map(timeSearchProbe.review));});
  await bx.waitForFunction(()=>searchLog.holds.length===2);
  await bx.evaluate(()=>{searchLog.details=timeSearchProbe.background('81001');});
  await input.fill('81001');
  await bx.locator('#pena-time-task-option-81001').waitFor({timeout:3800});
  assert.equal(await bx.evaluate(()=>searchLog.gets.filter(id=>id==='81001').length),1);
  assert.equal(await bx.evaluate(()=>timeSearchProbe.active()>=2),true);
  await bx.evaluate(()=>{searchLog.holds.forEach(release=>release());return searchLog.background;});
  console.log('PASS exact ID joins the background check during two pending reviews');

  const catalog=await search('Каталог');
  assert.equal(catalog.length,50);
  assert.deepEqual(await bx.evaluate(()=>searchLog.lists.filter(([text])=>text==='Каталог')),[['Каталог',0]]);
  assert.deepEqual(await bx.evaluate(()=>searchLog.batches.map(b=>b.length)),[50]);
  assert.equal((await search('Включено')).length,50);
  assert.deepEqual(await bx.evaluate(()=>searchLog.batches.map(b=>b.length)),[50]);
  assert.deepEqual(await search('Проверка','tracker'),['83000']);
  assert.equal(await bx.evaluate(()=>timeSearchProbe.flag('83004')),null);
  assert.deepEqual(await search('Пусто'),[]);
  await bx.locator('.pena-native-time-search-retry').waitFor();
  assert.equal((await search('Пропуск')).length,50);
  assert.deepEqual(await bx.evaluate(()=>searchLog.batches.map(b=>b.length)),[50,5,3,50,2]);
  assert.deepEqual(await bx.evaluate(()=>searchLog.gets),['81000','81001']);
  console.log('PASS first 50 available results, one batch per gap, denied, omitted and wrong IDs stay out');

  await bx.evaluate(()=>{
    searchLog.batch=BX24.callBatch;
    BX24.callBatch=undefined;
    searchLog.holds=[];
    searchLog.background=Promise.all(['77003','77004'].map(timeSearchProbe.review));
  });
  await bx.waitForFunction(()=>searchLog.holds.length===2);
  await bx.evaluate(()=>{searchLog.details=timeSearchProbe.background('88000');});
  assert.deepEqual(await search('Совпадает'),['88000']);
  assert.equal(await bx.evaluate(()=>timeSearchProbe.active()),2);
  await bx.evaluate(()=>{searchLog.holds.forEach(release=>release());return searchLog.background;});
  assert.deepEqual(await search('Обычный'),['87000','87001','87002','87003']);
  assert.deepEqual(await bx.evaluate(()=>searchLog.gets.slice(2)),['88000','87000','87001','87002','87003']);
  await bx.evaluate(()=>{BX24.callBatch=searchLog.batch;});
  console.log('PASS a title lookup shares an existing queued card, including portals without callBatch');

  const projects=await bx.evaluate(async()=>{
    const probe=timeSearchProbe;
    const first=await Promise.all([probe.projectList(),probe.projectList()]);
    const again=await probe.projectList();
    probe.expireProjects();
    const next=await probe.projectList();
    return [first[0][0].name,first[1][0].name,again[0].name,next[0].name,searchLog.projects];
  });
  assert.deepEqual(projects,['Проект 1','Проект 1','Проект 1','Проект 2',2]);
  await bx.evaluate(()=>{
    searchLog.holdProject=true;
    timeSearchProbe.expireProjects();
    searchLog.owner=timeSearchProbe.projectList();
  });
  await bx.waitForFunction(()=>!!searchLog.releaseProject);
  const switched=await bx.evaluate(async()=>{
    const saved=window.currentBitrixUserId;
    window.currentBitrixUserId='8';
    searchLog.releaseProject();
    const stale=await searchLog.owner;
    window.currentBitrixUserId=saved;
    searchLog.holdProject=false;
    const active=await timeSearchProbe.projectList();
    return [stale,active[0]?.name,searchLog.projects];
  });
  assert.deepEqual(switched,[[],'Проект 4',4]);
  assert.deepEqual(errors,[]);
  console.log('PASS same-user project cache, refresh and cancelled account read');
} finally {
  await browser.close();
  await server.close();
}
