import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  commonStarts, defenseKeys, describeAvailability, expandDates, formatDate, formatRange, formatTime, isValidDate, timesOfDay,
  toRanges, windowKeys,
} from '../public/js/shared/slots.js';
import { normalizeSettings } from '../public/js/shared/settings.js';

const settings = { dates: ['2027-04-12', '2027-04-13'], dayStart: '09:00', dayEnd: '11:00', slotMinutes: 30, defenseMinutes: 60 };

test('times and keys cover the window', () => {
  assert.deepEqual(timesOfDay(settings), ['09:00', '09:30', '10:00', '10:30']);
  assert.equal(windowKeys(settings).length, 8);
  assert.equal(windowKeys(settings)[0], '2027-04-12T09:00');
});

test('formatting is time-zone independent', () => {
  assert.equal(formatDate('2027-04-12'), 'Mon, Apr 12');
  assert.equal(formatDate('2027-04-12', { long: true, year: true }), 'Monday, April 12, 2027');
  assert.equal(formatTime('00:30'), '12:30 AM');
  assert.equal(formatTime('13:05'), '1:05 PM');
  assert.equal(formatRange('09:00', '11:30'), '9:00 – 11:30 AM');
  assert.equal(formatRange('11:00', '13:00'), '11:00 AM – 1:00 PM');
});

test('date helpers', () => {
  assert.equal(isValidDate('2027-02-29'), false);
  assert.equal(isValidDate('2028-02-29'), true);
  assert.deepEqual(expandDates('2027-04-09', '2027-04-13'), ['2027-04-09', '2027-04-12', '2027-04-13']);
  assert.equal(expandDates('2027-04-09', '2027-04-13', { weekdaysOnly: false }).length, 5);
  assert.deepEqual(expandDates('2027-04-13', '2027-04-09'), []);
});

test('toRanges merges contiguous slots per day', () => {
  const keys = ['2027-04-12T10:00', '2027-04-12T09:00', '2027-04-12T09:30', '2027-04-13T10:30'];
  assert.deepEqual(toRanges(keys, settings), [
    { date: '2027-04-12', ranges: [{ start: '09:00', end: '10:30' }] },
    { date: '2027-04-13', ranges: [{ start: '10:30', end: '11:00' }] },
  ]);
  assert.equal(describeAvailability(keys, settings), 'Mon, Apr 12: 9:00 – 10:30 AM; Tue, Apr 13: 10:30 – 11:00 AM');
});

test('commonStarts needs a full defense-length block shared by everyone', () => {
  const a = new Set(['2027-04-12T09:00', '2027-04-12T09:30', '2027-04-12T10:00']);
  const b = new Set(['2027-04-12T09:30', '2027-04-12T10:00', '2027-04-12T10:30']);
  assert.deepEqual(commonStarts([a], settings), ['2027-04-12T09:00', '2027-04-12T09:30']);
  assert.deepEqual(commonStarts([a, b], settings), ['2027-04-12T09:30']);
  assert.deepEqual(commonStarts([new Set(['2027-04-12T09:00'])], settings), []);
});

test('defenseKeys lists every covered slot', () => {
  assert.deepEqual(defenseKeys('2027-04-12T09:30', settings), ['2027-04-12T09:30', '2027-04-12T10:00']);
});

test('normalizeSettings coerces spreadsheet values and reports problems', () => {
  const { ok, value } = normalizeSettings({
    dates: '2027-04-13, 2027-04-12', dayStart: '9:00:00', dayEnd: '5:00 PM', slotMinutes: '30', defenseMinutes: '90', rooms: 'A; B',
  });
  assert.equal(ok, true);
  assert.deepEqual(value.dates, ['2027-04-12', '2027-04-13']);
  assert.equal(value.dayStart, '09:00');
  assert.equal(value.dayEnd, '17:00');
  assert.equal(value.defenseMinutes, 90);
  assert.deepEqual(value.rooms, ['A', 'B']);

  const bad = normalizeSettings({ dayStart: '17:00', dayEnd: '09:00', defenseMinutes: 45, slotMinutes: 30, contactEmail: 'nope' });
  assert.equal(bad.ok, false);
  assert.ok(bad.errors.dayEnd);
  assert.ok(bad.errors.defenseMinutes);
  assert.ok(bad.errors.contactEmail);
});
