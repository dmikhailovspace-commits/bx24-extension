(function attachPenaNativeCatalog(root, factory) {
	'use strict';

	const api = factory();
	if (root && typeof root === 'object') {
		root.__PENA_NATIVE_CATALOG__ = api;
	}
	if (typeof module === 'object' && module && module.exports) {
		module.exports = api;
	}
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function createPenaNativeCatalog() {
	'use strict';

	const ALL_SEGMENTS = new Set(['', '__all__']);
	const ALL_FOLDERS = new Set(['', '__all__', '__all_folders__']);
	const USER_FIELDS = ['folderId', 'segmentId', 'color', 'colorMode', 'icon'];

	function hasOwn(value, key) {
		return Object.prototype.hasOwnProperty.call(value, key);
	}

	function normalizeText(value) {
		let text = String(value == null ? '' : value);
		if (typeof text.normalize === 'function') text = text.normalize('NFKC');
		return text.replace(/\s+/g, ' ').trim().toLowerCase();
	}

	function normalizeId(value) {
		const id = normalizeText(value);
		if (!id) return '';
		if (/^(?:chat|user)\d+$/.test(id)) return id;
		if (/^\d+$/.test(id)) return `user${id}`;
		return id;
	}

	function itemIdCandidates(item, fallbackId) {
		if (!item || typeof item !== 'object') return [];
		const primary = normalizeId(item.id);
		if (/^(?:chat|user|sg)\d+$/.test(primary)) return [primary];
		const values = [item.id, item.dialogId, item.restDialogId, fallbackId];
		const result = [];
		const seen = new Set();
		for (const value of values) {
			const id = normalizeId(value);
			if (!id || seen.has(id)) continue;
			seen.add(id);
			result.push(id);
		}
		return result;
	}

	function primaryItemId(item, fallbackId) {
		return itemIdCandidates(item, fallbackId)[0] || '';
	}

	function itemTitle(item) {
		return String(item?.displayTitle || item?.title || '').replace(/\s+/g, ' ').trim();
	}

	function buildIndex(items) {
		const byId = new Map();
		const byTitle = new Map();
		const list = Array.isArray(items) ? items : [];

		for (const item of list) {
			if (!item || typeof item !== 'object') continue;
			for (const id of itemIdCandidates(item)) byId.set(id, item);

			const title = normalizeText(itemTitle(item));
			if (!title) continue;
			const matches = byTitle.get(title);
			if (matches) matches.push(item);
			else byTitle.set(title, [item]);
		}

		return { byId, byTitle };
	}

	function recentEntries(recentMeta) {
		if (recentMeta instanceof Map) {
			const entries = [];
			recentMeta.forEach((value, key) => entries.push([key, value]));
			return entries;
		}
		if (Array.isArray(recentMeta)) return recentMeta.map(value => ['', value]);
		if (recentMeta && typeof recentMeta === 'object') return Object.entries(recentMeta);
		return [];
	}

	function mergeDefined(target, source) {
		for (const key of Object.keys(source || {})) {
			if (source[key] !== undefined && source[key] !== null) target[key] = source[key];
		}
		return target;
	}

	function buildRecentIndex(recentMeta) {
		const byId = new Map();
		const uniqueById = new Map();

		for (const [fallbackId, value] of recentEntries(recentMeta)) {
			if (!value || typeof value !== 'object') continue;
			const ids = itemIdCandidates(value, fallbackId);
			if (!ids.length) continue;

			let record = null;
			for (const id of ids) {
				if (byId.has(id)) {
					record = byId.get(id);
					break;
				}
			}
			if (!record) {
				const id = ids[0];
				record = { id, meta: {}, order: uniqueById.size };
				uniqueById.set(id, record);
			}

			mergeDefined(record.meta, value);
			if (!record.meta.id) record.meta.id = record.id;
			for (const id of ids) byId.set(id, record);
			for (const id of itemIdCandidates(record.meta, record.id)) byId.set(id, record);
		}

		return { byId, records: Array.from(uniqueById.values()) };
	}

	function normalizeMode(mode) {
		return String(mode || '').toLowerCase() === 'tasks' ? 'tasks' : 'chats';
	}

	function explicitMode(value) {
		if (!value || typeof value !== 'object') return '';
		const mode = String(value.mode || value.catalogMode || '').toLowerCase();
		if (mode === 'tasks' || mode === 'task') return 'tasks';
		if (mode === 'chats' || mode === 'chat') return 'chats';
		if (value.isTask === true) return 'tasks';
		if (value.isTask === false) return 'chats';
		return '';
	}

	function recentBelongsToMode(meta, mode) {
		const declared = explicitMode(meta);
		if (declared) return declared === mode;
		return mode === 'chats';
	}

	function resolvedBelongsToMode(item, meta, mode) {
		const itemMode = explicitMode(item);
		if (itemMode) return itemMode === mode;
		const hasUserPlacement = item?.recentManaged !== true || !!(
			item?.folderId || item?.segmentId || item?.controlled === true || item?.color || item?.colorMode === 'none'
		);
		if (hasUserPlacement) return true;
		const recentMode = explicitMode(meta);
		return !recentMode || recentMode === mode;
	}

	function firstNonEmpty(values) {
		for (const value of values) {
			if (value !== undefined && value !== null && String(value).trim() !== '') return value;
		}
		return '';
	}

	function finiteTimestamp(value) {
		if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? value : 0;
		if (value instanceof Date) {
			const timestamp = value.getTime();
			return Number.isFinite(timestamp) && timestamp > 0 ? timestamp : 0;
		}
		if (typeof value !== 'string' || !value.trim()) return 0;
		const numeric = Number(value);
		if (Number.isFinite(numeric) && numeric > 0) return numeric;
		const parsed = Date.parse(value);
		return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
	}

	function parseNativeRank(value) {
		if (typeof value === 'string' && /^\d+$/.test(value.trim())) value = Number(value);
		return Number.isSafeInteger(value) && value >= 0 ? value : null;
	}

	function updateFromRecent(item, meta, canonicalId) {
		const next = { ...item };
		const preserved = {};
		for (const field of USER_FIELDS) {
			if (hasOwn(item, field)) preserved[field] = item[field];
		}

		const title = firstNonEmpty([meta.displayTitle, meta.title]);
		const lastText = firstNonEmpty([meta.displayLastText, meta.lastText]);
		const lastMessageTs = finiteTimestamp(meta.lastMessageTs || meta.lastMessageDate || meta.date);
		const restDialogId = firstNonEmpty([meta.restDialogId, meta.dialogId, meta.id, canonicalId]);

		if (!next.id) next.id = canonicalId;
		if (title) next.title = String(title).replace(/\s+/g, ' ').trim();
		if (meta.displayTitle !== undefined) next.displayTitle = meta.displayTitle;
		if (hasOwn(meta, 'avatarUrl')) next.avatarUrl = String(meta.avatarUrl || '');
		if (hasOwn(meta, 'avatarColor')) next.avatarColor = String(meta.avatarColor || '');
		if (lastText || hasOwn(meta, 'lastText') || hasOwn(meta, 'displayLastText')) next.lastText = String(lastText || '');
		if (meta.displayLastText !== undefined) next.displayLastText = meta.displayLastText;
		if (restDialogId) next.dialogId = String(restDialogId);
		if (meta.restDialogId !== undefined) next.restDialogId = String(meta.restDialogId || '');
		if (lastMessageTs) {
			next.lastMessageTs = lastMessageTs;
			next.addedAt = lastMessageTs;
		} else if (hasOwn(meta, 'lastMessageTs')) {
			next.lastMessageTs = 0;
		}
		if (hasOwn(meta, 'lastMessageTsSource')) next.lastMessageTsSource = String(meta.lastMessageTsSource || '');
		if (hasOwn(meta, 'nativeRecentRank')) {
			next.nativeRecentRank = parseNativeRank(meta.nativeRecentRank) ?? parseNativeRank(next.nativeRecentRank);
		}
		if (hasOwn(meta, 'lastMessageId')) next.lastMessageId = Number(meta.lastMessageId) || 0;
		if (hasOwn(meta, 'lastReadMessageId')) next.lastReadMessageId = Number(meta.lastReadMessageId) || 0;
		if (hasOwn(meta, 'unreadCount')) next.unreadCount = Math.max(0, Number(meta.unreadCount) || 0);
		if (hasOwn(meta, 'hasUnread')) next.hasUnread = !!meta.hasUnread;
		else if (hasOwn(meta, 'unreadCount')) next.hasUnread = next.unreadCount > 0;
		if (hasOwn(meta, 'hasLater')) next.hasLater = !!meta.hasLater;
		if (hasOwn(meta, 'hasMention')) next.hasMention = !!meta.hasMention;
		if (hasOwn(meta, 'isTask')) next.isTask = meta.isTask;
		if (hasOwn(meta, 'taskId')) next.taskId = meta.taskId || '';
		if (hasOwn(meta, 'taskUrl')) next.taskUrl = meta.taskUrl || '';
		if (hasOwn(meta, 'fetchedAt')) next.fetchedAt = meta.fetchedAt;
		if (hasOwn(meta, 'counterFetchedAt')) next.counterFetchedAt = meta.counterFetchedAt;
		if (hasOwn(meta, 'detailFetchedAt')) next.detailFetchedAt = meta.detailFetchedAt;
		next.recentManaged = true;

		for (const field of USER_FIELDS) {
			if (hasOwn(preserved, field)) next[field] = preserved[field];
			else delete next[field];
		}
		return next;
	}

	function mergeDuplicateUserFields(target, duplicate) {
		for (const field of USER_FIELDS) {
			if ((!hasOwn(target, field) || target[field] === '') && hasOwn(duplicate, field)) {
				target[field] = duplicate[field];
			}
		}
	}

	function mergeRecentItems(existingItems, recentMeta, mode) {
		const targetMode = normalizeMode(mode);
		const result = [];
		const existingById = new Map();

		for (const source of Array.isArray(existingItems) ? existingItems : []) {
			if (!source || typeof source !== 'object') continue;
			const item = { ...source };
			if (item.type === 'folder') {
				result.push(item);
				continue;
			}

			const ids = itemIdCandidates(item);
			let duplicateSlot = null;
			for (const id of ids) {
				if (existingById.has(id)) {
					duplicateSlot = existingById.get(id);
					break;
				}
			}
			if (duplicateSlot) {
				mergeDuplicateUserFields(duplicateSlot.item, item);
				continue;
			}

			const slot = { index: result.length, item };
			result.push(item);
			for (const id of ids) existingById.set(id, slot);
		}

		const recent = buildRecentIndex(recentMeta);
		for (const record of recent.records) {
			if (!recentBelongsToMode(record.meta, targetMode)) continue;
			const ids = itemIdCandidates(record.meta, record.id);
			let existingSlot = null;
			for (const id of ids) {
				if (existingById.has(id)) {
					existingSlot = existingById.get(id);
					break;
				}
			}

			const updated = updateFromRecent(existingSlot?.item || { id: record.id }, record.meta, record.id);
			let slot = existingSlot;
			if (slot) {
				result[slot.index] = updated;
				slot.item = updated;
			} else {
				slot = { index: result.length, item: updated };
				result.push(updated);
			}
			for (const id of itemIdCandidates(updated, record.id)) existingById.set(id, slot);
		}

		return result;
	}

	function findRecentRecord(index, item) {
		for (const id of itemIdCandidates(item)) {
			if (index.byId.has(id)) return index.byId.get(id);
		}
		return null;
	}

	function assignedColor(item) {
		return normalizeText(item?.color || '');
	}

	function sortByMessageDate(entries, direction) {
		const byRank = (a, b) => {
			if (a.nativeRank == null) return b.nativeRank == null ? a.index - b.index : 1;
			if (b.nativeRank == null) return -1;
			return (b.nativeRank - a.nativeRank) * direction || a.index - b.index;
		};
		const byDate = (a, b) => {
			if (!a.date || !b.date) return Number(!a.date) - Number(!b.date) || a.index - b.index;
			return (a.date - b.date) * direction || byRank(a, b);
		};
		if (!entries.some(entry => entry.rankOnly)) return entries.sort(byDate);

		// Native-only rows occupy their physical slots. Sort all dated rows by
		// message time across the other slots, even if a cached native rank is stale.
		const dated = entries.filter(entry => entry.date && !entry.rankOnly).sort(byDate);
		const slots = entries.sort((a, b) => {
			if (!a.date || !b.date) return Number(!a.date) - Number(!b.date) || a.index - b.index;
			if (a.nativeRank == null || b.nativeRank == null) {
				// Without a native slot, confirmed messages stay ahead of rank-only rows.
				return Number(b.nativeRank == null) - Number(a.nativeRank == null) || a.index - b.index;
			}
			return byRank(a, b);
		});
		let next = 0;
		return slots.map(slot => slot.date && !slot.rankOnly ? dated[next++] : slot);
	}

	function selectRows(options) {
		const settings = options && typeof options === 'object' ? options : {};
		const items = Array.isArray(settings.items) ? settings.items : [];
		const recent = buildRecentIndex(settings.recentById);
		const mode = normalizeMode(settings.mode);
		const query = normalizeText(settings.query);
		const targetSegmentId = String(settings.segmentId || '');
		const targetFolderId = String(settings.folderId || '');
		const filterSegment = !ALL_SEGMENTS.has(targetSegmentId);
		const filterFolder = !ALL_FOLDERS.has(targetFolderId);
		const unreadOnly = !!settings.unreadOnly;
		const sortMode = String(settings.sortMode || 'date').toLowerCase();
		const direction = String(settings.sortDirection || 'desc').toLowerCase() === 'asc' ? 1 : -1;
		const folderSegments = new Map();
		const selected = [];
		const seen = new Set();

		for (const item of items) {
			if (item?.type !== 'folder') continue;
			const id = String(item.id || '');
			if (id) folderSegments.set(id, String(item.segmentId || ''));
		}

		for (let index = 0; index < items.length; index += 1) {
			const item = items[index];
			if (!item || typeof item !== 'object' || item.type === 'folder') continue;
			const id = primaryItemId(item);
			if (!id || seen.has(id)) continue;
			seen.add(id);

			const recentRecord = findRecentRecord(recent, item);
			const meta = recentRecord?.meta || null;
			if (!resolvedBelongsToMode(item, meta, mode)) continue;
			const row = meta ? updateFromRecent(item, meta, id) : { ...item };
			if (row.lastMessageTsSource === 'task-activity') {
				row.lastMessageTs = 0;
				delete row.lastMessageTsSource;
			}
			const effectiveSegmentId = String(row.segmentId || folderSegments.get(String(row.folderId || '')) || '');
			if (filterSegment && effectiveSegmentId !== targetSegmentId) continue;
			if (filterFolder && String(row.folderId || '') !== targetFolderId) continue;

			const unread = !!row.hasUnread || !!row.hasLater || Math.max(0, Number(row.unreadCount) || 0) > 0;
			if (unreadOnly && !unread) continue;
			if (query) {
				const haystack = `${normalizeText(itemTitle(row))} ${normalizeText(row.displayLastText || row.lastText || '')}`.trim();
				if (!haystack.includes(query)) continue;
			}

			const nativeRank = parseNativeRank(row.nativeRecentRank);
			const rankOnly = row.lastMessageTsSource === 'native-order';
			selected.push({
				row,
				index,
				date: rankOnly && nativeRank == null ? 0 : finiteTimestamp(row.lastMessageTs),
				rankOnly,
				nativeRank,
				color: assignedColor(row)
			});
		}

		if (sortMode === 'date') {
			return sortByMessageDate(selected, direction).map(entry => entry.row);
		} else if (sortMode === 'color') {
			selected.sort((left, right) => {
				if (!left.color && !right.color) return left.index - right.index;
				if (!left.color) return 1;
				if (!right.color) return -1;
				const compared = left.color.localeCompare(right.color);
				return compared ? compared * direction : left.index - right.index;
			});
		}

		return selected.map(entry => entry.row);
	}

	function nonNegativeNumber(value, fallback) {
		const number = Number(value);
		return Number.isFinite(number) && number >= 0 ? number : fallback;
	}

	function getVirtualWindow(options) {
		const settings = options && typeof options === 'object' ? options : {};
		const count = Math.max(0, Math.floor(nonNegativeNumber(settings.count, 0)));
		const rowHeight = Math.max(1, nonNegativeNumber(settings.rowHeight, 1));
		const viewportHeight = nonNegativeNumber(settings.viewportHeight, 0);
		const overscan = Math.max(0, Math.floor(nonNegativeNumber(settings.overscan, 0)));
		const totalHeight = count * rowHeight;

		if (!count) {
			return { start: 0, end: 0, topSpacer: 0, bottomSpacer: 0, totalHeight: 0 };
		}

		const maxScrollTop = Math.max(0, totalHeight - viewportHeight);
		const scrollTop = Math.min(nonNegativeNumber(settings.scrollTop, 0), maxScrollTop);
		const firstVisible = Math.min(count - 1, Math.floor(scrollTop / rowHeight));
		const visibleEnd = Math.min(count, Math.max(firstVisible + 1, Math.ceil((scrollTop + viewportHeight) / rowHeight)));
		const start = Math.max(0, firstVisible - overscan);
		const end = Math.min(count, visibleEnd + overscan);

		return {
			start,
			end,
			topSpacer: start * rowHeight,
			bottomSpacer: (count - end) * rowHeight,
			totalHeight
		};
	}

	function captureAnchor(options) {
		const settings = options && typeof options === 'object' ? options : {};
		const rows = Array.isArray(settings.rows) ? settings.rows : [];
		if (!rows.length) return null;
		const rowHeight = Math.max(1, nonNegativeNumber(settings.rowHeight, 1));
		const scrollTop = Math.min(nonNegativeNumber(settings.scrollTop, 0), Math.max(0, rows.length * rowHeight - 1));
		const index = Math.min(rows.length - 1, Math.floor(scrollTop / rowHeight));
		const id = primaryItemId(rows[index]);
		if (!id) return null;
		return { id, offset: scrollTop - index * rowHeight, index };
	}

	function restoreAnchor(options) {
		const settings = options && typeof options === 'object' ? options : {};
		const rows = Array.isArray(settings.rows) ? settings.rows : [];
		const anchor = settings.anchor;
		const rowHeight = Math.max(1, nonNegativeNumber(settings.rowHeight, 1));
		const fallback = nonNegativeNumber(settings.fallbackScrollTop, NaN);
		if (!anchor || !rows.length) return Number.isFinite(fallback) ? fallback : 0;

		const id = normalizeId(anchor.id);
		let index = -1;
		for (let cursor = 0; cursor < rows.length; cursor += 1) {
			if (primaryItemId(rows[cursor]) === id) {
				index = cursor;
				break;
			}
		}
		if (index < 0) {
			if (Number.isFinite(fallback)) return fallback;
			index = Math.min(rows.length - 1, Math.max(0, Math.floor(nonNegativeNumber(anchor.index, 0))));
		}

		const offset = Math.min(rowHeight - Number.EPSILON, nonNegativeNumber(anchor.offset, 0));
		return index * rowHeight + offset;
	}

	// A folder owns its children's group, including an explicitly ungrouped folder.
	// Missing references fall back to the unsorted level without mutating saved data.
	function createPlacementIndex(items, segments) {
		const folders = new Map((items || []).filter(item => item.type === 'folder').map(item => [String(item.id), item]));
		const groups = new Set((segments || []).map(group => String(group.id)));
		const segmentOf = item => {
			const folder = folders.get(String(item.folderId || ''));
			const id = String((folder || item).segmentId || '');
			return groups.has(id) ? id : '';
		};
		const folderOf = item => folders.has(String(item.folderId || '')) ? String(item.folderId) : '';
		return { segmentOf, folderOf };
	}

	// Unknown metadata is not a negative match. In particular, an unfinished
	// task lookup must never satisfy «not equal» and send a task to a wrong folder.
	const automationFields = Object.freeze({
		title: ['Название', 'text'], kind: ['Тип диалога', 'kind'],
		responsibleId: ['Исполнитель', 'ids'], createdBy: ['Постановщик', 'ids'],
		accomplices: ['Соисполнитель', 'ids'], auditors: ['Наблюдатель', 'ids'],
		groupId: ['Проект', 'ids'], status: ['Статус', 'status'],
		priority: ['Приоритет', 'priority'], deadline: ['Крайний срок', 'date']
	});
	function taskAutomationFacts(task, previous = {}) {
		const facts = { ...previous };
		for (const [field, api] of Object.entries({ title:'TITLE', responsibleId:'RESPONSIBLE_ID', createdBy:'CREATED_BY',
			accomplices:'ACCOMPLICES', auditors:'AUDITORS', groupId:'GROUP_ID', status:'STATUS', priority:'PRIORITY', deadline:'DEADLINE' })) {
			if (hasOwn(task, field) || hasOwn(task, api)) {
				const value = hasOwn(task, field) ? task[field] : task[api];
				// A cleared deadline is known to be absent; missing person/status/title
				// data is unknown and must not satisfy a negative condition.
				facts[field] = value == null ? (field === 'deadline' ? '' : null) : value;
			}
		}
		// Participant expansions can be the only returned evidence for a role.
		// Keep missing roles unknown and store just IDs from the user cards.
		for (const [field, expanded] of [['accomplices','accomplicesData'],['auditors','auditorsData']]) {
			if ((task[field] ?? task[field.toUpperCase()]) != null) continue;
			const cards = task[expanded];
			if (cards && typeof cards === 'object') {
				facts[field] = Object.values(cards).map(card => normalizeAutomationId(card) || null);
			}
		}
		for (const [field, api, card] of [['responsibleId','RESPONSIBLE_ID','responsible'],['createdBy','CREATED_BY','creator']]) {
			if ((task[field] ?? task[api]) != null) continue;
			const id = normalizeAutomationId(task[card]);
			if (id) facts[field] = id;
		}
		return facts;
	}
	function normalizeAutomationId(value, allowZero = false) {
		if(value&&typeof value==='object'&&!Array.isArray(value))value=value.id??value.ID;
		if(typeof value==='number'&&!Number.isSafeInteger(value))return '';
		if(typeof value!=='string'&&typeof value!=='number')return '';
		const raw=String(value).trim();if(!/^\d+$/.test(raw))return '';
		const id=raw.replace(/^0+(?=\d)/,'');
		return id==='0'&&!allowZero?'':id;
	}
	// A REST read can omit fields. Carrying previous task values into this
	// snapshot would certify them as current and could select the wrong folder.
	function taskAutomationSnapshot(task, dialogId) {
		const facts = taskAutomationFacts(task, {title:null});
		if (dialogId) facts.kind = /^user\d+$/i.test(dialogId) ? 'personal' : 'group';
		return facts;
	}
	function isCompletedTask(facts) {
		return normalizeText(facts?.status) === '5';
	}
	function taskParticipation(facts, userId) {
		if (typeof userId !== 'string' || userId[0] === '0') userId = normalizeAutomationId(userId);
		if (!facts || !userId) return null;
		let complete = true;
		for (const field of ['createdBy','responsibleId']) {
			const id = normalizeAutomationId(facts[field]);
			if (id === userId) return true;
			if (!id) complete = false;
		}
		for (const field of ['accomplices','auditors']) {
			const people = facts[field];
			if (!Array.isArray(people)) {
				if (normalizeAutomationId(people) === userId) return true;
				complete = false;
				continue;
			}
			for (const person of people) {
				const id = normalizeAutomationId(person);
				if (id === userId) return true;
				if (!id) complete = false;
			}
		}
		return complete ? false : null;
	}
	function automationFactsSignature(facts) {
		const entries=Object.entries(facts).sort(([a],[b])=>a<b?-1:a>b?1:0).map(([field,value])=>{
			if(value==null)return [field,value];
			if(automationFields[field]?.[1]==='ids'){
				const ids=new Set();let unknown=false;
				for(const entry of Array.isArray(value)?value:[value]){
					const id=normalizeAutomationId(entry,field==='groupId');
					if(id)ids.add(id);else unknown=true;
				}
				value=[...ids].sort();
				// An undecoded participant is not proof of a known empty list.
				// A null member remains null on every journal migration.
				if(unknown)value.unshift(null);
			}else if(['kind','status','priority'].includes(field)||(field==='title'&&typeof value==='string'))value=normalizeText(value);
			return [field,value];
		});
		return JSON.stringify(Object.fromEntries(entries));
	}
	function automationCondition(condition, facts, mode, now = Date.now()) {
		const { field, op, value } = condition || {};
		const spec = automationFields[field];
		if (!spec || (mode !== 'tasks' && !['title', 'kind'].includes(field))) return false;
		const operators = spec[1] === 'text' ? ['eq','neq','contains','notContains','starts','ends'] : spec[1] === 'date' ? ['empty','present','overdue','before','after'] : ['eq','neq'];
		if (!operators.includes(op)) return false;
		if (!hasOwn(facts, field) || facts[field] == null) return null;
		const actual = facts[field], expected = spec[1]==='ids'?normalizeAutomationId(value):normalizeText(value);
		if (spec[1] === 'date') {
			if (op === 'empty') return actual === '';
			if (op === 'present') return !!actual;
			const date = Date.parse(actual);
			if (!Number.isFinite(date)) return false;
			if (op === 'overdue') {
				if (date >= now) return false;
				const status = normalizeText(facts.status);
				return !['1','2','3','4','5','6','7'].includes(status) ? null : !['4','5','6','7'].includes(status);
			}
			const threshold = Date.parse(value);
			return Number.isFinite(threshold) && (op === 'before' ? date < threshold : op === 'after' ? date > threshold : false);
		}
		if (!expected) return false;
		if (spec[1] === 'ids') {
			let unknown = false;
			const ids = (Array.isArray(actual) ? actual : [actual]).map(entry => {
				const id = normalizeAutomationId(entry,field==='groupId');
				if (!id) unknown = true;
				return id;
			});
			const contains = ids.includes(expected);
			if (!contains && unknown) return null;
			return op === 'eq' ? contains : !contains;
		}
		if (spec[1] === 'text' && (typeof actual !== 'string' || !normalizeText(actual))) return null;
		const enums = {kind:['personal','group'],status:['1','2','3','4','5','6','7'],priority:['0','1','2']};
		if (enums[spec[1]]) {
			if (!enums[spec[1]].includes(expected)) return false;
			if (!enums[spec[1]].includes(normalizeText(actual))) return null;
		}
		const values = (Array.isArray(actual) ? actual : [actual]).map(value => normalizeText(value?.id ?? value));
		if (op === 'eq') return values.includes(expected);
		if (op === 'neq') return !values.includes(expected);
		if (spec[1] !== 'text') return false;
		if (op === 'contains') return values.some(text => text.includes(expected));
		if (op === 'notContains') return values.every(text => !text.includes(expected));
		if (op === 'starts') return values.some(text => text.startsWith(expected));
		if (op === 'ends') return values.some(text => text.endsWith(expected));
		return false;
	}
	function automationRuleMatch(rule, facts, mode, now) {
		let requiredPending = false, optionalPending = false, optionalMatched = false, hasOptional = false;
		for (const condition of rule.conditions) {
			if (condition.required === true || rule.match !== 'any') {
				const result = automationCondition(condition,facts,mode,now);
				if (result === false) return false;
				requiredPending ||= result === null;
			} else if (!optionalMatched) {
				hasOptional = true;
				const result = automationCondition(condition,facts,mode,now);
				optionalMatched = result === true;
				optionalPending ||= result === null;
			}
		}
		if (hasOptional && !optionalMatched && !optionalPending) return false;
		return requiredPending || (hasOptional && !optionalMatched) ? null : true;
	}
	function automationDecision(rules, facts, mode, folderIds, now = Date.now()) {
		for (const rule of Array.isArray(rules) ? rules : []) {
			if (!rule.enabled || !folderIds.has(rule.folderId) || !rule.conditions?.length) continue;
			const match = automationRuleMatch(rule,facts,mode,now);
			// Preserve priority until metadata for an earlier possible rule arrives.
			if (match === null) return { pending: true };
			if (match) return { ruleId: rule.id, folderId: rule.folderId };
		}
		return null;
	}

	// Portable data has a closed schema: no storage keys, credentials or message cache.
	function* sortingTransferSteps(value, scope) {
		const fail = () => { throw new Error('Файл переноса повреждён или имеет неподдерживаемый формат.'); };
		if (!scope || value?.format !== 'bx24-chat-sorter' || value.version !== 1) fail();
		if (value.scope !== scope) throw new Error('Файл предназначен для другого портала или пользователя Bitrix24.');
		const text = (v, max = 200, empty = true) => {
			if (typeof v !== 'string' || v.length > max || (!empty && !v.length)) fail();
			return v;
		};
		const id = v => { text(v, 160, false); if (!/^[\w:.-]+$/.test(v) || ['__proto__','constructor','prototype'].includes(v)) fail(); return v; };
		const array = (v, max) => { if (!Array.isArray(v) || v.length > max) fail(); return v; };
		const unique = list => { const ids = list.map(x => x.id); if (new Set(ids).size !== ids.length) fail(); return list; };
		function* mapSteps(list, project, mode, phase) {
			const mapped=[];
			for(let index=0;index<list.length;index++){
				mapped.push(project(list[index]));
				if((index+1)%128===0)yield {mode,phase,processed:index+1,total:list.length};
			}
			yield {mode,phase,processed:list.length,total:list.length};
			return mapped;
		}
		const result = { format:value.format, version:1, scope, modes:{} };
		for (const mode of ['chats','tasks']) {
			const data = value.modes?.[mode]; if (!data) fail();
			const segments = unique(yield* mapSteps(array(data.segments,1000),x=>({id:id(x.id),title:text(x.title,32,false)}),mode,'segments'));
			const segmentIds = new Set(segments.map(x=>x.id));
			const items = unique(yield* mapSteps(array(data.items, 50000),x => {
				const item = { id:id(x.id), type:text(x.type || 'chat',40), title:text(x.title || '',500),
					folderId:text(x.folderId || '',160),segmentId:text(x.segmentId || '',160),
					color:text(x.color || '',100),colorMode:text(x.colorMode || '',40),icon:text(x.icon || '',40) };
				if (item.type !== 'folder' && !item.folderId && x.automationHandled !== undefined) {
					if (typeof x.automationHandled !== 'boolean') fail();
					item.automationHandled = x.automationHandled;
				}
				if (item.type !== 'folder' && x.awaitingFirstRule !== undefined) {
					if (typeof x.awaitingFirstRule !== 'boolean') fail();
					if (!item.folderId) item.awaitingFirstRule = x.awaitingFirstRule;
				}
				// Ordinary chat records carry taskId: '' in the shared runtime.
				if (x.taskId != null && x.taskId !== '') { item.taskId=String(x.taskId); if (!/^[1-9]\d*$/.test(item.taskId)) fail(); }
				if (item.type !== 'folder' && !/^(chat|user)[1-9]\d*$/.test(item.id)) fail();
				if (item.segmentId && !segmentIds.has(item.segmentId)) fail();
				if (item.type === 'folder' && item.folderId) fail();
				return item;
			},mode,'items'));
			const folders = new Set(items.filter(x=>x.type==='folder').map(x=>x.id));
			for(let index=0;index<items.length;index++){
				if(items[index].folderId&&!folders.has(items[index].folderId))fail();
				if((index+1)%128===0)yield {mode,phase:'references',processed:index+1,total:items.length};
			}
			yield {mode,phase:'references',processed:items.length,total:items.length};
			const config = data.automation; if (config?.version !== 1) fail();
			if(config.autoAcceptTransfers!==undefined&&typeof config.autoAcceptTransfers!=='boolean')fail();
			if(config.baselinePending!==undefined&&typeof config.baselinePending!=='boolean')fail();
			const rules = unique(yield* mapSteps(array(config.rules,50),x => {
				if (typeof x.enabled !== 'boolean' || !['all','any'].includes(x.match) || (x.enabled && !folders.has(x.folderId))) fail();
				const conditions = array(x.conditions,50).map(c => {
					const spec = automationFields[c.field];
					if (!spec || (mode === 'chats' && !['title','kind'].includes(c.field))) fail();
					const ops = spec[1] === 'text' ? ['eq','neq','contains','notContains','starts','ends'] : spec[1] === 'date' ? ['empty','present','overdue','before','after'] : ['eq','neq'];
					if (!ops.includes(c.op)) fail();
					const condition={field:c.field,op:c.op,value:text(String(c.value ?? ''),1000)};
					if(spec[1]==='ids'){
						const canonical=normalizeAutomationId(c.value);
						if(canonical)condition.value=canonical;
						else if(x.enabled)fail();
						if(c.label!==undefined){const label=text(c.label,300).replace(/\s+/g,' ').trim();if(canonical&&label)condition.label=label;}
					}
					if(c.required!==undefined){if(typeof c.required!=='boolean')fail();condition.required=c.required;}
					return condition;
				});
				if (!conditions.length) fail();
				return {id:id(x.id),name:text(x.name,200),enabled:x.enabled,folderId:text(x.folderId || '',160),match:x.match,conditions};
			},mode,'rules'));
			const excludedIds=[...new Set(yield* mapSteps(array(config.excludedIds||[],50000),id,mode,'excludedIds'))];
			const locks=[...new Set(yield* mapSteps(array(data.locks||[],50000),id,mode,'locks'))];
			result.modes[mode] = {segments,items,automation:{version:1,rules,excludedIds,autoAcceptTransfers:config.autoAcceptTransfers===true,...(config.baselinePending?{baselinePending:true}:{})},locks};
		}
		return result;
	}
	function sortingTransfer(value, scope) {
		const steps=sortingTransferSteps(value,scope);
		let step;do{step=steps.next();}while(!step.done);
		return step.value;
	}
	async function sortingTransferAsync(value, scope, {yieldControl=()=>new Promise(resolve=>setTimeout(resolve,0)),onProgress}={}) {
		const steps=sortingTransferSteps(value,scope);
		for(;;){
			const step=steps.next();if(step.done)return step.value;
			onProgress?.(step.value);await yieldControl(step.value);
		}
	}

	function mergeSortingTransfer(local, incoming, {confirmAutoAccept = false} = {}) {
		// Native rows are data, not settings. Never carry folder IDs, placement flags,
		// colours, locks or rules across the replacement, even for matching IDs.
		const rows = new Map(), existing = new Set(local.knownIds);
		for (const item of local.items) {
			if (item.type === 'folder' || item.recentMissing || !/^(chat|user)[1-9]\d*$/.test(item.id)) continue;
			const {id,title,dialogId,taskId,taskUrl,addedAt,lastMessageTs,lastMessageTsSource,nativeRecentRank} = item;
			rows.set(id,{id,title,dialogId,taskId,taskUrl,addedAt,lastMessageTs,lastMessageTsSource,nativeRecentRank,recentManaged:true});
		}
		const items = incoming.items.map(item => {
			const row = rows.get(item.id);
			rows.delete(item.id);
			existing.delete(item.id);
			if (item.type === 'folder') return {...item};
			return {...row,...item,importAwaitingSource:true};
		});
		const excluded = new Set(incoming.automation.excludedIds);
		for (const id of existing) excluded.add(id);
		for (const row of rows.values()) {
			items.push(row);
			excluded.add(row.id);
		}
		if (items.length > 50000 || excluded.size > 50000) throw new Error('В списке больше 50 000 диалогов. Настройки не изменены.');
		return {
			items,segments:incoming.segments,locks:incoming.locks,
			automation:{...incoming.automation,excludedIds:[...excluded],autoAcceptTransfers:confirmAutoAccept === true && incoming.automation.autoAcceptTransfers===true}
		};
	}

	function automationChangedAt(task) {
		const raw = task?.CHANGED_DATE ?? task?.changedDate;
		if (typeof raw!=='string' || !/^\d{4}-\d\d-\d\dT.+(?:Z|[+-]\d\d:?\d\d)$/i.test(raw)) return 0;
		return Date.parse(raw) || 0;
	}
	function automationDeltaRows(page,since) {
		const root = page?.data?.result || page?.data;
		const rows = Array.isArray(root) ? root : root?.tasks ?? root?.items;
		if (!Array.isArray(rows) || rows.length>=50 || page.next>0 || page.total>rows.length ||
			root.hasMore===true || root.hasMorePages===true) return null;
		const byTask = new Map(), chats = new Set();
		for (const task of rows) {
			const raw = String(task?.ID ?? task?.id ?? '');
			const chat = String(task?.CHAT_ID ?? task?.chatId ?? task?.chat?.id ?? '').replace(/^chat/i,'');
			if (!raw || normalizeAutomationId(raw)!==raw || byTask.has(raw) || automationChangedAt(task)<since ||
				(chat && chats.has(chat))) return null;
			if (chat) chats.add(chat);
			byTask.set(raw,task);
		}
		return byTask;
	}

	// A percentage is meaningful only while the original set stays fixed.
	// Late arrivals switch the panel to a cumulative count for this pass.
	// A timeout, exclusion or disappearance is never a completed check.
	function automationProgress(previous, remaining, resolved) {
		const done = previous?.done || new Set();
		for (const id of resolved) if (!remaining.has(id)) done.add(id);
		const total = previous ? previous.total : done.size + remaining.size;
		const fixed = total && done.size + remaining.size === total &&
			(!previous || [...remaining].every(id => previous.remaining.has(id)));
		return {remaining, done, completed:done.size, total:fixed ? total : 0};
	}

	// One visible window owns the Bitrix reads. Every result is tied to
	// that owner's generation. The local replica contains only rule fields.
	function createReviewCoordinator(scope, hooks) {
		const prefix='pena.sort.v1.'+scope;
		const leaseKey=prefix+'.reader', signalKey=prefix+'.signal';
		const makeId=()=>globalThis.crypto?.randomUUID?.() || Date.now().toString(36)+'-'+Math.random().toString(36).slice(2);
		const id=makeId(), ttl=10500;
		let stopped=false, timer, token='', owner='', reader='', channel, database, privateLease;
		let storageSignals=false, hasPeers=false;
		let sequence=0, seen=0, flushQueued=false, started=false, needSnapshot=0, nextHello=0;
		const rows=new Map(), changes=new Map(), events=new Map(), checks=new Map();
		const own=()=>!!token && owner===token;
		const eligible=()=>!stopped && hooks.current() && !document.hidden && navigator.onLine!==false;
		const taskId=id=>typeof id==='string' && /^[1-9]\d*$/.test(id);
		const read=()=>{
			try { return JSON.parse(localStorage.getItem(leaseKey) || 'null'); }
			catch { return null; }
		};
		const live=lease=>Number.isFinite(lease?.until) && lease.until>Date.now() && lease.until<=Date.now()+ttl && typeof lease.token==='string' && !!lease.token;
		function current(generation) {
			if(!eligible() || !generation || generation!==owner)return false;
			const shared=read();
			const lease=live(shared) ? shared : privateLease;
			return lease?.token===generation && live(lease);
		}
		function valid(generation) {
			return own() && current(generation);
		}
		function db() {
			if(!database)database=new Promise(resolve=>{
				let request;
				try { request=indexedDB.open('pena-local-reviews',1); } catch { resolve(null);return; }
				request.onupgradeneeded=()=>{
					request.result.createObjectStore('facts');
				};
				let cancelled=false;
				request.onblocked=request.onerror=()=>{cancelled=true;resolve(null);};
				request.onsuccess=()=>{
					const opened=request.result;
					if(cancelled||stopped){opened.close();resolve(null);return;}
					opened.onversionchange=()=>{opened.close();database=null;};
					resolve(opened);
				};
			});
			return database;
		}
		// The journal and placements already live in this origin's localStorage.
		// No proof from a previous owner may authorize a move after a restart.
		const range=()=>IDBKeyRange.bound([scope,''],[scope,'\uffff']);
		async function persist(batch,generation,revision,reset=false) {
			const handle=await db();
			if(!handle || privateLease || !valid(generation))return;
			const tx=handle.transaction('facts','readwrite');
			const store=tx.objectStore('facts');
			if(reset)store.delete(range());
			for(const row of batch)store.put({generation,revision,row},[scope,row.taskId]);
		}
		function snapshot(repair=true) {
			nextHello=Date.now()+3000;
			send({type:'hello',owner});
			// Wait for the live reader on first contact. Only repair missed
			// messages from IndexedDB, never trust the last process on startup.
			if(repair)restore(owner).catch(()=>{});
		}
		function accept(message) {
			const {seq,full}=message;
			if(own() || !current(message.owner) || !Number.isSafeInteger(seq) || seq<seen ||
				(!full && seq===seen) || !Array.isArray(message.rows))return;
			// A later delta cannot certify the tasks omitted by a missed batch.
			// Wait for a complete snapshot at least as recent as that delta.
			if(!full && (needSnapshot || seq!==seen+1)) {
				const first=!needSnapshot;
				needSnapshot=Math.max(needSnapshot,seq);
				if(first || Date.now()>=nextHello)snapshot();
				return;
			}
			if(seq<needSnapshot)return;
			hooks.apply(message.rows);
			seen=seq;
			needSnapshot=0;
			if(full)nextHello=0;
		}
		async function restore(generation) {
			const handle=await db();
			if(!handle || stopped || owner!==generation || own())return;
			const request=handle.transaction('facts').objectStore('facts').getAll(range());
			request.onsuccess=()=>{
				const batch=[];
				let seq=0;
				for(const record of request.result)if(record.generation===generation) {
					batch.push(record.row);
					seq=Math.max(seq,record.revision);
				}
				if(batch.length && seq>=seen && (seq>seen || needSnapshot))accept({owner:generation,seq,rows:batch,full:true});
			};
		}
		function send(body) {
			if(stopped || privateLease || !hooks.current())return false;
			const message={...body,sender:id};
			// Some embedded browsers create a channel but reject sends later.
			// Keep receiving both transports. A peer without a working channel
			// must also receive replies, including the final verification.
			if(channel && !storageSignals) {
				try {channel.postMessage(message);return true;}
				catch {storageSignals=true;}
			}
			try {
				localStorage.setItem(signalKey,JSON.stringify(message));
				localStorage.removeItem(signalKey);
				return true;
			} catch {return false;}
		}
		function flush() {
			flushQueued=false;
			if(!changes.size)return;
			const batch=[...changes.values()];
			changes.clear();
			if(!valid(token))return;
			const seq=++sequence;
			send({type:'rows',owner:token,seq,rows:batch});
			persist(batch,token,seq).catch(()=>{});
		}
		function publish(row) {
			if(!own() || stopped)return;
			rows.set(row.taskId,row);
			// Pending pairs are needed only by another open window. A late join
			// gets them in the normal snapshot without a second local write.
			if(row.source==='queued' && !hasPeers)return;
			changes.set(row.taskId,row);
			if(!flushQueued) {flushQueued=true;queueMicrotask(flush);}
		}
		function release() {
			if(token && read()?.token===token)try{localStorage.removeItem(leaseKey);}catch{}
			token=owner=reader='';privateLease=null;
			resetGeneration();
		}
		// A crashed renderer cannot send pagehide. Advertise the generation
		// only after its browser lock is held. A follower gets that same lock
		// when the reader exits, without polling or guessing from slow replies.
		let readerGuard, firstDeadline=0;
		function watchReader(lease) {
			if(readerGuard || privateLease || !owner || (!own() && !lease.guarded))return;
			try {
				if(typeof navigator.locks?.request!=='function' || typeof AbortController!=='function')return;
				const generation=owner, leader=own();
				readerGuard=new AbortController();
				const {signal}=readerGuard;
				navigator.locks.request('pena-review-reader:'+generation,{signal},lock=>{
					if(!lock || signal.aborted || !current(generation))return;
					const latest=read();
					if(latest?.token!==generation)return;
					if(!leader) {
						if(latest.guarded===true)elect(generation);
						return;
					}
					localStorage.setItem(leaseKey,JSON.stringify({...latest,guarded:true}));
					return new Promise(resolve=>signal.addEventListener('abort',resolve,{once:true}));
				}).catch(()=>{});
			} catch { /* The time-limited lease still works without Web Locks. */ }
		}
		function resetGeneration(handover=false) {
			readerGuard?.abort();
			readerGuard=null;
			for(const check of checks.values())check.fail(handover);
			seen=sequence=needSnapshot=nextHello=0;hasPeers=false;
			changes.clear();rows.clear();events.clear();
		}
		function elect(released='') {
			if(stopped)return '';
			if(!eligible()) {
				if(owner)release();
				return '';
			}
			const before=owner;
			let lease=read();
			// Quota failures must not re-elect and reschedule on every render.
			// A real reader always takes precedence over an in-memory lease.
			if(live(lease))privateLease=null;
			else if(live(privateLease))lease=privateLease;
			const gone=!!released && lease?.token===released && lease.guarded===true && released!==token;
			if(gone || !live(lease) || (lease.token===token && lease.until-Date.now()<ttl*0.7)) {
				const renewed=live(lease) && lease.token===token;
				const guarded=renewed && lease.guarded===true;
				const candidate=renewed ? token : makeId();
				// If the last delta is lost there may be no later message to
				// expose a gap. Reuse the normal heartbeat to advertise it.
				lease={token:candidate,reader:id,until:Date.now()+ttl,seq:renewed ? sequence : 0};
				if(guarded)lease.guarded=true;
				if(!channel || storageSignals)lease.storage=true;
				try {
					localStorage.setItem(leaseKey,JSON.stringify(lease));
					lease=read();
					privateLease=null;
				} catch {
					if(renewed && !privateLease)lease=read();
					else privateLease=lease;
				}
				token=lease?.token===candidate ? candidate : '';
			}
			owner=lease?.token || '';
			reader=lease?.reader || '';
			if(lease?.storage===true)storageSignals=true;
			if(before!==owner) {
				resetGeneration(true);
				firstDeadline=lease?.until || 0;
				if(own()) {
					persist([],token,0,true).catch(()=>{});
					hooks.seed(publish);
				} else if(owner) {
					token='';
					if(Number.isSafeInteger(lease.seq) && lease.seq>0)needSnapshot=lease.seq;
					snapshot(false);
				}
				if(started || hooks.ready?.())queueMicrotask(()=>{if(!stopped)hooks.changed();});
				started=true;
			} else if(owner && !own()) {
				if(Number.isSafeInteger(lease.seq) && lease.seq>Math.max(seen,needSnapshot)) {
					needSnapshot=lease.seq;
					snapshot();
				} else if(nextHello && Date.now()>=nextHello)snapshot(lease.until>firstDeadline);
			}
			watchReader(lease);
			return own() ? token : '';
		}
		// Verification is independent of the replica sequence. A response must
		// cover exactly the selection and come from the same live reader.
		function selection(ids) {
			if(!Array.isArray(ids) || !ids.length)return false;
			const unique=new Set(ids);
			if(unique.size!==ids.length)return false;
			for(const key of unique)if(!taskId(key))return false;
			return true;
		}
		function checkedRows(ids,batch,after) {
			if(!Array.isArray(batch) || batch.length!==ids.length)return null;
			const byId=new Map(), dialogs=new Set();
			for(const row of batch) {
				if(!row || !taskId(row.taskId) || byId.has(row.taskId) ||
					typeof row.id!=='string' || !/^chat[1-9]\d*$/.test(row.id) || dialogs.has(row.id) ||
					!Number.isFinite(row.at) || row.at<after || row.at>Date.now() ||
					!Number.isFinite(row.changedAt) || row.changedAt<0 ||
					!row.facts || typeof row.facts!=='object' || Array.isArray(row.facts))return null;
				const {id,taskId:key,at,changedAt,facts}=row;
				byId.set(key,{id,taskId:key,at,changedAt,facts});
				dialogs.add(id);
			}
			return ids.every(key=>byId.has(key)) ? ids.map(key=>byId.get(key)) : null;
		}
		const readerChanged=new Error('Reader exited before verification started');
		function checkRows(ids,generation,progress,request=makeId(),from='') {
			const local=own(), after=Date.now(), target=reader;
			return new Promise((resolve,reject)=>{
				const failed=(reason=new Error('Task verification interrupted'))=>reject(reason);
				if(!selection(ids) || checks.has(request) || !current(generation))return failed();
				const selected=ids.slice();
				let timeout, reported=-1;
				const active=()=>checks.get(request)===check && current(generation);
				function finish(result,reason) {
					if(checks.get(request)!==check)return;
					checks.delete(request);
					clearTimeout(timeout);
					if(result)resolve(result);else failed(reason);
					// A timeout, cancellation or failed read must release the same
					// reservations as a success. Do not re-enter an election here.
					if(check.auditDeferred && hooks.resumeAudit)queueMicrotask(()=>{
						if(valid(generation))hooks.resumeAudit();
					});
				}
				function fail(handover) {
					if(!local && target && checks.get(request)===check) {
						send({type:'cancel',owner:generation,to:target,request});
						if(handover===true && reported<0)return finish(null,readerChanged);
					}
					finish(null);
				}
				const renew=()=>{clearTimeout(timeout);timeout=setTimeout(fail,30000);};
				function report(done,total) {
					if(!active())return fail();
					if(total!==selected.length || !Number.isSafeInteger(done) || done<0 || done<=reported || done>total)return;
					reported=done;
					renew();
					try { progress?.(done,total); } catch {fail();}
				}
				function complete(batch) {
					if(!active())return fail();
					try {
						const result=checkedRows(selected,batch,after);
						if(!result)return fail();
						if(!local)hooks.apply(result);
						finish(active() ? result : null);
					} catch {fail();}
				}
				const check={generation,local,from,fail,report,complete,ids:new Set(selected)};
				checks.set(request,check);
				renew();
				if(local) {
					try {Promise.resolve(hooks.verify(selected.slice(),active,report)).then(complete,fail);}
					catch {fail();}
				} else if(!target || !send({type:'verify',owner:generation,to:target,request,ids:selected}))fail();
			});
		}
		// The reader already owns an explicit verification for these IDs.
		// A second audit could finish first and supersede the user's decision.
		function deferAudit(key) {
			if(!checks.size)return false;
			for(const check of checks.values()) {
				if(!check.local || !check.ids.has(key))continue;
				check.auditDeferred=true;
				return true;
			}
			return false;
		}
		async function verify(ids,progress,stillWanted) {
			if(!selection(ids))throw new Error('Invalid task selection');
			const selected=ids.slice();
			elect();
			try { return await checkRows(selected,owner,progress); }
			catch(error) {
				// Only retry an unanswered read, never the decision or a
				// partial, rejected or superseded selection.
				if(error!==readerChanged || !eligible() || !stillWanted?.())throw error;
				return checkRows(selected,owner,progress);
			}
		}
		function verificationMessage(message) {
			const {type,request,owner:generation,sender}=message;
			if(!request || typeof request!=='string' || !sender || typeof sender!=='string' || generation!==owner)return;
			if(type==='verify') {
				if(message.to!==id || !valid(generation) || checks.has(request) || !selection(message.ids))return;
				const reply=body=>valid(generation) && send({...body,to:sender,owner:generation,request});
				checkRows(message.ids,generation,(done,total)=>reply({type:'progress',done,total}),request,sender)
					.then(rows=>reply({type:'verified',rows}),()=>reply({type:'verified'}));
				return;
			}
			const check=checks.get(request);
			if(!check || check.generation!==generation || message.to!==id)return;
			if(type==='cancel' && check.local && sender===check.from)return check.fail();
			if(check.local || sender!==reader)return;
			if(type==='progress')check.report(message.done,message.total);
			else if(type==='verified')check.complete(message.rows);
		}
		function update(change,remote=false) {
			if(!taskId(change?.id) || stopped || !hooks.current())return;
			const key=change.id, now=Date.now();
			const {at,...fields}=change;
			const signature=JSON.stringify(fields);
			const recent=events.get(key);
			if(recent && recent.remote!==remote && recent.signature===signature && now-recent.at<500)return;
			if(events.size>256)events.clear();
			events.set(key,{at:now,signature,remote});
			for(const check of checks.values())if(check.ids.has(key))check.fail();
			if(!remote)send({type:'change',change:{...fields,at:now}});
			if(own())publish({taskId:key,invalidated:true,deleted:!!change.deleted,at:now});
			return true;
		}
		function onMessage(message) {
			if(!message || message.sender===id || stopped || !hooks.current())return;
			if(message.type==='change' && taskId(message.change?.id)) {
				if(update(message.change,true))hooks.invalidate(message.change);
			} else if(message.type==='hello' && message.owner===token && valid(token)) {
				hasPeers=true;
				send({type:'rows',owner:token,to:message.sender,full:true,seq:sequence,rows:[...rows.values()]});
			} else if(message.type==='rows' && (!reader || message.sender===reader) && (!message.to || message.to===id))accept(message);
			else if(['verify','cancel','progress','verified'].includes(message.type))verificationMessage(message);
		}
		function onStorage(event) {
			if(event.key===leaseKey || !event.key)elect();
			else if(event.key===signalKey && event.newValue)try {
				const message=JSON.parse(event.newValue);
				if(!message || typeof message.sender!=='string' || message.sender===id)return;
				storageSignals=true;
				onMessage(message);
			} catch {}
		}
		function visibility() {
			if(document.hidden){release();return;}
			elect();
		}
		function close() {
			if(stopped)return;
			clearInterval(timer);
			release();
			stopped=true;
			channel?.close();
			database?.then(handle=>handle?.close());
			window.removeEventListener('storage',onStorage);
			window.removeEventListener('pagehide',release);
			window.removeEventListener('pageshow',visibility);
			window.removeEventListener('online',visibility);
			window.removeEventListener('offline',release);
			document.removeEventListener('visibilitychange',visibility);
		}
		try {
			channel=new BroadcastChannel(prefix);
			channel.onmessage=event=>onMessage(event.data);
		} catch {}
		window.addEventListener('storage',onStorage);
		window.addEventListener('pagehide',release);
		window.addEventListener('pageshow',visibility);
		window.addEventListener('online',visibility);
		window.addEventListener('offline',release);
		document.addEventListener('visibilitychange',visibility);
		timer=setInterval(elect,3000);
		return {scope,elect:()=>elect(),valid,own,publish,update,verify,deferAudit,close};
	}

	return Object.freeze({
		createReviewCoordinator, automationProgress, automationDeltaRows, automationChangedAt,
		sortingTransfer, sortingTransferAsync, mergeSortingTransfer,
		automationFields, taskAutomationFacts, taskAutomationSnapshot, taskParticipation, isCompletedTask, normalizeAutomationId, automationFactsSignature, automationCondition, automationDecision,
		createPlacementIndex, parseNativeRank,
		buildIndex,
		mergeRecentItems,
		selectRows,
		getVirtualWindow,
		captureAnchor,
		restoreAnchor,
		normalizeId,
		normalizeText
	});
});
