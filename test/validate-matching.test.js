import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildModel } from '../public/js/shared/matching.js';
import { validateSubmission } from '../public/js/shared/validate.js';

const settings = { dates: ['2027-04-12', '2027-04-13'], dayStart: '09:00', dayEnd: '12:00', slotMinutes: 30, defenseMinutes: 60 };
const block = (date, ...times) => times.map((t) => `${date}T${t}`);

const student = {
  role: 'student', name: '  Ada   Lovelace ', email: 'ADA@go.minnstate.edu', department: 'Mathematics',
  thesisTitle: 'Notes on the Analytical Engine', advisorName: 'Dr. Babbage', advisorEmail: 'babbage@mnsu.edu',
  slots: [...block('2027-04-12', '09:00', '09:30', '10:00'), 'bogus', '2030-01-01T09:00'],
};
const advisor = {
  role: 'advisor', name: 'Charles Babbage', email: 'babbage@mnsu.edu', department: 'Mathematics',
  students: [{ name: 'Ada Lovelace', email: '' }, { name: 'Grace Hopper', email: 'grace@go.minnstate.edu' }, { name: '', email: '' }],
  slots: block('2027-04-12', '09:30', '10:00', '10:30'),
};

test('valid student submission is cleaned up', () => {
  const { ok, value } = validateSubmission(student, settings);
  assert.equal(ok, true);
  assert.equal(value.name, 'Ada Lovelace');
  assert.equal(value.email, 'ada@go.minnstate.edu');
  assert.deepEqual(value.slots, block('2027-04-12', '09:00', '09:30', '10:00'), 'drops slots outside the window');
  assert.deepEqual(value.students, []);
});

test('valid advisor submission drops empty student rows', () => {
  const { ok, value } = validateSubmission(advisor, settings);
  assert.equal(ok, true);
  assert.equal(value.students.length, 2);
  assert.equal(value.thesisTitle, '');
});

test('missing fields produce readable errors', () => {
  const { ok, errors } = validateSubmission({ role: 'student', email: 'not-an-email', slots: block('2027-04-12', '09:00') }, settings);
  assert.equal(ok, false);
  for (const key of ['name', 'email', 'department', 'thesisTitle', 'advisorName', 'advisorEmail', 'slots']) {
    assert.ok(errors[key], `expected an error for ${key}`);
  }
  assert.match(errors.slots, /60-minute block/);
  assert.ok(validateSubmission({}, settings).errors.role);
  assert.ok(validateSubmission({ ...student, advisorEmail: student.email }, settings).errors.advisorEmail);
  assert.ok(validateSubmission({ ...advisor, students: [] }, settings).errors.students);
});

test('buildModel pairs students with advisors and finds shared starts', () => {
  const s = validateSubmission(student, settings).value;
  const a = validateSubmission(advisor, settings).value;
  const model = buildModel([{ ...s, updatedAt: '1' }, { ...a, updatedAt: '1' }], settings);
  assert.equal(model.pairs.length, 1);
  const [pair] = model.pairs;
  assert.equal(pair.status, 'ready');
  assert.equal(pair.matchedBy, 'email');
  assert.deepEqual(pair.starts, ['2027-04-12T09:30']);
  assert.deepEqual(model.waitingStudents.map((x) => x.name), ['Grace Hopper']);
  assert.deepEqual(model.counts, { students: 1, advisors: 1, ready: 1, noOverlap: 0, waiting: 0 });
});

test('buildModel falls back to the advisor list and keeps the newest response', () => {
  const s = { ...validateSubmission(student, settings).value, advisorEmail: 'typo@mnsu.edu', updatedAt: '2' };
  const old = { ...s, slots: [], updatedAt: '1' };
  const a = { ...validateSubmission(advisor, settings).value, updatedAt: '1' };
  const model = buildModel([old, s, a], settings);
  assert.equal(model.pairs.length, 1);
  assert.equal(model.pairs[0].matchedBy, 'advisor-list');
  assert.equal(model.pairs[0].status, 'ready');
});

test('buildModel reports advisors who have not responded', () => {
  const s = { ...validateSubmission(student, settings).value, updatedAt: '1' };
  const model = buildModel([s], settings);
  assert.equal(model.pairs[0].status, 'waiting');
  assert.deepEqual(model.waitingAdvisors, [{ name: 'Dr. Babbage', email: 'babbage@mnsu.edu', students: ['Ada Lovelace'] }]);
});
