import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { collectPageErrors, startHarnessServer } from './lib/harness-server.mjs';

// Only the Bitrix test page seeds data and delays replies. Load the extension's
// own scripts, handlers, timers and stylesheet, including the actual keyframes.
function seedTasks() {
  const key = 'pena.automation.v1.' + location.host + '~7.tasks';
  const storage = 'pena.dialogControl.v1.tasks', items = JSON.parse(localStorage.getItem(storage));
  localStorage.setItem(key + '.locks', JSON.stringify(items.map(item => item.id)));
  const rules = ['3', '5'].map(value => ({id: 'status-' + value, name: 'Статус ' + value, enabled: true,
    folderId: 'folder:state-' + value, match: 'all', conditions: [{field: 'status', op: 'eq', value}]}));
  localStorage.setItem(key, JSON.stringify({version: 1, rules, excludedIds: []}));
  for (const rule of rules) items.push({id: rule.folderId, type: 'folder', title: rule.name});
  const tasks = new Map();
  for (let index = 0; index < 108; index++) {
    const id = String(940000 + index), title = 'Задача ' + (index + 1);
    items.push({id: 'chat' + id, taskId: id, title, folderId: rules[0].folderId, automationHandled: true});
    const chat = { dialog_id: 'chat' + id, chat_id: Number(id), type: 'chat', title,
      entity_type: 'TASKS', entity_id: id, chat: {id, entity_type: 'TASKS', entity_id: id},
      counter: 0, message: {id: Number(id) + 40000, text: 'Обновлено', date: new Date().toISOString()} };
    recentEntries.push(chat);
    apiRecentEntries.push(chat);
    tasks.set(id, {id, chatId: id, title, status: '5', createdBy: '7'});
  }
  localStorage.setItem(storage, JSON.stringify(items));
  const method = BX.rest.callMethod.bind(BX.rest), batch = BX24.callBatch.bind(BX24);
  const calls = [], held = [];
  const ids = (name, params) => name === 'tasks.task.list' && Array.isArray(params.filter?.ID)
    && params.filter.ID.every(id => tasks.has(String(id))) && params.filter.ID.map(String);
  const hold = (keys, resolve) => {
    calls.push(keys);
    held.push(() => resolve({error: () => null, data: () => ({tasks: keys.map(id => tasks.get(id))})}));
  };
  BX.rest.callMethod = (name, params, callback, ...rest) => {
    const group = ids(name, params);
    if (group) return hold(group, callback);
    if (name === 'tasks.task.get' && tasks.has(String(params.taskId))) calls.push([String(params.taskId)]);
    return method(name, params, callback, ...rest);
  };
  BX24.callBatch = (jobs, callback, ...rest) => {
    const pages = Object.entries(jobs).map(([key, job]) => [key, ids(job.method, job.params)]);
    if (pages.some(([,group]) => !group)) return batch(jobs, callback, ...rest);
    const result = {};
    for (const [key, group] of pages) hold(group, response => {
      result[key] = response;
      if (Object.keys(result).length === pages.length) callback(result);
    });
  };
  window.progressPortal = {calls, held};
}

const server = await startHarnessServer();
const browser = await chromium.launch({headless: true});
const evidence = 'tests/artifacts/proposal-103/review-progress';
mkdirSync(evidence, {recursive: true});
const fixture = readFileSync(new URL('native-consistency-harness.html', import.meta.url), 'utf8');
const html = fixture.replace('<script src="../extension/native-catalog.js">', start =>
  '<script>(' + seedTasks.toString() + ')()</script>' + start);
const bx = await browser.newPage({viewport: {width: 1280, height: 800}});
const errors = collectPageErrors(bx);
bx.setDefaultTimeout(4200);
const panel = bx.getByRole('dialog', {name: 'Автосортировка'});
const meter = bx.locator('.pena-review-collection');
const bar = meter.locator('progress');
async function open() {
  await bx.getByRole('button', {name:'Правила', exact:true}).click();
  const tab = panel.getByRole('tab', {name:'Пересортировка', exact:true});
  if (await tab.getAttribute('aria-selected') !== 'true') await tab.click();
}
try {
  await bx.route(/^https?:/, route => {
    const url = new URL(route.request().url());
    if (url.origin !== server.baseUrl) {
      errors.push('Unexpected request ' + url.href);
      return route.abort();
    }
    if (url.pathname === '/tests/native-consistency-harness.html') return route.fulfill({contentType:'text/html', body:html});
    return route.continue();
  });
  // Keep the three-second fallback timer independent of screenshot speed on CI.
  const now = Date.now();
  await bx.clock.install({time: new Date(now - 60_000)});
  await bx.clock.pauseAt(new Date(now));
  await bx.goto(server.baseUrl + '/tests/native-consistency-harness.html?mode=tasks&nativeCatalog=1&passThrough=1&lazyNative=1');
  await bx.clock.runFor(400);
  await bx.waitForFunction(() => window.__ANITREC_RUNNING__ && window.nativeCustomEventHandlers.get('onPullEvent-tasks')?.length);
  await open();
  await bx.evaluate(()=>document.fonts.ready);
  const geometry=()=>panel.evaluate(root=>{
    const scroll=root.querySelector('.pena-automation-scroll');
    const rect=selector=>{
      const el=root.querySelector(selector);
      if(!el)return null;
      const {x,y,width,height}=el.getBoundingClientRect();
      return [x,y,width,height];
    };
    return {scrollTop:scroll.scrollTop,scroll:rect('.pena-automation-scroll'),tabs:rect('.pena-automation-tabs'),
      auto:rect('.pena-automation-auto-accept'),exclusions:rect('.pena-automation-exclusions-toggle'),
      actions:rect('.pena-automation-bulk'),first:rect('.pena-automation-ticket')};
  });
  const before=await geometry();
  assert.equal(await panel.locator('progress').count(),0);
  await bx.clock.runFor(780);
  await bar.waitFor();
  assert.deepEqual(await geometry(),before,'The initial toast must not replace the panel or move controls');
  assert.equal(await panel.locator('.pena-automation-scroll progress').count(),0);
  assert.deepEqual(await bar.evaluate(el=>{
    const region=el.closest('.pena-review-toast'),style=getComputedStyle(region);
    return [style.position,style.pointerEvents,Boolean(region.closest('.pena-automation-scroll'))];
  }),['fixed','none',false]);
  await bx.waitForFunction(() => progressPortal.held.length >= 2);
  assert.equal(await bar.getAttribute('max'), '108');
  assert.equal(await bar.getAttribute('value'), '0');
  assert.deepEqual(await meter.locator('.pena-review-values > span').allTextContents(), ['0%', '0 из 108']);
  await bx.evaluate(() => progressPortal.held.splice(0, 2).reverse().forEach(reply => reply()));
  await bx.clock.runFor(350);
  await bx.waitForFunction(() => document.querySelector('.pena-review-collection progress')?.value === 100);
  await bx.waitForFunction(() => progressPortal.held.length === 1);
  await bx.evaluate(() => document.fonts.ready);
  const frames = [];
  const at = async (time, label) => {
    const state = await meter.evaluate((box, time) => {
      const scores = Array.from(box.querySelectorAll('.pena-review-values > span'));
      const style = el => getComputedStyle(el);
      const pos = el => {
        const r = el.getBoundingClientRect();
        return [r.left, r.top, r.width, r.height];
      };
      const players = scores.flatMap(el => el.getAnimations());
      for (const animation of players) {
        animation.pause();
        animation.currentTime = time;
      }
      const progress = box.querySelector('progress');
      return {
        time, width: innerWidth, text: scores.map(el => el.textContent),
        opacity: scores.map(el => Number(style(el).opacity)),
        duration: players.map(anim => anim.effect.getTiming().duration),
        loop: players.every(anim => anim.effect.getTiming().iterations === Infinity),
        positions: scores.map(pos), title: pos(box.querySelector('div > span')),
        meter: pos(box), bar: pos(progress), scroll: box.scrollWidth - box.clientWidth,
        name: progress.getAttribute('aria-valuetext'), value: progress.value, max: progress.max
      };
    }, time);
    frames.push(state);
    if (label) await panel.screenshot({path:join(evidence, 'progress-' + label + '.png')});
    return state;
  };
  await at(500,'desktop');
  await bx.setViewportSize({width:360,height:800});
  const first = await at(500,'percent');
  const start = await at(0);
  for (let time = 1600; time <= 2200; time += 20) {
    await at(time, time === 1780 ? 'out' : time === 1900 ? 'in' : '');
  }
  const next = await at(2500,'count');
  const repeated = await at(4000);
  const steady = frames.filter(f => f.width === 360);
  await bx.emulateMedia({reducedMotion: 'reduce'});
  const still = await at(2500,'reduced');
  writeFileSync(join(evidence, 'progress-motion.json'), JSON.stringify(frames,null,2));
  for (const frame of frames) {
    assert.deepEqual([frame.value, frame.max], [100,108]);
    assert.deepEqual(frame.text, ['92%', '100 из 108']);
    assert.match(frame.name, /100 из 108.*92%/);
    assert.ok(frame.scroll <= 1 && frame.meter[0] >= 0 && frame.meter[0]+frame.meter[2] <= frame.width+1);
    const end = r => r[0] + r[2];
    for (const rect of frame.positions) {
      assert.ok(end(frame.title) < rect[0] && end(rect) <= end(frame.meter), 'Clipped or overlapping counter');
    }
  }
  for (const frame of steady) {
    assert.deepEqual(frame.duration, [4000,4000]);
    assert.ok(frame.loop);
    assert.deepEqual(frame.bar, first.bar, 'Changing the counter moved the progress bar');
    assert.deepEqual(frame.title, first.title, 'Changing the counter moved the title');
    assert.equal(Math.min(...frame.opacity), 0, 'Both values overlap during the transition');
  }
  assert.deepEqual(start.opacity, [1,0]);
  assert.deepEqual(first.opacity, [1,0]);
  assert.deepEqual(next.opacity, [0,1]);
  assert.deepEqual(repeated.opacity, [1,0]);
  const fade = steady.filter(f => f.time >= 1600 && f.time <= 2200);
  for (const index of [0,1]) {
    const values = fade.map(f => f.opacity[index]);
    assert.ok(values.filter(v => v > 0 && v < 1).length >= 3, 'Counter switched without fading');
    assert.deepEqual(values, [...values].sort((a,b) => index ? a-b : b-a));
  }
  assert.ok(fade.filter(f => Math.max(...f.opacity) === 0).length <= 1, 'An empty frame became a pause');
  assert.deepEqual(still.duration, []);
  assert.deepEqual(still.opacity, [1,1]);
  assert.ok(still.positions[0][0]+still.positions[0][2] < still.positions[1][0]);
  await bx.evaluate(() => progressPortal.held.shift()());
  await bx.clock.runFor(400);
  await bx.waitForFunction(() => document.querySelectorAll('.pena-automation-ticket-heading input:enabled').length === 108);
  assert.equal(await bx.evaluate(() => new Set(progressPortal.calls.flat()).size), 108);
  assert.equal(await panel.locator('progress').count(), 0);
  await bx.evaluate(() => {
    progressPortal.flashes = [];
    const observer = new MutationObserver(changes => {
      for (const change of changes) for (const node of change.addedNodes) {
        if (node.nodeType !== 1) continue;
        const selector = '.pena-review-progress, .pena-automation-tickets progress';
        const progress = node.matches(selector) ? node : node.querySelector(selector);
        if (progress) progressPortal.flashes.push(progress.outerHTML);
      }
    });
    observer.observe(document.body,{subtree:true, childList:true});
  });
  await bx.emulateMedia({reducedMotion:'no-preference'});
  for (let i = 0; i < 5; i++) {
    await panel.getByRole('button', {name:'Закрыть', exact:true}).click();
    await open();
    await bx.clock.runFor(810);
    assert.equal(await panel.locator('.pena-automation-ticket-heading input:enabled').count(), 108);
    assert.match(await panel.locator('.pena-automation-bulk [role=status]').textContent(), /0 из 108/);
  }
  const warm = await bx.evaluate(() => ({pages:progressPortal.calls.map(c => c.length), flashes:progressPortal.flashes}));
  assert.deepEqual(warm, {pages:[50,50,8], flashes:[]});

  // A slow confirmation must replace neither the cards nor their scroll range.
  // Only a fresh response may finish the operation. Closing cancels it.
  await bx.setViewportSize({width:1280,height:800});
  await panel.locator('.pena-automation-bulk input').check();
  await panel.locator('.pena-automation-bulk button').first().click();
  await bx.clock.runFor(350);
  assert.equal(await panel.locator('progress').count(),0);
  await panel.locator('.pena-automation-scroll').evaluate(el=>{el.scrollTop=310;});
  await bx.clock.runFor(90);
  const selected=await geometry();
  assert.equal(selected.scrollTop,310);
  await bx.clock.runFor(1550);
  await bx.waitForFunction(()=>progressPortal.held.length>=2);
  const checking=panel.locator('.pena-review-toast progress:visible');
  await checking.waitFor();
  assert.deepEqual(await geometry(),selected,'Verification moved selected cards or controls');
  assert.equal(await panel.locator('.pena-automation-scroll progress').count(),0);
  assert.equal(await checking.getAttribute('max'),'108');
  assert.equal(await checking.getAttribute('value'),'0');
  await panel.screenshot({path:join(evidence,'progress-approval.png')});
  await bx.evaluate(()=>progressPortal.held.splice(0,2).forEach(reply=>reply()));
  await bx.clock.runFor(180);
  const outstanding=await bx.evaluate(()=>progressPortal.held.length);
  assert.equal(outstanding,1);
  // The SDK releases a full three-page batch atomically, and two independent
  // pages incrementally. Neither mode may make up intermediate progress.
  assert.ok([0,100].includes(await checking.evaluate(bar=>bar.value)));
  assert.deepEqual(await geometry(),selected,'A new packet moved selected cards or changed scroll');
  await panel.getByRole('button', {name:'Закрыть',exact:true}).click();
  await bx.evaluate(()=>progressPortal.held.splice(0).forEach(reply=>reply()));
  await bx.clock.runFor(800);
  assert.equal(await bx.locator('.pena-review-toast').count(),0);
  await open();
  await bx.clock.runFor(800);
  assert.equal(await panel.locator('.pena-automation-ticket-heading input:enabled').count(),108,'Closing mid-check must not move any selected task');
  assert.equal(await panel.locator('progress').count(),0);
  assert.deepEqual(errors, []);
  console.log('PASS: 108 tasks, sequential four-second fade, reduced motion, 360px, 5 warm reopens, no shifts, cancelled approval', warm);
} catch (error) {
  console.error(await bx.evaluate(() => ({ready:window.__ANITREC_RUNNING__,calls:window.progressPortal?.calls.map(ids=>ids.length),
    held:window.progressPortal?.held.length, text:document.querySelector('.pena-automation-tickets')?.innerText.slice(0,350)})), errors);
  throw error;
} finally {
  await browser.close();
  await server.close();
}
