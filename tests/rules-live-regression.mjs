import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {chromium} from 'playwright';
import {startHarnessServer} from './lib/harness-server.mjs';

const source=readFileSync(process.env.PENA_RULES_SOURCE || 'extension/injected.js','utf8');
const injected=source.replace('\tasync function boot() {',`\tasync function boot() {
 window.liveRules={clock:at=>{_ensureDialogTimePortalDate.clock={at,receivedAt:Date.now()};},items:_getDialogControlItemsForMode,save:_saveDialogControlItemsForMode,key:_dialogAutomationKey,
 move:_moveDialogControlItemsToFolder,removeFolder:_removeDialogControlFolder,
 seed:meta=>_setDialogRecentMeta(_dialogRecentMeta,meta),get:_getDialogRecentMeta,
 apply:_applyDialogAutomation,open:_openDialogAutomation,read:id=>_callBxRestMethod('tasks.task.get',{taskId:id}),
 prime:(rows,age)=>_mergeDialogTaskCatalogRows(rows,{scope:_getDialogTimeIdentityScopeKey(),readAt:Date.now()-age,revisions:new Map()}),
 mountButton:button=>_setDialogRulesButtonState(button,_dialogRulesButtonState()),
 sync:_syncDialogRulesButtons,schedule:_scheduleDialogAutomation,tickets:_dialogAutomationTickets,select:_setDialogControlNativeActiveFolderId};`);
const server=await startHarnessServer(),browser=await chromium.launch({headless:true}),results=[];
const focus=(process.env.PENA_RULES_SCENARIO||'').split('|').filter(Boolean);
async function scenario(name,run){
 if(focus.length&&!focus.some(part=>name.includes(part)))return;
 const page=await browser.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
 try{
  await page.route('**/extension/injected.js*',route=>route.fulfill({contentType:'application/javascript',body:injected}));
  await page.goto(server.baseUrl+'/tests/native-consistency-harness.html?mode=tasks&nativeCatalog=1&passThrough=1&lazyNative=1&skipInitialMount=1');
  await page.waitForFunction(()=>window.liveRules&&window.nativeCustomEventHandlers.get('onPullEvent-tasks')?.length);
  await page.evaluate(()=>{
   window.liveTaskRecords={};window.liveRequests=[];window.liveHeld=[];window.liveListRequests=[];
   const nativeBatch=BX24.callBatch.bind(BX24);
   BX24.callBatch=(calls,callback,...args)=>{
    const jobs=Object.entries(calls);
    if(!jobs.every(([,c])=>c.method==='tasks.task.list' && Array.isArray(c.params.filter?.ID)))
     return nativeBatch(calls,callback,...args);
    window.liveBatchCount=(window.liveBatchCount||0)+1;
    const pages={};
    for(const [key,c] of jobs)BX.rest.callMethod(c.method,c.params,response=>{
     const error=response.error();
     pages[key]={...response,error:()=>error};
     if(Object.keys(pages).length===jobs.length)callback(pages);
    });
   };
   const original=BX.rest.callMethod;
   BX.rest.callMethod=function(method,params,callback){
    if(method==='tasks.task.list' && Array.isArray(params.filter?.ID)){
     liveListRequests.push([...params.filter.ID]);
     const tasks=params.filter.ID.map(id=>liveTaskRecords[id]).filter(Boolean).map(task=>structuredClone(task));
     if(window.liveOmit)tasks.length=0;
     if(window.livePartial)tasks.forEach(task=>delete task.createdBy);
     const deliver=()=>callback({error:()=>window.liveListError||null,data:()=>({tasks})});
     if(window.liveListHold)liveHeld.push(deliver);else deliver();return;
    }
   if(method==='tasks.task.get' && window.liveSeparateTime && params.select?.includes('ALLOW_TIME_TRACKING')){
    callback({error:()=>null,data:()=>({task:{id:params.taskId,allowTimeTracking:'N'}})});return;
   }
   if(method==='tasks.task.get' && liveTaskRecords[String(params.taskId)]){
     const task=structuredClone(liveTaskRecords[String(params.taskId)]);liveRequests.push(String(params.taskId));
     const deliver=()=>callback({error:()=>null,data:()=>({task})});
     if(window.liveHold)liveHeld.push(deliver);else deliver();return;
    }
    if(method==='im.dialog.get'&&params.DIALOG_ID==='chat99003'){
     callback({error:()=>null,data:()=>({id:99003,entity_type:'TASKS',entity_id:'88003'})});return;
    }
    return original.call(this,method,params,callback);
   };
   window.liveEmit=(id,fields={},command='task_update')=>{
    for(const fn of nativeCustomEventHandlers.get('onPullEvent-tasks')||[])fn(command,{TASK_ID:id,FIELDS_AFTER:{ID:id,...fields}});
   };
   const items=liveRules.items('tasks');
   liveRules.save('tasks',[...items,{id:'folder:live-a',type:'folder',title:'В работе'},{id:'folder:live-b',type:'folder',title:'Готово'}]);
   window.liveConfigure=(auto=true)=>localStorage.setItem(liveRules.key('tasks'),JSON.stringify({version:1,excludedIds:[],autoAcceptTransfers:auto,rules:[
    {id:'live-a',enabled:true,folderId:'folder:live-a',match:'all',conditions:[{field:'status',op:'eq',value:'3'}]},
    {id:'live-b',enabled:true,folderId:'folder:live-b',match:'all',conditions:[{field:'status',op:'eq',value:'5'}]}
   ]}));
   window.liveSeed=(id,taskId,status='3')=>{
    liveRules.seed({id,taskId,isTask:true,displayTitle:'Live task',automationFacts:{title:'Live task',status,...(status==='5'?{createdBy:'7'}:{})},availability:'available'});
    liveRules.save('tasks',[...liveRules.items('tasks').filter(x=>x.id!==id),{id,taskId,title:'Live task',folderId:'folder:live-a',automationHandled:true}]);
   };
   liveConfigure();
  });
  await run(page);assert.deepEqual(errors,[]);results.push({name,passed:true});
 }catch(error){results.push({name,passed:false,error:String(error.stack),errors:errors.slice(0,3),state:await page.evaluate(()=>({visibility:document.visibilityState,boot:!!window.liveRules,time:!!window.__PENA_TIME_CONTROL__,pull:window.nativeCustomEventHandlers?.get('onPullEvent-tasks')?.length||0,requests:window.liveRequests,lists:window.liveListRequests?.slice(-2),items:window.liveRules?.items('tasks').filter(x=>/^chat99/.test(x.id)).map(x=>({...x,meta:liveRules.get(x.id)}))})).catch(()=>null)});}finally{await page.close();console.log(JSON.stringify(results.at(-1)));}
}
const placed=(page,id,folder)=>page.waitForFunction(({id,folder})=>liveRules.items('tasks').find(x=>x.id===id)?.folderId===folder,{id,folder},{timeout:10000});
try{
 for(const source of ['card','list'])await scenario('Recover an unavailable review via '+source,async page=>{
  await page.waitForTimeout(400);
  await page.clock.install();
  await page.evaluate(source=>{
   liveConfigure(false);
   localStorage.setItem(liveRules.key('tasks')+'.locks',JSON.stringify(liveRules.items('tasks').map(i=>i.id)));
   const task={id:'86866',chatId:'99866',title:'Документация',createdBy:'7',status:'5'};
   liveSeed('chat99866',task.id,'5');
   liveRules.prime([task],source==='list'?119000:0);
   liveRules.apply('tasks',liveRules.items('tasks'));
   liveTaskRecords[task.id]={};
   if(source==='card')liveEmit(task.id,{STATUS:'5'});
   if(source==='card')liveRules.open();
   liveRules.schedule(0);
  },source);
  const card=page.locator('.pena-automation-ticket').filter({hasText:'№86866'});
  await page.clock.runFor(1450);
  if(source==='list'){await page.evaluate(()=>liveRules.open());await page.clock.runFor(750);}
  assert.match(await card.innerText({timeout:1500}),/Повторим/);
  assert.equal(await card.locator('button,input').count(),0);
  await page.evaluate(()=>{liveTaskRecords['86866']={id:'86866',chatId:'99866',title:'Документация',createdBy:'7',status:'5'};});
  await page.clock.runFor(6000);
  assert.equal(await card.getByRole('button',{name:'Подтвердить перенос'}).count(),1);
  assert.equal(await page.evaluate(()=>liveRules.items('tasks').find(x=>x.id==='chat99866').folderId),'folder:live-a');
  assert.equal(await page.evaluate(()=>liveListRequests.filter(ids=>ids.includes('86866')).length),source==='card'?1:2);
 });
 for(const action of ['confirm','skip','auto'])await scenario('First status match after manual filing: '+action,async page=>{
  const folder=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('pena.dialogControl.v1.tasks')).find(x=>x.id==='chat99115').folderId);
  const moved=await page.evaluate(auto=>{
   liveConfigure(auto);
   const key=liveRules.key('tasks'),config=JSON.parse(localStorage.getItem(key));
   config.rules.shift();
   localStorage.setItem(key,JSON.stringify(config));
   const task=liveTaskRecords['88115']={id:'88115',chatId:'99115',title:'Live task',createdBy:'7',status:'3'};
   liveSeed('chat99115',task.id);
   const items=liveRules.items('tasks');
   items.find(x=>x.id==='chat99115').folderId='';
   liveRules.save('tasks',items);
   liveRules.prime([task],0);
   return liveRules.move(['chat99115'],'folder:live-a');
  },action==='auto');
  assert.equal(moved,false);
  assert.equal(await folder(),'');
  const popup=page.getByRole('alertdialog',{name:'Перенести вручную?'});
  assert.match(await popup.innerText(),/попадёт в исключения/);
  await popup.getByRole('button',{name:'Перенести',exact:true}).click();
  assert.equal(await folder(),'folder:live-a');
  await page.evaluate(()=>{
   const key=liveRules.key('tasks')+'.locks';
   if(!JSON.parse(localStorage.getItem(key)).includes('chat99115'))throw new Error('Missing manual exclusion');
   liveTaskRecords['88115'].status='5';
   liveRules.prime([liveTaskRecords['88115']],0);
   liveRules.apply('tasks',liveRules.items('tasks'));
   liveRules.open();
  });
  assert.equal(await folder(),'folder:live-a');
  assert.equal(await page.evaluate(()=>liveRules.tickets('tasks').length),0);
  await page.getByRole('tab',{name:'Пересортировка',exact:true}).click();
  await page.getByRole('button',{name:'Исключения',exact:true}).click({timeout:2500});
  await page.getByRole('button',{name:'Снова предлагать переносы',exact:true}).click();
  await page.getByRole('button',{name:'Закрыть',exact:true}).click();
  await page.evaluate(()=>{liveTaskRecords['88115'].status='5';liveEmit('88115',{STATUS:'5'});});
  await page.waitForFunction(()=>liveRules.items('tasks').find(x=>x.id==='chat99115').folderId==='folder:live-b'||
   liveRules.tickets('tasks').some(([id])=>id==='chat99115'),null,{timeout:5000});
  if(action==='auto'){
   assert.equal(await folder(),'folder:live-b');
   assert.equal(await page.evaluate(()=>liveRules.tickets('tasks').length),0);
   return;
  }
  assert.equal(await folder(),'folder:live-a');
  await page.evaluate(()=>liveRules.open());
  const card=page.locator('.pena-automation-ticket').filter({hasText:'№88115'});
  await card.getByRole('button',{name:action==='skip'?'Пропустить':'Подтвердить перенос',exact:true}).click({timeout:3000});
  await card.waitFor({state:'detached',timeout:3000});
  await page.evaluate(()=>liveRules.apply('tasks',liveRules.items('tasks'),null,null,true));
  assert.equal(await folder(),action==='skip'?'folder:live-a':'folder:live-b');
  assert.equal(await page.evaluate(()=>liveRules.tickets('tasks').length),0);
 });
 await scenario('First status match after removal of a legacy manual folder',async page=>{
  const state=await page.evaluate(()=>{
   liveConfigure(false);
   liveSeed('chat99116','88116');
   const items=liveRules.items('tasks');
   items.find(x=>x.id==='chat99116').awaitingFirstRule=true;
   liveRules.save('tasks',items);
   const removed=liveRules.removeFolder('folder:live-a');
   liveRules.prime([{id:'88116',chatId:'99116',title:'Live task',createdBy:'7',status:'5'}],0);
   liveRules.apply('tasks',liveRules.items('tasks'),null,null,true);
   const item=JSON.parse(localStorage.getItem('pena.dialogControl.v1.tasks')).find(x=>x.id==='chat99116');
   return [removed,item.folderId||'',item.automationHandled,!!item.awaitingFirstRule,liveRules.tickets('tasks').length];
  });
  assert.deepEqual(state,[true,'',true,false,1]);
 });
 await scenario('Indicator distinguishes a held proposal from a confirmed one',async page=>{
  await page.evaluate(()=>{
   liveConfigure(false);
   const button=document.createElement('button');
   button.className='pena-native-rules-button';button.id='held-check';document.body.appendChild(button);
   const task={id:'88073',chatId:'99073',title:'Live task',createdBy:'7',status:'5'};
   liveSeed('chat99073',task.id,'5');
   liveRules.prime([task],0);
   liveRules.apply('tasks',liveRules.items('tasks'));
  });
  await page.locator('#held-check.--pending').waitFor({timeout:3000});
  const states=await page.evaluate(()=>{
   const button=document.querySelector('#held-check');
   const lit=()=>button.classList.contains('--pending');
   const task={id:'88073',chatId:'99073',title:'Live task',createdBy:'7',status:'5'};
   const apply=row=>{
    liveRules.prime([row],0);
    liveRules.apply('tasks',liveRules.items('tasks'));
    return [lit(),liveRules.tickets('tasks').length,liveRules.tickets('tasks',true).length];
   };
   const states=[apply(task)];
   for(let i=0;i<3;i++){
    states.push(apply({...task,createdBy:undefined}));
    states.push(apply(task));
   }
   const observer=new MutationObserver(()=>{});
   observer.observe(button,{attributes:true});
   for(let i=0;i<20;i++)liveRules.sync();
   const changes=observer.takeRecords().length;observer.disconnect();
   states.push(apply({...task,status:'3'}));
   return {states,changes};
  });
  const ready=[true,1,1],checking=[false,0,1];
  assert.deepEqual(states,{states:[ready,checking,ready,checking,ready,checking,ready,[false,0,0]],changes:0});
 });
 for(const issue of ['hidden','older request','busy detail'])await scenario('Fresh edit survives '+issue,async page=>{
  await page.evaluate(issue=>{
   liveConfigure(false);
   const task=liveTaskRecords['88075']={id:'88075',chatId:'99075',title:'Live task',createdBy:'7',status:'3'};
   liveSeed('chat99075',task.id);
   liveRules.prime([task],0);
   liveRules.apply('tasks',liveRules.items('tasks'));
   if(issue==='hidden'){
    Object.defineProperty(document,'visibilityState',{configurable:true,value:'hidden'});
    Object.defineProperty(document,'hidden',{configurable:true,value:true});
   }else if(issue==='older request'){
    window.liveHold=true;void liveRules.read(task.id);
   }else{
    const another=liveTaskRecords['88076']={...task,id:'88076',chatId:'99076'};
    liveSeed('chat99076',another.id);liveRules.prime([another],0);
    window.liveHold=true;liveEmit(another.id);
   }
  },issue);
  if(issue!=='hidden')await page.waitForFunction(()=>liveHeld.length===1,null,{timeout:3500});
  await page.evaluate(()=>{
   window.liveHold=false;
   liveTaskRecords['88075'].status='5';liveEmit('88075');
  });
  if(issue==='hidden'){
   await page.waitForTimeout(360);
   assert.deepEqual(await page.evaluate(()=>liveRequests),[]);
   await page.evaluate(()=>{delete document.hidden;delete document.visibilityState;document.dispatchEvent(new Event('visibilitychange'));});
  }
  if(issue==='older request'){
   await page.waitForTimeout(500);
   await page.evaluate(()=>liveHeld.shift()());
  }
  await page.waitForFunction(()=>liveRules.tickets('tasks').some(([id])=>id==='chat99075'),null,{timeout:2000});
  if(issue==='busy detail')await page.evaluate(()=>liveHeld.shift()());
  assert.equal(await page.evaluate(()=>liveRules.items('tasks').find(x=>x.id==='chat99075').folderId),'folder:live-a');
 });

for(const growth of ['arrival','expiry'])await scenario('Stable progress during '+growth,async page=>{
  await page.waitForTimeout(350);
  await page.clock.install();
  await page.evaluate(growth=>{
   liveConfigure(false);
   localStorage.setItem(liveRules.key('tasks')+'.locks',JSON.stringify(liveRules.items('tasks').map(i=>i.id)));
   window.packets=[];window.next=960000;
   window.appendTasks=(n,age=0)=>{
    const items=liveRules.items('tasks'),rows=[];
    for(let i=0;i<n;i++){
     const id=String(next++);
     rows.push(liveTaskRecords[id]={id,chatId:id,title:'Задача',createdBy:'7',status:i===0?'5':'3'});
     items.push({id:'chat'+id,taskId:id,title:'Задача',folderId:'folder:live-a',automationHandled:true});
    }
    liveRules.save('tasks',items);
    if(age)liveRules.prime(rows,age);
    liveRules.apply('tasks',items);liveRules.schedule(0);
   };
   BX.rest.callBatch=(calls,callback)=>{
    const results={};
    for(const [key,{params}] of Object.entries(calls)){
     const ids=params.filter.ID,tasks=ids.map(id=>structuredClone(liveTaskRecords[id]));
     liveListRequests.push(ids);
     results[key]={data:()=>({tasks}),error:()=>null};
    }
    packets.push(()=>callback(results));
   };
   appendTasks(1,1);
   appendTasks(400,growth==='expiry'?121000:0);
   if(growth==='expiry'){appendTasks(150,118700);appendTasks(300,118250);}
   liveRules.open();
  },growth);
  await page.getByRole('tab',{name:'Пересортировка'}).click();
  const panel=page.locator('.pena-automation-tickets'),text=()=>page.locator('.pena-review-toast .pena-review-remaining,.pena-review-toast .pena-review-background').textContent({timeout:1600});
  await page.clock.runFor(950);
  assert.equal(await page.evaluate(()=>packets.length),2);
  assert.doesNotMatch(await text(),/Задач на проверке|Проверили/);
  await page.evaluate(()=>packets.shift()());
  await page.clock.runFor(200);
  const done=await text();
  assert.match(done,/Проверили [1-9]\d* задач/);
  for(const n of [150,300]){
   await page.clock.runFor(390);
   await page.evaluate(([n,growth])=>{
    if(growth==='arrival')appendTasks(n);
    else liveRules.schedule(0);
    liveRules.save('tasks',liveRules.items('tasks').map(x=>({...x})));
    liveRules.schedule(0);
   },[n,growth]);
   await page.clock.runFor(130);
   assert.equal(await text(),done,'New arrivals and aging rows must not reduce the verified count');
  }
  // The final arrival has its own three seconds in the foreground.
  await page.clock.runFor(3300);
  assert.match(await text(),/в фоне/);
  assert.equal((await text()).split('.')[0],done.split('.')[0]);
  assert.ok(await page.evaluate(()=>packets.length>=2),'An outstanding packet cannot block the next one');
  for(let i=0;i<6;i++){
   await page.evaluate(()=>packets.pop()?.());
   await page.clock.runFor(230);
  }
  assert.equal(await page.locator('.pena-review-remaining,.pena-review-background').count(),0);
  assert.equal(await panel.getByRole('button',{name:'Подтвердить перенос',exact:true}).count(),4);
  assert.deepEqual(await page.evaluate(()=>[liveListRequests.flat().length,new Set(liveListRequests.flat()).size,liveRequests.length]),[850,850,0]);
});
for(const channel of ['batch','single','delta','overflow','wrong date','malformed','quota','denied','later edit'])await scenario('Bounded warm audit: '+channel,async page=>{
 await page.waitForTimeout(350);
 await page.clock.install();
 await page.evaluate(channel=>{
  liveConfigure(false);
  const items=liveRules.items('tasks');
  localStorage.setItem(liveRules.key('tasks')+'.locks',JSON.stringify(items.map(i=>i.id)));
  const supportsDate=!['batch','single'].includes(channel);
  if(channel==='single')BX24.callBatch=BX.rest.callBatch=undefined;
  const now=Date.now(),old=new Date(now-600000).toISOString();
  const rows=[];
  for(let i=0;i<850;i++){
   const id=String(970000+i);
   rows.push(liveTaskRecords[id]={id,chatId:id,title:'Задача',createdBy:'7',status:'3',...(supportsDate?{changedDate:old}:{})});
   items.push({id:'chat'+id,taskId:id,title:'Задача',folderId:'folder:live-a',automationHandled:true});
  }
  liveRules.save('tasks',items);
  liveRules.clock(now+300000);
  liveRules.prime(rows,30500);
  liveRules.apply('tasks',items);
  const updated=liveTaskRecords['970849'];updated.status='5';updated.changedDate=new Date(now+295000).toISOString();
  window.dates=[];window.starts=[];
  const previous=BX.rest.callMethod;
  BX.rest.callMethod=function(method,params,cb){
   if(method==='tasks.task.list'&&params.filter?.['>=CHANGED_DATE']){
    dates.push({date:Date.parse(params.filter['>=CHANGED_DATE'])-now,start:params.start,fields:params.select});
    const tasks=[structuredClone(updated)];
    if(channel==='overflow') for(let i=0;i<49;i++)tasks.push({...rows[i],changedDate:updated.changedDate});
    if(channel==='wrong date')tasks[0].changedDate=old;
    const error=({quota:'QUERY_LIMIT_EXCEEDED',denied:'ACCESS_DENIED'})[channel];
    const send=()=>cb({error:()=>error?{error}:null,data:()=>channel==='malformed'?{}:{tasks}});
    if(channel==='later edit')liveHeld.push(send);else send();
    return;
   }
   if(method==='tasks.task.list'&&params.filter?.ID) starts.push(params.start);
   return previous.apply(this,arguments);
  };
  liveRules.schedule(0);
 },channel);
 await page.clock.runFor(360);
 if(channel==='later edit'){
  await page.evaluate(()=>{liveTaskRecords['970849'].status='3';liveEmit('970849',{STATUS:'3'});});
  await page.clock.runFor(240);
  await page.evaluate(()=>liveHeld.shift()());
 }
 await page.clock.runFor(channel==='single'?3000:1000);
 const info=await page.evaluate(()=>({dates,starts,reads:liveListRequests.flat(),details:liveRequests,batches:window.liveBatchCount||0,
  tickets:liveRules.tickets('tasks').map(([id])=>id),folder:liveRules.items('tasks').find(i=>i.taskId==='970849').folderId,
  age:Date.now()-liveRules.get('chat970000').taskCatalogFetchedAt}));
 const direct=['batch','single','overflow','wrong date','malformed'].includes(channel);
 if(!['batch','single'].includes(channel)){
  assert.equal(info.dates.length,1);assert.equal(info.dates[0].start,-1);assert.ok(info.dates[0].fields.includes('CHANGED_DATE'));
  assert.ok(Math.abs(info.dates[0].date-209500)<1000,'server clock and overlap');
 }else assert.equal(info.dates.length,0);
 if(direct){
  assert.equal(info.reads.length,850);assert.equal(new Set(info.reads).size,850);
  assert.equal(info.starts.length,17);assert.ok(info.starts.every(start=>start===-1));
  if(channel!=='single')assert.ok(info.batches>=2&&info.batches<=4);
 }else{
  assert.equal(info.reads.length,0);
  assert.ok(info.age>30000,'absence from changes is not proof');
 }
 assert.deepEqual(info.tickets,['quota','denied','later edit'].includes(channel)?[]:['chat970849']);
 assert.equal(info.folder,'folder:live-a');
 assert.deepEqual(info.details,channel==='later edit'?['970849']:[]);
 if(channel==='delta'){
  await page.clock.fastForward(61000);
  await page.clock.runFor(1300);
  assert.ok(await page.evaluate(()=>liveListRequests.flat().includes('970000')),'periodic direct renewal is not skipped');
 }
});

for(const issue of ['partial','pressure','stale','one slow','lost packet','thirty omitted'])await scenario('Independent card queue: '+issue, async page=>{
 await page.waitForTimeout(350);
 await page.clock.install();
 await page.evaluate(issue=>{
  liveConfigure(false);
  const items=liveRules.items('tasks');
  localStorage.setItem(liveRules.key('tasks')+'.locks',JSON.stringify(items.map(i=>i.id)));
  for(let i=0;i<850;i++){
   const id=String(950000+i);
   liveTaskRecords[id]={id,chatId:id,title:'Задача',status:'5',createdBy:'7'};
   if(i>4&&i<849)liveTaskRecords[id].status='3';
   items.push({id:'chat'+id,taskId:id,title:'Задача',folderId:'folder:live-a',automationHandled:true});
  }
  window.cardPackets=[];
  window.cards=[];
  window.lost=[];
  const old=BX.rest.callMethod;
  BX.rest.callMethod=function(method,params,cb){
   if(method==='tasks.task.get'&&issue==='one slow'&&params.taskId==='950000'){
    liveRequests.push(params.taskId);cards.push(()=>cb({error:()=>null,data:()=>({task:structuredClone(liveTaskRecords[params.taskId])})}));return;
   }
   return old.apply(this,arguments);
  };
  BX.rest.callBatch=(calls,callback)=>{
   const result={};
   let card=false,first=false;
   for(const [key,{method,params}] of Object.entries(calls)){
    if(method==='tasks.task.get'){
     const task=structuredClone(liveTaskRecords[params.taskId]);
     card=true;cardPackets.push(params.taskId);
     if(issue==='partial'&&params.taskId==='950001')continue;
     result[key]={error:()=>issue==='pressure'&&params.taskId==='950002'?{error:'QUERY_LIMIT_EXCEEDED'}:null,data:()=>({task})};
    }else{
     const ids=params.filter.ID;
     liveListRequests.push(ids);
     if(ids.includes('950000'))first=true;
     const tasks=ids.filter(id=>+id>=950000+(issue==='one slow'?1:issue==='lost packet'?0:issue==='thirty omitted'?30:5)).map(id=>structuredClone(liveTaskRecords[id]));
     result[key]={error:()=>null,data:()=>({tasks})};
    }
   }
   if(card)cards.push(()=>callback(result));
   else if(first&&issue==='lost packet'&&!lost.length)lost.push(()=>callback(result));
   else callback(result);
  };
  liveRules.save('tasks',items);
  liveRules.open();liveRules.schedule(0);
 },issue);
 await page.clock.runFor(1100);
 const state=()=>page.evaluate(()=>[liveListRequests.flat().length,liveRules.tickets('tasks').map(([id])=>id).sort(),liveRequests,cardPackets]);
 const [read,visible,requests,cards]=await state();
 assert.equal(read,850,'Neither a slow packet nor inaccessible cards may stall the rest of the catalog');
 assert.ok(visible.includes('chat950849'));
 if(issue==='lost packet'){
  assert.equal(visible.length,1);
  await page.clock.runFor(14000);
  assert.equal((await state())[1].length,6,'Local timeout gets one bounded retry');
  await page.evaluate(()=>lost.shift()());
  await page.clock.runFor(300);
  assert.equal((await state())[0],1200);return;
 }
 assert.deepEqual(cards,Array.from({length:issue==='one slow'?0:issue==='thirty omitted'?30:5},(_,i)=>String(950000+i)));
 assert.deepEqual(requests,issue==='one slow'?['950000']:[]);
 if(issue==='stale'){
  await page.evaluate(()=>{liveTaskRecords['950003'].status='3';liveEmit('950003',{STATUS:'3'});});
  await page.clock.runFor(200);
 }
 await page.evaluate(()=>window.cards.shift()());
 await page.clock.runFor(750);
 const [,tickets,reads]=await state();
 const omit=issue==='stale'?'chat950003':issue==='pressure'?'chat950002':null;
 assert.deepEqual(tickets,['chat950000','chat950001','chat950002','chat950003','chat950004','chat950849'].filter(id=>id!==omit));
 assert.deepEqual(reads,issue==='partial'?['950001']:issue==='one slow'?['950000']:issue==='stale'?['950003']:[]);
 assert.equal(await page.evaluate(()=>liveRules.items('tasks').filter(i=>i.taskId&&i.folderId==='folder:live-b').length),0);
});

for(const auto of [false,true])await scenario('Change feed rejects stale, incomplete and conflicting versions, auto='+auto,async page=>{
 await page.waitForTimeout(350);
 await page.clock.install();
 await page.evaluate(auto=>{
  liveConfigure(auto);
  const items=liveRules.items('tasks');
  localStorage.setItem(liveRules.key('tasks')+'.locks',JSON.stringify(items.map(i=>i.id)));
  const now=Date.now(),date=age=>new Date(now-age).toISOString();
  const rows=[];
  for(let i=0;i<210;i++){
   const id=String(974000+i),chatId=String(975000+i);
   rows.push(liveTaskRecords[id]={id,chatId,title:'Тест',createdBy:'7',status:'3',changedDate:date(40000)});
   items.push({id:'chat'+chatId,taskId:id,title:'Тест',folderId:'folder:live-a',automationHandled:true});
  }
  liveRules.save('tasks',items);liveRules.clock(now);liveRules.prime(rows,30500);liveRules.apply('tasks',items);
  const delta=rows.slice(0,6).map(row=>({...row,status:'5',changedDate:date(500)}));
  delta[0].changedDate=date(60000);        // Older than the confirmed status.
  delta[1].changedDate=date(-300000);      // Future date.
  delta[2].changedDate=date(40000);        // Conflicting same-second update.
  delete delta[3].chatId;
  delta[4].chatId='888888';
  liveTaskRecords[delta[0].id]=delta[0];    // ID lookup can itself be stale.
  liveTaskRecords[delta[5].id]=delta[5];    // Only this change is valid.
  window.changeCount=0;
  const old=BX.rest.callMethod;
  BX.rest.callMethod=function(method,params,callback){
   if(method==='tasks.task.list'&&params.filter?.['>=CHANGED_DATE']){
    changeCount++;callback({error:()=>null,data:()=>({tasks:delta})});return;
   }
   return old.apply(this,arguments);
  };
  window.wrongMoves=[];
  document.addEventListener('pena-automation-review-changed',()=>{
   const items=liveRules.items('tasks');
   for(const row of items)if(row.taskId>='974000'&&row.taskId<'974005'&&row.folderId!=='folder:live-a')wrongMoves.push(row.taskId);
   for(const [id] of liveRules.tickets('tasks'))if(/^chat97500[0-4]$/.test(id))wrongMoves.push(id);
  });
  liveRules.schedule(0);
 },auto);
 await page.clock.runFor(1400);
 const info=await page.evaluate(()=>[changeCount,wrongMoves,liveListRequests.flat().sort(),liveRequests,
  liveRules.tickets('tasks').map(([id])=>id),
  liveRules.items('tasks').filter(i=>i.folderId==='folder:live-b').map(i=>i.id),
  liveRules.get('chat975000').automationFacts.status]);
 assert.deepEqual(info,[1,[],['974000','974001','974002','974003','974004'],[],auto?[]:['chat975005'],auto?['chat975005']:[],'3']);
});
await scenario('Review reuses unchanged controls and selects later arrivals',async page=>{
 await page.waitForTimeout(350);
 await page.clock.install();
 await page.evaluate(()=>{
  liveConfigure(false);
  const items=liveRules.items('tasks');
  localStorage.setItem(liveRules.key('tasks')+'.locks',JSON.stringify(items.map(i=>i.id)));
  for(let i=0;i<450;i++){
   const id=String(977000+i);
   liveTaskRecords[id]={id,chatId:id,title:'Одинаковая задача',createdBy:'7',status:'5'};
   items.push({id:'chat'+id,taskId:id,title:'Одинаковая задача',folderId:'folder:live-a',automationHandled:true});
  }
  window.liveListHold=true;
  liveRules.save('tasks',items);liveRules.open();liveRules.schedule(0);
 });
 await page.clock.runFor(950);
 await page.evaluate(()=>liveHeld.splice(0,5).forEach(cb=>cb()));
 await page.clock.runFor(200);
 const cards=page.locator('.pena-automation-tickets>.pena-automation-ticket');
 assert.equal(await cards.count(),250);
 const selected=cards.first().locator('.pena-automation-ticket-heading input');
 await selected.check();
 await selected.evaluate(el=>{window.control=el;el.focus();});
 await page.evaluate(()=>liveHeld.splice(0).forEach(cb=>cb()));
 await page.clock.runFor(300);
 assert.equal(await cards.count(),450);
 assert.ok(await selected.evaluate(el=>el===control&&el.checked&&document.activeElement===el));
 await cards.first().getByRole('button',{name:'Выбрать похожие'}).click();
 assert.equal(await page.locator('.pena-automation-ticket-heading input:checked').count(),450);
 await page.evaluate(()=>{liveListHold=false;});
 await cards.first().getByRole('button',{name:'Пропустить',exact:true}).click();
 await page.waitForFunction(n=>document.querySelectorAll('.pena-automation-tickets>.pena-automation-ticket').length===n,449,{timeout:2200});
 assert.equal(await cards.count(),449);
 assert.equal(await page.locator('.pena-automation-ticket-heading input:checked').count(),449);
 await cards.last().getByRole('button',{name:'Подтвердить перенос',exact:true}).click();
 await page.waitForFunction(n=>document.querySelectorAll('.pena-automation-tickets>.pena-automation-ticket').length===n,448,{timeout:2200});
 assert.equal(await cards.count(),448);
 assert.equal(await page.evaluate(()=>liveRules.items('tasks').find(item=>item.taskId==='977449').folderId),'folder:live-b');
});

await scenario('Grouped edit cannot clear another task pending a current revision',async page=>{
 await page.waitForTimeout(350);await page.clock.install();
 await page.evaluate(()=>{
  liveConfigure(true);
  localStorage.setItem(liveRules.key('tasks')+'.locks',JSON.stringify(liveRules.items('tasks').map(i=>i.id)));
  const now=Date.now();
  liveRules.clock(now);
  for(const id of ['973001','973002','973003']){
   liveSeed('chat'+id,id,'3');
   const row=liveTaskRecords[id]={id,chatId:id,title:'Тест',createdBy:'7',status:'3',changedDate:new Date(now-40000).toISOString()};
   liveRules.prime([row],100);
   row.status='5';row.changedDate=new Date(now-(id==='973002'?60000:50)).toISOString();
  }
  liveRules.apply('tasks',liveRules.items('tasks'));
  for (const id of ['973001','973002','973003'])liveEmit(id,{STATUS:'5'});
 });
 const placed=()=>page.evaluate(()=>liveRules.items('tasks').filter(i=>i.folderId==='folder:live-b').map(i=>i.taskId).sort());
 await page.clock.runFor(1000);
 assert.deepEqual(await placed(),['973001','973003']);
 assert.deepEqual(await page.evaluate(()=>[liveRules.get('chat973002').automationFacts.status,liveRequests]),['3',['973002']]);
 await page.evaluate(()=>{liveTaskRecords['973002'].changedDate=new Date(Date.now()-20).toISOString();});
 await page.clock.runFor(2000);
 assert.deepEqual(await placed(),['973001','973002','973003']);
});

for (const cadence of ['healthy','slow','no batch']) await scenario('Packet limits on a '+cadence+' connection',async page=>{
 await page.waitForTimeout(350);
 await page.clock.install();
 await page.evaluate(cadence=>{
  liveConfigure(false);
  const items=liveRules.items('tasks');
  localStorage.setItem(liveRules.key('tasks')+'.locks',JSON.stringify(items.map(i=>i.id)));
  for(let i=0;i<2400;i++){
   const id=String(940000+i);
   liveTaskRecords[id]={id,chatId:id,title:'Тест',status:i===2399?'5':'3',createdBy:'7'};
   items.push({id:'chat'+id,taskId:id,title:'Тест',folderId:'folder:live-a',automationHandled:true});
  }
  const original=BX24.callBatch;
  window.packetSizes=[];window.inFlight=0;window.peak=0;
  if(cadence==='no batch'){
   BX.rest.callBatch=BX24.callBatch=undefined;
   const single=BX.rest.callMethod;
   BX.rest.callMethod=function(m,p,cb){
    if(m==='tasks.task.list'&&p.filter?.ID){
     peak=Math.max(peak,++inFlight);
     return single.call(this,m,p,result=>setTimeout(()=>{inFlight--;cb(result);},900));
    }
    return single.apply(this,arguments);
   };
  }else BX24.callBatch=(calls,cb,...args)=>{
   if(!Object.values(calls).every(c=>c.method==='tasks.task.list'&&c.params.filter?.ID))return original(calls,cb,...args);
   peak=Math.max(peak,++inFlight);packetSizes.push(Object.keys(calls).length);
   original(calls,result=>setTimeout(()=>{inFlight--;cb(result);},cadence==='healthy'?700:2100));
  };
  liveRules.save('tasks',items);liveRules.apply('tasks',items);liveRules.schedule(0);
 },cadence);
 await page.clock.runFor(cadence==='healthy'?3900:cadence==='slow'?9800:22900);
 const stats=await page.evaluate(()=>({peak,packetSizes,n:liveListRequests.flat().length,distinct:new Set(liveListRequests.flat()).size,
  cards:liveRequests.length,proposals:liveRules.tickets('tasks').map(([id])=>id)}));
 assert.deepEqual([stats.peak,stats.n,stats.distinct,stats.cards,stats.proposals],[2,2400,2400,0,['chat942399']]);
 if(cadence==='no batch')assert.deepEqual(stats.packetSizes,[]);
 else{
  assert.deepEqual(stats.packetSizes.slice(0,2),[7,7]);
  assert.equal(Math.max(...stats.packetSizes),cadence==='healthy'?12:7);
 }
});
 for(const issue of ['missing page','unsupported','denied','quota','edit'])await scenario('Large review batch: '+issue,async page=>{
  await page.evaluate(issue=>{
   liveConfigure(false);
   const items=liveRules.items('tasks');
   localStorage.setItem(liveRules.key('tasks')+'.locks',JSON.stringify(items.filter(i=>i.taskId||i.id.startsWith('chat')).map(i=>i.id)));
   for(let i=0;i<648;i++){
    const id=String(940000+i);
    items.push({id:'chat'+id,taskId:id,title:'Задача '+i,folderId:'folder:live-a',automationHandled:true});
    liveTaskRecords[id]={id,chatId:id,title:'Задача '+i,createdBy:'7',status:[0,50,647].includes(i)?'5':'3'};
   }
   window.packets=[];
   BX.rest.callBatch=(calls,callback)=>{
    packets.push(Object.values(calls));
    const response={};
    for(const [key,{params}] of Object.entries(calls)){
     const ids=params.filter.ID, tasks=ids.map(id=>structuredClone(liveTaskRecords[id]));
     const targeted=ids.includes('940050');
     if(targeted && issue==='missing page')continue;
     const error=targeted && ({denied:'ACCESS_DENIED',quota:'QUERY_LIMIT_EXCEEDED'})[issue];
     response[key]={error:()=>error?{error}:null,data:()=>({tasks})};
    }
    liveHeld.push(()=>callback(issue==='unsupported' ? {error:()=>({error:'BATCH_NOT_SUPPORTED'})} : response));
   };
   liveRules.save('tasks',items);liveRules.open();liveRules.schedule();
  },issue);
  await page.waitForFunction(()=>liveHeld.length===2,null,{timeout:3500});
  const packets=await page.evaluate(()=>window.packets);
  assert.deepEqual(packets.map(p=>p.length),[7,6]);
  const calls=packets.flat();
  assert.ok(calls.every(({method,params})=>method==='tasks.task.list' && params.filter.ID.length<=50 && params.select.includes('ACCOMPLICES')));
  const ids=calls.flatMap(c=>c.params.filter.ID);
  assert.equal(ids.length,648);
  assert.equal(new Set(ids).size,648);
  await page.evaluate(()=>liveHeld.pop()());
  const buttons=page.locator('.pena-automation-tickets').getByRole('button',{name:'Подтвердить перенос',exact:true});
  await buttons.first().waitFor({timeout:1500});
  assert.equal(await buttons.count(),1);
  await page.evaluate(issue=>{
   if(issue==='edit'){liveTaskRecords['940050'].status='3';liveEmit('940050',{STATUS:'3'});}
   liveHeld.shift()();
  },issue);
  await page.waitForFunction(()=>!document.querySelector('.pena-review-remaining')&&liveRules.tickets('tasks').length>=2,null,{timeout:4300});
  await page.waitForTimeout(150);
  assert.equal(await buttons.count(),['missing page','unsupported'].includes(issue)?3:2);
  const reads=await page.evaluate(()=>[liveListRequests,liveRequests]);
  if(issue==='unsupported'){
   assert.equal(reads[0].length,13);
   assert.deepEqual(reads[0].flat().sort(),ids.sort());
   assert.deepEqual(reads[1],[]);
   return;
  }
  assert.deepEqual(reads,issue==='missing page'?[[calls[1].params.filter.ID],[]]:issue==='edit'?[[],['940050']]:[[],[]]);
 });
 for(const issue of ['missing status','omitted row'])await scenario('647 of 648 releases the list despite '+issue,async page=>{
  await page.evaluate(issue=>{
   liveConfigure(false);
   const items=liveRules.items('tasks');
   localStorage.setItem(liveRules.key('tasks')+'.locks',JSON.stringify(items.filter(i=>i.taskId).map(i=>i.id)));
   for(let i=0;i<648;i++){
    const id=String(940000+i);
    items.push({id:'chat'+id,taskId:id,title:'Задача '+i,folderId:'folder:live-a',automationHandled:true});
    liveTaskRecords[id]={id,chatId:id,title:'Задача '+i,createdBy:'7',status:i<2?'5':'3'};
   }
   const old=BX.rest.callMethod;
   BX.rest.callMethod=function(m,p,cb){
    if(m==='tasks.task.list' && p.filter?.ID?.includes('940647')){
     const last=liveTaskRecords['940647'];
     if(issue==='omitted row')delete liveTaskRecords['940647'];
     else liveTaskRecords['940647']={...last,status:undefined};
     old.call(this,m,p,cb);
     liveTaskRecords['940647']=last;
     return;
    }
    return old.call(this,m,p,cb);
   };
   window.liveHold=true;liveRules.save('tasks',items);liveRules.open();liveRules.schedule();
  },issue);
  await page.waitForFunction(()=>liveRequests.includes('940647')&&liveHeld.length===1,null,{timeout:8500});
  const list=page.locator('.pena-automation-tickets');
  const toast=page.locator('.pena-review-toast');
  await toast.locator('.pena-review-remaining').waitFor({state:'attached',timeout:1800});
  assert.match(await toast.textContent(),/940647/);
  assert.equal(await toast.locator('.pena-review-collection').count(),0);
  assert.equal(await list.locator('progress').count(),0);
  assert.equal(await list.getByRole('button',{name:'Подтвердить перенос',exact:true}).count(),2);
  await page.evaluate(()=>liveHeld.shift()());
  await toast.locator('.pena-review-remaining').waitFor({state:'detached',timeout:3000});
  assert.equal(await list.getByRole('button',{name:'Подтвердить перенос',exact:true}).count(),2);
 });
 for(const issue of ['deleted','stale status'])await scenario('Reject an obsolete move after '+issue,async page=>{
  await page.evaluate(issue=>{
   liveSeed('chat99077','88077');window.liveHold=true;
   liveTaskRecords['88077']={id:'88077',chatId:'99077',title:'Live task',createdBy:'7',status:'5'};
   liveEmit('88077',{STATUS:issue==='deleted'?'5':'3'});
  },issue);
  await page.waitForFunction(()=>liveHeld.length===1);
  await page.evaluate(issue=>{
   if(issue==='deleted')liveEmit('88077',{},'task_delete');
   liveTaskRecords['88077'].status='3';
   liveHold=false;liveHeld.shift()();
  },issue);
  if(issue==='stale status')await page.waitForFunction(()=>liveRequests.length===2,null,{timeout:3000});
  await page.waitForTimeout(500);
  assert.equal(await page.evaluate(()=>liveRules.items('tasks').find(x=>x.id==='chat99077').folderId),'folder:live-a');
 });
 await scenario('Indicator stays blue through partial results and lights once after loading',async page=>{
  const frames=await page.evaluate(async()=>{
   liveConfigure(false);window.liveListHold=true;window.liveHold=true;
   localStorage.setItem(liveRules.key('tasks')+'.locks',JSON.stringify(liveRules.items('tasks').map(i=>i.id)));
   const task={id:'88074',chatId:'99074',title:'Live task',createdBy:'7',status:'5'};
   const tail={...task,id:'88075',chatId:'99075',status:'3'};
   liveRules.save('tasks',[...liveRules.items('tasks'),...[task,tail].map(row=>({
    id:'chat'+row.chatId,taskId:row.id,title:row.title,folderId:'folder:live-a',automationHandled:true
   }))]);
   const mount=()=>{
    const button=document.createElement('button');
    button.className='pena-native-rules-button';liveRules.mountButton(button);document.body.append(button);
    return button;
   };
   const button=mount(),frames=[];
   const sample=async rows=>{
    if(rows.length)liveRules.prime(rows,0);
    liveRules.apply('tasks',liveRules.items('tasks'));
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    const state=b=>[b.classList.contains('--loading'),b.classList.contains('--pending'),
     getComputedStyle(b).boxShadow.includes('234, 179, 8'),b.title];
    const replacement=mount();
    frames.push([state(button),state(replacement),liveRules.tickets('tasks').length]);
    replacement.remove();
   };
   await sample([]);
   await sample([task]);
   await sample([{...task,createdBy:undefined}]);
   await sample([task]);
   await new Promise(resolve=>setTimeout(resolve,750));
   await sample([tail]);
   await sample([tail]);
   await sample([{...task,status:'3'}]);
   return frames;
  });
  const blue=[true,false,false,'Проверяем задачи для пересортировки'];
  const yellow=[false,true,true,'Есть переносы для подтверждения'];
  const idle=[false,false,false,'Автосортировка диалогов по папкам'];
  assert.deepEqual(frames,[[blue,blue,0],[blue,blue,1],[blue,blue,0],[blue,blue,1],
   [yellow,yellow,1],[yellow,yellow,1],[idle,idle,0]]);
 });
 await scenario('Indicator ignores a cached result until this session verifies the task',async page=>{
  const states=await page.evaluate(async()=>{
   liveConfigure(false);
   window.liveListHold=true;
   localStorage.setItem(liveRules.key('tasks')+'.locks',JSON.stringify(liveRules.items('tasks').map(i=>i.id)));
   const button=document.createElement('button');button.className='pena-native-rules-button';document.body.append(button);
   const task={id:'88074',chatId:'99074',title:'Live task',createdBy:'7',status:'5'};
   liveSeed('chat99074',task.id,'5');
   liveRules.seed({...liveRules.get('chat99074'),taskCatalogFetchedAt:Date.now()-5000});
   const apply=()=>{
    liveRules.apply('tasks',liveRules.items('tasks'));
    return button.classList.contains('--pending');
   };
   apply();
   await new Promise(resolve=>setTimeout(resolve,800));
   const states=[apply()];liveRules.prime([task],0);apply();
   await new Promise(resolve=>setTimeout(resolve,800));
   states.push(apply());
   liveRules.prime([{...task,status:'3'}],0);states.push(apply());
   return states;
  });
  assert.deepEqual(states,[false,true,false]);
 });
 await scenario('Indicator publishes the first verified cached task even if the journal is unchanged',async page=>{
  const state=await page.evaluate(async()=>{
   liveConfigure(false);window.liveListHold=true;
   localStorage.setItem(liveRules.key('tasks')+'.locks',JSON.stringify(liveRules.items('tasks').map(i=>i.id)));
   const button=document.createElement('button');button.id='mixed-check';button.className='pena-native-rules-button';document.body.append(button);
   const tasks=['88074','88075'].map(id=>({id,chatId:id,title:'Live task',status:'3'}));
   const items=liveRules.items('tasks');
   for(const row of tasks){
    const id='chat'+row.id;
    liveRules.seed({id,taskId:row.id,isTask:true,displayTitle:row.title,automationFacts:{title:row.title,status:row.status},
     availability:'available',taskCatalogFetchedAt:Date.now()-2000});
    items.push({id,taskId:row.id,title:row.title,folderId:'folder:live-b',automationHandled:true});
   }
   liveRules.save('tasks',items);
   const apply=()=>{
    liveRules.apply('tasks',liveRules.items('tasks'));
    return localStorage.getItem(liveRules.key('tasks')+'.review');
   };
   const before=apply(),initial=liveRules.tickets('tasks',false,true).length;
   await new Promise(resolve=>setTimeout(resolve,850));
   liveRules.prime([tasks[0]],0);
   return [initial,apply()===before,liveRules.tickets('tasks',false,true).map(([id])=>id)];
  });
  assert.deepEqual(state,[0,true,['chat88074']]);
  await page.locator('#mixed-check.--pending').waitFor({timeout:2400});
 });
 await scenario('Indicator waits for initial review without blocking verified actions',async page=>{
  await page.evaluate(()=>{
   liveConfigure(false);window.liveListHold=true;
   const button=document.createElement('button');
   button.className='pena-native-rules-button';button.id='test-rule';document.body.appendChild(button);
   liveSeed('chat99074','88074','5');
   liveRules.prime([{id:'88074',chatId:'99074',title:'Live task',createdBy:'7',status:'5'}],0);
   const items=liveRules.items('tasks');
   for(let i=0;i<160;i++)items.push({id:'chat'+(950000+i),taskId:String(950000+i),title:'Task',folderId:'folder:live-a'});
   liveRules.save('tasks',items);
   liveRules.open();liveRules.schedule();
  });
  await page.waitForFunction(()=>liveHeld.length>0,null,{timeout:3500});
  assert.equal(await page.locator('#test-rule.--loading:not(.--pending)').count(),1);
  assert.equal(await page.locator('.pena-automation-ticket').filter({hasText:'№88074'}).getByRole('button',{name:'Подтвердить перенос'}).count(),1);
  await page.locator('#test-rule.--pending:not(.--loading)').waitFor({timeout:5000});
 });
 for(const status of ['3','5']) await scenario('Indicator coalesces a startup Pull with status '+status,async page=>{
  await page.evaluate(()=>{
   liveConfigure(false);window.liveHold=true;
   localStorage.setItem(liveRules.key('tasks')+'.locks',JSON.stringify(liveRules.items('tasks').map(i=>i.id)));
   const task=liveTaskRecords['88074']={id:'88074',chatId:'99074',title:'Live task',createdBy:'7',status:'5'};
   liveSeed('chat99074',task.id,'5');
   const b=document.createElement('button');b.className='pena-native-rules-button';document.body.append(b);
   const frames=window.indicatorFrames=[];
   function sample(){
    const yellow=getComputedStyle(b).boxShadow.includes('234, 179, 8');
    if(frames.at(-1)!==yellow)frames.push(yellow);
    requestAnimationFrame(sample);
   }
   sample();
   liveRules.prime([task],0);liveRules.apply('tasks',liveRules.items('tasks'));
  });
  await page.waitForTimeout(180);
  await page.evaluate(status=>{
   liveTaskRecords['88074'].status=status;
   liveEmit('88074',{STATUS:status});
  },status);
  await page.waitForFunction(()=>liveHeld.length>0,null,{timeout:3000});
  await page.waitForTimeout(700);
  assert.deepEqual(await page.evaluate(()=>indicatorFrames),[false]);
  await page.evaluate(()=>{liveHold=false;liveHeld.splice(0).forEach(fn=>fn());});
  await page.waitForFunction(()=>!!liveRules.get('chat99074')?.automationFacts?.status);
  if(status==='5')await page.waitForFunction(()=>indicatorFrames.includes(true),null,{timeout:3000});
  else await page.waitForFunction(()=>liveRules.get('chat99074')?.automationFacts?.status==='3',null,{timeout:3000});
  await page.waitForTimeout(750);
  assert.deepEqual(await page.evaluate(()=>indicatorFrames),status==='5'?[false,true]:[false]);
 });
 await scenario('Large cold review isolates a failed list and keeps other proposals',async page=>{
  await page.evaluate(()=>{
   liveConfigure(false);window.liveListHold=true;
   const items=liveRules.items('tasks');
   localStorage.setItem(liveRules.key('tasks')+'.locks',JSON.stringify(items.filter(i=>i.taskId).map(i=>i.id)));
   for(let i=0;i<160;i++){
    const id=String(970000+i);
    items.push({id:'chat'+id,taskId:id,title:'Same',folderId:'folder:live-a',automationHandled:true});
    liveTaskRecords[id]={id,chatId:id,status:'5',title:'Same',createdBy:'7'};
   }
   liveRules.save('tasks',items);liveRules.open();
  });
  await page.waitForFunction(()=>liveHeld.length>=2,null,{timeout:4500});
  const first=await page.evaluate(()=>{
   window.liveListError='INTERNAL_ERROR';liveHeld.shift()();window.liveListError=null;
   liveListHold=false;liveHeld.splice(0).forEach(fn=>fn());
   return liveListRequests.slice(0,2);
  });
  assert.deepEqual(first.map(ids=>ids.length),[50,50]);
  assert.equal(new Set(first.flat()).size,100);
  await page.waitForFunction(()=>liveRules.tickets('tasks').length===110,null,{timeout:7500});
  const kept=await page.evaluate(()=>liveRules.tickets('tasks').map(([id])=>id.slice(4)));
  assert.ok(first[0].every(id=>!kept.includes(id))&&first[1].every(id=>kept.includes(id)));
 });
 await scenario('Grouped Pull uses one list and fences a later edit',async page=>{
  await page.evaluate(()=>{
   liveConfigure(false);window.liveListHold=true;
   const items=liveRules.items('tasks');
   localStorage.setItem(liveRules.key('tasks')+'.locks',JSON.stringify(items.filter(i=>i.taskId).map(i=>i.id)));
   for(let i=0;i<10;i++){
    const id=String(960000+i);
    liveSeed('chat'+id,id);
    liveTaskRecords[id]={id,chatId:id,status:'5',title:'Same',createdBy:'7'};
   }
   Object.keys(liveTaskRecords).forEach(id=>liveEmit(id));
  });
  await page.waitForFunction(()=>liveListRequests.some(ids=>ids.length===10)&&liveHeld.length,null,{timeout:4000});
  await page.evaluate(()=>{
   liveTaskRecords['960009'].status='3';liveEmit('960009');
   liveListHold=false;liveHeld.splice(0).forEach(fn=>fn());
  });
  await page.waitForFunction(()=>liveRules.tickets('tasks').length===9&&liveRequests.includes('960009'),null,{timeout:9000});
  const result=await page.evaluate(()=>[liveRequests,liveRules.tickets('tasks').some(([id])=>id==='chat960009'),
   liveRules.items('tasks').filter(item=>/^chat960/.test(item.id)&&item.folderId!=='folder:live-a').length]);
  assert.deepEqual(result,[['960009'],false,0]);
 });
 for(const issue of ['omit','partial','hidden']) await scenario('Recover pending proposals after '+issue,async page=>{
  await page.evaluate(issue=>{
   liveConfigure(false);
   const items=liveRules.items('tasks');
   localStorage.setItem(liveRules.key('tasks')+'.locks',JSON.stringify(items.filter(i=>i.taskId).map(i=>i.id)));
   for(const id of ['89083','89084']){
    liveSeed('chat'+id,id,'5');
    liveTaskRecords[id]={id,chatId:id,status:'5',title:'Live task',createdBy:'7',responsibleId:'19',accomplices:[],auditors:[]};
   }
   liveRules.apply('tasks',liveRules.items('tasks'));
   liveRules.prime(Object.values(liveTaskRecords),360000);
   window.liveOmit=issue==='omit';window.livePartial=issue==='partial';window.liveListHold=issue==='hidden';
   liveRules.open();
  },issue);
  if(issue==='hidden'){
   await page.waitForFunction(()=>liveHeld.length>0);
   await page.evaluate(()=>{
    Object.defineProperty(document,'hidden',{value:true,configurable:true});
    document.dispatchEvent(new Event('visibilitychange'));
    liveListHold=false;liveHeld.splice(0).forEach(fn=>fn());
   });
   await page.waitForTimeout(180);
   await page.evaluate(()=>{delete document.hidden;document.dispatchEvent(new Event('visibilitychange'));});
  }
  await page.waitForFunction(()=>liveRules.tickets('tasks').length===2 && liveListRequests.length>0 &&
   (liveOmit||livePartial ? liveRequests.length===2 : liveListRequests.length===2),null,{timeout:8500});
  for(const id of ['89083','89084']){
   await page.locator('.pena-automation-ticket').filter({hasText:'№'+id}).getByRole('button',{name:'Подтвердить перенос'}).waitFor({timeout:3000});
   assert.equal(await page.evaluate(id=>liveRules.items('tasks').find(i=>i.taskId===id).folderId,id),'folder:live-a');
  }
 });
 await scenario('Cold review publishes the verified list once and ignores redundant notifications',async page=>{
  await page.evaluate(()=>{
   liveConfigure(false);window.liveListHold=true;
   const button=document.createElement('button');button.id='initial-button';button.className='pena-native-rules-button';document.body.appendChild(button);
   const items=liveRules.items('tasks');
   localStorage.setItem(liveRules.key('tasks')+'.locks',JSON.stringify(items.filter(i=>i.taskId).map(i=>i.id)));
   for(let i=0;i<108;i++){
    const id=String(940000+i);
    items.push({id:'chat'+id,taskId:id,title:'Задача '+i,folderId:'folder:live-a',automationHandled:true});
    liveTaskRecords[id]={id,chatId:id,title:'Задача '+i,createdBy:'7',status:'5'};
   }
   liveRules.save('tasks',items);
   liveRules.open();
   window.reviewFrames=[];
   const list=document.querySelector('.pena-automation-tickets');
   new MutationObserver(()=>{
    const n=list.querySelectorAll('article').length;
    if(reviewFrames.at(-1)!==n)reviewFrames.push(n);
   }).observe(list,{childList:true});
  });
  const bar=page.locator('.pena-review-collection progress');
  const list=page.locator('.pena-automation-tickets');
  assert.equal(await bar.count(),0);
  assert.equal(await page.locator('#initial-button.--loading').count(),1);
  await bar.waitFor({timeout:3000});
  const outline=()=>page.locator('#initial-button').evaluate(button=>{
   const style=getComputedStyle(button,'::after');
   return [style.animationName,style.pointerEvents,style.getPropertyValue('--pena-rules-angle')];
  });
  const first=await outline();
  assert.deepEqual(first.slice(0,2),['pena-rules-running','none']);
  await page.waitForTimeout(140);
  assert.notEqual((await outline())[2],first[2]);
  await page.emulateMedia({reducedMotion:'reduce'});
  assert.equal((await outline())[0],'none');
  await page.emulateMedia({reducedMotion:'no-preference'});
  for(const done of [0,100]){
   await page.waitForFunction(n=>liveHeld.length===n,done===0?2:1,{timeout:5000});
   await page.waitForFunction(n=>document.querySelector('.pena-review-collection progress')?.value===n,done,{timeout:3000});
   assert.equal(await bar.getAttribute('max'),'108');
    assert.equal(await page.locator('#initial-button.--loading:not(.--pending)').count(),1);
   assert.equal(await list.locator('article').count(),0);
   assert.doesNotMatch(await list.innerText(),/Нет переносов/);
   if(done===0){
    // Let the second page arrive first. No fragment of the list may be
    // published while the earlier page is still outstanding.
    await page.evaluate(()=>liveHeld.pop()());
    assert.equal(await list.locator('article').count(),0);
    assert.equal(await bar.getAttribute('value'),'0');
   }else{
    for(const width of [360,1280]){
     await page.setViewportSize({width,height:800});
     assert.ok(await list.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
     await page.locator('.pena-automation-panel').screenshot({path:'tests/artifacts/review-collect-'+width+'.png'});
    }
   }
   await page.evaluate(()=>liveHeld.shift()());
  }
  await page.waitForFunction(()=>document.querySelectorAll('.pena-automation-tickets article').length===108,null,{timeout:4000});
  const outcome=await page.evaluate(async()=>{
   const first=document.querySelector('.pena-automation-tickets article');
   for(let i=0;i<12;i++){
    document.dispatchEvent(new Event('pena-automation-facts-changed'));
    await Promise.resolve();
   }
   return {same:first.isConnected,frames:reviewFrames,batches:liveListRequests.map(r=>r.length),details:liveRequests.length};
  });
  assert.deepEqual(outcome,{same:true,frames:[0,108],batches:[50,50,8],details:0});
  assert.equal(await page.locator('#initial-button.--loading').count(),0);
  await page.locator('#initial-button.--pending').waitFor({timeout:2000});
 });
 for(const slow of [false,true])await scenario('Quiet recheck after initial catalog, slow='+slow,async page=>{
  await page.clock.install();
  await page.evaluate(()=>{
   liveConfigure(false);
   const button=document.createElement('button');button.className='pena-native-rules-button';document.body.appendChild(button);
   const items=liveRules.items('tasks');
   localStorage.setItem(liveRules.key('tasks')+'.locks',JSON.stringify(items.filter(i=>i.taskId).map(i=>i.id)));
   for(let i=0;i<108;i++){
    const id=String(950000+i);
    items.push({id:'chat'+id,taskId:id,title:'Task',folderId:'folder:live-a',automationHandled:true});
    liveTaskRecords[id]={id,chatId:id,title:'Task',createdBy:'7',status:'3'};
   }
   liveRules.save('tasks',items);liveRules.prime(Object.values(liveTaskRecords),100);
   liveRules.apply('tasks',items);liveRules.open();
  });
  await page.getByRole('tab',{name:'Пересортировка'}).click();
  await page.evaluate(slow=>{
   window.flags=new Set();
   new MutationObserver(()=>{
    for(const sel of ['.pena-native-rules-button.--loading','.pena-review-collection','.pena-review-remaining','.pena-automation-ticket progress'])
     if(document.querySelector(sel)) flags.add(sel);
   }).observe(document.body,{childList:true,subtree:true,attributeFilter:['class']});
   window.liveListHold=slow;
   liveTaskRecords['950000'].status='5';
  },slow);
  await page.clock.fastForward(125000);
  await page.evaluate(()=>liveRules.schedule(0));
  if(slow){
   await page.locator('.pena-review-toast progress').waitFor({timeout:2600});
   await page.evaluate(()=>{liveListHold=false;liveHeld.splice(0).forEach(fn=>fn());});
  }
  await page.waitForFunction(()=>new Set(liveListRequests.flat()).size===108&&document.querySelector('.pena-automation-ticket button:enabled'),null,{timeout:4300});
  assert.deepEqual(await page.evaluate(()=>[...flags]),slow?['.pena-review-remaining']:[]);
  assert.deepEqual(await page.evaluate(()=>[liveBatchCount,liveListRequests.map(ids=>ids.length),liveRequests]),[1,[50,50,8],[]]);
  assert.equal(await page.locator('.pena-automation-ticket').count(),1);
 });
 for(const account of ['42',''])await scenario('Ignore response from previous account '+account,async page=>{
  await page.evaluate(()=>{
   liveConfigure();liveSeed('chat98124','98124');
   liveTaskRecords['98124']={id:'98124',chatId:'98124',title:'Task',createdBy:'7',status:'5'};
   window.liveHold=true;liveEmit('98124',{STATUS:'5'});
  });
  await page.waitForFunction(()=>liveHeld.length===1);
  await page.evaluate(id=>{window.currentBitrixUserId=id;liveHeld.shift()();},account);
  await page.waitForTimeout(250);
  assert.equal(await page.evaluate(()=>liveRules.items('tasks').some(i=>i.id==='chat98124')),false,'The prior account must not be exposed');
  assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('pena.dialogControl.v1.tasks')).find(i=>i.id==='chat98124').folderId),'folder:live-a');
  await page.evaluate(()=>{window.currentBitrixUserId='7';liveHold=false;liveRules.schedule(0);});
  await placed(page,'chat98124','folder:live-b');
  assert.equal(await page.evaluate(()=>liveRequests.filter(id=>id==='98124').length),2);
 });
 for(const imported of [false,true]) await scenario('Pull before dialog metadata, imported='+imported,async page=>{
  await page.evaluate(imported=>{
   liveRules.save('tasks',[...liveRules.items('tasks'),{id:'chat99006',taskId:'88006',title:'Live task',folderId:'folder:live-a',automationHandled:true,importAwaitingSource:imported}]);
   liveTaskRecords['88006']={id:'88006',chatId:'99006',title:'Live task',createdBy:'7',status:'5'};
   liveEmit('88006');
  },imported);
  await placed(page,'chat99006','folder:live-b');
  assert.equal(await page.evaluate(()=>liveRequests.filter(id=>id==='88006').length),1);
 });
 for(const pull of [false,true]) await scenario('One task with two imported chat IDs uses only the server chat, Pull='+pull,async page=>{
  await page.evaluate(pull=>{
   const rows=['chat99006','chat99007'].map(id=>({id,taskId:'88006',title:'Live task',folderId:'folder:live-a',automationHandled:true,importAwaitingSource:true}));
   for (const row of rows) liveRules.seed({...row,isTask:true,displayTitle:row.title,automationFacts:{title:row.title,createdBy:'7',status:'5'},availability:'available'});
   liveRules.save('tasks',[...liveRules.items('tasks'),...rows]);
   liveTaskRecords['88006']={id:'88006',chatId:'99006',title:'Live task',createdBy:'7',status:'5'};
   if(pull)liveEmit('88006');else liveRules.schedule();
  },pull);
  await placed(page,'chat99006','folder:live-b');
  const actual=await page.evaluate(()=>[liveRules.items('tasks').find(x=>x.id==='chat99007').folderId,
   liveRequests.filter(id=>id==='88006').length,liveListRequests.filter(ids=>ids.includes('88006')).length]);
  assert.deepEqual(actual,['folder:live-a',pull?1:0,pull?0:1]);
 });
 await scenario('owner assignment after an earlier participant rule with expanded REST roles',async page=>{
  await page.evaluate(()=>{
   const rule=(id,field,value,folderId)=>({id,enabled:true,folderId,match:'all',conditions:[{field,op:'eq',value}]});
   localStorage.setItem(liveRules.key('tasks'),JSON.stringify({version:1,rules:[
    rule('participant','accomplices','12','folder:live-a'),rule('owner','responsibleId','7','folder:live-b')
   ]}));
   liveTaskRecords['88012']={id:'88012',chatId:'99012',responsibleId:'7',accomplicesData:[],title:'Assigned task'};
   liveEmit('88012',{},'task_add');
  });
  await placed(page,'chat99012','folder:live-b');
  assert.deepEqual(await page.evaluate(()=>liveRequests.filter(id=>id==='88012')),['88012']);
  await page.evaluate(()=>{liveTaskRecords['88012'].accomplicesData={'12':{id:'12'}};liveEmit('88012');});
  await page.waitForFunction(()=>liveRules.tickets('tasks').some(([id,r])=>id==='chat99012'&&r.ticket.to==='folder:live-a'));
 });
 for(const auto of [false,true]) await scenario('Expired task facts cannot trigger a transfer before server verification, auto='+auto,async page=>{
  await page.evaluate(auto=>{
   liveConfigure(auto);window.liveListHold=true;
   for(const id of ['88031','88032']){
    const chat='chat'+(Number(id)+11000);
    liveSeed(chat,id,'5');
    liveRules.seed({...liveRules.get(chat),taskCatalogFetchedAt:Date.now()-7200000});
    liveTaskRecords[id]={id,chatId:chat.slice(4),title:'Live task',createdBy:'7',status:id==='88031'?'3':'5'};
   }
   liveRules.schedule();
  },auto);
  await page.waitForFunction(()=>liveListRequests.some(ids=>ids.includes('88031'))&&liveHeld.length>0);
  const state=()=>page.evaluate(()=>['chat99031','chat99032'].map(id=>[liveRules.items('tasks').find(x=>x.id===id).folderId,liveRules.tickets('tasks').some(([key])=>key===id)]));
  assert.deepEqual(await state(),[['folder:live-a',false],['folder:live-a',false]]);
  await page.evaluate(()=>{liveListHold=false;liveHeld.splice(0).forEach(fn=>fn());});
  await page.waitForFunction(()=>liveRules.tickets('tasks').some(([id])=>id==='chat99032')||liveRules.items('tasks').find(x=>x.id==='chat99032').folderId==='folder:live-b');
  assert.deepEqual(await state(),[['folder:live-a',false],[auto?'folder:live-b':'folder:live-a',!auto]]);
 });
 await scenario('Participation: only a former member sees a notice and it cannot be bulk accepted',async page=>{
  await page.evaluate(()=>{
   liveConfigure(false);
   window.removedTask={title:'Презентация для общего собрания',status:'5',createdBy:'18',responsibleId:'42',accomplices:[],auditors:[]};
   for(const id of ['88051','88052','88053']){
    const chatId=String(Number(id)+11000),chat='chat'+chatId;
    liveSeed(chat,id);
    const facts={...removedTask,status:'3',auditors:id==='88053'?[]:['7']};
    liveRules.seed({...liveRules.get(chat),automationFacts:facts});
    liveTaskRecords[id]={...removedTask,id,chatId,auditors:id==='88052'?['7']:[]};
   }
   liveRules.apply('tasks',liveRules.items('tasks'));
   for(const id of ['88051','88052','88053'])liveEmit(id,{STATUS:'5'});
  });
  await page.waitForFunction(()=>['99051','99052','99053'].every(chat=>liveRules.get('chat'+chat)?.automationFacts.status==='5')&&
   JSON.parse(localStorage.getItem(liveRules.key('tasks')+'.review')).records.chat99051?.participation?.notice,null,{timeout:8500});
  await page.evaluate(()=>liveRules.open());
  const notice=page.locator('.pena-automation-notice'),ok=notice.getByRole('button',{name:'Окей',exact:true});
  await ok.waitFor({timeout:3000});
  assert.match(await notice.innerText(),/№88051.*Презентация/);
  assert.match(await notice.innerText(),/Вы были удалены из задачи\./);
  assert.equal(await notice.locator('input').count(),0);
  const offers=page.locator('.pena-automation-ticket');
  assert.equal(await offers.count(),1);
  assert.match(await offers.innerText(),/№88052/);
  await page.locator('.pena-automation-bulk input').check();
  await page.getByRole('button',{name:'Подтвердить всё',exact:true}).click();
  await placed(page,'chat99052','folder:live-b');
  await offers.waitFor({state:'detached',timeout:3000});
  assert.equal(await ok.count(),1);
  assert.equal(await page.locator('.pena-automation-bulk').isVisible(),false);
  await ok.click();
  await notice.waitFor({state:'detached',timeout:3000});
  await page.getByRole('button',{name:'Закрыть',exact:true}).click();
  await page.evaluate(()=>{liveRules.apply('tasks',liveRules.items('tasks'));liveRules.open();});
  assert.equal(await notice.count(),0);
  await page.evaluate(()=>{liveTaskRecords['88051'].accomplices=['7'];liveEmit('88051');});
  await page.waitForFunction(()=>liveRules.tickets('tasks').some(([id])=>id==='chat99051'),null,{timeout:4500});
  await page.evaluate(()=>{liveTaskRecords['88051'].accomplices=[];liveEmit('88051');});
  await page.waitForFunction(()=>JSON.parse(localStorage.getItem(liveRules.key('tasks')+'.review')).records.chat99051?.participation?.notice,null,{timeout:4500});
  await page.getByRole('tab',{name:/Пересортировка/}).click();
  await ok.waitFor({timeout:3000});
  assert.equal(await offers.count(),0);
  await ok.click();
  assert.deepEqual(await page.evaluate(()=>liveRules.items('tasks').filter(x=>['88051','88053'].includes(x.taskId)).map(x=>x.folderId)),['folder:live-a','folder:live-a']);
 });
 await scenario('Participation: an incomplete response cannot confirm completion or removal',async page=>{
  await page.evaluate(()=>{
   liveConfigure(true);
   liveSeed('chat99054','88054');
   liveRules.seed({...liveRules.get('chat99054'),automationFacts:{title:'Live task',status:'3',responsibleId:'7'}});
   liveRules.apply('tasks',liveRules.items('tasks'));
   liveTaskRecords['88054']={id:'88054',chatId:'99054',title:'Live task',createdBy:'18',responsibleId:'42',status:'5',accomplices:[]};
   liveEmit('88054',{AUDITORS:[],STATUS:'5'});
  });
  await page.waitForFunction(()=>liveRules.get('chat99054').automationFacts.status==='5',null,{timeout:8500});
  const check=await page.evaluate(()=>{
   liveRules.apply('tasks',liveRules.items('tasks'));
   const record=JSON.parse(localStorage.getItem(liveRules.key('tasks')+'.review')).records.chat99054;
   return [record.participation.member,!!record.participation.notice,!!record.ticket,liveRules.items('tasks').find(x=>x.id==='chat99054').folderId];
  });
  assert.deepEqual(check,[true,false,false,'folder:live-a']);
  await page.evaluate(()=>{liveTaskRecords['88054'].auditorsData={7:{ID:7}};liveEmit('88054');});
  await placed(page,'chat99054','folder:live-b');
 });
 for(const slow of [false,true]) await scenario('Warm review preserves selection and focus on a Pull burst, slow='+slow,async page=>{
  await page.clock.install();
  await page.evaluate(()=>{
   liveConfigure(false);
   const task={id:'88064',chatId:'99064',title:'Live task',createdBy:'7',status:'5'};
   liveSeed('chat99064',task.id,'5');
   liveTaskRecords[task.id]=task;
   liveRules.prime([task],0);
   liveRules.apply('tasks',liveRules.items('tasks'));
   liveRules.open();
  });
  const card=page.locator('.pena-automation-ticket').filter({hasText:'№88064'});
  const check=card.locator('.pena-automation-ticket-heading input');
  const accept=card.getByRole('button',{name:'Подтвердить перенос'});
  await check.check({timeout:2000});
  await check.focus();
  await page.clock.pauseAt(new Date(Date.now()+5000));
  await page.clock.runFor(1500);
  await check.focus();
  await page.evaluate(()=>{
   window.liveHold=true;window.progressSeen=false;
   new MutationObserver(list=>{
    if(document.querySelector('.pena-review-toast progress') || list.some(ch=>ch.target.matches?.('progress')))progressSeen=true;
   }).observe(document.body,{subtree:true,childList:true,attributeFilter:['role']});
   for(let i=0;i<5;i++)liveEmit('88064');
  });
  await page.clock.runFor(slow?800:450);
  assert.equal(await page.evaluate(()=>liveHeld.length),1);
  if(slow)await page.locator('.pena-review-toast').getByRole('progressbar').waitFor({timeout:1200});
  else {
   assert.equal(await accept.isEnabled({timeout:450}),false);
   assert.equal(await check.isEnabled(),false);
  }
  await page.evaluate(()=>{liveHold=false;liveHeld.shift()();});
  await page.clock.resume();
  await page.waitForFunction(()=>document.querySelector('.pena-automation-ticket-heading input:enabled:checked'),null,{timeout:1800});
  assert.equal(await check.evaluate(input=>input===document.activeElement),true);
  assert.equal(await page.evaluate(()=>progressSeen),slow);
  assert.deepEqual(await page.evaluate(()=>liveRequests),['88064']);
  assert.equal(await accept.isEnabled(),true);
  await accept.click();
  await placed(page,'chat99064','folder:live-b');
 });

 for(const outcome of ['both slow','new revision','newer denial'])await scenario('Stalled dialogs: delayed card and '+outcome,async page=>{
  await page.waitForTimeout(500);
  await page.clock.install();
  await page.evaluate(()=>{
   liveConfigure(false);
   localStorage.setItem(liveRules.key('tasks')+'.locks',JSON.stringify(liveRules.items('tasks').map(i=>i.id)));
   liveSeed('chat88315','88315');
   const row=liveTaskRecords['88315']={id:'88315',chatId:'88315',title:'Live task',createdBy:'7',status:'3'};
   liveRules.prime([row],0);
   liveRules.apply('tasks',liveRules.items('tasks'));
   window.liveHold=window.liveListHold=true;
   row.status='5';liveEmit('88315',{STATUS:'5'});
  });
  await page.clock.runFor(7100);
  assert.equal(await page.evaluate(()=>liveHeld.length),2);
  assert.equal(await page.evaluate(()=>liveRules.tickets('tasks').length),0);
  await page.evaluate(outcome=>{
   if(outcome==='new revision'){liveTaskRecords['88315'].status='3';liveEmit('88315',{STATUS:'3'});}
   if(outcome==='newer denial'){window.liveListError='ACCESS_DENIED';liveHeld.pop()();window.liveListError=null;}
  },outcome);
  await page.clock.runFor(1200);
  await page.evaluate(()=>liveHeld.shift()());
  await page.clock.runFor(250);
  const expected=outcome==='both slow'?1:0;
  assert.equal(await page.evaluate(()=>liveRules.tickets('tasks').length),expected);
  await page.evaluate(()=>{if(liveListRequests.length && liveRequests.length===1)liveHeld[0]?.();});
  await page.clock.runFor(200);
  assert.equal(await page.evaluate(()=>liveRules.tickets('tasks').length),expected);
 });
 await scenario('Stalled dialogs: a missing list callback never covers a healthy page',async page=>{
  await page.waitForTimeout(500);
  await page.clock.install();
  await page.evaluate(()=>{
   liveConfigure(false);
   const items=liveRules.items('tasks');
   localStorage.setItem(liveRules.key('tasks')+'.locks',JSON.stringify(items.map(i=>i.id)));
   for(let i=0;i<60;i++){
    const id=String(88315+i);
    items.push({id:'chat'+id,taskId:id,title:'Live task',folderId:'folder:live-a',automationHandled:true});
    liveTaskRecords[id]={id,chatId:id,title:'Live task',createdBy:'7',status:'5'};
   }
   liveRules.save('tasks',items);
   const read=BX.rest.callMethod;
   BX.rest.callMethod=function(m,p,cb){
    window.liveListHold=m==='tasks.task.list' && !!p.filter?.ID?.includes('88315') && !window.recovered;
    return read.call(this,m,p,cb);
   };
   liveRules.open();
  });
  const panel=page.locator('.pena-automation-tickets');
  const ready=()=>panel.getByRole('button',{name:'Подтвердить перенос',exact:true}).count();
  await page.clock.runFor(1400);
  assert.equal(await ready(),10);
  await page.clock.runFor(2200);
  assert.equal(await ready(),10);
  assert.equal(await page.locator('.pena-automation-panel progress:visible,.pena-review-remaining').count(),0);
  await page.evaluate(()=>{window.recovered=true;liveTaskRecords['88315'].status='3';});
  await page.clock.runFor(6200);
  await page.evaluate(()=>liveHeld.splice(0).forEach(cb=>cb()));
  await page.clock.runFor(350);
  assert.equal(await ready(),59);
  assert.doesNotMatch(await panel.innerText(),/88315|проверим в фоне/i);
 });
 for(const auto of [false,true])await scenario('Stalled dialogs: independent edits '+auto,async page=>{
  await page.waitForTimeout(500);
  await page.clock.install();
  await page.evaluate(auto=>{
   liveConfigure(auto);
   localStorage.setItem(liveRules.key('tasks')+'.locks',JSON.stringify(liveRules.items('tasks').map(i=>i.id)));
   for(const id of ['88315','88316','88317','88318']){
    liveSeed('chat'+id,id);
    liveTaskRecords[id]={id,chatId:id,title:'Live task',createdBy:'7',status:'3'};
   }
   liveRules.prime(Object.values(liveTaskRecords),0);
   const read=BX.rest.callMethod;
   BX.rest.callMethod=function(m,p,cb){
    if(m==='tasks.task.list' && p.filter?.ID?.includes('88315') && !window.recovered){
     liveListRequests.push(p.filter.ID);
     cb({error:()=>null,data:()=>({tasks:[]})});return;
    }
    window.liveHold=m==='tasks.task.get' && ['88315','88317'].includes(p.taskId) && !window.recovered;
    return read.call(this,m,p,cb);
   };
   window.change=id=>{liveTaskRecords[id].status='5';liveEmit(id,{STATUS:'5'});};
   liveRules.apply('tasks',liveRules.items('tasks'));liveRules.open();
   document.querySelectorAll('.pena-automation-panel [role=tab]')[1].click();
   change('88315');change('88316');
  },auto);
  await page.clock.runFor(400);
  await page.evaluate(()=>change('88317'));
  await page.clock.runFor(450);
  await page.evaluate(()=>change('88318'));
  for(let i=0;i<6;i++){
   await page.evaluate(()=>change('88315'));
   await page.clock.runFor(800);
  }
  assert.deepEqual(await page.evaluate(()=>[...new Set(liveRequests)].sort()),['88315','88316','88317','88318']);
  const panel=page.locator('.pena-automation-tickets');
  assert.doesNotMatch(await panel.innerText(),/Ещё проверяем|Задач на проверке/);
  assert.equal(await page.locator('.pena-automation-panel progress:visible').count(),0);
  assert.equal(await panel.getByRole('button',{name:'Подтвердить перенос',exact:true}).count(),auto?0:2);
  const positions=()=>page.evaluate(()=>['88315','88316','88317','88318'].map(id=>liveRules.items('tasks').find(x=>x.id==='chat'+id).folderId.slice(-1)));
  assert.deepEqual(await positions(),auto?['a','b','a','b']:['a','a','a','a']);
  await page.clock.runFor(1300);
  assert.ok(await page.evaluate(()=>liveListRequests.some(ids=>ids.includes('88317'))));
  assert.deepEqual(await positions(),auto?['a','b','b','b']:['a','a','a','a']);
  assert.equal(await panel.getByRole('button',{name:'Подтвердить перенос',exact:true}).count(),auto?0:3);
  await page.evaluate(()=>{window.recovered=true;liveTaskRecords['88315'].status='3';liveEmit('88315',{STATUS:'3'});});
  await page.clock.runFor(5300);
  await page.evaluate(()=>liveHeld.splice(0).forEach(cb=>cb()));
  await page.clock.runFor(1200);
  assert.deepEqual(await positions(),auto?['a','b','b','b']:['a','a','a','a']);
  assert.equal(await panel.getByRole('button',{name:'Подтвердить перенос',exact:true}).count(),auto?0:3);
  assert.doesNotMatch(await panel.innerText(),/88315|проверим в фоне/i);
 });
 for(const issue of ['held first','slow edit','temporary failure'])await scenario('Independent confirmation: '+issue,async page=>{
  await page.clock.install();
  await page.evaluate(issue=>{
   liveConfigure(false);
   const base=liveRules.items('tasks');
   localStorage.setItem(liveRules.key('tasks')+'.locks',JSON.stringify(base.filter(i=>i.taskId||i.id.startsWith('chat')).map(i=>i.id)));
   for(let i=0;i<4;i++){
    const id=String(88100+i),chatId=String(99100+i);
    liveSeed('chat'+chatId,id,'5');
    liveTaskRecords[id]={id,chatId,title:'Live task',createdBy:'7',status:'5'};
   }
   liveRules.prime(Object.values(liveTaskRecords),issue==='slow edit'?0:117000);
   const old=BX.rest.callMethod;
   BX.rest.callMethod=function(m,p,cb){
    if(m==='tasks.task.list' && Array.isArray(p.filter?.ID)){
     window.liveListError=issue==='temporary failure' && p.filter.ID.includes('88100')?'INTERNAL_ERROR':null;
     window.liveOmit=issue==='held first' && p.filter.ID.includes('88100');
    }
    window.liveHold=m==='tasks.task.get' && p.taskId==='88100';
    return old.call(this,m,p,cb);
   };
   liveRules.apply('tasks',liveRules.items('tasks'));liveRules.open();
   document.querySelector('.pena-automation-bulk input').click();
   liveRules.schedule();
  },issue);
  if(issue==='slow edit'){
   await page.evaluate(()=>liveEmit('88100'));
   const state=await page.evaluate(()=>{
    const btn=document.querySelector('.pena-automation-bulk button');
    const blocked=document.querySelectorAll('.pena-automation-ticket[aria-busy=true]').length;
    const enabled=!btn.disabled;
    btn.click();return [blocked,enabled];
   });
   assert.deepEqual(state,[1,false],'A selected task under review fences the entire group');
  }else{
   await page.waitForFunction(()=>liveRequests.length===4&&liveHeld.length===1,null,{timeout:3500});
   await page.clock.fastForward(3500);
   await page.evaluate(()=>document.dispatchEvent(new Event('pena-automation-facts-changed')));
   await page.waitForTimeout(100);
   assert.equal(await page.getByRole('button',{name:'Подтвердить перенос',exact:true}).count(),3);
  }
  const confirm=page.locator('.pena-automation-bulk button').first();
  assert.equal(await confirm.isDisabled(),true);
  assert.equal(await page.locator('.pena-automation-bulk [role=status]').textContent(),'Выбрано: 4 из 4');
  assert.equal(await page.evaluate(()=>liveRules.items('tasks').filter(i=>i.folderId==='folder:live-b' && /^chat9910/.test(i.id)).length),0);
  // Explicitly choose just the three ready proposals. A delayed fourth
  // must never disappear from the denominator or be silently committed.
  await page.locator('.pena-automation-bulk input').uncheck();
  for (const id of ['88101','88102','88103']) {
   await page.locator('.pena-automation-ticket').filter({hasText:'№'+id}).locator('.pena-automation-ticket-heading input').check();
  }
  assert.equal(await page.locator('.pena-automation-bulk [role=status]').textContent(),'Выбрано: 3 из 4');
  await confirm.click({timeout:1500});
  await placed(page,'chat99103','folder:live-b');
  assert.deepEqual(await page.evaluate(()=>[0,1,2,3].map(i=>liveRules.items('tasks').find(x=>x.id==='chat'+(99100+i)).folderId)),
   ['folder:live-a','folder:live-b','folder:live-b','folder:live-b']);
  await page.evaluate(()=>{liveTaskRecords['88100'].status='3';liveEmit('88100',{STATUS:'3'});liveHeld.shift()?.();});
  await page.waitForTimeout(250);
  assert.equal(await page.evaluate(()=>liveRules.items('tasks').find(x=>x.id==='chat99100').folderId),'folder:live-a');
 });
 for(const code of ['TIMEOUT','QUERY_LIMIT_EXCEEDED'])await scenario('Independent confirmation: unrelated '+code,async page=>{
  await page.clock.install();
  await page.evaluate(code=>{
   liveConfigure(false);
   const base=liveRules.items('tasks');
   localStorage.setItem(liveRules.key('tasks')+'.locks',JSON.stringify(base.filter(i=>i.taskId||i.id.startsWith('chat')).map(i=>i.id)));
   for(const [id,status,age] of [['88105','5',67000],['88106','3',3000]]){
    const task={id,chatId:id,title:'Live task',createdBy:'7',status};
    liveSeed('chat'+id,id,status);liveRules.prime([task],age);
    liveTaskRecords[id]={...task,status:id==='88105'?'':status};
   }
   const read=BX.rest.callMethod;
   BX.rest.callMethod=function(m,p,cb){
    if(m==='tasks.task.list')window.liveListError=p.filter?.ID?.includes('88106')?code:null;
    return read.call(this,m,p,cb);
   };
   liveRules.apply('tasks',liveRules.items('tasks'));liveRules.open();liveRules.schedule();
  },code);
  await page.waitForFunction(()=>liveRequests.includes('88105'),null,{timeout:3500});
  await page.evaluate(()=>liveTaskRecords['88105'].status='5');
  await page.clock.fastForward(28000);
  await page.waitForFunction(()=>liveListRequests.some(ids=>ids.includes('88106')),null,{timeout:3500});
  await page.waitForTimeout(200);
  // The shared REST queue also observes its 15-second cooldown.
  await page.clock.fastForward(17000);
  await page.waitForTimeout(1400);
  assert.deepEqual(await page.evaluate(()=>liveListRequests),code==='TIMEOUT'?[['88105'],['88106'],['88105']]:[['88105'],['88106']]);
 });
 await scenario('Independent confirmation: recover after two partial replies before expiry',async page=>{
  await page.clock.install();
  await page.evaluate(()=>{
   liveConfigure(false);
   const task={id:'88104',chatId:'99104',title:'Live task',createdBy:'7',status:'5'};
   liveSeed('chat99104',task.id,'5');
   liveRules.prime([task],25000);
   liveTaskRecords[task.id]={...task,status:''};
   liveRules.apply('tasks',liveRules.items('tasks'));liveRules.open();liveRules.schedule();
  });
  for(const n of [1,2]){
   await page.waitForFunction(n=>liveRequests.filter(id=>id==='88104').length===n,n,{timeout:3500});
   if(n===1)await page.clock.fastForward(61000);
  }
  await page.evaluate(()=>liveTaskRecords['88104'].status='5');
  await page.clock.fastForward(16000);
  await page.waitForFunction(()=>liveListRequests.filter(ids=>ids.includes('88104')).length===3,null,{timeout:3500});
  await page.clock.fastForward(20000);
  await page.getByRole('button',{name:'Подтвердить перенос',exact:true}).click({timeout:1500});
  await placed(page,'chat99104','folder:live-b');
 });
 for(const opened of [false,true]) await scenario('Warm review stays actionable across the two-minute boundary, open='+opened,async page=>{
  await page.clock.install();
  await page.evaluate(opened=>{
   liveConfigure(false);
   const task={id:'88061',chatId:'99061',title:'Live task',createdBy:'7',status:'5'};
   liveSeed('chat99061','88061','5');
   liveTaskRecords[task.id]=task;
   liveRules.prime([task],0);
   liveRules.schedule();
   liveRules.apply('tasks',liveRules.items('tasks'));
   if(opened)liveRules.open();
  },opened);
  await page.waitForTimeout(550);
  const card=page.locator('.pena-automation-ticket').filter({hasText:'№88061'});
  const accept=card.getByRole('button',{name:'Подтвердить перенос'});
  if(opened)await accept.waitFor({timeout:2000});
  await page.clock.fastForward(109000);
  await page.waitForTimeout(1350);
  await page.evaluate(()=>{window.liveListHold=true;});
  await page.clock.fastForward(11000);
  const data=await page.evaluate(opened=>{
   if(!opened)liveRules.open();else document.dispatchEvent(new Event('pena-automation-facts-changed'));
   return [liveListRequests.filter(ids=>ids.includes('88061')).length,Date.now()-liveRules.get('chat99061').taskCatalogFetchedAt];
  },opened);
  await card.waitFor({timeout:1600});
  assert.equal(await page.getByRole('progressbar').count(),0,'An unchanged proposal should already be verified. Reads, age: '+data);
  assert.equal(await accept.isEnabled(),true);
  assert.equal(data[0],1);assert.ok(data[1]<20000);
  assert.deepEqual(await page.evaluate(()=>liveRequests),[]);
  await accept.click();
  await page.waitForFunction(()=>liveHeld.length>0);
  assert.equal(await page.evaluate(()=>liveRules.items('tasks').find(item=>item.id==='chat99061').folderId),'folder:live-a');
  await page.evaluate(()=>{liveListHold=false;liveHeld.splice(0).forEach(cb=>cb());});
  await placed(page,'chat99061','folder:live-b');
 });
 await scenario('Warm review uses a normal batch before opening and protects an actual removal',async page=>{
  await page.evaluate(()=>{
   liveConfigure(false);
   for(let i=0;i<70;i++)liveSeed('chat'+(99200+i),String(88200+i));
   const task={id:'88062',chatId:'99062',title:'Live task',createdBy:'7',status:'5'};
   liveSeed('chat99062',task.id,'5');
   liveRules.prime([task],110000);
   liveTaskRecords[task.id]={...task,createdBy:'45',responsibleId:'19',accomplices:[],auditors:[]};
   liveRules.apply('tasks',liveRules.items('tasks'));
   liveRules.schedule();
  });
  await page.waitForFunction(()=>liveListRequests.length>0,null,{timeout:3500});
  const batch=await page.evaluate(()=>liveListRequests[0]);
  assert.ok(batch.includes('88062')&&batch.length===50&&new Set(batch).size===50);
  await page.waitForFunction(()=>JSON.parse(localStorage.getItem(liveRules.key('tasks')+'.review')).records.chat99062?.participation?.notice,null,{timeout:3000});
  await page.evaluate(()=>liveRules.open());
  await page.locator('.pena-automation-notice').filter({hasText:'№88062'}).waitFor({timeout:1800});
  assert.equal(await page.locator('.pena-automation-ticket').filter({hasText:'№88062'}).count(),0);
  assert.equal(await page.evaluate(()=>liveRules.items('tasks').find(x=>x.id==='chat99062').folderId),'folder:live-a');
 });
 await scenario('Warm review never extends expired evidence after a failed early request',async page=>{
  await page.clock.install();
  await page.evaluate(()=>{
   liveConfigure(false);
   const task={id:'88063',chatId:'99063',title:'Live task',createdBy:'7',status:'5'};
   liveSeed('chat99063',task.id,'5');
   liveRules.prime([task],110000);
   liveRules.apply('tasks',liveRules.items('tasks'));
   liveRules.schedule();
  });
  await page.waitForFunction(()=>liveListRequests.some(ids=>ids.includes('88063')),null,{timeout:3500});
  await page.waitForTimeout(350);
  await page.clock.fastForward(11000);
  await page.evaluate(()=>liveRules.open());
  const card=page.locator('.pena-automation-ticket').filter({hasText:'№88063'});
  await card.getByText(/Повторим/).waitFor({timeout:2000});
  assert.equal(await card.locator('button,input').count(),0);
  // The default fixture returns a different chat ID. That conflict must not trigger a fast retry.
  assert.equal(await page.evaluate(()=>liveListRequests.filter(ids=>ids.includes('88063')).length),1);
  assert.equal(await page.evaluate(()=>liveRules.items('tasks').find(x=>x.id==='chat99063').folderId),'folder:live-a');
 });
 await scenario('Review progress prioritizes an expired ticket and retries a missing row',async page=>{
  await page.clock.install();
  await page.evaluate(()=>{
   liveConfigure(false);
   for(let i=0;i<65;i++)liveSeed('chat'+(99200+i),String(88200+i));
   liveSeed('chat99031','88031','5');
   liveRules.apply('tasks',liveRules.items('tasks'));
   liveRules.seed({...liveRules.get('chat99031'),taskCatalogFetchedAt:Date.now()-3600000});
   window.liveListHold=true;
   liveRules.open();
  });
  const card=page.locator('.pena-automation-ticket').filter({hasText:'№88031'});
  const bar=page.locator('.pena-review-toast').getByRole('progressbar');
  await card.waitFor({timeout:3000});
  assert.equal(await card.locator('button,input').count(),0);
  assert.equal(await bar.count(),0,'Do not flash a progress bar on the first frame of a recheck');
  assert.match(await card.innerText(),/В работе/);
  await page.waitForFunction(()=>liveListRequests.length>0,null,{timeout:4000});
  const first=await page.evaluate(()=>liveListRequests[0]);
  assert.ok(first.includes('88031')&&first.length<=50&&first.length===new Set(first).size);
  await bar.waitFor({timeout:1800});
  assert.ok(await bar.evaluate(p=>p.value<p.max && p.max>0));
  assert.equal(await card.locator('progress').count(),0);
  assert.match(await card.innerText(),/Этап 2 из 3/);
  await page.evaluate(()=>{liveListHold=false;liveHeld.splice(0).forEach(fn=>fn());});
  await card.getByText(/Повторим/).waitFor({timeout:4000});
  assert.equal(await card.locator('button,input').count(),0);
  await page.evaluate(()=>{liveTaskRecords['88031']={id:'88031',chatId:'99031',title:'Live task',createdBy:'7',status:'5'};});
  await page.clock.fastForward(61000);
  await card.getByRole('button',{name:'Подтвердить перенос'}).waitFor({timeout:6000});
  assert.equal(await bar.count(),0);
  assert.equal(await page.evaluate(()=>liveListRequests.filter(ids=>ids.includes('88031')).length),2);
  assert.equal(await page.evaluate(()=>liveRules.items('tasks').find(x=>x.id==='chat99031').folderId),'folder:live-a');
 });
 for(const event of ['complete','v2 update','native and Pull','fieldsAfter','two edits','stale response','acknowledgement','rejected'])await scenario('Immediate review: '+event,async page=>{
  await page.evaluate(event=>{
   liveConfigure(false);
   const base=liveRules.items('tasks');
   localStorage.setItem(liveRules.key('tasks')+'.locks',JSON.stringify(base.filter(i=>i.taskId||i.id.startsWith('chat')).map(i=>i.id)));
   for(const id of ['88201','88202']){
    liveSeed('chat'+id,id);
    liveTaskRecords[id]={id,chatId:id,title:'Live task',createdBy:'7',status:'3'};
   }
   liveRules.prime(Object.values(liveTaskRecords),0);
   liveRules.apply('tasks',liveRules.items('tasks'));
   liveTaskRecords['88202'].status='5';
   const read=BX.rest.callMethod;
   BX.rest.callMethod=function(m,p,cb){
    if(m==='tasks.task.get'&&p.taskId==='88201')window.liveHold=true;
    if(m==='tasks.task.get'&&p.taskId==='88202')window.liveHold=false;
    return read.call(this,m,p,cb);
   };
   window.liveSeparateTime=true;window.testStarted=performance.now();
   if(event==='two edits'){
    liveEmit('88201',{STATUS:'3'});liveEmit('88202',{STATUS:'5'});return;
   }
   if(event==='fieldsAfter'){
    for(const fn of nativeCustomEventHandlers.get('onPullEvent-tasks'))fn({command:'task_update',params:{fieldsAfter:{id:'88202',status:5}}});
    return;
   }
   const v2=event==='v2 update'||event==='stale response';
   const config=v2?{action:'tasks.v2.Task.update',data:{task:{id:'88202',status:5}}}:
    {url:'/bitrix/services/main/ajax.php?action=tasks.task.complete',data:{taskId:'88202'}};
   const result={status:'success',data:{task:{id:'88202',status:5}}};
   const emit=(r,c)=>{for(const fn of nativeCustomEventHandlers.get('onAjaxSuccess'))fn(r,c);};
   if(event==='rejected'){
    emit({...result,status:'error'},config);emit({...result,data:false},config);
    emit(result,{...config,data:{taskId:'88201'}});emit(result,{action:'tasks.task.get',data:config.data});
    emit(result,{action:'tasks.task.checklist.complete',data:config.data});return;
   }
   if(event==='stale response'||event==='acknowledgement')liveTaskRecords['88202'].status='3';
   if(event==='acknowledgement')result.data=true;
   emit(result,config);emit(result,config);
   if(event==='native and Pull')liveEmit('88202',{STATUS:'5'});
  },event);
  if(event==='rejected'){
   await page.waitForTimeout(500);
   assert.deepEqual(await page.evaluate(()=>[liveRequests,liveListRequests]),[[],[]]);return;
  }
  const delayed=event==='stale response'||event==='acknowledgement';
  if(delayed){
   await page.waitForFunction(()=>liveRequests.includes('88202'),null,{timeout:1500});
   await page.evaluate(()=>liveTaskRecords['88202'].status='5');
  }
  await page.waitForFunction(()=>liveRules.tickets('tasks').some(([id])=>id==='chat88202'),null,{timeout:1700});
  const trace=await page.evaluate(()=>({elapsed:Math.round(performance.now()-testStarted),gets:liveRequests,lists:liveListRequests,folder:liveRules.items('tasks').find(x=>x.id==='chat88202').folderId}));
  console.log('Event',event,trace);
  assert.equal(trace.folder,'folder:live-a');
  assert.equal(trace.gets.filter(id=>id==='88202').length+trace.lists.filter(ids=>ids.includes('88202')).length,delayed?2:1);
  if(event==='two edits')await page.evaluate(()=>liveHeld.shift()?.());
 });
 for(const event of ['delete then save','delete then Pull','delete after save','save then partial Pull','Pull then renew','complete then renew','renew with stale cache'])await scenario('Immediate review fence: '+event,async page=>{
  await page.evaluate(event=>{
   liveConfigure(true);
   const id='88203',task={id,chatId:id,title:'Live task',createdBy:'7',status:'3'};
   liveSeed('chat'+id,id);liveRules.prime([task],0);liveRules.apply('tasks',liveRules.items('tasks'));
   window.liveSeparateTime=true;liveTaskRecords[id]={...task,status:'5'};
   const save=(status)=>{for(const fn of nativeCustomEventHandlers.get('onAjaxSuccess'))fn(
    {status:'success',data:status?{task:{id,status}}:true},
    {action:status?'tasks.v2.Task.update':'tasks.task.renew',data:{taskId:id,task:{id,status}}}
   );};
   if(event==='delete after save'){
    save('5');
    for(const fn of nativeCustomEventHandlers.get('onAjaxSuccess'))fn({status:'success',data:true},{action:'tasks.task.delete',data:{taskId:id}});
   }else if(event.startsWith('delete')){
    liveEmit(id,{},'task_delete');
    if(event==='delete then save')save('5');else liveEmit(id,{STATUS:'5'});
   }else if(event==='save then partial Pull'){
    save('3');liveEmit(id,{TITLE:'Live task'});
   }else{
    if(event==='Pull then renew')liveEmit(id,{STATUS:'3'});
    if(event==='complete then renew')save('5');
    save();
   }
  },event);
  const folder=()=>page.evaluate(()=>liveRules.items('tasks').find(x=>x.id==='chat88203')?.folderId);
  if(event.startsWith('delete'))await page.waitForTimeout(430);
  else await page.waitForFunction(()=>liveRequests.filter(id=>id==='88203').length>=2,null,{timeout:1600});
  assert.equal(await folder(),'folder:live-a');
  if(event.startsWith('delete')){
   assert.equal(await page.evaluate(()=>liveRequests.includes('88203')),false);
   await page.evaluate(()=>liveEmit('88203',{STATUS:'5'},'task_add'));
   await placed(page,'chat88203','folder:live-b');
  }else if(event==='renew with stale cache'){
   await page.waitForFunction(()=>liveRequests.filter(id=>id==='88203').length>=4,null,{timeout:4900});
   await page.waitForTimeout(120);
   assert.equal(await folder(),'folder:live-a');
   await page.evaluate(()=>liveEmit('88203',{STATUS:'5'}));
   await placed(page,'chat88203','folder:live-b');
  }else{
   await page.evaluate(()=>liveTaskRecords['88203'].status='3');
   await page.waitForFunction(()=>liveRequests.filter(id=>id==='88203').length>=3,null,{timeout:2300});
   await page.waitForTimeout(100);
   assert.equal(await folder(),'folder:live-a');
  }
 });
 await scenario('Immediate review fence: completion receipt after verified Pull',async page=>{
  await page.evaluate(()=>{
   liveConfigure(false);window.liveSeparateTime=true;
   liveSeed('chat88204','88204');
   liveTaskRecords['88204']={id:'88204',chatId:'88204',title:'Live task',createdBy:'7',status:'5'};
   liveEmit('88204',{STATUS:'5'});
  });
  const ready=()=>page.waitForFunction(()=>liveRules.tickets('tasks').some(([id])=>id==='chat88204'),null,{timeout:1300});
  await ready();
  await page.evaluate(()=>{
   for(const fn of nativeCustomEventHandlers.get('onAjaxSuccess'))fn({status:'success',data:true},{action:'tasks.task.complete',data:{taskId:'88204'}});
  });
  await page.waitForFunction(()=>liveRequests.filter(id=>id==='88204').length===2,null,{timeout:1200});
  await ready();
 });
 await scenario('Review progress follows the task ID across identical titles and reopening',async page=>{
  await page.evaluate(()=>{
   liveConfigure(false);
   window.liveHold=true;
   for(const id of ['88041','88042']){
    const chat=String(Number(id)+11000);
    liveSeed('chat'+chat,id,'5');
    liveTaskRecords[id]={id,chatId:chat,title:'Live task',createdBy:'7',status:id==='88041'?'5':'3'};
   }
   liveRules.apply('tasks',liveRules.items('tasks'));
   liveEmit('88041');liveEmit('88042');
   liveRules.open();
  });
  const ticket=id=>page.locator('.pena-automation-ticket').filter({hasText:'№'+id});
  const value=async id=>{
   await ticket(id).getByText(/Этап 2 из 3/).waitFor({timeout:2000});
   const progress=page.locator('.pena-review-toast progress');
   await progress.waitFor({timeout:2000});
   assert.equal(await page.locator('.pena-automation-panel progress').count(),1);
   return progress.evaluate(p=>[p.value,p.max]);
  };
  await page.waitForFunction(()=>liveHeld.length===2,null,{timeout:3500});
  assert.deepEqual(await value('88041'),[0,2]);assert.deepEqual(await value('88042'),[0,2]);
  await page.getByRole('button',{name:'Закрыть',exact:true}).click();
  await page.evaluate(()=>liveRules.open());
  assert.deepEqual(await value('88041'),[0,2]);assert.deepEqual(await value('88042'),[0,2]);
  await page.evaluate(()=>liveHeld.shift()());
  await page.waitForFunction(()=>liveHeld.length===1,null,{timeout:3500});
  await ticket('88041').getByRole('button',{name:'Подтвердить перенос'}).waitFor({timeout:3000});
  assert.deepEqual(await value('88042'),[1,2]);
  assert.equal(await ticket('88042').locator('button,input').count(),0);
  await page.evaluate(()=>liveHeld.shift()());
  await ticket('88042').waitFor({state:'detached',timeout:3000});
  assert.deepEqual(await page.evaluate(()=>liveRequests),['88041','88042']);
  assert.ok(await page.evaluate(()=>liveRules.items('tasks').filter(x=>['88041','88042'].includes(x.taskId)).every(x=>x.folderId==='folder:live-a')));
 });
 await scenario('missed Pull refreshes a previously assigned task on resume',async page=>{
  await page.evaluate(()=>{
   liveSeed('chat99006','88006');
   liveRules.seed({id:'chat99006',taskId:'88006',isTask:true,displayTitle:'Owner changed while closed',automationFacts:{title:'Owner changed while closed',responsibleId:'7'},taskCatalogFetchedAt:Date.now()-3600000,availability:'available'});
   liveTaskRecords['88006']={id:'88006',chatId:'99006',title:'Owner changed while closed',responsibleId:'8'};
   localStorage.setItem(liveRules.key('tasks'),JSON.stringify({version:1,excludedIds:[],autoAcceptTransfers:false,rules:[
    {id:'owner-a',enabled:true,folderId:'folder:live-a',match:'all',conditions:[{field:'responsibleId',op:'eq',value:'7'}]},
    {id:'owner-b',enabled:true,folderId:'folder:live-b',match:'all',conditions:[{field:'responsibleId',op:'eq',value:'8'}]}
   ]}));
   document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.waitForFunction(()=>liveRules.tickets('tasks').some(([id,r])=>id==='chat99006'&&r.ticket.to==='folder:live-b'));
  assert.equal(await page.evaluate(()=>liveRules.items('tasks').find(x=>x.id==='chat99006').folderId),'folder:live-a');
  assert.equal(await page.evaluate(()=>liveRequests.length),0);
 });
 await scenario('quiet portal refreshes completed facts within the next audit without Pull',async page=>{
  await page.clock.install();
  await page.evaluate(()=>{liveSeed('chat99007','88007');liveTaskRecords['88007']={id:'88007',chatId:'99007',createdBy:'7',status:'3'};liveRules.schedule();});
  await page.waitForFunction(()=>liveListRequests.some(ids=>ids.includes('88007')));
  await page.waitForTimeout(600);
  await page.evaluate(()=>{
   liveTaskRecords['88007'].status='5';
   liveRules.seed({...liveRules.get('chat99007'),fetchedAt:Date.now(),taskCatalogFetchedAt:Date.now()});
  });
  await page.clock.fastForward(31000);
  await placed(page,'chat99007','folder:live-b');
  assert.equal(await page.evaluate(()=>liveListRequests.filter(ids=>ids.includes('88007')).length),2);
 });
 await scenario('background reconciliation is batched and respects exclusions',async page=>{
  await page.evaluate(()=>{
   liveConfigure(false);
   for(let i=0;i<65;i++){
    const taskId=String(88200+i),id='chat'+(99200+i);
    liveSeed(id,taskId);liveTaskRecords[taskId]={id:taskId,chatId:id.slice(4),createdBy:'7',status:'5'};
   }
   localStorage.setItem(liveRules.key('tasks')+'.locks',JSON.stringify(['chat99200']));
   liveRules.schedule();
  });
  await page.waitForFunction(()=>liveRules.tickets('tasks').filter(([id])=>/^chat992/.test(id)).length===64,null,{timeout:15000});
  assert.ok(await page.evaluate(()=>liveListRequests.every(ids=>ids.length<=50&&!ids.includes('88200'))));
  assert.equal(await page.evaluate(()=>liveRules.items('tasks').find(x=>x.id==='chat99200').folderId),'folder:live-a');
 });
 await scenario('failed background read preserves placement and retries with backoff',async page=>{
  await page.clock.install();
  await page.evaluate(()=>{liveSeed('chat99008','88008');liveTaskRecords['88008']={id:'88008',chatId:'99008',createdBy:'7',status:'5'};liveListError={error:'TEMPORARY_ERROR'};liveRules.schedule();});
  await page.waitForFunction(()=>liveListRequests.some(ids=>ids.includes('88008')));
  await page.waitForTimeout(600);
  await page.clock.fastForward(30000);
  assert.equal(await page.evaluate(()=>liveListRequests.filter(ids=>ids.includes('88008')).length),1);
  assert.equal(await page.evaluate(()=>liveRules.items('tasks').find(x=>x.id==='chat99008').folderId),'folder:live-a');
  await page.evaluate(()=>{liveListError=null;});
  await page.clock.fastForward(31000);
  await placed(page,'chat99008','folder:live-b');
 });
 await scenario('Pull during background audit fences the older list response',async page=>{
  await page.evaluate(()=>{liveSeed('chat99009','88009');liveTaskRecords['88009']={id:'88009',chatId:'99009',createdBy:'7',status:'5'};liveListHold=true;liveRules.schedule();});
  await page.waitForFunction(()=>liveHeld.length===1);
  await page.evaluate(()=>{liveTaskRecords['88009'].status='3';liveEmit('88009');liveListHold=false;liveHeld.splice(0).forEach(fn=>fn());});
  await page.waitForFunction(()=>liveRequests.includes('88009'));
  await page.waitForTimeout(700);
  assert.equal(await page.evaluate(()=>liveRules.items('tasks').find(x=>x.id==='chat99009').folderId),'folder:live-a');
 });
 await scenario('offline pause resumes reconciliation without changing manual preference',async page=>{
  await page.clock.install();
  await page.evaluate(()=>{
   Object.defineProperty(navigator,'onLine',{configurable:true,get:()=>false});
   liveConfigure(false);liveSeed('chat99010','88010');liveTaskRecords['88010']={id:'88010',chatId:'99010',createdBy:'7',status:'5'};liveRules.schedule();
  });
  await page.clock.fastForward(125000);
  assert.equal(await page.evaluate(()=>liveListRequests.length),0);
  await page.evaluate(()=>{Object.defineProperty(navigator,'onLine',{configurable:true,get:()=>true});window.dispatchEvent(new Event('online'));});
  await page.waitForFunction(()=>liveRules.tickets('tasks').some(([id,r])=>id==='chat99010'&&r.ticket.to==='folder:live-b'));
  assert.equal(await page.evaluate(()=>liveRules.items('tasks').find(x=>x.id==='chat99010').folderId),'folder:live-a');
 });
 await scenario('a missing task is not marked fresh and recovers on the next retry',async page=>{
  await page.clock.install();
  await page.evaluate(()=>{liveSeed('chat99011','88011');liveRules.schedule();});
  await page.waitForFunction(()=>liveListRequests.some(ids=>ids.includes('88011')));
  await page.waitForTimeout(600);
  assert.equal(await page.evaluate(()=>liveRules.items('tasks').find(x=>x.id==='chat99011').folderId),'folder:live-a');
  await page.evaluate(()=>{liveTaskRecords['88011']={id:'88011',chatId:'99011',createdBy:'7',status:'5'};});
  await page.clock.fastForward(61000);
  await placed(page,'chat99011','folder:live-b');
 });
 await scenario('partial Pull rereads all conditions and moves an existing task',async page=>{
  await page.evaluate(()=>{liveSeed('chat99001','88001');liveTaskRecords['88001']={id:'88001',chatId:'99001',title:'Changed title',createdBy:'7',status:'5'};liveEmit('88001',{TITLE:'Changed title'});});
  await placed(page,'chat99001','folder:live-b');
  assert.equal(await page.evaluate(()=>liveRequests.filter(id=>id==='88001').length),1);
 });
 await scenario('task_add before native insertion hydrates and assigns the new task',async page=>{
  await page.evaluate(()=>{liveTaskRecords['88002']={id:'88002',chatId:'99002',title:'New task',status:'3'};liveEmit('88002',{},'task_add');});
  await placed(page,'chat99002','folder:live-a');
 });
 await scenario('native arrival without a task ID resolves the chat and assigns it',async page=>{
  await page.evaluate(()=>{
   // The ordinary recent feed can discover this chat before the task list mounts.
   liveRules.seed({id:'chat99003',isTask:false,nativeRecentRank:1,recentListFetchedAt:Date.now(),availability:'available'});
   liveTaskRecords['88003']={id:'88003',chatId:'99003',title:'Native new task',createdBy:'7',status:'3'};
   const list=document.querySelector('.task-host .bx-im-list-container-task__elements');
   const row=list.querySelector('[data-id]').cloneNode(true);row.dataset.id='chat99003';row.removeAttribute('data-task-id');
   row.querySelector('.bx-im-chat-title__text').textContent='Native new task';list.append(row);
  });
  await placed(page,'chat99003','folder:live-a');
  await page.evaluate(()=>liveRules.select('folder:live-a'));
  const row=page.locator('.task-host [data-id="chat99003"]');await row.waitFor({state:'visible'});
  await page.evaluate(()=>{liveTaskRecords['88003'].status='5';liveEmit('88003',{TITLE:'Native new task'});});
  await placed(page,'chat99003','folder:live-b');await row.waitFor({state:'hidden'});
  await page.evaluate(()=>liveRules.select('folder:live-b'));await row.waitFor({state:'visible'});
 });
 await scenario('live refresh covers every mutable rule field',async page=>{
  const ids=await page.evaluate(()=>{
   const fields={title:['Before','After'],responsibleId:['7','8'],createdBy:['7','8'],accomplices:[['7'],['8']],auditors:[['7'],['8']],groupId:['1','2'],priority:['0','2'],deadline:['2099-01-01T00:00:00Z','2000-01-01T00:00:00Z']};
   const rules=[],ids=[];
   Object.entries(fields).forEach(([field,[before,after]],index)=>{
    const taskId=String(88100+index),id='chat'+(99100+index),title=field==='title'?'Before':'Field '+field;
    liveSeed(id,taskId);liveRules.seed({id,taskId,isTask:true,displayTitle:title,automationFacts:{title,[field]:before},availability:'available'});
    rules.push({id:field,enabled:true,folderId:'folder:live-b',match:'all',conditions:[{field:'title',op:'eq',value:field==='title'?'After':title},{field,op:field==='deadline'?'overdue':'eq',value:Array.isArray(after)?after[0]:after}]});
    liveTaskRecords[taskId]={id:taskId,chatId:id.slice(4),title,status:'3',[field]:after};ids.push(id);
   });
   localStorage.setItem(liveRules.key('tasks'),JSON.stringify({version:1,rules,excludedIds:[],autoAcceptTransfers:true}));
   ids.forEach((id,index)=>liveEmit(String(88100+index),{}));return ids;
  });
  for(const id of ids)await placed(page,id,'folder:live-b');
 });
 await scenario('a newer event fences an old detail response and triggers one successor',async page=>{
  await page.evaluate(()=>{liveSeed('chat99004','88004');liveTaskRecords['88004']={id:'88004',chatId:'99004',createdBy:'7',status:'5'};liveHold=true;liveEmit('88004');});
  await page.waitForFunction(()=>liveHeld.length===1);
  await page.evaluate(()=>{liveTaskRecords['88004'].status='3';liveEmit('88004');liveHold=false;liveHeld.splice(0).forEach(fn=>fn());});
  await page.waitForFunction(()=>liveRequests.filter(id=>id==='88004').length===2);
  await page.waitForTimeout(700);
  assert.equal(await page.evaluate(()=>liveRules.items('tasks').find(x=>x.id==='chat99004').folderId),'folder:live-a');
 });
 await scenario('manual confirmation stays required when auto acceptance is disabled',async page=>{
  await page.evaluate(()=>{liveConfigure(false);liveSeed('chat99005','88005');liveTaskRecords['88005']={id:'88005',chatId:'99005',createdBy:'7',status:'5'};liveEmit('88005',{TITLE:'Changed'});});
  await page.waitForFunction(()=>liveRules.tickets('tasks').some(([id,r])=>id==='chat99005'&&r.ticket.to==='folder:live-b'));
  assert.equal(await page.evaluate(()=>liveRules.items('tasks').find(x=>x.id==='chat99005').folderId),'folder:live-a');
 });
}finally{
 await browser.close();await server.close();mkdirSync('tests/artifacts',{recursive:true});
 writeFileSync(process.env.PENA_RULES_REPORT||'tests/artifacts/rules-live.json',JSON.stringify(results,null,2));
}
assert.ok(results.length>0&&results.every(x=>x.passed));
