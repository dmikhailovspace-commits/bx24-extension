import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, cpSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { createHash } from 'node:crypto';
import { validateUpdatePublication } from '../tools/publish-update-channel.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = path => readFileSync(join(root, path), 'utf8');
const manifest = JSON.parse(read('extension/manifest.json'));
const update = JSON.parse(read('update.json'));
const channelFixture = {
  local: update, published: structuredClone(update), current: {version:'0.0.0'},
  latest: {tag_name:'v'+update.version},
  release: {tag_name:'v'+update.version,draft:false,prerelease:false,assets:
    [`BX24_Chat_Sorter_Windows_v${update.version}.exe`,`BX24_Chat_Sorter_macOS_Universal_v${update.version}.dmg`,`BX24_Chat_Sorter_Chrome_v${update.version}.zip`]
      .flatMap(name=>[name,name+'.sha256']).map(name=>({name,size:1,digest:'sha256:'+'a'.repeat(64)}))}
};
validateUpdatePublication(channelFixture);
for (const change of [
  f=>{f.current.version='999.0.0';}, f=>{f.release.draft=true;},
  f=>{f.release.assets.pop();},f=>{f.latest.tag_name='v0.0.0';},
  f=>{f.published.version='0.0.0';},f=>{f.release.assets[0].digest='';}
]) {const fixture=structuredClone(channelFixture);change(fixture);assert.throws(()=>validateUpdatePublication(fixture));}
const setup = read('installers/windows/setup.iss');
const content = read('extension/content.js');
const workerEntry = manifest.background?.service_worker || '';
const workerBootstrap = workerEntry ? read(`extension/${workerEntry}`) : '';
const injected = read('extension/injected.js');
const injectedCss = read('extension/injected.css');
const distDir = join(root, 'dist');
const windowsUpdater = join(root, 'installers/windows/updater.ps1');
const windowsUpdaterSource = read('installers/windows/updater.ps1');
const macInstaller = read('installers/macos/install-gui.sh');
const macUpdater = read('installers/macos/updater.sh');
const macBuilder = read('installers/macos/build.sh');
const macLauncher = read('installers/macos/launcher/main.go');
const macLauncherInfo = read('installers/macos/launcher-Info.plist');
const releaseWorkflow = read('.github/workflows/build-macos.yml');
const escapeRegExp = value => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const requiredRuntime = [
  workerEntry,
  'background.js',
  'content.js',
  'native-catalog.js',
  'native-interaction-state.js',
  'native-time-control.js',
  'native-lifecycle.js',
  'dialog-repository.js',
  'injected.js',
  'injected.css',
  'manifest.json',
  'popup.html',
  'popup.js',
  'fonts/Onest-Variable.ttf',
  'fonts/Unbounded-Variable.ttf',
  'icons/icon16.png',
  'icons/icon48.png',
  'icons/icon128.png',
  'icons/logo.png'
];

const setupVersion = setup.match(/#define\s+AppVersion\s+"([^"]+)"/)?.[1];
const injectedVersion = injected.match(/const\s+VER\s*=\s*'([^']+)'/)?.[1];
assert.equal(update.schema_version, 2);
assert.equal(update.version, manifest.version);
assert.equal(setupVersion, manifest.version);
assert.equal(injectedVersion, manifest.version);
assert.match(workerEntry, /^worker-v[^/]*\.js$/, 'manifest must register a release-specific MV3 worker');
assert.match(workerBootstrap, new RegExp(`const\\s+PENA_WORKER_ENTRY\\s*=\\s*'${escapeRegExp(workerEntry)}'`));
assert.match(workerBootstrap, new RegExp(`const\\s+PENA_WORKER_BUILD\\s*=\\s*'${escapeRegExp(manifest.version)}'`));
assert.match(workerBootstrap, /const\s+PENA_WORKER_PROTOCOL\s*=\s*'dialog-repository-v2'/);
assert.match(workerBootstrap, /globalThis\.__PENA_WORKER_ENTRY__\s*=\s*PENA_WORKER_ENTRY/);
assert.match(workerBootstrap, /globalThis\.__PENA_WORKER_BUILD__\s*=\s*PENA_WORKER_BUILD/);
assert.match(workerBootstrap, /globalThis\.__PENA_WORKER_PROTOCOL__\s*=\s*PENA_WORKER_PROTOCOL/);
assert.match(workerBootstrap, /background\.js\?release=\$\{encodeURIComponent\(manifestVersion\)\}/);
assert.match(workerBootstrap, /workerBuild=\$\{encodeURIComponent\(PENA_WORKER_BUILD\)\}/);
assert.match(workerBootstrap, /protocol=\$\{encodeURIComponent\(PENA_WORKER_PROTOCOL\)\}/);
assert.match(content, /response\.entry\s*===\s*_expectedWorkerEntry/);
assert.match(content, /response\.build\s*===\s*_expectedWorkerBuild/);
assert.match(content, /response\.protocol\s*===\s*_expectedWorkerProtocol/);
assert.ok(!existsSync(join(root, 'extension', 'service-worker.js')), 'stale generic worker entry must stay removed');
assert.deepEqual(
  update.extension_files.filter(path => /(?:^|\/)(?:service-worker|worker-v[^/]*)\.js$/i.test(path)),
  [workerEntry],
  'update.json must declare only the worker registered by manifest.json'
);
assert.match(windowsUpdaterSource, /Manifest\.background\.service_worker/);
assert.match(windowsUpdaterSource, /fonts\/Onest-Variable\.ttf/);
assert.match(windowsUpdaterSource, /fonts\/Unbounded-Variable\.ttf/);

const expectedReleaseArtifacts = [
  `BX24_Chat_Sorter_Windows_v${manifest.version}.exe`,
  `BX24_Chat_Sorter_Windows_v${manifest.version}.exe.sha256`,
  `BX24_Chat_Sorter_macOS_Universal_v${manifest.version}.dmg`,
  `BX24_Chat_Sorter_macOS_Universal_v${manifest.version}.dmg.sha256`
];
const presentReleaseArtifacts = existsSync(distDir)
  ? readdirSync(distDir, { withFileTypes: true })
      .filter(entry => entry.isFile())
      .map(entry => entry.name)
      .sort()
  : [];
assert.deepEqual(
  presentReleaseArtifacts,
  presentReleaseArtifacts.filter(name => expectedReleaseArtifacts.includes(name)),
  'dist/ contains stale or unexpected release artifacts'
);
if (process.env.PENA_REQUIRE_RELEASE_ARTIFACTS === '1') {
  const targets = process.env.PENA_RELEASE_TARGETS || 'windows,macos';
  assert.ok(['windows,macos', 'windows'].includes(targets), 'Unknown release target profile');
  if (targets === 'windows') {
    assert.equal(update.distribution, 'local', 'Windows-only acceptance requires explicit local distribution');
    assert.deepEqual(update.release_targets, ['windows']);
  }
  const requiredArtifacts = targets === 'windows' ? expectedReleaseArtifacts.slice(0, 2) : expectedReleaseArtifacts;
  assert.deepEqual(
    presentReleaseArtifacts,
    requiredArtifacts.slice().sort(),
    'current installers with SHA-256 sidecars are required for every requested target'
  );
  for (const artifactName of requiredArtifacts.filter(name => !name.endsWith('.sha256'))) {
    const artifactPath = join(distDir, artifactName);
    const sidecarPath = `${artifactPath}.sha256`;
    const expectedHash = readFileSync(sidecarPath, 'utf8').trim().split(/\s+/)[0]?.toLowerCase();
    assert.match(expectedHash || '', /^[a-f0-9]{64}$/, `invalid SHA-256 sidecar: ${artifactName}.sha256`);
    const actualHash = createHash('sha256').update(readFileSync(artifactPath)).digest('hex');
    assert.equal(actualHash, expectedHash, `SHA-256 mismatch: ${artifactName}`);
  }
}
assert.match(setup, /extension\\fonts\\\*";\s+DestDir:\s+"\{#StageDir\}\\fonts"/i, 'Windows installer omits bundled fonts');
const nativeRowCssBlock = source => {
  const start = source.indexOf('.bx-im-list-recent-item__wrap.pena-native-chat-row');
  const endRule = '#anit-filters .controls-pop-close';
  const endStart = source.indexOf(endRule, start);
  return start >= 0 && endStart >= 0 ? source.slice(start, endStart).trim() : '';
};
assert.ok(nativeRowCssBlock(injectedCss), 'native row CSS contract is missing');
assert.equal(nativeRowCssBlock(injected), nativeRowCssBlock(injectedCss), 'inline and manifest native row CSS diverged');
assert.equal(
  update.raw_base_url,
  `https://raw.githubusercontent.com/dmikhailovspace-commits/bx24-extension/v${manifest.version}`
);
assert.equal(
  update.injected_js_url,
  `${update.raw_base_url}/extension/injected.js`
);

assert.deepEqual(update.extension_files, requiredRuntime);
for (const path of requiredRuntime) {
  assert.ok(existsSync(join(root, 'extension', path)), `missing runtime file: ${path}`);
}
assert.match(setup, new RegExp(escapeRegExp(workerEntry)), 'Windows installer omits manifest service worker');
const listFiles = directory => readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
  const absolute = join(directory, entry.name);
  return entry.isDirectory()
    ? listFiles(absolute)
    : [absolute.slice(join(root, 'extension').length + 1).replaceAll('\\', '/')];
});
assert.deepEqual(
  listFiles(join(root, 'extension')).sort(),
  requiredRuntime.slice().sort(),
  'extension/ must contain only files shipped in update.json'
);
assert.deepEqual(
  readdirSync(join(root, 'installers'), { withFileTypes: true })
    .filter(entry => entry.isDirectory()).map(entry => entry.name).sort(),
  ['macos', 'windows'],
  'installers/ must contain only macos/ and windows/'
);
assert.deepEqual(
	 readdirSync(join(root, 'installers', 'macos')).sort(),
	['build.sh', 'install-gui.sh', 'launcher', 'launcher-Info.plist', 'updater.sh'],
  'macOS installer folder has unexpected files'
);
assert.deepEqual(
  readdirSync(join(root, 'installers', 'macos', 'launcher')).sort(),
  ['main.go'],
  'macOS native launcher source has unexpected files'
);
assert.deepEqual(
  readdirSync(join(root, 'installers', 'windows')).sort(),
  ['build.bat', 'pena_host.bat', 'pena_host.ps1', 'setup.iss', 'updater.ps1'],
  'Windows installer folder has unexpected files'
);
for (const module of ['native-catalog.js', 'native-interaction-state.js', 'native-time-control.js', 'native-lifecycle.js', 'dialog-repository.js', 'injected.js']) {
  const resources = manifest.web_accessible_resources.flatMap(entry => entry.resources || []);
  assert.ok(resources.includes(module), `manifest does not expose ${module}`);
  assert.match(setup, new RegExp(module.replaceAll('.', '\\.')));
}
assert.ok(
  manifest.web_accessible_resources.flatMap(entry => entry.resources || []).includes('manifest.json'),
  'content loader cannot verify the on-disk release manifest'
);
for (const sourcePath of update.windows_files) {
  assert.ok(existsSync(join(root, sourcePath)), `missing Windows release file: ${sourcePath}`);
  assert.match(setup, new RegExp(sourcePath.split('/').at(-1).replaceAll('.', '\\.')));
}
for (const sourcePath of update.macos_files) {
  assert.ok(existsSync(join(root, sourcePath)), `missing macOS release file: ${sourcePath}`);
}
assert.ok(!existsSync(join(root, 'installers/macos/install_bundle.command')), 'legacy macOS installer must stay removed');
assert.ok(!existsSync(join(root, 'installers/macos/install.command')), 'terminal-based macOS installer must stay removed');
assert.ok(!existsSync(join(root, 'installers/build')), 'legacy installer build folder must stay removed');
assert.match(macInstaller, /VERSION=.*manifest\.json/);
assert.match(macInstaller, /pena_updater\.sh/);
assert.match(macInstaller, /display alert "Установить сортировщик чатов Bitrix24\?"/);
assert.doesNotMatch(macInstaller, /tell application "Terminal"/);
assert.doesNotMatch(macInstaller, /printf\s+'[^']*%q/);
assert.doesNotMatch(macInstaller, /launcher-template\.sh/);
assert.match(macInstaller, /pena-launcher/);
assert.match(macInstaller, /bitrix-executable\.path/);
assert.match(macInstaller, /extension-directory\.path/);
assert.match(macUpdater, /PENA_LAUNCHER=/);
assert.match(macBuilder, /hdiutil create/);
assert.match(macBuilder, /hdiutil verify/);
assert.match(macBuilder, /BX24_Chat_Sorter_macOS_Universal_v\$\{VERSION\}\.dmg/);
assert.match(macBuilder, /BX24 Chat Sorter Installer\.app/);
assert.match(macBuilder, /install-gui\.sh/);
assert.match(macBuilder, /GOARCH=amd64/);
assert.match(macBuilder, /GOARCH=arm64/);
assert.match(macBuilder, /lipo -create/);
assert.match(macBuilder, /pena-launcher-universal/);
assert.match(macBuilder, /LSMinimumSystemVersion<\/key><string>12\.0<\/string>/);
assert.match(macLauncher, /syscall\.Exec/);
assert.match(macLauncher, /install-gui\.sh/);
assert.match(macLauncher, /bitrix-executable\.path/);
assert.match(macLauncherInfo, /LSMinimumSystemVersion<\/key><string>12\.0<\/string>/);
assert.match(setup, /Extension\.staged-installer/);
assert.match(setup, /-InstallFrom/);
assert.match(releaseWorkflow, /push:\s*\n\s*tags:\s*\n\s*- 'v\*'/, 'tag push does not start the installer release');
assert.match(releaseWorkflow, /runs-on:\s*windows-2025/, 'release workflow does not build Windows on Windows');
assert.match(releaseWorkflow, /runs-on:\s*macos-15/, 'release workflow does not build macOS on macOS');
assert.equal((releaseWorkflow.match(/actions\/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1/g) || []).length, 4, 'all release jobs must checkout the tagged source with pinned checkout v7.0.1');
assert.match(releaseWorkflow, /Advance desktop update channel[\s\S]*node tools\/publish-update-channel.mjs/);
assert.match(releaseWorkflow, /actions\/setup-node@820762786026740c76f36085b0efc47a31fe5020/);
assert.match(releaseWorkflow, /node-version:\s*24\.19\.0/);
assert.match(releaseWorkflow, /pnpm install --frozen-lockfile/);
assert.match(releaseWorkflow, /playwright install chromium/);
assert.match(releaseWorkflow, /pnpm test/);
assert.match(releaseWorkflow, /update-project-context\.ps1 -Check/);
assert.equal((releaseWorkflow.match(/needs:\s*verify-source/g) || []).length, 2, 'both installer builds must depend on the source gate');
assert.match(releaseWorkflow, /needs:\s*\[build-windows, build-macos\]/, 'publication must depend on both installer builds');
assert.match(releaseWorkflow, /actions\/setup-go@b7ad1dad31e06c5925ef5d2fc7ad053ef454303e/);
assert.match(releaseWorkflow, /go-version:\s*1\.26\.7/, 'macOS launcher toolchain is not pinned');
const installerBuildJobs = releaseWorkflow.slice(releaseWorkflow.indexOf('  build-windows:'), releaseWorkflow.indexOf('  publish-release:'));
assert.equal((installerBuildJobs.match(/actions\/upload-artifact@043fb46d1a93c77aae656e7c1c64a875d1fc6a0a/g) || []).length, 2, 'both installers must be uploaded with pinned upload-artifact v7.0.1');
assert.match(releaseWorkflow, /name: Upload regression diagnostics\s+if: always\(\)/, 'failed runs must preserve regression diagnostics');
assert.match(releaseWorkflow, /hdiutil verify/);
assert.match(releaseWorkflow, /hdiutil attach/);
assert.match(releaseWorkflow, /plutil -lint "\$launcher_info"/);
assert.match(releaseWorkflow, /Print :CFBundleShortVersionString/);
assert.equal((releaseWorkflow.match(/Print :LSMinimumSystemVersion/g) || []).length, 2, 'both macOS application plists must verify minimum OS');
assert.match(releaseWorkflow, /= "12\.0"/);
assert.match(releaseWorkflow, /= "__VERSION__"/);
assert.match(releaseWorkflow, /lipo -archs/);
assert.match(releaseWorkflow, /launcher_archs/);
assert.match(releaseWorkflow, /x86_64/);
assert.match(releaseWorkflow, /arm64/);
assert.match(releaseWorkflow, /LSMinimumSystemVersion/);
assert.match(releaseWorkflow, /CRLF found in macOS runtime files/);
assert.match(releaseWorkflow, /actions\/download-artifact@3e5f45b2cfb9172054b4087a40e8e0b5a5461e7c/);
assert.match(releaseWorkflow, /merge-multiple:\s*true/);
assert.match(releaseWorkflow, /GITHUB_REF_NAME.*v\$version/, 'Windows tag/version gate is missing');
assert.match(releaseWorkflow, /GITHUB_REF_NAME.*v\$\{version\}/, 'macOS tag/version gate is missing');
assert.match(releaseWorkflow, /choco install innosetup/);
assert.match(releaseWorkflow, /ProgramFiles\(x86\)/);
assert.match(releaseWorkflow, /Inno Setup 6\\ISCC\.exe/);
assert.match(releaseWorkflow, /Get-FileHash[^\n]*SHA256/);
assert.match(releaseWorkflow, /find dist -maxdepth 1 -type f/);
assert.match(releaseWorkflow, /find dist[^\n]*\n?[^\n]*= "4"/);
assert.match(releaseWorkflow, /expected=.*awk[^\n]*artifact\.sha256/);
assert.match(releaseWorkflow, /actual=.*sha256sum/);
assert.match(releaseWorkflow, /permissions:\s*\n\s*contents:\s*write/, 'release job cannot publish assets');
assert.match(releaseWorkflow, /GH_TOKEN:\s*\$\{\{ github\.token \}\}/);
assert.match(releaseWorkflow, /gh release upload[^\n]*--clobber/);
assert.match(releaseWorkflow, /gh release create[^\n]*--verify-tag/);
assert.match(releaseWorkflow, /BX24_Chat_Sorter_Windows_v/);
assert.match(releaseWorkflow, /BX24_Chat_Sorter_macOS_Universal_v/);
const publishStep = releaseWorkflow.split('- name: Publish installers')[1] || '';
for (const artifact of [
  'BX24_Chat_Sorter_Windows_v${GITHUB_REF_NAME#v}.exe',
  'BX24_Chat_Sorter_Windows_v${GITHUB_REF_NAME#v}.exe.sha256',
  'BX24_Chat_Sorter_macOS_Universal_v${GITHUB_REF_NAME#v}.dmg',
  'BX24_Chat_Sorter_macOS_Universal_v${GITHUB_REF_NAME#v}.dmg.sha256'
]) {
  assert.equal(publishStep.split(`${artifact}"`).length - 1, 2, `publish step must upload and create exact artifact: ${artifact}`);
}
assert.doesNotMatch(publishStep, /dist\/\*/);

async function runLoader({ diskVersion = manifest.version, failAt = '' } = {}) {
  const appended = [];
  const errors = [];
  const scope = {
    location: { pathname: '/online/' },
    chrome: {
      runtime: {
        getManifest: () => ({ version: manifest.version }),
        getURL: path => `chrome-extension://pena/${path}`
      },
      storage: {
        local: {
          get: (_keys, callback) => callback({}),
          set: (_values, callback) => callback?.()
        },
        onChanged: { addListener() {} }
      }
    },
    fetch: async () => ({ ok: true, json: async () => ({ version: diskVersion }) }),
    console: { error: (...args) => errors.push(args) },
    setTimeout: callback => callback(),
    encodeURIComponent,
    Promise,
    Error
  };
  scope.self = scope;
  scope.top = scope;
  scope.window = scope;
  scope.CustomEvent = class CustomEvent {
    constructor(type, options = {}) { this.type = type; this.detail = options.detail; }
  };
  scope.document = {
    head: null,
    body: null,
    addEventListener() {},
    dispatchEvent() { return true; },
    createElement: () => ({ dataset: {}, remove() {} }),
    documentElement: {
      dataset: {},
      appendChild(script) {
        const path = new URL(script.src).pathname.split('/').at(-1);
        appended.push(path);
        queueMicrotask(() => path === failAt ? script.onerror() : script.onload());
      }
    }
  };
  vm.runInNewContext(content, scope, { filename: 'content.js' });
  await new Promise(resolvePromise => setTimeout(resolvePromise, 20));
  return { appended, errors };
}

assert.deepEqual(
  (await runLoader()).appended,
  ['native-catalog.js', 'native-interaction-state.js', 'native-time-control.js', 'native-lifecycle.js', 'dialog-repository.js', 'injected.js']
);
const failedLoader = await runLoader({ failAt: 'native-interaction-state.js' });
assert.deepEqual(failedLoader.appended, ['native-catalog.js', 'native-interaction-state.js']);
assert.equal(failedLoader.errors.length, 1);
const mixedLoader = await runLoader({ diskVersion: '0.0.0' });
assert.deepEqual(mixedLoader.appended, []);
assert.equal(mixedLoader.errors.length, 1);

function copyReleaseTo(stageDir) {
  mkdirSync(stageDir, { recursive: true });
  for (const relativePath of update.extension_files) {
    const source = join(root, 'extension', relativePath);
    const target = join(stageDir, relativePath);
    mkdirSync(dirname(target), { recursive: true });
    cpSync(source, target);
  }
  for (const sourcePath of update.windows_files) {
    cpSync(join(root, sourcePath), join(stageDir, sourcePath.split('/').at(-1)));
  }
}

function runWindowsInstall(localAppData, stageDir, scriptPath) {
  return spawnSync(
    'powershell.exe',
    ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', scriptPath, '-InstallFrom', stageDir],
    {
      cwd: root,
      env: { ...process.env, LOCALAPPDATA: localAppData },
      encoding: 'utf8',
      windowsHide: true,
      timeout: 30_000
    }
  );
}

function relativeFiles(directory, base = directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const absolute = join(directory, entry.name);
    return entry.isDirectory()
      ? relativeFiles(absolute, base)
      : [absolute.slice(base.length + 1).replaceAll('\\', '/')];
  });
}

const expectedInstalledFiles = [
  ...update.extension_files,
  ...update.windows_files.map(path => path.split('/').at(-1))
].sort();

function assertExactInstalledRelease(installDir) {
  assert.deepEqual(
    relativeFiles(installDir).sort(),
    expectedInstalledFiles,
    'installed Extension differs from update.extension_files plus Windows updater files'
  );
}

function runWindowsOnlineUpdate(localAppData, scriptPath) {
  const librarySource = windowsUpdaterSource.split(/\r?\nif \(\$InstallFrom\) \{/)[0];
  assert.notEqual(librarySource, windowsUpdaterSource, 'could not isolate updater functions for regression');
  const quotePowerShell = value => String(value).replaceAll("'", "''");
  const wrapper = `${librarySource}
$TEST_FIXTURE_ROOT = '${quotePowerShell(root)}'
$TEST_RAW_BASE = '${quotePowerShell(update.raw_base_url)}'
function Invoke-WebRequest {
    param(
        [string]$Uri,
        [string]$OutFile,
        [switch]$UseBasicParsing,
        [int]$TimeoutSec,
        [object]$ErrorAction
    )
    if (-not $Uri.StartsWith("$TEST_RAW_BASE/", [System.StringComparison]::Ordinal)) {
        throw "Unexpected test URI: $Uri"
    }
    $relativePath = $Uri.Substring($TEST_RAW_BASE.Length + 1).Replace('/', '\\')
    $sourcePath = Join-Path $TEST_FIXTURE_ROOT $relativePath
    Copy-Item -LiteralPath $sourcePath -Destination $OutFile -Force -ErrorAction Stop
}
$testUpdate = Get-Content -LiteralPath '${quotePowerShell(join(root, 'update.json'))}' -Raw | ConvertFrom-Json
Invoke-WithUpdateLock { Invoke-AtomicExtensionUpdate $testUpdate } | Out-Null
`;
  writeFileSync(scriptPath, wrapper, 'utf8');
  return spawnSync(
    'powershell.exe',
    ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', scriptPath],
    {
      cwd: root,
      env: { ...process.env, LOCALAPPDATA: localAppData },
      encoding: 'utf8',
      windowsHide: true,
      timeout: 30_000
    }
  );
}

const tempRoot = mkdtempSync(join(tmpdir(), 'pena-release-test-'));
try {
  const contextProject = join(tempRoot, 'context-lf');
  for (const relativePath of [
    'PROJECT_CONTEXT.md',
    'update.json',
    'extension/manifest.json',
    'extension/injected.js',
    'extension/content.js',
    'installers/windows/setup.iss',
    'tests/run-all-regressions.mjs',
    'tools/update-project-context.ps1'
  ]) {
    const source = join(root, relativePath);
    const target = join(contextProject, relativePath);
    mkdirSync(dirname(target), { recursive: true });
    cpSync(source, target);
  }
  for (const artifactName of expectedReleaseArtifacts) {
    const source = join(distDir, artifactName);
    if (!existsSync(source)) continue;
    const target = join(contextProject, 'dist', artifactName);
    mkdirSync(dirname(target), { recursive: true });
    cpSync(source, target);
  }
  writeFileSync(
    join(contextProject, 'PROJECT_CONTEXT.md'),
    read('PROJECT_CONTEXT.md').replace(/\r\n/g, '\n'),
    'utf8'
  );
  const checkContext = () => spawnSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      join(contextProject, 'tools/update-project-context.ps1'),
      '-Check'
    ],
    {
      cwd: contextProject,
      encoding: 'utf8',
      windowsHide: true,
      timeout: 30_000
    }
  );
  const contextCheck = checkContext();
  assert.equal(
    contextCheck.status,
    0,
    `LF checkout makes PROJECT_CONTEXT.md stale: ${contextCheck.stderr || contextCheck.stdout}`
  );
  writeFileSync(join(contextProject,'update.json'),JSON.stringify({...update,release_notes:['stale']}),'utf8');
  const staleNotes = checkContext();
  assert.notEqual(staleNotes.status,0);
  assert.match(staleNotes.stderr,/Installed release notes in extension\/content\.js differ/);

  const localAppData = join(tempRoot, 'LocalAppData');
  const installDir = join(localAppData, 'PENA Agency', 'Extension');
  const validStage = join(localAppData, 'PENA Agency', 'Extension.staged-valid');
  mkdirSync(installDir, { recursive: true });
  writeFileSync(join(installDir, 'old-release.marker'), 'must-be-replaced');
  writeFileSync(join(installDir, 'service-worker.js'), 'stale generic worker');
  writeFileSync(join(installDir, 'worker-v7_5_69.js'), 'stale versioned worker');
  mkdirSync(join(installDir, 'legacy'), { recursive: true });
  writeFileSync(join(installDir, 'legacy', 'runtime.js'), 'stale runtime');
  copyReleaseTo(validStage);
  const validInstall = runWindowsInstall(localAppData, validStage, join(validStage, 'updater.ps1'));
  assert.equal(validInstall.status, 0, validInstall.stderr || validInstall.stdout);
  for (const path of requiredRuntime) {
    assert.ok(existsSync(join(installDir, path)), `atomic install omitted ${path}`);
  }
  assert.ok(!existsSync(validStage), 'published staging directory still exists');
  assertExactInstalledRelease(installDir);

  const dynamicLocalAppData = join(tempRoot, 'DynamicWorkerLocalAppData');
  const dynamicInstallDir = join(dynamicLocalAppData, 'PENA Agency', 'Extension');
  const dynamicStage = join(dynamicLocalAppData, 'PENA Agency', 'Extension.staged-dynamic-worker');
  const dynamicWorkerEntry = 'worker-v-next-test.js';
  copyReleaseTo(dynamicStage);
  cpSync(join(dynamicStage, workerEntry), join(dynamicStage, dynamicWorkerEntry));
  rmSync(join(dynamicStage, workerEntry));
  const dynamicManifestPath = join(dynamicStage, 'manifest.json');
  const dynamicManifest = JSON.parse(readFileSync(dynamicManifestPath, 'utf8'));
  dynamicManifest.background.service_worker = dynamicWorkerEntry;
  writeFileSync(dynamicManifestPath, `${JSON.stringify(dynamicManifest, null, 2)}\n`, 'utf8');
  const dynamicInstall = runWindowsInstall(
    dynamicLocalAppData,
    dynamicStage,
    join(dynamicStage, 'updater.ps1')
  );
  assert.equal(dynamicInstall.status, 0, dynamicInstall.stderr || dynamicInstall.stdout);
  assert.ok(existsSync(join(dynamicInstallDir, dynamicWorkerEntry)), 'manifest worker was not installed dynamically');
  assert.ok(!existsSync(join(dynamicInstallDir, workerEntry)), 'updater retained a worker absent from manifest');

  const replacementStage = join(localAppData, 'PENA Agency', 'Extension.staged-replacement');
  copyReleaseTo(replacementStage);
  writeFileSync(join(replacementStage, 'popup.js'), '// installed-from-running-updater');
  const replacementInstall = runWindowsInstall(
    localAppData,
    replacementStage,
    join(installDir, 'updater.ps1')
  );
  assert.equal(replacementInstall.status, 0, replacementInstall.stderr || replacementInstall.stdout);
  assert.equal(readFileSync(join(installDir, 'popup.js'), 'utf8'), '// installed-from-running-updater');
  assertExactInstalledRelease(installDir);

  const fontlessStage = join(localAppData, 'PENA Agency', 'Extension.staged-fontless');
  copyReleaseTo(fontlessStage);
  rmSync(join(fontlessStage, 'fonts', 'Unbounded-Variable.ttf'));
  const fontlessInstall = runWindowsInstall(
    localAppData,
    fontlessStage,
    join(installDir, 'updater.ps1')
  );
  assert.notEqual(fontlessInstall.status, 0, 'release without Unbounded font was accepted');
  assertExactInstalledRelease(installDir);

  const contaminatedStage = join(localAppData, 'PENA Agency', 'Extension.staged-contaminated');
  copyReleaseTo(contaminatedStage);
  writeFileSync(join(contaminatedStage, 'service-worker.js'), 'stale generic worker');
  writeFileSync(join(contaminatedStage, 'worker-v7_5_69.js'), 'stale versioned worker');
  const contaminatedInstall = runWindowsInstall(
    localAppData,
    contaminatedStage,
    join(installDir, 'updater.ps1')
  );
  assert.notEqual(contaminatedInstall.status, 0, 'staging with undeclared workers was accepted');
  assert.equal(readFileSync(join(installDir, 'popup.js'), 'utf8'), '// installed-from-running-updater');
  assertExactInstalledRelease(installDir);

  writeFileSync(join(installDir, 'service-worker.js'), 'stale generic worker from an old online release');
  writeFileSync(join(installDir, 'worker-v7_5_68.js'), 'stale versioned worker from an old online release');
  mkdirSync(join(installDir, 'obsolete-runtime'), { recursive: true });
  writeFileSync(join(installDir, 'obsolete-runtime', 'module.js'), 'stale nested runtime');
  const onlineWrapper = join(tempRoot, 'invoke-online-update.ps1');
  const onlineInstall = runWindowsOnlineUpdate(localAppData, onlineWrapper);
  assert.equal(onlineInstall.status, 0, onlineInstall.stderr || onlineInstall.stdout);
  assertExactInstalledRelease(installDir);

  writeFileSync(join(installDir, 'previous-release.marker'), 'keep-on-failure');
  const invalidStage = join(localAppData, 'PENA Agency', 'Extension.staged-invalid');
  copyReleaseTo(invalidStage);
  rmSync(join(invalidStage, 'native-lifecycle.js'));
  const invalidInstall = runWindowsInstall(localAppData, invalidStage, join(installDir, 'updater.ps1'));
  assert.notEqual(invalidInstall.status, 0, 'incomplete staging release was accepted');
  assert.ok(existsSync(join(installDir, 'previous-release.marker')), 'failed update damaged current release');
  assert.ok(existsSync(join(installDir, 'native-lifecycle.js')), 'failed update left a mixed release');
} finally {
  rmSync(tempRoot, { recursive: true, force: true });
}

console.log('PASS release metadata, dynamic worker, exact Windows upgrade, stale-runtime cleanup and rollback');
