/**
 * Time-slot helpers shared by the browser and the API.
 *
 * A slot is a campus-local string such as "2027-04-19T09:00". Slots never pass
 * through a Date with a time zone, so a visitor's own clock can't shift them.
 */

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

const pad = (n) => String(n).padStart(2, '0');

export function toMinutes(time) {
  const [h, m] = time.split(':').map(Number);
  return h * 60 + m;
}

export function fromMinutes(total) {
  return `${pad(Math.floor(total / 60))}:${pad(total % 60)}`;
}

export const addMinutes = (time, minutes) => fromMinutes(toMinutes(time) + minutes);

function utc(date) {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

export function isValidDate(date) {
  return typeof date === 'string' && DATE_RE.test(date) && utc(date).toISOString().slice(0, 10) === date;
}

/** 0 = Sunday … 6 = Saturday */
export const weekday = (date) => utc(date).getUTCDay();

/** "Mon, Apr 19" · long: "Monday, April 19" · year: adds ", 2027" */
export function formatDate(date, { long = false, year = false } = {}) {
  const d = utc(date);
  const day = DAYS[d.getUTCDay()];
  const month = MONTHS[d.getUTCMonth()];
  const text = long
    ? `${day}, ${month} ${d.getUTCDate()}`
    : `${day.slice(0, 3)}, ${month.slice(0, 3)} ${d.getUTCDate()}`;
  return year ? `${text}, ${d.getUTCFullYear()}` : text;
}

/** "9:00 AM", "1:30 PM" */
export function formatTime(time) {
  const total = toMinutes(time);
  const h = Math.floor(total / 60) % 24;
  return `${h % 12 || 12}:${pad(total % 60)} ${h < 12 ? 'AM' : 'PM'}`;
}

/** "9:00 – 11:30 AM" or "11:00 AM – 1:00 PM" */
export function formatRange(start, end) {
  const a = formatTime(start);
  const b = formatTime(end);
  return a.slice(-2) === b.slice(-2) ? `${a.slice(0, -3)} – ${b}` : `${a} – ${b}`;
}

/** Start times of each slot in a day: ["09:00", "09:30", …]. */
export function timesOfDay({ dayStart, dayEnd, slotMinutes }) {
  const times = [];
  const end = toMinutes(dayEnd);
  for (let t = toMinutes(dayStart); t + slotMinutes <= end; t += slotMinutes) times.push(fromMinutes(t));
  return times;
}

export const slotKey = (date, time) => `${date}T${time}`;

export function parseKey(key) {
  const [date, time] = key.split('T');
  return { date, time };
}

/** Every slot in the defense window, in order. */
export function windowKeys(settings) {
  const times = timesOfDay(settings);
  return settings.dates.flatMap((date) => times.map((time) => slotKey(date, time)));
}

/** Calendar dates from first to last, optionally weekdays only (at most 120). */
export function expandDates(first, last, { weekdaysOnly = true } = {}) {
  if (!isValidDate(first) || !isValidDate(last) || first > last) return [];
  const dates = [];
  for (const d = utc(first), end = utc(last); d <= end && dates.length < 120; d.setUTCDate(d.getUTCDate() + 1)) {
    const day = d.getUTCDay();
    if (!weekdaysOnly || (day !== 0 && day !== 6)) dates.push(d.toISOString().slice(0, 10));
  }
  return dates;
}

export const slotsPerDefense = (settings) => Math.ceil(settings.defenseMinutes / settings.slotMinutes);

/** Every slot a defense starting at `start` covers. */
export function defenseKeys(start, settings) {
  const { date, time } = parseKey(start);
  return Array.from({ length: slotsPerDefense(settings) }, (_, i) => slotKey(date, addMinutes(time, i * settings.slotMinutes)));
}

/** Merge slots into contiguous ranges per day: [{ date, ranges: [{ start, end }] }]. */
export function toRanges(keys, { slotMinutes }) {
  const days = new Map();
  for (const key of [...new Set(keys)].sort()) {
    const { date, time } = parseKey(key);
    const start = toMinutes(time);
    if (!days.has(date)) days.set(date, []);
    const ranges = days.get(date);
    const last = ranges.at(-1);
    if (last && last.end === start) last.end = start + slotMinutes;
    else ranges.push({ start, end: start + slotMinutes });
  }
  return [...days].map(([date, ranges]) => ({
    date,
    ranges: ranges.map((r) => ({ start: fromMinutes(r.start), end: fromMinutes(r.end) })),
  }));
}

/** "Mon, Apr 19: 9:00 – 11:00 AM, 1:00 – 2:30 PM; Tue, Apr 20: …" */
export function describeAvailability(keys, settings) {
  return toRanges(keys, settings)
    .map(({ date, ranges }) => `${formatDate(date)}: ${ranges.map((r) => formatRange(r.start, r.end)).join(', ')}`)
    .join('; ');
}

export const hoursFor = (keys, settings) => (keys.length * settings.slotMinutes) / 60;

/** Start slots where every availability set has a full defense-length block free. */
export function commonStarts(sets, settings) {
  const times = timesOfDay(settings);
  const span = slotsPerDefense(settings);
  const starts = [];
  for (const date of settings.dates) {
    let run = 0;
    times.forEach((time, i) => {
      run = sets.every((set) => set.has(slotKey(date, time))) ? run + 1 : 0;
      if (run >= span) starts.push(slotKey(date, times[i - span + 1]));
    });
  }
  return starts;
}
