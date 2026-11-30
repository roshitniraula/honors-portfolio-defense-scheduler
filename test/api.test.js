// End-to-end: boots the real server with local file storage in a temp folder.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';

let server;
let base;
let dir;

before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'honors-scheduler-test-'));
  process.env.DATA_DIR = dir;
  process.env.ADMIN_PASSCODE = 'test-passcode';
  for (const key of ['GOOGLE_SHEET_ID', 'GOOGLE_SERVICE_ACCOUNT_JSON', 'GOOGLE_SERVICE_ACCOUNT_EMAIL', 'GOOGLE_PRIVATE_KEY', 'VERCEL']) {
    delete process.env[key];
  }
  const { createAppServer } = await import('../server.js');
  server = createAppServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await rm(dir, { recursive: true, force: true });
});

const post = (path, body, headers = {}) =>
  fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
const put = (path, body, pass = 'test-passcode') =>
  fetch(base + path, { method: 'PUT', headers: { 'content-type': 'application/json', authorization: `Bearer ${pass}` }, body: JSON.stringify(body) });
const admin = (pass = 'test-passcode') => fetch(`${base}/api/admin/data`, { headers: { authorization: `Bearer ${pass}` } });

const student = {
  role: 'student', name: 'Ada Lovelace', email: 'ada@go.minnstate.edu', department: 'Mathematics',
  advisorName: 'Charles Babbage', advisorEmail: 'babbage@mnsu.edu', slots: ['2027-04-19T09:00', '2027-04-19T09:30'],
};
const advisor = { role: 'advisor', email: 'babbage@mnsu.edu', slots: ['2027-04-19T09:30', '2027-04-19T10:00'] };

test('static pages are served with security headers and clean URLs', async () => {
  const home = await fetch(`${base}/`);
  assert.equal(home.status, 200);
  assert.match(home.headers.get('content-security-policy'), /default-src 'self'/);
  assert.match(await home.text(), /Minnesota State University, Mankato/);
  assert.equal((await fetch(`${base}/admin`)).status, 200);
  const privacy = await fetch(`${base}/privacy`);
  assert.equal(privacy.status, 200);
  assert.match(await privacy.text(), /What data is collected/);
  assert.match((await fetch(`${base}/js/shared/slots.js`)).headers.get('content-type'), /javascript/);
  assert.equal((await fetch(`${base}/..%2fserver.js`)).status, 404);
  assert.equal((await fetch(`${base}/nope`)).status, 404);
  assert.equal((await fetch(`${base}/api/nope`)).status, 404);
  assert.equal((await fetch(`${base}/api/submit`)).status, 405);
});

test('config returns default settings in local mode', async () => {
  const res = await fetch(`${base}/api/config`);
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.equal(body.storage, 'local');
  assert.equal(body.settings.dates[0], '2027-04-19');
  assert.equal(body.settings.dates.at(-1), '2027-04-30');
  assert.equal(body.settings.defenseMinutes, 30);
  assert.equal(body.settings.slotMinutes, 30);
});

test('submit validates, creates, then updates by email', async () => {
  const bad = await post('/api/submit', { role: 'student', email: 'x' });
  assert.equal(bad.status, 422);
  assert.ok((await bad.json()).fields.name);

  assert.equal((await fetch(`${base}/api/submit`, { method: 'POST', body: 'hi' })).status, 415);

  const first = await post('/api/submit', student);
  assert.equal(first.status, 200);
  assert.equal((await first.json()).status, 'created');
  const again = await post('/api/submit', { ...student, email: 'ADA@go.minnstate.edu ' });
  assert.equal((await again.json()).status, 'updated');
  assert.equal((await (await post('/api/submit', advisor)).json()).status, 'created');

  // Honeypot submissions look successful but aren't stored.
  assert.equal((await post('/api/submit', { ...student, email: 'bot@spam.com', website: 'x' })).status, 200);

  const saved = JSON.parse(await readFile(join(dir, 'submissions.json'), 'utf8'));
  assert.deepEqual(saved.map((s) => s.email).sort(), ['ada@go.minnstate.edu', 'babbage@mnsu.edu']);
  const log = (await readFile(join(dir, 'log.jsonl'), 'utf8')).trim().split('\n');
  assert.equal(log.length, 3);
});

test('admin endpoints require the passcode', async () => {
  assert.equal((await fetch(`${base}/api/admin/data`)).status, 401);
  assert.equal((await admin('wrong')).status, 401);
  const res = await admin();
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.submissions.length, 2);
  assert.deepEqual(data.schedule, []);
});

test('schedule and settings round-trip', async () => {
  const row = {
    start: '2027-04-19T09:30', endTime: '10:00', room: 'Room 1', studentName: 'Ada Lovelace', studentEmail: 'ada@go.minnstate.edu',
    advisorName: 'Charles Babbage', advisorEmail: 'babbage@mnsu.edu', locked: true,
  };
  assert.equal((await put('/api/admin/schedule', { rows: [row] }, 'wrong')).status, 401);
  assert.equal((await put('/api/admin/schedule', { rows: [{ ...row, start: 'bad' }] })).status, 422);
  assert.equal((await put('/api/admin/schedule', { rows: [row] })).status, 200);
  assert.equal((await (await admin()).json()).schedule[0].studentEmail, 'ada@go.minnstate.edu');

  const invalid = await put('/api/admin/settings', { settings: { dayStart: '17:00', dayEnd: '09:00' } });
  assert.equal(invalid.status, 422);
  const ok = await put('/api/admin/settings', { settings: { termLabel: 'Fall 2027', dates: ['2027-12-06'], rooms: 'A\nB' } });
  assert.equal(ok.status, 200);
  const config = await (await fetch(`${base}/api/config`)).json();
  assert.equal(config.settings.termLabel, 'Fall 2027');
  assert.deepEqual(config.settings.rooms, ['A', 'B']);
});
