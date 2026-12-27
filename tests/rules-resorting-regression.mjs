import assert from 'node:assert/strict';
import {readFileSync,mkdirSync,writeFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {runInNewContext} from 'node:vm';
const model=createRequire(import.meta.url)('../extension/native-catalog.js');
const source=readFileSync('extension/injected.js','utf8');
const results=[];
const titleRule={id:'title',name:'Alpha',enabled:true,folderId:'folder:b',match:'all',conditions:[{field:'title',op:'contains',value:'Alpha'}]};
function fixture(mode='tasks'){
 const storage=new Map(),metas=new Map(),scope='resort.invalid~7',key=`pena.automation.v1.${scope}.${mode}`;
 const items=[{id:'folder:a',type:'folder',segmentId:'group:a'},{id:'folder:b',type:'folder',segmentId:'group:b'},{id:'chat1',taskId:'1',title:'Alpha',folderId:'folder:a'}];
 metas.set('chat1',{id:'chat1',taskId:'1',displayTitle:'Alpha',automationFacts:{title:'Alpha',responsibleId:'7'}});
 let enabled=true,quota=false,placementSaved=true;
 const context={window:{__PENA_NATIVE_CATALOG__:model},localStorage:{getItem:k=>storage.get(k)||null,setItem:(k,v)=>{if(quota&&k.endsWith('.review'))throw new Error('QuotaExceededError');storage.set(k,v);},removeItem:k=>storage.delete(k)},
  document:{hidden:false,dispatchEvent(){},querySelectorAll:()=>[]},navigator:{onLine:true},Event:class{},setTimeout:()=>1,clearTimeout(){},
  _getDialogTimeIdentityScopeKey:()=>scope,_pMode:()=>mode,_getDialogRecentMeta:id=>metas.get(id),_isPenaExtensionEnabled:()=>enabled,
  _getDialogRecentUniqueMeta:()=>[...metas.values()],_dialogRecentMeta:metas,_setDialogRecentMeta:(target,meta)=>target.set(meta.id,meta),_scheduleDialogRecentCacheWrite(){},
  _isDialogControlFolder:item=>item.type==='folder',_isDialogControlItemUnavailable:item=>!!item.unavailable,_dialogControlDataRevision:0,_getDialogControlItemsForMode:()=>items,_saveDialogControlItemsForMode:()=>placementSaved};
 const at=source.indexOf('\tlet _dialogAutomationTimer = null;'),end=source.indexOf('\tfunction _openDialogAutomation(',at);
 runInNewContext(source.slice(at,end)+'\nthis.api={apply:_applyDialogAutomation,tickets:_dialogAutomationTickets,exclude:_excludeDialogAutomationTransfers,dirty:_dialogAutomationDirtyTasks};',context);
 const config=(auto=false,rules=[titleRule])=>storage.set(key,JSON.stringify({version:1,rules,excludedIds:[],autoAcceptTransfers:auto}));config();
 return {items,item:items[2],metas,storage,key,scope,config,quota:value=>quota=value,placementSaved:value=>placementSaved=value,enabled:value=>enabled=value,api:context.api,apply:()=>context.api.apply(mode,items),tickets:()=>context.api.tickets(mode)};
}
function check(name,run){try{run();results.push({name,passed:true});console.log('PASS '+name);}catch(error){results.push({name,passed:false,error:error.stack});console.error('FAIL '+name+'\n'+error.stack);}}
const outside={createdBy:'18',responsibleId:'42',accomplices:[],auditors:[],status:'5',title:'Alpha'};
const doneRule={...titleRule,conditions:[{field:'status',op:'eq',value:'5'}]};
check('Four roles, expanded user cards and malformed participant lists',()=>{
 const role=task=>model.taskParticipation(model.taskAutomationSnapshot(task),'7');
 assert.equal(role(outside),false);
 for(const patch of [{createdBy:'0007'},{responsibleId:7},{auditors:[{ID:'007'}]},{accomplices:[7]}])assert.equal(role({...outside,...patch}),true);
 assert.equal(role({creator:{id:7}}),true);
 assert.equal(role({responsible:{ID:7}}),true);
 assert.equal(role({auditorsData:{7:{id:7}}}),true);
 assert.equal(role({CREATED_BY:18,RESPONSIBLE_ID:42,accomplicesData:{},auditorsData:[]}),false);
 for(const key of ['responsibleId','createdBy','auditors','accomplices']){
  const task={...outside};delete task[key];assert.equal(role(task),null);
  for(const value of [null,'',{},[{name:'Unknown'}],0])assert.equal(role({...task,[key]:value}),null);
 }
});
check('A completed task needs confirmed participation even with auto, a root item or a first assignment',()=>{
 for(const auto of [false,true])for(const folderId of ['', 'folder:a'])for(const awaitingFirstRule of [false,true]){
  for(const facts of [outside,{status:'5'},{status:' 5 '},{status:'５'}, {status:5},{...outside,auditors:null},{...outside,accomplices:[null]}]){
   const f=fixture();f.config(auto,[doneRule]);Object.assign(f.item,{folderId,awaitingFirstRule});
   f.metas.get('chat1').automationFacts=facts;assert.equal(f.apply(),0);
   assert.equal(f.item.folderId,folderId);assert.equal(f.tickets().length,0);
   assert.ok(!JSON.parse(f.storage.get(f.key+'.review')).records.chat1?.participation?.notice);
  }
 }
});
check('Losing one role is not removal; only loss of the last role withdraws a live ticket',()=>{
 const f=fixture(),meta=f.metas.get('chat1');f.config(false,[doneRule]);
 for(const role of [{createdBy:7},{responsibleId:7},{accomplices:['7']},{auditors:[7]}]){
  meta.automationFacts={...outside,...role};f.apply();assert.equal(f.tickets().length,1);
 }
 f.config(true,[doneRule]);meta.automationFacts={...outside,auditors:[{}]};assert.equal(f.apply(),0);
 const state=()=>JSON.parse(f.storage.get(f.key+'.review')).records.chat1.participation;
 assert.ok(!state().notice);assert.equal(f.tickets().length,0);
 meta.automationFacts=outside;assert.equal(f.apply(),0);assert.ok(state().notice);
 const notice=state().notice;f.apply();assert.equal(state().notice,notice);
 meta.automationFacts={title:'Alpha',status:'3'};f.config(true,[titleRule]);assert.equal(f.apply(),0);
 meta.automationFacts={...outside,createdBy:7};assert.equal(f.apply(),1);assert.ok(!state().notice);
});
check('A stale view cannot restore participation, move a removed user or clear the notice',()=>{
 const f=fixture(),meta=f.metas.get('chat1'),now=Date.now();
 const participation=()=>JSON.parse(f.storage.get(f.key+'.review')).records.chat1.participation;
 f.config(false,[doneRule]);meta.automationFacts={...outside,createdBy:7};meta.taskCatalogFetchedAt=now-300;
 f.apply();assert.equal(f.tickets().length,1);
 meta.automationFacts=outside;meta.taskCatalogFetchedAt=now-200;
 assert.equal(f.tickets().length,0);
 f.apply();const notice=participation().notice;assert.ok(notice);
 f.config(true,[doneRule]);meta.automationFacts={...outside,auditors:['7']};
 for(const at of [now-300,undefined]){
  meta.taskCatalogFetchedAt=at;assert.equal(f.apply(),0);assert.equal(participation().notice,notice);
  assert.equal(f.tickets().length,0);assert.equal(f.item.folderId,'folder:a');
 }
 meta.taskCatalogFetchedAt=now;assert.equal(f.apply(),1);assert.equal(participation().member,true);assert.ok(!participation().notice);
});
check('Repeated confirmations still fence an older result from another tab in both directions',()=>{
 for(const initial of [true,false]){
  const f=fixture(),meta=f.metas.get('chat1'),now=Date.now();
  const member={...outside,createdBy:7},state=()=>JSON.parse(f.storage.get(f.key+'.review')).records.chat1.participation;
  f.config(false,[doneRule]);meta.automationFacts=member;meta.taskCatalogFetchedAt=now-40000;f.apply();
  if(!initial){meta.automationFacts=outside;meta.taskCatalogFetchedAt=now-30000;f.apply();}
  const notice=state().notice;
  meta.taskCatalogFetchedAt=now-10000;f.apply();
  assert.equal(state().at,now-10000);
  f.config(true,[doneRule]);meta.automationFacts=initial?outside:member;meta.taskCatalogFetchedAt=now-20000;
  assert.equal(f.apply(),0);assert.equal(state().member,initial);assert.equal(state().notice,notice);
  assert.equal(f.item.folderId,'folder:a');assert.equal(f.tickets().length,0);
 }
});
check('Reusing the same chat for a different task cannot manufacture a loss of role',()=>{
 const f=fixture(),meta=f.metas.get('chat1');
 f.apply();assert.equal(f.tickets().length,1);
 meta.taskId='2';meta.automationFacts=outside;f.config(true);assert.equal(f.apply(),0);
 assert.equal(f.tickets().length,0);f.item.taskId='2';assert.equal(f.apply(),0);
 const member=JSON.parse(f.storage.get(f.key+'.review')).records.chat1.participation;
 assert.equal(member.taskId,'2');assert.equal(member.member,false);assert.ok(!member.notice);
});
check('Outsiders cannot match a title rule but normal chat sorting is unchanged',()=>{
 for(const mode of ['tasks','chats']){
  const f=fixture(mode);f.metas.get('chat1').automationFacts={...outside,status:'3'};
  f.config(true);assert.equal(f.apply(),mode==='chats'?1:0);
 }
});
check('Manual mode creates a proposal; enabling auto accepts it once and updates group',()=>{
 const f=fixture();assert.equal(f.apply(),0);assert.equal(f.tickets().length,1);assert.equal(f.item.folderId,'folder:a');
 f.config(true);assert.equal(f.apply(),1);assert.equal(f.item.folderId,'folder:b');assert.equal(f.item.segmentId,'group:b');assert.equal(f.tickets().length,0);assert.equal(f.apply(),0);
});
for(const mode of ['tasks','chats']){
 check(mode+': a legacy first-match flag cannot bypass review or a skip in a folder',()=>{
  const f=fixture(mode);f.item.awaitingFirstRule=true;f.config(false,[]);assert.equal(f.apply(),0);
  f.config();assert.equal(f.apply(),0);assert.equal(f.tickets().length,1);
  const state=JSON.parse(f.storage.get(f.key+'.review')),record=state.records.chat1;
  record.dismissedSig=record.ticket.signature;record.ticket=null;
  f.storage.set(f.key+'.review',JSON.stringify(state));
  for(const auto of [false,true]){
   f.config(auto);assert.equal(f.apply(),0);assert.equal(f.tickets().length,0);assert.equal(f.item.folderId,'folder:a');
  }
 });
 check(mode+': a previously handled unfiled dialog stays protected despite a legacy flag',()=>{
  const f=fixture(mode);Object.assign(f.item,{folderId:'',automationHandled:true,awaitingFirstRule:true});
  assert.equal(f.apply(),0);assert.equal(f.item.folderId,'');
  assert.equal(f.tickets().length,1);
  assert.equal(f.apply(),0);
 });
}
check('A withdrawn proposal cannot remove a dialog from its unrelated current folder',()=>{
 for (const skip of [false,true]) {
  const f=fixture();f.apply();
  const journal=JSON.parse(f.storage.get(f.key+'.review'));
  if(skip){const record=journal.records.chat1;record.dismissedSig=record.ticket.signature;record.ticket=null;f.storage.set(f.key+'.review',JSON.stringify(journal));}
  f.metas.get('chat1').automationFacts.title='Beta';
  for(const auto of [false,true,true]){
   f.config(auto);assert.equal(f.apply(),0);assert.equal(f.item.folderId,'folder:a');assert.equal(f.tickets().length,0);
  }
  const state=JSON.parse(f.storage.get(f.key+'.review'));state.records.chat1.proposeRemoval=true;
  f.storage.set(f.key+'.review',JSON.stringify(state));assert.equal(f.apply(),0);assert.equal(f.item.folderId,'folder:a');
 }
});
check('Skipping completion survives a change of owner in a lower-priority rule',()=>{
 const f=fixture(),done={...titleRule,id:'done',conditions:[{field:'status',op:'eq',value:'5'}]};
 const owner={...titleRule,id:'owner',folderId:'folder:a',conditions:[{field:'responsibleId',op:'eq',value:'8'}]};
 f.metas.get('chat1').automationFacts.status='5';f.config(false,[done,owner]);f.apply();
 const journal=JSON.parse(f.storage.get(f.key+'.review')),record=journal.records.chat1;
 record.dismissedSig=record.ticket.signature;record.ticket=null;f.storage.set(f.key+'.review',JSON.stringify(journal));
 f.metas.get('chat1').automationFacts.responsibleId='8';f.config(true,[done,owner]);
 assert.equal(f.apply(),0);assert.equal(f.item.folderId,'folder:a');assert.equal(f.tickets().length,0);
});
check('A damaged entry cannot hide another proposal, including while the journal is read-only',()=>{
 const f=fixture();f.apply();
 const key=f.key+'.review',journal=JSON.parse(f.storage.get(key));
 journal.records.chat999=null;f.storage.set(key,JSON.stringify(journal));f.quota(true);
 assert.equal(f.tickets().length,1);assert.equal(f.apply(),0);assert.equal(f.tickets().length,1);
 f.quota(false);
 for(const invalid of ['broken', null, [], 4]){
  journal.records.chat1=invalid;f.storage.set(key,JSON.stringify(journal));f.apply();
  assert.equal(f.tickets().length,1);assert.equal(f.tickets()[0][0],'chat1');
 }
});
check('Disabling auto restores confirmation for subsequent changes',()=>{
 const f=fixture();f.config(true);f.apply();f.config(false,[{...titleRule,folderId:'folder:a'}]);assert.equal(f.apply(),0);assert.equal(f.item.folderId,'folder:b');assert.equal(f.tickets().length,1);
});
check('Editing an unrelated rule cannot silently accept an already skipped move',()=>{
 const f=fixture(),done={...titleRule,id:'done',conditions:[{field:'status',op:'eq',value:'5'}]};
 const owner={...titleRule,id:'owner',folderId:'folder:a',conditions:[{field:'responsibleId',op:'eq',value:'8'}]};
 f.metas.get('chat1').automationFacts.status='5';f.config(false,[done]);f.apply();
 const journal=JSON.parse(f.storage.get(f.key+'.review')),record=journal.records.chat1;
 record.dismissedSig=record.ticket.signature;record.ticket=null;f.storage.set(f.key+'.review',JSON.stringify(journal));
 for(const rules of [[done,owner],[{...owner,enabled:false},done],[done]]){
  f.config(true,rules);assert.equal(f.apply(),0);assert.equal(f.item.folderId,'folder:a');assert.equal(f.tickets().length,0);
 }
 // A genuine change to the winning rule can propose a new move.
 const edited={...done,conditions:[{field:'title',op:'eq',value:'Alpha'}]};
 f.config(true,[edited]);assert.equal(f.apply(),1);assert.equal(f.item.folderId,'folder:b');
});
check('Auto cannot move excluded dialogs, even after facts or priority changes',()=>{
 const f=fixture();f.apply();assert.equal(f.tickets().length,1);f.enabled(false);f.api.exclude('tasks',['chat1','folder:a','unknown']);
 assert.deepEqual(JSON.parse(f.storage.get(f.key+'.locks')),['chat1']);assert.equal(f.tickets().length,0);
 f.enabled(true);f.config(true);assert.equal(f.apply(),0);assert.equal(f.item.folderId,'folder:a');f.metas.get('chat1').automationFacts.title='Alpha changed';assert.equal(f.apply(),0);
 // Explicit manual moves remain legal; the next rule pass preserves them.
 f.item.folderId='manual';assert.equal(f.apply(),0);assert.equal(f.item.folderId,'manual');
});
check('One-time dismissal survives auto enable; changing actual conditions permits the next move',()=>{
 const f=fixture();f.apply();const state=JSON.parse(f.storage.get(f.key+'.review'));state.records.chat1.dismissedSig=state.records.chat1.ticket.signature;state.records.chat1.ticket=null;f.storage.set(f.key+'.review',JSON.stringify(state));
 f.config(true);assert.equal(f.apply(),0);assert.equal(f.item.folderId,'folder:a');f.metas.get('chat1').automationFacts.title='Alpha changed';assert.equal(f.apply(),1);
});
for(const mode of ['chats','tasks'])check(mode+': loading gaps preserve a skip in both manual and automatic modes',()=>{
 const f=fixture(mode);f.apply();
 const key=f.key+'.review',journal=JSON.parse(f.storage.get(key)),row=journal.records.chat1;
 row.dismissedSig=row.ticket.signature;row.ticket=null;f.storage.set(key,JSON.stringify(journal));
 const saved=f.metas.get('chat1');
 for(const auto of [false,true]){
  f.config(auto);
  f.metas.delete('chat1');f.apply();f.metas.set('chat1',saved);
  f.item.unavailable=true;f.apply();delete f.item.unavailable;
  f.api.apply(mode,[]);f.apply();
  assert.ok(JSON.parse(f.storage.get(key)).records.chat1.dismissedSig);
  assert.equal(f.tickets().length,0);assert.equal(f.item.folderId,'folder:a');
 }
 f.metas.get('chat1').automationFacts.title='Alpha updated';f.apply();assert.equal(f.item.folderId,'folder:b');
});
check('Imported task title needs a confirmed task identity before a move',()=>{
 const f=fixture();f.item.importAwaitingSource=true;f.config(true);
 const meta=f.metas.get('chat1');delete meta.taskId;
 for(const patch of [{isTask:null},{isTask:false,taskId:'1'},{isTask:true,taskId:'2'}]){
  Object.assign(meta,patch);assert.equal(f.apply(),0);assert.equal(f.item.folderId,'folder:a');
 }
 meta.taskId='1';assert.equal(f.apply(),1);assert.equal(f.item.folderId,'folder:b');
});
check('Pending higher-priority condition and dirty task data suspend auto acceptance',()=>{
 const f=fixture(),owner={...titleRule,id:'owner',conditions:[{field:'responsibleId',op:'eq',value:'8'}]};
 delete f.metas.get('chat1').automationFacts.responsibleId;f.config(true,[owner,titleRule]);assert.equal(f.apply(),0);assert.equal(f.tickets().length,0);
 f.metas.get('chat1').automationFacts.responsibleId='7';f.api.dirty.set(f.scope+':1',true);assert.equal(f.apply(),0);assert.equal(f.item.folderId,'folder:a');f.api.dirty.clear();assert.equal(f.apply(),1);
});
check('Hydrating a label and canonical ID cannot reopen a dismissed move, including legacy journals',()=>{
 const f=fixture(),owner={...titleRule,conditions:[{field:'responsibleId',op:'eq',value:'7'}]};f.config(false,[owner]);f.apply();
 const state=JSON.parse(f.storage.get(f.key+'.review'));state.records.chat1.dismissedSig=state.records.chat1.ticket.signature;state.records.chat1.ticket=null;
 // Journal format written by the previous release contains complete conditions.
 state.rulesSig=JSON.stringify([{id:owner.id,enabled:true,folderId:owner.folderId,match:owner.match,conditions:owner.conditions}]);
 f.storage.set(f.key+'.review',JSON.stringify(state));
 f.config(true,[{...owner,conditions:[{field:'responsibleId',op:'eq',value:' 007 ',label:'Анна Иванова',required:false}]}]);
 assert.equal(f.apply(),0);assert.equal(f.item.folderId,'folder:a');assert.equal(f.tickets().length,0);
});
check('Legacy skipped person facts survive scalar and member-order changes from REST',()=>{
 const f=fixture(),owner={...titleRule,conditions:[{field:'responsibleId',op:'eq',value:'7'},{field:'accomplices',op:'eq',value:'8'}]};
 f.metas.get('chat1').automationFacts.accomplices=['8','9'];f.config(false,[owner]);f.apply();
 const state=JSON.parse(f.storage.get(f.key+'.review')),record=state.records.chat1;
 const oldFacts=JSON.stringify({responsibleId:'7',accomplices:['8','9']});record.factsSig=oldFacts;
 const signature=JSON.parse(record.ticket.signature);signature[0]=oldFacts;record.dismissedSig=JSON.stringify(signature);record.ticket=null;
 state.factsOrderVersion=1;f.storage.set(f.key+'.review',JSON.stringify(state));
 f.metas.get('chat1').automationFacts.responsibleId={ID:7};f.metas.get('chat1').automationFacts.accomplices=[9,{id:8},'08'];
 f.config(true,[owner]);assert.equal(f.apply(),0);assert.equal(f.item.folderId,'folder:a');assert.equal(f.tickets().length,0);
});
check('A dialog that stops matching is removed from its folder only under auto acceptance',()=>{
 const f=fixture();f.config(true);f.apply();f.config(false);f.metas.get('chat1').automationFacts.title='Beta';assert.equal(f.apply(),0);assert.equal(f.tickets()[0][1].ticket.to,'');
 f.config(true);assert.equal(f.apply(),1);assert.equal(f.item.folderId,'');assert.equal(f.tickets().length,0);assert.equal(f.apply(),0);
});
check('Concurrent status and unrelated rule changes preserve a previously applied destination',()=>{
 const f=fixture(),done={...titleRule,id:'done',conditions:[{field:'status',op:'eq',value:'5'}]};
 const unrelated={...titleRule,id:'elsewhere',folderId:'folder:a',conditions:[{field:'responsibleId',op:'eq',value:'999'}]};
 const facts=f.metas.get('chat1').automationFacts;
 Object.assign(facts,{status:'5',responsibleId:'7'});
 f.config(true,[done]);assert.equal(f.apply(),1);assert.equal(f.item.folderId,'folder:b');
 facts.status='3';f.config(false,[done,unrelated]);assert.equal(f.apply(),0);
 const tickets=f.tickets();assert.equal(tickets.length,1);assert.equal(tickets[0][1].ticket.to,'');
});
check('An unrelated rule edit preserves pending and skipped removals, until a real destination wins',()=>{
 for(const skip of [false,true]){
  const f=fixture(),other={...titleRule,id:'other',folderId:'folder:a',conditions:[{field:'responsibleId',op:'eq',value:'8'}]};
  f.metas.get('chat1').automationFacts.createdBy='7';
  f.config(true);f.apply();f.config(false);f.metas.get('chat1').automationFacts.title='Beta';f.apply();
  const state=JSON.parse(f.storage.get(f.key+'.review')),record=state.records.chat1;
  assert.equal(record.ticket.to,'');
  if(skip){record.dismissedSig=record.ticket.signature;record.ticket=null;f.storage.set(f.key+'.review',JSON.stringify(state));}
  for(const rules of [[titleRule,other],[titleRule],[titleRule,other]]){
   f.config(skip,rules);assert.equal(f.apply(),0);assert.equal(f.item.folderId,'folder:b');
   assert.equal(f.tickets().length,skip?0:1);
   if(skip)assert.ok(JSON.parse(f.storage.get(f.key+'.review')).records.chat1.dismissedSig);
  }
  f.metas.get('chat1').automationFacts.responsibleId='8';f.config(true,[titleRule,other]);
  assert.equal(f.apply(),1);assert.equal(f.item.folderId,'folder:a');
 }
});
check('A damaged legacy record cannot open another dialog’s skipped transfer',()=>{
 const f=fixture();f.apply();const state=JSON.parse(f.storage.get(f.key+'.review')),record=state.records.chat1;
 record.dismissedSig=record.ticket.signature;record.ticket=null;
 state.factsOrderVersion=1;state.records.broken={factsSig:'invalid'};
 f.storage.set(f.key+'.review',JSON.stringify(state));f.config(true);
 assert.equal(f.apply(),0);assert.equal(f.item.folderId,'folder:a');assert.equal(f.tickets().length,0);
});
check('Disabled extension, unavailable dialog and non-boolean imported flag cannot auto-move',()=>{
 const f=fixture();f.config(true);f.enabled(false);assert.equal(f.apply(),0);f.enabled(true);f.item.unavailable=true;assert.equal(f.apply(),0);delete f.item.unavailable;f.config('true');assert.equal(f.apply(),0);assert.equal(f.tickets().length,1);
});
check('Imported person rule matches ID and produces a safe proposal before explicit auto opt-in',()=>{
 const f=fixture(),mode={segments:[],items:f.items,locks:[],automation:{version:1,rules:[{...titleRule,conditions:[{field:'responsibleId',op:'eq',value:'7',label:'Анна Иванова'}]}],excludedIds:[],autoAcceptTransfers:true}};
 const merged=model.mergeSortingTransfer(mode,mode);assert.equal(merged.automation.autoAcceptTransfers,false);
 f.storage.set(f.key,JSON.stringify(merged.automation));assert.equal(f.apply(),0);assert.equal(f.tickets()[0][1].ticket.to,'folder:b');
 f.storage.set(f.key,JSON.stringify({...merged.automation,autoAcceptTransfers:true}));assert.equal(f.apply(),1);assert.equal(f.item.folderId,'folder:b');
});
check('Journal quota leaves placement untouched and retry applies once after storage recovers',()=>{
 const f=fixture();f.apply();const before=f.storage.get(f.key+'.review');f.config(true);f.quota(true);
 assert.equal(f.apply(),0);assert.equal(f.item.folderId,'folder:a');assert.equal(f.storage.get(f.key+'.review'),before);assert.equal(f.tickets().length,1);
 f.quota(false);assert.equal(f.apply(),1);assert.equal(f.item.folderId,'folder:b');assert.equal(f.apply(),0);
});
check('Automatic placement failure restores the proposal and retries the same move',()=>{
 const f=fixture();f.apply();const before=f.storage.get(f.key+'.review');f.config(true);
 f.placementSaved(false);assert.equal(f.api.apply('tasks',f.items,null,null,true),0);
 assert.equal(f.item.folderId,'folder:a');assert.equal(f.storage.get(f.key+'.review'),before);
 f.placementSaved(true);assert.equal(f.api.apply('tasks',f.items,null,null,true),1);
 assert.equal(f.item.folderId,'folder:b');assert.equal(f.tickets().length,0);
});
check('Persisted exclusion hides a stale ticket even if journal quota prevents clearing it',()=>{
 const f=fixture();f.apply();f.quota(true);f.enabled(false);assert.equal(f.api.exclude('tasks',['chat1']),true);assert.equal(f.tickets().length,0);
 assert.ok(JSON.parse(f.storage.get(f.key+'.review')).records.chat1.ticket,'The test actually retained a stale journal');
});
for(const mode of ['chats','tasks']){
 check(`${mode}: late first match assigns a new root dialog without review`,()=>{
  const f=fixture(mode);f.item.folderId='';f.metas.get('chat1').automationFacts.title='Beta';
  assert.equal(f.apply(),0);f.apply();f.metas.get('chat1').automationFacts.title='Alpha';
  assert.equal(f.apply(),1);assert.equal(f.item.folderId,'folder:b');assert.equal(f.tickets().length,0);assert.equal(f.apply(),0);
 });
 check(`${mode}: only confirmed unfiled placements need review`,()=>{
  for(const handled of [false,true]){
   const f=fixture(mode);f.item.folderId='';f.item.automationHandled=handled;
   const config=JSON.parse(f.storage.get(f.key));if(!handled)config.excludedIds=['chat1'];f.storage.set(f.key,JSON.stringify(config));
   f.metas.get('chat1').automationFacts.title='Beta';f.apply();f.metas.get('chat1').automationFacts.title='Alpha';f.apply();
   assert.equal(f.tickets().length,handled?1:0);assert.equal(f.item.folderId,'');
   if(handled){
    assert.equal(f.tickets()[0][1].ticket.from,'');delete f.item.folderId;
    assert.equal(f.tickets().length,1);f.config(true);assert.equal(f.apply(),1);assert.equal(f.item.folderId,'folder:b');
   }
  }
 });
 check(`${mode}: stale tickets disappear on reads even if storage cannot be repaired`,()=>{
  for(const placement of ['','folder:b','folder:other']){
   const f=fixture(mode);f.apply();assert.equal(f.tickets().length,1);f.item.folderId=placement;f.quota(true);
   assert.equal(f.tickets().length,0,'Read must compare the ticket with current placement');
   f.apply();assert.equal(f.tickets().length,0);
  }
 });
 check(`${mode}: malformed same-folder ticket is hidden and normal same-target rules stay quiet`,()=>{
  const f=fixture(mode);f.config(false,[{...titleRule,folderId:'folder:a'}]);f.apply();assert.equal(f.tickets().length,0);
  const state=JSON.parse(f.storage.get(f.key+'.review'));state.records.chat1.ticket={from:'folder:a',to:'folder:a'};f.storage.set(f.key+'.review',JSON.stringify(state));
  assert.equal(f.tickets().length,0);
 });
 check(`${mode}: legacy empty-folder review flags do not block first assignment`,()=>{
  const f=fixture(mode);f.item.folderId='';f.metas.get('chat1').automationFacts.title='Beta';f.apply();
  const state=JSON.parse(f.storage.get(f.key+'.review'));state.records.chat1.reviewRequired=true;state.records.chat1.ticket={from:'',to:'folder:b'};f.storage.set(f.key+'.review',JSON.stringify(state));
  f.metas.get('chat1').automationFacts.title='Alpha';assert.equal(f.apply(),1);assert.equal(f.item.folderId,'folder:b');assert.equal(f.tickets().length,0);
 });
}
mkdirSync('tests/artifacts',{recursive:true});writeFileSync('tests/artifacts/rules-resorting.json',JSON.stringify(results,null,2));
if(results.some(result=>!result.passed))process.exitCode=1;
