/**
 * Availability form: role → details → grid → submit.
 * Drafts autosave to this browser so a refresh never loses work.
 */
import { AvailabilityGrid } from './grid.js';
import { $, $$, api, formatHours, h, hydrateIcons, icon, plural, toast } from './ui.js';
import { commonStarts, formatDate, formatRange, hoursFor, toRanges } from './shared/slots.js';
import { validateSubmission } from './shared/validate.js';

const DRAFT_KEY = 'honors-defense:draft:v1';
const LAST_KEY = 'honors-defense:last:v1';
const FIELD_ORDER = ['role', 'name', 'email', 'department', 'advisorName', 'advisorEmail', 'slots'];
const TEXT_FIELDS = ['name', 'email', 'department', 'advisorName', 'advisorEmail', 'notes'];

const form = $('#availability-form');
const state = { settings: null, grid: null, attempted: false, busy: false, shownErrors: new Set() };

hydrateIcons();
init();

async function init() {
  try {
    const { settings, storage } = await api('/api/config');
    state.settings = settings;
    $('#dev-banner').hidden = storage !== 'local';
  } catch (err) {
    $('#loading').hidden = true;
    $('#load-error-message').textContent = err.message;
    $('#load-error').hidden = false;
    return;
  }

  renderFacts();
  state.grid = new AvailabilityGrid($('#grid'), {
    settings: state.settings,
    label: 'Your availability. Each cell is a time slot; selected cells are times you are free.',
    onChange: () => {
      updateSummary();
      saveDraft();
      revalidate();
    },
  });
  bindForm();
  restore();
  updateSummary();
  $('#loading').hidden = true;
  form.hidden = false;
}

// ── Intro ─────────────────────────────────────────────────────

function renderFacts() {
  const s = state.settings;
  $('[data-term]').textContent = s.termLabel ? `${s.termLabel} · Honors portfolio defenses` : 'Honors portfolio defenses';
  const first = s.dates[0];
  const last = s.dates.at(-1);
  const today = new Date().toISOString().slice(0, 10);
  const facts = [];
  if (s.deadline) {
    const text = s.deadline < today
      ? `The response deadline was ${formatDate(s.deadline, { long: true })}. You can still respond.`
      : `Please respond by ${formatDate(s.deadline, { long: true })}`;
    facts.push(h('li', { class: 'is-key' }, icon('clock'), text));
  }
  facts.push(h('li', {}, icon('calendar'), first === last ? `Defenses on ${formatDate(first)}` : `Defenses ${formatDate(first)} – ${formatDate(last)}`));
  facts.push(h('li', {}, icon('timer'), `${s.defenseMinutes}-minute defenses`));
  facts.push(h('li', {}, icon('globe'), `Times are ${s.timezoneLabel}`));
  $('#facts').replaceChildren(...facts);
  $$('[data-defense-minutes]').forEach((el) => (el.textContent = s.defenseMinutes));

  if (s.contactEmail) {
    const link = $('[data-contact-link]');
    link.href = `mailto:${s.contactEmail}`;
    link.textContent = s.contactEmail;
    $('[data-contact]').hidden = false;
  }
}

// ── Role ──────────────────────────────────────────────────────

function setRole(role) {
  form.dataset.role = role ?? '';
  $$('[data-needs-role]').forEach((el) => (el.hidden = !role));
  for (const el of $$('[data-role-only]')) el.hidden = el.dataset.roleOnly !== role;
  $('#details-intro').textContent = role === 'advisor'
    ? 'Faculty only need to give their university email. Your students enter your name and email, and we use it to match your times with theirs.'
    : 'We use these to match you with your faculty advisor and contact you about your defense.';
}

// ── Reading & filling fields ──────────────────────────────────

function collect() {
  const role = form.elements.role.value || null;
  const value = (id) => $(`#${id}`).value;
  const student = role === 'student';
  return {
    role,
    name: student ? value('name') : '',
    email: value('email'),
    department: student ? value('department') : '',
    advisorName: student ? value('advisorName') : '',
    advisorEmail: student ? value('advisorEmail') : '',
    notes: value('notes'),
    slots: state.grid.value(),
    website: value('website'),
  };
}

/** Everything typed so far, both roles included, for the draft. */
function snapshot() {
  const fields = Object.fromEntries(TEXT_FIELDS.map((id) => [id, $(`#${id}`).value]));
  return { role: form.elements.role.value || null, ...fields, slots: state.grid.value() };
}

function fill(data) {
  if (data.role) {
    const radio = $(`#role-${data.role}`);
    if (radio) radio.checked = true;
  }
  for (const id of TEXT_FIELDS) if (typeof data[id] === 'string') $(`#${id}`).value = data[id];
  setRole(data.role);
  state.grid.setValue(data.slots ?? []);
  updateSummary();
}

// ── Drafts ────────────────────────────────────────────────────

let draftTimer;
function saveDraft() {
  clearTimeout(draftTimer);
  draftTimer = setTimeout(() => {
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify(snapshot()));
    } catch { /* private mode or storage full: drafts are a nicety */ }
  }, 300);
}

function readStored(key) {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null');
  } catch {
    return null;
  }
}

function restore() {
  const draft = readStored(DRAFT_KEY);
  const last = readStored(LAST_KEY);
  const data = draft ?? last;
  if (!data) return;
  fill(data);
  $('#restore-text').textContent = draft
    ? 'We restored the answers you hadn’t submitted yet.'
    : 'Welcome back. We filled in your last response. Submitting again replaces it.';
  $('#restore-notice').hidden = false;
}

function startOver() {
  localStorage.removeItem(DRAFT_KEY);
  localStorage.removeItem(LAST_KEY);
  form.reset();
  state.grid.setValue([]);
  setRole(null);
  clearErrors();
  state.attempted = false;
  updateSummary();
  $('#restore-notice').hidden = true;
  $('#role-student').focus();
  toast('Cleared. You’re starting fresh.');
}

// ── Grid summary ──────────────────────────────────────────────

function updateSummary() {
  const s = state.settings;
  const keys = state.grid.value();
  const status = $('#grid-status');
  const days = $('#grid-days');
  if (!keys.length) {
    status.replaceChildren(h('span', { class: 'muted' }, 'No times marked yet.'));
    days.replaceChildren();
    return;
  }
  const ranges = toRanges(keys, s);
  const fits = commonStarts([new Set(keys)], s).length > 0;
  status.replaceChildren(
    h('span', {}, h('strong', {}, `${formatHours(hoursFor(keys, s))} marked`), ` across ${plural(ranges.length, 'day')}.`),
    h('span', { class: `fit ${fits ? 'is-ok' : 'is-warn'}` },
      icon(fits ? 'check' : 'alert'),
      fits ? `Long enough for a ${s.defenseMinutes}-minute defense.` : `Mark at least ${s.defenseMinutes} minutes in a row so a defense fits.`),
  );
  days.replaceChildren(...ranges.map(({ date, ranges: rs }) =>
    h('li', {}, h('strong', {}, formatDate(date)), rs.map((r) => formatRange(r.start, r.end)).join(', '))));
}

// ── Errors ────────────────────────────────────────────────────

const focusTarget = {
  role: () => $('#role-student'),
  slots: () => state.grid,
};

function focusField(key) {
  const target = focusTarget[key]?.() ?? $(`#${key}`);
  target?.focus();
  (key === 'slots' ? $('#grid') : target)?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
}

function setFieldError(key, message) {
  const msg = $(`#${key}-error`);
  if (msg) {
    msg.textContent = message;
    msg.hidden = false;
  }
  $(`[data-field="${key}"]`)?.classList.add('has-error');
  $(`#${key}`)?.setAttribute('aria-invalid', 'true');
  state.shownErrors.add(key);
}

function clearFieldError(key) {
  const msg = $(`#${key}-error`);
  if (msg) {
    msg.textContent = '';
    msg.hidden = true;
  }
  $(`[data-field="${key}"]`)?.classList.remove('has-error');
  $(`#${key}`)?.removeAttribute('aria-invalid');
  state.shownErrors.delete(key);
}

function clearErrors() {
  for (const key of [...state.shownErrors]) clearFieldError(key);
  $('#error-summary').hidden = true;
}

function renderSummary(errors, { title = 'There’s a problem', focus = false } = {}) {
  const keys = FIELD_ORDER.filter((k) => errors[k]);
  const items = keys.length
    ? keys.map((k) => h('li', {}, h('a', { href: `#${k}`, onclick: (e) => { e.preventDefault(); focusField(k); } }, errors[k])))
    : Object.values(errors).map((m) => h('li', {}, m));
  $('#error-summary-title').lastChild.textContent = ` ${title}`;
  $('#error-list').replaceChildren(...items);
  const summary = $('#error-summary');
  summary.hidden = items.length === 0;
  if (focus && items.length) {
    summary.focus();
    summary.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }
}

function showErrors(errors) {
  clearErrors();
  for (const key of FIELD_ORDER) if (errors[key]) setFieldError(key, errors[key]);
  renderSummary(errors, { focus: true });
}

/** After a failed submit, clear errors as people fix them (but don't add new ones yet). */
function revalidate() {
  if (!state.attempted || !state.shownErrors.size) return;
  const { errors } = validateSubmission(collect(), state.settings);
  for (const key of [...state.shownErrors]) {
    if (errors[key]) setFieldError(key, errors[key]);
    else clearFieldError(key);
  }
  const remaining = Object.fromEntries([...state.shownErrors].map((k) => [k, errors[k]]));
  renderSummary(remaining);
}

// ── Submit ────────────────────────────────────────────────────

function setBusy(busy) {
  state.busy = busy;
  const btn = $('#submit-btn');
  btn.disabled = busy;
  form.setAttribute('aria-busy', String(busy));
  btn.replaceChildren(...(busy ? [h('span', { class: 'spinner', 'aria-hidden': 'true' }), 'Sending…'] : ['Submit availability']));
}

async function onSubmit(event) {
  event.preventDefault();
  if (state.busy) return;
  state.attempted = true;
  const payload = collect();
  const { ok, errors } = validateSubmission(payload, state.settings);
  if (!ok) return showErrors(errors);

  clearErrors();
  setBusy(true);
  try {
    const result = await api('/api/submit', { method: 'POST', body: payload });
    clearTimeout(draftTimer); // a pending autosave must not resurrect the draft
    try {
      localStorage.setItem(LAST_KEY, JSON.stringify(snapshot()));
      localStorage.removeItem(DRAFT_KEY);
    } catch { /* ignore */ }
    showSuccess(payload, result.status);
  } catch (err) {
    if (err.fields) showErrors(err.fields);
    else renderSummary({ server: err.message }, { title: 'We couldn’t send your availability', focus: true });
  } finally {
    setBusy(false);
  }
}

function showSuccess(p, status) {
  const thanks = p.name.trim() ? `Thanks, ${p.name.trim().split(/\s+/)[0]}.` : 'Thank you.';
  $('#success-title').textContent = status === 'updated'
    ? `${thanks} We updated your availability.`
    : `${thanks} Your availability is in.`;
  $('#success-next').textContent = p.role === 'student'
    ? 'Once your advisor responds, Honors Program staff will find a time that works for both of you and email you the details.'
    : 'Once your students respond, Honors Program staff will match your times with theirs and email you the defense details.';

  const s = state.settings;
  const rows = [['Role', p.role === 'student' ? 'Honors student' : 'Faculty advisor']];
  if (p.role === 'student') rows.push(['Name', p.name], ['Major', p.department]);
  rows.push(['Email', p.email.trim().toLowerCase()]);
  if (p.role === 'student') rows.push(['Advisor', `${p.advisorName} (${p.advisorEmail.trim().toLowerCase()})`]);
  rows.push(['Available', h('ul', {}, toRanges(p.slots, s).map(({ date, ranges }) =>
    h('li', {}, `${formatDate(date)}: ${ranges.map((r) => formatRange(r.start, r.end)).join(', ')}`)))]);
  if (p.notes.trim()) rows.push(['Notes', p.notes.trim()]);
  $('#recap').replaceChildren(...rows.flatMap(([dt, dd]) => [h('dt', {}, dt), h('dd', {}, dd)]));

  form.hidden = true;
  $('#restore-notice').hidden = true;
  const panel = $('#success');
  panel.hidden = false;
  panel.focus();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

// ── Wiring ────────────────────────────────────────────────────

function bindForm() {
  form.addEventListener('submit', onSubmit);

  form.addEventListener('change', (e) => {
    if (e.target.name === 'role') {
      setRole(e.target.value);
      $('#step-details').scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    saveDraft();
    revalidate();
  });
  form.addEventListener('input', () => {
    saveDraft();
    revalidate();
  });

  $('#select-all').addEventListener('click', () => state.grid.selectAll());
  $('#clear-all').addEventListener('click', () => {
    const before = state.grid.value();
    if (!before.length) return;
    state.grid.clear();
    toast('Cleared all marked times.', { action: { label: 'Undo', onClick: () => { state.grid.setValue(before); state.grid.emit(); } } });
  });

  $('#start-fresh').addEventListener('click', startOver);
  $('#edit-response').addEventListener('click', () => {
    $('#success').hidden = true;
    form.hidden = false;
    $('#step-role').scrollIntoView({ block: 'start' });
    $(`#role-${form.elements.role.value || 'student'}`).focus();
  });
}
