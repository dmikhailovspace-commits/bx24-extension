import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const require = createRequire(import.meta.url);
const { createRequestQueue } = require('../extension/native-time-control.js');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
{
 const queue = createRequestQueue({batchConcurrency:3,spacingMs:0,timeoutMs:4000});
 const pending = Promise.withResolvers(), order = [];
 const chats = ['im.counters.get','im.recent.list'].map(method=>queue.run(method,method,()=>pending.promise));
 const pages = queue.run('tasks.task.list','pages',()=>order.push('pages'));
 const edit = queue.run('tasks.task.get','edit',()=>order.push('edit'),{liveEdit:true});
 const clock = () => queue.run('server.time','portal-clock',()=>order.push('clock'));
 const first=clock(),second=clock();
 assert.equal(first,second);
 await first;
 assert.deepEqual(order,['clock']);
 assert.equal(queue.snapshot().peak,3);
 assert.equal(queue.snapshot().active,2);
 assert.equal(queue.snapshot().queued,2);
 pending.resolve();await Promise.all([...chats,edit,pages]);
 assert.deepEqual(order,['clock','edit','pages']);
}
{
 const queue=createRequestQueue({batchConcurrency:3,spacingMs:0,cooldownMs:25,timeoutMs:4000});
 await assert.rejects(queue.run('im.recent.list','limit',()=>{throw Object.assign(Error('quota'),{code:'QUERY_LIMIT_EXCEEDED'});}));
 const start=Date.now(),pending=Promise.withResolvers();
 const active=['a','b'].map(id=>queue.run('im.recent.list',id,()=>pending.promise));
 while(queue.snapshot().active<2)await sleep(5);
 let sent=false;
 const clock=queue.run('server.time','clock',()=>{sent=true;});
 await sleep(10);
 assert.equal(sent,false);
 assert.ok(Date.now()-start>=24);
 assert.equal(queue.snapshot().batchConcurrency,2);
 pending.resolve();await Promise.all([...active,clock]);
 assert.equal(sent,true);
 assert.equal(queue.snapshot().peak,2);
}
console.log('PASS portal clock shares available capacity and respects reduced limits');
{
 const live=createRequestQueue({batchConcurrency:3,spacingMs:1,timeoutMs:1000});
 const done=[];
 const lists=[1,2].map(n=>live.run('tasks.task.list','review'+n,()=>new Promise(resolve=>done.push(resolve)),{reviewList:true}));
 while(done.length<2)await sleep(5);
 const ordinary=live.run('tasks.task.list','ordinary',async()=>true);
 assert.equal(await live.run('tasks.task.get','edit',async()=>live.snapshot().active,{liveEdit:true}),3);
 assert.equal(live.snapshot().queued,1);
 done.forEach(resolve=>resolve());await Promise.all([...lists,ordinary]);
}
{
 const queue = createRequestQueue({batchConcurrency:3,spacingMs:0,timeoutMs:5000});
 const release = Promise.withResolvers(), search = Promise.withResolvers();
 const order = [];
 const reviews = [1,2].map(id => queue.run('tasks.task.list','review-' + id,()=>release.promise,{reviewList:true}));
 const run = (id,opts) => queue.run('im.search.user.list',id,()=>{order.push(id);return id;},opts);
 const background = run('background',{});
 const initial = queue.run('im.search.user.list','held',()=>search.promise,{interactiveRead:true});
 const obsolete = assert.rejects(run('obsolete',{interactiveRead:true,isCurrent:()=>false}),{code:'SUPERSEDED'});
 const next = run('current',{interactiveRead:true});
 const edit = queue.run('tasks.task.get','edit',()=>order.push('edit'),{liveEdit:true});
 assert.equal(queue.snapshot().active,3);
 search.resolve();
 await Promise.all([initial,edit,obsolete,next]);
 assert.deepEqual(order,['edit','current']);
 assert.equal(queue.snapshot().active,2);
 assert.equal(queue.snapshot().queued,1);
 release.resolve();
 await Promise.all([...reviews,background]);
 assert.deepEqual(order,['edit','current','background']);
 assert.equal(queue.snapshot().peak,3);
}
{
 const reduced=createRequestQueue({batchConcurrency:3,spacingMs:0,cooldownMs:25,timeoutMs:5000});
 const failed=Date.now();
 await assert.rejects(reduced.run('tasks.task.list','pressure',()=>{throw Object.assign(Error('quota'),{code:'QUERY_LIMIT_EXCEEDED'});},{reviewList:true}));
 const ready=Promise.withResolvers(),release=Promise.withResolvers();
 let active=0,search=false;
 const lists=[1,2].map(id=>reduced.run('tasks.task.list','list'+id,()=>{
  if(++active===2)ready.resolve();
  return release.promise;
 },{reviewList:true}));
 await ready.promise;
 assert.ok(Date.now()-failed>=23);
 const next=reduced.run('user.search','lookup',()=>{search=true;},{interactiveRead:true});
 await Promise.resolve();
 assert.equal(search,false);
 assert.equal(reduced.snapshot().batchConcurrency,2);
 release.resolve();
 await Promise.all([...lists,next]);
 assert.equal(search,true);
 assert.equal(reduced.snapshot().peak,2);
}
console.log('PASS interactive search during two pending reviews, Pull first, stale input dropped, reduced limit respected');
const queue = createRequestQueue({ spacingMs: 5, timeoutMs: 300, cooldownMs: 30 });
{
 const review=createRequestQueue({spacingMs:1,timeoutMs:25,cooldownMs:2500});
 await assert.rejects(review.run('tasks.task.get','missing',()=>new Promise(()=>{}),{reviewRead:true}),
  error=>error.code==='TIMEOUT'&&error.localTimeout);
 assert.equal(review.snapshot().cooldownMs,0);
 await assert.rejects(review.run('tasks.task.list','limited',async()=>{
  throw Object.assign(new Error('throttled'),{code:'QUERY_LIMIT_EXCEEDED'});
 },{reviewRead:true}));
 assert.ok(review.snapshot().cooldownMs>0);
}
let active = 0, peak = 0, calls = 0;
const run = () => { calls++; active++; peak = Math.max(peak, active); return sleep(20).then(() => { active--; return calls; }); };
const first = queue.run('tasks.task.get', 'same', run);
assert.equal(queue.run('tasks.task.get', 'same', run), first);
await Promise.all([first, ...Array.from({ length: 20 }, (_, i) => queue.run('tasks.task.list', `page${i}`, run))]);
assert.ok(queue.snapshot().samples.at(-1).startedAt - queue.snapshot().samples[0].startedAt >= 2400, 'Sustained requests exceeded 2/s after the burst');
assert.equal(calls, 21); assert.equal(peak, 2); assert.equal(queue.snapshot().deduplicated, 1);
const start = Date.now();
await assert.rejects(queue.run('hung', 'hung', () => new Promise(() => {}), { timeoutMs: 25 }), /время ожидания/);
await queue.run('recovered', 'next', async () => true);
assert.ok(Date.now() - start >= 50, 'Timeout retry bypassed cooldown');
await assert.rejects(queue.run('obsolete', '', run, { isCurrent: () => false }), /superseded/);
const afterFailure = queue.snapshot();
assert.equal(afterFailure.active, 0); assert.equal(afterFailure.queued, 0);
assert.ok(afterFailure.samples.some(row => row.code === 'TIMEOUT'));
// Writes deliberately have no deduplication key.
await Promise.all([queue.run('add', '', run), queue.run('add', '', run)]);
assert.equal(calls, 23);
// OPERATION_TIME_LIMIT is server resource pressure as well as HTTP quota.
// Already queued work must observe the cooldown rather than immediately dispatch.
const operationQueue = createRequestQueue({ concurrency: 1, spacingMs: 0, cooldownMs: 40 });
let operationFailedAt = 0, resumedAt = 0;
const limited = operationQueue.run('tasks.task.list', 'limited', async () => {
 await sleep(5); operationFailedAt = Date.now();
 throw Object.assign(new Error('Resource execution quota'), { code: 'OPERATION_TIME_LIMIT' });
});
const queuedAfterLimit = operationQueue.run('tasks.task.list', 'queued-page', async () => { resumedAt = Date.now(); return true; });
await assert.rejects(limited, error => error.code === 'OPERATION_TIME_LIMIT');
await queuedAfterLimit;
assert.ok(resumedAt - operationFailedAt >= 40, 'Queued work ignored OPERATION_TIME_LIMIT cooldown');
assert.equal(operationQueue.snapshot().active, 0);
assert.equal(operationQueue.snapshot().queued, 0);
const method='batch:task.elapseditem.getlist';
const adaptive=createRequestQueue({batchConcurrency:3,spacingMs:1,cooldownMs:15});
let parallel=0,maxParallel=0;
const batchWork=async()=>{parallel++;maxParallel=Math.max(maxParallel,parallel);await sleep(100);parallel--;};
await Promise.all(Array.from({length:8},(_,i)=>adaptive.run(method,`batch-${i}`,batchWork)));
assert.equal(maxParallel,3);assert.equal(adaptive.snapshot().batchConcurrency,3);
maxParallel=0;
await Promise.all(Array.from({length:4},(_,i)=>adaptive.run('tasks.task.list',`ordinary-${i}`,batchWork)));
assert.equal(maxParallel,2,'Extra batch lanes must not increase unrelated REST concurrency');
await assert.rejects(adaptive.run(method,'denied',async()=>{throw Object.assign(new Error('Task not found'),{code:'ERROR_CORE'});}));
assert.equal(adaptive.snapshot().batchConcurrency,3,'A task denial is not server pressure');
await assert.rejects(adaptive.run(method,'limited',async()=>{throw Object.assign(new Error('quota'),{code:'QUERY_LIMIT_EXCEEDED'});}));
assert.equal(adaptive.snapshot().batchConcurrency,2);assert.equal(adaptive.snapshot().reducedReason,'server-pressure');
maxParallel=0;
await Promise.all(Array.from({length:4},(_,i)=>adaptive.run(method,`after-limit-${i}`,batchWork)));
assert.equal(maxParallel,2);
const slow=createRequestQueue({batchConcurrency:3,spacingMs:1,slowBatchMs:5});
await Promise.all(Array.from({length:4},(_,i)=>slow.run(method,`slow-${i}`,()=>sleep(25))));
assert.equal(slow.snapshot().batchConcurrency,2);assert.equal(slow.snapshot().reducedReason,'slow-responses');
const network=createRequestQueue({batchConcurrency:3,spacingMs:1});
await assert.rejects(network.run(method,'network',async()=>{throw Object.assign(new Error('network'),{code:'NETWORK_ERROR'});}));
assert.equal(network.snapshot().batchConcurrency,2);assert.equal(network.snapshot().reducedReason,'transport-error');
console.log('PASS REST queue: adaptive 3→2 batches, independent ordinary cap, latency/error backoff, shared rate limit, deduplication and cancellation');
// Exercise the production scheduler bridge: a new week view may join the
// identical monthly read queued by a day view that has since been cancelled.
const source=readFileSync(process.env.PENA_QUEUE_SOURCE || new URL('../extension/injected.js',import.meta.url),'utf8');
const at=source.indexOf('\tfunction _scheduleBxRest(');
const bridgeQueue=createRequestQueue({concurrency:1,spacingMs:0});
const scope={value:'portal~7'}, bridge=vm.createContext({_dialogRestQueue:bridgeQueue,_PENA_TIME_CONTROL:{createRequestQueue},
 _getDialogNativeSharedAuditScopeKey:()=>scope.value,location:{host:'portal'},window:{}});
vm.runInContext(source.slice(at,source.indexOf('\n\t}',at)+4),bridge);
let release;const blocked=bridgeQueue.run('block','block',()=>new Promise(resolve=>{release=resolve;}));
await Promise.resolve();let oldCurrent=true,oldCalls=0,newCalls=0;
const old=bridge._scheduleBxRest('batch:task.elapseditem.getlist',{month:'2026-10'},()=>{oldCalls++;return 'old';},{isCurrent:()=>oldCurrent});
const oldRejected=assert.rejects(old,error=>error.code==='SUPERSEDED');
oldCurrent=false;
const current=()=>true,read=()=>{newCalls++;return 'current';};
const newer=bridge._scheduleBxRest('batch:task.elapseditem.getlist',{month:'2026-10'},read,{isCurrent:current});
const duplicate=bridge._scheduleBxRest('batch:task.elapseditem.getlist',{month:'2026-10'},read,{isCurrent:current});
release();await blocked;await oldRejected;
assert.deepEqual(await Promise.all([newer,duplicate]),['current','current']);
assert.equal(oldCalls,0);assert.equal(newCalls,1,'Current readers must share one replacement dispatch');
for (const method of ['im.search.user.list','user.search','tasks.task.list','tasks.task.get','sonet_group.get']) {
 const gate=Promise.withResolvers(), blocker=bridgeQueue.run('occupied','block',()=>gate.promise);
 let active=true,sent=0;
 const ask=(current,run)=>bridge._scheduleBxRest(method,{query:'same'},run,{interactiveRead:true,isCurrent:current});
 const rejected=assert.rejects(ask(()=>active,()=>assert.fail('A cancelled lookup ran')),{code:'SUPERSEDED'});
 active=false;
 const second=ask(()=>true,()=>++sent),third=ask(()=>true,()=>++sent);
 gate.resolve();await blocker;await rejected;
 assert.deepEqual(await Promise.all([second,third]),[1,1]);
 assert.equal(sent,1);
}
let deniedCalls=0;
await assert.rejects(bridge._scheduleBxRest('tasks.task.list',{},()=>{deniedCalls++;throw Object.assign(new Error('network'),{code:'NETWORK_ERROR'});},{isCurrent:current}));
assert.equal(deniedCalls,1,'Transport failures must not be replayed by cancellation recovery');
for (const method of ['task.elapseditem.add','im.chat.leave']) {
 let writes=0;
 await assert.rejects(bridge._scheduleBxRest(method,{},()=>{writes++;throw Object.assign(new Error('cancelled'),{code:'SUPERSEDED'});},{isCurrent:current,interactiveRead:true}));
 assert.equal(writes,1,'Never replay a mutation, including verbs outside CRUD');
}
console.log('PASS scheduler ownership: stale day cancelled, current week resumes once, duplicate readers coalesce, errors and mutations never replay');
