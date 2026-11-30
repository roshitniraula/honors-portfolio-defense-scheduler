/**
 * Staff dashboard: responses, overlap heatmaps, auto-scheduling and settings.
 */
import { AvailabilityGrid } from './grid.js';
import { $, $$, api, copyText, downloadFile, formatHours, formatStamp, h, hydrateIcons, icon, plural, toast } from './ui.js';
import { buildModel } from './shared/matching.js';
import { alternatives, auditSchedule, autoSchedule } from './shared/scheduler.js';
import { normalizeSettings } from './shared/settings.js';
import {
  addMinutes, defenseKeys, expandDates, formatDate, formatRange, formatTime, hoursFor, parseKey, toRanges, weekday,
} from './shared/slots.js';

const PASS_KEY = 'honors-defense:admin-passcode';
const TABS = ['responses', 'schedule', 'settings'];

const STATUS = {
  ready: { label: 'Ready', cls: 'ready' },
  'no-overlap': { label: 'No shared time', cls: 'no-overlap' },
  waiting: { label: 'Waiting on advisor', cls: 'waiting' },
};

const ISSUE_TEXT = {
  missing: 'No longer ready to schedule (their match or availability changed).',
  unavailable: 'One of them is no longer free at this time.',
  conflict: 'Overlaps another defense for this advisor or room.',
  room: 'This room isn’t in Settings anymore.',
};

const UNSCHEDULED_TEXT = {
  conflict: 'Every shared time is already taken. Add a room or dates, or unlock a defense and generate again.',
  'no-overlap': 'They don’t share a block long enough for a defense.',
  new: 'Not in this schedule yet. Generate again to include them.',
};

const state = {
  pass: sessionStorage.getItem(PASS_KEY) ?? '',
  data: null,
  model: null,
  pairById: new Map(),
  tab: 'responses',
  filter: 'all',
  query: '',
  open: new Set(),
  plan: { rows: [], reasons: new Map(), dirty: false, savedAt: null },
};

hydrateIcons();
bindShell();
if (state.pass) signIn(state.pass, { quiet: true });
else showLogin();

// ── Session ───────────────────────────────────────────────────

function showLogin(message = '') {
  $('#dashboard').hidden = true;
  $('#header-actions').hidden = true;
  $('#login').hidden = false;
  const error = $('#passcode-error');
  error.textContent = message;
  error.hidden = !message;
  $('#passcode').toggleAttribute('aria-invalid', Boolean(message));
  $('#passcode').focus();
}

async function signIn(pass, { quiet = false } = {}) {
  $('#login').hidden = true;
  $('#dash-loading').hidden = false;
  try {
    const data = await api('/api/admin/data', { passcode: pass });
    state.pass = pass;
    sessionStorage.setItem(PASS_KEY, pass);
    setData(data, { keepPlan: false });
    $('#dashboard').hidden = false;
    $('#header-actions').hidden = false;
    render();
  } catch (err) {
    sessionStorage.removeItem(PASS_KEY);
    state.pass = '';
    showLogin(quiet && err.status === 401 ? '' : err.message);
  } finally {
    $('#dash-loading').hidden = true;
  }
}

function signOut() {
  if (state.plan.dirty && !confirm('You have unsaved schedule changes. Sign out anyway?')) return;
  sessionStorage.removeItem(PASS_KEY);
  state.pass = '';
  state.data = null;
  state.plan = { rows: [], reasons: new Map(), dirty: false, savedAt: null };
  $('#passcode').value = '';
  showLogin();
}

async function refresh() {
  const btn = $('#refresh');
  btn.disabled = true;
  try {
    setData(await api('/api/admin/data', { passcode: state.pass }), { keepPlan: true });
    render();
    toast('Responses refreshed.', { tone: 'success' });
  } catch (err) {
    handleError(err);
  } finally {
    btn.disabled = false;
  }
}

function handleError(err) {
  if (err.status === 401) {
    sessionStorage.removeItem(PASS_KEY);
    showLogin('Your session ended. Sign in again.');
  } else {
    toast(err.message, { tone: 'error' });
  }
}

function setData(data, { keepPlan }) {
  state.data = data;
  state.model = buildModel(data.submissions, data.settings);
  state.pairById = new Map(state.model.pairs.map((p) => [p.id, p]));
  if (!keepPlan || !state.plan.dirty) {
    state.plan = {
      rows: data.schedule.map((r) => ({ id: r.studentEmail, start: r.start, room: r.room, locked: r.locked, saved: r })),
      reasons: new Map(),
      dirty: false,
      savedAt: data.schedule.length ? data.fetchedAt : null,
    };
  }
}

// ── Shell ─────────────────────────────────────────────────────

function bindShell() {
  $('#login-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const pass = $('#passcode').value;
    if (!pass) return showLogin('Enter the passcode.');
    signIn(pass);
  });
  $('#refresh').addEventListener('click', refresh);
  $('#sign-out').addEventListener('click', signOut);

  const tabs = $$('[role="tab"]');
  tabs.forEach((tab, i) => {
    tab.addEventListener('click', () => selectTab(TABS[i]));
    tab.addEventListener('keydown', (e) => {
      const next = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[e.key];
      if (next === undefined) return;
      e.preventDefault();
      const j = (next + tabs.length) % tabs.length;
      selectTab(TABS[j]);
      tabs[j].focus();
    });
  });

  window.addEventListener('beforeunload', (e) => {
    if (state.plan.dirty) e.preventDefault();
  });
}

function selectTab(tab) {
  state.tab = tab;
  render();
}

function render() {
  const { settings, storage, fetchedAt, submissions } = state.data;
  $('#dash-meta').textContent = [
    settings.termLabel,
    plural(submissions.length, 'response'),
    `updated ${formatStamp(fetchedAt)}`,
    storage === 'sheets' ? 'saved in Google Sheets' : 'saved locally (Google Sheets not connected)',
  ].filter(Boolean).join(' · ');

  for (const name of TABS) {
    const selected = name === state.tab;
    const tab = $(`#tab-${name}`);
    tab.setAttribute('aria-selected', String(selected));
    tab.tabIndex = selected ? 0 : -1;
    $(`#panel-${name}`).hidden = !selected;
  }
  const scheduleTab = $('#tab-schedule');
  scheduleTab.replaceChildren('Schedule', state.plan.dirty ? h('span', { class: 'badge', title: 'Unsaved changes' }, '•') : '');

  if (state.tab === 'responses') renderResponses();
  else if (state.tab === 'schedule') renderSchedule();
  else renderSettings();
}

// ── Responses ─────────────────────────────────────────────────

function kpi(label, value, iconName, sub, tone = '') {
  return h('div', { class: `kpi${tone ? ` kpi--${tone}` : ''}` },
    h('span', { class: 'kpi-icon' }, icon(iconName, { size: 20 })),
    h('div', {}, h('div', { class: 'kpi-value' }, String(value)), h('div', { class: 'kpi-label' }, label), sub && h('div', { class: 'kpi-sub' }, sub)));
}

function chip(status) {
  const s = STATUS[status];
  return h('span', { class: `chip chip--${s.cls}` }, s.label);
}

function bookingFor(id) {
  return state.plan.rows.find((r) => r.id === id);
}

function renderResponses() {
  const panel = $('#panel-responses');
  const { counts, pairs, advisors } = state.model;

  if (!state.data.submissions.length) {
    const link = `${location.origin}/`;
    panel.replaceChildren(h('div', { class: 'card' },
      h('h2', {}, 'No responses yet'),
      h('p', {}, 'Share the form with Honors students and their thesis advisors. Responses show up here as they come in.'),
      h('div', { class: 'toolbar' },
        h('button', { type: 'button', class: 'btn btn-primary', onclick: async () => toast((await copyText(link)) ? 'Form link copied.' : link) }, icon('copy'), 'Copy form link'),
        h('a', { class: 'btn', href: '/', target: '_blank', rel: 'noopener' }, 'Open the form'))));
    return;
  }

  panel.replaceChildren(
    h('div', { class: 'kpis' },
      kpi('Students responded', counts.students, 'cap'),
      kpi('Advisors responded', counts.advisors, 'book'),
      kpi('Ready to schedule', counts.ready, 'check', counts.students ? `of ${plural(counts.students, 'student')}` : '', 'good'),
      kpi('Need attention', counts.noOverlap + counts.waiting, 'alert', `${counts.waiting} waiting · ${counts.noOverlap} no shared time`, counts.noOverlap + counts.waiting ? 'warn' : '')),
    waitingCard(),
    studentsCard(pairs),
    advisorsCard(advisors, pairs),
  );
}

function waitingCard() {
  const { waitingAdvisors, waitingStudents } = state.model;
  if (!waitingAdvisors.length && !waitingStudents.length) return null;

  const copyBtn = (emails, what) =>
    emails.length
      ? h('button', { type: 'button', class: 'btn btn-sm', onclick: async () => {
          const ok = await copyText(emails.join(', '));
          toast(ok ? `Copied ${plural(emails.length, 'email')} for ${what}.` : emails.join(', '), { tone: ok ? 'success' : 'info' });
        } }, icon('copy', { size: 15 }), 'Copy emails')
      : null;

  return h('section', { class: 'card', 'aria-labelledby': 'waiting-title' },
    h('div', { class: 'section-head' }, h('div', {},
      h('h2', { id: 'waiting-title' }, 'Still waiting on'),
      h('p', { class: 'muted' }, 'People named on the form who haven’t responded yet. Copy their emails to send a reminder.'))),
    h('div', { class: 'waiting-grid' },
      waitingAdvisors.length && h('div', {},
        h('h3', {}, `Advisors (${waitingAdvisors.length})`, copyBtn(waitingAdvisors.map((a) => a.email), 'advisors')),
        h('ul', { class: 'plain-list' }, waitingAdvisors.map((a) =>
          h('li', {}, h('div', { class: 'cell-title' }, a.name || a.email), h('div', { class: 'cell-sub' }, `${a.email} · named by ${a.students.join(', ')}`))))),
      waitingStudents.length && h('div', {},
        h('h3', {}, `Students (${waitingStudents.length})`, copyBtn(waitingStudents.filter((s) => s.email).map((s) => s.email), 'students')),
        h('ul', { class: 'plain-list' }, waitingStudents.map((s) =>
          h('li', {}, h('div', { class: 'cell-title' }, s.name), h('div', { class: 'cell-sub' }, `${s.email || 'no email given'} · listed by ${s.advisorName}`)))))));
}

function studentsCard(pairs) {
  const tbody = h('tbody');
  const counts = {
    all: pairs.length,
    ready: pairs.filter((p) => p.status === 'ready').length,
    'no-overlap': pairs.filter((p) => p.status === 'no-overlap').length,
    waiting: pairs.filter((p) => p.status === 'waiting').length,
  };
  const filters = [['all', 'All'], ['ready', 'Ready'], ['no-overlap', 'No shared time'], ['waiting', 'Waiting on advisor']];
  const buttons = filters.map(([key, label]) =>
    h('button', { type: 'button', class: 'seg', 'aria-pressed': String(state.filter === key), onclick: () => {
      state.filter = key;
      buttons.forEach((b, i) => b.setAttribute('aria-pressed', String(filters[i][0] === key)));
      renderStudentRows(tbody);
    } }, label, h('span', { class: 'seg-count' }, counts[key])));

  const search = h('input', { type: 'search', class: 'input input-sm', placeholder: 'Search names, emails or titles', 'aria-label': 'Search students', value: state.query });
  search.addEventListener('input', () => {
    state.query = search.value;
    renderStudentRows(tbody);
  });

  renderStudentRows(tbody);
  return h('section', { class: 'card', 'aria-labelledby': 'students-title' },
    h('div', { class: 'section-head' }, h('div', {},
      h('h2', { id: 'students-title' }, 'Students'),
      h('p', { class: 'muted' }, 'Each student matched with their advisor. Open a row to see when they’re both free.'))),
    h('div', { class: 'filters' },
      h('div', { class: 'segmented', role: 'group', 'aria-label': 'Filter students by status' }, buttons),
      h('div', { class: 'search' }, icon('search', { size: 16 }), search)),
    h('div', { class: 'table-wrap' },
      h('table', { class: 'table' },
        h('caption', { class: 'sr-only' }, 'Students and their advisor match'),
        h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, 'Student'), h('th', { scope: 'col' }, 'Advisor'), h('th', { scope: 'col' }, 'Status'), h('th', { scope: 'col', class: 'num' }, 'Start times'), h('th', { scope: 'col' }, h('span', { class: 'sr-only' }, 'Details')))),
        tbody)));
}

function renderStudentRows(tbody) {
  const q = state.query.trim().toLowerCase();
  const rows = state.model.pairs.filter((p) =>
    (state.filter === 'all' || p.status === state.filter) &&
    (!q || [p.student.name, p.student.email, p.student.thesisTitle, p.student.advisorName, p.student.advisorEmail, p.advisor?.name]
      .join(' ').toLowerCase().includes(q)));
  tbody.replaceChildren(...(rows.length
    ? rows.flatMap((p) => pairRows(p, tbody))
    : [h('tr', {}, h('td', { colspan: 5, class: 'empty-cell' }, 'No students match.'))]));
}

const domId = (value) => value.replace(/[^a-z0-9]/gi, '-');

function pairRows(p, tbody) {
  const open = state.open.has(p.id);
  const detailId = `detail-${domId(p.id)}`;
  const booking = bookingFor(p.id);
  const toggle = h('button', { type: 'button', class: 'btn btn-sm btn-ghost', 'aria-expanded': String(open), 'aria-controls': open ? detailId : null },
    open ? 'Hide times' : 'Show times', h('span', { class: 'sr-only' }, ` for ${p.student.name}`));
  toggle.addEventListener('click', () => {
    if (open) state.open.delete(p.id);
    else state.open.add(p.id);
    renderStudentRows(tbody);
    tbody.querySelector(`[data-toggle="${CSS.escape(p.id)}"]`)?.focus();
  });
  toggle.dataset.toggle = p.id;

  const advisorCell = p.advisor
    ? [h('div', { class: 'cell-title' }, p.advisor.name), h('div', { class: 'cell-sub' }, p.advisor.email),
       p.matchedBy === 'advisor-list' && h('div', { class: 'cell-sub' }, `Matched from the advisor’s list (student entered ${p.student.advisorEmail})`)]
    : [h('div', { class: 'cell-title' }, p.student.advisorName), h('div', { class: 'cell-sub' }, p.student.advisorEmail)];

  const main = h('tr', { class: open ? 'is-open' : null },
    h('td', {}, h('div', { class: 'cell-title' }, p.student.name), h('div', { class: 'cell-sub' }, p.student.email),
      p.student.thesisTitle && h('div', { class: 'cell-note' }, p.student.thesisTitle)),
    h('td', {}, advisorCell),
    h('td', {}, chip(p.status), booking && h('div', { class: 'cell-sub' }, `Scheduled ${formatDate(parseKey(booking.start).date)}, ${formatTime(parseKey(booking.start).time)}`)),
    h('td', { class: 'num' }, p.advisor ? String(p.starts.length) : '—'),
    h('td', { class: 'actions' }, toggle));
  if (!open) return [main];
  return [main, h('tr', { class: 'detail-row', id: detailId }, h('td', { colspan: 5 }, pairDetail(p, booking)))];
}

function rangeList(keys) {
  const s = state.data.settings;
  return h('ul', {}, toRanges(keys, s).map(({ date, ranges }) =>
    h('li', {}, h('strong', {}, `${formatDate(date)}: `), ranges.map((r) => formatRange(r.start, r.end)).join(', '))));
}

function pairDetail(p, booking) {
  const s = state.data.settings;
  const notes = [
    p.student.notes && [h('h4', {}, `${p.student.name} wrote`), h('p', { class: 'quote' }, p.student.notes)],
    p.advisor?.notes && [h('h4', {}, `${p.advisor.name} wrote`), h('p', { class: 'quote' }, p.advisor.notes)],
  ].filter(Boolean);

  if (!p.advisor) {
    return h('div', { class: 'detail' },
      h('p', {}, `We don’t have a response from ${p.student.advisorName || 'this student’s advisor'} (${p.student.advisorEmail}) yet. `,
        'Once they respond, shared times appear here.'),
      h('h4', {}, `${p.student.name} is free (${formatHours(hoursFor([...p.student.slotSet], s))})`),
      rangeList([...p.student.slotSet]),
      notes);
  }

  const booked = new Set(booking ? defenseKeys(booking.start, s) : []);
  const both = [...p.student.slotSet].filter((k) => p.advisor.slotSet.has(k));
  const host = h('div');
  new AvailabilityGrid(host, {
    settings: s,
    editable: false,
    label: `Availability of ${p.student.name} and ${p.advisor.name}`,
    cellInfo: (key) => {
      const a = p.student.slotSet.has(key);
      const b = p.advisor.slotSet.has(key);
      return {
        tone: a && b ? 'both' : a ? 'student' : b ? 'advisor' : 'none',
        text: a && b ? 'Both free' : a ? 'Only the student is free' : b ? 'Only the advisor is free' : 'Neither is free',
        booked: booked.has(key),
      };
    },
  });

  return h('div', { class: 'detail' },
    h('ul', { class: 'legend', 'aria-label': 'Legend' },
      h('li', {}, h('span', { class: 'swatch swatch--both' }), 'Both free'),
      h('li', {}, h('span', { class: 'swatch swatch--student' }), 'Only student'),
      h('li', {}, h('span', { class: 'swatch swatch--advisor' }), 'Only advisor'),
      booking && h('li', {}, h('span', { class: 'swatch swatch--booked' }), 'Scheduled defense')),
    host,
    h('div', { class: 'detail-cols' },
      h('div', {},
        h('h4', {}, `Both free (${formatHours(hoursFor(both, s))}, ${plural(p.starts.length, 'possible start')})`),
        both.length ? rangeList(both) : h('p', { class: 'muted' }, `No shared ${s.defenseMinutes}-minute block. Ask one of them to add more times.`)),
      notes.length ? h('div', {}, notes) : null));
}

function advisorsCard(advisors, pairs) {
  if (!advisors.length) return null;
  const s = state.data.settings;
  return h('section', { class: 'card', 'aria-labelledby': 'advisors-title' },
    h('div', { class: 'section-head' }, h('h2', { id: 'advisors-title' }, 'Advisors')),
    h('div', { class: 'table-wrap' },
      h('table', { class: 'table' },
        h('thead', {}, h('tr', {}, ['Advisor', 'Department', 'Students matched', 'Hours free', 'Last updated'].map((t, i) =>
          h('th', { scope: 'col', class: i === 3 ? 'num' : null }, t)))),
        h('tbody', {}, advisors.map((a) => {
          const mine = pairs.filter((p) => p.advisor === a);
          return h('tr', {},
            h('td', {}, h('div', { class: 'cell-title' }, a.name), h('div', { class: 'cell-sub' }, a.email)),
            h('td', {}, a.department),
            h('td', {}, mine.length ? mine.map((p) => p.student.name).join(', ') : h('span', { class: 'muted' }, 'None yet')),
            h('td', { class: 'num' }, formatHours(hoursFor([...a.slotSet], s))),
            h('td', {}, formatStamp(a.updatedAt)));
        })))));
}

// ── Schedule ──────────────────────────────────────────────────

const readyPairs = () => state.model.pairs.filter((p) => p.status === 'ready');
const schedulerPairs = () => readyPairs().map((p) => ({ id: p.id, advisorId: p.advisor.email, starts: p.starts }));
const planAssignments = () => state.plan.rows.map((r) => ({ id: r.id, start: r.start, room: r.room }));

function sortedRows() {
  const rooms = state.data.settings.rooms;
  return [...state.plan.rows].sort((a, b) => a.start.localeCompare(b.start) || rooms.indexOf(a.room) - rooms.indexOf(b.room));
}

function rowDetails(r) {
  const s = state.data.settings;
  const p = state.pairById.get(r.id);
  const { date, time } = parseKey(r.start);
  return {
    start: r.start,
    date,
    startTime: time,
    endTime: addMinutes(time, s.defenseMinutes),
    room: r.room,
    studentName: p?.student.name ?? r.saved?.studentName ?? r.id,
    studentEmail: r.id,
    thesisTitle: p?.student.thesisTitle ?? r.saved?.thesisTitle ?? '',
    advisorName: p?.advisor?.name ?? r.saved?.advisorName ?? '',
    advisorEmail: p?.advisor?.email ?? r.saved?.advisorEmail ?? '',
    locked: Boolean(r.locked),
  };
}

function markDirty() {
  state.plan.dirty = true;
  render();
}

function generate() {
  const locked = Object.fromEntries(state.plan.rows.filter((r) => r.locked).map((r) => [r.id, { start: r.start, room: r.room }]));
  const result = autoSchedule(schedulerPairs(), state.data.settings, { locked });
  state.plan = {
    rows: result.assignments.map((a) => ({ id: a.id, start: a.start, room: a.room, locked: a.locked })),
    reasons: new Map(result.unscheduled.map((u) => [u.id, u.reason])),
    dirty: true,
    savedAt: state.plan.savedAt,
  };
  render();
  const missed = result.unscheduled.length;
  toast(missed
    ? `Scheduled ${plural(result.assignments.length, 'defense')}. ${missed} couldn’t be placed; see below.`
    : `Scheduled all ${plural(result.assignments.length, 'defense')}. Review, then save.`, { tone: missed ? 'info' : 'success' });
  if (result.lockIssues.length) {
    toast(`${plural(result.lockIssues.length, 'locked defense')} no longer fit and ${result.lockIssues.length === 1 ? 'was' : 'were'} rescheduled.`);
  }
}

async function saveSchedule(btn) {
  btn.disabled = true;
  try {
    const rows = sortedRows().map(rowDetails);
    const res = await api('/api/admin/schedule', { method: 'PUT', body: { rows }, passcode: state.pass });
    state.plan.dirty = false;
    state.plan.savedAt = res.savedAt;
    for (const r of state.plan.rows) r.saved = rowDetails(r);
    state.data.schedule = rows;
    render();
    toast(state.data.storage === 'sheets' ? 'Saved to the Schedule tab in your Google Sheet.' : 'Schedule saved to data/schedule.json.', { tone: 'success' });
  } catch (err) {
    handleError(err);
  } finally {
    btn.disabled = false;
  }
}

function csvCell(value) {
  let text = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`; // stop spreadsheet formula injection
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function downloadCsv() {
  const header = ['Date', 'Start', 'End', 'Room', 'Student', 'Student Email', 'Thesis Title', 'Advisor', 'Advisor Email'];
  const lines = sortedRows().map(rowDetails).map((r) => [
    formatDate(r.date, { year: true }), formatTime(r.startTime), formatTime(r.endTime), r.room,
    r.studentName, r.studentEmail, r.thesisTitle, r.advisorName, r.advisorEmail,
  ]);
  const csv = [header, ...lines].map((line) => line.map(csvCell).join(',')).join('\r\n');
  const term = (state.data.settings.termLabel || 'honors').toLowerCase().replace(/[^a-z0-9]+/g, '-');
  downloadFile(`${term}-defense-schedule.csv`, `﻿${csv}`, 'text/csv;charset=utf-8');
}

function renderSchedule() {
  const panel = $('#panel-schedule');
  const s = state.data.settings;
  const plan = state.plan;
  const ready = readyPairs();
  const notReady = state.model.pairs.length - ready.length;
  const pairs = schedulerPairs();
  const issues = auditSchedule(pairs, planAssignments(), s);
  const scheduled = new Set(plan.rows.map((r) => r.id));
  const unscheduled = ready.filter((p) => !scheduled.has(p.id));

  const generateBtn = h('button', { type: 'button', class: 'btn btn-primary', disabled: !ready.length, onclick: generate },
    icon('sparkle'), plan.rows.length ? 'Generate again' : 'Generate schedule');
  const saveBtn = h('button', { type: 'button', class: 'btn', disabled: !plan.dirty });
  saveBtn.append(icon('save'), state.data.storage === 'sheets' ? 'Save to Google Sheet' : 'Save schedule');
  saveBtn.addEventListener('click', () => saveSchedule(saveBtn));
  const csvBtn = h('button', { type: 'button', class: 'btn btn-ghost', disabled: !plan.rows.length, onclick: downloadCsv }, icon('download'), 'Download CSV');

  const saveState = plan.dirty
    ? h('span', { class: 'save-state is-dirty' }, icon('alert', { size: 15 }), 'Unsaved changes')
    : plan.savedAt
      ? h('span', { class: 'save-state' }, icon('check', { size: 15 }), `Saved ${formatStamp(plan.savedAt)}`)
      : null;

  const head = h('section', { class: 'card', 'aria-labelledby': 'schedule-title' },
    h('div', { class: 'section-head' },
      h('div', {},
        h('h2', { id: 'schedule-title' }, 'Defense schedule'),
        h('p', { class: 'muted' },
          `Schedules ${s.defenseMinutes}-minute defenses for every student whose advisor has responded and who shares a free block with them. `,
          'No advisor is double-booked, and ',
          s.rooms.length === 1
            ? `only one defense runs at a time (${s.rooms[0]}). `
            : `up to ${s.rooms.length} defenses run at once, one per room (${s.rooms.join(', ')}). `,
          'Locked defenses stay put when you generate again.')),
      saveState),
    h('div', { class: 'toolbar' }, generateBtn, saveBtn, csvBtn),
    h('div', { class: 'schedule-summary' },
      h('span', {}, h('strong', {}, `${plan.rows.length} of ${ready.length}`), ' ready students scheduled'),
      unscheduled.length ? h('span', {}, `${unscheduled.length} not scheduled`) : null,
      issues.size ? h('span', { class: 'chip chip--warn' }, `${plural(issues.size, 'defense')} need${issues.size === 1 ? 's' : ''} attention`) : null,
      notReady ? h('span', {}, `${plural(notReady, 'student')} not ready yet · `,
        h('button', { type: 'button', class: 'btn btn-sm btn-ghost', onclick: () => { state.filter = 'all'; selectTab('responses'); } }, 'See responses')) : null));

  const sections = [head];

  if (!plan.rows.length) {
    sections.push(h('div', { class: 'card' },
      h('h3', {}, ready.length ? 'No schedule yet' : 'Nobody is ready to schedule yet'),
      h('p', { class: 'muted' }, ready.length
        ? `${plural(ready.length, 'student')} ${ready.length === 1 ? 'is' : 'are'} ready. Select Generate schedule to place their defenses.`
        : 'A student is ready once their advisor has responded and they share at least one free block.')));
  } else {
    const byDate = new Map();
    for (const row of sortedRows()) {
      const { date } = parseKey(row.start);
      if (!byDate.has(date)) byDate.set(date, []);
      byDate.get(date).push(row);
    }
    sections.push(h('section', { class: 'card', 'aria-label': 'Scheduled defenses' },
      [...byDate].map(([date, rows]) => h('div', { class: 'day-block' },
        h('h3', {}, formatDate(date, { long: true, year: true })),
        h('div', { class: 'table-wrap' }, h('table', { class: 'table' },
          h('thead', {}, h('tr', {}, ['Time', 'Room', 'Student', 'Advisor', 'Move to', 'Keep'].map((t) => h('th', { scope: 'col' }, t)))),
          h('tbody', {}, rows.map((row) => scheduleRow(row, pairs, issues.get(row.id))))))))));
  }

  if (unscheduled.length) {
    sections.push(h('section', { class: 'card', 'aria-labelledby': 'unscheduled-title' },
      h('h2', { id: 'unscheduled-title' }, 'Not scheduled'),
      h('ul', { class: 'plain-list' }, unscheduled.map((p) => h('li', {},
        h('div', { class: 'cell-title' }, `${p.student.name} with ${p.advisor.name}`),
        h('div', { class: 'cell-sub' }, UNSCHEDULED_TEXT[plan.reasons.get(p.id) ?? 'new']))))));
  }

  panel.replaceChildren(...sections);
}

function scheduleRow(row, pairs, issue) {
  const s = state.data.settings;
  const d = rowDetails(row);
  const { date, time } = parseKey(row.start);

  const select = h('select', { class: 'input input-sm move-select', 'aria-label': `Move ${d.studentName}’s defense` });
  const options = alternatives(pairs, planAssignments(), row.id, s);
  const current = `${row.start}|${row.room}`;
  if (!options.some((o) => `${o.start}|${o.room}` === current)) options.unshift({ start: row.start, room: row.room });
  const groups = new Map();
  for (const o of options) {
    const day = parseKey(o.start).date;
    if (!groups.has(day)) groups.set(day, h('optgroup', { label: formatDate(day) }));
    const value = `${o.start}|${o.room}`;
    const opt = h('option', { value }, `${formatTime(parseKey(o.start).time)} · ${o.room}`);
    opt.selected = value === current;
    groups.get(day).append(opt);
  }
  select.append(...groups.values());
  select.disabled = options.length < 2;
  select.addEventListener('change', () => {
    const [start, room] = select.value.split('|');
    Object.assign(row, { start, room, locked: true });
    markDirty();
    toast(`Moved ${d.studentName} to ${formatDate(parseKey(start).date)}, ${formatTime(parseKey(start).time)} and locked it.`);
  });

  const lock = h('input', { type: 'checkbox' });
  lock.checked = Boolean(row.locked);
  lock.addEventListener('change', () => {
    row.locked = lock.checked;
    markDirty();
  });

  return h('tr', {},
    h('td', { class: 'time-cell' }, formatRange(time, addMinutes(time, s.defenseMinutes)),
      issue && h('div', {}, h('span', { class: 'chip chip--warn', title: ISSUE_TEXT[issue] }, icon('alert', { size: 13 }), 'Check')),
      issue && h('div', { class: 'cell-sub' }, ISSUE_TEXT[issue])),
    h('td', {}, row.room),
    h('td', {}, h('div', { class: 'cell-title' }, d.studentName), d.thesisTitle && h('div', { class: 'cell-note' }, d.thesisTitle)),
    h('td', {}, h('div', { class: 'cell-title' }, d.advisorName), h('div', { class: 'cell-sub' }, d.advisorEmail)),
    h('td', {}, select),
    h('td', {}, h('label', { class: 'lock' }, lock, icon('lock', { size: 15 }), 'Locked', h('span', { class: 'sr-only' }, ` (keep ${d.studentName} at ${formatDate(date)} ${formatTime(time)} when generating again)`))));
}

// ── Settings ──────────────────────────────────────────────────

function renderSettings() {
  const panel = $('#panel-settings');
  const s = state.data.settings;
  const first = s.dates[0];
  const last = s.dates.at(-1);
  const weekdaysOnly = s.dates.every((d) => weekday(d) % 6 !== 0);
  // Days inside the range that staff switched off (holidays and so on).
  const excluded = new Set(expandDates(first, last, { weekdaysOnly }).filter((d) => !s.dates.includes(d)));

  const field = (id, label, input, hint) =>
    h('div', { class: 'field', 'data-field': id },
      h('label', { for: id }, label),
      input,
      hint && h('p', { class: 'hint', id: `${id}-hint` }, hint),
      h('p', { class: 'field-error', id: `${id}-error`, hidden: true }));
  const input = (id, props) => h('input', { id, name: id, 'aria-describedby': `${id}-hint ${id}-error`, ...props });
  const select = (id, values, currentValue, format) => {
    const el = h('select', { id, name: id, 'aria-describedby': `${id}-error` },
      values.map((v) => h('option', { value: v }, format(v))));
    el.value = String(currentValue);
    return el;
  };

  const firstInput = input('firstDate', { type: 'date', value: first });
  const lastInput = input('lastDate', { type: 'date', value: last });
  const weekdaysBox = h('input', { type: 'checkbox', id: 'weekdaysOnly' });
  weekdaysBox.checked = weekdaysOnly;
  const chips = h('div', { class: 'date-chips', role: 'group', 'aria-label': 'Defense days. Select a day to leave it out.' });

  const candidateDates = () => expandDates(firstInput.value, lastInput.value, { weekdaysOnly: weekdaysBox.checked });
  const renderChips = () => {
    const dates = candidateDates();
    chips.replaceChildren(...(dates.length
      ? dates.map((d) => {
          const b = h('button', { type: 'button', class: 'date-chip', 'aria-pressed': String(!excluded.has(d)) }, formatDate(d));
          b.addEventListener('click', () => {
            if (excluded.has(d)) excluded.delete(d);
            else excluded.add(d);
            b.setAttribute('aria-pressed', String(!excluded.has(d)));
          });
          return b;
        })
      : [h('p', { class: 'hint' }, 'Choose a first and last day to see the dates.')]));
  };
  renderChips();
  for (const el of [firstInput, lastInput, weekdaysBox]) el.addEventListener('change', renderChips);

  const slotSelect = select('slotMinutes', [15, 30, 60], s.slotMinutes, (v) => `${v} minutes`);
  const defenseSelect = select('defenseMinutes', [30, 45, 60, 75, 90, 120], s.defenseMinutes, (v) => `${v} minutes`);
  const bufferSelect = select('bufferMinutes', [0, 15, 30, 45, 60], s.bufferMinutes, (v) => (v ? `${v} minutes` : 'No break'));

  const form = h('form', { class: 'settings-form', novalidate: true },
    state.data.submissions.length
      ? h('div', { class: 'notice notice--warn' }, icon('alert'),
          h('p', {}, `${plural(state.data.submissions.length, 'person has', 'people have')} already responded. If you remove dates or shorten the day, their answers for those times are ignored, and they may need to respond again.`))
      : null,

    h('fieldset', { class: 'fieldset' }, h('legend', {}, 'Term'),
      h('div', { class: 'field-grid field-grid--3' },
        field('termLabel', 'Term name', input('termLabel', { type: 'text', value: s.termLabel, maxlength: 60 }), 'Shown at the top of the form.'),
        field('deadline', 'Response deadline', input('deadline', { type: 'date', value: s.deadline }), 'Optional. Shown on the form.'),
        field('contactEmail', 'Contact email', input('contactEmail', { type: 'email', value: s.contactEmail, maxlength: 254 }), 'Optional. Shown for questions.'))),

    h('fieldset', { class: 'fieldset' }, h('legend', {}, 'Defense days'),
      h('div', { class: 'field-grid field-grid--3' },
        field('firstDate', 'First day', firstInput),
        field('lastDate', 'Last day', lastInput),
        h('div', { class: 'field' }, h('span', { class: 'label' }, 'Days'), h('label', { class: 'check' }, weekdaysBox, 'Weekdays only'))),
      h('div', { class: 'field', 'data-field': 'dates' },
        h('p', { class: 'hint' }, 'Select a day to leave it out (for example, a holiday).'),
        chips,
        h('p', { class: 'field-error', id: 'dates-error', hidden: true }))),

    h('fieldset', { class: 'fieldset' }, h('legend', {}, 'Daily hours and length'),
      h('div', { class: 'field-grid field-grid--3' },
        field('dayStart', 'Day starts', input('dayStart', { type: 'time', value: s.dayStart, step: 900 })),
        field('dayEnd', 'Day ends', input('dayEnd', { type: 'time', value: s.dayEnd, step: 900 }), 'The last defense ends by this time.'),
        field('timezoneLabel', 'Time zone label', input('timezoneLabel', { type: 'text', value: s.timezoneLabel, maxlength: 40 })),
        field('slotMinutes', 'Grid step', slotSelect, 'How finely people mark times.'),
        field('defenseMinutes', 'Defense length', defenseSelect),
        field('bufferMinutes', 'Break after each defense', bufferSelect, 'Kept free for the same advisor and room.'))),

    h('fieldset', { class: 'fieldset' }, h('legend', {}, 'Rooms'),
      field('rooms', 'Rooms available', h('textarea', { id: 'rooms', name: 'rooms', rows: 3, 'aria-describedby': 'rooms-hint rooms-error' }, s.rooms.join('\n')),
        'One per line. Defenses can run at the same time, one per room.')),

    h('div', { class: 'toolbar' }, h('button', { type: 'submit', class: 'btn btn-primary' }, icon('save'), 'Save settings')));

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = form.querySelector('[type="submit"]');
    const value = (name) => form.elements.namedItem(name).value;
    const raw = {
      termLabel: value('termLabel'),
      deadline: value('deadline'),
      contactEmail: value('contactEmail'),
      dates: candidateDates().filter((d) => !excluded.has(d)),
      dayStart: value('dayStart'),
      dayEnd: value('dayEnd'),
      timezoneLabel: value('timezoneLabel'),
      slotMinutes: value('slotMinutes'),
      defenseMinutes: value('defenseMinutes'),
      bufferMinutes: value('bufferMinutes'),
      rooms: value('rooms'),
    };
    const { ok, errors } = normalizeSettings(raw);
    showSettingsErrors(form, ok ? {} : errors);
    if (!ok) return;
    btn.disabled = true;
    try {
      const res = await api('/api/admin/settings', { method: 'PUT', body: { settings: raw }, passcode: state.pass });
      setData({ ...state.data, settings: res.settings }, { keepPlan: true });
      render();
      toast('Settings saved. The form now shows the new defense window.', { tone: 'success' });
    } catch (err) {
      if (err.fields) showSettingsErrors(form, err.fields);
      else handleError(err);
    } finally {
      btn.disabled = false;
    }
  });

  panel.replaceChildren(h('div', { class: 'section-head' }, h('div', {},
    h('h2', {}, 'Defense window'),
    h('p', { class: 'muted' }, 'These settings control the dates and times on the form and how defenses are scheduled.'))), form);
}

function showSettingsErrors(form, errors) {
  for (const el of form.querySelectorAll('[data-field]')) {
    const key = el.dataset.field;
    const msg = el.querySelector('.field-error');
    const message = errors[key];
    el.classList.toggle('has-error', Boolean(message));
    if (msg) {
      msg.textContent = message ?? '';
      msg.hidden = !message;
    }
  }
  const firstKey = Object.keys(errors)[0];
  if (firstKey) {
    form.querySelector(`[data-field="${firstKey}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    toast('Please fix the highlighted settings.', { tone: 'error' });
  }
}
