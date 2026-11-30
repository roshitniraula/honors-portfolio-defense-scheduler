/**
 * How records map to spreadsheet rows. Column order matters: staff may add
 * their own columns to the right, but shouldn't reorder these.
 */
import { DEFAULT_SETTINGS, SETTING_HELP } from '../public/js/shared/settings.js';
import { TIME_RE, describeAvailability, formatDate, formatTime, hoursFor, isValidDate } from '../public/js/shared/slots.js';
import { cleanLine, normalizeEmail } from '../public/js/shared/validate.js';

export const TABS = Object.freeze({ submissions: 'Submissions', schedule: 'Schedule', settings: 'Settings', log: 'Log' });

export const HEADERS = Object.freeze({
  [TABS.submissions]: [
    'Last Updated', 'Role', 'Name', 'Email', 'Major', 'Advisor Name', 'Advisor Email',
    'Hours Available', 'Availability', 'Notes', 'First Submitted', 'Slot Keys (do not edit)',
  ],
  [TABS.schedule]: [
    'Date', 'Start', 'End', 'Room', 'Student', 'Student Email', 'Advisor', 'Advisor Email', 'Locked',
    'Start Key (do not edit)',
  ],
  [TABS.settings]: ['Setting', 'Value', 'What it means'],
  [TABS.log]: ['Received', 'Result', 'Role', 'Name', 'Email', 'Slots Marked'],
});

const cell = (row, i) => (row?.[i] == null ? '' : String(row[i]).trim());

export function submissionToRow(s, settings) {
  return [
    s.updatedAt,
    s.role === 'advisor' ? 'Advisor' : 'Student',
    s.name,
    s.email,
    s.department,
    s.advisorName,
    s.advisorEmail,
    hoursFor(s.slots, settings),
    describeAvailability(s.slots, settings),
    s.notes,
    s.createdAt || s.updatedAt,
    s.slots.join(' '),
  ];
}

export function rowToSubmission(row) {
  return {
    updatedAt: cell(row, 0),
    role: /^adv/i.test(cell(row, 1)) ? 'advisor' : 'student',
    name: cell(row, 2),
    email: normalizeEmail(cell(row, 3)),
    department: cell(row, 4),
    advisorName: cell(row, 5),
    advisorEmail: normalizeEmail(cell(row, 6)),
    notes: cell(row, 9),
    createdAt: cell(row, 10),
    slots: cell(row, 11).split(/[\s,]+/).filter(Boolean),
  };
}

/** Schedule rows come from the dashboard: check them before they hit the sheet. */
export function sanitizeScheduleRow(r) {
  if (!r || typeof r !== 'object') return null;
  const start = String(r.start ?? '');
  const [date, startTime = ''] = start.split('T');
  const endTime = String(r.endTime ?? '');
  if (!isValidDate(date) || !TIME_RE.test(startTime) || !TIME_RE.test(endTime)) return null;
  return {
    start,
    date,
    startTime,
    endTime,
    room: cleanLine(r.room, 60),
    studentName: cleanLine(r.studentName, 100),
    studentEmail: normalizeEmail(r.studentEmail).slice(0, 254),
    advisorName: cleanLine(r.advisorName, 100),
    advisorEmail: normalizeEmail(r.advisorEmail).slice(0, 254),
    locked: r.locked === true,
  };
}

export function scheduleToRow(r) {
  return [
    formatDate(r.date, { long: true, year: true }),
    formatTime(r.startTime),
    formatTime(r.endTime),
    r.room,
    r.studentName,
    r.studentEmail,
    r.advisorName,
    r.advisorEmail,
    r.locked ? 'Yes' : '',
    r.start,
  ];
}

export function rowToSchedule(row) {
  const start = cell(row, 9);
  const [date = '', startTime = ''] = start.split('T');
  return {
    start,
    date,
    startTime,
    room: cell(row, 3),
    studentName: cell(row, 4),
    studentEmail: normalizeEmail(cell(row, 5)),
    advisorName: cell(row, 6),
    advisorEmail: normalizeEmail(cell(row, 7)),
    locked: /^(y|true|1)/i.test(cell(row, 8)),
  };
}

const SETTING_KEYS = Object.keys(SETTING_HELP);

export function settingsToRows(settings = DEFAULT_SETTINGS) {
  return SETTING_KEYS.map((key) => {
    const value = settings[key];
    const text = Array.isArray(value) ? value.join(key === 'rooms' ? '; ' : ', ') : String(value ?? '');
    return [key, text, SETTING_HELP[key]];
  });
}

/** First row for each known key wins, so stray rows further down can't override it. */
export function rowsToSettings(rows) {
  const raw = {};
  for (const row of rows) {
    const key = cell(row, 0);
    if (SETTING_KEYS.includes(key) && !(key in raw)) raw[key] = cell(row, 1);
  }
  return raw;
}

export const logToRow = (entry) => [entry.at, entry.status, entry.role, entry.name, entry.email, entry.slots];
