import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { collectPageErrors, startHarnessServer } from './lib/harness-server.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const server = await startHarnessServer();
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage();
const pageErrors = collectPageErrors(page);
const url = `${server.baseUrl}/tests/native-consistency-harness.html?mode=chats&nativeCatalog=1&passThrough=1&segments=1`;

const folderOrder = () => page.locator('.recent-host .pena-native-folder-tab').evaluateAll(tabs =>
	tabs.map(tab => tab.dataset.nativeFolderSortId));
const storedItems = () => page.evaluate(() => JSON.parse(localStorage.getItem('pena.dialogControl.v1.chats') || '[]'));

try {
	await page.goto(url);
	await page.locator('.recent-host .pena-native-folder-switcher').waitFor({ state: 'visible', timeout: 5000 });
	const aggregate = page.locator('.recent-host .pena-native-folder-tab').filter({ hasText: 'Все папки' });
	const folder = page.locator('.recent-host .pena-native-folder-tab').filter({ hasText: 'Тестовая папка' });
	const targetGroup = page.locator('.recent-host .pena-native-group-tab').filter({ hasText: 'Целевая группа' });

	assert.equal(await aggregate.getAttribute('draggable'), 'true', 'All folders must be reorderable');
	assert.equal(await aggregate.getAttribute('data-native-folder-id'), '', 'All folders must remain synthetic');
	await page.evaluate(() => { window.nativeScrollAudit = []; });
	await aggregate.dragTo(targetGroup);
	assert.equal((await storedItems()).some(item => item.id === '__all_folders__'), false,
		'All folders was persisted as a real folder');
	assert.equal((await storedItems()).some(item => item.segmentId === 'segment:target'), false,
		'All folders was assigned to a group');
	assert.deepEqual(await folderOrder(), ['__all_folders__', 'folder:test'],
		'Rejected group drop changed the visual order');

	const folderStrip = page.locator('.recent-host .pena-native-folder-tabs');
	const folderStripBox = await folderStrip.boundingBox();
	assert.ok(folderStripBox, 'Folder strip has no geometry');
	await aggregate.dragTo(folderStrip, {
		targetPosition: { x: Math.max(1, folderStripBox.width - 2), y: Math.max(1, folderStripBox.height / 2) }
	});
	await page.waitForFunction(() => Array.from(document.querySelectorAll('.recent-host .pena-native-folder-tab'))
		.map(tab => tab.dataset.nativeFolderSortId).join('|') === 'folder:test|__all_folders__');
	assert.deepEqual(await folderOrder(), ['folder:test', '__all_folders__'], 'All folders was not reordered');
	assert.deepEqual(await page.evaluate(() => window.nativeScrollAudit || []), [], 'Folder-tab reorder moved the native viewport');

	await page.reload();
	await page.locator('.recent-host .pena-native-folder-switcher').waitFor({ state: 'visible', timeout: 5000 });
	assert.deepEqual(await folderOrder(), ['folder:test', '__all_folders__'], 'Folder-tab order did not survive reload');
	const reloadedAggregate = page.locator('.recent-host .pena-native-folder-tab').filter({ hasText: 'Все папки' });
	const assignedRow = page.locator('.recent-host .pena-native-chat-row[data-id="chat225"]');
	await assignedRow.waitFor({ state: 'visible', timeout: 5000 });
	await page.waitForFunction(() => document.querySelector('.recent-host .pena-native-chat-row[data-id="chat225"]')?.getAttribute('draggable') === 'true');
	await page.evaluate(() => {
		window.nativeScrollAudit = [];
		window.folderDndEvents = [];
		document.addEventListener('pointercancel', event => window.folderDndEvents.push({
			type: event.type,
			types: Array.from(event.dataTransfer?.types || [])
		}), { once: true });
		const row = document.querySelector('.recent-host .pena-native-chat-row[data-id="chat225"]');
		const target = Array.from(document.querySelectorAll('.recent-host .pena-native-folder-tab'))
			.find(tab => !tab.dataset.nativeFolderId);
		row?.addEventListener('dragstart', event => window.folderDndEvents.push({ type: event.type, types: Array.from(event.dataTransfer?.types || []) }));
		row?.addEventListener('dragend', event => window.folderDndEvents.push({ type: event.type, types: Array.from(event.dataTransfer?.types || []) }));
		['dragenter', 'dragover', 'drop'].forEach(type => target?.addEventListener(type, event => {
			window.folderDndEvents.push({ type, types: Array.from(event.dataTransfer?.types || []) });
		}));
	});
	await assignedRow.dragTo(reloadedAggregate);
	const popup=page.getByRole('alertdialog',{name:'Перенести вручную?'});
	const confirm=popup.getByRole('button',{name:'Перенести',exact:true});
	assert.match(await popup.innerText(),/попадёт в исключения/);
	assert.equal((await storedItems()).find(item=>item.id==='chat225').folderId,'folder:test');
	await confirm.click();
	await page.waitForTimeout(250);
	const unassigned = await page.evaluate(() => ({
		item: JSON.parse(localStorage.getItem('pena.dialogControl.v1.chats') || '[]').find(item => item.id === 'chat225') || null,
		events: window.folderDndEvents || [],
		scrollEvents: window.nativeScrollAudit || []
	}));
	assert.ok(unassigned.item && !unassigned.item.folderId && unassigned.item.color === '#22c55e',
		`Dropping a dialog on All folders did not unassign it: ${JSON.stringify(unassigned)}`);
	assert.equal(unassigned.events.some(event => event.type === 'pointercancel'), true,
		'The harness did not reproduce Chromium pointercancel during HTML5 drag');
	assert.equal(unassigned.events.some(event => event.type === 'drop'), true,
		'The All folders target never accepted the native dialog drop');
	assert.deepEqual(unassigned.scrollEvents, [], 'Dialog unassign moved the native viewport');
	assert.deepEqual(await assignedRow.evaluate(row => ({
		folderId: row.dataset.penaNativeFolderId || '',
		colored: row.classList.contains('--native-colored')
	})), { folderId: '', colored: true }, 'Dialog marker was lost on folder removal');
	assert.deepEqual(pageErrors, [], `Page errors: ${pageErrors.join(' | ')}`);
	// Explicitly clear the independent marker before checking folder inheritance.
 await assignedRow.click({button:'right'});await page.locator('.dialog-control-context-color-marker').click();await page.locator('.dialog-control-palette.--open .dialog-control-swatch.--clear').click();await page.keyboard.press('Escape');
 // Returning an uncolored dialog to a colored folder must not paint a marker.
	await page.waitForTimeout(750);
	await assignedRow.dragTo(folder);
	assert.match(await popup.innerText(),/останется в исключениях/);
	await confirm.click();
	await page.waitForFunction(() => document.querySelector('.recent-host .pena-native-chat-row[data-id="chat225"]')?.dataset.penaNativeFolderId === 'folder:test');
	const assertNoInheritedMarker = async () => {
		assert.equal((await storedItems()).find(item => item.id === 'folder:test')?.color, '#f59e0b', 'Moving a dialog changed the folder color');
		assert.equal((await storedItems()).find(item => item.id === 'chat225')?.color || '', '', 'Folder color was written to the dialog');
		assert.deepEqual(await assignedRow.evaluate(row => ({ color: row.dataset.penaNativeColor || '', rings: row.querySelectorAll('.pena-native-avatar-ring').length })),
			{ color: '', rings: 0 }, 'Uncolored dialog inherited the folder marker');
	};
	await assertNoInheritedMarker();
	await page.route('**/tests/native-consistency-harness.html?*', async route => {
		const response = await route.fetch();
		const html = (await response.text()).replace('localStorage.setItem(`pena.dialogControl.v1.${storageMode}`, JSON.stringify(items));', 'if (!localStorage.getItem(`pena.dialogControl.v1.${storageMode}`)) localStorage.setItem(`pena.dialogControl.v1.${storageMode}`, JSON.stringify(items));');
		await route.fulfill({ response, body: html });
	});
	await page.reload();
	await assignedRow.waitFor({ state: 'visible', timeout: 5000 });
	await page.waitForFunction(() => document.querySelector('.recent-host .pena-native-chat-row[data-id="chat225"]')?.dataset.penaNativeFolderId === 'folder:test');
	await assertNoInheritedMarker();
	await page.locator('.recent-host .pena-native-unique-filter').click();
	await assignedRow.waitFor({state:'hidden'});
	await folder.click();
	await assignedRow.waitFor({state:'visible'});
	const unsorted = page.locator('.recent-host .pena-native-folder-tab[data-native-folder-id=""]');
	await assignedRow.dragTo(unsorted);
	await confirm.click();
	await assignedRow.waitFor({state:'hidden'});
	assert.equal((await storedItems()).find(item=>item.id==='chat225').folderId,undefined);
	await unsorted.click();
	await assignedRow.waitFor({state:'visible'});
	assert.equal((await storedItems()).find(item=>item.id==='chat225').awaitingFirstRule,undefined);
	const rules=page.locator('.recent-host .pena-native-rules-button');
	await rules.click();
	await page.getByRole('button',{name:'Добавить правило',exact:true}).click();
	await page.getByLabel('Значение условия').fill('225');
	await page.getByLabel('Папка назначения').selectOption('folder:test');
	await page.getByRole('button',{name:'Сохранить',exact:true}).click();
	await page.locator('.pena-automation-panel').waitFor({state:'detached'});
	assert.ok(!(await storedItems()).find(item=>item.id==='chat225').folderId);
	await rules.click();
	await page.getByRole('tab',{name:'Пересортировка',exact:true}).click();
	await page.getByRole('button',{name:'Исключения',exact:true}).click();
	await page.getByRole('button',{name:'Снова предлагать переносы',exact:true}).click();
	const acceptTransfer = page.getByRole('button',{name:'Подтвердить перенос',exact:true});
	await acceptTransfer.waitFor({state:'visible',timeout:7500});
	assert.equal((await storedItems()).find(item=>item.id==='chat225').folderId,undefined);
	await acceptTransfer.click();
	await page.waitForFunction(()=>JSON.parse(localStorage.getItem('pena.dialogControl.v1.chats')).find(x=>x.id==='chat225')?.folderId==='folder:test');
	assert.ok(!(await storedItems()).find(x=>x.id==='chat225').awaitingFirstRule);
	assert.deepEqual(pageErrors, []);
	console.log('PASS native folder DnD: aggregate reorder, no group binding, reload persistence, dialog unassign, no inherited color and unique view');
} finally {
	await browser.close();
	await server.close();
}
