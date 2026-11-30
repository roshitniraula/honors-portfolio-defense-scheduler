/**
 * Minimal Google Sheets v4 client with no dependencies.
 *
 * Signs in as a service account: builds a JWT, signs it with Node's crypto,
 * swaps it for an access token (cached ~1 hour), then calls the REST API.
 * Writes use valueInputOption=RAW, so text that starts with "=" is stored as
 * text and can never run as a formula.
 */
import { createSign } from 'node:crypto';

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const API = 'https://sheets.googleapis.com/v4/spreadsheets';
const SCOPE = 'https://www.googleapis.com/auth/spreadsheets';

/**
 * Service-account credentials from the environment: either the whole JSON key
 * (raw or base64) in GOOGLE_SERVICE_ACCOUNT_JSON, or GOOGLE_SERVICE_ACCOUNT_EMAIL
 * plus GOOGLE_PRIVATE_KEY. Returns null when neither is set.
 */
export function readCredentials(env = process.env) {
  const raw = env.GOOGLE_SERVICE_ACCOUNT_JSON?.trim();
  if (raw) {
    let parsed;
    try {
      parsed = JSON.parse(raw.startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8'));
    } catch {
      // Don't echo the parse error: it can quote part of the private key.
      throw new Error('GOOGLE_SERVICE_ACCOUNT_JSON is not valid JSON (or base64-encoded JSON).');
    }
    if (!parsed.client_email || !parsed.private_key) {
      throw new Error('GOOGLE_SERVICE_ACCOUNT_JSON is missing client_email or private_key.');
    }
    return { email: parsed.client_email, privateKey: parsed.private_key };
  }
  const email = env.GOOGLE_SERVICE_ACCOUNT_EMAIL?.trim();
  const key = env.GOOGLE_PRIVATE_KEY?.trim();
  if (email && key) {
    return { email, privateKey: key.replace(/^"|"$/g, '').replace(/\\n/g, '\n') };
  }
  return null;
}

const b64url = (value) => Buffer.from(value).toString('base64url');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export class SheetsClient {
  #token = null;
  #expires = 0;

  constructor({ spreadsheetId, credentials, fetch: fetchImpl = globalThis.fetch }) {
    this.id = spreadsheetId;
    this.credentials = credentials;
    this.fetch = fetchImpl;
  }

  async token() {
    const now = Math.floor(Date.now() / 1000);
    if (this.#token && now < this.#expires - 60) return this.#token;
    const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
    const claims = b64url(
      JSON.stringify({ iss: this.credentials.email, scope: SCOPE, aud: TOKEN_URL, iat: now, exp: now + 3600 }),
    );
    const signature = createSign('RSA-SHA256').update(`${header}.${claims}`).sign(this.credentials.privateKey, 'base64url');
    const res = await this.fetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion: `${header}.${claims}.${signature}`,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.access_token) {
      throw new Error(`Google sign-in failed (${res.status}): ${data.error_description || data.error || 'no token returned'}`);
    }
    this.#token = data.access_token;
    this.#expires = now + (data.expires_in || 3600);
    return this.#token;
  }

  async call(path, { method = 'GET', query = {}, body } = {}) {
    const url = new URL(`${API}/${encodeURIComponent(this.id)}${path}`);
    for (const [key, value] of Object.entries(query)) {
      for (const item of [value].flat()) url.searchParams.append(key, item);
    }
    for (let attempt = 0; ; attempt++) {
      const res = await this.fetch(url, {
        method,
        headers: {
          authorization: `Bearer ${await this.token()}`,
          ...(body ? { 'content-type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(15_000),
      });
      // Back off and retry on rate limits and Google-side hiccups.
      if ((res.status === 429 || res.status >= 500) && attempt < 3) {
        await sleep(500 * 2 ** attempt);
        continue;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(`Google Sheets ${method} ${path || '/'} failed (${res.status}): ${data.error?.message || res.statusText}`);
      }
      return data;
    }
  }

  async sheetTitles() {
    const data = await this.call('', { query: { fields: 'sheets.properties.title' } });
    return (data.sheets ?? []).map((s) => s.properties.title);
  }

  addSheets(titles) {
    return this.call(':batchUpdate', {
      method: 'POST',
      body: { requests: titles.map((title) => ({ addSheet: { properties: { title, gridProperties: { frozenRowCount: 1 } } } })) },
    });
  }

  async get(range) {
    return (await this.call(`/values/${encodeURIComponent(range)}`)).values ?? [];
  }

  async batchGet(ranges) {
    const data = await this.call('/values:batchGet', { query: { ranges } });
    return (data.valueRanges ?? []).map((r) => r.values ?? []);
  }

  update(range, values) {
    return this.call(`/values/${encodeURIComponent(range)}`, { method: 'PUT', query: { valueInputOption: 'RAW' }, body: { values } });
  }

  batchUpdate(data) {
    return this.call('/values:batchUpdate', { method: 'POST', body: { valueInputOption: 'RAW', data } });
  }

  append(range, values) {
    return this.call(`/values/${encodeURIComponent(range)}:append`, {
      method: 'POST',
      query: { valueInputOption: 'RAW', insertDataOption: 'INSERT_ROWS' },
      body: { values },
    });
  }

  clear(range) {
    return this.call(`/values/${encodeURIComponent(range)}:clear`, { method: 'POST', body: {} });
  }
}
