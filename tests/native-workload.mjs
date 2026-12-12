import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { startHarnessServer } from './lib/harness-server.mjs';

const root = process.env.PENA_EXTENSION_DIR || 'extension';
const label = process.env.PENA_PERF_LABEL || 'current';
const file = join('tests/artifacts', 'native-workload-' + label);
const raw = readFileSync(join(root, 'injected.js'), 'utf8');
const sha = data => createHash('sha256').update(data).digest('hex');
const metrics = ['_getDialogNativeCounterContext', '_getDialogControlItemsForMode', '_getDialogRecentRenderSignature',
  '_getDialogTimeIdentityScopeKey', '_getDialogRecentMeta', '_normalizeDialogControlTitle'];
let source = raw.replace('\tasync function boot() {', `\tasync function boot() {
  window.probe = {
    init: () => {
      const items = _getDialogControlItems();
      const folder = 'folder:probe';
      items.push({id:folder, type:'folder', title:'Проекты'}, {id:'folder:two', type:'folder', title:'Архив'});
      for (let i=0; i<4000; i++) {
        const id='chat'+(980000+i), taskId=String(880000+i), title='Задача '+(i%3500);
        const folderId=i%2 ? 'folder:two' : folder;
        items.push({id,taskId,title,folderId,automationHandled:true});
        _setDialogRecentMeta(_dialogRecentMeta, {id,taskId,displayTitle:title,isTask:true,availability:'available',
          automationFacts:{title,responsibleId:String(1+i%12)},taskCatalogFetchedAt:Date.now(),
          lastMessageTs:1710000000000+i, hasUnread:i%5===0,unreadCount:i%5===0?2:0,hasLater:i%7===0});
      }
      _saveDialogControlItemsForMode('tasks',items);
      _renderDialogControlNativeSwitcher(findContainer(),items);
      _setDialogControlNativeActiveFolderId(folder, {render:false,apply:false});
      _applyDialogControlRowFilters(_getCurrentFilterRows(findContainer()), _getDialogControlNativeFilter());
    },
    open: ()=>_openDialogAutomation(), counts: {}, lazy: _isDialogNativeLazyMode,
    status: () => {
      _publishDialogRecentSyncState();
      const {count,availableCount,controlledCount,controlledReadyCount,managedCount}=window.__PENA_RECENT_SYNC__;
      return {count,availableCount,controlledCount,controlledReadyCount,managedCount};
    },
    configure: () => {
      const tasks=_getDialogControlItems().filter(x=>x.taskId && Number(x.taskId)>=880000);
      const ids=tasks.map(x=>x.id);
      probe.snapshot={records:ids.map(id=>({id,mode:'tasks'})),manifest:{schema:2,revision:1,
        catalogVersion:_DIALOG_CATALOG_CACHE_VERSION,catalogModes:{tasks:{complete:true,count:ids.length,loadedAt:Date.now(),confirmedIds:ids}}}};
      _dialogTimeProjectPreference={key:_getDialogTimeProjectStorageKey(),value:{all:true,ids:[],includeUnassigned:true}};
      _dialogTimeCatalogCursor=Date.now();
      _dialogTimeCatalogScope=_getDialogTimeProjectScopeKey();
      _dialogTimeProjectTaskIds=new Set(tasks.map(x=>x.taskId));
      for(const task of tasks)_dialogTimeTaskEligibility.set(task.taskId,true);
    },
    repository: () => _recordDialogNativeRepositoryExpectedCatalogs(probe.snapshot,_getDialogRecentRepositoryScope()),
    eligible: () => _getDialogTimeEligibleTaskIds().length,
    working: () => _getDialogTimeWorkingTaskIds({from:'2026-10-10',to:'2026-10-10'}).length,
    hydrate: () => _hydrateAllDialogControlModesFromRecent({pruneMissing:false}),
    sorted: () => _getDialogControlItemsForView(_getDialogControlItems(),new Map()).length,
    signature: () => _getDialogControlStatusSig(),
    view: () => _applyDialogControlNativeView(findContainer()),
    integrity: () => _ensureDialogControlFoldersIntegrity(_getDialogControlItems()),
    index: () => {
      const items=_getDialogControlItems(), index=_buildDialogControlNativeItemIndex(items);
      return _getDialogNativeSourceRows(findContainer()).map(row=>_getDialogControlItemForNativeRow(row,items,index)?.id);
    },
    fallback: () => {
      const index = _buildDialogControlNativeItemIndex(_getDialogControlItems());
      const key = i => _normalizeDialogControlTitle('Задача '+i);
      return [index.byTitle.get(key(12)), index.byTitle.get(key(777))?.id, index.byTitle === index.byTitle];
    },
    color: () => _setDialogControlViewPrefs({sortMode:'color'}),
    moreFolders: () => {
      const items = _getDialogControlItems(), rows=items.filter(item=>item.folderId==='folder:probe'||item.folderId==='folder:two');
      const folders=Array.from({length:80},(_,i)=>({id:'folder:load'+i,type:'folder',column:i%3+1,title:'Папка '+i}));
      for (let i=0;i<rows.length;i++)rows[i].folderId=folders[i%folders.length].id;
      items.push(...folders);
    },
    reset: () => {_setDialogControlNativeActiveFolderId(''); _loadDialogNativeFolderWindow();},
    badges: () => _syncDialogControlNativeCounterStatuses(_dialogControlNativeSwitcherNode,_getDialogControlItems()),
    projection: () => _getDialogControlCounterProjection(_getDialogControlItems(),[{id:''}],'',
      _getDialogControlItems().filter(_isDialogControlFolder),new Map(),false,false),
    demand: _getDialogNativeFolderDemand, filter: _getDialogControlNativeFilter,
    unread: flag => _setDialogControlViewPrefs({unreadOnly:flag}),
    folder: id => _setDialogControlNativeActiveFolderId(id,{render:false,apply:false}),
    page: () => {
      const row=_getDialogNativeSourceRows(findContainer())[0], id=normId(getChatIdFromElement(row));
      const meta=_getDialogRecentMeta(id);
      if(!meta)throw Error('Missing fixture row '+id);
      meta.nativeRecentRank=null;
      return _refreshDialogNativeVisibleWindow(true);
    },
    redraw:()=>_renderDialogControlNativeSwitcher(findContainer(),_getDialogControlItems()),
    refresh:()=>_refreshDialogNativeVisibleWindow(true),
    rules: () => _applyDialogAutomation('tasks', _getDialogControlItems(), null, null, true),
    enableRules: () => localStorage.setItem(_dialogAutomationKey('tasks'),JSON.stringify({
      version:1,excludedIds:[],rules:Array.from({length:12},(_,i)=>({id:'owner'+i,folderId:i%2?'folder:two':'folder:probe',
        enabled:true,match:'all',conditions:[{field:'responsibleId',op:'eq',value:String(i+1)}]}))}))
  };`);
for (const name of metrics) {
  const pattern = new RegExp('(function '+name+'\\([^\\n]*\\) \\{)');
  assert.ok(pattern.test(source),name);
  source = source.replace(pattern,'$1\n if(window.probe?.counting) probe.counts.'+name+'=(probe.counts.'+name+'||0)+1;');
}
const server=await startHarnessServer();
const browser=await chromium.launch();
const page=await browser.newPage({viewport:{width:1100,height:800}});
const result={sha256:sha(raw),browser:browser.version(),errors:[],phases:{}};
mkdirSync('tests/artifacts',{recursive:true});
try {
  page.on('pageerror', e=>result.errors.push(e.message));
  page.on('requestfailed', r=>result.errors.push(r.url()+' '+r.failure()?.errorText));
  await page.route('**/extension/injected.js*',r=>r.fulfill({contentType:'application/javascript',body:source}));
  await page.goto(server.baseUrl+'/tests/native-consistency-harness.html?mode=tasks&lazyNative=1&nativeCatalog=1&nativeFirst=1&passThrough=1&eager=0&lazy=1&lazyChunk=20&catalogRows=20&pendingControl=0&skipTestOutput=1');
  await page.waitForFunction(()=>window.probe?.lazy()&&document.querySelector('.pena-native-rules-button'));
  await page.evaluate(()=>probe.init());
  await page.waitForTimeout(600);
  const cdp=await page.context().newCDPSession(page);
  await cdp.send('HeapProfiler.collectGarbage');
  result.startHeap=await cdp.send('Runtime.getHeapUsage');
  const measure=async (name,method=name,reps=10)=>{
    const phase=await page.evaluate(({method,reps})=>{
      const op=probe[method];
      op(); op();
      probe.counts={};probe.counting=true;
      const sample=op();
      probe.counting=false;
      const times=[];
      for(let j=0;j<9;j++){
        const start=performance.now();
        for(let i=0;i<reps;i++)op();
        times.push((performance.now()-start)/reps);
      }
      const output=method==='projection'?[...sample.groupStatuses,...sample.folderStatuses,sample.segmentStatus]:
        method==='demand'?[sample?.ids.size,sample?.groups.length]:
        method==='filter'?[sample.ids.size,sample.titles.size]:
        method==='badges'?[...document.querySelectorAll('.pena-native-folder-tab')].map(btn=>[btn.innerText,btn.className]):sample;
      return {counts:probe.counts,ms:times.slice().sort((a,b)=>a-b)[4],times,output};
    },{method,reps});
    if(method==='signature')phase.output=sha(phase.output);
    result.phases[name]=phase;
    console.log(name,phase.ms,phase.counts,JSON.stringify(phase.output)?.slice(0,200));
  };
  await measure('badges','badges',3);
  await measure('projection');
  await measure('filter');
  await measure('demand');
  assert.deepEqual(result.phases.demand.output,[2000,2000]);
  await page.evaluate(()=>{probe.folder('');probe.unread(true);});
  await measure('unread','demand',3);
  await page.evaluate(()=>{probe.unread(false);probe.folder('folder:probe');probe.redraw();});
  await measure('refresh');
  await measure('page','page',3);
  if (!process.env.PENA_EXTENSION_DIR) {
    assert.equal(await page.evaluate(()=>probe.refresh().knownWindow),true,'A rank-only repair must make the window reusable');
  }
  await measure('hydrate','hydrate',3);
  await measure('status','status',3);
  await measure('sorted','sorted',3);
  await page.evaluate(()=>probe.configure());
  await measure('repository','repository',1);
  assert.equal(result.phases.repository.output,true);
  for (const op of ['working','eligible']) {
    await measure(op,op,2);
    assert.equal(result.phases[op].output,4000);
  }
  await page.evaluate(()=>{probe.enableRules();probe.rules();});
  await measure('rules','rules',3);
  await page.evaluate(()=>{probe.reset();probe.redraw();});
  await page.waitForFunction(()=>!document.querySelector('.pena-native-folder-status'));
  await page.waitForTimeout(900);
  await page.evaluate(()=>document.fonts.ready);
  await cdp.send('HeapProfiler.collectGarbage');
  result.endHeap=await cdp.send('Runtime.getHeapUsage');
  result.screenshot=sha(await page.screenshot({path:file+'.png',animations:'disabled',clip:{x:0,y:36,width:400,height:628}}));
  await page.evaluate(()=>probe.color());
  await measure('color','sorted',3);
  await page.evaluate(()=>probe.open());
  await page.getByRole('tab',{name:'Правила',exact:true}).click();
  const preview=await page.getByRole('button',{name:'Проверить',exact:true}).evaluate(button=>{
    const status=document.querySelector('.pena-automation-status'),times=[];
    for (let i=0;i<11;i++) {
      const start=performance.now();
      button.click();
      if (i>=2) times.push(performance.now()-start);
    }
    return {times,ms:times.slice().sort((a,b)=>a-b)[4],output:status.textContent};
  });
  result.phases.preview=preview;
  console.log('preview',preview.ms,preview.output.slice(0,200));
  assert.match(preview.output,/Совпадений: 4000\b/);
  assert.deepEqual(result.errors,[]);
  assert.equal(await page.locator('.pena-automation-preview-row').count(),3);
  await page.getByRole('dialog',{name:'Автосортировка',exact:true}).getByRole('button',{name:'Закрыть',exact:true}).click();
  await page.evaluate(()=>probe.moreFolders());
  await measure('signature','signature',1);
  await measure('integrity');
  await measure('index');
  assert.deepEqual(await page.evaluate(()=>probe.fallback()),[null,'chat980777',true]);
  await measure('view','view',2);
  assert.deepEqual(result.errors,[]);
  if (!process.env.PENA_EXTENSION_DIR) {
    for (const op of ['badges','unread','signature','projection']) {
      assert.equal(result.phases[op].counts._getDialogNativeCounterContext,1,op);
    }
    for (const op of ['working','eligible']) {
      assert.ok(result.phases[op].counts._getDialogTimeIdentityScopeKey<10,op);
    }
    assert.equal(result.phases.index.counts._normalizeDialogControlTitle||0,0);
    assert.ok((result.phases.rules.counts._getDialogControlItemsForMode||0)<5);
    assert.equal(result.phases.page.counts._getDialogRecentRenderSignature||0,0);
    assert.equal(result.phases.demand.counts._normalizeDialogControlTitle||0,0);
  }
} finally {
  writeFileSync(file+'.json',JSON.stringify(result,null,2));
  await browser.close();
  await server.close();
}
