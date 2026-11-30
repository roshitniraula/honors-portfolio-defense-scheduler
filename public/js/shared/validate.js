/**
 * Submission validation shared by the form (instant feedback) and the API
 * (the rule that counts). Messages are written to be shown to people as-is.
 */
import { commonStarts, windowKeys } from './slots.js';

export const LIMITS = Object.freeze({ name: 100, email: 254, text: 200, title: 300, notes: 1000, students: 15 });

export const EMAIL_RE = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[a-z]{2,}$/i;

export const normalizeEmail = (value) => String(value ?? '').trim().toLowerCase();

/** One line of text: control characters and runs of spaces collapsed. */
export const cleanLine = (value, max = LIMITS.text) =>
  String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

/** Multi-line text: keeps line breaks, drops other control characters. */
export const cleanBlock = (value, max = LIMITS.notes) =>
  String(value ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, max);

/** Loose key for matching names typed by different people. */
export const nameKey = (value) => cleanLine(value).toLowerCase();

const EMAIL_HINT = 'Enter an email address in the format name@mnsu.edu.';

export function validateSubmission(input, settings) {
  const data = input && typeof input === 'object' ? input : {};
  const errors = {};
  const role = data.role === 'student' || data.role === 'advisor' ? data.role : null;

  const value = {
    role,
    name: cleanLine(data.name, LIMITS.name),
    email: normalizeEmail(data.email).slice(0, LIMITS.email),
    department: cleanLine(data.department),
    advisorName: '',
    advisorEmail: '',
    notes: cleanBlock(data.notes),
    slots: [],
  };

  if (!role) errors.role = 'Choose whether you are a student or a faculty advisor.';
  if (!value.email) errors.email = 'Enter your university email address.';
  else if (!EMAIL_RE.test(value.email)) errors.email = EMAIL_HINT;

  // Faculty only give their email (plus availability); students give the rest.
  if (role === 'advisor') {
    value.name = '';
    value.department = '';
  }

  if (role === 'student') {
    value.advisorName = cleanLine(data.advisorName, LIMITS.name);
    value.advisorEmail = normalizeEmail(data.advisorEmail).slice(0, LIMITS.email);
    if (!value.name) errors.name = 'Enter your full name.';
    if (!value.department) errors.department = 'Enter your major.';
    if (!value.advisorName) errors.advisorName = 'Enter your faculty advisor’s name.';
    if (!value.advisorEmail) errors.advisorEmail = 'Enter your faculty advisor’s email address.';
    else if (!EMAIL_RE.test(value.advisorEmail)) errors.advisorEmail = EMAIL_HINT;
    else if (value.advisorEmail === value.email) errors.advisorEmail = 'Enter your advisor’s email address, not your own.';
  }

  const allowed = new Set(windowKeys(settings));
  const slots = Array.isArray(data.slots) ? data.slots : [];
  value.slots = [...new Set(slots.filter((k) => typeof k === 'string' && allowed.has(k)))].sort();
  if (!value.slots.length) errors.slots = 'Mark the times you are available on the grid.';
  else if (!commonStarts([new Set(value.slots)], settings).length)
    errors.slots = `Mark at least one ${settings.defenseMinutes}-minute block in a row so a defense can fit.`;

  return { ok: Object.keys(errors).length === 0, value, errors };
}
