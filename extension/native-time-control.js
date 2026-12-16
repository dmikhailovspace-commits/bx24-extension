(function attachPenaTimeControl(root, factory) {
	'use strict';

	const api = factory();
	if (root && typeof root === 'object') root.__PENA_TIME_CONTROL__ = api;
	if (typeof module === 'object' && module && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function createPenaTimeControlModule() {
	'use strict';

	const DATE_KEY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
	const DEFAULT_PAGE_SIZE = 50;
	const DEFAULT_MAX_PAGES = 100;
	const DEFAULT_TOUCH_DEDUPE_MS = 15000;
	const DEFAULT_IDLE_CAP_SECONDS = 15 * 60;
	const DEFAULT_QUALIFICATION_SECONDS = 60;

	function pad2(value) {
		return String(value).padStart(2, '0');
	}

	function toDateKey(value = new Date()) {
		const date = value instanceof Date ? value : new Date(value);
		if (!Number.isFinite(date.getTime())) return '';
		return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
	}

	function parseDateKey(value) {
		const match = DATE_KEY_RE.exec(String(value || '').trim());
		if (!match) return null;
		const year = Number(match[1]);
		const month = Number(match[2]);
		const day = Number(match[3]);
		const date = new Date(year, month - 1, day, 12, 0, 0, 0);
		if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null;
		return date;
	}

	function addDays(dateKey, days) {
		const date = parseDateKey(dateKey);
		if (!date) return '';
		date.setDate(date.getDate() + Number(days || 0));
		return toDateKey(date);
	}

	function normalizeRange(from, to, fallbackDate = new Date()) {
		const today = toDateKey(fallbackDate);
		let start = parseDateKey(from) ? String(from) : today;
		let finish = parseDateKey(to) ? String(to) : start;
		if (start > finish) [start, finish] = [finish, start];
		return { from: start, to: finish, key: `${start}:${finish}` };
	}

	function getQuickRange(kind, now = new Date()) {
		const today = typeof now === 'string' && parseDateKey(now) ? now : toDateKey(now);
		if (kind === 'yesterday') {
			const yesterday = addDays(today, -1);
			return normalizeRange(yesterday, yesterday, now);
		}
		if (kind === 'week') return normalizeRange(addDays(today, -6), today, now);
		if (kind === 'month') return normalizeRange(`${today.slice(0, 8)}01`, today, now);
		return normalizeRange(today, today, now);
	}

	function countRangeDays(from, to) {
		const range = normalizeRange(from, to);
		const start = parseDateKey(range.from);
		const finish = parseDateKey(range.to);
		return Math.round((finish.getTime() - start.getTime()) / 86400000) + 1;
	}

	const calendarFormatters = new Map();
	function calendarOffsetAt(at, { timeZone, utcOffsetMinutes } = {}) {
		if (timeZone) {
			let formatter = calendarFormatters.get(timeZone);
			if (!formatter) {
				formatter = new Intl.DateTimeFormat('en-CA', { timeZone, year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', second:'2-digit', hourCycle:'h23' });
				if (calendarFormatters.size >= 8) calendarFormatters.clear();
				calendarFormatters.set(timeZone, formatter);
			}
			const parts = Object.fromEntries(formatter.formatToParts(new Date(at)).map(part => [part.type, part.value]));
			return (Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second) - Math.floor(at / 1000) * 1000) / 60000;
		}
		return utcOffsetMinutes != null && Number.isFinite(Number(utcOffsetMinutes)) ? Number(utcOffsetMinutes) : null;
	}

	function calendarDateKey(at, zone = {}) {
		const offset = calendarOffsetAt(at, zone);
		return offset == null ? toDateKey(new Date(at)) : new Date(Number(at) + offset * 60000).toISOString().slice(0, 10);
	}

	function calendarDayBoundary(dateKey, zone = {}, hour = 0) {
		const parts = String(dateKey).split('-').map(Number);
		const wall = Date.UTC(parts[0], parts[1] - 1, parts[2], hour);
		let at = wall;
		for (let i = 0; i < 4; i++) {
			const offset = calendarOffsetAt(at, zone);
			if (offset == null) return `${dateKey}T${pad2(hour)}:00:00`;
			const next = wall - offset * 60000;
			if (next === at) break;
			at = next;
		}
		return `${dateKey}T${pad2(hour)}:00:00${formatPortalOffset(calendarOffsetAt(at, zone))}`;
	}

	function calendarTimestamp(value, zone = {}) {
		if (!zone?.timeZone && zone?.utcOffsetMinutes == null) return String(value || '');
		if (!/(?:Z|[+-]\d{2}:?\d{2})$/i.test(String(value))) return String(value || '');
		const at = Date.parse(value), offset = Number.isFinite(at) ? calendarOffsetAt(at, zone) : null;
		return offset == null ? String(value || '') : new Date(at + offset * 60000).toISOString().slice(0, 23) + formatPortalOffset(offset);
	}

	function buildElapsedRequestParams({ taskId, from, to, userId, page = 1, pageSize = DEFAULT_PAGE_SIZE, utcOffsetMinutes, timeZone } = {}) {
		const normalizedTaskId = String(taskId || '').trim();
		if (!/^\d+$/.test(normalizedTaskId)) throw new TypeError('taskId is required');
		const range = normalizeRange(from, to);
		const filter = {
			'>=CREATED_DATE': calendarDayBoundary(range.from, { utcOffsetMinutes, timeZone }),
			'<CREATED_DATE': calendarDayBoundary(addDays(range.to, 1), { utcOffsetMinutes, timeZone })
		};
		if (/^\d+$/.test(String(userId || ''))) filter.USER_ID = Number(userId);
		return [
			Number(normalizedTaskId),
			{ CREATED_DATE: 'desc', ID: 'desc' },
			filter,
			['ID', 'TASK_ID', 'USER_ID', 'SECONDS', 'MINUTES', 'CREATED_DATE', 'DATE_START', 'DATE_STOP', 'COMMENT_TEXT', 'SOURCE'],
			{ NAV_PARAMS: { nPageSize: Math.min(DEFAULT_PAGE_SIZE, Math.max(1, Number(pageSize) || DEFAULT_PAGE_SIZE)), iNumPage: Math.max(1, Number(page) || 1) } }
		];
	}

	function extractElapsedItems(data) {
		if (Array.isArray(data)) return data;
		if (Array.isArray(data?.result)) return data.result;
		if (Array.isArray(data?.items)) return data.items;
		return [];
	}

	function extractDateKey(value) {
		const match = /^(\d{4}-\d{2}-\d{2})/.exec(String(value || '').trim());
		return match && parseDateKey(match[1]) ? match[1] : '';
	}

	function normalizeElapsedItem(item = {}, zone = {}) {
		const rawSeconds = item.SECONDS ?? item.seconds;
		const rawMinutes = item.MINUTES ?? item.minutes;
		const directSeconds = Number(rawSeconds);
		const minutes = Number(rawMinutes);
		const seconds = rawSeconds !== '' && rawSeconds != null && Number.isFinite(directSeconds) && directSeconds >= 0
			? directSeconds
			: (rawMinutes !== '' && rawMinutes != null && Number.isFinite(minutes) && minutes >= 0 ? minutes * 60 : 0);
		const createdAt = calendarTimestamp(item.CREATED_DATE ?? item.createdDate ?? item.createdAt ?? item.DATE_START ?? item.dateStart ?? '', zone);
		const dateStart = String(item.DATE_START ?? item.dateStart ?? '');
		const recordedAt = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(dateStart) ? Date.parse(dateStart) : NaN;
		return {
			id: String(item.ID ?? item.id ?? ''),
			taskId: String(item.TASK_ID ?? item.taskId ?? ''),
			userId: String(item.USER_ID ?? item.userId ?? ''),
			seconds: Math.max(0, Math.round(seconds)),
			createdAt,
			dateKey: extractDateKey(createdAt),
			dateStart,
			recordedAt: Number.isFinite(recordedAt) && recordedAt > 0 ? recordedAt : 0,
			contactCutoffAt: Math.max(0, Number(item.contactCutoffAt) || 0),
			dateStop: String(item.DATE_STOP ?? item.dateStop ?? ''),
			commentText: String(item.COMMENT_TEXT ?? item.commentText ?? ''),
			source: String(item.SOURCE ?? item.source ?? '')
		};
	}

	function compareElapsedDates(left, right) {
		const a = String(left || ''), b = String(right || '');
		const absolute = /(?:Z|[+-]\d{2}:?\d{2})$/i;
		if (absolute.test(a) && absolute.test(b)) {
			const first = Date.parse(a), second = Date.parse(b);
			if (Number.isFinite(first) && Number.isFinite(second)) return first - second;
		}
		return a.localeCompare(b);
	}

	// A wider grid may also be used to confirm just its last, empty day.
	function parseDailyReport(html, dateKey, userId, from = dateKey, { wholePeriod = false } = {}) {
		if (!parseDateKey(dateKey) || !parseDateKey(from) || from > dateKey || !/^[1-9]\d*$/.test(userId)) return null;
		const days = countRangeDays(from,dateKey);
		if (wholePeriod ? days !== 7 && days !== 30 : days > 7) return null;
		const date = dateKey.split('-').reverse().join('.');
		const template = document.createElement('template');
		template.innerHTML = html;
		const root = template.content;
		const forms = root.querySelectorAll('form[action="/services/timecontrol-new/"]');
		const grids = root.querySelectorAll('.timecontrol_rs_table__wrapper');
		if (forms.length !== 1 || grids.length > 1) return null;
		const form = forms[0], grid = grids[0];
		const field = name => form.querySelector('input[name="' + name + '"]')?.getAttribute('value');
		const users = Array.from(form.querySelectorAll('input[name="user_id[]"][checked]'));
		if (field('date_from') !== from.split('-').reverse().join('.') || field('date_to') !== date || field('task_id')?.trim() ||
			!users.length || users.some(input => input.getAttribute('value') !== userId) ||
			form.querySelector('input[checked]:not([name="user_id[]"]):not([name="period"])')) return null;
		// For an empty day the portal renders only the full filter in the
		// completed work area. Never infer zero from an arbitrary missing grid.
		if (!grid) {
			if (days !== 1) return null;
			const area = form.parentElement;
			if (!area?.matches('.page__workarea-content') || area.children.length !== 1 ||
				!area.nextElementSibling?.matches('.page__sidebar') || form.getAttribute('method')?.toLowerCase() !== 'get' ||
				!form.querySelector('select[name="period"]') || field('task_id') !== '' ||
				!form.querySelector('.task_departments input[name="user_id[]"][checked]') ||
				!form.querySelector('.task_groups input[name="group[]"]') ||
				!form.querySelector('input[type="submit"] + a.submit')) return null;
			return [];
		}
		const totals = grid.querySelector('.timecontrol_rs_table_1')?.children;
		const daily = grid.querySelector('.timecontrol_rs_table_2')?.children;
		if (!totals || totals.length < 2 || totals.length !== daily?.length || !totals[0].matches('.main-grid-row-head') ||
			!daily[0].matches('.main-grid-row-head') || daily[0].children.length !== days) return null;
		for (let i=0;i<days;i++) {
			if (daily[0].children[i].textContent.trim() !== addDays(from,i).split('-').reverse().join('.')) return null;
		}
		const duration = cell => {
			const text = cell.textContent.trim();
			if (text === '—') return 0;
			const match = /^(\d{1,4})\s*:\s*([0-5]\d)$/.exec(text);
			return match ? (Number(match[1]) * 60 + Number(match[2])) * 60 : NaN;
		};
		let total = 0, sum = 0, columns;
		const sums = Array(days).fill(0);
		const tasks = [], ids = new Set();
		for (let i = 1; i < totals.length; i++) {
			const row = totals[i], day = daily[i], cells = row.children;
			const kind = i === 1 ? '.user_row' : '.userTaskList';
			if (!row.matches(kind) || !day.matches(kind) || cells.length !== 4 || day.children.length !== days) return null;
			const seconds = duration(cells[3]);
			const values = Array.from(day.children,duration);
			if (seconds !== values.reduce((a,b)=>a+b,0)) return null;
			if (i === 1) {
				if (cells[1].querySelector('a')?.getAttribute('href') !== '/company/personal/user/' + userId + '/') return null;
				total = seconds;
				columns = values;
				continue;
			}
			const link = cells[2].querySelector('a');
			const match = /^\/workgroups\/group\/(\d*)\/tasks\/task\/view\/([1-9]\d*)\/?$/.exec(link?.getAttribute('href'));
			if (!match || ids.has(match[2]) || !Number.isSafeInteger(Number(match[2]))) return null;
			const groupId = match[1] || '0', taskId = match[2];
			if (cells[0].querySelector('a')?.getAttribute('href') !== '/workgroups/group/' + match[1] + '/tasks/') return null;
			ids.add(taskId);
			values.forEach((value,index)=>{ sums[index]+=value; });
			if (wholePeriod || days === 1 || day.children[days-1].textContent.trim() !== '—') {
				const task = { taskId, groupId, seconds:wholePeriod ? seconds : values[days-1], title:link.textContent.replace(/\s+/g,' ').trim().slice(0,1000) };
				if (wholePeriod) task.dailySeconds = values.map((value,index) => day.children[index].textContent.trim() === '—' ? null : value);
				tasks.push(task);
			}
			sum += seconds;
		}
		if (!ids.size || sum !== total || sums.some((value,index)=>value!==columns[index])) return null;
		if (!tasks.length && (!total || daily[1].children[days-1].textContent.trim() !== '—')) return null;
		return tasks;
	}

	function matchesPeriodEntries(tasks, data, from, to) {
		const dates = Array.from({length:countRangeDays(from,to)}, (_,i) => addDays(from,i));
		const byTask = new Map(tasks.map(task => [task.taskId, new Map()]));
		for (const item of data.items) {
			const days = byTask.get(item.taskId);
			if (!days || item.dateKey < from || item.dateKey > to) return false;
			days.set(item.dateKey, (days.get(item.dateKey) || 0) + item.seconds);
		}
		return tasks.every(task => {
			const days = byTask.get(task.taskId);
			return task.dailySeconds.length === dates.length && task.dailySeconds.every((seconds,i) => {
				const actual = days.get(dates[i]);
				return seconds === null ? actual === undefined : Math.abs(actual - seconds) < 60;
			});
		});
	}

	function aggregateElapsedItems(items = []) {
		const normalized = items.map(normalizeElapsedItem);
		const days = new Map();
		const tasks = new Map();
		let totalSeconds = 0;
		for (const item of normalized) {
			totalSeconds += item.seconds;
			const dayKey = item.dateKey || 'unknown';
			const day = days.get(dayKey) || { dateKey: dayKey, seconds: 0, entries: 0 };
			day.seconds += item.seconds;
			day.entries += 1;
			days.set(dayKey, day);
			const taskKey = item.taskId || 'unknown';
			const task = tasks.get(taskKey) || { taskId: taskKey, seconds: 0, entries: 0, entryIds: [], lastTrackedAt: '', recordedEntries: [] };
			task.seconds += item.seconds;
			task.entries += 1;
			if (item.id) task.entryIds.push(item.id);
			if (item.id) task.recordedEntries.push({ id: item.id, recordedAt: item.recordedAt, contactCutoffAt: item.contactCutoffAt });
			if (item.createdAt && compareElapsedDates(item.createdAt, task.lastTrackedAt) > 0) task.lastTrackedAt = item.createdAt;
			tasks.set(taskKey, task);
		}
		normalized.sort((a, b) => compareElapsedDates(b.createdAt, a.createdAt) || String(b.id || '').localeCompare(String(a.id || '')));
		return {
			items: normalized,
			totalSeconds,
			entryCount: normalized.length,
			taskCount: Array.from(tasks.keys()).filter(key => key !== 'unknown').length,
			days: Array.from(days.values()).sort((a, b) => b.dateKey.localeCompare(a.dateKey)),
			tasks: Array.from(tasks.values()).sort((a, b) => b.seconds - a.seconds || b.entries - a.entries)
		};
	}

	// Inputs are already validated, normalized aggregates. Replace only accepted
	// tasks; unchanged records retain their identity and are not parsed/sorted again.
	function replaceElapsedTasks(previous, replacement, taskIds) {
		previous ||= {};
		replacement ||= {};
		const accepted = new Set(Array.from(taskIds || [], String));
		const days = new Map((previous.days || []).map(day => [day.dateKey, { ...day }]));
		const tasks = new Map((previous.tasks || []).filter(task => !accepted.has(task.taskId)).map(task => [task.taskId, task]));
		let totalSeconds = previous.totalSeconds || 0;
		const adjust = (entry, direction) => {
			const key = entry.dateKey || 'unknown';
			const day = days.get(key) || { dateKey:key, seconds:0, entries:0 };
			day.seconds += direction * entry.seconds;
			day.entries += direction;
			totalSeconds += direction * entry.seconds;
			if (day.entries) days.set(key, day); else days.delete(key);
		};
		const kept = (previous.items || []).filter(entry => {
			if (!accepted.has(entry.taskId)) return true;
			adjust(entry, -1); return false;
		});
		const added = (replacement.items || []).filter(entry => accepted.has(entry.taskId));
		added.forEach(entry => adjust(entry, 1));
		for (const task of replacement.tasks || []) if (accepted.has(task.taskId)) tasks.set(task.taskId, task);
		const compare = (a,b) => compareElapsedDates(b.createdAt, a.createdAt) || String(b.id || '').localeCompare(String(a.id || ''));
		const items = [];
		let left = 0, right = 0;
		while (left < kept.length && right < added.length) items.push(compare(kept[left], added[right]) <= 0 ? kept[left++] : added[right++]);
		while (left < kept.length) items.push(kept[left++]);
		while (right < added.length) items.push(added[right++]);
		return {
			items, totalSeconds, entryCount:items.length,
			taskCount:Array.from(tasks.keys()).filter(key => key !== 'unknown').length,
			days:Array.from(days.values()).sort((a,b) => b.dateKey.localeCompare(a.dateKey)),
			tasks:Array.from(tasks.values()).sort((a,b) => b.seconds - a.seconds || b.entries - a.entries)
		};
	}

	function normalizeContactTaskId(value) {
		const raw = String(value ?? '').trim();
		return /^\d+$/.test(raw) ? raw.replace(/^0+/, '') : '';
	}

	function normalizeVisitedTask(task = {}) {
		const taskId = normalizeContactTaskId(task.taskId ?? task.id);
		const dialogId = String(task.dialogId || '').trim();
		// Time can only be written to a Bitrix task. Legacy dialog-only activity
		// is discarded here so ordinary chats never enter activity or history.
		if (!taskId) return null;
		const visitedAt = Math.max(0, Number(task.visitedAt) || 0);
		const firstVisitedAt = Math.max(0, Number(task.firstVisitedAt) || visitedAt);
		const activeSeconds = Math.max(0, Number(task.activeSeconds) || 0);
		const explicitVisits = task.visits != null ? Math.max(0, Number(task.visits) || 0) : null;
		const visits = explicitVisits != null ? explicitVisits : 0;
		const legacyQualifiedAt = 0; // Elapsed reading time is not evidence of work.
		return {
			taskId,
			activityId: `task:${taskId}`,
			kind: 'task',
			title: String(task.title || '').replace(/\s+/g, ' ').trim(),
			dialogId,
			visitedAt,
			firstVisitedAt,
			lastAccountedAt: Math.max(0, Number(task.lastAccountedAt) || visitedAt),
			activeSeconds,
			accountedActiveSeconds: Math.max(0, Number(task.accountedActiveSeconds) || 0),
			sessionActive: task.sessionActive === true,
			sessionQualified: task.sessionQualified === true,
			sessionStartedActiveSeconds: Math.max(0, Number(task.sessionStartedActiveSeconds) || 0),
			lastQualifiedAt: Math.max(0, Number(task.lastQualifiedAt) || legacyQualifiedAt),
			lastQualificationReason: String(task.lastQualificationReason || ''),
			accountedAt: Math.max(0, Number(task.accountedAt) || 0),
			accountedVisits: Math.max(0, Number(task.accountedVisits) || 0),
			accountedEntries: Array.isArray(task.accountedEntries) ? task.accountedEntries.filter(entry => /^[1-9]\d*$/.test(String(entry?.id || '')) && Number(entry.cutoffAt) > 0).map(entry => ({ id: String(entry.id), cutoffAt: Number(entry.cutoffAt) })) : [],
			contactEvents: Array.isArray(task.contactEvents) ? task.contactEvents.filter(event => event && typeof event.id === 'string' && Number.isFinite(Number(event.at))).map(event => ({ id: event.id, at: Number(event.at), reason: String(event.reason || ''), ...(Number(event.sessionStartedAt) > 0 ? { sessionStartedAt: Number(event.sessionStartedAt) } : {}) })) : [],
			contactBaseVisits: Math.max(0, Number(task.contactBaseVisits) || 0),
			contactBaseQualifiedAt: Math.max(0, Number(task.contactBaseQualifiedAt) || 0),
			visits
		};
	}

	function mergeVisitedTasks(items = [], next = null, limit = Infinity) {
		const byActivity = new Map();
		for (const raw of [...(Array.isArray(items) ? items : []), ...(next ? [next] : [])]) {
			const task = normalizeVisitedTask(raw);
			if (!task) continue;
			const previous = byActivity.get(task.activityId);
			if (!previous) {
				byActivity.set(task.activityId, task);
				continue;
			}
			const newest = task.visitedAt >= previous.visitedAt ? task : previous;
			byActivity.set(task.activityId, {
				...newest,
				title: newest.title || previous.title || task.title,
				dialogId: newest.dialogId || previous.dialogId || task.dialogId,
				firstVisitedAt: Math.min(previous.firstVisitedAt || previous.visitedAt, task.firstVisitedAt || task.visitedAt),
				lastAccountedAt: Math.max(previous.lastAccountedAt || 0, task.lastAccountedAt || 0),
				activeSeconds: Math.max(previous.activeSeconds || 0, task.activeSeconds || 0),
				accountedActiveSeconds: Math.max(previous.accountedActiveSeconds || 0, task.accountedActiveSeconds || 0),
				sessionActive: newest.sessionActive === true,
				accountedAt: Math.max(previous.accountedAt || 0, task.accountedAt || 0),
				accountedVisits: Math.max(previous.accountedVisits, task.accountedVisits),
				accountedEntries: Array.from(new Map([...previous.accountedEntries, ...task.accountedEntries].map(entry => [entry.id, entry])).values()),
				contactEvents: Array.from(new Map([...previous.contactEvents, ...task.contactEvents].map(event => [event.id, event])).values()),
				contactBaseVisits: Math.max(previous.contactBaseVisits, task.contactBaseVisits),
				contactBaseQualifiedAt: Math.max(previous.contactBaseQualifiedAt, task.contactBaseQualifiedAt),
				visits: raw === next ? previous.visits + Math.max(1, task.visits) : Math.max(previous.visits, task.visits),
				lastQualifiedAt: Math.max(previous.lastQualifiedAt || 0, task.lastQualifiedAt || 0),
				lastQualificationReason: newest.lastQualificationReason || previous.lastQualificationReason || task.lastQualificationReason,
				sessionQualified: newest.sessionQualified === true,
				sessionStartedActiveSeconds: Math.max(0, Number(newest.sessionStartedActiveSeconds) || 0)
			});
		}
		return Array.from(byActivity.values())
			.sort((a, b) => b.visitedAt - a.visitedAt || a.activityId.localeCompare(b.activityId))
			.slice(0, Math.max(1, Number(limit) || Infinity));
	}

	// Qualified events and their count are committed in the same daily ledger
	// record. Replaying an unacknowledged outbox event is therefore harmless.
	function applyQualifiedContact(items = [], event = {}) {
		const merged = mergeVisitedTasks(items);
		const task = normalizeVisitedTask({ ...event, visitedAt: event.qualifiedAt, visits: 0 });
		if (!task || !event.eventId || event.reason === 'duration' || !(Number(event.qualifiedAt) > 0)) return merged;
		const previous = merged.find(item => item.taskId === task.taskId);
		if (previous?.contactEvents.some(item => item.id === event.eventId)) return merged;
		const passiveLegacy = previous?.lastQualificationReason === 'duration' && !previous.contactEvents.length;
		const baseVisits = previous?.contactEvents.length ? previous.contactBaseVisits : passiveLegacy ? 0 : previous?.visits || 0;
		const baseAt = previous?.contactEvents.length ? previous.contactBaseQualifiedAt : passiveLegacy ? 0 : previous?.lastQualifiedAt || 0;
		const events = [...(previous?.contactEvents || []), { id: String(event.eventId), at: Number(event.qualifiedAt), reason: String(event.reason || 'message'), ...(Number(event.sessionStartedAt) > 0 ? { sessionStartedAt: Number(event.sessionStartedAt) } : {}) }]
			.sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
		let visits = baseVisits, lastAt = 0, lastReason = '';
		for (const item of events) {
			if (item.reason === 'duration') continue;
			if (baseAt && Math.abs(item.at - baseAt) < DEFAULT_TOUCH_DEDUPE_MS) continue;
			if (lastAt && item.at - lastAt < DEFAULT_TOUCH_DEDUPE_MS) continue;
			visits++; lastAt = item.at; lastReason = item.reason;
		}
		const updated = { ...(previous || task), title: task.title || previous?.title || '', dialogId: task.dialogId || previous?.dialogId || '',
			visitedAt: Math.max(previous?.visitedAt || 0, task.visitedAt), firstVisitedAt: Math.min(previous?.firstVisitedAt || task.visitedAt, task.visitedAt),
			lastQualifiedAt: Math.max(baseAt, lastAt), lastQualificationReason: lastAt >= baseAt ? lastReason : previous?.lastQualificationReason || '',
			sessionActive: false, sessionQualified: true, visits, contactEvents: events, contactBaseVisits: baseVisits, contactBaseQualifiedAt: baseAt };
		return mergeVisitedTasks([...merged.filter(item => item.taskId !== task.taskId), updated]);
	}

	function accountActiveActivity(items, now, idleCapSeconds = DEFAULT_IDLE_CAP_SECONDS, activityId = '') {
		const active = activityId
			? items.find(item => item.activityId === activityId && item.sessionActive)
			: items.find(item => item.sessionActive);
		if (!active) return;
		const from = Math.max(active.visitedAt || 0, active.lastAccountedAt || 0);
		const elapsed = Math.max(0, (now - from) / 1000);
		if (elapsed > 0) active.activeSeconds += Math.min(elapsed, Math.max(1, Number(idleCapSeconds) || DEFAULT_IDLE_CAP_SECONDS));
		active.activeSeconds = Math.max(0, active.activeSeconds);
		active.lastAccountedAt = Math.max(active.lastAccountedAt || 0, now);
		active.visitedAt = Math.max(active.visitedAt || 0, now);
	}

	function qualifyActiveSession() {
		// Kept for session accounting callers; only explicit work events qualify.
	}

	function beginActivitySession(items = [], next = null, options = {}) {
		const activity = normalizeVisitedTask({ ...(next || {}), visits: Math.max(0, Number(next?.visits) || 0) });
		if (!activity) return mergeVisitedTasks(items, null, options.limit);
		const now = activity.visitedAt || Date.now();
		const limit = Math.max(1, Number(options.limit) || Infinity);
		const merged = mergeVisitedTasks(items, null, limit);
		let previous = merged.find(item => item.activityId === activity.activityId) || null;
		const duplicate = !!previous && previous.sessionActive && now >= previous.visitedAt &&
			now - previous.visitedAt < Math.max(0, Number(options.dedupeMs) || DEFAULT_TOUCH_DEDUPE_MS);
		if (duplicate) {
			accountActiveActivity(merged, now, options.idleCapSeconds, activity.activityId);
			qualifyActiveSession(merged, now, options.qualificationSeconds);
			return merged.map(item => item.activityId === activity.activityId ? {
				...item,
				title: activity.title || item.title,
				dialogId: activity.dialogId || item.dialogId,
				lastAccountedAt: Math.max(item.lastAccountedAt || 0, now)
			} : item);
		}
		accountActiveActivity(merged, now, options.idleCapSeconds);
		qualifyActiveSession(merged, now, options.qualificationSeconds);
		merged.forEach(item => { item.sessionActive = false; });
		previous = merged.find(item => item.activityId === activity.activityId) || null;
		const updated = previous ? {
			...previous,
			title: activity.title || previous.title,
			dialogId: activity.dialogId || previous.dialogId,
			firstVisitedAt: Math.min(previous.firstVisitedAt || previous.visitedAt, activity.firstVisitedAt || now),
			visitedAt: Math.max(previous.visitedAt || 0, now),
			lastAccountedAt: now,
			sessionActive: true,
			sessionQualified: false,
			sessionStartedActiveSeconds: Math.max(0, Number(previous.activeSeconds) || 0)
		} : {
			...activity,
			visitedAt: now,
			firstVisitedAt: now,
			lastAccountedAt: now,
			sessionActive: true,
			sessionQualified: false,
			sessionStartedActiveSeconds: Math.max(0, Number(activity.activeSeconds) || 0),
			visits: 0
		};
		const result = previous
			? merged.map(item => item.activityId === updated.activityId ? updated : item)
			: [...merged, updated];
		return result
			.sort((a, b) => b.visitedAt - a.visitedAt || a.activityId.localeCompare(b.activityId))
			.slice(0, limit);
	}

	function qualifyActivityTouch(items = [], next = null, options = {}) {
		const activity = normalizeVisitedTask({ ...(next || {}), visits: 0 });
		if (!activity) return mergeVisitedTasks(items, null, options.limit);
		const now = activity.visitedAt || Date.now();
		let merged = beginActivitySession(items, activity, options);
		const dedupeMs = Math.max(0, Number(options.dedupeMs) || DEFAULT_TOUCH_DEDUPE_MS);
		return merged.map(item => {
			if (item.activityId !== activity.activityId) return item;
			if (item.lastQualifiedAt && now >= item.lastQualifiedAt && now - item.lastQualifiedAt < dedupeMs) return item;
			return {
				...item,
				title: activity.title || item.title,
				dialogId: activity.dialogId || item.dialogId,
				visitedAt: Math.max(item.visitedAt || 0, now),
				visits: Math.max(0, Number(item.visits) || 0) + 1,
				sessionQualified: true,
				lastQualifiedAt: now,
				lastQualificationReason: String(options.reason || 'message')
			};
		});
	}

	function recordActivityTouch(items = [], next = null, options = {}) {
		if (options.qualify === false) return beginActivitySession(items, next, options);
		return qualifyActivityTouch(items, next, { ...options, reason: options.reason || 'explicit' });
	}

	function closeActivitySession(items = [], now = Date.now(), options = {}) {
		const merged = mergeVisitedTasks(items, null, options.limit);
		accountActiveActivity(merged, Math.max(0, Number(now) || Date.now()), options.idleCapSeconds);
		qualifyActiveSession(merged, Math.max(0, Number(now) || Date.now()), options.qualificationSeconds);
		merged.forEach(item => { item.sessionActive = false; });
		return merged.sort((a, b) => b.visitedAt - a.visitedAt || a.activityId.localeCompare(b.activityId));
	}

	function syncActivitySession(items = [], activityId = '', now = Date.now(), options = {}) {
		const id = String(activityId || '');
		const merged = mergeVisitedTasks(items, null, options.limit);
		const at = Math.max(0, Number(now) || Date.now());
		accountActiveActivity(merged, at, options.idleCapSeconds, id);
		qualifyActiveSession(merged, at, options.qualificationSeconds);
		return merged.sort((a, b) => b.visitedAt - a.visitedAt || a.activityId.localeCompare(b.activityId));
	}

	function countPendingContacts(task, cutoffAt = task.accountedAt || 0) {
		if (!task.contactEvents.length) {
			if (task.lastQualificationReason === 'duration' || !task.lastQualifiedAt || task.lastQualifiedAt <= cutoffAt) return 0;
			return Math.max(0, task.visits - task.accountedVisits);
		}
		const baseAt = task.contactBaseQualifiedAt;
		let pending = baseAt > cutoffAt ? Math.max(0, task.contactBaseVisits - task.accountedVisits) : 0;
		let lastAt = 0;
		for (const event of [...task.contactEvents].sort((a, b) => a.at - b.at || a.id.localeCompare(b.id))) {
			// A covered old session is not a new touch and must not suppress an
			// actual message sent just after its delayed duration qualification.
			const coveredSession = event.reason === 'duration';
			if (coveredSession) continue;
			if (baseAt && Math.abs(event.at - baseAt) < DEFAULT_TOUCH_DEDUPE_MS) continue;
			if (lastAt && event.at - lastAt < DEFAULT_TOUCH_DEDUPE_MS) continue;
			lastAt = event.at;
			if (event.at > cutoffAt) pending++;
		}
		return pending;
	}

	function markActivityAccounted(items = [], activityId = '', accountedAt = Date.now(), options = {}) {
		const taskId = /^task:\d+$/.test(String(activityId || '')) ? normalizeContactTaskId(String(activityId).slice(5)) : '';
		const id = taskId ? `task:${taskId}` : '';
		const at = Math.max(0, Number(accountedAt) || Date.now());
		const merged = mergeVisitedTasks(items);
		if (!merged.some(item => item.activityId === id) && /^task:\d+$/.test(id)) {
			// The qualified contact may still be in the durable outbox at ACK time.
			// Keep its cutoff even when there is no visible visit row yet.
			merged.push(normalizeVisitedTask({ taskId: id.slice(5), visitedAt: at, visits: 0 }));
		}
		const itemId = /^[1-9]\d*$/.test(String(options.itemId || '')) ? String(options.itemId) : '';
		return merged.map(item => {
			if (item.activityId !== id) return item;
			const cutoffAt = itemId ? item.accountedEntries.find(entry => entry.id === itemId)?.cutoffAt || at : at;
			return {
			...item,
			accountedAt: Math.max(item.accountedAt || 0, cutoffAt),
			accountedVisits: Math.max(item.accountedVisits, item.visits - countPendingContacts(item, cutoffAt)),
			accountedEntries: itemId && !item.accountedEntries.some(entry => entry.id === itemId)
				? [...item.accountedEntries, { id: itemId, cutoffAt }] : item.accountedEntries,
			accountedActiveSeconds: Math.max(item.accountedActiveSeconds || 0, item.activeSeconds || 0)
			};
		});
	}

	function selectUntrackedVisits(visits = [], trackedTasks = [], { localReceipts = [] } = {}) {
		const trackedById = new Map((Array.isArray(trackedTasks) ? trackedTasks : [])
			.map(task => [normalizeContactTaskId(task?.taskId), task])
			.filter(([taskId]) => taskId));
		return mergeVisitedTasks(visits).map(task => {
			const tracked = trackedById.get(task.taskId);
			const localEntries = new Map(task.accountedEntries.map(entry => [entry.id, entry.cutoffAt]));
			for (const entry of localReceipts) if (normalizeContactTaskId(entry.taskId) === task.taskId && !localEntries.has(String(entry.id))) localEntries.set(String(entry.id), Number(entry.cutoffAt) || 0);
			let cutoffAt = task.accountedAt;
			// A confirmed local ACK remains authoritative while the refreshed journal
			// has not exposed its entry yet (or bookkeeping waits on another frame).
			for (const cutoff of localEntries.values()) cutoffAt = Math.max(cutoffAt, cutoff);
			for (const entry of tracked?.recordedEntries || []) {
				cutoffAt = Math.max(cutoffAt, localEntries.get(String(entry.id)) || Number(entry.contactCutoffAt) || Number(entry.recordedAt) || 0);
			}
			return { ...task, pendingContacts: countPendingContacts(task, cutoffAt), trackedSeconds: Math.max(0, Number(tracked?.seconds) || 0), trackedEntries: Math.max(0, Number(tracked?.entries) || 0), contactCutoffAt: cutoffAt };
		}).filter(task => task.pendingContacts > 0).sort((a, b) =>
			b.pendingContacts - a.pendingContacts ||
			(Number(b.lastQualifiedAt) || Number(b.visitedAt) || 0) - (Number(a.lastQualifiedAt) || Number(a.visitedAt) || 0) ||
			String(a.taskId).localeCompare(String(b.taskId), 'en', {numeric:true}));
	}

	function formatDurationCompact(seconds) {
		const totalMinutes = Math.max(0, Math.round((Number(seconds) || 0) / 60));
		return `${Math.floor(totalMinutes / 60)}:${pad2(totalMinutes % 60)}`;
	}

	function formatDuration(seconds) {
		const totalMinutes = Math.max(0, Math.round((Number(seconds) || 0) / 60));
		const hours = Math.floor(totalMinutes / 60);
		const minutes = totalMinutes % 60;
		if (!hours) return `${minutes} мин`;
		return minutes ? `${hours} ч ${minutes} мин` : `${hours} ч`;
	}

	function normalizeManualDuration(hours, minutes) {
		const rawHours = String(hours ?? '').trim();
		const rawMinutes = String(minutes ?? '').trim();
		if (!/^\d+$/.test(rawHours || '0') || !/^\d+$/.test(rawMinutes || '0')) {
			throw new RangeError('Укажите часы и минуты целыми числами');
		}
		const normalizedHours = Number(rawHours || 0);
		const normalizedMinutes = Number(rawMinutes || 0);
		if (normalizedMinutes > 59) throw new RangeError('Минуты должны быть от 0 до 59');
		const seconds = normalizedHours * 3600 + normalizedMinutes * 60;
		if (seconds < 60) throw new RangeError('Укажите хотя бы одну минуту');
		if (seconds > 24 * 3600) throw new RangeError('За один раз можно добавить не больше 24 часов');
		return { hours: normalizedHours, minutes: normalizedMinutes, seconds };
	}

	function formatPortalOffset(offsetMinutes) {
		const offset = Number(offsetMinutes);
		if (!Number.isFinite(offset)) return '';
		const absolute = Math.abs(Math.round(offset));
		return `${offset < 0 ? '-' : '+'}${pad2(Math.floor(absolute / 60))}:${pad2(absolute % 60)}`;
	}

	function buildElapsedWriteFields({ seconds, dateKey, offsetMinutes, timeZone, commentText = '', allowSubMinute = false } = {}) {
		const normalizedSeconds = Math.floor(Number(seconds) || 0);
		if (normalizedSeconds < (allowSubMinute ? 1 : 60)) throw new RangeError(allowSubMinute ? 'Нет прошедшего времени' : 'Укажите хотя бы одну минуту');
		if (normalizedSeconds > 24 * 3600) throw new RangeError('За один раз можно добавить не больше 24 часов');
		const normalizedDate = String(dateKey || '').trim();
		if (!parseDateKey(normalizedDate)) throw new RangeError('Выберите корректную дату');
		// Noon is intentional: it is safely inside the selected portal day even when
		// the browser and portal use different time zones.
		return {
			SECONDS: normalizedSeconds,
			COMMENT_TEXT: String(commentText || ''),
			CREATED_DATE: calendarDayBoundary(normalizedDate, { utcOffsetMinutes:offsetMinutes, timeZone }, 12)
		};
	}

	function segmentTimerByPortalDay({ startedAt, stoppedAt, seconds, utcOffsetMinutes, timeZone } = {}) {
		const start = Number(startedAt), stop = Number(stoppedAt);
		if (!Number.isFinite(start) || !Number.isFinite(stop) || stop <= start) return [];
		const total = Math.max(0, Math.floor(seconds == null ? (stop - start) / 1000 : Number(seconds) || 0));
		if (!Number.isFinite(total) || !total) return [];
		const offset = Number.isFinite(Number(utcOffsetMinutes)) && utcOffsetMinutes != null ? Number(utcOffsetMinutes) : -new Date(start).getTimezoneOffset();
		const segments = []; let cursor = start, assigned = 0;
		while (cursor < stop) {
			const zone = { utcOffsetMinutes:offset, timeZone };
			const dateKey = calendarDateKey(cursor, zone);
			const midnight = Date.parse(calendarDayBoundary(addDays(dateKey, 1), zone));
			const end = Math.min(stop, midnight);
			const cumulative = end === stop ? total : Math.min(total, Math.floor((end - start) / 1000));
			// Fall-back days can contain 25 hours; each native ADD is capped at 24.
			for (let remaining = cumulative - assigned; remaining > 0; remaining -= 86400) segments.push({ dateKey, seconds:Math.min(86400, remaining) });
			assigned = cumulative; cursor = end;
		}
		return segments;
	}

	async function loadElapsedItems({
		callPage,
		callPages,
		taskIds = [],
		from,
		to,
		userId,
		utcOffsetMinutes,
		timeZone,
		pageSize = DEFAULT_PAGE_SIZE,
		batchSize = 50,
		maxPages = DEFAULT_MAX_PAGES,
		maxRangeDays = 366
	} = {}) {
		if (typeof callPages !== 'function' && typeof callPage !== 'function') throw new TypeError('callPages or callPage is required');
		const range = normalizeRange(from, to);
		if (countRangeDays(range.from, range.to) > Math.max(1, Number(maxRangeDays) || 366)) {
			throw new RangeError(`Выберите период не больше ${Math.max(1, Number(maxRangeDays) || 366)} дней`);
		}
		const requestedTaskIds = Array.from(new Set((Array.isArray(taskIds) ? taskIds : [])
			.map(value => String(value || '').trim())
			.filter(value => /^\d+$/.test(value))));
		if (!requestedTaskIds.length) {
			return { ...aggregateElapsedItems([]), range, pages: 0, totalAvailable: 0 };
		}
		const safePageSize = Math.min(DEFAULT_PAGE_SIZE, Math.max(1, Number(pageSize) || DEFAULT_PAGE_SIZE));
		const safeMaxPages = Math.max(1, Number(maxPages) || DEFAULT_MAX_PAGES);
		const collected = [];
		const seen = new Set();
		const totals = new Map();
		let pages = 0;
		let queue = requestedTaskIds.map(taskId => ({ taskId, page: 1 }));
		const runPages = async (paramsList, jobs) => {
			if (typeof callPages === 'function') return callPages(paramsList, jobs);
			return Promise.all(paramsList.map((params, index) => callPage(params, jobs[index])));
		};
		while (queue.length) {
			const wave = queue.splice(0, typeof callPages === 'function' ? Math.min(150, Math.max(1, Number(batchSize) || 50)) : 50);
			const paramsList = wave.map(job => buildElapsedRequestParams({
				taskId: job.taskId,
				...range,
				userId,
				utcOffsetMinutes,
				timeZone,
				page: job.page,
				pageSize: safePageSize
			}));
			const responses = await runPages(paramsList, wave);
			if (!Array.isArray(responses) || responses.length !== wave.length) {
				throw new Error('Bitrix24 вернул неполный пакет записей времени');
			}
			const nextWave = [];
			responses.forEach((response, index) => {
				const job = wave[index];
				if (response == null) throw new Error(`Bitrix24 не вернул записи времени задачи #${job.taskId}`);
				const payload = response?.data ?? response;
				if (!Array.isArray(payload) && !Array.isArray(payload?.result) && !Array.isArray(payload?.items)) {
					throw Object.assign(new Error(`Bitrix24 вернул некорректный список времени задачи #${job.taskId}`), { code: 'TIME_RESPONSE_INVALID' });
				}
				const batch = extractElapsedItems(payload);
				const expectedTotal = Number.isFinite(Number(response?.total)) && Number(response.total) >= 0
					? Number(response.total)
					: null;
				if (job.page === 1) totals.set(job.taskId, expectedTotal);
				let newItems = 0;
				for (const raw of batch) {
					const item = normalizeElapsedItem(raw, { utcOffsetMinutes, timeZone });
					const amount = raw?.SECONDS ?? raw?.seconds ?? raw?.MINUTES ?? raw?.minutes;
					if ((/^\d+$/.test(String(userId || '')) && !/^[1-9]\d*$/.test(item.userId)) ||
						!item.dateKey || amount == null || String(amount).trim() === '' || !Number.isFinite(Number(amount)) || Number(amount) < 0) {
						throw Object.assign(new Error(`Bitrix24 вернул неполную запись времени задачи #${job.taskId}`), { code: 'TIME_RESPONSE_INVALID' });
					}
					if (!item.taskId) item.taskId = job.taskId;
					const identity = item.id
						? `${job.taskId}:${item.id}`
						: `${job.taskId}:${item.userId}:${item.createdAt}:${item.seconds}`;
					if (seen.has(identity)) continue;
					seen.add(identity);
					newItems++;
					collected.push(item);
				}
				pages += 1;
				const explicitNext = response?.next != null && response.next !== false;
				const totalHasMore = expectedTotal != null && job.page * safePageSize < expectedTotal;
				const fullPageMayHaveMore = batch.length >= safePageSize;
				const hasMore = explicitNext || totalHasMore || fullPageMayHaveMore;
				if (job.page > 1 && batch.length && newItems === 0 && hasMore) throw new Error(`Bitrix24 повторил страницу записей времени задачи #${job.taskId}`);
				if (!hasMore) return;
				if (job.page >= safeMaxPages) throw new Error(`Слишком много записей времени в задаче #${job.taskId}: уточните даты`);
				nextWave.push({ taskId: job.taskId, page: job.page + 1 });
			});
			queue.push(...nextWave);
		}
		const requestedUserId = /^\d+$/.test(String(userId || '')) ? String(userId) : '';
		const requestedTaskIdSet = new Set(requestedTaskIds);
		const inRange = collected.filter(item =>
			requestedTaskIdSet.has(item.taskId) &&
			item.dateKey && item.dateKey >= range.from && item.dateKey <= range.to &&
			(!requestedUserId || item.userId === requestedUserId)
		);
		const knownTotals = Array.from(totals.values());
		const totalAvailable = knownTotals.every(value => value != null)
			? knownTotals.reduce((sum, value) => sum + value, 0)
			: null;
		return { ...aggregateElapsedItems(inRange), range, pages, totalAvailable };
	}

	// tasks/classes/general/elapseditem.php has an explicit taskId === 0 global
	// branch (observed in 23.675.0). Empty responses need independent evidence:
	// older portals can silently interpret the sentinel as an ordinary task ID.
	function isElapsedAccessError(error) {
		const detail = `${error?.code || ''} ${error?.message || ''} ${error?.description || ''}`;
		return /access.?denied|not.?found|not.?allowed|(?:^|\W)0x(?:000001|000004|100002)(?:\W|$)/i.test(detail);
	}
	function isTaskNotAccessibleError(error) {
		// This task-level exception is distinct from an inaccessible time entry
		// (ITEM_NOT_FOUND_OR_NOT_ACCESSIBLE) or a generic journal permission error.
		const code = String(error?.code || '');
		return /^(?:ERROR_CORE|TASK_NOT_FOUND_OR_NOT_ACCESSIBLE)$/i.test(code) &&
			/(?:^|[^A-Z0-9_])TASK_NOT_FOUND_OR_NOT_ACCESSIBLE(?:$|[^A-Z0-9_])/i.test(`${code} ${error?.description || ''} ${error?.message || ''}`);
	}
	function describeElapsedError(error) {
		const clean = value => String(value || '').replace(/https?:\/\/\S+/gi,'[URL]').replace(/\b(auth|access_token|refresh_token|authorization|client_secret)\s*[:=]\s*\S+/gi,'$1=[hidden]').replace(/[\u0000-\u001f]/g,' ').slice(0,300);
		const code = clean(error?.code || 'REST_ERROR');
		const serverMessage = clean(error?.description || error?.message || error?.unavailable || '');
		const combined = `${code} ${serverMessage}`;
		let reason = 'unknown', message = 'Bitrix24 не вернул записи времени. Причина не уточнена.';
		if (/0x000100|INVALID.*PARAM/i.test(combined)) { reason='parameters'; message='Bitrix24 отклонил параметры запроса времени.'; }
		else if (/0x000001|not.?found|не найден/i.test(combined)) { reason='not-found-or-inaccessible'; message='Bitrix24 не находит задачу или не разрешает её просмотр.'; }
		else if (/access.?denied|not.?allowed|0x100002|0x000004|доступ.*запрещ|нет доступа/i.test(combined)) { reason='access-denied'; message='Bitrix24 не разрешает читать время этой задачи.'; }
		else if (/TIMEOUT|NETWORK|CONNECTION/i.test(combined)) { reason='connection'; message='Не удалось дождаться ответа Bitrix24.'; }
		return {code,serverMessage,reason,message,confirmed:error?.elapsedIndividualConfirmed === true};
	}
	async function loadGlobalElapsedItems({ callPage, from, to, userId, utcOffsetMinutes, timeZone, knownItems = [], probeTaskId = '', probeTaskIds = [], supported = false, isCurrent = () => true, maxPages = 2000 } = {}) {
		if (typeof callPage !== 'function') throw new TypeError('callPage is required');
		if (!/^[1-9]\d*$/.test(String(userId || ''))) throw new TypeError('Current user ID is required');
		const range = normalizeRange(from, to);
		if (countRangeDays(range.from, range.to) > 366) throw new RangeError('Выберите период не больше 366 дней');
		const select = ['ID','TASK_ID','USER_ID','SECONDS','MINUTES','CREATED_DATE','DATE_START','DATE_STOP','COMMENT_TEXT','SOURCE'];
		const dateFilter = { USER_ID:Number(userId), '>=CREATED_DATE':calendarDayBoundary(range.from, { utcOffsetMinutes, timeZone }), '<CREATED_DATE':calendarDayBoundary(addDays(range.to, 1), { utcOffsetMinutes, timeZone }) };
		const invalid = message => Object.assign(new Error(message), { code:'GLOBAL_TIME_RESPONSE_INVALID', globalFallback:true });
		let pages = 0;
		const request = async (filter, order = { ID:'ASC' }, size = 50, taskId = 0) => {
			if (!isCurrent()) throw Object.assign(new Error('Request superseded'), { code:'SUPERSEDED' });
			const response = await callPage([taskId, order, filter, select, { NAV_PARAMS:{ nPageSize:size, iNumPage:1 } }]);
			if (!isCurrent()) throw Object.assign(new Error('Request superseded'), { code:'SUPERSEDED' });
			pages++;
			if (response?.error || response?.partial || response?.complete === false) throw Object.assign(new Error('Битрикс24 вернул неполный общий журнал'), { code:response?.error?.code || 'GLOBAL_TIME_RESPONSE_INCOMPLETE' });
			const payload = response?.data ?? response;
			if (response == null || (!Array.isArray(payload) && !Array.isArray(payload?.result) && !Array.isArray(payload?.items))) throw invalid('Битрикс24 вернул некорректный общий журнал');
			const rows = extractElapsedItems(payload);
			if (rows.length > size) throw invalid('Битрикс24 проигнорировал размер страницы журнала');
			const items = rows.map(raw => {
				const item = normalizeElapsedItem(raw, { utcOffsetMinutes, timeZone }), seconds = raw?.SECONDS ?? raw?.seconds;
				const created = raw?.CREATED_DATE ?? raw?.createdDate ?? raw?.createdAt;
				if (!/^[1-9]\d*$/.test(item.id) || !Number.isSafeInteger(Number(item.id)) || !/^[1-9]\d*$/.test(item.taskId) || !Number.isSafeInteger(Number(item.taskId)) ||
					item.userId !== String(userId) || !item.dateKey || !created || !Number.isFinite(Date.parse(created)) ||
					!['number','string'].includes(typeof seconds) || String(seconds).trim() === '' || !Number.isSafeInteger(Number(seconds)) || Number(seconds) < 0) throw invalid('Битрикс24 вернул неполную или чужую запись времени');
				return item;
			});
			return { items, response };
		};
		try {
			const collected = [];
			let cursor = 0;
			for (let page = 0; page < Math.max(1, maxPages); page++) {
				const { items, response } = await request({ ...dateFilter, '>ID':cursor });
				for (const item of items) {
					if (Number(item.id) <= cursor || item.dateKey < range.from || item.dateKey > range.to) throw invalid('Битрикс24 проигнорировал курсор или даты общего журнала');
					cursor = Number(item.id); collected.push(item);
				}
				if (!collected.length) {
					const known = knownItems.find(item => /^[1-9]\d*$/.test(String(item?.id || '')) && String(item.userId) === String(userId));
					if (!supported || known) {
						const witness = await request({ USER_ID:Number(userId), ...(known ? { ID:Number(known.id) } : {}) }, { ID:'DESC' }, 1);
						if (!witness.items.length) return { supported:false, reason:'empty-unverified', pages };
						const item = witness.items[0];
						if ((known && (item.id !== String(known.id) || item.taskId !== String(known.taskId))) ||
							(item.dateKey >= range.from && item.dateKey <= range.to)) throw invalid('Пустой общий журнал противоречит подтверждённой записи');
					}
				}
				const explicitMore = response?.next === true || Number(response?.next) > 0;
				const totalMore = Number.isFinite(Number(response?.total)) && Number(response.total) > items.length;
				if (items.length < 50 && !explicitMore && !totalMore) return { ...aggregateElapsedItems(collected), range, pages, totalAvailable:collected.length, supported:true };
				if (!items.length) throw invalid('Битрикс24 не вернул ожидаемый хвост журнала');
			}
			throw invalid('Превышен предел страниц общего журнала');
		} catch (error) {
			// Network/quota failures must not fan out into a portal-wide legacy scan.
			const detail = `${error?.code || ''} ${error?.message || ''} ${error?.description || ''}`.toUpperCase();
			if (/TIMEOUT|QUERY_LIMIT|OPERATION_TIME_LIMIT|OVERLOAD|429|NETWORK|CONNECTION|INTERNAL_SERVER|SERVICE_UNAVAILABLE|SUPERSEDED|STALE_REQUEST/.test(detail)) throw error;
			// Some portals reject the undocumented zero task sentinel with the same
			// numeric/core errors used for real access failures. A successful ordinary
			// task read distinguishes sentinel incompatibility from a broken method.
			// This one-page probe never supplies totals or freshness, including []:
			// the bounded legacy reader must still establish complete task coverage.
			const ambiguous = /(?:^|[^A-Z0-9_])(?:0X000001|0X000004|0X000100|0X100002|ERROR_CORE|ACTION_NOT_ALLOWED|ACCESS_DENIED)(?:$|[^A-Z0-9_])/.test(detail);
			if (ambiguous) {
				if (pages > 0) throw error;
				const candidates = [...new Set([probeTaskId, ...probeTaskIds].map(String))].filter(id => /^[1-9]\d*$/.test(id) && Number.isSafeInteger(Number(id))).slice(0,3);
				for (const candidate of candidates) {
					const id = Number(candidate);
					try {
						const probe = await request(dateFilter, { ID:'ASC' }, 1, id);
						if (probe.items.some(item => item.taskId !== String(id) || item.dateKey < range.from || item.dateKey > range.to)) throw invalid('Неверная задача или дата в проверке журнала');
					} catch (probeError) {
						if (probeError?.code === 'SUPERSEDED' || probeError?.code === 'STALE_REQUEST') throw probeError;
						if (isElapsedAccessError(probeError)) continue;
						// Invalid data never authorizes a portal-wide legacy scan.
						throw error;
					}
					return { supported:false, reason:'unsupported-confirmed-by-task', pages };
				}
				throw error;
			}
			if (/UNKNOWN_METHOD|METHOD_NOT_FOUND|ERROR_METHOD_NOT_FOUND|WRONG_ARGUMENTS|INVALID_PARAMETERS|ERROR_ARGUMENT|TASK_NOT_FOUND/.test(detail)) return { supported:false, reason:'unsupported', pages };
			throw error;
		}
	}

	// Parallel, disjoint ID ranges retain keyset safety without serial network
	// round trips. The high watermark belongs to this read; later IDs are picked
	// up by the next delta whose cursor is the start of the full read.
	async function loadTaskCatalogPartitions({ afterId, upperId, filter = {}, select, callPages, isCurrent = () => true, maxPages = 2000 } = {}) {
		if (!Number.isSafeInteger(afterId) || !Number.isSafeInteger(upperId) || afterId < 0 || upperId < afterId) throw new TypeError('Invalid task ID bounds');
		let pending = upperId > afterId ? [{ after: afterId, upper: upperId, empty: false }] : [];
		const rows = []; let pages = 0;
		while (pending.length) {
			if (!isCurrent()) throw Object.assign(new Error('Task catalog superseded'), { code:'STALE_REQUEST' });
			while (pending.length < 16) {
				let index = -1, width = 1;
				pending.forEach((job, i) => { if (!job.empty && job.upper - job.after > width) { index = i; width = job.upper - job.after; } });
				if (index < 0) break;
				const job = pending[index], mid = job.after + Math.floor(width / 2);
				pending.splice(index, 1, { after:job.after, upper:mid, empty:false }, { after:mid, upper:job.upper, empty:false });
			}
			const wave = pending.splice(0, 16);
			if (pages + wave.length > maxPages) throw new Error('Слишком большой список задач');
			const responses = await callPages(wave.map(job => ({ method:'tasks.task.list', params:{ filter:{ ...filter, '>ID':job.after, '<=ID':job.upper }, select, order:{ ID:'asc' }, start:-1 } })));
			if (!isCurrent()) throw Object.assign(new Error('Task catalog superseded'), { code:'STALE_REQUEST' });
			if (!Array.isArray(responses) || responses.length !== wave.length || wave.some((_,i) => !responses[i] || responses[i].error || responses[i].partial || responses[i].complete === false)) throw new Error('Неполный пакет задач');
			responses.forEach((page, index) => {
				const job = wave[index], payload = page?.data?.result ?? page?.data;
				const batch = Array.isArray(payload) ? payload : payload?.tasks ?? payload?.items;
				if (!Array.isArray(batch)) throw new Error('Некорректная страница задач');
				let cursor = job.after;
				for (const row of batch) {
					const id = Number(row?.ID ?? row?.id);
					if (!Number.isSafeInteger(id) || id <= cursor || id > job.upper) throw new Error('Битрикс24 нарушил границы списка задач');
					cursor = id;
				}
				rows.push(...batch); pages++;
				if (!batch.length) { if (!job.empty) pending.push({ ...job, empty:true }); return; }
				const more = page.next != null && page.next !== false || payload?.hasMore === true || payload?.hasMorePages === true;
				// With counting disabled, a full page still needs a cursor follow-up,
				// even if the SDK synthesizes hasMore:false from absent pagination.
				if (cursor < job.upper && (more || batch.length >= 50)) pending.push({ after:cursor, upper:job.upper, empty:false });
			});
		}
		rows.sort((a,b) => Number(a.ID ?? a.id) - Number(b.ID ?? b.id));
		return { rows, pages };
	}

	// Shared by all extension REST producers. Diagnostics contain timings and method
	// names only; never task titles, messages, parameters or tokens.
	function createRequestQueue({ concurrency = 2, batchConcurrency = concurrency, spacingMs = 80, timeoutMs = 12000, cooldownMs = 15000, burst = 16, refillMs = 500, slowBatchMs = 2500 } = {}) {
		const queue = [], pending = new Map(), samples = [];
		let active = 0, peak = 0, lastStart = 0, blockedUntil = 0, wake = null, deduplicated = 0;
		let reviewLists = 0, urgentStarts = 0, liveQueued = 0;
		let tokens = burst, replenishedAt = Date.now();
		let batchLimit = Math.max(concurrency,Math.min(3,batchConcurrency)), reducedReason = '', baselineMs = 0, measured = 0, slowStreak = 0;
		const isElapsedBatch = method => method === 'batch:task.elapseditem.getlist';
		const reduce = reason => { if (batchLimit > concurrency) { batchLimit = concurrency; reducedReason = reason; } };
		const pump = () => {
			if (wake || !queue.length) return;
			// A live edit can use the adaptive third slot while both ordinary
			// slots read the catalog. Keep the same tokens, spacing and cooldown.
			const index = liveQueued && urgentStarts < 3 ? queue.findIndex(job=>job.liveEdit) : -1;
			const next = queue[Math.max(index,0)];
			const extra = isElapsedBatch(next.method) || (next.liveEdit && reviewLists >= concurrency);
			if (active >= (extra ? batchLimit : concurrency)) return;
			const now = Date.now();
			tokens = Math.min(burst, tokens + Math.max(0, now - replenishedAt) / refillMs);
			replenishedAt = now;
			const delay = Math.max(lastStart + spacingMs, blockedUntil, now + Math.max(0, 1 - tokens) * refillMs) - now;
			if (delay > 0) { wake = setTimeout(() => { wake = null; pump(); }, delay); return; }
			const job = index > 0 ? queue.splice(index,1)[0] : queue.shift();
			if (job.liveEdit) liveQueued--;
			if (job.isCurrent && !job.isCurrent()) {
				pending.delete(job.key); job.reject(Object.assign(new Error('Request superseded'), { code: 'SUPERSEDED' })); pump(); return;
			}
			tokens -= 1;
			urgentStarts = job.liveEdit ? urgentStarts+1 : 0;
			if (job.reviewList) reviewLists++;
			active++; peak = Math.max(peak, active); lastStart = Date.now();
			const sample = { method: job.method, queuedMs: lastStart - job.queuedAt, startedAt: lastStart, durationMs: 0, status: 'pending' };
			samples.push(sample); if (samples.length > 200) samples.shift();
			let settled = false;
			const finish = (error, value) => {
				if (settled) return; settled = true; clearTimeout(timer);
				sample.durationMs = Date.now() - sample.startedAt;
				sample.status = error ? 'error' : 'ok';
				if (error) sample.code = String(error.code || 'REST_ERROR');
				const pressure = error && /TIMEOUT|QUERY_LIMIT|OPERATION_TIME_LIMIT|TOO_MANY|429|время ожидания/i.test(String(error.code || '') + ' ' + error.message);
				// A missing review callback is local. A quota response from Bitrix
				// still pauses every reader, including live edits.
				if (pressure && !(job.reviewRead && error.localTimeout)) { blockedUntil = Date.now() + cooldownMs; reduce('server-pressure'); }
				if (isElapsedBatch(job.method)) {
					if (error && /NETWORK|CONNECTION|INTERNAL_SERVER|SERVICE_UNAVAILABLE/i.test(String(error.code || ''))) reduce('transport-error');
					if (!error) {
						const slow = sample.durationMs > Math.max(slowBatchMs, measured >= 4 ? baselineMs * 1.75 : slowBatchMs * 2);
						slowStreak = slow ? slowStreak + 1 : 0;
						if (slowStreak >= 2) reduce('slow-responses');
						if (!slow) { baselineMs = measured ? baselineMs * .8 + sample.durationMs * .2 : sample.durationMs; measured++; }
					}
				}
				if (job.reviewList) reviewLists--;
				active--; pending.delete(job.key);
				if (error) job.reject(error); else job.resolve(value);
				pump();
			};
			const request = Promise.resolve().then(job.run);
			const timer = setTimeout(() => {
				const error = Object.assign(new Error(`${job.method}: превышено время ожидания`), {code:'TIMEOUT',localTimeout:true});
				if (job.reviewRead && job.liveEdit && job.method==='tasks.task.get') error.pendingRead=request;
				finish(error);
			}, job.timeoutMs || timeoutMs);
			request.then(value => finish(null, value), error => finish(error));
			pump();
		};
		return {
			run(method, key, run, options = {}) {
				if (key && pending.has(key)) { deduplicated++; return pending.get(key); }
				if (options.liveEdit) liveQueued++;
				const promise = new Promise((resolve, reject) => queue.push({ method, key, run, resolve, reject, queuedAt: Date.now(), ...options }));
				if (key) pending.set(key, promise);
				pump(); return promise;
			},
			snapshot: () => ({ active, queued: queue.length, peak, deduplicated, batchConcurrency:batchLimit, reducedReason, cooldownMs: Math.max(0, blockedUntil - Date.now()), samples: samples.map(sample => ({ ...sample })) })
		};
	}

	// A completed task read is reusable across days, including days with no entries.
	// Proofs are scoped to the project selection/timezone and revoked by task revisions.
	function createElapsedWindowCache(limit = 6, clock = () => Date.now()) {
		const windows = new Map();
		const rangeFor = range => {
			const normalized = normalizeRange(range.from, range.to);
			if (normalized.from.slice(0, 7) !== normalized.to.slice(0, 7)) return normalized;
			const from = normalized.from.slice(0, 7) + '-01';
			const next = addDays(from, 32).slice(0, 7) + '-01';
			return { from, to:addDays(next, -1) };
		};
		const select = (data, range) => aggregateElapsedItems((data?.items || []).filter(item => item.dateKey >= range.from && item.dateKey <= range.to));
		return {
			rangeFor, select,
			clear: () => windows.clear(),
			forgetTask: taskId => { for (const record of windows.values()) delete record.freshness[String(taskId)]; },
			put(scope, range, data, taskIds, freshness) {
				const key = `${scope}|${range.from}|${range.to}`;
				const previous = windows.get(key);
				const proofs = { ...previous?.freshness };
				for (const id of taskIds) if (freshness[id] && !freshness[id].unavailable) proofs[id] = { ...freshness[id] };
				windows.delete(key);
				windows.set(key, { scope, at:previous?.at ?? clock(), range:{...range}, data:replaceElapsedTasks(previous?.data, data, taskIds), freshness:proofs });
				while (windows.size > limit) windows.delete(windows.keys().next().value);
			},
			get(scope, range, taskIds, revisions) {
				for (const [key, record] of [...windows].reverse()) {
					if (clock() < record.at || clock() - record.at >= 120000) { windows.delete(key); continue; }
					if (record.scope !== scope || record.range.from > range.from || record.range.to < range.to) continue;
					const accepted = new Set(taskIds.filter(id => record.freshness[id] && record.freshness[id].revision === (revisions.get(id) || 0)));
					if (!accepted.size && taskIds.length) continue;
					windows.delete(key); windows.set(key, record);
					return { data:select({items:record.data.items.filter(item => accepted.has(String(item.taskId)))}, range),
						freshness:Object.fromEntries([...accepted].map(id => [id, {...record.freshness[id]}])), complete:accepted.size === taskIds.length };
				}
				return null;
			}
		};
	}

	return Object.freeze({
		createElapsedWindowCache,
		applyQualifiedContact,
		segmentTimerByPortalDay,
		createRequestQueue,
		DEFAULT_PAGE_SIZE,
		DEFAULT_MAX_PAGES,
		DEFAULT_TOUCH_DEDUPE_MS,
		DEFAULT_IDLE_CAP_SECONDS,
		DEFAULT_QUALIFICATION_SECONDS,
		toDateKey,
		parseDateKey,
		addDays,
		normalizeRange,
		getQuickRange,
		countRangeDays,
		calendarOffsetAt,
		calendarDateKey,
		calendarDayBoundary,
		calendarTimestamp,
		buildElapsedRequestParams,
		extractElapsedItems,
		parseDailyReport,
		matchesPeriodEntries,
		normalizeElapsedItem,
		aggregateElapsedItems,
		replaceElapsedTasks,
		normalizeVisitedTask,
		mergeVisitedTasks,
		beginActivitySession,
		qualifyActivityTouch,
		recordActivityTouch,
		syncActivitySession,
		closeActivitySession,
		markActivityAccounted,
		selectUntrackedVisits,
		formatDurationCompact,
		formatDuration,
		normalizeManualDuration,
		formatPortalOffset,
		buildElapsedWriteFields,
		loadTaskCatalogPartitions,
		loadElapsedItems,
		isElapsedAccessError,
		isTaskNotAccessibleError,
		describeElapsedError,
		loadGlobalElapsedItems
	});
});
