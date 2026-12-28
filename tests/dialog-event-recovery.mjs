import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {chromium} from 'playwright';
import {collectPageErrors, startHarnessServer} from './lib/harness-server.mjs';

const fixture = readFileSync(new URL('./native-consistency-harness.html', import.meta.url), 'utf8');
const path = '/tests/native-consistency-harness.html';
const routePath = path + '?mode=tasks&nativeCatalog=1&nativeFirst=1&passThrough=1&lazyNative=1&skipInitialMount=1';
const injected = readFileSync(join(process.env.PENA_EXTENSION_DIR || 'extension', 'injected.js'), 'utf8')
  .replace('async function boot() {', match => match + "\nwindow.taskRevision = id => _dialogAutomationTaskRevisions.get(_getDialogTimeIdentityScopeKey()+':'+id)||0;");
const events = ['onAjaxSuccess', 'onPullEvent-tasks', 'SidePanel.Slider:onLoad', 'SidePanel.Slider:onOpenComplete',
  'SidePanel.Slider:onCloseComplete', 'onPullEvent-im', 'onPullEvent-im-v2'];

// Only the fixture's visibility and Bitrix event adapter change. The extension
// must reconnect using real document events, without the test calling its boot.
function instrumentPortal() {
  let hidden = true;
  Object.defineProperties(document, {
    visibilityState: {get: () => hidden ? 'hidden' : 'visible'},
    hidden: {get: () => hidden}
  });
  window.background = value => {
    hidden = value;
    document.dispatchEvent(new Event('visibilitychange'));
  };
  const active = new Set();
  const schedule = window.setTimeout.bind(window), cancel = window.clearTimeout.bind(window);
  window.setTimeout = (run, delay, ...args) => {
    if (run?.name !== 'armSidePanelEvents') return schedule(run, delay, ...args);
    const timer = schedule(() => { active.delete(timer); run(...args); }, delay);
    active.add(timer);
    return timer;
  };
  window.clearTimeout = timer => { active.delete(timer); cancel(timer); };
  window.probes = () => active.size;
  let pending = new Set(['onAjaxSuccess', 'onPullEvent-tasks', 'SidePanel.Slider:onLoad']);
  window.readyForEvents = () => pending.clear();
  const add = BX.addCustomEvent;
  window.reconnect = reset => {
    if (reset) window.nativeCustomEventHandlers = new Map();
    BX.addCustomEvent = (name, handler) => {
      if (pending.has(name)) throw new Error('Event adapter not ready');
      add(name, handler);
    };
    BX.removeCustomEvent = (name, handler) => {
      const list = nativeCustomEventHandlers.get(name) || [];
      nativeCustomEventHandlers.set(name, list.filter(fn => fn !== handler));
    };
  };
  window.reconnect(false);
}

const server = await startHarnessServer();
const browser = await chromium.launch({headless:true});
const bx = await browser.newPage({viewport:{width:1366, height:850}});
const errors = collectPageErrors(bx);
const counts = () => bx.evaluate(names => {
  const child = window.frames[0];
  const get = map => names.map(name => map.get(name)?.length || 0);
  return {child:get(child.nativeCustomEventHandlers), parent:get(topHandlers), probes:child.probes()};
}, events);
try {
  await bx.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== server.baseUrl) { errors.push(url.origin); return route.abort(); }
    if (url.pathname === '/parent') return route.fulfill({contentType:'text/html', body:
      '<script>window.BX={};window.topHandlers=new Map();</script>' +
      '<iframe width="1220" height="760" src="' + routePath + '"></iframe>'});
    if (url.pathname === path) return route.fulfill({contentType:'text/html', body:fixture.replace(
      '<script src="../extension/injected.js">', start => '<script>(' + instrumentPortal.toString() + ')()</script>' + start)});
    if (url.pathname === '/extension/injected.js') return route.fulfill({contentType:'application/javascript', body:injected});
    return route.continue();
  });
  const now = Date.now();
  await bx.clock.install({time:new Date(now-60000)});
  await bx.clock.pauseAt(new Date(now));
  await bx.goto(server.baseUrl + '/parent');
  await bx.clock.fastForward(950);
  const zero = events.map(() => 0), single = events.map(() => 1);
  assert.deepEqual(await counts(), {child:zero, parent:zero, probes:0});
  await bx.evaluate(() => window.frames[0].background(false));
  await bx.clock.fastForward(100);
  assert.deepEqual(await counts(), {child:[0,0,0,1,1,1,1], parent:zero, probes:1});
  await bx.evaluate(() => window.frames[0].readyForEvents());
  await bx.clock.fastForward(600);
  assert.deepEqual(await counts(), {child:single, parent:zero, probes:1});
  await bx.evaluate(() => {
    BX.addCustomEvent = (name, callback) => topHandlers.set(name, [...(topHandlers.get(name) || []), callback]);
    BX.removeCustomEvent = (name, callback) => topHandlers.set(name, topHandlers.get(name).filter(fn => fn !== callback));
  });
  await bx.clock.fastForward(600);
  const connected = {child:single, parent:single, probes:1};
  assert.deepEqual(await counts(), connected, 'Late parent should not wait for the 5 second check');
  await bx.evaluate(() => {
    const tab = window.frames[0];
    for (let i = 0; i < 32; i++) tab.dispatchEvent(new tab.PopStateEvent('popstate'));
    for (let i = 0; i < 10; i++) { tab.background(true); tab.background(false); }
  });
  assert.deepEqual(await counts(), connected);
  await bx.clock.fastForward(5200);
  assert.deepEqual(await counts(), connected);
  for (const reset of [false, true]) {
    await bx.evaluate(reset => window.frames[0].reconnect(reset), reset);
    await bx.clock.fastForward(5100);
    assert.deepEqual(await counts(), connected);
    const delivered = await bx.evaluate(reset => {
      const tab = window.frames[0], id = reset ? '77091' : '77092';
      const previous = tab.taskRevision(id);
      for (const fn of tab.nativeCustomEventHandlers.get('onPullEvent-tasks')) {
        fn('task_update', {TASK_ID:id, FIELDS_AFTER:{ID:id, STATUS:'5'}});
      }
      return tab.taskRevision(id) - previous;
    }, reset);
    assert.equal(delivered, 1, 'A task update must be processed once');
  }
  await bx.evaluate(() => window.frames[0].background(true));
  await bx.clock.fastForward(5400);
  assert.deepEqual(await counts(), {...connected, probes:0});
  await bx.evaluate(() => window.frames[0].background(false));
  assert.deepEqual(await counts(), connected);
  await bx.evaluate(() => {
    const tab = window.frames[0];
    tab.dispatchEvent(new tab.PageTransitionEvent('pagehide', {persisted:true}));
  });
  assert.deepEqual(await counts(), {child:zero, parent:zero, probes:0});
  await bx.evaluate(() => {
    const tab = window.frames[0];
    tab.dispatchEvent(new tab.PageTransitionEvent('pageshow', {persisted:true}));
  });
  assert.deepEqual(await counts(), connected);
  for (let i = 1; i <= 5; i++) {
    await bx.evaluate(url => new Promise(resolve => {
      const frame = document.querySelector('iframe');
      frame.addEventListener('load', () => resolve(), {once:true});
      frame.src = url;
    }), routePath + '&round=' + i);
    await bx.clock.fastForward(500);
    assert.deepEqual(await counts(), {child:zero, parent:zero, probes:0}, 'Detached frame leaked a subscription');
    await bx.evaluate(() => {
      window.frames[0].readyForEvents();
      window.frames[0].background(false);
    });
    assert.deepEqual(await counts(), connected);
  }
  await bx.evaluate(() => document.querySelector('iframe').remove());
  assert.deepEqual(await bx.evaluate(names => names.map(name => topHandlers.get(name)?.length || 0), events), zero);
  assert.deepEqual(errors, []);
  console.log('PASS hidden startup, partial Bitrix registration, late top frame, 32 routes, 10 resumes, one timer, one delivery, history restore and frame teardown');
} finally {
  await browser.close();
  await server.close();
}
