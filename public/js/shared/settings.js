/**
 * The defense window staff configure each term. Stored in the Settings tab of
 * the Google Sheet (or data/settings.json locally) and edited from /admin.
 */
import { expandDates, isValidDate, timesOfDay, toMinutes } from './slots.js';
import { EMAIL_RE } from './validate.js';

export const DEFAULT_SETTINGS = Object.freeze({
  termLabel: 'Spring 2027',
  dates: expandDates('2027-04-19', '2027-04-30'),
  dayStart: '09:00',
  dayEnd: '17:00',
  slotMinutes: 30,
  defenseMinutes: 30,
  bufferMinutes: 0,
  rooms: ['Room 1'],
  deadline: '',
  contactEmail: '',
  timezoneLabel: 'Central Time',
});

/** Shown in the Settings tab so staff can edit it directly if they prefer. */
export const SETTING_HELP = Object.freeze({
  termLabel: 'Shown at the top of the form, e.g. "Spring 2027".',
  dates: 'Defense dates as YYYY-MM-DD, separated by commas.',
  dayStart: 'First time shown each day, 24-hour (e.g. 09:00).',
  dayEnd: 'Time the last defense must end by, 24-hour (e.g. 17:00).',
  slotMinutes: 'Grid step in minutes: 15, 30 or 60.',
  defenseMinutes: 'Length of one defense in minutes (a multiple of the grid step).',
  bufferMinutes: 'Break kept free after each defense for the same advisor and room.',
  rooms: 'Rooms that can host defenses at the same time, separated by semicolons.',
  deadline: 'Optional response deadline as YYYY-MM-DD.',
  contactEmail: 'Optional email shown on the form for questions.',
  timezoneLabel: 'Shown next to times, e.g. "Central Time".',
});

const list = (value, separator) =>
  (Array.isArray(value) ? value : String(value ?? '').split(separator)).map((x) => String(x).trim()).filter(Boolean);

const text = (value, max) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

/** Accepts "9:00", "09:00", "9:00:00" and "9:00 AM" (what a spreadsheet may hand back). */
function parseTime(value) {
  const m = String(value ?? '').trim().match(/^(\d{1,2}):(\d{2})(?::\d{2})?\s*([ap]\.?m\.?)?$/i);
  if (!m) return null;
  let h = Number(m[1]);
  const min = Number(m[2]);
  if (m[3]) {
    const pm = /^p/i.test(m[3]);
    if (h < 1 || h > 12) return null;
    h = (h % 12) + (pm ? 12 : 0);
  }
  if (h > 23 || min > 59) return null;
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

/**
 * Coerce raw settings (form fields or spreadsheet cells) into a valid object.
 * Invalid fields fall back to defaults and are reported in `errors`.
 */
export function normalizeSettings(input = {}) {
  const d = DEFAULT_SETTINGS;
  const out = { ...d, dates: [...d.dates], rooms: [...d.rooms] };
  const errors = {};
  const has = (key) => input[key] !== undefined && input[key] !== null;

  if (has('termLabel')) out.termLabel = text(input.termLabel, 60);

  if (has('dates')) {
    const raw = list(input.dates, /[\s,;]+/);
    const valid = [...new Set(raw.filter(isValidDate))].sort();
    if (!valid.length) errors.dates = 'Choose at least one defense date.';
    else if (valid.length > 60) errors.dates = 'Choose 60 or fewer defense dates.';
    else {
      out.dates = valid;
      if (valid.length < raw.length) errors.dates = 'Some dates were not valid. Use the format YYYY-MM-DD.';
    }
  }

  for (const key of ['dayStart', 'dayEnd']) {
    if (!has(key)) continue;
    const time = parseTime(input[key]);
    if (time) out[key] = time;
    else errors[key] = 'Use a time like 09:00.';
  }
  if (toMinutes(out.dayEnd) <= toMinutes(out.dayStart)) {
    errors.dayEnd = 'The day must end after it starts.';
    out.dayStart = d.dayStart;
    out.dayEnd = d.dayEnd;
  }

  if (has('slotMinutes')) {
    const v = Number(input.slotMinutes);
    if ([15, 30, 60].includes(v)) out.slotMinutes = v;
    else errors.slotMinutes = 'Choose 15, 30 or 60 minutes.';
  }

  if (has('defenseMinutes')) {
    const v = Number(input.defenseMinutes);
    if (Number.isInteger(v) && v >= 15 && v <= 240) out.defenseMinutes = v;
    else errors.defenseMinutes = 'Choose a length between 15 and 240 minutes.';
  }
  if (out.defenseMinutes % out.slotMinutes) {
    errors.defenseMinutes = `The defense length must be a multiple of ${out.slotMinutes} minutes.`;
    out.defenseMinutes = Math.ceil(out.defenseMinutes / out.slotMinutes) * out.slotMinutes;
  }
  if (out.defenseMinutes > toMinutes(out.dayEnd) - toMinutes(out.dayStart)) {
    errors.defenseMinutes = 'A defense must fit inside the daily hours.';
  }

  if (has('bufferMinutes')) {
    const v = Number(input.bufferMinutes);
    if (Number.isInteger(v) && v >= 0 && v <= 120) out.bufferMinutes = v;
    else errors.bufferMinutes = 'Choose a break between 0 and 120 minutes.';
  }
  if (out.bufferMinutes % out.slotMinutes) {
    errors.bufferMinutes = `The break must be a multiple of ${out.slotMinutes} minutes.`;
    out.bufferMinutes = Math.ceil(out.bufferMinutes / out.slotMinutes) * out.slotMinutes;
  }

  if (has('rooms')) {
    const rooms = [...new Set(list(input.rooms, /[\n;]+/).map((r) => text(r, 60)))];
    if (!rooms.length) errors.rooms = 'Add at least one room.';
    else if (rooms.length > 10) errors.rooms = 'Add 10 or fewer rooms.';
    else out.rooms = rooms;
  }

  if (has('deadline')) {
    const v = String(input.deadline).trim();
    if (!v || isValidDate(v)) out.deadline = v;
    else errors.deadline = 'Use a date like 2027-04-02, or leave it blank.';
  }

  if (has('contactEmail')) {
    const v = String(input.contactEmail).trim().toLowerCase();
    if (!v || EMAIL_RE.test(v)) out.contactEmail = v;
    else errors.contactEmail = 'Enter a valid email address, or leave it blank.';
  }

  if (has('timezoneLabel')) out.timezoneLabel = text(input.timezoneLabel, 40) || d.timezoneLabel;

  if (out.dates.length * timesOfDay(out).length > 3000) {
    errors.dates = 'That window has too many time slots. Use fewer dates or a longer grid step.';
  }

  return { ok: Object.keys(errors).length === 0, value: out, errors };
}
