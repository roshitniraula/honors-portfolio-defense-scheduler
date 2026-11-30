/**
 * Defense scheduler.
 *
 * Gives each ready student–advisor pair one defense start so that
 *   - both people are free for the whole defense,
 *   - no advisor is in two defenses at once (plus the configured break), and
 *   - no more defenses run at once than there are rooms.
 *
 * Method: place the most constrained defense first, at the start that blocks
 * the fewest options for everyone else (preferring back-to-back slots for the
 * same advisor). Then a repair pass tries to fit anyone left over by moving one
 * other defense. This repeats with a few seeded tie-break shuffles and keeps the
 * best result, so the same input always gives the same schedule.
 *
 * Pair input: { id, advisorId, starts: [slotKey] }  (starts from commonStarts)
 */
import { addMinutes, parseKey, slotKey, slotsPerDefense, timesOfDay } from './slots.js';

function makeGrid(settings) {
  const times = timesOfDay(settings);
  const keys = settings.dates.flatMap((d) => times.map((t) => slotKey(d, t)));
  return {
    keys,
    index: new Map(keys.map((k, i) => [k, i])),
    perDay: times.length,
    span: slotsPerDefense(settings),
    buffer: Math.ceil((settings.bufferMinutes || 0) / settings.slotMinutes),
  };
}

function makeItems(pairs, grid) {
  return pairs.map((p, i) => ({
    i,
    id: p.id,
    advisorId: p.advisorId,
    locked: false,
    starts: [...new Set(p.starts.map((k) => grid.index.get(k)))]
      .filter((t) => t !== undefined && (t % grid.perDay) + grid.span <= grid.perDay)
      .sort((a, b) => a - b),
  }));
}

const roomsOf = (settings) => (settings.rooms?.length ? settings.rooms : ['Room 1']);

/** Occupancy of advisors and rooms, one cell per slot holding the item index or -1. */
class Board {
  constructor(grid, roomCount) {
    this.grid = grid;
    this.rooms = Array.from({ length: roomCount }, () => new Int32Array(grid.keys.length).fill(-1));
    this.advisorRows = new Map();
    this.placed = new Map(); // item index -> { t, r }
  }

  /** Slots a defense starting at t holds, trailing break included, clipped to that day. */
  hold(t) {
    const { perDay, span, buffer } = this.grid;
    return [t, Math.min(t + span + buffer, (Math.floor(t / perDay) + 1) * perDay)];
  }

  advisor(id) {
    let row = this.advisorRows.get(id);
    if (!row) this.advisorRows.set(id, (row = new Int32Array(this.grid.keys.length).fill(-1)));
    return row;
  }

  advisorFree(item, t) {
    const [a, b] = this.hold(t);
    const row = this.advisor(item.advisorId);
    for (let s = a; s < b; s++) if (row[s] !== -1 && row[s] !== item.i) return false;
    return true;
  }

  roomFree(r, item, t) {
    const [a, b] = this.hold(t);
    const room = this.rooms[r];
    for (let s = a; s < b; s++) if (room[s] !== -1 && room[s] !== item.i) return false;
    return true;
  }

  /** A room the item can use at t (trying `preferred` first), or -1. */
  fit(item, t, preferred = -1) {
    if (!this.advisorFree(item, t)) return -1;
    if (preferred >= 0 && preferred < this.rooms.length && this.roomFree(preferred, item, t)) return preferred;
    for (let r = 0; r < this.rooms.length; r++) if (this.roomFree(r, item, t)) return r;
    return -1;
  }

  place(item, t, r) {
    const [a, b] = this.hold(t);
    const row = this.advisor(item.advisorId);
    for (let s = a; s < b; s++) {
      row[s] = item.i;
      this.rooms[r][s] = item.i;
    }
    this.placed.set(item.i, { t, r });
  }

  remove(item) {
    const at = this.placed.get(item.i);
    if (!at) return null;
    const [a, b] = this.hold(at.t);
    const row = this.advisor(item.advisorId);
    for (let s = a; s < b; s++) {
      if (row[s] === item.i) row[s] = -1;
      if (this.rooms[at.r][s] === item.i) this.rooms[at.r][s] = -1;
    }
    this.placed.delete(item.i);
    return at;
  }

  /** For each room: the defenses that would have to move for item to start at t there. */
  blockers(item, t) {
    const [a, b] = this.hold(t);
    const row = this.advisor(item.advisorId);
    const base = new Set();
    for (let s = a; s < b; s++) if (row[s] !== -1 && row[s] !== item.i) base.add(row[s]);
    return this.rooms.map((room) => {
      const set = new Set(base);
      for (let s = a; s < b; s++) if (room[s] !== -1 && room[s] !== item.i) set.add(room[s]);
      return set;
    });
  }

  /** True when the advisor already has a defense ending right before or starting right after. */
  adjacent(item, t) {
    const { perDay, span, buffer } = this.grid;
    const row = this.advisor(item.advisorId);
    const day = Math.floor(t / perDay);
    const before = t - 1;
    const after = t + span + buffer;
    return (
      (before >= 0 && Math.floor(before / perDay) === day && row[before] !== -1) ||
      (after < row.length && Math.floor(after / perDay) === day && row[after] !== -1)
    );
  }
}

/** Small seeded PRNG so "random" tie-breaks are repeatable. */
function seeded(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function placeLocked(items, board, rooms, locked) {
  const issues = [];
  for (const item of items) {
    item.locked = false;
    const lock = locked[item.id];
    if (!lock) continue;
    const t = board.grid.index.get(lock.start);
    if (t === undefined || !item.starts.includes(t)) {
      issues.push({ id: item.id, reason: 'unavailable' });
      continue;
    }
    const r = board.fit(item, t, rooms.indexOf(lock.room));
    if (r < 0) {
      issues.push({ id: item.id, reason: 'conflict' });
      continue;
    }
    board.place(item, t, r);
    item.locked = true;
  }
  return issues;
}

function greedy(items, board, random) {
  const pending = new Set(items.filter((it) => !board.placed.has(it.i)).map((it) => it.i));
  const failed = [];
  const reach = board.grid.span + board.grid.buffer;

  while (pending.size) {
    // Most constrained first: the defense with the fewest open start times.
    const open = new Map();
    let pick = null;
    let pickScore = Infinity;
    for (const i of pending) {
      const item = items[i];
      const valid = item.starts.filter((t) => board.fit(item, t) >= 0);
      if (!valid.length) {
        pending.delete(i);
        failed.push(i);
        continue;
      }
      open.set(i, valid);
      const score = valid.length + item.starts.length / 1e4 + random() * 0.5;
      if (score < pickScore) {
        pick = item;
        pickScore = score;
      }
    }
    if (!pick) break;
    pending.delete(pick.i);

    // Least constraining start: blocks the fewest open times for everyone else.
    let best = -1;
    let bestCost = Infinity;
    for (const t of open.get(pick.i)) {
      board.place(pick, t, board.fit(pick, t));
      let cost = 0;
      for (const [j, valid] of open) {
        if (j === pick.i) continue;
        const other = items[j];
        for (const s of valid) if (Math.abs(s - t) < reach && board.fit(other, s) < 0) cost++;
      }
      board.remove(pick);
      if (board.adjacent(pick, t)) cost -= 0.5;
      cost += random() * 0.25;
      if (cost < bestCost) {
        bestCost = cost;
        best = t;
      }
    }
    board.place(pick, best, board.fit(pick, best));
  }
  return failed;
}

/** Fit `item` by moving exactly one other (unlocked) defense somewhere else. */
function bump(items, board, item) {
  for (const t of item.starts) {
    const direct = board.fit(item, t);
    if (direct >= 0) {
      board.place(item, t, direct);
      return true;
    }
    const tried = new Set();
    for (const set of board.blockers(item, t)) {
      if (set.size !== 1) continue;
      const other = items[set.values().next().value];
      if (other.locked || tried.has(other.i)) continue;
      tried.add(other.i);
      const was = board.remove(other);
      const r = board.fit(item, t);
      if (r >= 0) {
        board.place(item, t, r);
        for (const s of other.starts) {
          const ro = board.fit(other, s);
          if (ro >= 0) {
            board.place(other, s, ro);
            return true;
          }
        }
        board.remove(item);
      }
      board.place(other, was.t, was.r);
    }
  }
  return false;
}

function repair(items, board, failed) {
  for (let round = 0; round < 4; round++) {
    let improved = false;
    for (const i of [...failed]) {
      if (bump(items, board, items[i])) {
        failed.splice(failed.indexOf(i), 1);
        improved = true;
      }
    }
    if (!improved) return;
  }
}

/** Fewer distinct (advisor, day) combinations means fewer trips to campus. */
function advisorDays(board, items) {
  const seen = new Set();
  for (const [i, { t }] of board.placed) seen.add(`${items[i].advisorId}|${Math.floor(t / board.grid.perDay)}`);
  return seen.size;
}

/**
 * @param pairs     [{ id, advisorId, starts }]
 * @param settings  normalized settings
 * @param locked    { [id]: { start, room } } defenses to keep where they are
 * @returns {{ assignments: Array, unscheduled: Array, lockIssues: Array }}
 */
export function autoSchedule(pairs, settings, { locked = {}, attempts = 12 } = {}) {
  const grid = makeGrid(settings);
  const rooms = roomsOf(settings);
  const items = makeItems(pairs, grid);

  let best = null;
  for (let attempt = 0; attempt < attempts; attempt++) {
    const random = attempt === 0 ? () => 0 : seeded(attempt * 7919);
    const board = new Board(grid, rooms.length);
    const lockIssues = placeLocked(items, board, rooms, locked);
    const failed = greedy(items, board, random);
    repair(items, board, failed);
    const score = board.placed.size * 1e6 - advisorDays(board, items);
    if (!best || score > best.score) {
      best = { board, failed, lockIssues, score, lockedIds: new Set(items.filter((it) => it.locked).map((it) => it.id)) };
    }
    if (!failed.length && attempt >= 2) break;
  }

  const assignments = [...best.board.placed]
    .map(([i, { t, r }]) => {
      const start = grid.keys[t];
      const { date, time } = parseKey(start);
      return {
        id: items[i].id,
        start,
        date,
        startTime: time,
        endTime: addMinutes(time, settings.defenseMinutes),
        room: rooms[r],
        roomIndex: r,
        locked: best.lockedIds.has(items[i].id),
      };
    })
    .sort((a, b) => a.start.localeCompare(b.start) || a.roomIndex - b.roomIndex);

  return {
    assignments,
    unscheduled: best.failed.map((i) => ({ id: items[i].id, reason: items[i].starts.length ? 'conflict' : 'no-overlap' })),
    lockIssues: best.lockIssues,
  };
}

/** Board holding every assignment that still fits, in order. */
function loadBoard(pairs, assignments, settings) {
  const grid = makeGrid(settings);
  const rooms = roomsOf(settings);
  const items = makeItems(pairs, grid);
  const byId = new Map(items.map((it) => [it.id, it]));
  const board = new Board(grid, rooms.length);
  const issues = new Map();
  for (const a of assignments) {
    const item = byId.get(a.id);
    if (!item) {
      issues.set(a.id, 'missing');
      continue;
    }
    const t = grid.index.get(a.start);
    if (t === undefined || !item.starts.includes(t)) {
      issues.set(a.id, 'unavailable');
      continue;
    }
    const r = rooms.indexOf(a.room);
    if (r < 0) {
      issues.set(a.id, 'room');
      continue;
    }
    if (!board.advisorFree(item, t) || !board.roomFree(r, item, t)) {
      issues.set(a.id, 'conflict');
      continue;
    }
    board.place(item, t, r);
  }
  return { grid, rooms, items, byId, board, issues };
}

/**
 * Problems with an existing schedule (e.g. after someone changed their
 * availability): Map of id -> 'missing' | 'unavailable' | 'room' | 'conflict'.
 */
export function auditSchedule(pairs, assignments, settings) {
  return loadBoard(pairs, assignments, settings).issues;
}

/** Every { start, room } a defense could move to without disturbing the others. */
export function alternatives(pairs, assignments, id, settings) {
  const { grid, rooms, byId, board } = loadBoard(
    pairs,
    assignments.filter((a) => a.id !== id),
    settings,
  );
  const item = byId.get(id);
  if (!item) return [];
  const options = [];
  for (const t of item.starts) {
    if (!board.advisorFree(item, t)) continue;
    rooms.forEach((room, r) => {
      if (board.roomFree(r, item, t)) options.push({ start: grid.keys[t], room });
    });
  }
  return options;
}
