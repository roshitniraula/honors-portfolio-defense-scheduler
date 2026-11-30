/**
 * Picks where data lives:
 *   - Google Sheets when GOOGLE_SHEET_ID and service-account credentials are set
 *   - JSON files in ./data (or DATA_DIR) otherwise, for local development
 * On Vercel the filesystem is read-only, so Sheets is required there.
 */
import { appendFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { normalizeSettings } from '../public/js/shared/settings.js';
import { SheetsClient, readCredentials } from './google-sheets.js';
import { HttpError } from './http.js';
import { SheetsStore } from './sheets-store.js';

export class LocalStore {
  mode = 'local';
  #queue = Promise.resolve();

  constructor(dir) {
    this.dir = dir;
  }

  async #read(name, fallback) {
    try {
      return JSON.parse(await readFile(join(this.dir, name), 'utf8'));
    } catch (err) {
      if (err.code === 'ENOENT') return fallback;
      throw err;
    }
  }

  /** Write to a temp file and rename, so a crash never leaves half a file. */
  async #save(name, data) {
    await mkdir(this.dir, { recursive: true });
    const tmp = join(this.dir, `${name}.${process.pid}.tmp`);
    await writeFile(tmp, `${JSON.stringify(data, null, 2)}\n`);
    await rename(tmp, join(this.dir, name));
  }

  /** Run read-modify-write steps one at a time. */
  #exclusive(task) {
    const run = this.#queue.then(task);
    this.#queue = run.catch(() => {});
    return run;
  }

  async getSettings() {
    return normalizeSettings(await this.#read('settings.json', {})).value;
  }

  saveSettings(settings) {
    return this.#exclusive(() => this.#save('settings.json', settings));
  }

  listSubmissions() {
    return this.#read('submissions.json', []);
  }

  upsertSubmission(submission) {
    return this.#exclusive(async () => {
      const all = await this.#read('submissions.json', []);
      const index = all.findIndex((s) => s.email === submission.email);
      if (index === -1) all.push({ ...submission, createdAt: submission.updatedAt });
      else all[index] = { ...submission, createdAt: all[index].createdAt || all[index].updatedAt };
      await this.#save('submissions.json', all);
      return index === -1 ? 'created' : 'updated';
    });
  }

  async log(entry) {
    await mkdir(this.dir, { recursive: true });
    await appendFile(join(this.dir, 'log.jsonl'), `${JSON.stringify(entry)}\n`);
  }

  getSchedule() {
    return this.#read('schedule.json', []);
  }

  saveSchedule(rows) {
    return this.#exclusive(() => this.#save('schedule.json', rows));
  }

  async loadAll() {
    const [settings, submissions, schedule] = await Promise.all([this.getSettings(), this.listSubmissions(), this.getSchedule()]);
    return { settings, submissions, schedule };
  }
}

function configError(detail) {
  console.error(`[config] ${detail}`);
  return new HttpError(503, 'This form isn’t connected to its spreadsheet yet. Please let the Honors Program know.');
}

function createStore(env = process.env) {
  let credentials;
  try {
    credentials = readCredentials(env);
  } catch (err) {
    throw configError(err.message);
  }
  const sheetId = env.GOOGLE_SHEET_ID?.trim();
  if (sheetId && credentials) return new SheetsStore(new SheetsClient({ spreadsheetId: sheetId, credentials }));
  if (sheetId || credentials) {
    throw configError('Google Sheets is only partly set up: set GOOGLE_SHEET_ID and the service-account credentials (see README).');
  }
  if (env.VERCEL) {
    throw configError('Google Sheets is not set up. Add GOOGLE_SHEET_ID and the service-account credentials in the Vercel project settings.');
  }
  return new LocalStore(resolve(env.DATA_DIR || 'data'));
}

let store = null;

export async function getStore() {
  store ??= createStore();
  return store;
}
