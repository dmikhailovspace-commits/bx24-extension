import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { collectPageErrors, startHarnessServer } from './lib/harness-server.mjs';
import { report } from './lib/report-fixture.mjs';

const extension = process.env.PENA_EXTENSION_DIR || fileURLToPath(new URL('../extension/', import.meta.url));
const source = readFileSync(join(extension, 'injected.js'), 'utf8');
const boot = '\tasync function boot() {';
assert.ok(source.includes(boot));
const injected = source.replace(boot, boot + `
  window.timeLayout = {
    ready: () => {
      const range = _getDialogTimeSelectedRange();
      const record = _getDialogTimeRecord(range);
      return record?.hasCompleteSnapshot && !record.data?.detailsPending && !_getDialogDayRead(range) && !_dialogTimeProjectCatalogOwner;
    },
    sync: () => _syncDialogTimeUi(_dialogControlNativeSwitcherNode),
    show(partial, failures = false) {
      const range = _getDialogTimeSelectedRange();
      const data = _PENA_TIME_CONTROL.reportSummary([{taskId:'101', seconds:5400}], range);
      const journal = _PENA_TIME_CONTROL.aggregateElapsedItems([
        {ID:'4001', TASK_ID:'101', USER_ID:'7', SECONDS:5435, CREATED_DATE:range.from+'T12:00:00+03:00'}
      ]);
      Object.assign(data, {items:journal.items, entryCount:1, detailsPending:false});
      data.coverage = {complete:!partial, checkedTasks:partial ? 2 : 3, totalTasks:3};
      const taskFreshness = failures ? {'102':{unavailable:true, failure:{message:'Нет доступа к задаче',code:'ACCESS_DENIED'}}} : {};
      // Pin only the synthetic report during the measurement. Background
      // detail requests must not replace it with the fixture's real response.
      if (!this.read) {
        this.read = _getDialogTimeRecord;
        _getDialogTimeRecord = day => day?.from === range.from && day?.to === range.to ? this.report : this.read(day);
      }
      this.report = {
        status:'ready', range, data, taskFreshness, dayReportVersion:_dialogTimeTaskRevisions.version, hasVerifiedData:true,
        hasCompleteSnapshot:!partial, updatedAt:Date.now(), error:''
      };
      this.sync();
    },
    invalid() {
      _dialogTimeManualSelectedTask = {taskId:'101',title:'Example'};
      return _commitDialogTimeManualEntry(_dialogTimeManualSelectedTask, 0, 0);
    },
    pending() {
      const key = _getDialogTimeScopedStorageKey(_PENA_TIME_MANUAL_DRAFT_KEY);
      localStorage.setItem(key+':write-intent', JSON.stringify({
        taskId:'101', dateKey:_getDialogTimeSelectedRange().from, seconds:60, attemptedAt:1, status:'unknown'
      }));
      this.sync();
    }
  };`);
const server = await startHarnessServer();
const artifacts = process.env.PENA_TEST_ARTIFACTS || 'tests/artifacts';
mkdirSync(artifacts, {recursive:true});
let browser;
const positions = bx => bx.evaluate(() => {
  const panel = document.querySelector('.pena-native-time-panel');
  return Object.fromEntries(['summary','refresh','body','tracked','manual-fields','tracker'].map(name => {
    const box = panel.querySelector('.pena-native-time-' + name).getBoundingClientRect();
    return [name, [box.x, box.y, box.width, box.height]];
  }));
});
const toast = async bx => {
  const message = bx.locator('.pena-native-toast.--show');
  await message.waitFor({state:'visible'});
  const style = await message.evaluate(el => {
    const box = el.getBoundingClientRect(), css = getComputedStyle(el);
    const old = el.style.pointerEvents;
    el.style.pointerEvents = 'auto';
    const above = el.contains(document.elementFromPoint(box.x + box.width/2, box.y + box.height/2));
    el.style.pointerEvents = old;
    const covered = [...document.querySelectorAll('.pena-native-time-panel :is(button,input)')].some(control => {
      const rect = control.getBoundingClientRect();
      const clip = control.closest('.pena-native-time-scroll')?.getBoundingClientRect();
      return rect.width && rect.height && box.left < rect.right && box.right > rect.left &&
        Math.max(box.top, rect.top, clip?.top || 0) < Math.min(box.bottom, rect.bottom, clip?.bottom || innerHeight);
    });
    return {background:css.backgroundColor, color:css.color, above, fits:!covered && box.left>=0 && box.right<=innerWidth};
  });
  assert.deepEqual(style, {background:'rgb(23, 35, 56)', color:'rgb(255, 255, 255)', above:true, fits:true});
  return message;
};

try {
  browser = await chromium.launch({headless:true});
  for (const width of [1280, 360, 320]) {
    const bx = await browser.newPage({viewport:{width,height:width === 320 ? 550 : 800}, timezoneId:'Europe/Moscow'});
    const errors = collectPageErrors(bx);
    bx.setDefaultTimeout(6000);
    try {
      await bx.route('**/*', route => {
        const url = new URL(route.request().url());
        if (url.origin !== server.baseUrl) {
          errors.push('External request: ' + url.origin);
          return route.abort();
        }
        if (url.pathname === '/extension/injected.js') return route.fulfill({contentType:'application/javascript',body:injected});
        if (url.pathname === '/services/timecontrol-new/') {
          return route.fulfill({contentType:'text/html', body:report(url.searchParams.get('date_to'))});
        }
        return route.continue();
      });
      await bx.goto(server.baseUrl + '/tests/native-consistency-harness.html?mode=chats&passThrough=1');
      await bx.locator('.pena-native-time-button').click();
      await bx.waitForFunction(() => timeLayout.ready() && document.querySelector('.pena-native-time-total-value')?.textContent.includes('1 ч 30 мин'));
      const panel = bx.locator('.pena-native-time-panel');
      await bx.locator('.pena-native-time-loading-overlay').waitFor({state:'hidden'});
      await bx.evaluate(async () => {
        await document.fonts.ready;
        await Promise.all(document.querySelector('.pena-native-time-panel').getAnimations().map(a => a.finished));
        timeLayout.show(false);
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      });
      const initial = await positions(bx);
      await bx.evaluate(() => timeLayout.show(true));
      const partial = await positions(bx);
      console.log(width, 'partial body shift', partial.body[1] - initial.body[1], 'px');
      assert.deepEqual(partial, initial);
      assert.equal(await panel.locator('.pena-native-time-total-value').innerText(), '≥ 1 ч 30 мин');
      const alert = await toast(bx);
      assert.match(await alert.innerText(), /часть|неполный/i);
      await bx.screenshot({path:join(artifacts,'time-feedback-' + width + '.png'), animations:'disabled'});
      await bx.evaluate(() => {
        const original = document.querySelector('.pena-native-toast');
        timeLayout.show(true, true);
        timeLayout.sync();
        if (original !== document.querySelector('.pena-native-toast')) throw Error('Notification repeated on render');
      });
      assert.deepEqual(await positions(bx), initial);
      await alert.waitFor({state:'hidden'});
      assert.deepEqual(await positions(bx), initial);
      const warning = panel.locator('.pena-native-time-summary .pena-native-time-partial-warning');
      const trigger = warning.locator('summary');
      assert.ok(await trigger.isVisible());
      await trigger.focus();
      await bx.keyboard.press('Enter');
      assert.ok(await warning.getByRole('button',{name:'Повторить',exact:true}).isVisible());
      assert.ok(await warning.getByRole('button',{name:'Диагностика',exact:true}).isVisible());
      assert.match(await warning.innerText(), /Нет доступа к задаче/);
      assert.ok(await panel.locator('.pena-native-time-scroll').evaluate(el => el.scrollWidth <= el.clientWidth + 1));
      await panel.screenshot({path:join(artifacts,'time-feedback-details-' + width + '.png')});
      await bx.keyboard.press('Escape');
      assert.ok(await panel.isVisible());
      assert.equal(await warning.evaluate(el => el.open), false);
      await bx.evaluate(() => timeLayout.show(false));
      assert.deepEqual(await positions(bx), initial);
      assert.equal(await warning.isVisible(), false);
      await bx.evaluate(() => timeLayout.invalid());
      await toast(bx);
      assert.deepEqual(await positions(bx), initial);
      assert.ok(await panel.locator('.pena-native-time-manual-error').isHidden());
      await bx.evaluate(() => timeLayout.pending());
      assert.ok(await panel.locator('.pena-native-time-manual-recovery').isVisible());
      assert.ok(await panel.locator('.pena-native-time-manual-error').isVisible());
      assert.deepEqual(errors, []);
      console.log('PASS time feedback at', width);
    } finally {
      await bx.close();
    }
  }
} finally {
  await browser?.close();
  await server.close();
}
