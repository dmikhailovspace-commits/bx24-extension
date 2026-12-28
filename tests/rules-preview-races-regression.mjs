import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {createRequire} from 'node:module';
import {startHarnessServer} from './lib/harness-server.mjs';
const {chromium}=createRequire(import.meta.url)('playwright');
const source=readFileSync('extension/injected.js','utf8');
const server=await startHarnessServer(),browser=await chromium.launch({headless:true}),phases=[];
const errors=[];
const injected=source.replace('\tasync function boot() {',`\tasync function boot() {
 window.previewRace={seed:item=>_setDialogRecentMeta(_dialogRecentMeta,{id:item.id,taskId:item.taskId,isTask:true,displayTitle:item.title,availability:'available'}),items:_getDialogControlItemsForMode,save:_saveDialogControlItemsForMode,key:_dialogAutomationKey,receive:_receiveDialogAutomationTask,apply:_applyDialogAutomation,facts:_dialogAutomationFacts,open:_openDialogAutomation};
 const realReady=_dialogAutomationBaselineReady;
 _dialogAutomationBaselineReady=mode=>window.testReady??realReady(mode);
 const realAudit=_runDialogNativeExpectedCatalogAudit;
 _runDialogNativeExpectedCatalogAudit=(...args)=>window.testReady===false?Promise.resolve({complete:false}):realAudit(...args);`);
async function fixture(){
 const page=await browser.newPage({viewport:{width:1100,height:850}});page.on('pageerror',e=>errors.push(e.message));
 const body=injected;
 await page.route('**/extension/injected.js',route=>route.fulfill({contentType:'application/javascript',body}));
 await page.goto(server.baseUrl+'/tests/native-consistency-harness.html?mode=tasks&nativeCatalog=1&passThrough=1');
 await page.locator('.task-host .pena-native-rules-button').waitFor();
 await page.waitForFunction(()=>previewRace.items('tasks').filter(x=>x.taskId).length>=12);
 await page.evaluate(()=>{
  window.raceReads=[];window.raceHeld=[];window.raceHold=false;
  const call=BX.rest.callMethod;
  BX.rest.callMethod=function(method,params,callback){
   if(method==='tasks.task.list' && Array.isArray(params.filter?.ID)){
    const ids=params.filter.ID.map(String), items=previewRace.items('tasks');
    window.raceLists ||= [];
    raceLists.push(ids);
    const rows=ids.map(id=>({id,chatId:items.find(x=>String(x.taskId)===id)?.id?.slice(4),responsibleId:window.raceOwner||'7'}));
    if(window.raceOmit)rows.pop();
    if(window.raceMismatch)rows[0].chatId='99999999';
    const deliver=()=>callback({error:()=>null,data:()=>({tasks:rows})});
    if(raceHold)raceHeld.push(deliver);else deliver();return;
   }
   if(method==='tasks.task.get'){
    const id=String(params.taskId),owner=window.raceOwner||'7';raceReads.push(id);
    const chatId=window.raceNoChat ? undefined : previewRace.items('tasks').find(x=>String(x.taskId)===id)?.id?.slice(4);
    const deliver=()=>callback({error:()=>null,data:()=>({task:{id,chatId,responsibleId:owner}})});
    if(raceHold)raceHeld.push(deliver);else deliver();return;
   }
   return call.call(this,method,params,callback);
  };
  for(const item of previewRace.items('tasks').filter(x=>x.taskId))previewRace.receive(String(item.taskId),{RESPONSIBLE_ID:'8'});
 });
 return page;
}
async function addOwnerRule(page){
 await page.evaluate(()=>previewRace.open());await page.getByRole('tab',{name:'Правила',exact:true}).click();
 await page.getByRole('button',{name:'Добавить правило',exact:true}).click();
 await page.getByLabel('Поле условия').selectOption('responsibleId');
 await page.getByLabel('Значение условия').fill('7');
 await page.getByLabel('Папка назначения').selectOption('folder:test');
}
async function dirty(page,count=1){return page.evaluate(count=>{
 const chosen=previewRace.items('tasks').filter(x=>x.taskId).slice(0,count);
 chosen.forEach(item=>previewRace.receive(String(item.taskId),{}));return chosen.map(x=>String(x.taskId));
},count);}
async function check(page){await page.getByRole('button',{name:'Проверить',exact:true}).click();await page.waitForFunction(()=>document.querySelector('.pena-automation-status')?.textContent.includes('Совпадений:'));return page.locator('.pena-automation-status').innerText();}
async function beginHeld(page){await page.evaluate(()=>{raceHold=true;raceReads.length=0;});await page.getByRole('button',{name:'Проверить',exact:true}).click();await page.waitForFunction(()=>raceHeld.length>0);}
async function release(page){await page.evaluate(()=>{raceHold=false;raceHeld.splice(0).forEach(fn=>fn());});}
async function snapshot(page){return page.evaluate(()=>({items:localStorage.getItem('pena.dialogControl.v1.tasks'),rules:localStorage.getItem(previewRace.key('tasks'))}));}
async function checkPreviewGeometry(page,loading){
 const selector=loading?'.pena-review-toast':'.pena-automation-result';
 await page.locator(selector).waitFor({state:'visible',timeout:4500});
 const overlap=await page.evaluate(async ({selector,loading})=>{
  await document.fonts.ready;
  await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
  const node=document.querySelector(selector),rect=node.getBoundingClientRect(),problems=[];
  const intersects=other=>other.left<rect.right && other.right>rect.left && other.top<rect.bottom && other.bottom>rect.top;
  for(const control of document.querySelectorAll('.pena-automation-header button,.pena-automation-tabs,.pena-automation-bottom')){
   if(intersects(control.getBoundingClientRect()))problems.push(control.className);
  }
  const content=node.querySelector(loading?'progress':'.pena-automation-status').getBoundingClientRect();
  if(!content.height || content.top<rect.top-1 || content.bottom>rect.bottom+1 ||
     content.left<rect.left-1 || content.right>rect.right+1)problems.push('content outside toast');
  if(rect.top<0 || rect.left<0 || rect.bottom>innerHeight+1 || rect.right>innerWidth+1)problems.push('toast outside window');
  return problems;
 },{selector,loading});
 assert.deepEqual(overlap,[],selector+' obscures controls at '+JSON.stringify(page.viewportSize()));
}
async function phase(name,fn){const page=await fixture();try{await fn(page);phases.push({name,passed:true});console.log('PASS '+name);}finally{await page.close();}}
try{
 await phase('Lookup and live facts keep intersection indicators absent',async page=>{
  await page.evaluate(()=>{
   previewRace.save('tasks',[...previewRace.items('tasks'),{id:'folder:conflict',type:'folder',title:'Другая папка'}]);
   const call=BX.rest.callMethod;BX.rest.callMethod=function(method,params,callback){if(method==='im.search.user.list'){callback({error:()=>null,data:()=>[{id:7,name:'Тестовый исполнитель'}]});return;}return call.call(this,method,params,callback);};
  });
  await addOwnerRule(page);await page.getByRole('button',{name:'Добавить правило',exact:true}).click();
  await page.getByLabel('Поле условия').last().selectOption('responsibleId');await page.getByLabel('Значение условия').last().fill('7');await page.getByLabel('Папка назначения').last().selectOption('folder:conflict');
  await page.evaluate(()=>{const item=previewRace.items('tasks').find(x=>x.taskId);window.conflictId=String(item.taskId);previewRace.receive(conflictId,{RESPONSIBLE_ID:'7'});});
  assert.equal(await page.locator('.pena-automation-conflict').count(),0);
  await page.getByLabel('Значение условия').last().fill('Тестовый');
  assert.equal(await page.locator('.pena-automation-conflict').count(),0);
  await page.locator('.pena-automation-person-option').last().click();
  assert.equal(await page.locator('.pena-automation-conflict').count(),0);
  await page.evaluate(()=>previewRace.receive(conflictId,{}));
  assert.equal(await page.locator('.pena-automation-conflict').count(),0);
  await page.evaluate(()=>previewRace.receive(conflictId,{RESPONSIBLE_ID:'7'}));
  await check(page); // A partial Pull patch cannot clear unknown fields; a detail read can.
  assert.equal(await page.locator('.pena-automation-conflict').count(),0);
  await page.evaluate(()=>previewRace.receive(conflictId,{RESPONSIBLE_ID:'8'}));
  assert.equal(await page.locator('.pena-automation-conflict').count(),0);
 });
 await phase('One draft check reads twelve dirty tasks once without writes',async page=>{
  await addOwnerRule(page);const ids=await dirty(page,12),before=await snapshot(page);
  assert.match(await check(page),/Совпадений: 12/);assert.match(await check(page),/Совпадений: 12/);
  assert.deepEqual((await page.evaluate(()=>raceLists)),[ids],'One page, no duplicate reads on repeated preview');
  assert.deepEqual(await page.evaluate(()=>raceReads),[],'No per-task fallback');
  assert.deepEqual(await snapshot(page),before,'Preview must not save rules or placements');
 });
 for(const count of [12,102])await phase('A reopened draft does not reuse a cancelled read for '+count+' tasks',async page=>{
  const ids=await page.evaluate(count=>{
   const tasks=Array.from({length:count},(_,i)=>({id:'chat'+(71000+i),taskId:String(61000+i),title:'QA '+i}));
   previewRace.save('tasks',[...previewRace.items('tasks').filter(x=>x.type==='folder'),...tasks]);
   for(const task of tasks){previewRace.seed(task);previewRace.receive(task.taskId,{});}
   window.raceBatches=[];
   BX24.callBatch=BX.rest.callBatch=count===12?undefined:(jobs,callback)=>{
    const entries=Object.entries(jobs),result={};
    raceBatches.push(entries.length);
    for(const [key,job] of entries)BX.rest.callMethod(job.method,job.params,response=>{
     result[key]=response;
     if(Object.keys(result).length===entries.length)callback(result);
    });
   };
   return tasks.map(task=>task.taskId);
  },count);
  await addOwnerRule(page);const before=await snapshot(page);
  await beginHeld(page);
  for(const name of ['Инфо','Правила'])await page.getByRole('tab',{name,exact:true}).click();
  await page.evaluate(ids=>{
   window.raceOwner='8';
   for(const id of ids)previewRace.receive(id,{});
   raceHold=false;
  },ids);
  await page.getByRole('button',{name:'Проверить',exact:true}).click();
  // The new owner must be read independently, before the obsolete response returns.
  await page.locator('.pena-automation-status').filter({hasText:'Совпадений: 0'}).waitFor({timeout:4000});
  assert.deepEqual(await page.evaluate(()=>raceLists.flat()),[...ids,...ids]);
  assert.deepEqual(await page.evaluate(()=>raceBatches),count===12?[]:[3,3]);
  await release(page);
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  assert.match(await page.locator('.pena-automation-status').innerText(),/^Совпадений: 0\b/);
  assert.match(await check(page),/^Совпадений: 0\b/);
  assert.deepEqual(await snapshot(page),before);
 });
 await phase('Draft progress and results leave navigation and actions clear in compact windows',async page=>{
  await addOwnerRule(page);await dirty(page,12);await beginHeld(page);
  const sizes=[{width:360,height:640},{width:320,height:320}];
  for(const size of sizes){await page.setViewportSize(size);await checkPreviewGeometry(page,true);}
  await release(page);
  for(const size of sizes){await page.setViewportSize(size);await checkPreviewGeometry(page,false);}
  for(const name of ['Инфо','Пересортировка','Правила']){
   const tab=page.getByRole('tab',{name,exact:true});await tab.click({timeout:3000});
   assert.equal(await tab.getAttribute('aria-selected'),'true');
   assert.equal(await page.locator('.pena-automation-result').isVisible(),false);
  }
 });
 await phase('Missing and mismatched tasks never enter the preview cache',async page=>{
  await addOwnerRule(page);const ids=await dirty(page,12),before=await snapshot(page);
  await page.evaluate(()=>{window.raceOmit=window.raceMismatch=true;});
  const result=await check(page);
  assert.match(result,/Совпадений: 10/);assert.match(result,/Осталось проверить \d+ задач/);assert.deepEqual(await page.evaluate(()=>raceLists),[ids]);
  await page.evaluate(()=>{raceOmit=raceMismatch=false;});
  assert.match(await check(page),/Совпадений: 12/);
  assert.deepEqual(await page.evaluate(()=>raceReads.sort()),[ids[0],ids.at(-1)].sort());
  assert.deepEqual(await snapshot(page),before);
 });
 await phase('A detail without a chat cannot validate a preview',async page=>{
  await addOwnerRule(page);const [id]=await dirty(page),before=await snapshot(page);
  await page.evaluate(()=>{window.raceNoChat=true;});
  assert.match(await check(page),/Совпадений: 0\b/);
  await page.evaluate(()=>{raceNoChat=false;});
  assert.match(await check(page),/Совпадений: 1\b/);
  assert.deepEqual(await page.evaluate(()=>raceReads),[id,id]);
  assert.deepEqual(await snapshot(page),before);
 });
 await phase('Closing during a pending preview discards the result and keeps storage',async page=>{
  await addOwnerRule(page);await dirty(page);const before=await snapshot(page);await beginHeld(page);
  await page.getByRole('button',{name:'Закрыть',exact:true}).click();await release(page);
  await page.waitForTimeout(80);assert.equal(await page.locator('.pena-automation-panel').count(),0);assert.deepEqual(await snapshot(page),before);
 });
 await phase('Editing while preview waits discards the old match and rereads for the new draft',async page=>{
  await addOwnerRule(page);await dirty(page);await beginHeld(page);
  await page.getByLabel('Значение условия').fill('8');await release(page);
  await page.waitForFunction(()=>[...document.querySelectorAll('.pena-automation-panel button')].find(x=>x.textContent==='Проверить')?.disabled===false);
  assert.equal(await page.locator('.pena-automation-status').innerText(),'');
  const remaining=await page.evaluate(()=>previewRace.items('tasks').filter(x=>x.taskId).length-1);
  assert.match(await check(page),new RegExp(`Совпадений: ${remaining}\\b`));
  assert.equal(await page.evaluate(()=>raceReads.length),2,'Cancelled draft cannot cache its task response');
 });
 await phase('A Pull change invalidates a pending preview response and its cache',async page=>{
  await addOwnerRule(page);const [id]=await dirty(page);await beginHeld(page);
  await page.evaluate(id=>{previewRace.receive(id,{RESPONSIBLE_ID:'8'});window.raceOwner='8';},id);await release(page);
  await page.waitForFunction(()=>[...document.querySelectorAll('.pena-automation-panel button')].find(x=>x.textContent==='Проверить')?.disabled===false);
  assert.match(await page.locator('.pena-automation-status').innerText(),/Совпадений: 0/);
  assert.match(await check(page),/Совпадений: 0/);assert.equal(await page.evaluate(()=>raceReads.length),2,'Stale response must not be cached under a changed task identity');
 });
 await phase('Reordering during a pending preview discards its winner and allows a fresh check',async page=>{
  await addOwnerRule(page);
  await page.getByRole('button',{name:'Добавить правило',exact:true}).click();
  await page.getByLabel('Значение условия').last().fill('Задача');await page.getByLabel('Папка назначения').last().selectOption('folder:test');
  await dirty(page);const before=await snapshot(page);await beginHeld(page);
  await page.getByRole('button',{name:'Переместить правило',exact:true}).last().press('Alt+ArrowUp');
  assert.equal(await page.getByRole('button',{name:'Проверить',exact:true}).isEnabled(),true);
  await release(page);await page.waitForTimeout(80);
  assert.match(await page.locator('.pena-automation-status').innerText(),/Порядок изменён/);
  assert.deepEqual(await snapshot(page),before);assert.match(await check(page),/Совпадений:/);
 });
 await phase('Save supersedes a pending preview without waiting for a full catalog',async page=>{
  await addOwnerRule(page);await dirty(page);await beginHeld(page);
  await page.evaluate(()=>window.testReady=false);
  await page.getByRole('button',{name:'Сохранить',exact:true}).click();
  await page.locator('.pena-automation-panel').waitFor({state:'detached',timeout:1500});
  const saved=JSON.parse((await snapshot(page)).rules);
  assert.equal(saved.rules[0].conditions[0].value,'7');assert.equal(saved.baselinePending,true);
  await release(page);await page.waitForTimeout(80);
  assert.deepEqual(JSON.parse((await snapshot(page)).rules),saved);
 });
 for(const existing of [false,true])await phase('Offline preview, save and reopen, include existing = '+existing,async page=>{
  await addOwnerRule(page);
  await page.getByLabel('Поле условия').selectOption('title');
  await page.getByLabel('Значение условия').fill('Задача');
  await page.evaluate(()=>{window.testReady=false;});
  if(existing)await page.getByLabel('Распределить уже существующие диалоги').check();
  assert.match(await check(page),/Совпадений:/);
  await page.context().setOffline(true);
  await page.getByRole('button',{name:'Сохранить',exact:true}).click();
  await page.locator('.pena-automation-panel').waitFor({state:'detached',timeout:1500});
  const saved=JSON.parse((await snapshot(page)).rules);
  assert.equal(!!saved.baselinePending,!existing);assert.equal(saved.excludedIds.length>0,!existing);
  await page.evaluate(()=>previewRace.open());await page.getByRole('tab',{name:'Правила',exact:true}).click();
  assert.equal(await page.locator('.pena-automation-rule').count(),1);
  await page.context().setOffline(false);
  if(!existing){
   const result=await page.evaluate(()=>{
    const api=previewRace,items=api.items('tasks'),sample=items.find(x=>x.taskId);
    const old={...sample,id:'chat877701',title:'Задача 877701',taskId:'877701',folderId:'',automationHandled:false};
    items.push(old);api.seed(old);api.save('tasks',items);api.apply('tasks',items);
    const pending=old.folderId;
    window.testReady=true;api.apply('tasks',items);
    const config=JSON.parse(localStorage.getItem(api.key('tasks')));
    const fresh={...old,id:'chat877702',taskId:'877702'};items.push(fresh);api.seed(fresh);api.apply('tasks',items);
    return [pending,old.folderId,config.excludedIds.includes(old.id),!!config.baselinePending,fresh.folderId];
   });
   assert.deepEqual(result,['','',true,false,'folder:test']);
  }
  await page.getByRole('button',{name:'Сохранить',exact:true}).click();
  await page.locator('.pena-automation-panel').waitFor({state:'detached',timeout:1500});
  await page.reload();await page.waitForFunction(()=>window.previewRace?.key('tasks'));
  assert.equal(JSON.parse((await snapshot(page)).rules).rules[0].conditions[0].value,'Задача');
 });
 await phase('Existing unassigned dialogs have no review step and explicit inclusion assigns them',async page=>{
  await page.evaluate(()=>{
   const api=previewRace,items=api.items('tasks'),item=items.find(x=>x.taskId);window.skippedId=item.id;
   item.folderId='';delete item.automationHandled;api.save('tasks',items);
   const rules=[{id:'skipped',enabled:true,name:'Пропущено',folderId:'folder:test',match:'all',conditions:[{field:'responsibleId',op:'eq',value:'7'}]}];
   localStorage.setItem(api.key('tasks'),JSON.stringify({version:1,rules,excludedIds:[item.id]}));
   api.apply('tasks',items);api.receive(String(item.taskId),{RESPONSIBLE_ID:'7'});api.apply('tasks',items);api.open();
  });
  await page.getByRole('tab',{name:'Пересортировка',exact:true}).click();
  assert.equal(await page.locator('.pena-automation-ticket:not(.pena-automation-locked)').count(),0);
  assert.equal(await page.evaluate(()=>previewRace.items('tasks').find(x=>x.id===skippedId).folderId),'');
  await page.getByRole('tab',{name:'Правила',exact:true}).click();
  await page.getByLabel('Распределить уже существующие диалоги').check();
  const text=await check(page);assert.match(text,/Сейчас будут распределены: 1/);assert.doesNotMatch(text,/Требуют подтверждения переноса/);
  await page.getByRole('button',{name:'Сохранить',exact:true}).click();
  await page.waitForFunction(()=>previewRace.items('tasks').find(x=>x.id===skippedId).folderId==='folder:test');
 });
 await phase('Same-name folders are distinguished and an obsolete same-destination card disappears',async page=>{
  await page.evaluate(()=>{
   const api=previewRace,items=api.items('tasks'),item=items.find(x=>x.taskId);window.duplicateId=item.id;
   items.find(x=>x.id==='folder:test').title='Маша Б.';
   items.push({id:'folder:duplicate',type:'folder',title:'Маша Б.'});item.folderId='folder:duplicate';api.save('tasks',items);
   localStorage.setItem(api.key('tasks'),JSON.stringify({version:1,rules:[{id:'duplicate',enabled:true,name:'Маша',folderId:'folder:test',match:'all',conditions:[{field:'responsibleId',op:'eq',value:'7'}]}],excludedIds:[]}));
   api.receive(String(item.taskId),{RESPONSIBLE_ID:'7'});api.open();
  });
  await page.getByRole('tab',{name:'Пересортировка',exact:true}).click();
  const card=page.locator('.pena-automation-ticket:not(.pena-automation-locked)');
  assert.equal(await card.count(),1);
  const labels=(await card.locator('p').first().innerText()).split(' → ');
  assert.equal(labels.length,2);assert.notEqual(labels[0],labels[1]);assert.ok(labels.every(label=>label.includes('Маша Б.')));
  await page.evaluate(()=>{const items=previewRace.items('tasks');items.find(x=>x.id===duplicateId).folderId='folder:test';previewRace.save('tasks',items);document.dispatchEvent(new Event('pena-automation-review-changed'));});
  await page.waitForFunction(()=>!document.querySelector('.pena-automation-ticket:not(.pena-automation-locked)'));
 });
 for(const auto of [false,true])await phase('Preview respects review for a previously filed dialog, auto='+auto,async page=>{
  await page.evaluate(auto=>{
   const api=previewRace,items=api.items('tasks'),item=items.find(x=>x.taskId);
   items.push({id:'folder:manual',type:'folder',title:'Ручная'});item.folderId='folder:manual';item.awaitingFirstRule=true;api.save('tasks',items);
   localStorage.setItem(api.key('tasks'),JSON.stringify({version:1,rules:[],autoAcceptTransfers:auto,excludedIds:[]}));
   api.receive(String(item.taskId),{TITLE:'QA automatic transfer'});
  },auto);
  await page.evaluate(()=>previewRace.open());
  await page.getByRole('button',{name:'Добавить правило',exact:true}).click();
  await page.getByLabel('Поле условия').selectOption('title');
  await page.getByLabel('Значение условия').fill('QA automatic transfer');
  await page.getByLabel('Папка назначения').selectOption('folder:test');
  const text=await check(page);
  assert.match(text,auto?/Будут перенесены автоматически: 1\./:/Требуют подтверждения переноса: 1\./);
  assert.doesNotMatch(text,/Впервые подошло правило/);
 });
 await phase('Saving distribution preserves confirmed unfiled placements',async page=>{
  await page.evaluate(()=>{
   const api=previewRace,items=api.items('tasks'),item=items.find(x=>x.taskId);window.rootHandledId=item.id;
   item.folderId='';item.automationHandled=true;api.save('tasks',items);
   localStorage.setItem(api.key('tasks'),JSON.stringify({version:1,rules:[{id:'root',enabled:true,name:'Корень',folderId:'folder:test',match:'all',conditions:[{field:'responsibleId',op:'eq',value:'7'}]}],excludedIds:[]}));
   api.receive(String(item.taskId),{RESPONSIBLE_ID:'7'});api.open();
  });
  await page.getByRole('tab',{name:'Пересортировка',exact:true}).click();assert.equal(await page.locator('.pena-automation-ticket:not(.pena-automation-locked)').count(),1);
  await page.getByRole('tab',{name:'Правила',exact:true}).click();await page.getByLabel('Распределить уже существующие диалоги').check();
  const text=await check(page);assert.match(text,/Сейчас будут распределены: 0/);assert.doesNotMatch(text,/со старой отметкой|в (старой|прежней) версии/i);assert.match(text,/Требуют подтверждения переноса: 1/);
  assert.equal(await page.evaluate(()=>previewRace.items('tasks').find(x=>x.id===rootHandledId).folderId),'');
  await page.getByRole('button',{name:'Сохранить',exact:true}).click();
  assert.equal(await page.evaluate(()=>previewRace.items('tasks').find(x=>x.id===rootHandledId).folderId),'');
 });
 assert.deepEqual(errors,[]);
}finally{
 await browser.close();await server.close();mkdirSync('tests/artifacts',{recursive:true});writeFileSync('tests/artifacts/rules-preview-races.json',JSON.stringify({phases,errors,livePortal:false},null,2));
}
console.log(`PASS preview races: ${phases.length} phases`);
