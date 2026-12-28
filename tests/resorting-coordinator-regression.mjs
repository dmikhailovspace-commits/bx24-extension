import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../extension/native-catalog.js', import.meta.url), 'utf8');
const settle = () => new Promise(resolve => setImmediate(resolve));
const scope = 'portal.example.test~7';

// Separate JS globals, shared storage and a controllable inter-window channel.
// No portal, credentials or browser profile are involved.
function fixture({ quota = false, fallback = false } = {}) {
  let now = 1_800_000_000_000, serial = 0;
  const keys = new Map(), channels = new Set(), timers = new Map(), pages = new Set(), messages = [];
  const bus = { drop: () => false };
  function schedule(fn, ms, repeat = false) {
    const key = ++serial;
    timers.set(key, { fn, ms, repeat, due: now + ms });
    return key;
  }
  function advance(ms) {
    now += ms;
    for (const [key, task] of [...timers]) {
      if (!timers.has(key) || task.due > now) continue;
      if (task.repeat) task.due = now + task.ms;
      else timers.delete(key);
      task.fn();
    }
  }
  function facts(taskId) {
    return { taskId, id: 'chat' + taskId, at: now, changedAt: now - 3000, facts: { status: '5' } };
  }
  function open(account = scope, available = !fallback) {
    const window = new EventTarget();
    const document = Object.assign(new EventTarget(), { hidden: false });
    const navigator = { onLine: true };
    const state = { account, seeds: 0, changes: 0, applied: [], invalid: [], reads: [] };
    pages.add(window);
    function store(key, value) {
      if (quota) throw Error('QuotaExceededError');
      if (value == null) keys.delete(key);
      else keys.set(key, value);
      for (const page of pages) if (page !== window) {
        queueMicrotask(() => page.dispatchEvent(Object.assign(new Event('storage'), { key, newValue: value })));
      }
    }
    class Channel {
      constructor(name) { this.name = name; channels.add(this); }
      postMessage(value) {
        if(state.broken)throw new Error('Transport closed');
        messages.push(structuredClone(value));
        for (const target of channels) {
          if (target === this || target.name !== this.name || bus.drop(value)) continue;
          const data = structuredClone(value);
          queueMicrotask(() => { if (channels.has(target)) target.onmessage({ data }); });
        }
      }
      close() { channels.delete(this); }
    }
    const globals = {
      window, document, navigator, queueMicrotask,
      crypto: { randomUUID: () => 'id-' + ++serial },
      Date: class extends Date { static now() { return now; } },
      localStorage: { getItem: key => keys.get(key) ?? null, setItem: store, removeItem: key => store(key, null) },
      BroadcastChannel: available ? Channel : undefined,
      setTimeout: schedule, setInterval: (fn, ms) => schedule(fn, ms, true),
      clearTimeout: key => timers.delete(key), clearInterval: key => timers.delete(key)
    };
    vm.runInNewContext(source, globals, { filename: 'native-catalog.js' });
    const hooks = {
      current: () => state.account === account,
      ready: () => false,
      seed: () => state.seeds++,
      changed: () => state.changes++,
      invalidate: change => state.invalid.push(change),
      apply: rows => state.applied.push(...rows),
      verify: async (ids, current, progress) => {
        state.reads.push(Array.from(ids));
        assert.ok(current());
        progress(1, ids.length);
        progress(ids.length, ids.length);
        return Array.from(ids, facts).reverse();
      }
    };
    const c = window.__PENA_NATIVE_CATALOG__.createReviewCoordinator(account, hooks);
    c.elect();
    return { c, hooks, state, document, navigator, window };
  }
  return { open, advance, facts, messages, bus, keys, timers, channels };
}

{
  const { open, advance, timers } = fixture({ quota: true });
  const { c, state } = open();
  const initial = c.elect();
  for (let i = 0; i < 21; i++) assert.equal(c.elect(), initial);
  await settle();
  assert.equal(state.seeds, 1);
  assert.equal(state.changes, 0);
  assert.ok(c.valid(initial));
  advance(120_001);
  await settle();
  assert.equal(c.valid(initial), false);
  assert.notEqual(c.elect(), initial);
  assert.equal(state.changes, 1);
  c.close();
  assert.equal(timers.size, 0);
}

for (const failure of ['request', 'reply', 'no reader channel', 'no follower channel']) {
  const { open, facts, keys, timers }=fixture();
  const lead=open(scope, failure!=='no reader channel');
  const follower=open(scope, failure!=='no follower channel');
  await settle();
  lead.state.broken=failure==='reply';
  follower.state.broken=failure==='request';
  const rows=await follower.c.verify(['103','104']);
  assert.deepEqual(Array.from(rows,row=>row.taskId),['103','104'],failure);
  assert.deepEqual(lead.state.reads,[['103','104']],failure);
  assert.deepEqual(follower.state.reads,[]);
  lead.c.publish(facts('105'));
  await settle();
  assert.equal(follower.state.applied.at(-1).taskId,'105');
  assert.equal([...keys.keys()].some(key=>key.endsWith('.signal')),false);
  lead.c.close();
  follower.c.close();
  assert.equal(timers.size,0);
}

for (const fallback of [false, true]) {
  const { open, keys, facts, advance, timers, messages } = fixture({ fallback });
  const lead = open(), follower = open(), passive = open(), other = open('portal.example.test~8');
  await settle();
  assert.ok(lead.c.own());
  assert.equal(follower.c.own(), false);
  assert.ok(other.c.own());
  lead.c.publish(facts('1'));
  await settle();
  assert.deepEqual(follower.state.applied.map(row => row.taskId), ['1']);
  assert.deepEqual(other.state.applied, []);

  const progress = [];
  const ids = ['50', '51'];
  const pending = follower.c.verify(ids, (...pair) => progress.push(pair));
  ids[0] = '999';
  const checked = await pending;
  assert.deepEqual(Array.from(checked, row => row.taskId), ['50', '51']);
  assert.deepEqual(follower.state.applied.map(row => row.taskId), ['1', '50', '51']);
  assert.deepEqual(progress, [[1, 2], [2, 2]]);
  assert.deepEqual(lead.state.reads, [['50', '51']]);
  assert.deepEqual(passive.state.applied.map(row => row.taskId), ['1']);
  assert.deepEqual(follower.state.reads, []);
  assert.deepEqual(other.state.reads, []);
  assert.equal([...keys.keys()].some(key => key.endsWith('.signal')), false);

  const direct = await lead.c.verify(['75']);
  assert.equal(direct[0].taskId, '75');
  assert.deepEqual(lead.state.applied, []);
  for (const ids of [null, [], [''], ['0'], ['00'], ['01'], ['1 '], [' 1'], ['1.0'], ['+1'], [1],
    [null], [{}], ['1', '1'], ['1', '2/'], Array(1)]) {
    await assert.rejects(follower.c.verify(ids));
  }
  assert.equal(lead.state.reads.length, 2);
  assert.equal(messages.filter(m => m.type === 'verify').length, fallback ? 0 : 1);

  const when = facts('1').at;
  lead.c.update({ id: '1', invalidate: true });
  advance(550);
  await settle();
  assert.equal(follower.state.invalid[0].at, when);
  assert.deepEqual(other.state.invalid, []);
  const previous = lead.c.elect();
  advance(120_001);
  await settle();
  assert.equal(lead.c.valid(previous), false);
  assert.notEqual(lead.c.elect(), previous);
  assert.equal(lead.state.changes, 1);
  assert.equal(follower.state.changes, 1);
  for (const page of [lead, follower, passive, other]) page.c.close();
  assert.equal(timers.size, 0);
}

{
  const { open, facts, bus, messages, advance } = fixture();
  const lead = open(), follower = open();
  await settle();
  lead.c.publish(facts('1'));
  await settle();
  bus.drop = m => m.type === 'rows' && !m.full && m.seq === 2;
  lead.c.publish(facts('2'));
  await settle();
  lead.c.publish(facts('3'));
  await settle();
  assert.deepEqual([...new Set(follower.state.applied.map(row => row.taskId))], ['1', '2', '3']);
  assert.equal(messages.filter(m => m.type === 'hello').length, 2);
  assert.equal(messages.at(-1).full, true);

  // Lose the final delta, too. No further Pull or task edit should be needed.
  bus.drop = m => m.type === 'rows' && !m.full && m.seq === 4;
  lead.c.publish(facts('4'));
  await settle();
  assert.equal(follower.state.applied.some(row => row.taskId === '4'), false);
  advance(6000);
  await settle();
  assert.equal(follower.state.applied.at(-1).taskId, '4');
  assert.equal(messages.filter(m => m.type === 'hello').length, 3);
  advance(6000);
  await settle();
  assert.equal(messages.filter(m => m.type === 'hello').length, 3, 'No full reads on healthy heartbeats');
  lead.c.close();
  follower.c.close();
}

{
  const { open, facts, messages, channels } = fixture();
  const lead = open(), follower = open();
  await settle();
  const result = [facts('1'), facts('2')];
  for (const bad of [null, [result[0]], [result[0], result[0]], [result[0], facts('3')],
    [result[0], { ...result[1], id: 'chat1' }], [result[0], { ...result[1], at: result[0].at - 1 }],
    [result[0], { ...result[1], facts: null }]]) {
    lead.hooks.verify = () => bad;
    await assert.rejects(follower.c.verify(['1', '2']));
  }
  const request = messages.find(m => m.type === 'verify');
  let calls = 0;
  lead.hooks.verify = () => { calls++; throw Error('private message'); };
  for (const ids of [['1', '01'], ['1', ' 2'], ['0'], [1]]) {
    [...channels][0].onmessage({ data: { ...request, ids } });
  }
  assert.equal(calls, 0);
  await assert.rejects(follower.c.verify(['1']));
  assert.equal(calls, 1);
  assert.equal(JSON.stringify(messages).includes('private message'), false);
  assert.deepEqual(follower.state.applied, []);
  lead.c.close();
  follower.c.close();
}

// A rapid restart can leave a reader record even though the previous
// process is gone. Without a browser lock, the lease must expire normally.
// A fresh verification can resume once, but no partial or stale decision.
for (const mode of ['unchanged', 'stale', 'partial', 'closed', 'timeout', 'again']) {
  const {open, advance, bus, messages, timers} = fixture();
  const lead = open(), next = mode === 'again' ? open() : null, follower = open();
  await settle();
  const ids = ['18', '21'];
  if (mode === 'partial') {
    lead.hooks.verify = (ids, active, progress) => {
      assert.ok(active());
      progress(1, ids.length);
      return new Promise(() => {});
    };
  } else bus.drop = message => message.type === 'verify';
  let checks = 0;
  const intent = () => { checks++; return mode !== 'stale'; };
  const pending = follower.c.verify(ids, () => {}, intent);
  const result = mode === 'unchanged' ? pending : assert.rejects(pending);
  ids[0] = '99';
  await settle();
  assert.equal(follower.state.reads.length, 0);
  if (mode === 'closed') follower.c.close();
  if (mode === 'timeout') {
    for (let n = 0; n < 6; n++) advance(5500);
  }
  lead.c.close();
  await settle();
  if (next) {
    assert.ok(next.c.own());
    next.c.close();
    await settle();
  }
  const rows = await result;
  if (mode === 'unchanged') {
    assert.deepEqual(Array.from(rows, row => row.taskId), ['18', '21']);
    assert.deepEqual(follower.state.reads, [['18', '21']]);
  } else assert.deepEqual(follower.state.reads, []);
  assert.equal(checks, ['unchanged', 'again', 'stale'].includes(mode) ? 1 : 0, mode);
  assert.equal(messages.filter(m => m.type === 'verify').length, next ? 2 : 1);
  follower.c.close();
  assert.equal(timers.size, 0);
}

{
  const { open, facts, timers } = fixture();
  const lead = open(), follower = open();
  const release = [];
  let wakes = 0;
  lead.hooks.resumeAudit = () => wakes++;
  lead.hooks.verify = ids => new Promise(resolve => release.push(() => resolve(ids.map(facts))));
  const one = lead.c.verify(['1', '2']);
  const two = follower.c.verify(['2', '3']);
  await settle();
  assert.equal(lead.c.deferAudit('4'), false);
  assert.equal(lead.c.deferAudit('1'), true);
  assert.equal(lead.c.deferAudit('2'), true);
  assert.equal(follower.c.deferAudit('2'), false);
  release[0]();
  await one;
  await settle();
  assert.equal(wakes, 1, 'One wake per deferred check, independent of the number of IDs');
  assert.equal(lead.c.deferAudit('1'), false);
  assert.equal(lead.c.deferAudit('2'), true, 'Overlapping request still needs the same task');
  release[1]();
  await two;
  await settle();
  assert.equal(wakes, 2);
  assert.equal(lead.c.deferAudit('2'), false);
  assert.equal(lead.c.deferAudit('3'), false);
  const quiet = lead.c.verify(['4']);
  release[2]();
  await quiet;
  await settle();
  assert.equal(wakes, 2, 'No additional audit when none was due');
  follower.c.close();
  lead.c.close();
  assert.equal(timers.size, 0);
}

for (const reason of ['timeout', 'owner', 'account', 'offline', 'pull', 'closed', 'hidden']) {
  const { open, facts, advance, timers, channels, messages } = fixture();
  const lead = open(), follower = open();
  let finish, active, report, wakes = 0;
  lead.hooks.resumeAudit = () => wakes++;
  lead.hooks.verify = (ids, current, progress) => new Promise(resolve => {
    active = current;
    report = progress;
    finish = () => resolve(ids.map(facts));
  });
  const pending = assert.rejects(follower.c.verify(['1', '2']));
  await settle();
  assert.ok(active());
  const request = messages.find(m => m.type === 'verify');
  [...channels][1].onmessage({ data: { ...request, type: 'verified', sender: 'other', to: request.sender,
    rows: ['1', '2'].map(facts) } });
  [...channels][0].onmessage({ data: { ...request, type: 'cancel', sender: 'other' } });
  assert.ok(active(), 'Other windows cannot cancel the decision');
  assert.equal(lead.c.deferAudit('1'), true);
  assert.equal(lead.c.deferAudit('2'), true);
  assert.equal(lead.c.deferAudit('3'), false);
  switch (reason) {
    case 'timeout':
      for (let i = 0; i < 3; i++) advance(9000);
      report(1, 2);
      await settle();
      for (let i = 0; i < 3; i++) advance(9000);
      assert.ok(active(), 'Real progress renews the inactivity deadline');
      report(1, 2);
      advance(4000);
      break;
    case 'owner':
      lead.document.hidden = true;
      lead.document.dispatchEvent(new Event('visibilitychange'));
      await settle();
      assert.ok(follower.c.own());
      break;
    case 'account':
      lead.state.account = 'portal.example.test~8';
      lead.c.elect();
      break;
    case 'offline':
      follower.navigator.onLine = false;
      follower.window.dispatchEvent(new Event('offline'));
      break;
    case 'pull': lead.c.update({ id: '2', invalidate: true }); break;
    case 'closed': follower.c.close(); break;
    case 'hidden':
      follower.document.hidden = true;
      follower.document.dispatchEvent(new Event('visibilitychange'));
      break;
  }
  await pending;
  await settle();
  assert.equal(active(), false, 'Reader stops after ' + reason);
  assert.equal(lead.c.deferAudit('1'), false, reason);
  assert.equal(lead.c.deferAudit('2'), false, reason);
  assert.equal(wakes, ['owner', 'account'].includes(reason) ? 0 : 1, reason);
  finish();
  await settle();
  assert.equal(messages.some(m => m.type === 'verified' && m.rows), false);
  assert.deepEqual(follower.state.applied.filter(row => !row.invalidated), []);
  lead.c.close();
  follower.c.close();
  assert.equal(timers.size, 0);
}
console.log('review coordinator: election, snapshot repair, verification, isolation and cancellation passed');
