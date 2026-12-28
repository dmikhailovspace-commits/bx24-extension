import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { waitForReviewState } from './lib/resorting-confirmations.mjs';
import { collectPageErrors, startHarnessServer } from './lib/harness-server.mjs';

const extension = process.env.PENA_EXTENSION_DIR || fileURLToPath(new URL('../extension/', import.meta.url));
const source = readFileSync(join(extension, 'injected.js'), 'utf8');
const boot = '\tasync function boot() {';
assert.ok(source.includes(boot), 'Missing extension bootstrap');
const injected = source.replace(boot, boot + `
  window.modeProbe = {
    open:_openDialogAutomation, save:_saveDialogControlItemsForMode, config:_dialogAutomationKey,
    storage: mode => typeof _dialogControlItemsKey === 'function' ? _dialogControlItemsKey(mode) : 'pena.dialogControl.v1.' + mode,
    scope:_getDialogTimeIdentityScopeKey,
    seed:meta => _setDialogRecentMeta(_dialogRecentMeta,meta),
    prime:rows => _mergeDialogTaskCatalogRows(rows,{scope:_getDialogTimeIdentityScopeKey(), readAt:Date.now(), revisions:new Map()})
  };`);

function seed() {
  const p = window.modeProbe;
  const keys = ['tasks','chats'];
  const byId = new Map(), checks = [];
  // Identical folder and rule IDs are legitimate across the two modes.
  for (const mode of keys) {
    const isTask = mode === 'tasks';
    const ids = ['from','to','other'].map(name => 'folder:' + name);
    const items = ids.map(id => ({id,type:'folder',title:id.slice(7)}));
    const rule = {id:'shared-rule', name:'Target', enabled:true, folderId:ids[1], match:'all',
      conditions:[{field:'title', op:'contains', value:'MATCH'}]};
    localStorage.setItem(p.config(mode), JSON.stringify({version:1, rules:[rule], excludedIds:[]}));
    const rows = [];
    for (const i of [0,1,2]) {
      const chatId = String((isTask ? 91000 : 92000) + i), taskId = String(81000 + i);
      const id = 'chat' + chatId, title = 'MATCH ' + mode + ' ' + i;
      items.push({id, title, folderId:i === 1 ? '' : ids[0], ...(isTask ? {taskId} : {}),
        automationHandled:true, awaitingFirstRule:true});
      if (isTask) rows.push({id:taskId, chatId, title, createdBy:'7', status:'3',
        groupId:'1', responsibleId:'7', accomplices:[], auditors:[], priority:'1', deadline:'',
        changedDate:new Date(Date.now()-60000).toISOString()});
      else p.seed({id, displayTitle:title, isTask:false, automationFacts:{title}, availability:'available'});
    }
    localStorage.setItem(p.config(mode) + '.locks', JSON.stringify([items.at(-1).id]));
    p.save(mode, items);
    if (isTask) {
      for (const row of rows) byId.set(row.id,row);
      p.prime(rows);
    }
  }
  const original = BX.rest.callMethod.bind(BX.rest);
  BX.rest.callMethod = (method, params, callback, ...args) => {
    const ids = method === 'tasks.task.list' && params.filter?.ID;
    if (!Array.isArray(ids) || !ids.every(id => byId.has(String(id)))) return original(method,params,callback,...args);
    const tasks = ids.map(id => ({...byId.get(String(id))}));
    checks.push(ids.map(String));
    setTimeout(() => callback({error:() => null, data:() => ({tasks})}),20);
  };
  window.modes = {
    checks,
    state() {
      return Object.fromEntries(keys.map(mode => {
        const key = p.config(mode), config = JSON.parse(localStorage.getItem(key));
        const records = JSON.parse(localStorage.getItem(p.storage(mode)) || '[]')
          .filter(item => item.id.startsWith(mode === 'tasks' ? 'chat91' : 'chat92'));
        return [mode, {
          auto:config.autoAcceptTransfers === true, target:config.rules[0].folderId,
          folders:records.sort((a,b) => a.id.localeCompare(b.id)).map(item => item.folderId || ''),
          locked:JSON.parse(localStorage.getItem(key + '.locks') || '[]').sort()
        }];
      }));
    },
    changeRule(mode) {
      const key = p.config(mode), config = JSON.parse(localStorage.getItem(key));
      config.rules[0].folderId = 'folder:other';
      localStorage.setItem(key, JSON.stringify(config));
    },
    delayTask() {
      const call = BX.rest.callMethod.bind(BX.rest);
      BX.rest.callMethod = (method, params, callback, ...args) => {
        if (method !== 'tasks.task.get' || String(params.taskId) !== '81000') return call(method,params,callback,...args);
        this.resume = () => {
          BX.rest.callMethod = call;
          callback({error:() => null, data:() => ({task:{...byId.get('81000')}})});
        };
      };
      for (const fn of nativeCustomEventHandlers.get('onPullEvent-tasks') || []) {
        fn('task_update',{TASK_ID:'81000', FIELDS_AFTER:{ID:'81000', STATUS:'3'}});
      }
    },
    async hold() {
      const name = 'pena-sorting-transfer:' + p.scope();
      await new Promise(resolve => {
        navigator.locks.request(name, () => new Promise(release => {
          this.release = () => { release(); return navigator.locks.request(name, () => {}); };
          resolve();
        }));
      });
    }
  };
  p.open();
}

const labels = {tasks:'Задачи', chats:'Чаты'};
const initial = ['folder:from','','folder:from'];
const transferred = ['folder:to','folder:to','folder:from'];
const server = await startHarnessServer();
const browser = await chromium.launch({headless:true});
const failures = [];
let total = 0;
async function check(mode, test, run) {
  const other = mode === 'tasks' ? 'chats' : 'tasks';
  const bx = await browser.newPage();
  bx.setDefaultTimeout(4500);
  const errors = collectPageErrors(bx);
  const panel = bx.getByRole('dialog', {name:'Автосортировка',exact:true});
  const list = panel.locator('.pena-automation-tickets');
  const bulk = list.locator('.pena-automation-bulk');
  const all = bulk.getByRole('checkbox', {name:'Выбрать всё',exact:true});
  const auto = list.getByRole('checkbox', {name:'Автоматически подтверждать переносы',exact:true});
  const badge = () => panel.locator('.pena-automation-mode').innerText();
  const count = () => bulk.getByRole('status').innerText();
  const state = () => bx.evaluate(() => modes.state());
  const verifyRequests = async (section, ids = []) => {
    const checks = await bx.evaluate(() => modes.checks.splice(0));
    assert.deepEqual(checks.map(group => group.sort()), section === 'tasks' && ids.length ? [ids] : [],
      'Only the selected tasks should be checked, once per action');
  };
  const choose = async section => {
    await list.locator('.pena-review-modes').getByRole('button',{name:labels[section],exact:true}).click();
    assert.equal(await badge(),labels[section]);
  };
  const cards = list.locator('.pena-automation-ticket:not(.pena-automation-locked)');
  const dialog = bx.getByRole('alertdialog');
  const enable = () => dialog.getByRole('button',{name:'Включить и перенести',exact:true}).click();
  const done = () => panel.locator('.pena-automation-tickets:not([aria-busy="true"])').waitFor();
  const handle = mode + ': ' + test;
  try {
    await bx.route('**/extension/injected.js*', route => route.fulfill({contentType:'application/javascript',body:injected}));
    await bx.goto(server.baseUrl + '/tests/native-consistency-harness.html?mode=' + mode + '&nativeCatalog=1&passThrough=1&lazyNative=1&skipInitialMount=1');
    await bx.waitForFunction(() => window.modeProbe && window.nativeCustomEventHandlers.get('onPullEvent-tasks')?.length);
    await bx.evaluate(seed);
    await panel.getByRole('tab',{name:'Пересортировка',exact:true}).click();
    const before = await state();
    for (const section of [mode,other]) {
      assert.deepEqual(before[section].folders,initial);
      assert.equal(before[section].auto,false);
    }
    assert.equal(await badge(),labels[mode]);
    assert.equal(await count(),'Выбрано: 0 из 2');
    assert.ok((await cards.allTextContents()).every(text => text.includes('MATCH ' + mode)));
    assert.equal(await auto.isChecked(),false);
    await run({bx,mode,other,panel,list,bulk,all,auto,badge,count,state,choose,cards,dialog,enable,done,before,verifyRequests});
    assert.deepEqual(errors,[]);
    console.log('PASS',handle);
  } catch (error) {
    failures.push(handle);
    console.error('FAIL',handle,error.message,errors,await state().catch(() => null));
  } finally {
    total++;
    await bx.close();
  }
}

try {
  for (const mode of Object.keys(labels)) {
    await check(mode, 'Isolated selections, bulk move, lock and unlock', async ({
      other,list,all,bulk,count,state,choose,cards,done,before,verifyRequests
    }) => {
      await all.check();
      assert.equal(await count(),'Выбрано: 2 из 2');
      await choose(other);
      assert.equal(await count(),'Выбрано: 0 из 2');
      assert.ok((await cards.allTextContents()).every(text => text.includes('MATCH ' + other)));
      await all.check();
      await choose(mode);
      assert.equal(await count(),'Выбрано: 0 из 2');
      await choose(other);
      await all.check();
      await bulk.getByRole('button',{name:'Подтвердить всё',exact:true}).click();
      await done();
      await verifyRequests(other,['81000','81001']);
      const moved = await state();
      assert.deepEqual(moved[mode],before[mode]);
      assert.deepEqual(moved[other].folders,transferred);
      assert.equal(await cards.count(),0);
      await choose(mode);
      const root = cards.filter({hasText:'MATCH ' + mode + ' 1'});
      assert.match(await root.innerText(),/Без папки/);
      await root.locator('.pena-automation-ticket-heading input').check();
      await bulk.getByRole('button',{name:'Добавить в исключения',exact:true}).click();
      await done();
      await verifyRequests(mode,['81001']);
      const locked = await state();
      assert.deepEqual(locked[other],moved[other]);
      assert.deepEqual(locked[mode].folders,initial);
      assert.equal(locked[mode].locked.length,2);
      await list.getByRole('button',{name:'Исключения',exact:true}).click();
      const exceptions = list.locator('.pena-automation-locked');
      assert.equal(await exceptions.count(),2);
      assert.ok((await exceptions.allTextContents()).every(text => text.includes('MATCH ' + mode)));
      await exceptions.filter({hasText:'MATCH ' + mode + ' 1'}).getByRole('button',{name:'Снова предлагать переносы'}).click();
      await root.waitFor();
      assert.equal(await count(),'Выбрано: 0 из 2');
      assert.deepEqual(await state(),moved);
    });

    await check(mode, 'A pending task never blocks a different verified row', async ({
      bx,cards,count,state,before
    }) => {
      await bx.evaluate(() => modes.delayTask());
      await bx.waitForFunction(() => !!modes.resume);
      const ready = cards.filter({hasText:'MATCH ' + mode + ' 1'});
      await ready.getByRole('button',{name:'Подтвердить перенос',exact:true}).click();
      await ready.waitFor({state:'detached'});
      const expected = {...before, [mode]:{...before[mode],folders:['folder:from','folder:to','folder:from']}};
      assert.deepEqual(await state(),expected);
      assert.equal(await count(),'Выбрано: 0 из 1');
      await bx.evaluate(() => modes.resume());
      const remaining = cards.filter({hasText:'MATCH ' + mode + ' 0'});
      await remaining.getByRole('button',{name:'Пропустить',exact:true}).click();
      await remaining.waitFor({state:'detached'});
      assert.deepEqual(await state(),expected);
      assert.equal(await cards.count(),0);
    });

    await check(mode, 'Automatic confirmation only for the displayed mode', async ({
      other,panel,auto,dialog,badge,enable,choose,state,before,done,verifyRequests
    }) => {
      await choose(other);
      await auto.click();
      assert.match(await dialog.innerText(),new RegExp(labels[other]));
      assert.equal(await auto.isChecked(),false);
      await dialog.getByRole('button',{name:'Отмена',exact:true}).click();
      assert.deepEqual(await state(),before);
      await verifyRequests(other);
      await auto.click();
      await enable();
      await done();
      await verifyRequests(other,['81000','81001']);
      assert.equal(await auto.isChecked(),true);
      const after = await state();
      assert.deepEqual(after[mode],before[mode]);
      assert.deepEqual(after[other],{...before[other],auto:true,folders:transferred});
      await panel.getByRole('tab',{name:'Правила',exact:true}).click();
      assert.equal(await badge(),labels[mode]);
      await panel.getByRole('tab',{name:'Пересортировка',exact:true}).click();
      assert.equal(await badge(),labels[other]);
      await auto.click();
      assert.equal(await auto.isChecked(),false);
      await choose(mode);
      assert.equal(await auto.isChecked(),false);
      assert.deepEqual(await state(),{...after,[other]:{...after[other],auto:false}});
    });

    if (mode === 'tasks') await check(mode, 'A rejected automation setting cannot consume the pending tickets', async ({
      bx,auto,enable,all,bulk,state,before,done,verifyRequests
    }) => {
      await bx.evaluate(() => {
        const save = Storage.prototype.setItem;
        Storage.prototype.setItem = function(key,value) {
          if (key === modeProbe.config('tasks') && JSON.parse(value).autoAcceptTransfers) {
            Storage.prototype.setItem = save;
            throw new DOMException('Fixture quota','QuotaExceededError');
          }
          return save.call(this,key,value);
        };
      });
      await auto.click();
      await enable();
      await done();
      await verifyRequests('tasks',['81000','81001']);
      assert.equal(await auto.isChecked(),false);
      assert.equal(await auto.isEnabled(),true);
      await bx.getByText('Не удалось сохранить настройку. Повторите попытку.',{exact:true}).waitFor();
      assert.deepEqual(await state(),before);
      await all.check();
      await bulk.getByRole('button',{name:'Подтвердить всё',exact:true}).click();
      await done();
      await verifyRequests('tasks',['81000','81001']);
      assert.deepEqual(await state(),{...before,tasks:{...before.tasks,folders:transferred}});
    });

    await check(mode, 'Stale automatic confirmation is rejected', async ({
      bx,other,auto,enable,choose,state,before,done
    }) => {
      await choose(other);
      await auto.click();
      await bx.evaluate(section => modes.changeRule(section),other);
      await enable();
      await done();
      assert.deepEqual(await state(),{...before,[other]:{...before[other],target:'folder:other'}});
    });

    for (const race of ['close','rule']) {
      await check(mode, 'Queued group confirmation, then ' + race, async ({
        bx,other,choose,all,bulk,panel,state,before,done
      }) => {
        await choose(other);
        await all.check();
        await bx.evaluate(() => modes.hold());
        await bulk.getByRole('button',{name:'Подтвердить всё',exact:true}).click();
        await waitForReviewState(bx, async () => (await navigator.locks.query()).pending.some(lock => lock.name.startsWith('pena-sorting-transfer:')));
        if (race === 'close') await panel.getByRole('button',{name:'Закрыть',exact:true}).click();
        else await bx.evaluate(section => modes.changeRule(section),other);
        await bx.evaluate(() => modes.release());
        if (race === 'rule') await done();
        const after = await state();
        assert.deepEqual(after[mode],before[mode]);
        assert.deepEqual(after[other],{...before[other],target:race === 'rule' ? 'folder:other' : 'folder:to'});
      });
    }
  }
} finally {
  await browser.close();
  await server.close();
}
assert.equal(failures.length,0,failures.join(', '));
console.log('PASS',total,'review mode scenarios');
