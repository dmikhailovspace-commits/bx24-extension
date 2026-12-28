import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { collectPageErrors, startHarnessServer } from './lib/harness-server.mjs';
import { report } from './lib/report-fixture.mjs';

// Start on a third task so both accidentally shown and accidentally saved old results are observable.
const warm = '103', stale = '101';
const dayRows = id => id ? [{taskId:id, seconds:id === warm ? 1800 : 3600}] : [];
const blankReport = (from,to) => `<div class="page__workarea-content">
  <form action="/services/timecontrol-new/" method="get">
    <input name="date_from" value="${from}"><input name="date_to" value="${to}">
    <select name="period"></select><input name="task_id" value="">
    <div class="task_departments"><input name="user_id[]" checked value="7"></div>
    <div class="task_groups"><input name="group[]" value="1"></div>
    <input type="submit"><a class="submit">Сброс</a>
  </form>
</div><aside class="page__sidebar"></aside>`;
function reportHtml(id, from, to) {
  if (!id) return blankReport(from, to);
  const duration = id === warm ? '0 : 30' : '1 : 00';
  return report(to, '7', [[id, '1', duration]], duration);
}
const at = key => '.pena-native-time-' + key;
const preview = 'pena.timeToday.v1.';
const fixture = '/tests/native-consistency-harness.html?mode=chats&passThrough=1&taskCatalogRows=100';

async function prepare(bx, origin) {
  await bx.goto(origin + fixture);
  await bx.waitForFunction(() => document.querySelector('.pena-native-time-button-label')?.textContent === 'Сегодня 0:30');
  // Extra journal records are deliberate. Only module rows are eligible for the day.
  await bx.evaluate(() => {
    const day = timePortalDateKey();
    window.timeSeedItems = ['101','102','103'].map(id => ({
      ID:'20'+id, TASK_ID:id, USER_ID:'7', SECONDS:id === '103' ? 1800 : 3600, CREATED_DATE:day+'T10:00:00+03:00'
    }));
  });
  await bx.locator(at('button')).click();
  const toggle = bx.locator(at('tracked-toggle'));
  if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click();
  await bx.locator('[data-pena-entry="103:20103"]').waitFor({state:'visible'});
  await waitSaved(bx, warm);
  await bx.evaluate(prefix => {
    const key = prefix + location.host + '~7';
    window.timeRestCalls.length = 0;
    window.historyOfReports = { labels:[], entries:[], saved:[] };
    const observe = () => {
      const label = document.querySelector('.pena-native-time-button-label')?.textContent;
      if (label && historyOfReports.labels.at(-1) !== label) historyOfReports.labels.push(label);
      const id = document.querySelector('.pena-native-time-entry-row')?.dataset.penaEntry;
      if (id && historyOfReports.entries.at(-1) !== id) historyOfReports.entries.push(id);
    };
    window.addEventListener('storage', event => {
      if (event.key === key && event.newValue) historyOfReports.saved.push(JSON.parse(event.newValue).tasks);
    });
    new MutationObserver(observe).observe(document.body, {childList:true, subtree:true, characterData:true});
    observe();
  }, preview);
}
async function waitSaved(bx, id) {
  await bx.waitForFunction(({key,tasks}) => {
    const saved = JSON.parse(localStorage.getItem(key + location.host + '~7') || 'null');
    return saved?.version === 2 && saved.tasks.length === tasks.length && tasks.every(({taskId,seconds},i) =>
      saved.tasks[i].taskId === taskId && saved.tasks[i].seconds === seconds);
  }, {key:preview,tasks:dayRows(id)});
}
const inspect = bx => bx.evaluate(prefix => {
  const text = key => document.querySelector('.pena-native-time-' + key)?.textContent;
  return {
    toolbar:text('button-label'), total:text('total-value'), entries:Array.from(document.querySelectorAll('.pena-native-time-entry-row'), row => row.dataset.penaEntry),
    calls:timeRestCalls.map(params => String(params[0])),
    saved:JSON.parse(localStorage.getItem(prefix + location.host + '~7')).tasks, history:historyOfReports
  };
},preview);

// Hold the real origin's preview lock in the fixture to order writes without
// guessing how quickly two CI browser processes can deliver their responses.
async function holdWrites(bx) {
  await bx.evaluate(async prefix => {
    const gate = Promise.withResolvers(), acquired = Promise.withResolvers();
    window.releasePreview = gate.resolve;
    navigator.locks.request(prefix + location.host + '~7', async () => {
      acquired.resolve();
      await gate.promise;
    });
    await acquired.promise;
  }, preview);
}

async function scenario(browser,origin,name,latest,lateWrite=false) {
  const context = await browser.newContext({timezoneId:'Europe/Moscow',viewport:{width:1250,height:850}});
  context.setDefaultTimeout(12000);
  await context.clock.install({time:new Date('2026-10-05T10:00:00Z')});
  const [a,b] = await Promise.all([context.newPage(),context.newPage()]);
  const errors = [collectPageErrors(a),collectPageErrors(b)];
  const gate = Promise.withResolvers(), calls = [[],[]];
  let running = false;
  try {
    await context.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname !== '/services/timecontrol-new/') return route.continue();
      const first = route.request().frame().page() === a;
      const query = url.searchParams;
      const from = query.get('date_from'), to = query.get('date_to');
      const hold = running && first && !calls[0].length;
      if (running) calls[first ? 0 : 1].push([from, to, query.get('user_id[]')]);
      const body = reportHtml(!running ? warm : hold ? stale : latest, from, to);
      if (hold) await gate.promise;
      await route.fulfill({contentType:'text/html',body});
    });
    await prepare(a,origin);
    await prepare(b,origin);
    if (lateWrite) await holdWrites(a);
    running = true;
    // A's report was generated earlier. Let B finish its independent
    // refresh before delivering A's bytes. Vary when the new result is saved.
    await Promise.all([a.waitForRequest('**/services/timecontrol-new/**'),a.locator(at('refresh')).click()]);
    await b.locator(at('refresh')).click();
    if (lateWrite) {
      await b.waitForFunction(async prefix =>
        document.querySelector('.pena-native-time-button-label')?.textContent === 'Сегодня 0:00' &&
        (await navigator.locks.query()).pending.some(lock => lock.name === prefix + location.host + '~7'), preview);
    } else {
      await waitSaved(b,latest);
    }
    assert.equal(calls[0].length, 1);
    gate.resolve();
    await Promise.all([a,b].map(bx => bx.waitForFunction(() =>
      document.querySelector('.pena-native-time-refresh')?.disabled === false &&
      document.querySelector('.pena-native-time-tracked-label')?.textContent.includes('Загружаем') === false)));
    if (lateWrite) {
      // A has already finished. Only B's storage event can trigger a fresh read.
      const previous = await inspect(a);
      assert.deepEqual(previous.saved,dayRows(warm));
      assert.equal(previous.toolbar,'Сегодня 1:00');
      await a.evaluate(() => releasePreview());
      await waitSaved(b,latest);
      await a.waitForFunction(() => document.querySelector('.pena-native-time-button-label')?.textContent === 'Сегодня 0:00');
    }
    // Include delayed persisted writes and any unintentional repeat refresh.
    await a.waitForTimeout(500);
    const views = await Promise.all([inspect(a),inspect(b)]);
    const day = ['05.10.2026','05.10.2026','7'], wider = ['02.10.2026','05.10.2026','7'];
    const expected = latest ? [day] : [day,wider];
    assert.deepEqual(calls[0], latest === stale ? [day] : [day,...expected]);
    assert.deepEqual(calls[1],expected);
    for (const [index,view] of views.entries()) {
      const beforeSave = index === 0 && lateWrite;
      assert.equal(view.toolbar, latest ? 'Сегодня 1:00' : 'Сегодня 0:00');
      assert.equal(view.total, latest ? '1 ч' : '0 мин');
      assert.deepEqual(view.saved, dayRows(latest));
      assert.deepEqual(view.entries, latest ? [latest + ':20'+latest] : []);
      assert.deepEqual(view.calls, beforeSave ? [stale] : latest ? [latest] : []);
      if (latest !== stale) {
        if (!beforeSave) assert.ok(!view.history.entries.includes(stale + ':20'+stale));
        assert.ok(!view.history.saved.flat().some(row => row.taskId === stale));
      }
      if (!latest && !beforeSave) assert.ok(!view.history.labels.includes('Сегодня 1:00'));
    }
    assert.deepEqual(errors,[[],[]]);
    console.log('PASS',name,{reports:calls.map(list=>list.length),details:views.map(view=>view.calls)});
  } catch(error) {
    const views = await Promise.all([a,b].map(bx => inspect(bx).catch(() => null)));
    console.error(name, JSON.stringify({calls,errors,views}));
    throw error;
  } finally {
    gate.resolve();
    await context.close();
  }
}

const server = await startHarnessServer();
let browser;
try {
  browser = await chromium.launch({headless:true});
  await scenario(browser, server.baseUrl, 'deleted last entry', null);
  await scenario(browser, server.baseUrl, 'older response arrives before the newer tab saves', null, true);
  await scenario(browser, server.baseUrl, 'same total, different task', '102');
  await scenario(browser, server.baseUrl, 'identical reports need no reread', stale);
} finally {
  await browser?.close();
  await server.close();
}
