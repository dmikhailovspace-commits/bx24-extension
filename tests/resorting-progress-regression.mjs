import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { collectPageErrors, startHarnessServer } from './lib/harness-server.mjs';

// Only the Bitrix test page seeds data and delays replies. Load the extension's
// own scripts, handlers, timers and stylesheet, including the actual keyframes.
function seedTasks(count) {
  const key = 'pena.automation.v1.' + location.host + '~7.tasks';
  const storage = 'pena.dialogControl.v1.tasks', items = JSON.parse(localStorage.getItem(storage));
  localStorage.setItem(key + '.locks', JSON.stringify(items.map(item => item.id)));
  const rules = ['3', '5'].map(value => ({id: 'status-' + value, name: 'Статус ' + value, enabled: true,
    folderId: 'folder:state-' + value, match: 'all', conditions: [{field: 'status', op: 'eq', value}]}));
  localStorage.setItem(key, JSON.stringify({version: 1, rules, excludedIds: []}));
  for (const rule of rules) items.push({id: rule.folderId, type: 'folder', title: rule.name});
  const tasks = new Map();
  function add(items,count) {
    for (let i = 0; i < count; i++) {
      const index = tasks.size;
      const id = String(940000 + index), title = 'Задача ' + (index + 1);
      items.push({id: 'chat' + id, taskId: id, title, folderId: rules[0].folderId, automationHandled: true});
      const chat = { dialog_id: 'chat' + id, chat_id: Number(id), type: 'chat', title,
        entity_type: 'TASKS', entity_id: id, chat: {id, entity_type: 'TASKS', entity_id: id},
        counter: 0, message: {id: Number(id) + 40000, text: 'Обновлено', date: new Date().toISOString()} };
      recentEntries.push(chat);
      apiRecentEntries.push(chat);
      tasks.set(id, {id, chatId: id, title, status: '5', createdBy: '7'});
    }
  }
  add(items,count);
  localStorage.setItem(storage, JSON.stringify(items));
  const method = BX.rest.callMethod.bind(BX.rest), batch = BX24.callBatch.bind(BX24);
  const calls = [], held = [];
  const ids = (name, params) => name === 'tasks.task.list' && Array.isArray(params.filter?.ID)
    && params.filter.ID.every(id => tasks.has(String(id))) && params.filter.ID.map(String);
  const hold = (keys, resolve) => {
    calls.push(keys);
    held.push(() => resolve({error: () => null, data: () => ({tasks: keys.filter(id=>!window.progressPortal.hidden.has(id)).map(id => tasks.get(id))})}));
  };
  BX.rest.callMethod = (name, params, callback, ...rest) => {
    const group = ids(name, params);
    if (group) return hold(group, callback);
    if (name === 'tasks.task.get' && tasks.has(String(params.taskId))) {
      const id=String(params.taskId);
      calls.push([id]);
      if(window.progressPortal.hidden.has(id)) {
        const error=window.progressPortal.hidden.get(id);
        return setTimeout(()=>callback({error:()=>error}),45);
      }
    }
    return method(name, params, callback, ...rest);
  };
  BX24.callBatch = (jobs, callback, ...rest) => {
    const hidden=window.progressPortal.hidden;
    if (Object.values(jobs).every(job=>job.method==='tasks.task.get' && hidden.has(String(job.params.taskId)))) {
      const results={};
      for(const [key,job] of Object.entries(jobs))results[key]={error:()=>hidden.get(String(job.params.taskId))};
      window.progressPortal.accessBatches++;
      return setTimeout(()=>callback(results),40);
    }
    const pages = Object.entries(jobs).map(([key, job]) => [key, ids(job.method, job.params)]);
    if (pages.some(([,group]) => !group)) return batch(jobs, callback, ...rest);
    const result = {};
    for (const [key, group] of pages) hold(group, response => {
      result[key] = response;
      if (Object.keys(result).length === pages.length) callback(result);
    });
  };
  window.progressPortal = {calls, held, hidden:new Map(), accessBatches:0,
    append(count) {
      const rows=JSON.parse(localStorage.getItem(storage));
      add(rows,count);
      const newValue=JSON.stringify(rows);
      localStorage.setItem(storage,newValue);
      window.dispatchEvent(new StorageEvent('storage',{key:storage,newValue}));
      document.dispatchEvent(new Event('pena-automation-facts-changed'));
    },
    moved:()=>JSON.parse(localStorage.getItem(storage)).filter(row=>row.folderId===rules[1].folderId).length
  };
}

const server = await startHarnessServer();
const browser = await chromium.launch({headless: true});
const evidence = 'tests/artifacts/proposal-103/review-progress';
mkdirSync(evidence, {recursive: true});
const fixture = readFileSync(new URL('native-consistency-harness.html', import.meta.url), 'utf8');
const html = count => fixture.replace('<script src="../extension/native-catalog.js">', start =>
  '<script>(' + seedTasks.toString() + ')(' + count + ')</script>' + start);
const bx = await browser.newPage({viewport: {width: 1280, height: 800}});
const errors = collectPageErrors(bx);
bx.setDefaultTimeout(4200);
const panel = bx.getByRole('dialog', {name: 'Автосортировка'});
const meter = bx.locator('.pena-review-collection');
const bar = meter.locator('progress');
async function open(page=bx) {
  await page.getByRole('button', {name:'Правила', exact:true}).click();
  const tab = page.getByRole('dialog', {name:'Автосортировка'}).getByRole('tab', {name:'Пересортировка', exact:true});
  if (await tab.getAttribute('aria-selected') !== 'true') await tab.click();
}
async function routeFixture(page,count,errors) {
  await page.route(/^https?:/, route => {
    const url = new URL(route.request().url());
    if (url.origin !== server.baseUrl) {
      errors.push('Unexpected request ' + url.href);
      return route.abort();
    }
    if (url.pathname === '/tests/native-consistency-harness.html') return route.fulfill({contentType:'text/html', body:html(count)});
    return route.continue();
  });
}

async function loadCatalog(page,count,errors) {
  await routeFixture(page,count,errors);
  const now=Date.now();
  await page.clock.install({time:new Date(now-60000)});
  await page.clock.pauseAt(new Date(now));
  await page.goto(server.baseUrl+'/tests/native-consistency-harness.html?mode=tasks&nativeCatalog=1&nativeFirst=1&passThrough=1&lazyNative=1');
  await page.clock.runFor(420);
}

async function accessChanges() {
  for (const count of [1,3,0]) {
    const denied=count>0, available=12-count;
    const page=await browser.newPage({viewport:{width:920,height:700}});
    const errors=collectPageErrors(page);
    page.setDefaultTimeout(4500);
    try {
      await loadCatalog(page,12,errors);
      await open(page);
      await page.evaluate(count=>{
        for(let i=0;i<Math.max(count,1);i++)progressPortal.hidden.set(String(940000+i),count ?
          {error:'ACCESS_DENIED',error_description:'Access denied'} :
          {error:'ACCESS_DENIED',error_description:'Access denied to this method'});
        progressPortal.held.splice(0).forEach(reply=>reply());
      },count);
      await page.clock.runFor(1200);
      const panel=page.getByRole('dialog',{name:'Автосортировка'});
      const auto=panel.locator('.pena-automation-auto-accept input');
      const status=panel.locator('.pena-automation-bulk [role=status]');
      const cards=panel.locator('.pena-automation-ticket-heading input:enabled');
      assert.equal(await cards.count(),12-Math.max(count,1));
      assert.equal(await page.evaluate(()=>progressPortal.accessBatches),count===3 ? 1 : 0);
      assert.equal(await page.evaluate(()=>progressPortal.calls.filter(ids=>ids.length===1).length),Math.max(count,1));
      assert.equal(await auto.isChecked(),false);
      assert.equal(await auto.isEnabled(),denied);
      assert.equal(await status.innerText(),denied ? 'Выбрано: 0 из '+available : 'Выбрано: 0');
      if(!denied){ assert.deepEqual(errors,[]); continue; }
      await cards.first().check();
      assert.equal(await page.locator('.pena-review-toast:visible').count(),0);
      const reads=await page.evaluate(()=>progressPortal.calls.length);
      await panel.getByRole('button',{name:'Закрыть',exact:true}).click();
      await open(page);
      await page.clock.runFor(900);
      assert.equal(await page.evaluate(()=>progressPortal.calls.length),reads);
      assert.equal(await status.innerText(),'Выбрано: 0 из '+available);
      await cards.first().check();
      await page.evaluate(()=>progressPortal.hidden.clear());
      await page.clock.fastForward(61000);
      await page.clock.runFor(450);
      await page.evaluate(()=>progressPortal.held.splice(0).forEach(reply=>reply()));
      await page.clock.runFor(500);
      assert.equal(await status.innerText(),'Выбрано: 1 из 12');
      assert.equal(await cards.count(),12);
      assert.equal(await page.evaluate(()=>progressPortal.moved()),0);
      assert.equal(await auto.isChecked(),false);
      assert.deepEqual(errors,[]);
    } finally {await page.close();}
  }
  console.log('PASS: isolated task denial, method denial, warm reopen, recovery without automatic moves');
}

async function changingRulesView() {
  const page=await browser.newPage({viewport:{width:360,height:640}});
  const errors=collectPageErrors(page);
  page.setDefaultTimeout(4500);
  try {
    await loadCatalog(page,149,errors);
    await open(page);
    await page.clock.runFor(850);
    const panel=page.getByRole('dialog',{name:'Автосортировка'});
    const auto=panel.locator('.pena-automation-auto-accept input');
    const status=panel.locator('.pena-automation-bulk [role=status]');
    const cards=panel.locator('.pena-automation-ticket-heading input:enabled');
    for(const checked of [50,100]){
      await page.evaluate(()=>progressPortal.held.shift()());
      await page.clock.runFor(450);
      assert.equal(await cards.count(),checked);
    }
    await cards.first().check();
    for(const name of ['Инфо','Пересортировка'])await panel.getByRole('tab',{name,exact:true}).click();
    await page.clock.runFor(200);
    assert.equal(await cards.count(),100);
    assert.equal(await status.innerText(),'Выбрано: 1');
    await page.evaluate(()=>progressPortal.held.shift()());
    await page.clock.runFor(400);
    assert.equal(await status.innerText(),'Выбрано: 1 из 149');
    // A new read begins after the confirmation dialog opens. Neither
    // the older visible set nor the incoming packet authorizes automation.
    await auto.click();
    const enable=page.getByRole('button',{name:'Включить и перенести',exact:true});
    await enable.waitFor();
    await page.evaluate(()=>progressPortal.append(2));
    await page.clock.runFor(520);
    assert.equal(await page.evaluate(()=>progressPortal.held.length),1);
    await enable.click();
    await page.clock.runFor(250);
    assert.equal(await auto.isChecked(),false);
    await page.evaluate(()=>progressPortal.held.splice(0).forEach(reply=>reply()));
    await page.clock.runFor(700);
    assert.equal(await page.evaluate(()=>progressPortal.moved()),0);
    assert.equal(await status.innerText(),'Выбрано: 1 из 151');
    assert.equal(await auto.isEnabled(),true);
    assert.deepEqual(errors,[]);
  } finally { await page.close(); }
}

async function coldPackets(first, stall) {
  const page=await browser.newPage({viewport:{width:1280,height:800}});
  const errors=collectPageErrors(page);
  page.setDefaultTimeout(4500);
  try {
    await loadCatalog(page,650,errors);
    await page.waitForFunction(()=>window.progressPortal.held.length===13);
    const panel=page.getByRole('dialog',{name:'Автосортировка'});
    const progress=panel.locator('.pena-review-toast progress:visible');
    const actions=panel.locator('.pena-automation-bulk');
    const cards=panel.locator('.pena-automation-ticket-heading input:enabled');
    const status=actions.locator('[role=status]');
    const release=()=>page.evaluate(first=>{
      progressPortal.held.splice(first===350 ? 0 : 7, first/50).forEach(reply=>reply());
    },first);
    // One order arrives before the panel opens. The other arrives mid-toast.
    if(first===300)await release();
    await page.clock.runFor(170);
    await open(page);
    await page.clock.runFor(850);
    if(first===350) {
      assert.equal(await progress.getAttribute('value'),'0');
      await release();
      await page.clock.runFor(200);
    }
    const verify=async()=>{
      assert.equal(await progress.getAttribute('max'),'650');
      assert.equal(await progress.getAttribute('value'),String(first));
      assert.equal(await cards.count(),first,'Independent actions must not wait for the next packet');
      assert.equal(await status.innerText(),'Выбрано: 0','First packet appeared as a complete selection');
      assert.equal(await panel.locator('.pena-automation-auto-accept input').isDisabled(),true);
    };
    await verify();
    await panel.getByRole('button',{name:'Закрыть',exact:true}).click();
    await open(page);
    await page.clock.runFor(150);
    await verify();
    if(stall){
      await page.clock.runFor(3100);
      assert.equal(await progress.count(),0);
      assert.equal(await cards.count(),first,'One late packet held verified actions');
      await cards.first().check();
      assert.equal(await status.innerText(),'Выбрано: 1');
    } else if(first===350) {
      // Total time exceeds three seconds, time since progress does not.
      await page.clock.runFor(1910);
      await verify();
    }
    const positions=async()=>{
      const byWidth=[];
      for(const width of [320,360,460,530,620,720,1280]){
        await page.setViewportSize({width,height:800});
        byWidth.push(await panel.evaluate(root=>{
          const bulk=root.querySelector('.pena-automation-bulk');
          const rect=el=>{
            const {x,y,width,height}=el.getBoundingClientRect();
            return [x,y,width,height];
          };
          return [rect(bulk),...Array.from(bulk.querySelectorAll('button'),rect),
            rect(root.querySelector('.pena-automation-ticket'))];
        }));
      }
      return byWidth;
    };
    const track=first===350 && !stall;
    const initialPositions=track && await positions();
    if(track){
      await actions.locator('input').check();
      assert.deepEqual(await positions(),initialPositions,'Selecting an incomplete set moved the toolbar');
    }
    const total=first===300 ? 750 : 650;
    if(total>650){
      await page.evaluate(()=>progressPortal.append(100));
      await page.clock.runFor(500);
      await verify();
      await page.evaluate(()=>progressPortal.held.splice(0,7).forEach(reply=>reply()));
      await page.clock.runFor(450);
      assert.equal(await cards.count(),650);
      assert.equal(await status.innerText(),'Выбрано: 0','Later arrivals still require verification');
    }
    await page.evaluate(()=>progressPortal.held.splice(0).forEach(reply=>reply()));
    await page.clock.runFor(480);
    assert.equal(await cards.count(),total);
    assert.equal(await panel.locator('.pena-automation-auto-accept input').isEnabled(),true);
    assert.equal(await status.innerText(),'Выбрано: '+(track ? first : Number(stall))+' из '+total);
    if(track){
      assert.deepEqual(await positions(),initialPositions,'Publishing the total moved the toolbar');
      await actions.locator('input').check();
      assert.equal(await status.innerText(),'Выбрано: 650 из 650');
      assert.deepEqual(await positions(),initialPositions,'Changing the confirmation label moved the toolbar');
    }
    assert.equal(await panel.locator('progress').count(),0);
    assert.deepEqual(await page.evaluate(()=>[progressPortal.calls.length,new Set(progressPortal.calls.flat()).size]),[total/50,total]);
    assert.deepEqual(errors,[]);
  } finally { await page.close(); }
}
try {
  await routeFixture(bx,108,errors);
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
  assert.equal(await panel.locator('.pena-automation-auto-accept input').isDisabled(),true);
  assert.deepEqual(await meter.locator('.pena-review-values > span').allTextContents(), ['0%', '0 из 108']);
  await bx.evaluate(() => progressPortal.held.splice(0, 2).reverse().forEach(reply => reply()));
  await bx.clock.runFor(350);
  await bx.waitForFunction(() => document.querySelector('.pena-review-collection progress')?.value === 100);
  await bx.waitForFunction(() => progressPortal.held.length === 1);
  assert.equal(await panel.locator('.pena-automation-auto-accept input').isDisabled(),true,'A hidden partial list must not bypass verification');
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
  await accessChanges();
  await changingRulesView();
  await coldPackets(350,false);
  await coldPackets(300,false);
  await coldPackets(350,true);
  console.log('PASS: 149 to 151 and 650 to 750 tasks, both packet orders, late approval, reopening and stalled packets');
  console.log('PASS: 108 tasks, sequential four-second fade, reduced motion, 360px, 5 warm reopens, no shifts, cancelled approval', warm);
} catch (error) {
  console.error(await bx.evaluate(() => ({ready:window.__ANITREC_RUNNING__,calls:window.progressPortal?.calls.map(ids=>ids.length),
    held:window.progressPortal?.held.length, text:document.querySelector('.pena-automation-tickets')?.innerText.slice(0,350)})), errors);
  throw error;
} finally {
  await browser.close();
  await server.close();
}
