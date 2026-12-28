import assert from 'node:assert/strict';
import {readFileSync, writeFileSync, mkdirSync} from 'node:fs';
import {chromium} from 'playwright';
import {startHarnessServer, collectPageErrors} from './lib/harness-server.mjs';

const source = readFileSync(process.env.PENA_FOLDER_SOURCE || new URL('../extension/injected.js', import.meta.url), 'utf8');
const anchor = '\tconst _PENA_TIME_CONTROL = window.__PENA_TIME_CONTROL__ || null;';
const probe = `
 window.folderProbe = {
  prepare: _preparePenaSearchInput, apply: applyFilters,
  select: id => _setDialogControlNativeActiveFolderId(id),
  filter: _applyDialogControlRowFilter, state: _applyDialogControlNativeRowState,
  keys: _getDialogControlNativeRowIdentityKeys, matches: _matchesDialogControlNativeFilter,
  cached: _getCachedDialogControlElementMeta,
  index: buildChatElementIndex, live: _getDialogControlItemLiveMeta,
  syncTitle: _syncDialogControlItemTitleFromElement,
  merge: _mergeDialogRecentWithDomMeta,
  read: id => _runDialogControlReadStateAction({id},null,'read',{silent:true,deferRefresh:true}),
  seed: meta => _setDialogRecentMeta(_dialogRecentMeta, {..._getDialogRecentMeta(meta.id),...meta}),
  capture: _captureDialogNativeWindow,
  invalidate: _invalidateDialogControlDomReadCache,
  view: _applyDialogControlNativeView,
  get: _getDialogRecentMeta,
  counterStates: () => _getDialogNativeCounterContext()?.states,
  status: _scheduleDialogNativeStatusRefresh,
  pendingStatus: () => !!_dialogNativeStatusRefreshRequest,
  prefs: _setDialogControlViewPrefs,
  save: _saveDialogControlItems, segments: _saveDialogControlSegments,
  group: _setDialogControlActiveSegmentId,
  render: () => _renderDialogControlNativeSwitcher(findContainer(), _getDialogControlItems()),
  moveGroup: _moveDialogControlNativeDialogsToGroup, moveFolder: _moveDialogControlNativeDialogsToFolder,
  rulesKey: _dialogAutomationKey, rulesFacts: _dialogAutomationFacts,
  applyRules: _applyDialogAutomation, tickets: _dialogAutomationTickets,
  removeFolder: _removeDialogControlFolder, removeGroup: _removeDialogControlSegment,
  query: value => { filters.query=value; applyFilters(); },
  uniqueKey: _dialogControlUniqueKey,
  getPrefs: _getDialogControlViewPrefs,
  counters: () => _syncDialogControlNativeCounterStatuses(_dialogControlNativeSwitcherNode, _getDialogControlItems()),
  notifyData: _notifyDialogRecentDataChanged,
  snapshot: (data,startedAt=Date.now()-1,fetchedAt=Date.now()) => _applyDialogCounterSnapshot(_dialogRecentMeta, {..._parseDialogCounterSnapshot(data),startedAt,fetchedAt}),
  recordMeta: record => _dialogRecentRecordToMeta(record,_getDialogRecentCacheUserId()),
  mergePeer: meta => _mergeDialogRecentRepositoryMetas([meta],{}).get(meta.id),
  restorePeerCounters: (meta, ...responses) => {
   const peer=new Map([[meta.id,{...meta}]]);
   for (const [data,startedAt,fetchedAt] of responses)
    _applyDialogCounterSnapshot(peer,{..._parseDialogCounterSnapshot(data),startedAt,fetchedAt},new Map());
   const saved=_dialogRecentMetaToRecord(peer.get(meta.id));
   const restored=_dialogRecentRecordToMeta(JSON.parse(JSON.stringify(saved)),_getDialogRecentCacheUserId());
   return _mergeDialogRecentRepositoryMetas([restored],{}).get(meta.id);
  },
  busy: (kind, value) => {
   if(kind==='health') _dialogNativeHealthProbeActive=value;
   if(kind==='traversal') _dialogNativeOriginalScrollActive=value;
   if(kind==='prefetch') _dialogNativePrefetchActive=value;
  },
  items: () => _getDialogControlItems(),
  byTitle: _findDialogControlItemIdByTitle, taskMeta: _extractTaskMetaFromElement,
  item: (row, items) => _getDialogControlItemForNativeRow(row,items)
 };
`;
assert.ok(source.includes(anchor));
const server = await startHarnessServer(), browser = await chromium.launch({headless:true});
const report = {phases:[]};
async function scenario(name, run, mode = 'chats', lazy = false) {
 if(process.env.PENA_FOLDER_SCENARIO && !name.includes(process.env.PENA_FOLDER_SCENARIO)) return;
 const page = await browser.newPage();
 const errors = collectPageErrors(page), started = performance.now();
 try {
  await page.route('**/extension/injected.js*', route => route.fulfill({contentType:'application/javascript', body:source.replace(anchor,anchor+probe)}));
  await page.goto(server.baseUrl+'/tests/native-consistency-harness.html?mode='+mode+'&nativeCatalog=1&nativeFirst=1&passThrough=1&activeFolder=1&skipInitialMount=1'+(lazy?'&lazyNative=1':''));
  await page.waitForFunction(mode => {
   const host=mode==='tasks'?'.task-host':'.recent-host';
   const folder=document.querySelector(host+' .pena-native-folder-tab[title="Тестовая папка"]');
   const foreign=document.querySelector(host+' [data-id="chat5"]');
   return window.folderProbe && folder?.classList.contains('--active') && foreign && getComputedStyle(foreign).display==='none';
  }, mode);
  await run(page);
  assert.deepEqual(errors, []);
  report.phases.push({name,status:'PASS',ms:performance.now()-started});
 } catch(error) { report.phases.push({name,status:'FAIL',error:String(error.stack),ms:performance.now()-started}); }
 finally { console.log(report.phases.at(-1).status+' '+name); await page.close(); }
}
try {
 for (const mode of ['chats','tasks']) await scenario(mode+' late snapshot from another tab cannot restore a read thread count',async page=>{
  const result=await page.evaluate(mode=>{
   const p=folderProbe, id='chat993337', now=Date.now(), snapshot=count=>({CHAT:{993337:count},DIALOG:{},CHAT_UNREAD:[],DIALOG_UNREAD:[]});
   const initial={id,entityKind:'chat',isTask:mode==='tasks',hasUnread:true,unreadCount:2,
    hasMention:false,hasLater:false,counterConfirmedAt:now-5000,counterFetchedAt:now-5000};
   p.seed(initial);
   // The dialog is offscreen. Here only an explicit response for its ID proves it was read.
   const absent=p.merge(id,null).unreadCount;
   p.snapshot(snapshot(0),now-3000,now-2500);
   const read=p.get(id).unreadCount;
   const stale=p.restorePeerCounters(initial,[snapshot(2),now-4000,now-1500]);
   const fresh=p.restorePeerCounters(initial,[snapshot(1),now-1000,now-500]);
   return {absent,read,stale:stale.unreadCount,fresh:fresh.unreadCount};
  },mode);
  assert.deepEqual(result,{absent:2,read:0,stale:0,fresh:1});
 },mode);
 await scenario('repository restore keeps independent counter observations and handles partial records',async page=>{
  const result=await page.evaluate(()=>{
   const p=folderProbe,id='chat993337',now=Date.now();
   const initial={id,entityKind:'chat',unreadCount:2,hasUnread:true,counterFetchedAt:now-6000,counterConfirmedAt:now-6000};
   p.seed(initial);
   p.snapshot({CHAT:{993337:0},DIALOG:{},CHAT_UNREAD:[],DIALOG_UNREAD:[]},now-3000,now-2500);
   const split=p.restorePeerCounters(initial,[{CHAT:{993337:2}},now-4000,now-1500],
    [{CHAT_UNREAD:[993337]},now-1000,now-500]);
   const old={id,mode:'chats',state:{unreadCount:2,hasMention:true,hasLater:true,counterFetchedAt:now-100}};
   const fallback=p.recordMeta(old);
   const flags=p.recordMeta({...old,unread:{count:0,mention:false,marked:false}});
   const provisional=p.mergePeer(fallback);
   const other='chat993338';
   p.seed({id:other,unreadCount:2,counterFetchedAt:now-6000});
   const legacy=p.mergePeer(p.recordMeta({id:other,mode:'chats',unread:{count:1,fetchedAt:now-1000}}));
   return {count:split.unreadCount,later:split.hasLater,countAt:split.counterConfirmedAt===now-3000,
    manualAt:split.counterManualConfirmedAt===now-1000,provisional:provisional.unreadCount,
    newerUnconfirmed:legacy.unreadCount,
    fromState:[fallback.unreadCount,fallback.hasMention,fallback.hasLater],
    explicit:[flags.unreadCount,flags.hasMention,flags.hasLater]};
  });
  assert.deepEqual(result,{count:0,later:true,countAt:true,manualAt:true,provisional:0,newerUnconfirmed:1,
   fromState:[2,true,true],explicit:[0,false,false]});
 });
 for (const mode of ['chats','tasks']) for (const accept of [false,true]) {
  await scenario(mode+' pending transfer keeps message counters on '+(accept?'accept':'skip'),async page=>{
   const host=page.locator(mode==='tasks'?'.task-host':'.recent-host');
   await page.evaluate(mode=>{
    const p=folderProbe,items=p.items(),item=items.find(row=>row.id==='chat225');
    p.segments([{id:'counter-group',title:'Проверка счётчиков'}]);
    for (const id of ['source','target']) items.push({id:'folder:'+id,type:'folder',title:id,segmentId:'counter-group'});
    item.folderId='folder:source';item.segmentId='counter-group';
    p.save();p.group('counter-group');p.select('');p.render();
    if(mode==='tasks') {
     const task={id:'225',chatId:'225',title:p.rulesFacts(item).title,createdBy:'7',status:'3'};
     item.taskId=task.id;
     p.save();
     const native=BX.rest.callMethod;
     BX.rest.callMethod=function(method,params,cb) {
      if(method==='tasks.task.list' && params.filter?.ID?.length===1 && String(params.filter.ID[0])===task.id)
       return cb({error:()=>null,data:()=>({tasks:[task]})});
      return native.apply(this,arguments);
     };
    }
    const rule={id:'counter-rule',name:'Проверка счётчиков',enabled:true,folderId:'folder:target',match:'all',
     conditions:[{field:'title',op:'eq',value:p.rulesFacts(item).title}]};
    localStorage.setItem(p.rulesKey(mode),JSON.stringify({version:1,rules:[rule],autoAcceptTransfers:false}));
    p.applyRules(mode,items);
   },mode);
   const pending=()=>page.evaluate(mode=>folderProbe.tickets(mode).map(([id])=>id),mode);
   const folderCount=id=>host.locator('[data-native-folder-id="folder:'+id+'"] .pena-native-tab-count').textContent();
   const groupCount=()=>host.locator('[data-native-segment-id="counter-group"] .pena-native-tab-count').textContent();
   assert.deepEqual(await pending(),['chat225']);
   for (const [messageCount,later,mention] of [[0,false,false],[0,true,false],[0,false,true],[3,true,true]]) {
    await page.evaluate(([count,later,mention])=>{
     // A background im.counters.get can complete between selection and skip.
     // Keep the fixture's server count in sync with the unread count being tested.
     recentEntries.find(row=>row.dialog_id==='chat225').counter=count;
     folderProbe.seed({id:'chat225',hasUnread:count>0,unreadCount:count,hasLater:later,hasMention:mention,counterConfirmedAt:Date.now()});
     folderProbe.counters();
    },[messageCount,later,mention]);
    assert.equal(await folderCount('source'),String(messageCount));
    assert.equal(await folderCount('target'),'0');
    assert.equal(await groupCount(),String(messageCount));
   }
   await host.locator('.pena-native-rules-button').click();
   const dialog=page.locator('.pena-automation-overlay');
   await dialog.getByRole('button',{name:accept?'Подтвердить перенос':'Пропустить',exact:true}).click();
   await page.waitForFunction(()=>!document.querySelector('.pena-automation-tickets[aria-busy]'),null,{timeout:4000});
   await dialog.getByRole('button',{name:'Закрыть',exact:true}).click();
   assert.deepEqual(await pending(),[]);
   const current=accept?'target':'source',other=accept?'source':'target';
   await page.evaluate(()=>{folderProbe.render();folderProbe.counters();});
   assert.equal(await folderCount(current),'3');
   assert.equal(await folderCount(other),'0');
   assert.equal(await groupCount(),'3');
   assert.equal(await page.evaluate(()=>folderProbe.get('chat225').unreadCount),3);
   await page.evaluate(({mode,other})=>{
    localStorage.removeItem(folderProbe.rulesKey(mode));
    folderProbe.moveFolder(['chat225'],'folder:'+other,'counter-group');
   },{mode,other});
   await page.getByRole('alertdialog',{name:'Перенести вручную?'}).getByRole('button',{name:'Перенести',exact:true}).click();
   await page.evaluate(()=>{folderProbe.render();folderProbe.counters();});
   assert.equal(await folderCount(current),'0');
   assert.equal(await folderCount(other),'3');
   assert.equal(await groupCount(),'3');
  },mode);
 }
 for (const mode of ['chats','tasks']) await scenario(mode+' unique placement, counters, moves, search and persistence', async page => {
  const host=mode==='tasks'?'.task-host':'.recent-host';
  await page.evaluate(()=>{
   const p=folderProbe, items=p.items();
   p.segments([{id:'mine',title:'Моё'},{id:'other',title:'Другое'}]);
   for(const item of items){delete item.segmentId;if(item.type!=='folder')delete item.folderId;}
   items.find(x=>x.id==='folder:test').segmentId='mine';
   for(const [id,segmentId,folderId] of [['chat225','mine','folder:test'],['chat5','mine',''],['chat77','','']]){
    let item=items.find(x=>x.id===id);if(!item){item={id,title:'Диалог '+id.replace('chat','')};items.push(item);}
    if(segmentId)item.segmentId=segmentId;if(folderId)item.folderId=folderId;
   }
   p.save();p.group('');p.select('');p.render();p.apply();
  });
  const row=id=>page.locator(host+' .bx-im-list-recent-item__wrap[data-id="'+id+'"]');
  const unique=page.locator(host+' .pena-native-unique-filter');
	 const centering=await unique.evaluate(label=>{
	  const host=label.parentElement,control=label.querySelector('.pena-native-toggle-track').getBoundingClientRect();
	  const commands=host.querySelector('.pena-native-command-bar').getBoundingClientRect(),groups=host.querySelector('.pena-native-group-tabs').getBoundingClientRect();
	  return Math.abs((control.top+control.bottom)/2-(commands.bottom+groups.top)/2);
	 });
	 assert.ok(centering<1,`Unique toggle is displaced by ${centering}px`);
  assert.equal(await unique.locator('.pena-native-toggle-track').evaluate(el=>Math.round(el.getBoundingClientRect().width)),28,'The shipped CSS must render the toggle');
  for (const checked of [false,true]) {
   await unique.locator('input').evaluate((input,value)=>{input.checked=value;},checked);
   await page.waitForTimeout(150); // Let the 120 ms thumb transition reach its endpoint.
   const box=await unique.evaluate(label=>{
    const track=label.querySelector('.pena-native-toggle-track').getBoundingClientRect(),thumb=label.querySelector('.pena-native-toggle-thumb').getBoundingClientRect();
    return {left:thumb.left-track.left,right:track.right-thumb.right,top:thumb.top-track.top,bottom:track.bottom-thumb.bottom};
   });
   assert.equal(box.top,2);assert.equal(box.bottom,2);assert.equal(checked?box.right:box.left,2);assert.ok(box.left>=2&&box.right>=2);
  }
  await unique.locator('input').evaluate(input=>{input.checked=false;});
  await unique.click();
  await row('chat225').waitFor({state:'hidden'});await row('chat5').waitFor({state:'hidden'});await row('chat77').waitFor({state:'visible'});
  assert.match(await page.locator(host+' .pena-native-group-tab[data-native-segment-id=""]').textContent(),/Прочее/);
  assert.equal(await page.locator(host+' .pena-native-folder-tab[data-native-folder-id="folder:test"]').count(),0);
  await page.locator(host+' .pena-native-group-tab[data-native-segment-id="mine"]').click();
  await row('chat5').waitFor({state:'visible'});await row('chat225').waitFor({state:'hidden'});await row('chat77').waitFor({state:'hidden'});
  await page.locator(host+' .pena-native-folder-tab[data-native-folder-id="folder:test"]').click();
  await row('chat225').waitFor({state:'visible'});await row('chat5').waitFor({state:'hidden'});
  // Counters must agree on full render and the lightweight native update path.
  await page.evaluate(()=>{
   for(const item of folderProbe.items().filter(x=>x.type!=='folder'))folderProbe.seed({id:item.id,unreadCount:0,hasUnread:false,hasLater:false,hasMention:false,counterConfirmedAt:Date.now()});
   folderProbe.seed({id:'chat225',unreadCount:4,hasUnread:true,counterConfirmedAt:Date.now()});
   folderProbe.seed({id:'chat5',unreadCount:2,hasUnread:true,counterConfirmedAt:Date.now()});
   folderProbe.render();
  });
  const badge=selector=>page.locator(host+' '+selector+' .pena-native-tab-count').textContent();
  assert.equal(await badge('.pena-native-group-tab[data-native-segment-id="mine"]'),'6');
  assert.equal(await badge('.pena-native-folder-tab[data-native-folder-id=""]'),'2');
  assert.equal(await badge('.pena-native-folder-tab[data-native-folder-id="folder:test"]'),'4');
  await page.evaluate(()=>{folderProbe.seed({id:'chat225',unreadCount:7,hasUnread:true,counterConfirmedAt:Date.now()});folderProbe.counters();});
  assert.equal(await badge('.pena-native-group-tab[data-native-segment-id="mine"]'),'9');
  assert.equal(await badge('.pena-native-folder-tab[data-native-folder-id=""]'),'2');
  assert.equal(await badge('.pena-native-folder-tab[data-native-folder-id="folder:test"]'),'7');
  await page.screenshot({path:'tests/artifacts/unique-'+mode+'.png'});
  const otherMode=mode==='chats'?'tasks':'chats';
  assert.equal(await page.evaluate(mode=>folderProbe.getPrefs(mode).uniqueOnly,otherMode),false);
  await page.evaluate(()=>{window.savedUniqueUser=window.currentBitrixUserId;window.currentBitrixUserId='99999';});
  assert.equal(await page.evaluate(()=>folderProbe.getPrefs().uniqueOnly),false);
  await page.evaluate(()=>{window.currentBitrixUserId=window.savedUniqueUser;});
  await page.evaluate(()=>folderProbe.query('Диалог'));
  await row('chat77').waitFor({state:'visible'});
  await page.evaluate(()=>folderProbe.query(''));
  await row('chat77').waitFor({state:'hidden'});await row('chat225').waitFor({state:'visible'});
  const assignments=()=>page.evaluate(()=>folderProbe.items().map(x=>[x.id,x.folderId||'',x.segmentId||'']));
  const before=await assignments();await unique.click();assert.deepEqual(await assignments(),before);
  await page.locator(host+' .pena-native-group-tab[data-native-segment-id=""]').click();
  await row('chat225').waitFor({state:'visible'});await row('chat5').waitFor({state:'visible'});
  await unique.click();
  const confirm=page.getByRole('alertdialog',{name:'Перенести вручную?'}).getByRole('button',{name:'Перенести',exact:true});
  await page.evaluate(()=>folderProbe.moveGroup(['chat225'],''));
  await confirm.click();
  await page.evaluate(()=>{folderProbe.render();folderProbe.apply();});
  await row('chat225').waitFor({state:'visible'});
  await page.evaluate(()=>folderProbe.moveFolder(['chat225'],'folder:test','mine'));
  await confirm.click();
  await page.evaluate(()=>{folderProbe.render();folderProbe.apply();});
  await row('chat225').waitFor({state:'hidden'});
  await page.evaluate(()=>{folderProbe.removeFolder('folder:test');folderProbe.group('mine');folderProbe.render();folderProbe.apply();});
  await row('chat225').waitFor({state:'visible'});
  await page.evaluate(()=>{folderProbe.removeGroup('mine');folderProbe.group('');folderProbe.render();folderProbe.apply();});
  await row('chat225').waitFor({state:'visible'});await row('chat5').waitFor({state:'visible'});
  await page.evaluate(()=>{localStorage.setItem(folderProbe.uniqueKey(),'0');window.dispatchEvent(new StorageEvent('storage',{key:folderProbe.uniqueKey(),newValue:'0'}));});
  assert.equal(await unique.locator('input').isChecked(),false);
  await unique.click();
  const savedKey=await page.evaluate(()=>folderProbe.uniqueKey());assert.match(savedKey,/~\d+\.(chats|tasks)$/);
  await page.reload();await page.waitForFunction(()=>!!window.folderProbe);
  await unique.waitFor();assert.equal(await unique.locator('input').isChecked(),true);
 }, mode, true);
 for(const mode of ['chats','tasks']) await scenario(mode+' cold persisted reminder stays in unread list without a native dot',async page=>{
  await page.evaluate(()=>{
   const row=document.querySelector('.test-host:not([hidden]) [data-id="chat225"]');
   row.querySelectorAll('.bx-im-list-recent-item__counter_number,[class*="mention"]').forEach(node=>node.remove());
   folderProbe.seed({id:'chat225',hasLater:true,hasUnread:false,hasMention:false,unreadCount:0,counterFetchedAt:Date.now()-86400000,counterConfirmedAt:0});
   folderProbe.prefs({unreadOnly:true});folderProbe.invalidate();folderProbe.apply();
  });
  await page.waitForTimeout(160);
  assert.equal(await page.locator('.test-host:not([hidden]) [data-id="chat225"]').isVisible(),true);
  assert.equal(await page.evaluate(()=>folderProbe.get('chat225').hasLater),true);
  await page.evaluate(()=>{folderProbe.snapshot({CHAT:{},DIALOG:{},CHAT_UNREAD:[],DIALOG_UNREAD:[]});folderProbe.notifyData();folderProbe.apply();});
  await page.waitForFunction(()=>!folderProbe.get('chat225').hasLater);
  assert.equal(await page.locator('.test-host:not([hidden]) [data-id="chat225"]').isVisible(),false,'An explicit clear still removes the reminder from the filter');
 },mode,true);
 for(const mode of ['chats','tasks']) await scenario(mode+' all groups and aggregate folders can be renamed without changing membership',async page=>{
  const host=mode==='tasks'?'.task-host':'.recent-host';
  const group=page.locator(host+' .pena-native-group-tab[data-native-segment-id=""]');
  const folder=page.locator(host+' .pena-native-folder-tab[data-native-folder-id=""]');
  const before=await page.evaluate(()=>JSON.stringify(folderProbe.items()));
  const rename=async(target,text)=>{
   await target.click({button:'right'});
   await page.locator('.dialog-control-context-menu').getByRole('menuitem',{name:'Переименовать',exact:true}).click();
   await page.locator('.pena-native-confirm-input').fill(text);
   await page.locator('.pena-native-confirm').getByRole('button',{name:'Сохранить',exact:true}).click();
   await target.filter({hasText:text}).waitFor({state:'visible'});
  };
  await rename(group,'Обзор');await rename(folder,'Весь список');
  assert.match(await group.textContent(),/Обзор/);assert.match(await folder.textContent(),/Весь список/);
  await page.locator(host+' .pena-native-unique-filter').click();
  assert.match(await group.textContent(),/Прочее/);assert.match(await folder.textContent(),/Прочее/);
  await rename(group,'Входящие');await rename(folder,'Без папки');
  await page.locator(host+' .pena-native-unique-filter').click();
  assert.match(await group.textContent(),/Обзор/);assert.match(await folder.textContent(),/Весь список/);
  assert.equal(await page.evaluate(()=>JSON.stringify(folderProbe.items())),before);
  await page.evaluate(()=>{folderProbe.segments([{id:'rename-group',title:'Работа'}]);folderProbe.group('rename-group');folderProbe.render();});
  await folder.filter({hasText:'Все папки'}).waitFor();
  await rename(folder,'Все рабочие');
  await rename(page.locator(host+' .pena-native-group-tab[data-native-segment-id="rename-group"]'),'Проекты');
  await page.evaluate(()=>{folderProbe.group('');folderProbe.render();});
  await folder.filter({hasText:'Весь список'}).waitFor();
  await page.reload();await group.waitFor();assert.match(await group.textContent(),/Обзор/);assert.match(await folder.textContent(),/Весь список/);
  await page.locator(host+' .pena-native-unique-filter').click();assert.match(await group.textContent(),/Входящие/);assert.match(await folder.textContent(),/Без папки/);
  await group.click({button:'right'});assert.equal(await page.locator('.dialog-control-context-menu').getByRole('menuitem',{name:'Удалить группу',exact:true}).count(),0);
  await page.keyboard.press('Escape');
  await page.screenshot({path:'tests/artifacts/renamed-aggregate-'+mode+'.png'});
 },mode,true);
 await scenario('native counters without an anchor API follow the rendered mention in both directions',async page=>{
  const states=await page.evaluate(()=>{
   const p=folderProbe,row=document.querySelector('.recent-host [data-id="chat225"]'), id='chat225';
   row.querySelectorAll('.bx-im-list-recent-item__counter_number,[class*="mention"]').forEach(el=>el.remove());
   const store={state:{counters:{collection:{225:{chatId:225,counter:0,isMarkedAsUnread:false}}}},getters:{},subscribe:()=>()=>{}};
   window.BX.Messenger??={};window.BX.Messenger.v2={Application:{Core:{getStore:()=>store,getUserId:()=>window.BX.message('USER_ID')}}};
   const result=[];
   for(const visible of [false,true]){
    p.seed({id,hasMention:!visible,hasUnread:!visible,hasLater:false,unreadCount:0});
    if(visible){const marker=document.createElement('span');marker.className='bx-im-list-recent-item__mention';row.append(marker);}
    p.invalidate();const live=p.merge(id,p.cached(row));
    p.snapshot({CHAT:{225:0},DIALOG:{},CHAT_UNREAD:[],DIALOG_UNREAD:[]});
    result.push([live.hasMention,live.hasUnread,p.get(id).hasMention,p.get(id).hasUnread]);
   }
   return result;
  });
  assert.deepEqual(states,[[false,false,false,false],[true,true,true,true]]);
 });
 await scenario('an explicit server read clears the stale native count only for that dialog',async page=>{
  const result=await page.evaluate(async()=>{
   const p=folderProbe, listeners=new Set(), calls=[], collection={
    225:{chatId:225,counter:4,isMarkedAsUnread:false},
    226:{chatId:226,parentChatId:225,counter:2,isMarkedAsUnread:false},
    227:{chatId:227,counter:3,isMarkedAsUnread:false}
   };
   const emitCount=(chatId,counter)=>{
    collection[chatId].counter=counter;
    for(const fn of listeners)fn({type:'counters/setCounters',payload:{chatId,counter}});
   };
   let duringRead=null,ackId='chat225',boundary=500,ackCount=0,unreadMessages=[];
   const store={state:{counters:{collection}},getters:{
    'counters/getCounterByChatId':chatId=>collection[chatId]?.counter||0,
    'messages/getChatUnreadMessages':chatId=>unreadMessages.filter(message=>message.chatId===chatId),
    'chats/get':dialogId=>({chatId:Number(dialogId.replace('chat','')),lastMessageId:500}),
   },subscribe(fn){listeners.add(fn);return()=>listeners.delete(fn);},
    dispatch:async(type,data)=>{
     if(type!=='counters/setCounter')return;
     calls.push([data.chatId,data.counter]);emitCount(data.chatId,data.counter);
    }};
   window.BX.Messenger??={};window.BX.Messenger.v2={Application:{Core:{getStore:()=>store,getUserId:()=>BX.message('USER_ID')}}};
   const original=BX.rest.callMethod;
   BX.rest.callMethod=function(method,params,callback){
    if(!['im.dialog.read','im.recent.unread'].includes(method))return original.apply(this,arguments);
    if(method==='im.dialog.read')duringRead?.();
    callback({error:()=>null,data:()=>method==='im.dialog.read'?{dialogId:ackId,lastId:boundary,counter:ackCount}:true});
   };
   p.seed({id:'chat225',lastMessageId:500,unreadCount:4,hasUnread:true});
   const before=p.merge('chat225',null).unreadCount;
   duringRead=()=>emitCount(227,5);
   const read=await p.read('chat225'),after=p.merge('chat225',null).unreadCount;
   emitCount(225,4);duringRead=()=>{emitCount(225,7);emitCount(225,4);};
   await p.read('chat225');const afterNewMessage=p.merge('chat225',null).unreadCount;
   duringRead=null;ackId='chat227';const foreignRead=await p.read('chat225');
   ackId='chat225';boundary=499;await p.read('chat225');
   ackId=undefined;boundary=500;
   duringRead=()=>{unreadMessages=[{chatId:225,id:501}];};
   await p.read('chat225');const arrivedBeforeCount=p.merge('chat225',null).unreadCount;
   duringRead=null;await p.read('chat225');const outstandingAboveBoundary=p.merge('chat225',null).unreadCount;
   const callsBeforeLegacy=calls.length;
   ackCount=1;await p.read('chat225');const partial=p.merge('chat225',null).unreadCount;
   unreadMessages=[];ackCount=0;
   await p.read('chat225');const legacy=p.merge('chat225',null).unreadCount;
   return {before,read,after,afterNewMessage,foreignRead,arrivedBeforeCount,outstandingAboveBoundary,callsBeforeLegacy,partial,legacy,child:p.merge('chat226',null).unreadCount,other:p.merge('chat227',null).unreadCount,calls};
  });
  assert.deepEqual(result,{before:6,read:true,after:2,afterNewMessage:6,foreignRead:false,arrivedBeforeCount:6,outstandingAboveBoundary:6,callsBeforeLegacy:1,partial:3,legacy:2,child:2,other:5,calls:[[225,0],[225,1],[225,0]]});
 });
 for(const mode of ['chats','tasks']) for(const reminder of [false,true]) await scenario(mode+' Messenger v2 '+(reminder?'reminder':'unread and mention')+' repairs a saved zero and survives the legacy REST projection',async page=>{
  await page.evaluate(()=>folderProbe.apply());
  await page.waitForFunction(()=>{const s=__PENA_NATIVE_PREFETCH__.status();return s.loadedModes.length>0&&!s.originalActive&&!s.modeLoadPending;});
  await page.evaluate(reminder=>{
   const row=document.querySelector('.test-host:not([hidden]) [data-id="chat225"]');
   row.querySelectorAll('.bx-im-list-recent-item__counter_number,[class*="mention"]').forEach(el=>el.remove());
   const badge=document.createElement('div');badge.className='bx-im-list-recent-item__counter_number'+(reminder?' --no-counter':'');badge.textContent=reminder?'':'1';row.append(badge);
   if(!reminder){const marker=document.createElement('div');marker.className='bx-im-list-recent-item__mention';row.append(marker);}
   folderProbe.seed({id:'chat225',isTask:true,taskId:'225',hasUnread:false,hasLater:false,hasMention:false,unreadCount:0,counterFetchedAt:Date.now(),counterConfirmedAt:Date.now()});
   const listeners=new Set();
   const store=window.testCounterStore={state:{counters:{collection:{225:{chatId:225,counter:reminder?0:1,isMarkedAsUnread:reminder}}}},mention:!reminder,userId:window.BX.message('USER_ID'),getters:{},subscribe(fn){listeners.add(fn);return()=>listeners.delete(fn)},emit(type){listeners.forEach(fn=>fn({type}))},listeners};
   store.getters['chats/get']=id=>id==='chat225'?{chatId:225}:null;
   store.getters['messages/anchors/isChatHasAnchorsWithType']=(id,type)=>id===225&&type==='mention'&&store.mention;
   window.BX.Messenger??={};window.BX.Messenger.v2={Application:{Core:{getStore:()=>window.testCounterStore,getUserId:()=>window.testCounterStore.userId}},Const:{AnchorType:{mention:'mention'}}};
   folderProbe.notifyData();
  },reminder);
  const count=()=>page.locator('.test-host:not([hidden]) .pena-native-folder-tab[data-native-folder-id="folder:test"] .pena-native-tab-count').textContent();
  assert.equal(await count(),reminder?'0':'1','Only the native message count contributes to the folder number');
  await page.evaluate(()=>{folderProbe.snapshot({CHAT:{},DIALOG:{},CHAT_UNREAD:[],DIALOG_UNREAD:[]});folderProbe.notifyData();});
  assert.equal(await count(),reminder?'0':'1','An empty REST projection must preserve the native counter');
  assert.equal(await page.evaluate(()=>testCounterStore.listeners.size),1,'Only one native subscription');
  const reused = await page.evaluate(() => {
    const index = folderProbe.counterStates();
    testCounterStore.mention = !testCounterStore.mention;
    testCounterStore.emit('messages/anchors/set');
    return index === folderProbe.counterStates();
  });
  assert.equal(reused, true, 'An anchor change must reuse the native message-count index');
  await page.waitForFunction(()=>folderProbe.get('chat225').hasMention===testCounterStore.mention);
  assert.equal(await count(),reminder?'0':'1');
  // The row never mutates again: the model must update counters outside the DOM window too.
  await page.evaluate(()=>{testCounterStore.state.counters.collection[225]={chatId:225,counter:4,isMarkedAsUnread:false};testCounterStore.mention=false;testCounterStore.emit('counters/setCounters');});
  await page.waitForFunction(()=>folderProbe.get('chat225').unreadCount===4);
  assert.equal(await count(),'4');
  // The direct counter was explicitly cleared; the next page contains only a thread.
  await page.evaluate(()=>{
   delete testCounterStore.state.counters.collection[225];
   testCounterStore.listeners.forEach(fn=>fn({type:'counters/delete',payload:{chatId:225}}));
   testCounterStore.state.counters.collection[226]={chatId:226,parentChatId:225,counter:6,isMarkedAsUnread:false};
   testCounterStore.emit('counters/setCounters');
  });
  await page.waitForFunction(()=>folderProbe.get('chat225').unreadCount===6);
  assert.equal(await count(),'6');
  await page.evaluate(()=>{testCounterStore.state.counters.collection[226].counter=0;testCounterStore.emit('counters/setCounters');});
  await page.waitForFunction(()=>folderProbe.get('chat225').unreadCount===0);
  assert.equal(await count(),'0');
  await page.evaluate(()=>{testCounterStore.state.counters.collection[225]={chatId:225,counter:4,isMarkedAsUnread:false};testCounterStore.emit('counters/setCounters');});
  await page.waitForFunction(()=>folderProbe.get('chat225').unreadCount===4);
  // Vuex subscribers receive the mutation (delete), not the clearById action.
  await page.evaluate(()=>{delete testCounterStore.state.counters.collection[225];testCounterStore.emit('counters/delete');});
  await page.waitForFunction(()=>folderProbe.get('chat225').unreadCount===0&&!folderProbe.get('chat225').hasLater);
  assert.equal(await count(),'0','Native clear must beat the old rendered badge');
  await page.evaluate(()=>{testCounterStore.state.counters.collection[225]={chatId:225,counter:0,isMarkedAsUnread:true};testCounterStore.emit('counters/setCounters');});
  await page.waitForFunction(()=>folderProbe.get('chat225').hasLater);
  assert.equal(await count(),'0','A manual reminder alone has no unread messages');
  // Parent totals match Bitrix ItemCounters, without adding child reminders to a parent.
  await page.evaluate(()=>{testCounterStore.state.counters.collection[226]={chatId:226,parentChatId:225,counter:3,isMarkedAsUnread:false};testCounterStore.emit('counters/setCounters');});
  await page.waitForFunction(()=>folderProbe.get('chat225').unreadCount===3);
  assert.equal(await count(),'3');
  await page.evaluate(()=>{testCounterStore.userId='999999';folderProbe.seed({id:'chat225',hasUnread:false,hasLater:false,hasMention:false,unreadCount:0,counterConfirmedAt:Date.now()});folderProbe.notifyData();});
  assert.equal(await count(),'0','Another user cannot supply native counters');
  assert.equal(await page.evaluate(()=>testCounterStore.listeners.size),0,'Old user subscription removed');
 }, mode);
 for(const kind of ['health','traversal','prefetch']) await scenario('folder badge catches a native unread/mention update during '+kind,async page=>{
  await page.evaluate(()=>folderProbe.apply());
  await page.waitForFunction(()=>{
   const s=__PENA_NATIVE_PREFETCH__.status();return s.loadedModes.includes('chats')&&!s.originalActive&&!s.modeLoadPending;
  },undefined,{timeout:30000});
  await page.evaluate(()=>{
   const p=folderProbe,row=document.querySelector('.recent-host [data-id="chat225"]');
   row.querySelectorAll('.bx-im-list-recent-item__counter_number,[class*="mention"]').forEach(node=>node.remove());
   p.seed({id:'chat225',unreadCount:0,hasUnread:false,hasLater:false,hasMention:false,counterFetchedAt:Date.now(),counterConfirmedAt:Date.now()});
   p.notifyData();
  });
  await page.waitForTimeout(120);
  await page.evaluate(kind=>{
   folderProbe.busy(kind,true);
   const row=document.querySelector('.recent-host [data-id="chat225"]');
   const badge=document.createElement('span');badge.className='bx-im-list-recent-item__counter_number';badge.textContent='1';
   const mention=document.createElement('span');mention.className='bx-im-list-recent-item__counter_mention';mention.textContent='@';
   row.append(mention,badge);
  },kind);
  await page.waitForTimeout(220);
  await page.evaluate(kind=>folderProbe.busy(kind,false),kind);
  await page.waitForFunction(()=>{
   const folder=document.querySelector('.recent-host .pena-native-folder-tab[data-native-folder-id="folder:test"]');
   const meta=folderProbe.get('chat225');
   return meta.unreadCount===1&&meta.hasMention&&folder?.querySelector('.pena-native-tab-count')?.textContent==='1';
  },undefined,{timeout:2500});
  assert.equal(await page.locator('.recent-host [data-id="chat225"] .bx-im-list-recent-item__counter_number').textContent(),'1');
 });
 for(const newerRead of [false,true]) await scenario('pending counter '+(newerRead?'cannot undo a newer read':'resumes after returning to the visible window'),async page=>{
  await page.evaluate(()=>folderProbe.apply());
  await page.waitForFunction(()=>{
   const s=__PENA_NATIVE_PREFETCH__.status();return s.loadedModes.includes('chats')&&!s.originalActive&&!s.modeLoadPending;
  },undefined,{timeout:30000});
  await page.evaluate(newerRead=>{
   folderProbe.seed({id:'chat225',unreadCount:0,hasUnread:false,hasLater:false,hasMention:false,counterFetchedAt:Date.now(),counterConfirmedAt:Date.now()});
   folderProbe.notifyData();
   if(newerRead)folderProbe.busy('health',true);
   else {
    Object.defineProperty(document,'hidden',{configurable:true,get:()=>true});
    document.dispatchEvent(new Event('visibilitychange'));
   }
   const row=document.querySelector('.recent-host [data-id="chat225"]');
   row.querySelectorAll('.bx-im-list-recent-item__counter_number').forEach(node=>node.remove());
   const badge=document.createElement('span');badge.className='bx-im-list-recent-item__counter_number';badge.textContent='3';row.append(badge);
  },newerRead);
  await page.waitForTimeout(180);
  await page.evaluate(newerRead=>{
   if(newerRead)folderProbe.seed({id:'chat225',unreadCount:0,hasUnread:false,counterFetchedAt:Date.now(),counterConfirmedAt:Date.now()});
   if(newerRead)folderProbe.busy('health',false);
   else {
    Object.defineProperty(document,'hidden',{configurable:true,get:()=>false});
    document.dispatchEvent(new Event('visibilitychange'));
   }
  },newerRead);
  if(newerRead){await page.waitForTimeout(300);assert.equal(await page.evaluate(()=>folderProbe.get('chat225').unreadCount),0);}
  else await page.waitForFunction(()=>folderProbe.get('chat225').unreadCount===3,undefined,{timeout:2500});
 });
 await scenario('unmapped recycled row keeps its display baseline through repeated decoration cleanup', async page => {
  const result = await page.evaluate(() => {
   const p=folderProbe,row=document.querySelector('.recent-host [data-id="chat225"]');
   p.state(row,p.items().find(x=>x.id==='chat225'));
   row.setAttribute('data-id','chat987659');
   row.querySelector('.bx-im-chat-title__text').textContent='Unknown dialog';
   const filter={folderId:'test',ids:new Set(['chat225']),titles:new Set()};
   for(let i=0;i<3;i++) {
    p.filter(row,filter);p.view(row.parentElement,{restoreDisplay:false,forceShow:true});
   }
   const hidden=getComputedStyle(row).display;
   p.filter(row,null);
   return {hidden,display:getComputedStyle(row).display};
  });
  assert.equal(result.hidden,'none');assert.notEqual(result.display,'none');
 });
 await scenario('mention in title or message preview cannot create an unread badge',async page=>{
  const states=await page.evaluate(()=>{
   const row=document.createElement('div');
   row.className='bx-im-list-recent-item__wrap';row.dataset.id='chat225';
   row.innerHTML='<span class="bx-im-chat-title__text" title="Упоминания бренда">Упоминания бренда</span>'+
    '<div class="bx-im-list-recent-item__message_text"><span class="bx-im-mention">Дмитрий</span></div>';
   document.body.append(row);
   const status=()=>{folderProbe.invalidate();const meta=folderProbe.cached(row);return [meta.hasMention,meta.hasUnread];};
   const text=status(),marker=document.createElement('span');marker.className='bx-im-list-recent-item__mention';
   marker.innerHTML='<i class="bx-im-list-recent-item__mention-icon"></i>';row.append(marker);
   const unread=status();marker.style.display='none';const hidden=status();row.remove();
   return [text,unread,hidden];
  });
  assert.deepEqual(states,[[false,false],[true,true],[false,false]]);
 });
 await scenario('unchanged native read blocks an older counter response after the mutation queue drains',async page=>{
  const startedAt=await page.evaluate(()=>{
   const row=document.querySelector('.recent-host [data-id="chat225"]');
   row.querySelectorAll('.bx-im-list-recent-item__counter_number,.bx-im-list-recent-item__mention').forEach(el=>el.remove());
   const now=Date.now(),id='chat225';
   folderProbe.seed({id,unreadCount:0,hasUnread:false,hasLater:false,hasMention:false,counterFetchedAt:now-1000,counterConfirmedAt:now-1000});
   folderProbe.status(row.parentElement,[id],30);
   return now-500;
  });
  await page.waitForFunction(()=>!folderProbe.pendingStatus());
  const count=await page.evaluate(startedAt=>{
   folderProbe.snapshot({CHAT:{225:6},DIALOG:{},CHAT_UNREAD:[],DIALOG_UNREAD:[]},startedAt);
   return folderProbe.get('chat225').unreadCount;
  },startedAt);
  assert.equal(count,0);
 });
 for(const reminder of [false,true]) await scenario('confirmed '+(reminder?'reminder':'unread count')+' survives 45-second DOM fallback expiry',async page=>{
  const result=await page.evaluate(reminder=>{
   const p=folderProbe,id='chat225',at=Date.now()-60000;
   p.seed({id,unreadCount:reminder?0:7,hasUnread:!reminder,hasLater:reminder,hasMention:false,counterFetchedAt:at,counterConfirmedAt:at});
   return p.merge(id,{id,unreadCount:0,hasUnread:false,hasLater:false,hasMention:false,observedAt:Date.now()});
  },reminder);
  assert.equal(result.unreadCount,reminder?0:7);assert.equal(result.hasLater,reminder);
 });
 await scenario('native window capture preserves a reminder hidden behind a numeric badge',async page=>{
  const result=await page.evaluate(()=>{
   const p=folderProbe,row=document.querySelector('.recent-host [data-id="chat225"]'),id='chat225';
   const counter=row.querySelector('.bx-im-list-recent-item__counter_number')||row.appendChild(document.createElement('span'));
   counter.className='bx-im-list-recent-item__counter_number';counter.textContent='4';
   p.invalidate();
   const at=Date.now()-60000;
   p.seed({id,hasLater:true,hasUnread:true,unreadCount:4,counterFetchedAt:at,counterConfirmedAt:at});
   const target=new Map(),state={mode:'chats',seen:new Set(),orderById:new Map(),startedAt:Date.now()};
   p.capture(row.parentElement,target,state);
   return target.get(id);
  });
  assert.equal(result.unreadCount,4);assert.equal(result.hasLater,true);
 });
 await scenario('native status changes still update and clear confirmed counters and reminders',async page=>{
  await page.evaluate(()=>folderProbe.apply());
  await page.waitForFunction(()=>{
   const s=__PENA_NATIVE_PREFETCH__.status();return s.loadedModes.includes('chats')&&!s.originalActive&&!s.modeLoadPending;
  },undefined,{timeout:30000});
  await page.evaluate(()=>{
   const p=folderProbe,id='chat225',at=Date.now()-60000;
   p.seed({id,hasLater:true,hasUnread:true,unreadCount:3,counterFetchedAt:at,counterConfirmedAt:at});
   p.prefs({unreadOnly:true});p.apply();
  });
  for(const [count,reminder] of [[6,true],[0,true],[0,false],[2,false]]) {
   await page.evaluate(({count,reminder})=>{
    const row=document.querySelector('.recent-host [data-id="chat225"]');
    row.querySelectorAll('.bx-im-list-recent-item__counter_number').forEach(node=>node.remove());
    if(count||reminder) {
     const counter=document.createElement('span');
     counter.className='bx-im-list-recent-item__counter_number'+(!count?' --no-counter':'');
     counter.textContent=count?String(count):'';row.append(counter);
    }
    folderProbe.status(row.parentElement,['chat225'],30);
   },{count,reminder});
   await page.waitForFunction(({count,reminder})=>{
    const meta=folderProbe.get('chat225');return meta.unreadCount===count&&meta.hasLater===reminder;
   },{count,reminder},{timeout:5000});
   await page.waitForFunction(expected=>{
    const row=document.querySelector('.recent-host [data-id="chat225"]');return (getComputedStyle(row).display!=='none')===expected;
   },!!(count||reminder),{timeout:5000});
  }
  for(const count of [0,8]) {
   await page.evaluate(count=>{
    folderProbe.seed({id:'chat225',unreadCount:count,hasUnread:count>0,hasLater:false,counterFetchedAt:Date.now(),counterConfirmedAt:Date.now()});
    folderProbe.notifyData();
   },count);
   await page.waitForFunction(expected=>{
    const row=document.querySelector('.recent-host [data-id="chat225"]');return (getComputedStyle(row).display!=='none')===expected;
   },count>0,{timeout:5000});
  }
 });
 await scenario('replacing native search while a folder is active does not permanently hide other dialogs', async page => {
  const result = await page.evaluate(() => {
   const p=folderProbe, row=document.querySelector('.recent-host [data-id="chat5"]');
   p.apply(); const hidden=getComputedStyle(row).display;
   const input=document.querySelector('.recent-host input[type="search"]'), next=input.cloneNode(true);
   input.replaceWith(next); p.prepare(next); p.select(''); p.apply();
   return {hidden,display:getComputedStyle(row).display,original:row.dataset.penaNativeOriginalDisplay};
  });
  assert.equal(result.hidden,'none');
  assert.notEqual(result.display,'none',JSON.stringify(result));
  await page.waitForTimeout(250);
  assert.equal(await page.locator('.recent-host [data-id="chat5"]').isVisible(),true);
 });
 await scenario('recycled rows keep the new folder filter through decoration in the same frame', async page => {
  const result=await page.evaluate(() => {
   const p=folderProbe, row=document.querySelector('.recent-host [data-id="chat225"]');
   const old=p.items().find(x=>x.id==='chat225'), next=p.items().find(x=>x.id==='chat5');
   p.state(row,old); row.setAttribute('data-id','chat5');
   p.filter(row,{folderId:'isolated',ids:new Set(['chat999999']),titles:new Set()});
   const before=getComputedStyle(row).display;
   p.state(row,next);
   return {before,after:getComputedStyle(row).display,filter:row.dataset.penaNativeFilterDisplay};
  });
  assert.equal(result.before,'none'); assert.equal(result.after,'none',JSON.stringify(result));
  assert.equal(result.filter,'none');
 });
 await scenario('old decoration identity cannot put an unknown recycled task in the previous folder', async page => {
  const result=await page.evaluate(() => {
   const p=folderProbe,row=document.querySelector('.recent-host [data-id="chat225"]');
   p.state(row,p.items().find(x=>x.id==='chat225'));
   row.setAttribute('data-id','chat987654');
   row.querySelector('.bx-im-chat-title__text').textContent='New unrelated task';
   return {keys:p.keys(row),matches:p.matches(row,{id:'chat987654'}, {folderId:'test',ids:new Set(['chat225']),titles:new Set()}),item:p.item(row)?.id||null};
  });
  assert.deepEqual(result.keys,['chat987654']); assert.equal(result.matches,false); assert.equal(result.item,null);
 });
 await scenario('same-title tasks keep independent identities across native row recycling', async page => {
  const result = await page.evaluate(() => {
   const p = folderProbe, title = 'Series · Main';
   const items = ['10','11','12'].map(n => ({id:'chat'+n,taskId:'70'+n,title}));
   const row = document.createElement('div');
   row.innerHTML = '<span class="bx-im-chat-title__text"></span><span class="message-preview"><a href="/tasks/task/view/7012/">reference</a></span>';
   row.firstChild.textContent = title;
   row.dataset.taskId = '7010';
   const ownTask = p.taskMeta(row)?.taskId;
   delete row.dataset.taskId;
   const previewOnly = p.taskMeta(row);
   items[0].dialogId=items[2].id;
   const exact = items.map(item => {row.dataset.id=item.id;return p.item(row,items)?.id;});
   row.dataset.id = 'chat999';
   const filter = {folderId:'test',ids:new Set(['chat10']),titles:new Set([title.toLowerCase()])};
   const foreign = p.item(row,[items[0]])?.id || null;
   const visible = p.matches(row,{id:'chat999'},filter);
   delete row.dataset.id;
   row.dataset.penaNativeDialogId = 'chat10';
   return {ownTask,previewOnly,exact,foreign,visible,ambiguous:p.item(row,items)?.id || null,
    active:p.byTitle(title,items), reversed:p.byTitle(title,[...items].reverse()), unique:p.byTitle(title,[items[0]])};
  });
  assert.deepEqual(result,{ownTask:'7010',previewOnly:null,exact:['chat10','chat11','chat12'],foreign:null,
   visible:false,ambiguous:null,active:'',reversed:'',unique:'chat10'});
 });
 await scenario('DOM metadata cache follows the current dialog identity instead of the recycled node', async page => {
  const result=await page.evaluate(() => {
   const p=folderProbe,row=document.querySelector('.recent-host [data-id="chat225"]');
   const before=p.cached(row); row.setAttribute('data-id','chat987655');
   const after=p.cached(row);
   return {before:before.id,after:after.id};
  });
  assert.equal(result.before,'chat225'); assert.equal(result.after,'chat987655');
 });
 await scenario('cached row index cannot rename or transfer metadata to the previous task', async page => {
  const result=await page.evaluate(() => {
   const p=folderProbe,row=document.querySelector('.recent-host [data-id="chat225"]');
   const item={...p.items().find(x=>x.id==='chat225')}, index=p.index();
   row.setAttribute('data-id','chat987656');
   row.querySelector('.bx-im-chat-title__text').textContent='Unrelated recycled title';
   const live=p.live(item,index); p.syncTitle(item,index);
   return {liveId:live?.id||null,title:item.title};
  });
  assert.notEqual(result.liveId,'chat987656'); assert.notEqual(result.title,'Unrelated recycled title');
 });
} finally {
 await browser.close(); await server.close();
 report.status=report.phases.every(p=>p.status==='PASS')?'PASS':'FAIL';
 mkdirSync('tests/artifacts',{recursive:true});
 writeFileSync(process.env.PENA_FOLDER_REPORT || 'tests/artifacts/native-folder-visibility-regression.json',JSON.stringify(report,null,2)+'\n');
 for(const phase of report.phases) console.log(phase.status+' '+phase.name+(phase.error?'\n'+phase.error:''));
}
assert.equal(report.status,'PASS');
await import('./messenger-thread-counters-regression.mjs');
// Folder automation is part of the same folder contract and focused release gate.
await import('./folder-automation-regression.mjs');

// Removing the personal todo UI must preserve Rules and legacy running timers.
await import('./todo-panel-regression.mjs');
