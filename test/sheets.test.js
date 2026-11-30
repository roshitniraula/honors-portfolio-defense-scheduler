// The Google Sheets path, tested against an in-memory fake sheet and a real RSA key.
import assert from 'node:assert/strict';
import { generateKeyPairSync, createVerify } from 'node:crypto';
import { test } from 'node:test';
import { SheetsClient, readCredentials } from '../lib/google-sheets.js';
import { SheetsStore } from '../lib/sheets-store.js';
import { DEFAULT_SETTINGS } from '../public/js/shared/settings.js';

const colIndex = (letters) => [...letters].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;

/** Just enough of the Sheets API to exercise SheetsStore, including Google's trimming of empty cells. */
class FakeSheets {
  tabs = new Map();

  parse(range) {
    const m = range.match(/^'((?:[^']|'')+)'!([A-Z]*)(\d*)(?::([A-Z]*)(\d*))?$/);
    assert.ok(m, `unparseable range ${range}`);
    const tab = m[1].replace(/''/g, "'");
    assert.ok(this.tabs.has(tab), `missing tab ${tab}`);
    return {
      grid: this.tabs.get(tab),
      c1: m[2] ? colIndex(m[2]) : 0,
      r1: m[3] ? Number(m[3]) - 1 : 0,
      c2: m[4] ? colIndex(m[4]) : m[2] && m[4] === undefined ? colIndex(m[2]) : Infinity,
      r2: m[5] ? Number(m[5]) - 1 : m[3] && m[4] === undefined ? Number(m[3]) - 1 : Infinity,
    };
  }

  read(range) {
    const { grid, c1, r1, c2, r2 } = this.parse(range);
    const rows = [];
    for (let r = r1; r < grid.length && r <= r2; r++) {
      const row = (grid[r] ?? []).slice(c1, c2 === Infinity ? undefined : c2 + 1);
      while (row.length && (row.at(-1) === '' || row.at(-1) == null)) row.pop();
      rows.push(row.map((v) => (v == null ? '' : String(v))));
    }
    while (rows.length && !rows.at(-1).length) rows.pop();
    return rows;
  }

  write(range, values) {
    const { grid, c1, r1 } = this.parse(range);
    values.forEach((row, i) => {
      grid[r1 + i] ??= [];
      row.forEach((v, j) => (grid[r1 + i][c1 + j] = v));
    });
  }

  async sheetTitles() { return [...this.tabs.keys()]; }
  async addSheets(titles) { titles.forEach((t) => this.tabs.set(t, [])); }
  async get(range) { return this.read(range); }
  async batchGet(ranges) { return ranges.map((r) => this.read(r)); }
  async update(range, values) { this.write(range, values); }
  async batchUpdate(data) { data.forEach((d) => this.write(d.range, d.values)); }
  async append(range, values) {
    const { grid } = this.parse(range);
    let last = grid.length - 1;
    while (last >= 0 && !(grid[last] ?? []).some((v) => v !== '' && v != null)) last--;
    values.forEach((row, i) => (grid[last + 1 + i] = [...row]));
  }
  async clear(range) {
    const { grid, c1, r1, c2, r2 } = this.parse(range);
    for (let r = r1; r < grid.length && r <= r2; r++) {
      for (let c = c1; c < (grid[r] ?? []).length && c <= c2; c++) grid[r][c] = '';
    }
  }
}

const submission = (overrides = {}) => ({
  role: 'student', name: 'Ada Lovelace', email: 'ada@go.minnstate.edu', department: 'Mathematics', thesisTitle: '=SUM(A1)',
  advisorName: 'Charles Babbage', advisorEmail: 'babbage@mnsu.edu', students: [], notes: 'Mornings, please',
  slots: ['2027-04-12T09:00', '2027-04-12T09:30'], updatedAt: '2026-12-01T10:00:00.000Z', ...overrides,
});

test('SheetsStore sets up tabs, headers and default settings', async () => {
  const fake = new FakeSheets();
  const store = new SheetsStore(fake);
  const settings = await store.getSettings();
  assert.deepEqual([...fake.tabs.keys()].sort(), ['Log', 'Schedule', 'Settings', 'Submissions']);
  assert.equal(fake.tabs.get('Submissions')[0][0], 'Last Updated');
  assert.deepEqual(settings, normalized(DEFAULT_SETTINGS));
  assert.equal(fake.tabs.get('Settings')[1][0], 'termLabel');
});

const normalized = (s) => JSON.parse(JSON.stringify(s));

test('SheetsStore upserts by email and round-trips records', async () => {
  const fake = new FakeSheets();
  const store = new SheetsStore(fake);
  const settings = await store.getSettings();

  assert.equal(await store.upsertSubmission(submission(), settings), 'created');
  const advisor = submission({
    role: 'advisor', name: 'Charles Babbage', email: 'babbage@mnsu.edu', thesisTitle: '', advisorName: '', advisorEmail: '',
    students: [{ name: 'Ada Lovelace', email: 'ada@go.minnstate.edu' }, { name: 'Grace Hopper', email: '' }],
  });
  assert.equal(await store.upsertSubmission(advisor, settings), 'created');
  assert.equal(
    await store.upsertSubmission(submission({ slots: ['2027-04-13T10:00', '2027-04-13T10:30'], updatedAt: '2026-12-02T09:00:00.000Z' }), settings),
    'updated',
  );

  const rows = fake.tabs.get('Submissions');
  assert.equal(rows.length, 3, 'header + one row per person');
  assert.equal(rows[1][10], 'Tue, Apr 13: 10:00 – 11:00 AM', 'readable availability column');
  assert.equal(rows[1][12], '2026-12-01T10:00:00.000Z', 'first-submitted date is kept');

  const list = await store.listSubmissions();
  assert.equal(list.length, 2);
  const ada = list.find((s) => s.email === 'ada@go.minnstate.edu');
  assert.deepEqual(ada.slots, ['2027-04-13T10:00', '2027-04-13T10:30']);
  assert.equal(ada.thesisTitle, '=SUM(A1)');
  assert.deepEqual(list.find((s) => s.role === 'advisor').students, advisor.students);

  await store.log({ at: 'now', status: 'created', role: 'student', name: 'Ada', email: 'ada@x.edu', slots: 2 });
  assert.equal(fake.tabs.get('Log').length, 2);
});

test('SheetsStore saves schedules and settings; loadAll reads everything at once', async () => {
  const fake = new FakeSheets();
  const store = new SheetsStore(fake);
  const settings = await store.getSettings();
  await store.upsertSubmission(submission(), settings);

  const row = {
    start: '2027-04-12T09:00', date: '2027-04-12', startTime: '09:00', endTime: '10:00', room: 'Room 1',
    studentName: 'Ada Lovelace', studentEmail: 'ada@go.minnstate.edu', thesisTitle: 'T', advisorName: 'C', advisorEmail: 'c@mnsu.edu', locked: true,
  };
  await store.saveSchedule([row, { ...row, start: '2027-04-12T10:00', studentEmail: 'b@x.edu' }]);
  await store.saveSchedule([row]);
  const schedule = await store.getSchedule();
  assert.equal(schedule.length, 1, 'saving again replaces the old schedule');
  assert.equal(schedule[0].locked, true);
  assert.equal(fake.tabs.get('Schedule')[1][0], 'Monday, April 12, 2027');

  await store.saveSettings({ ...settings, termLabel: 'Fall 2027', rooms: ['A', 'B'] });
  const all = await new SheetsStore(fake).loadAll();
  assert.equal(all.settings.termLabel, 'Fall 2027');
  assert.deepEqual(all.settings.rooms, ['A', 'B']);
  assert.equal(all.submissions.length, 1);
  assert.equal(all.schedule.length, 1);
});

test('readCredentials accepts JSON, base64 JSON and split env vars', () => {
  const json = JSON.stringify({ client_email: 'svc@proj.iam.gserviceaccount.com', private_key: 'KEY\nLINE' });
  assert.deepEqual(readCredentials({ GOOGLE_SERVICE_ACCOUNT_JSON: json }), { email: 'svc@proj.iam.gserviceaccount.com', privateKey: 'KEY\nLINE' });
  assert.equal(readCredentials({ GOOGLE_SERVICE_ACCOUNT_JSON: Buffer.from(json).toString('base64') }).privateKey, 'KEY\nLINE');
  assert.equal(readCredentials({ GOOGLE_SERVICE_ACCOUNT_EMAIL: 'a@b.c', GOOGLE_PRIVATE_KEY: '"KEY\\nLINE"' }).privateKey, 'KEY\nLINE');
  assert.equal(readCredentials({}), null);
  assert.throws(() => readCredentials({ GOOGLE_SERVICE_ACCOUNT_JSON: '{nope' }), /not valid JSON/);
});

test('SheetsClient signs a valid service-account JWT and caches the token', async () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });
  const calls = [];
  const fakeFetch = async (url, init) => {
    calls.push({ url: String(url), init });
    if (String(url).startsWith('https://oauth2.googleapis.com/token')) {
      return Response.json({ access_token: 'tok-123', expires_in: 3600 });
    }
    return Response.json({ values: [['hello']] });
  };
  const client = new SheetsClient({ spreadsheetId: 'sheet-id', credentials: { email: 'svc@proj.iam.gserviceaccount.com', privateKey }, fetch: fakeFetch });

  assert.deepEqual(await client.get("'Submissions'!A2:N"), [['hello']]);
  await client.get("'Settings'!A2:B");

  const tokenCalls = calls.filter((c) => c.url.startsWith('https://oauth2.googleapis.com'));
  assert.equal(tokenCalls.length, 1, 'token is reused');
  const assertion = new URLSearchParams(String(tokenCalls[0].init.body)).get('assertion');
  const [header, claims, signature] = assertion.split('.');
  const verify = createVerify('RSA-SHA256').update(`${header}.${claims}`);
  assert.ok(verify.verify(publicKey, Buffer.from(signature, 'base64url')), 'signature verifies');
  const payload = JSON.parse(Buffer.from(claims, 'base64url').toString());
  assert.equal(payload.iss, 'svc@proj.iam.gserviceaccount.com');
  assert.equal(payload.scope, 'https://www.googleapis.com/auth/spreadsheets');
  assert.equal(payload.exp - payload.iat, 3600);

  const apiCall = calls.find((c) => c.url.includes('sheets.googleapis.com'));
  assert.equal(apiCall.url, "https://sheets.googleapis.com/v4/spreadsheets/sheet-id/values/'Submissions'!A2%3AN");
  assert.equal(apiCall.init.headers.authorization, 'Bearer tok-123');
});

test('SheetsClient retries Google hiccups and surfaces real errors', async () => {
  let attempts = 0;
  const fakeFetch = async (url) => {
    if (String(url).startsWith('https://oauth2')) return Response.json({ access_token: 't', expires_in: 3600 });
    attempts++;
    if (attempts === 1) return new Response('busy', { status: 503 });
    if (attempts === 2) return Response.json({ values: [['ok']] });
    return Response.json({ error: { message: 'Requested entity was not found.' } }, { status: 404 });
  };
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
  const client = new SheetsClient({ spreadsheetId: 'x', credentials: { email: 'e', privateKey }, fetch: fakeFetch });
  assert.deepEqual(await client.get("'A'!A1"), [['ok']]);
  await assert.rejects(client.get("'A'!A1"), /404.*not found/);
});
