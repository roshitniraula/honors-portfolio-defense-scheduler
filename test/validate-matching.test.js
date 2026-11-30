import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildModel } from '../public/js/shared/matching.js';
import { validateSubmission } from '../public/js/shared/validate.js';

const settings = { dates: ['2027-04-19', '2027-04-20'], dayStart: '09:00', dayEnd: '12:00', slotMinutes: 30, defenseMinutes: 30 };
const block = (date, ...times) => times.map((t) => `${date}T${t}`);

const student = {
  role: 'student', name: '  Ada   Lovelace ', email: 'ADA@go.minnstate.edu', department: 'Mathematics',
  advisorName: 'Dr. Babbage', advisorEmail: 'babbage@mnsu.edu',
  slots: [...block('2027-04-19', '09:00', '09:30'), 'bogus', '2030-01-01T09:00'],
};
const advisor = { role: 'advisor', email: 'Babbage@mnsu.edu', slots: block('2027-04-19', '09:30', '10:00') };

test('valid student submission is cleaned up', () => {
  const { ok, value } = validateSubmission(student, settings);
  assert.equal(ok, true);
  assert.equal(value.name, 'Ada Lovelace');
  assert.equal(value.email, 'ada@go.minnstate.edu');
  assert.deepEqual(value.slots, block('2027-04-19', '09:00', '09:30'), 'drops slots outside the window');
  assert.equal('thesisTitle' in value, false, 'thesis title is no longer collected');
});

test('faculty only need an email (and their times)', () => {
  const { ok, value } = validateSubmission(advisor, settings);
  assert.equal(ok, true);
  assert.equal(value.email, 'babbage@mnsu.edu');
  // Anything extra a client sends is dropped.
  const extra = validateSubmission({ ...advisor, name: 'Someone', department: 'Math', advisorEmail: 'x@y.edu' }, settings).value;
  assert.equal(extra.name, '');
  assert.equal(extra.department, '');
  assert.equal(extra.advisorEmail, '');
});

test('missing fields produce readable errors', () => {
  const { ok, errors } = validateSubmission({ role: 'student', email: 'not-an-email', slots: [] }, settings);
  assert.equal(ok, false);
  for (const key of ['name', 'email', 'department', 'advisorName', 'advisorEmail', 'slots']) {
    assert.ok(errors[key], `expected an error for ${key}`);
  }
  assert.ok(validateSubmission({}, settings).errors.role);
  assert.ok(validateSubmission({ ...student, advisorEmail: student.email }, settings).errors.advisorEmail);
  assert.ok(validateSubmission({ ...student, advisorName: ' ' }, settings).errors.advisorName, 'advisor name is required');
  assert.ok(validateSubmission({ role: 'advisor', slots: advisor.slots }, settings).errors.email);
  assert.deepEqual(Object.keys(validateSubmission({ role: 'advisor', email: 'a@mnsu.edu', slots: [] }, settings).errors), ['slots']);
});

test('a longer defense needs a long enough block', () => {
  const long = { ...settings, defenseMinutes: 60 };
  const { errors } = validateSubmission({ ...student, slots: block('2027-04-19', '09:00') }, long);
  assert.match(errors.slots, /60-minute block/);
});

test('buildModel pairs students with advisors and names advisors from student entries', () => {
  const s = { ...validateSubmission(student, settings).value, updatedAt: '1' };
  const a = { ...validateSubmission(advisor, settings).value, updatedAt: '1' };
  const model = buildModel([s, a], settings);
  assert.equal(model.pairs.length, 1);
  const [pair] = model.pairs;
  assert.equal(pair.status, 'ready');
  assert.equal(pair.advisor.name, 'Dr. Babbage', 'faculty give no name, so the student’s entry is used');
  assert.deepEqual(pair.starts, ['2027-04-19T09:30']);
  assert.deepEqual(model.counts, { students: 1, advisors: 1, ready: 1, noOverlap: 0, waiting: 0 });
});

test('buildModel keeps the newest response and reports advisors who have not responded', () => {
  const s = { ...validateSubmission(student, settings).value, updatedAt: '2' };
  const old = { ...s, slots: [], updatedAt: '1' };
  const model = buildModel([old, s], settings);
  assert.equal(model.pairs.length, 1);
  assert.equal(model.pairs[0].status, 'waiting');
  assert.deepEqual(model.waitingAdvisors, [{ name: 'Dr. Babbage', email: 'babbage@mnsu.edu', students: ['Ada Lovelace'] }]);

  const lonely = { ...validateSubmission({ role: 'advisor', email: 'solo@mnsu.edu', slots: advisor.slots }, settings).value, updatedAt: '1' };
  assert.equal(buildModel([lonely], settings).advisors[0].name, 'solo@mnsu.edu', 'falls back to the email');
});
