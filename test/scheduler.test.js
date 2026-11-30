import assert from 'node:assert/strict';
import { test } from 'node:test';
import { alternatives, auditSchedule, autoSchedule } from '../public/js/shared/scheduler.js';
import { commonStarts, timesOfDay, toMinutes, windowKeys } from '../public/js/shared/slots.js';

const base = { dates: ['2027-04-12', '2027-04-13'], dayStart: '09:00', dayEnd: '17:00', slotMinutes: 30, defenseMinutes: 60, bufferMinutes: 0, rooms: ['Room 1'] };
const keys = (date, from, to) => timesOfDay({ ...base, dayStart: from, dayEnd: to }).map((t) => `${date}T${t}`);
const pair = (id, advisorId, free, settings = base) => ({ id, advisorId, starts: commonStarts([new Set(free)], settings) });

/** Check every hard rule against the raw input. */
function assertValid(result, pairs, settings) {
  const byId = new Map(pairs.map((p) => [p.id, p]));
  const span = settings.defenseMinutes + (settings.bufferMinutes || 0);
  const interval = (a) => [a.date, toMinutes(a.startTime), toMinutes(a.startTime) + span];
  const overlaps = (a, b) => {
    const [da, sa, ea] = interval(a);
    const [db, sb, eb] = interval(b);
    return da === db && sa < eb && sb < ea;
  };
  for (const a of result.assignments) {
    assert.ok(byId.get(a.id).starts.includes(a.start), `${a.id} placed at a time they aren't both free`);
    assert.ok(settings.rooms.includes(a.room));
  }
  for (let i = 0; i < result.assignments.length; i++) {
    for (let j = i + 1; j < result.assignments.length; j++) {
      const a = result.assignments[i];
      const b = result.assignments[j];
      if (!overlaps(a, b)) continue;
      assert.notEqual(byId.get(a.id).advisorId, byId.get(b.id).advisorId, `advisor double-booked: ${a.id} / ${b.id}`);
      assert.notEqual(a.room, b.room, `room double-booked: ${a.id} / ${b.id}`);
    }
  }
  const placed = new Set(result.assignments.map((a) => a.id));
  assert.equal(placed.size, result.assignments.length, 'nobody scheduled twice');
  assert.equal(placed.size + result.unscheduled.length, pairs.length, 'everyone accounted for');
}

test('one advisor, three students, room for only two defenses', () => {
  const free = keys('2027-04-12', '09:00', '11:00');
  const pairs = ['a', 'b', 'c'].map((id) => pair(id, 'prof', free));
  const result = autoSchedule(pairs, base);
  assertValid(result, pairs, base);
  assert.equal(result.assignments.length, 2);
  assert.deepEqual(result.unscheduled.map((u) => u.reason), ['conflict']);
});

test('rooms cap how many defenses run at once', () => {
  const free = keys('2027-04-12', '09:00', '10:00');
  const pairs = ['a', 'b', 'c'].map((id, i) => pair(id, `prof${i}`, free));
  assert.equal(autoSchedule(pairs, base).assignments.length, 1);
  const twoRooms = { ...base, rooms: ['A', 'B'] };
  const result = autoSchedule(pairs, twoRooms);
  assertValid(result, pairs, twoRooms);
  assert.equal(result.assignments.length, 2);
  assert.deepEqual(new Set(result.assignments.map((a) => a.room)), new Set(['A', 'B']));
});

test('the break between defenses is respected but never spills into the next day', () => {
  const settings = { ...base, bufferMinutes: 30 };
  const sameMorning = ['a', 'b'].map((id) => pair(id, 'prof', keys('2027-04-12', '09:00', '11:00'), settings));
  assert.equal(autoSchedule(sameMorning, settings).assignments.length, 1, '9–10 + break leaves no room before 11');

  const free = [...keys('2027-04-12', '16:00', '17:00'), ...keys('2027-04-13', '09:00', '10:00')];
  const acrossDays = ['a', 'b'].map((id) => pair(id, 'prof', free, settings));
  const result = autoSchedule(acrossDays, settings);
  assertValid(result, acrossDays, settings);
  assert.equal(result.assignments.length, 2);
});

test('most-constrained-first finds the arrangement a naive pass would miss', () => {
  // "flex" can go anywhere 9–12; "tight" only fits 9–10. Placing flex first at 9 would strand tight.
  const pairs = [
    pair('flex', 'prof', keys('2027-04-12', '09:00', '12:00')),
    pair('tight', 'prof', keys('2027-04-12', '09:00', '10:00')),
  ];
  const result = autoSchedule(pairs, base);
  assertValid(result, pairs, base);
  assert.equal(result.assignments.length, 2);
  assert.equal(result.assignments.find((a) => a.id === 'tight').startTime, '09:00');
});

test('locked defenses stay where staff put them', () => {
  const pairs = [pair('a', 'prof', keys('2027-04-12', '09:00', '12:00')), pair('b', 'prof', keys('2027-04-12', '09:00', '12:00'))];
  const result = autoSchedule(pairs, base, { locked: { a: { start: '2027-04-12T10:30', room: 'Room 1' } } });
  assertValid(result, pairs, base);
  const a = result.assignments.find((x) => x.id === 'a');
  assert.equal(a.start, '2027-04-12T10:30');
  assert.equal(a.locked, true);
  assert.equal(result.assignments.length, 2);

  const stale = autoSchedule(pairs, base, { locked: { a: { start: '2027-04-13T15:00', room: 'Room 1' } } });
  assert.deepEqual(stale.lockIssues, [{ id: 'a', reason: 'unavailable' }]);
});

test('no shared time is reported as no-overlap', () => {
  const result = autoSchedule([{ id: 'x', advisorId: 'p', starts: [] }], base);
  assert.deepEqual(result.unscheduled, [{ id: 'x', reason: 'no-overlap' }]);
});

test('alternatives and audit agree with the rules', () => {
  const pairs = [pair('a', 'prof', keys('2027-04-12', '09:00', '11:00')), pair('b', 'prof', keys('2027-04-12', '09:00', '11:00'))];
  const plan = [{ id: 'a', start: '2027-04-12T09:00', room: 'Room 1' }, { id: 'b', start: '2027-04-12T10:00', room: 'Room 1' }];
  assert.equal(auditSchedule(pairs, plan, base).size, 0);
  // b can't start at 9:00 or 9:30 while a holds 9:00–10:00.
  assert.deepEqual(alternatives(pairs, plan, 'b', base).map((o) => o.start), ['2027-04-12T10:00']);
  const clash = [{ id: 'a', start: '2027-04-12T09:00', room: 'Room 1' }, { id: 'b', start: '2027-04-12T09:30', room: 'Room 1' }];
  assert.equal(auditSchedule(pairs, clash, base).get('b'), 'conflict');
  assert.equal(auditSchedule(pairs, [{ id: 'zzz', start: '2027-04-12T09:00', room: 'Room 1' }], base).get('zzz'), 'missing');
});

test('random instances never break a rule and are deterministic', () => {
  let seed = 42;
  const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
  const settings = { ...base, dates: ['2027-04-12', '2027-04-13', '2027-04-14'], bufferMinutes: 30, rooms: ['A', 'B'] };
  const all = windowKeys(settings);
  for (let round = 0; round < 15; round++) {
    const pairs = Array.from({ length: 25 }, (_, i) => {
      const free = all.filter(() => rand() < 0.35);
      return pair(`s${i}`, `prof${Math.floor(rand() * 8)}`, free, settings);
    });
    const first = autoSchedule(pairs, settings);
    assertValid(first, pairs, settings);
    assert.deepEqual(autoSchedule(pairs, settings), first);
  }
});
