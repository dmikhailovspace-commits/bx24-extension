import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../extension/injected.js', import.meta.url), 'utf8');
function extract(name) {
 const start = source.indexOf('\tfunction ' + name + '(');
 assert.notEqual(start, -1, name);
 return source.slice(start, source.indexOf('\n\t}', start) + 3);
}
function emptyMeta(id) {
 return { id, unreadCount: 0, hasUnread: false, hasMention: false, hasLater: false };
}
function portal() {
 const metas = new Map(['chat1', 'chat2', 'chat3'].map(id => [id, emptyMeta(id)]));
 const store = {
  state: { counters: { collection: {} } },
  getters: { 'chats/get': id => id === '77' ? { chatId: 1 } : null },
  subscribe(callback) {
   this.notify = callback;
   return () => {};
  }
 };
 const core = { getStore: () => store, getUserId: () => 7 };
 const BX = { Messenger: { v2: { Application: { Core: core } } } };
 let wake;
 const context = {
  IS_OL_FRAME: false, location: { host: 'threads.invalid' },
  _getDialogRecentCacheUserId: () => '7',
  _getBitrixNamespaces: () => [BX],
  _bindDialogVisibleReadRecovery: () => null,
  _getDialogRecentUniqueMeta: () => [...metas.values()],
  normId: id => id,
  _normalizeDialogControlRestDialogId: id => id.replace(/^user/, ''),
  _getDialogRecentMeta: id => metas.get(id),
  _dialogRecentMeta: metas,
  _dialogRecentRepositoryReady: false,
  isInternalChatsDOM: () => true,
  setTimeout(callback) { wake = callback; return 1; },
  clearTimeout() {},
  _ensureDialogRecentMandatoryMeta() {},
  _getPendingDialogNativeCounters: () => null,
  _dialogRecentCountersAt: 0, _dialogRecentCountersError: '', _dialogRecentDataRevision: 0,
  _scheduleDialogRecentCacheWrite() {}, _notifyDialogRecentCountersChanged() {}, _publishDialogRecentSyncState() {}
 };
 const functions = ['_getDialogNativeCounterContext', '_getDialogNativeCounterChatId', '_getDialogNativeCounterMeta', '_applyDialogCounterSnapshot'];
 runInNewContext([
  'let _dialogNativeCounterContext = null;',
  ...functions.map(extract),
  '_getDialogNativeCounterContext(); this.native = _getDialogNativeCounterMeta; this.snapshot = _applyDialogCounterSnapshot;'
 ].join('\n'), context);
 return {
  metas,
  native: id => context.native('chat' + id),
  count: id => metas.get('chat' + id).unreadCount,
  flush: () => wake(),
  rest(id, count) {
   const states = new Map([['chat' + id, { countSeen: true, unreadCount: count }]]);
   context.snapshot(metas, { states, complete: false, fetchedAt: Date.now() + 100 }, [], false, new Map());
  },
  send(collection, type = 'counters/setCounters', payload, flush = true) {
   store.state.counters.collection = collection;
   store.notify({ type, payload });
   if (flush) wake();
  }
 };
}
const row = (chatId, counter, parentChatId) => ({ chatId, counter, parentChatId, isMarkedAsUnread: false });
{
 const p = portal();
 p.send({4:row(4,6,1),5:row(5,2,1)});
 assert.equal(p.count(1),8);
 p.send({4:row(4,6,2),5:row(5,2,1),alias:row(4,6,2)});
 assert.equal(p.count(1),2);
 assert.equal(p.count(2),6,'Count each thread ID once');
 p.send({4:row(4,6,2)});
 assert.equal(p.count(1),0,'Withdraw the last thread from its former parent');
 assert.equal(p.count(2),6);
 // A retired derived total cannot act as permanent native evidence of zero.
 assert.equal(p.native(1),null);
}
{
 const p = portal();
 p.send({1:row(1,4),4:row(4,6,1)});
 assert.equal(p.count(1),10);
 p.send({4:row(4,6,1)});
 assert.equal(p.count(1),10,'Partial collections preserve the known direct component');
 p.send({1:row(1,0),4:row(4,6,1)});
 assert.equal(p.count(1),6,'An explicit direct zero supersedes its saved value');
 p.send({1:row(1,4),4:row(4,6,1)});
 p.send({4:row(4,6,2)});
 assert.equal(p.count(1),4);
 assert.equal(p.count(2),6);
 p.send({},'counters/delete',{chatId:4});
 assert.equal(p.count(1),4);
 assert.equal(p.count(2),0);
 p.send({1:row(1,3),5:row(5,2,1)});
 p.send({5:row(5,2,1)},'counters/delete',{chatId:1});
 assert.equal(p.count(1),2,'Explicit deletion clears direct evidence without clearing live child messages');
}
for(const alias of ['user77','sg1']){
 const p = portal();
 p.metas.delete('chat1');
 p.metas.set(alias,emptyMeta(alias));
 p.send({4:row(4,6,1),5:row(5,2,1)});
 assert.equal(p.metas.get(alias).unreadCount,8);
 p.send({4:row(4,6,2),5:row(5,2,1)},'counters/setCounters',undefined,false);
 assert.equal(p.native(1).unreadCount,2,'A synchronous render can precede the combined notification');
 p.send({4:row(4,6,2)});
 assert.equal(p.metas.get(alias).unreadCount,0,'Retire the last published projection using the same chat identity');
 assert.equal(p.count(2),6);
}
{
 const p = portal();
 p.metas.set('sg1',emptyMeta('sg1'));
 p.send({4:row(4,6,1)});
 assert.equal(p.count(1),6);
 assert.equal(p.metas.get('sg1').unreadCount,0,'An ambiguous group alias cannot borrow a chat counter');
}
{
 const p = portal();
 p.send({1:row(1,4)});
 p.send({});
 assert.equal(p.count(1),4,'Missing direct row alone is not a read receipt');
 p.send({1:row(1,4,1)});
 assert.equal(p.count(1),4,'A self-reference must not double the native count');
}
{
 const p = portal();
 p.send({4:{chatId:4,parentChatId:1,counter:2}});
 assert.equal(p.count(1),2,'A numeric child counter is independent of its manual reminder flag');
}
for(const confirmed of [6,0,9]){
 const p = portal();
 p.send({4:row(4,6,1)});
 p.send({4:row(4,6,2)},'counters/setCounters',undefined,false);
 p.rest(1,confirmed);
 p.flush();
 assert.equal(p.count(1),confirmed,'A later direct REST result can equal the withdrawn thread contribution');
 p.send({4:row(4,2,1)});
 assert.equal(p.count(1),confirmed+2,'New children use the freshly confirmed direct count');
}
console.log('PASS Messenger thread counts: reassignment, removal, direct evidence, aliases and partial collections');
