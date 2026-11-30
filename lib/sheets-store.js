/**
 * Storage backed by a Google Sheet. The tabs (Submissions, Schedule,
 * Settings, Log) and their header rows are created on first use.
 */
import { DEFAULT_SETTINGS, normalizeSettings } from '../public/js/shared/settings.js';
import { normalizeEmail } from '../public/js/shared/validate.js';
import {
  HEADERS, TABS, logToRow, rowToSchedule, rowToSubmission, rowsToSettings, scheduleToRow, settingsToRows, submissionToRow,
} from './records.js';

const q = (tab) => `'${tab.replace(/'/g, "''")}'`;
const SETTINGS_TTL_MS = 30_000;

const RANGES = {
  settings: `${q(TABS.settings)}!A2:B`,
  submissions: `${q(TABS.submissions)}!A2:L`,
  schedule: `${q(TABS.schedule)}!A2:J`,
};

export class SheetsStore {
  mode = 'sheets';
  #ready = null;
  #settings = null;
  #settingsAt = 0;

  constructor(client) {
    this.client = client;
  }

  /** Create missing tabs and header rows once per server instance. */
  ready() {
    this.#ready ??= this.#setup().catch((err) => {
      this.#ready = null;
      throw err;
    });
    return this.#ready;
  }

  async #setup() {
    const tabs = Object.values(TABS);
    const titles = await this.client.sheetTitles();
    const missing = tabs.filter((t) => !titles.includes(t));
    if (missing.length) await this.client.addSheets(missing);

    const firstCells = await this.client.batchGet(tabs.map((t) => `${q(t)}!A1:A1`));
    const writes = [];
    tabs.forEach((tab, i) => {
      if (firstCells[i].length) return;
      writes.push({ range: `${q(tab)}!A1`, values: [HEADERS[tab]] });
      if (tab === TABS.settings) writes.push({ range: `${q(tab)}!A2`, values: settingsToRows(DEFAULT_SETTINGS) });
    });
    if (writes.length) await this.client.batchUpdate(writes);
  }

  #cacheSettings(rows) {
    const { value, errors } = normalizeSettings(rowsToSettings(rows));
    if (Object.keys(errors).length) console.warn('[settings] Settings tab has invalid values; using defaults for:', errors);
    this.#settings = value;
    this.#settingsAt = Date.now();
    return value;
  }

  async getSettings({ fresh = false } = {}) {
    if (!fresh && this.#settings && Date.now() - this.#settingsAt < SETTINGS_TTL_MS) return this.#settings;
    await this.ready();
    return this.#cacheSettings(await this.client.get(RANGES.settings));
  }

  async saveSettings(settings) {
    await this.ready();
    // Same keys in the same order every time, so this overwrites in place.
    await this.client.update(`${q(TABS.settings)}!A2`, settingsToRows(settings));
    this.#settings = settings;
    this.#settingsAt = Date.now();
  }

  async listSubmissions() {
    await this.ready();
    return (await this.client.get(RANGES.submissions)).map(rowToSubmission).filter((s) => s.email);
  }

  /** One row per email: replace it if it exists, otherwise append. */
  async upsertSubmission(submission, settings) {
    await this.ready();
    const tab = q(TABS.submissions);
    const [emails, created] = await this.client.batchGet([`${tab}!D2:D`, `${tab}!K2:K`]);
    const index = emails.findIndex((row) => normalizeEmail(row[0]) === submission.email);
    if (index === -1) {
      await this.client.append(`${tab}!A:L`, [submissionToRow({ ...submission, createdAt: submission.updatedAt }, settings)]);
      return 'created';
    }
    const row = index + 2;
    const createdAt = created[index]?.[0] || submission.updatedAt;
    await this.client.update(`${tab}!A${row}:L${row}`, [submissionToRow({ ...submission, createdAt }, settings)]);
    return 'updated';
  }

  async log(entry) {
    await this.ready();
    await this.client.append(`${q(TABS.log)}!A:F`, [logToRow(entry)]);
  }

  async getSchedule() {
    await this.ready();
    return (await this.client.get(RANGES.schedule)).map(rowToSchedule).filter((r) => r.start && r.studentEmail);
  }

  async saveSchedule(rows) {
    await this.ready();
    await this.client.clear(RANGES.schedule);
    if (rows.length) await this.client.update(`${q(TABS.schedule)}!A2`, rows.map(scheduleToRow));
  }

  /** Everything the dashboard needs, in one API call. */
  async loadAll() {
    await this.ready();
    const [settingsRows, submissionRows, scheduleRows] = await this.client.batchGet([
      RANGES.settings,
      RANGES.submissions,
      RANGES.schedule,
    ]);
    return {
      settings: this.#cacheSettings(settingsRows),
      submissions: submissionRows.map(rowToSubmission).filter((s) => s.email),
      schedule: scheduleRows.map(rowToSchedule).filter((r) => r.start && r.studentEmail),
    };
  }
}
