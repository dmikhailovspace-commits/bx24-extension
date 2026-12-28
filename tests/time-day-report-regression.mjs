import {installDateClock,timeFixtureAsset} from './lib/time-harness.mjs';
import {report} from './lib/report-fixture.mjs';
import assert from 'node:assert/strict';
import {readFileSync, writeFileSync, mkdirSync} from 'node:fs';
import {chromium} from 'playwright';
import {collectPageErrors} from './lib/harness-server.mjs';
import {chromeFiles} from '../tools/build-chrome.mjs';

const origin='https://portal.example.test';
const file=name=>readFileSync(new URL('../'+name,import.meta.url),'utf8');
const fixture=file('tests/native-consistency-harness.html').replace('  <script src="../extension/injected.js">',
  '<script>('+function seed(){
    const day=timePortalDateKey();
    window.timeSeedItems=[
      {ID:'2001',TASK_ID:'101',USER_ID:'7',SECONDS:600,CREATED_DATE:day+'T10:00:00+03:00'},
      {ID:'2002',TASK_ID:'101',USER_ID:'7',SECONDS:3000,CREATED_DATE:day+'T11:00:00+03:00'},
      {ID:'2003',TASK_ID:'102',USER_ID:'7',SECONDS:1800,CREATED_DATE:day+'T12:00:00+03:00'},
      {ID:'2004',TASK_ID:'101',USER_ID:'8',SECONDS:3000,CREATED_DATE:day+'T11:00:00+03:00'}
    ];
    window.timeTaskGroupOverrides={'102':'0'};
    const opts=new URLSearchParams(location.search);
    if(opts.has('blank'))window.timeSeedItems=[];
    if(opts.has('selected'))localStorage.setItem(timeProjectPreferenceKey,JSON.stringify({version:1,all:false,ids:['1'],includeUnassigned:false}));
    let catalog=opts.has('hold'), details=catalog;
    const method=BX.rest.callMethod,batch=BX24.callBatch;
    const held=[],batches=[];
    window.openGate=name=>{
      if(name==='catalog'){catalog=false;held.splice(0).forEach(fn=>fn());}
      else {details=false;batches.splice(0).forEach(fn=>fn());}
    };
    BX.rest.callMethod=function(kind,params,cb){
      if(catalog&&kind==='tasks.task.list'&&params?.order?.ID==='asc')return held.push(()=>method.call(this,kind,params,cb));
      if(details&&kind==='task.elapseditem.getlist')return batches.push(()=>method.call(this,kind,params,cb));
      return method.apply(this,arguments);
    };
    BX24.callBatch=function(calls,cb){
      if(details&&Object.values(calls).some(c=>c.method==='task.elapseditem.getlist'))return batches.push(()=>batch.call(this,calls,cb));
      return batch.apply(this,arguments);
    };
  }.toString()+')()</script><script src="../extension/injected.js">');
const anchor='const _PENA_TIME_CONTROL = window.__PENA_TIME_CONTROL__ || null;';
const instrument=js=>js.replace(anchor,anchor+';window.dailyTest={'+
  'state:()=>{const r=_getDialogTimeRecord(_getDialogTimeSelectedRange());return {error:r?.errorCode,detailsError:r?.data?.detailsError,seconds:r?.data?.totalSeconds,ready:r?.hasCompleteSnapshot,items:r?.data?.items.map(i=>i.id),strategy:r?.diagnostics?.strategy,catalog:!!_dialogTimeCatalogCursor,loading:!!_dialogTimeProjectCatalogOwner,detail:timeRestCalls.map(p=>String(p[0])),toolbar:document.querySelector(".pena-native-time-button-label")?.textContent}},'+
  'load:(force=false)=>_loadDialogTimeRange(_getDialogTimeSelectedRange(),{force}),'+
  'stats:()=>{const r=_getDialogTimeRecord(_getDialogTimeStatsRange());return {ready:r?.hasCompleteSnapshot,seconds:r?.data?.totalSeconds,days:r?.data?.days,count:r?.data?.entryCount,strategy:r?.diagnostics?.strategy}},'+
  'checking:()=>_getDialogTimeRecord(_getDialogTimeSelectedRange())?.data?.detailsPending,'+
  'redraw:()=>{const c=_dialogControlNativeSwitcherNode._penaNativeRenderContext;_dialogControlNativeSwitcherSig="";_renderDialogControlNativeSwitcher(c.container,c.source)},'+
  'invalidate:id=>_receiveDialogTimeElapsedMutation(id),'+
  'select:day=>_setDialogTimeRange({from:day,to:day}),'+
  'configure:all=>_saveDialogTimeProjectPreference({version:1,all,ids:all?[]:["1"],includeUnassigned:all})};');
function periodReport(from,to,shift=false){
  if(from===to)return report(to);
  const ms=date=>Date.parse(date.split('.').reverse().join('-'));
  const days=Array.from({length:1+(ms(to)-ms(from))/86400000},(_,i)=>
    new Date(ms(from)+86400000*i).toISOString().slice(0,10).split('-').reverse().join('.'));
  const month=days.length===30;
  assert.ok(month||days.length===7);
  const rows=[['101','1','1 : 15'],['102','','0 : 30']];
  if(month)rows.push(['303','1','0 : 20']);
  const [left,right]=report(from,'7',rows,month?'2 : 05':'1 : 45')
    .replace('name="date_to" value="'+from+'"','name="date_to" value="'+to+'"').split('timecontrol_rs_table_2');
  const columns=values=>values.join('</div><div class="main-grid-cell">');
  let row=-1;
  const daily=right.replace(from,columns(days)).replace(/\d : \d\d/g,()=>{
    row++;
    const values=days.map(()=>'—');
    if(row===0||row===1)values[days.length-(shift?6:7)]='0 : 15';
    if(month&&(row===0||row===3))values[0]='0 : 20';
    if(row<3)values[days.length-1]=['1 : 30','1 : 00','0 : 30'][row];
    return columns(values);
  });
  return left+'timecontrol_rs_table_2'+daily;
}
function blankReport(day) {
  return '<html><body><div class="page__workarea-content"><form action="/services/timecontrol-new/" method="GET">'+
    '<input name="date_from" value="'+day+'"><input name="date_to" value="'+day+'"><select name="period"></select>'+
    '<div class="task_departments"><input type="checkbox" name="user_id[]" checked value="7"></div>'+
    '<div class="task_groups"><input type="checkbox" name="group[]" value="1"></div>'+
    '<input name="task_id" value=""><input type="submit"><a class="submit">СБРОС</a></form></div>'+
    '<aside class="page__sidebar"></aside></body></html>';
}
const browser=await chromium.launch({headless:true}), results=[];
const state=p=>p.evaluate(()=>dailyTest.state());
const ready=(p,seconds)=>p.waitForFunction(t=>{const s=window.dailyTest?.state();return s?.ready && s.seconds===t},seconds,{timeout:8500});
const source=instrument(file('extension/injected.js'));
const chromeSource=instrument(chromeFiles().files.get('injected.js').toString());
async function scenario(name,query,respond,run,runtime=source) {
  const page=await browser.newPage({viewport:{width:1250,height:850},timezoneId:'Europe/Moscow'});
  // Only the four-column fixture depends on specific calendar dates. Keep
  // the real REST queue timers across reloads and during fallback pagination.
  if(name.startsWith('Report before catalog'))await installDateClock(page,'2026-10-01T10:00:00Z');
  const errors=collectPageErrors(page), requests=[], extra=[];
  await page.route('**/*',async route=>{
    const url=new URL(route.request().url()),path=url.pathname;
    if(url.origin!==origin||path==='/forbidden'){extra.push(path);return route.abort();}
    if(path==='/services/timecontrol-new/'){
      const params=Object.fromEntries(url.searchParams);
      requests.push(params);
      const response=await respond(params.date_from,requests.length,params.date_to);
      return route.fulfill(typeof response==='string'?{contentType:'text/html',body:response}:response).catch(()=>{});
    }
    return timeFixtureAsset(route,path,{html:fixture,source:runtime}) || route.fulfill({status:404});
  });
  try {
    await page.goto(origin+'/tests/native-consistency-harness.html?mode=chats&passThrough=1&taskCatalogRows=300&skipTestOutput=1'+query);
    await run(page,requests);
    assert.equal(await page.evaluate(()=>window.injectedReport),undefined);
    assert.deepEqual(extra,[]);assert.deepEqual(errors,[]);
    const stats={name,requests:requests.length,...await state(page)};
    results.push(stats);console.log('PASS',name,requests.length,stats.detail.length);
  } catch(e) {
    console.error(name,requests.slice(0,4),await state(page).catch(()=>null),errors.slice(0,3));throw e;
  } finally {await page.close();}
}
try {
  const selectStats=async(p,days)=>{
    await p.locator('.pena-native-time-view-tab[data-view="'+(days===7?'stats':'stats30')+'"]').click({timeout:3000});
    await p.waitForFunction(()=>dailyTest.stats().ready,null,{timeout:8500});
    await p.locator('.pena-native-time-loading-overlay').waitFor({state:'hidden',timeout:3000});
    return p.evaluate(()=>dailyTest.stats());
  };
  const addHistory=p=>p.evaluate(()=>{
    for (const [id,task,offset,seconds] of [['3101','101',6,900],['3102','303',29,1200]]) {
      timeSeedItems.push({ID:id,TASK_ID:task,USER_ID:'7',SECONDS:seconds,
        CREATED_DATE:timePortalDateKey(Date.now()-offset*86400000)+'T12:00:00+03:00'});
    }
    openGate('details');
  });
  for (const runtime of [source,chromeSource]) for (const selected of [false,true]) await scenario(
    '7 and 30 days before catalog, chrome='+(runtime===chromeSource)+', selected='+selected,'&hold'+(selected?'&selected':''),
    (from,n,to)=>periodReport(from,to),async(p,calls)=>{
      await addHistory(p);await ready(p,selected?3600:5400);
      await p.locator('.pena-native-time-button').click();
      const week=await selectStats(p,7);
      assert.equal(week.strategy,'period-report');assert.equal(week.seconds,selected?4500:6300);
      assert.equal(week.count,null);assert.equal(week.days.length,2);
      assert.equal(week.days[1].seconds,900);
      const month=await selectStats(p,30);
      assert.equal(month.strategy,'period-report');assert.equal(month.seconds,week.seconds+1200);
      assert.equal(month.count,null);assert.equal(month.days[2].seconds,1200);
      assert.equal(await p.locator('.pena-native-time-stats-row').count(),30);
      assert.equal(calls.length,3);
      const detail=selected?['101']:['101','102'];
      assert.ok((await state(p)).detail.every(id=>detail.includes(id)));
      await p.locator('.pena-native-time-refresh').click();
      await p.waitForFunction(()=>!document.querySelector('.pena-native-time-refresh').disabled,null,{timeout:3500});
      await p.locator('.pena-native-time-loading-overlay').waitFor({state:'hidden',timeout:3000});
      assert.equal(calls.length,4);assert.deepEqual(calls[3],calls[2]);
      assert.equal((await state(p)).catalog,false);
      assert.deepEqual(await selectStats(p,7),week);assert.equal(calls.length,4);
      await p.locator('.pena-native-time-stats-row').first().click();
      await ready(p,selected?3600:5400);
      assert.equal((await state(p)).strategy,'day-report');
      await p.evaluate(()=>openGate('catalog'));
    },runtime);
  await scenario('period uses dates from the module, no alternate calendar','',
    (from,n,to)=>periodReport(from,to,true),async(p,calls)=>{
      await addHistory(p);await ready(p,5400);await p.locator('.pena-native-time-button').click();
      const week=await selectStats(p,7);
      assert.equal(week.strategy,'period-report');assert.equal(week.seconds,6300);
      assert.equal(week.days[1].dateKey,new Date(Date.parse(calls[1].date_from.split('.').reverse().join('-'))+86400000).toISOString().slice(0,10));
    });
  for (const runtime of [source,chromeSource]) for (const empty of [true,false]) await scenario('Report before catalog, chrome='+(runtime===chromeSource)+', empty='+empty,'&hold'+(empty?'&blank':''),(from,n,to)=>{
    if (from===to) return empty ? blankReport(to) : report(to);
    const days=['28.09.2026','29.09.2026','30.09.2026','01.10.2026'];
    const columns=values=>values.join('</div><div class="main-grid-cell">');
    const html=report(from).replace('name="date_to" value="'+from+'"','name="date_to" value="'+to+'"');
    const [left,right]=html.split('timecontrol_rs_table_2');
    return left+'timecontrol_rs_table_2'+right.replace(from,columns(days)).replace(/\d : \d\d/g,v=>columns(['—','—',v,'—']));
  },async(p,calls)=>{
    if(!empty){
      await p.waitForFunction(()=>window.dailyTest?.checking(),null,{timeout:3500});
      await p.locator('.pena-native-time-button').click({timeout:2000});
      await p.locator('.pena-native-time-total-value').getByText('1 ч 30 мин').waitFor({timeout:2000});
      assert.equal((await state(p)).ready,true);
      await p.evaluate(()=>openGate('details'));
    }
    await ready(p,empty?0:5400);
    const data=await state(p);
    const first={date_from:'01.10.2026',date_to:'01.10.2026','user_id[]':'7'};
    assert.deepEqual(calls,empty?[first,{...first,date_from:'28.09.2026'}]:[first]);
    assert.equal(data.strategy,'day-report');assert.equal(data.catalog,false);
    if(!empty) await p.waitForFunction(()=>dailyTest.state().items.length===3);
    assert.deepEqual((await state(p)).detail,empty?[]:['101','102']);
    await p.evaluate(()=>openGate('catalog'));
  },runtime);
  // A healthy portal can consistently take longer than 3.5 seconds. Keep
  // the first response even if the editor opens before the report arrives.
  for (const runtime of [source,chromeSource]) await scenario(
    'slow day report stays in flight, chrome='+(runtime===chromeSource),'&hold&nativeCatalog=1&lazyNative=1&nativeFirst=1',async date=>{
      await new Promise(resolve=>setTimeout(resolve,4400));
      return report(date);
    },async(p,calls)=>{
      await p.waitForFunction(()=>window.__PENA_TIME_LOAD_DIAGNOSTICS__?.snapshot()?.phase==='elapsed');
      await p.locator('.pena-native-time-button').click();
      await ready(p,5400);
      await p.locator('.pena-native-time-total-value').getByText('1 ч 30 мин').waitFor({timeout:2000});
      assert.equal(calls.length,1);
      assert.equal((await state(p)).error,undefined);
      await p.evaluate(()=>{openGate('details');openGate('catalog');});
    },runtime);
  const stalled = Promise.withResolvers();
  await scenario('a stalled day retries once and the toolbar recovers by itself',
    '&hold&nativeCatalog=1&lazyNative=1&nativeFirst=1',async(date,n)=>{
      // The first response never arrives. The next complete report must
      // update the closed toolbar without a click or another window.
      if(n===1)await stalled.promise;
      return report(date);
    },async(p,calls)=>{
      await p.waitForFunction(()=>dailyTest.state().error==='REPORT_TIMEOUT',null,{timeout:12000});
      assert.equal((await state(p)).seconds,undefined);
      stalled.resolve();
      await ready(p,5400);
      await p.waitForFunction(()=>dailyTest.state().toolbar==='Сегодня 1:30',null,{timeout:2000});
      assert.equal(calls.length,2);
      assert.deepEqual(calls[0],calls[1]);
      assert.deepEqual((await state(p)).detail,[]);
      await p.evaluate(()=>openGate('catalog'));
    });
  const slowWeek = Promise.withResolvers();
  await scenario('stalled visible week gets one automatic retry without a second click',
    '&hold&nativeCatalog=1&lazyNative=1&nativeFirst=1',async(from,n,to)=>{
      if(n===2)await slowWeek.promise;
      return periodReport(from,to);
    },async(p,calls)=>{
      await ready(p,5400);
      await p.locator('.pena-native-time-button').click();
      await p.locator('.pena-native-time-view-tab[data-view="stats"]').click();
      await p.waitForFunction(()=>window.__PENA_TIME_LOAD_DIAGNOSTICS__.snapshot().read?.errorCode==='REPORT_TIMEOUT',null,{timeout:17000});
      assert.equal(calls.length,2);
      slowWeek.resolve();
      await p.waitForFunction(()=>dailyTest.stats().ready,null,{timeout:6000});
      await p.locator('.pena-native-time-loading-overlay').waitFor({state:'hidden',timeout:2500});
      assert.equal((await p.evaluate(()=>dailyTest.stats())).seconds,6300);
      assert.equal(calls.length,3);
      assert.deepEqual(calls[1],calls[2]);
      await p.evaluate(()=>{openGate('details');openGate('catalog');});
    });
  await scenario('desktop toolbar updates keep the open popover connected','',date=>report(date),async p=>{
    await ready(p,5400);
    await p.locator('.pena-native-time-button').click();
    await p.locator('.pena-native-time-panel:not(.--read-blocked)').waitFor();
    const result=await p.evaluate(async()=>{
      const modal=document.querySelector('.pena-native-time-modal');
      const button=modal.querySelector('.pena-native-time-refresh');
      await Promise.all(modal.getAnimations({subtree:true}).filter(a=>a.animationName==='pena-native-time-window-in').map(a=>a.finished));
      button.focus();
      let removals=0,animations=0;
      const observer=new MutationObserver(events=>{
        for(const e of events)for(const child of e.removedNodes)if(child===modal||child.contains(modal))removals++;
      });
      observer.observe(modal.closest('.pena-native-folder-switcher'),{childList:true,subtree:true});
      modal.addEventListener('animationstart',e=>{if(e.animationName==='pena-native-time-window-in')animations++});
      for(let i=0;i<5;i++){
        dailyTest.redraw();
        await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
      }
      observer.disconnect();
      return {removals,animations,focus:document.activeElement===button,open:modal.matches(':popover-open')};
    });
    console.log('Five toolbar renders',result);
    assert.deepEqual(result,{removals:0,animations:0,focus:true,open:true});
  });
  await scenario('two complete empty module forms confirm an empty day','&blank',(from,n,to)=>blankReport(from).replace('name="date_to" value="'+from,'name="date_to" value="'+to),async(p,calls)=>{
    await ready(p,0);
    const data=await state(p);
    assert.equal(data.strategy,'day-report');assert.equal(data.catalog,false);assert.equal(data.loading,false);
    assert.deepEqual(data.detail,[]);assert.equal(calls.length,2);
  });
  await scenario('cold day shows the module total while both journal and picker are stalled','&hold',date=>report(date),async(p,calls)=>{
    await p.waitForFunction(()=>window.dailyTest?.checking(),null,{timeout:5500});
    assert.equal((await state(p)).ready,true);
    assert.deepEqual((await state(p)).detail,[]);
    const start=Date.now();
    await p.locator('.pena-native-time-button').click({timeout:2000});
    await p.locator('.pena-native-time-total-value').getByText('1 ч 30 мин').waitFor({timeout:2200});
    assert.equal(await p.locator('.pena-native-time-loading-overlay').isVisible(),false);
    const shown=Date.now()-start;
    await p.waitForFunction(()=>{
      const rect=document.querySelector('.pena-native-time-panel').getBoundingClientRect();
      return rect.left>=0 && rect.top>=0 && rect.right<=innerWidth && rect.bottom<=innerHeight;
    },null,{timeout:2000});
    await p.locator('.pena-native-time-panel').screenshot({animations:'disabled',path:'tests/artifacts/time-day-report-summary.png'});
    assert.equal(await p.locator('.pena-native-time-tracked-list .pena-native-time-task-row').count(),0);
    assert.equal(await p.locator('.pena-native-time-tracked-list .pena-native-time-row-delete').count(),0);
    assert.equal((await state(p)).catalog,false);
    await p.evaluate(()=>openGate('details'));
    await ready(p,5400);
    await p.locator('.pena-native-time-panel:not(.--read-blocked) .pena-native-time-total-value').getByText('1 ч 30 мин').waitFor({timeout:2200});
    assert.match(await p.locator('.pena-native-time-caption').textContent(),/отчёт Битрикс24/);
    const toggle=p.locator('.pena-native-time-tracked-toggle');
    if(await toggle.getAttribute('aria-expanded')==='false')await toggle.click();
    await p.waitForFunction(()=>dailyTest.state().items.length===3,null,{timeout:3500});
    const s=await state(p);assert.equal(s.strategy,'day-report');assert.deepEqual(s.items,['2003','2002','2001']);
    assert.equal(s.catalog,false);assert.deepEqual(s.detail,['101','102']);
    await p.locator('.pena-native-time-tracked-list .pena-native-time-entry-row').first().waitFor({timeout:2000});
    assert.equal(await p.locator('.pena-native-time-tracked-list .pena-native-time-row-delete').count(),3);
    await p.locator('.pena-native-time-panel').screenshot({path:'tests/artifacts/time-day-report-entries.png'});
    await p.evaluate(()=>openGate('catalog'));
    await p.waitForFunction(()=>dailyTest.state().catalog,null,{timeout:8000});
    await p.evaluate(()=>Promise.all([dailyTest.load(),dailyTest.load()]));
    assert.equal(calls.length,1);assert.deepEqual((await state(p)).detail,['101','102']);
    await p.setViewportSize({width:360,height:720});
    assert.ok(await p.locator('.pena-native-time-caption').evaluate(n=>n.scrollWidth<=n.clientWidth+1));
    await p.locator('.pena-native-time-panel').screenshot({path:'tests/artifacts/time-day-report-360.png'});
    const date=await p.evaluate(()=>timePortalDateKey().split('-').reverse().join('.'));
    assert.deepEqual(calls[0],{date_from:date,date_to:date,'user_id[]':'7'});
    console.log('Panel visible in local Chromium (ms)',shown);
  });
  await scenario('closed toolbar refreshes on a journal change before loading the picker','',(date,n)=>n===1?report(date):
    report(date,'7',[['101','1','1 : 15'],['102','','0 : 30']],'1 : 45'),async(p,calls)=>{
    await ready(p,5400);
    assert.equal((await state(p)).loading,false);
    await p.evaluate(()=>{
      timeSeedItems.push({ID:'3001',TASK_ID:'101',USER_ID:'7',SECONDS:900,CREATED_DATE:timePortalDateKey()+'T15:00:00+03:00'});
      dailyTest.invalidate('101');
    });
    await ready(p,6300);assert.equal(calls.length,2);
    assert.equal((await state(p)).loading,false);
    assert.equal((await state(p)).catalog,false);
  });
  await scenario('manual refresh while the picker is blocked','&hold',(date,n)=>n===1?report(date):
    report(date,'7',[['101','1','1 : 15'],['102','','0 : 30']],'1 : 45'),async(p,calls)=>{
    await p.evaluate(()=>openGate('details'));
    await ready(p,5400);
    await p.locator('.pena-native-time-button').click();
    await p.waitForFunction(()=>dailyTest.state().loading);
    await p.evaluate(()=>timeSeedItems.push({ID:'3001',TASK_ID:'101',USER_ID:'7',SECONDS:900,CREATED_DATE:timePortalDateKey()+'T15:00:00+03:00'}));
    await p.locator('.pena-native-time-refresh').click();
    await ready(p,6300);
    assert.equal((await state(p)).catalog,false);assert.equal(calls.length,2);
    await p.evaluate(()=>openGate('catalog'));
  });
  await scenario('selected projects without unassigned tasks','&selected',date=>report(date),async(p,calls)=>{
    await ready(p,3600);await p.locator('.pena-native-time-button').click();await p.waitForFunction(()=>dailyTest.state().items.length===2);assert.deepEqual((await state(p)).detail,['101']);assert.equal(calls.length,1);
  });
  await scenario('a newer time entry fences an already dispatched report','&hold',(date,n)=>n===1?report(date):
    report(date,'7',[['101','1','1 : 15'],['102','','0 : 30']],'1 : 45'),async(p,calls)=>{
    await p.waitForFunction(()=>window.dailyTest?.checking(),null,{timeout:5000});
    await p.evaluate(()=>{
      timeSeedItems.push({ID:'3001',TASK_ID:'101',USER_ID:'7',SECONDS:900,CREATED_DATE:timePortalDateKey()+'T15:00:00+03:00'});
      dailyTest.invalidate('101');
      openGate('details');
    });
    await ready(p,6300);assert.equal(calls.length,2);
    assert.equal((await state(p)).strategy,'day-report');
    await p.evaluate(()=>openGate('catalog'));
  });
  await scenario('switching projects discards the old report','&hold',date=>report(date),async(p,calls)=>{
    await p.waitForFunction(()=>window.dailyTest?.checking(),null,{timeout:5000});
    await p.evaluate(()=>{dailyTest.configure(false);openGate('details');openGate('catalog');});
    await p.locator('.pena-native-time-button').click({timeout:2000});
    await ready(p,3600);
    await p.waitForFunction(()=>dailyTest.state().items.length===2,null,{timeout:3500});
    assert.deepEqual((await state(p)).items,['2002','2001']);assert.equal(calls.length,2);
  });
  await scenario('twenty concurrent refreshes share one request, and a failed refresh preserves the report','',
    (date,n)=>n===2?{status:403}:report(date),async(p,calls)=>{
      await ready(p,5400);await p.locator('.pena-native-time-button').click();
      await p.waitForFunction(()=>dailyTest.state().items.length===3);
      await p.evaluate(()=>Promise.allSettled(Array.from({length:20},()=>dailyTest.load(true))));
      assert.equal(calls.length,2);const saved=await state(p);
      assert.equal(saved.seconds,5400);assert.equal(saved.error,'REPORT_HTTP_403');
      await p.locator('.pena-native-time-meta').getByText(/Показан последний отчёт/).waitFor({timeout:3000});
      assert.equal(await p.locator('.pena-native-time-row-delete').count(),0);
      await p.evaluate(()=>dailyTest.load(true));assert.equal(calls.length,3);
      assert.equal((await state(p)).error,undefined);
    });
  await scenario('stalled previous date never overwrites the current day','',async(date,n)=>{
      if(n===2) await new Promise(resolve=>setTimeout(resolve,450));
      return n===2?report(date,'7',[['101','1','0 : 05']],'0 : 05'):report(date);
    },async(p,calls)=>{
      await ready(p,5400);await p.locator('.pena-native-time-button').click();
      await p.waitForFunction(()=>dailyTest.state().items.length===3);
      await p.evaluate(()=>dailyTest.select('2020-04-02'));
      await p.waitForFunction(()=>!dailyTest.state().ready);
      await p.evaluate(()=>dailyTest.select(timePortalDateKey()));
      await ready(p,5400);await p.waitForTimeout(520);
      assert.equal((await state(p)).seconds,5400);assert.equal(calls.length,2);
    });
  await scenario('more than 150 archived tasks do not require the picker or journals','',date=>
    report(date,'7',Array.from({length:240},(_,i)=>[String(120000+i),'1','0 : 01']),'4 : 00'),async(p,calls)=>{
      await ready(p,14400);assert.equal(calls.length,1);
      const result=await state(p);assert.deepEqual(result.detail,[]);assert.equal(result.catalog,false);
    });
  await scenario('missing module is retried on reload without journal fanout','',(date,n)=>n===1?{status:404}:report(date),async(p,calls)=>{
    await p.waitForFunction(()=>window.dailyTest?.state().error==='REPORT_HTTP_404',null,{timeout:4000});
    assert.deepEqual((await state(p)).detail,[]);
    await p.reload();await ready(p,5400);assert.equal(calls.length,2);
  });
  await scenario('transient server error recovers automatically','',(date,n)=>n===1?{status:503}:report(date),async(p,calls)=>{
    await ready(p,5400);assert.equal(calls.length,2);assert.deepEqual((await state(p)).detail,[]);
  });
  await scenario('entry mismatch cannot replace the module total','',date=>report(date,'7',[['101','1','0 : 30'],['102','','1 : 00']]),async p=>{
    await ready(p,5400);await p.locator('.pena-native-time-button').click();
    await p.waitForFunction(()=>dailyTest.state().detailsError,null,{timeout:4000});
    assert.equal((await state(p)).seconds,5400);assert.deepEqual((await state(p)).items,[]);
    assert.equal(await p.locator('.pena-native-time-row-delete').count(),0);
  });
  for (const [name,reply] of [
    ['foreign user',date=>report(date,'8')],
    ['incorrect date',()=>report('01.02.1999')],
    ['wrong total',date=>report(date,'7',undefined,'1 : 20')],
    ['empty result cannot hide a real journal',date=>report(date,'7',[],'—')],
    ['missing grid',()=>'<form action="/services/timecontrol-new/"></form>'],
    ['blank form with real journal entries',blankReport],
    ['incomplete empty form',date=>blankReport(date).replace('page__sidebar','broken')],
    ['duplicate task',date=>report(date,'7',[['101','1','1 : 00'],['101','1','0 : 30']])],
    ['different date column',date=>report(date).replace('>'+date+'<','>01.01.1990<')],
    ['filtered user selection',date=>report(date).replace('</form>','<input checked name="user_id[]" value="9"></form>')],
    ['unexpected project filter',date=>report(date).replace('</form>','<input checked name="group[]" value="1"></form>')],
    ['access denied',()=>({status:403})],
    ['redirect',()=>({status:302,headers:{location:'/forbidden'}})],
    ['login',()=>'<form action="/login/"></form>']
  ]) await scenario(name,'',reply,async p=>{
    await p.waitForFunction(()=>window.dailyTest?.state().error,null,{timeout:5000});
    const result=await state(p);assert.equal(result.seconds,undefined);assert.deepEqual(result.detail,[]);assert.ok(!result.ready);
  });
  mkdirSync('tests/artifacts',{recursive:true});
  writeFileSync('tests/artifacts/time-day-report-regression.json',JSON.stringify(results,null,2));
}finally{await browser.close();}
