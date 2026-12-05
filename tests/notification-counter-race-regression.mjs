import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
import vm from 'node:vm';

const source=readFileSync(process.env.PENA_COUNTER_SOURCE || new URL('../extension/injected.js',import.meta.url),'utf8');
const names=['_fetchDialogCounterSnapshot','_applyDialogCounterSnapshot','_scheduleDialogCounterReconcile','_getDialogControlNotificationStatus'];
for (const name of ['_getPendingDialogNativeCounters','_getPendingDialogNativeCounterAt','_addDialogControlNotificationMeta']) {
 if(source.includes('function '+name+'(')) names.push(name);
}
function extract(name) {
 const match=new RegExp('\\n\\t(?:async )?function '+name+'\\(').exec(source);
 assert.ok(match,name);
 const start=match.index+1,next=/\n\t(?:async )?function /.exec(source.slice(start+1));
 return source.slice(start,next?start+1+next.index:undefined);
}
let now=1000,release;
const context=vm.createContext({
 Date:{now:()=>now}, Map,Set,Math,Number,Object,
 _dialogRecentMeta:new Map(), _dialogRecentRepositoryReady:false,
 _dialogRecentCountersAt:0,_dialogRecentCountersError:'',
 _dialogCounterReconcileScope:'',_dialogCounterReconcileAttemptAt:0,_dialogCounterReconcileFlight:null,
 _DIALOG_COUNTER_RECONCILE_MS:120000,_dialogRecentDataRevision:0,
 document:{hidden:false},isInternalChatsDOM:()=>true,_isDialogNativeLazyMode:()=>true,
 _getDialogRecentRepositoryScope:()=>({portalHost:'portal',userId:'7'}),
 _scheduleDialogRecentCacheWrite:()=>{},_notifyDialogRecentCountersChanged:()=>{},
 _markDialogRecentRepositoryDirty:()=>{},
 _invalidateDialogControlDomReadCache:()=>{},_getDialogNativeSourceRows:()=>[],
 findContainer:()=>null,_getCachedDialogControlElementMeta:()=>null,
 getChatIdFromElement:()=>'',_isDialogControlUnreadMeta:meta=>!!(meta?.hasUnread||meta?.hasLater||meta?.hasMention||meta?.unreadCount),
 _getDialogRecentMeta:id=>context._dialogRecentMeta.get(id),
 _dialogNativeStatusRefreshRequest:null,
 _isDialogNativeSourceGenerationCurrent:()=>true,
 _getDialogNativeExpectedAuditScopeKey:()=>'testscope',
 normId:id=>String(id||''),
 _getDialogRecentMandatoryItems:()=>new Map(),_ensureDialogRecentMandatoryMeta:()=>{},
 _getDialogRecentUniqueMeta:target=>[...new Set(target.values())],
 _isDialogControlFolder:item=>item.type==='folder',_isDialogControlItemUnavailable:()=>false,
 _getDialogControlItemLiveMeta:item=>context._dialogRecentMeta.get(item.id),
 _getDialogNativeCounterContext:()=>null,_getDialogNativeCounterMeta:()=>null,
 _callBxRestPageWithTimeout:()=>new Promise(resolve=>release=resolve),
 _parseDialogCounterSnapshot:data=>({...data,fetchedAt:now})
});
for(const name of names) vm.runInContext(extract(name),context);
const phases=[];
async function phase(name,run) {
 try { await run(); phases.push({name,status:'PASS'}); }
 catch(error) { phases.push({name,status:'FAIL',error:String(error.stack)}); }
}
function record(id,count,at,extra={}) {
 const value={id,entityKind:'chat',unreadCount:count,hasUnread:count>0,hasLater:false,hasMention:false,counterFetchedAt:at,counterConfirmedAt:at,...extra};
 context._dialogRecentMeta.set(id,value);return value;
}
function snapshot(count,extra={}) {
 return {complete:true,coverage:{chatCounts:true,chatManual:true},states:new Map([['chat1',{unreadCount:count,manualUnread:false,countSeen:true,manualSeen:true}]]),...extra};
}
await phase('numeric totals need message counts; unread, later and mention flags stay independent',()=>{
 context._dialogRecentMeta.clear();
 const items=[
  record('chat1',0,100,{hasUnread:true}),
  record('chat2',0,100,{hasLater:true}),
  record('chat3',0,100,{hasMention:true}),
  record('chat4',3,100,{hasUnread:false})
 ];
 const totals=items.map(item=>context._getDialogControlNotificationStatus([item],new Map()).unreadCount);
 assert.deepEqual(totals,[0,0,0,3]);
 const status=context._getDialogControlNotificationStatus(items,new Map());
 assert.equal(status.childCount,4);assert.equal(status.unreadCount,3);
 assert.equal(status.hasUnread,true);assert.equal(status.hasLater,true);assert.equal(status.hasMention,true);
});
await phase('unchanged native counters of 4000 known chats need no chat-model resolver calls',()=>{
 context._getDialogNativeCounterChatId=vm.runInContext('('+extract('_getDialogNativeCounterChatId')+')',context);
 const nativeMeta=vm.runInContext('('+extract('_getDialogNativeCounterMeta')+')',context);
 context._normalizeDialogControlRestDialogId=id=>String(id).replace(/^user/,'');
 const states=new Map(),catalog=new Map();let lookups=0;
 const model={states,store:{getters:{'chats/get':id=>{lookups++;return id==='440'?{chatId:13}:null;}}}};
 for(let i=1;i<=4000;i++){states.set(String(i),{count:i===13?2:0,later:false});catalog.set('chat'+i,{id:'chat'+i});}
 for(const {id} of catalog.values()) assert.equal(nativeMeta(id,model).unreadCount,id==='chat13'?2:0);
 assert.equal(lookups,0,'Native chat-model resolver calls for 4000 canonical chat IDs: '+lookups);
 assert.equal(nativeMeta('user440',model).unreadCount,2);assert.equal(lookups,1);
 context._dialogRecentMeta.set('chat13',{id:'chat13'});
 assert.equal(nativeMeta('sg13',model),null,'A group without a model mapping cannot borrow the counter of an existing chat');
 context._dialogRecentMeta.delete('chat13');
 assert.equal(nativeMeta('sg13',model).unreadCount,2,'A lone group retains its numeric fallback');
});
await phase('a conflicting REST alias cannot borrow another dialog counter',()=>{
 context._dialogRecentMeta.clear();
 const first=record('chat19674',0,10,{restDialogId:'chat19675'});
 const owner=record('chat19675',0,10);
 const states=new Map([[owner.id,{countSeen:true,unreadCount:1}]]);
 context._applyDialogCounterSnapshot(context._dialogRecentMeta,snapshot(0,{states,startedAt:100,fetchedAt:300}));
 assert.equal(first.unreadCount,0);assert.equal(owner.unreadCount,1);
});
for(const newestFirst of [true,false]) for(const newestValue of [0,1]) {
 await phase('overlapping counter requests retain newer '+newestValue+' when it returns '+(newestFirst?'first':'last'),()=>{
  context._dialogRecentMeta.clear();const item=record('chat1',4,50);
  const first=snapshot(1-newestValue,{startedAt:100,fetchedAt:newestFirst?400:300});
  const second=snapshot(newestValue,{startedAt:200,fetchedAt:newestFirst?300:400});
  for(const response of newestFirst?[second,first]:[first,second]) context._applyDialogCounterSnapshot(context._dialogRecentMeta,response);
  assert.equal(item.unreadCount,newestValue);assert.equal(item.counterFetchedAt,second.fetchedAt);
 });
}
await phase('persisted confirmation fences an older request after catalog reload',()=>{
 context._dialogRecentMeta.clear();const item=record('chat1',0,250);
 context._applyDialogCounterSnapshot(context._dialogRecentMeta,snapshot(7,{startedAt:200,fetchedAt:400}));
 assert.equal(item.unreadCount,0);
 context._applyDialogCounterSnapshot(context._dialogRecentMeta,snapshot(2,{startedAt:350,fetchedAt:450}));
 assert.equal(item.unreadCount,2);
});
await phase('CHAT_UNREAD and CHAT combine across a persisted catalog; a subsequent native read fences both',()=>{
 const parse=vm.runInContext('('+extract('_parseDialogCounterSnapshot')+')',context);
 context._findDialogCounterField=vm.runInContext('('+extract('_findDialogCounterField')+')',context);
 context._dialogRecentMeta.clear();now=250;
 const item=record('chat1',0,50);
 context._applyDialogCounterSnapshot(context._dialogRecentMeta,{...parse({CHAT_UNREAD:[1]}),startedAt:200});
 for(const name of ['_serializeDialogRecentMeta','_dialogRecentMetaToRecord','_dialogRecentRecordToMeta']) vm.runInContext(extract(name),context);
 context._normalizeDialogRecentAvatarUrl=url=>String(url||'');
 context._DIALOG_RECENT_CACHE_STATUS_MAX_AGE_MS=60000;
 const persisted=JSON.parse(JSON.stringify(context._dialogRecentMetaToRecord(item)));
 const restored=context._dialogRecentRecordToMeta(persisted,'7');context._dialogRecentMeta.set('chat1',restored);
 assert.equal(restored.counterManualConfirmedAt,200);
 now=400;context._applyDialogCounterSnapshot(context._dialogRecentMeta,{...parse({CHAT:{1:1}}),startedAt:100});
 assert.equal(restored.unreadCount,1);assert.equal(restored.hasLater,true);
 Object.assign(restored,{unreadCount:0,hasUnread:false,hasLater:false,counterConfirmedAt:500,counterFetchedAt:500});
 now=600;
 for(const fields of [{CHAT:{1:9}},{CHAT_UNREAD:[1]}]) context._applyDialogCounterSnapshot(context._dialogRecentMeta,{...parse(fields),startedAt:450});
 assert.equal(restored.unreadCount,0);assert.equal(restored.hasLater,false);
});
for(const olderKind of ['count','manual','both']) for(const newerKind of ['count','manual','both']) {
 await phase('partial coverage keeps independent clocks: '+olderKind+' then '+newerKind,()=>{
  const reply=(kind,old,at)=>{
   const countSeen=kind!=='manual',manualSeen=kind!=='count';
   return {complete:kind==='both',coverage:{chatCounts:countSeen,chatManual:manualSeen},startedAt:old?100:200,fetchedAt:at,
    states:new Map([['chat1',{countSeen,manualSeen,unreadCount:old?1:2,manualUnread:old}]])};
  };
  for(const newestFirst of [true,false]){
   context._dialogRecentMeta.clear();const item=record('chat1',0,50);
   const older=reply(olderKind,true,newestFirst?400:250),newer=reply(newerKind,false,newestFirst?250:400);
   for(const data of newestFirst?[newer,older]:[older,newer]) context._applyDialogCounterSnapshot(context._dialogRecentMeta,data);
   assert.equal(item.unreadCount,newerKind!=='manual'?2:olderKind!=='manual'?1:0);
   assert.equal(item.hasLater,newerKind==='count'&&olderKind!=='count');
  }
 });
}
await phase('queued native counter event fences an older API response only for that dialog',async()=>{
 context._dialogRecentMeta.clear();now=2000;
 const first=record('chat1',0,500),other=record('chat2',7,500);
 context._dialogNativeStatusRefreshRequest={scopeKey:'testscope',ids:new Set(['chat1']),observedById:new Map([['chat1',1500]]),observedAt:1500};
 try {
  const old=snapshot(9,{startedAt:1000,fetchedAt:2000});old.states.set('chat2',{unreadCount:2,countSeen:true,manualSeen:true});
  context._applyDialogCounterSnapshot(context._dialogRecentMeta,old);
  assert.equal(first.counterConfirmedAt,500);assert.equal(first.unreadCount,0);assert.equal(other.unreadCount,2);
  context._applyDialogCounterSnapshot(context._dialogRecentMeta,snapshot(0,{startedAt:1600,fetchedAt:2100}));
  assert.equal(first.counterConfirmedAt,1600,'A genuinely newer counter snapshot must still apply');
 } finally {context._dialogNativeStatusRefreshRequest=null;}
});
for(const invalid of ['identity','source']) await phase('queued event from another '+invalid+' cannot fence current counters',async()=>{
 context._dialogRecentMeta.clear();const item=record('chat1',0,500);
 context._dialogNativeStatusRefreshRequest={scopeKey:invalid==='identity'?'oldscope':'testscope',ids:new Set(['chat1']),observedById:new Map([['chat1',1500]]),observedAt:1500};
 context._isDialogNativeSourceGenerationCurrent=()=>invalid!=='source';
 try {context._applyDialogCounterSnapshot(context._dialogRecentMeta,snapshot(2,{startedAt:1000,fetchedAt:2000}));assert.equal(item.unreadCount,2);}
 finally {context._dialogNativeStatusRefreshRequest=null;context._isDialogNativeSourceGenerationCurrent=()=>true;}
});
for(const [name,before,live,reply] of [
 ['read during counter request cannot resurrect old notifications',9,0,9],
 ['new message during counter request cannot lose its notifications',0,4,0],
 ['new reminder during counter request survives an older empty response',0,0,0]
]) await phase(name,async()=>{
 context._dialogRecentMeta.clear(); now=1000;record('chat1',before,500);
 const pending=context._fetchDialogCounterSnapshot();
 now=1100;const newer=record('chat1',live,now,{hasLater:name.startsWith('new reminder')});
 now=2000;release({data:snapshot(reply)});const fetched=await pending;
 context._applyDialogCounterSnapshot(context._dialogRecentMeta,fetched);
 assert.equal(newer.unreadCount,live);assert.equal(newer.hasLater,name.startsWith('new reminder'));
 assert.equal(newer.counterFetchedAt,1100);
 const status=context._getDialogControlNotificationStatus([{id:'chat1'}],new Map());
 assert.equal(status.unreadCount,live);
 assert.equal(status.hasLater,newer.hasLater);
});
await phase('same millisecond read wins and unrelated stale dialogs still receive the snapshot',async()=>{
 context._dialogRecentMeta.clear(); now=3000;
 record('chat1',0,now);const old=record('chat2',7,500);
 const pending=context._fetchDialogCounterSnapshot();now=4000;
 const data=snapshot(8);data.states.set('chat2',{unreadCount:2,countSeen:true,manualSeen:true});
 release({data});context._applyDialogCounterSnapshot(context._dialogRecentMeta,await pending);
 assert.equal(context._dialogRecentMeta.get('chat1').unreadCount,0);assert.equal(old.unreadCount,2);
});
await phase('partial namespace cannot clear unspecified counters or reminders',async()=>{
 context._dialogRecentMeta.clear();record('chat1',3,100,{hasLater:true});
 const partial={complete:false,fetchedAt:500,startedAt:400,coverage:{chatCounts:true,chatManual:false},states:new Map()};
 context._applyDialogCounterSnapshot(context._dialogRecentMeta,partial);
 assert.equal(context._dialogRecentMeta.get('chat1').unreadCount,3);
 assert.equal(context._dialogRecentMeta.get('chat1').hasLater,true);
});
await phase('dedicated snapshot overrides provisional recent-list counts received during the same load',async()=>{
 context._dialogRecentMeta.clear();now=5000;
 const pending=context._fetchDialogCounterSnapshot();
 now=5100;record('chat1',99,now,{counterConfirmedAt:0});
 now=5200;release({data:snapshot(3)});
 context._applyDialogCounterSnapshot(context._dialogRecentMeta,await pending);
 assert.equal(context._dialogRecentMeta.get('chat1').unreadCount,3);
 assert.equal(context._dialogRecentMeta.get('chat1').counterConfirmedAt,5000);
});
await phase('out of order snapshots cannot roll back a newer counter or freshness watermark',async()=>{
 context._dialogRecentMeta.clear();record('chat1',5,6000);context._dialogRecentCountersAt=6000;
 context._applyDialogCounterSnapshot(context._dialogRecentMeta,snapshot(0,{startedAt:1000,fetchedAt:2000}));
 assert.equal(context._dialogRecentMeta.get('chat1').unreadCount,5);assert.equal(context._dialogRecentCountersAt,6000);
});
await phase('visible native unread survives omission from the legacy counter snapshot',async()=>{
 context._dialogRecentMeta.clear();now=10000;
 const item=record('chat1003',1,500);
 const changed=context._applyDialogCounterSnapshot(context._dialogRecentMeta,
  {complete:true,coverage:{chatCounts:true,chatManual:true},states:new Map(),startedAt:9000,fetchedAt:10000},
  new Map(),true,new Map());
 assert.equal(changed,false);assert.equal(item.unreadCount,1);assert.equal(item.hasUnread,true);
});
await phase('explicit offscreen zero clears only the covered counter field',async()=>{
 context._dialogRecentMeta.clear();
 const item=record('chat1',4,100,{hasLater:true});
 const partial={complete:false,coverage:{chatCounts:true,chatManual:false},startedAt:200,fetchedAt:300,
  states:new Map([['chat1',{unreadCount:0,countSeen:true,manualSeen:false}]])};
 assert.equal(context._applyDialogCounterSnapshot(context._dialogRecentMeta,partial,new Map(),true,new Map()),true);
 assert.equal(item.unreadCount,0);assert.equal(item.hasUnread,false);assert.equal(item.hasLater,true);
});
await phase('confirmed unchanged read fences a slower old unread response without repainting',async()=>{
 context._dialogRecentMeta.clear();const item=record('chat1',0,100);
 assert.equal(context._applyDialogCounterSnapshot(context._dialogRecentMeta,snapshot(0,{startedAt:300,fetchedAt:400}),new Map(),true,new Map()),false);
 context._applyDialogCounterSnapshot(context._dialogRecentMeta,snapshot(6,{startedAt:200,fetchedAt:500}));
 assert.equal(item.unreadCount,0);assert.equal(item.counterConfirmedAt,300);
});
await phase('a read row and a zero snapshot clear the cached mention',async()=>{
 context._dialogRecentMeta.clear();const item=record('chat1',0,100,{hasMention:true,hasUnread:true});
 context._applyDialogCounterSnapshot(context._dialogRecentMeta,snapshot(0,{startedAt:300,fetchedAt:400}),new Map(),true,new Map([['chat1',{id:'chat1'}]]));
 assert.equal(item.hasMention,false);assert.equal(item.hasUnread,false);
 assert.equal(context._getDialogControlNotificationStatus([{id:'chat1'}],new Map()).unreadCount,0);
});
await phase('lazy wake clears a restored stale badge once and skips healthy lists',async()=>{
 context._dialogRecentMeta.clear();now=10000;
 const stale=record('user605',1,500);
 const clean=record('user490',0,500);
 context._dialogRecentRepositoryReady=true;
 let requests=0,writes=0,paints=0;
 context._callBxRestPageWithTimeout=async()=>{requests++;return {data:{}};};
 context._parseDialogCounterSnapshot=()=>({
  ...snapshot(0,{fetchedAt:now}),
  states:new Map([['user605',{unreadCount:0,countSeen:true,manualSeen:true}]])
 });
 context._markDialogRecentRepositoryDirty=()=>writes++;
 context._notifyDialogRecentCountersChanged=()=>paints++;
 context._getDialogNativeSourceRows=()=>[{classList:{contains:()=>false},id:'user605'}];
 context.getChatIdFromElement=row=>row.id;
 context._getCachedDialogControlElementMeta=row=>({id:row.id,hasUnread:false,unreadCount:0});
 context._scheduleDialogCounterReconcile();
 context._scheduleDialogCounterReconcile();
 await context._dialogCounterReconcileFlight;
 assert.equal(requests,1);assert.equal(stale.unreadCount,0);assert.equal(stale.hasUnread,false);
 assert.equal(clean.unreadCount,0);assert.equal(writes,1);assert.equal(paints,1);
 context._scheduleDialogCounterReconcile();assert.equal(requests,1,'The two-minute interval should suppress a second request');
 now+=120001;context._scheduleDialogCounterReconcile();await context._dialogCounterReconcileFlight;
 assert.equal(requests,1);assert.equal(writes,1);assert.equal(paints,1);
 context._getCachedDialogControlElementMeta=row=>({id:row.id,hasUnread:true,unreadCount:2});
 context._getDialogNativeSourceRows=()=>[{id:'user490'}];
 context._parseDialogCounterSnapshot=()=>({...snapshot(0,{fetchedAt:now}),states:new Map([['user490',{unreadCount:2,countSeen:true,manualSeen:true}]])});
 context._scheduleDialogCounterReconcile();await context._dialogCounterReconcileFlight;
 assert.equal(requests,2);assert.equal(clean.unreadCount,2);assert.equal(paints,2);
 now+=120001;context._getCachedDialogControlElementMeta=row=>({id:row.id,hasUnread:true,unreadCount:5});
 context._parseDialogCounterSnapshot=()=>({...snapshot(0,{fetchedAt:now}),states:new Map([['user490',{unreadCount:5,countSeen:true,manualSeen:true}]])});
 context._scheduleDialogCounterReconcile();await context._dialogCounterReconcileFlight;
 assert.equal(clean.unreadCount,5,'A missed 2-to-5 badge update must also reconcile');
 context._dialogRecentRepositoryReady=false;
});
const report={sourceSha256:createHash('sha256').update(source).digest('hex'),phases};
mkdirSync('tests/artifacts',{recursive:true});
writeFileSync(process.env.PENA_COUNTER_REPORT||'tests/artifacts/notification-counter-race-regression.json',JSON.stringify(report,null,2)+'\n');
for(const result of phases) console.log(result.status+' '+result.name+(result.error?'\n'+result.error:''));
assert.ok(phases.every(x=>x.status==='PASS'));
