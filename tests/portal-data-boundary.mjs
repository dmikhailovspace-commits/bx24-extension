// Local mock origins only. Exercise both shipped variants without host permissions or a live portal.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { chromium } from 'playwright';
import { chromeFiles } from '../tools/build-chrome.mjs';
import { report } from './lib/report-fixture.mjs';

const desktop = file => readFileSync(new URL('../extension/' + file, import.meta.url), 'utf8');
const packaged = chromeFiles().files;
const chromeFile = file => packaged.get(file).toString();
const employee = '719283';
const marker = 'private-dialog-Z9';
const outside = 'https://outside.example.test/' + marker;
const pixel = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const logo = 'chrome-extension://' + 'a'.repeat(32) + '/icons/logo.png';

async function testClient(browser, file, origin) {
  const page = await browser.newPage();
  const requests = [], unexpected = [], errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => {
    const url = new URL(request.url());
    if (/^https?:$/.test(url.protocol) && url.origin !== origin) unexpected.push(url.href);
  });
  const documentUrl = origin + '/online/?dialog=' + marker;
  let redirectReport = false;
  await page.route('**/*', route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.href === documentUrl) {
      return route.fulfill({ contentType: 'text/html', body: '<!doctype html><base href="' + outside + '/"><body></body>' });
    }
    if (url.origin !== origin || !['/upload/avatar.png','/upload/redirect.png','/bitrix/services/main/ajax.php','/services/timecontrol-new/'].includes(url.pathname)) {
      unexpected.push(url.href);
      return route.abort();
    }
    requests.push({ path: url.pathname, query: url.searchParams, method: request.method(), headers: request.headers(), body: request.postData() });
    if (url.pathname === '/upload/avatar.png') {
      return route.fulfill({ contentType: 'image/png', body: Buffer.from(pixel, 'base64') });
    }
    if (url.pathname === '/services/timecontrol-new/' && !redirectReport) {
      return route.fulfill({
        contentType: 'text/html',
        body: report('15.10.2026', employee).replace('/forbidden', outside)
      });
    }
    // A 307 would forward POST bodies and query context if the client followed it.
    return route.fulfill({ status:307, headers:{ location:outside } });
  });
  try {
    await page.goto(documentUrl);
    await page.evaluate(({ employee, marker, logo }) => {
      window.BX = { message: key => key === 'USER_ID' ? employee : '', bitrix_sessid: () => marker };
      window.__PENA_LOGO_URL_OVERRIDE__ = logo;
    }, { employee, marker, logo: file === desktop ? outside : logo });
    for (const name of ['native-catalog.js', 'native-time-control.js']) {
      await page.addScriptTag({content:file(name)});
    }
    const anchor = 'const _PENA_TIME_CACHE_TTL_MS =';
    const expose = 'window.probe = { logo:_PENA_LOGO_URL, reportUrl:_PENA_TIME_REPORT_URL, path:_normalizeBitrixPath,' +
      ' safe:_penaAvatarUrl, row:_createDialogControlNativeRemoteRow, update:_updateDialogControlNativeRemoteRow,' +
      ' action:_runBitrixAction, open:_openBitrixUrl, report:_fetchDialogDayReport, pending:()=>_penaAvatarLoads.size,' +
      ' employees(users){ const host=document.body, panel=document.createElement("section"), list=document.createElement("div");' +
      ' list.className="bx-im-list-container-recent__elements";list.style.height="100px";host.append(list,panel);' +
      ' window.__PENA_ACTIVE_LIST_CONTEXT__={list};' +
      ' _penaEmployeeSearch={panel,host,users,header:list,next:null,scope:_getDialogNativeSharedAuditScopeKey(),query:String(filters.query||"").trim()};' +
      ' _renderPenaEmployeeSearch(_penaEmployeeSearch);list.remove();return panel; } };';
    await page.addScriptTag({content:file('injected.js').replace(anchor, expose + '\n' + anchor)});
    assert.deepEqual(errors, []);
    const urls = await page.evaluate(({outside, pixel}) => {
      const values = [outside,'//outside.example.test/photo','http://'+location.host+'/img',
        location.origin+':123/img', 'https://other:pass@'+location.host+'/img', 'blob:' + outside,
        'data:text/html,image', 'javascript:void(0)', '/\\outside.example.test/img',
        'url("' + outside + '")', 'url("/upload/1"),url("' + outside + '")'];
      const blocked = values.map(value => probe.safe(value));
      const blockedPaths = [outside,location.origin+'//outside.example.test/path','blob:'+location.origin+'/a',
        'https://other:pass@'+location.host+'/img'].map(value => probe.path(value));
      return {
        blocked, blockedPaths, logo:probe.logo, report:probe.reportUrl, path:probe.path('/tasks/task/view/101/'),
        local:probe.safe('url("/upload/avatar.png")'), embedded:probe.safe('data:image/png;base64,'+pixel)
      };
    }, {outside,pixel});
    assert.ok(urls.blocked.every(value => value === ''), JSON.stringify(urls.blocked));
    assert.ok(urls.blockedPaths.every(value => value === ''));
    assert.equal(urls.logo, file === desktop ? '' : logo);
    assert.equal(urls.report, origin+'/services/timecontrol-new/?login=yes');
    assert.equal(urls.path, '/tasks/task/view/101/');
    assert.equal(urls.local, origin+'/upload/avatar.png');
    assert.equal(urls.embedded, 'data:image/png;base64,'+pixel);
    const targets = await page.evaluate(outside => {
      const opened = [];
      BX.SidePanel = {Instance:{open:url=>opened.push(new URL(url,document.baseURI).href)}};
      probe.open(outside);
      probe.open(location.origin + '//outside.example.test/path');
      probe.open('/tasks/task/view/101/');
      return opened;
    },outside);
    assert.deepEqual(targets,[origin+'/tasks/task/view/101/']);

    await page.evaluate(({outside, marker}) => {
      const employee = (id, avatar) => ({ id:String(id), avatar, name:'Test Employee' });
      const employees = probe.employees([employee(1,outside), employee(2,'/upload/redirect.png'), employee(3,'/upload/avatar.png')]);
      if (employees.querySelectorAll('button').length !== 3) throw new Error('Employee fixture did not mount');
      const row = (id, meta, original=null) => {
        const item={id:'chat'+id,title:marker};
        const el=probe.row(item,meta,original); el.id='row'+id;document.body.append(el);return el;
      };
      row(1,{avatarUrl:outside,lastAuthorAvatarUrl:outside});
      row(2,{avatarUrl:'/upload/redirect.png',lastAuthorAvatarUrl:'/upload/redirect.png'});
      row(3,{avatarUrl:'/upload/avatar.png',lastAuthorAvatarUrl:'/upload/avatar.png'});
      const recycled=row(4,{avatarUrl:'/upload/avatar.png'});
      probe.update(recycled,{id:'chat9',title:'New'}, {avatarUrl:outside});
      // Simulate the native computed style without asking the host page to load it.
      const original=document.createElement('div'), avatar=document.createElement('div');
      avatar.className='test-avatar';original.append(avatar);
      const readStyle=window.getComputedStyle;
      try {
        for (const [id,src] of [[5,outside],[6,'/upload/avatar.png']]) {
          window.getComputedStyle=(node,...args)=>node===avatar?{backgroundImage:'url("'+src+'")'}:readStyle(node,...args);
          row(id,{},original);
        }
      } finally { window.getComputedStyle=readStyle; }
    }, {outside,marker});
    await page.waitForFunction(() => probe.pending() === 0 && document.querySelector('#row3 img')?.naturalWidth === 1);
    const images = await page.evaluate(() => ({
      sources: [...document.querySelectorAll('img[src]')].map(image => image.src),
      valid: [...document.querySelectorAll('#row3 img,#row6 .pena-native-remote-avatar-image,.pena-employee-search-avatar img')].filter(img=>img.naturalWidth === 1 && !img.hidden).length,
      fallbacks: [...document.querySelectorAll('#row1,#row2,#row4,#row5')].filter(row=>!row.querySelector('.pena-native-remote-avatar-initials').hidden && !row.querySelector('img[src]')).length,
      untrustedCSS: [...document.querySelectorAll('.pena-native-remote-avatar')].some(node=>node.style.backgroundImage),
      employees: document.querySelectorAll('.pena-employee-search-avatar img').length
    }));
    assert.equal(images.valid,4,JSON.stringify(images));
    assert.ok(images.sources.every(src => src.startsWith('blob:'+origin+'/')));
    assert.equal(images.fallbacks,4);
    assert.equal(images.untrustedCSS,false);
    assert.equal(images.employees,1);
    const recycledSource = await page.evaluate(() => {
      const row = document.querySelector('#row3');
      probe.update(row, {id:'chat3'}, {avatarUrl:'/upload/avatar.png'}, row);
      return row.querySelector('img').dataset.penaSrc;
    });
    assert.equal(recycledSource, origin+'/upload/avatar.png','Decoded blob never replaces the original URL');
    assert.equal(requests.filter(r=>r.path==='/upload/avatar.png').length,1,'Concurrent consumers share one download');
    assert.equal(requests.filter(r=>r.path==='/upload/redirect.png').length,1);
    const rows=await page.evaluate(user=>probe.report('2026-10-15',user),employee);
    assert.equal(rows.rows.length,2);
    assert.equal(await page.evaluate(()=>!!window.injectedReport),false);
    redirectReport=true;
    assert.equal(await page.evaluate(async user=>(await probe.report('2026-10-15',user)).error,employee),'REPORT_NETWORK');
    const failed = await page.evaluate(marker=>probe.action('im.test', {dialog:marker}).then(()=>false,()=>true),marker);
    assert.equal(failed,true);
    const ajax=requests.find(r=>r.path==='/bitrix/services/main/ajax.php');
    assert.equal(ajax.method,'POST');
    assert.equal(ajax.query.get('action'),'im.test');
    assert.ok(ajax.body.includes(marker));
    assert.deepEqual(requests.filter(r=>r.path==='/services/timecontrol-new/').map(r=>r.query.get('user_id[]')),[employee,employee]);
    for (const request of requests) assert.equal(request.headers.referer,undefined,request.path);
    assert.deepEqual(unexpected,[]);
    assert.deepEqual(errors,[]);
    console.log('PASS',file.name,'portal requests',requests.length,'external requests',unexpected.length,'invalid URLs',urls.blocked.length+urls.blockedPaths.length);
  } finally { await page.close(); }
}

async function testUpdater() {
  const requests=[], messages=[];
  const repo='dmikhailovspace-commits/bx24-extension';
  const raw='https://raw.githubusercontent.com/'+repo;
  const metadata={version:'99.2.0',raw_base_url:raw+'/v99.2.0',release_url:'https://github.com/'+repo+'/releases/tag/v99.2.0'};
  let listener;
  const chrome={runtime:{
    id:'test', getManifest:()=>({version:JSON.parse(desktop('manifest.json')).version, permissions:['nativeMessaging']}),
    onMessage:{addListener:fn=>listener=fn}, onInstalled:{addListener:()=>{}},
    sendNativeMessage:(name,message,done)=>{assert.equal(name,'com.pena.agency.helper');messages.push({...message});done({ok:true,protocol:1});}
  },storage:{local:{get:(_keys,done)=>done({}),set:(_data,done)=>done?.()}}};
  const fetch=async(url,options)=>{
    requests.push({url,options});
    if(requests.length===1) throw new TypeError('Mock redirect');
    return {ok:true,json:async()=>metadata};
  };
  runInNewContext(desktop('background.js'),{chrome,fetch,AbortController,setTimeout,clearTimeout,URL});
  const sender={id:'test',url:'https://portal.example.test/?dialog='+marker};
  const request=action=>new Promise(resolve=>listener({channel:'pena.update.v1',action,force:true,version:metadata.version,dialog:marker,userId:employee},sender,resolve));
  assert.equal((await request('check')).ok,true);
  assert.equal((await request('apply')).ok,true);
  assert.deepEqual(messages,[{action:'status'},{action:'apply',version:metadata.version}]);
  runInNewContext(desktop('popup.js'),{chrome,fetch,document:{getElementById:()=>null}});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(requests.length,4);
  for(const {url,options} of requests){
    const parsed=new URL(url);
    assert.ok([raw+'/main/update.json','https://api.github.com/repos/'+repo+'/contents/update.json'].includes(parsed.origin+parsed.pathname));
    for(const [name,value] of parsed.searchParams) assert.ok((name==='ref'&&value==='main') || (name==='pena_update'&&/^\d+$/.test(value)));
    assert.equal(options.redirect,'error');
    assert.equal(options.credentials,'omit');
    assert.equal(options.referrerPolicy,'no-referrer');
    assert.equal(options.body,undefined);
    assert.equal(options.method??'GET','GET');
    assert.ok(!options.headers || JSON.stringify(options.headers)==='{"Accept":"application/vnd.github.raw+json"}');
    assert.ok(!JSON.stringify({url,options}).includes(marker));
  }
  assert.match(desktop('content.js'),/downloadLink\.rel='noopener noreferrer';downloadLink\.referrerPolicy='no-referrer'/);
  for(const name of ['content.js','background.js','popup.js','portal-worker.js']){
    assert.doesNotMatch(chromeFile(name),/raw\.githubusercontent\.com|api\.github\.com|sendNativeMessage/);
  }
  console.log('PASS GitHub updater', requests.length, 'mock requests and',messages.length,'mock helper messages');
}

await testUpdater();
const browser=await chromium.launch({headless:true,args:['--host-resolver-rules=MAP * 127.0.0.1']});
try {
  await testClient(browser,desktop,'https://alpha.example.test');
  await testClient(browser,chromeFile,'https://beta.example.test:8443');
} finally { await browser.close(); }
