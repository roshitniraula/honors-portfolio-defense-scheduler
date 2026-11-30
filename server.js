/**
 * Local development server. Serves public/ as static files and runs api/*.js
 * handlers the same way Vercel does (Web Request in, Response out), so what
 * works here deploys unchanged. Not used in production on Vercel.
 *
 *   npm run dev     restart on file changes
 *   npm start       plain run
 */
import { existsSync, readFileSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('.', import.meta.url));
const PUBLIC_DIR = join(ROOT, 'public');
const API_DIR = join(ROOT, 'api');
const MAX_BODY_BYTES = 1024 * 1024;

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2',
};

// Serve the same security headers as production (single source: vercel.json).
const vercel = JSON.parse(readFileSync(join(ROOT, 'vercel.json'), 'utf8'));
const SECURITY_HEADERS = Object.fromEntries(
  (vercel.headers ?? []).flatMap((rule) => rule.headers).map(({ key, value }) => [key, value]),
);

function sendJson(res, status, data, headers = {}) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', ...headers });
  res.end(JSON.stringify(data));
}

function readBody(req) {
  return new Promise((done, fail) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        fail(Object.assign(new Error('Request body too large'), { status: 413 }));
        req.destroy();
      } else chunks.push(chunk);
    });
    req.on('end', () => done(Buffer.concat(chunks)));
    req.on('error', fail);
  });
}

async function serveApi(req, res, url) {
  const name = url.pathname.slice('/api/'.length).replace(/\/$/, '');
  const file = join(API_DIR, `${name}.js`);
  if (!/^[a-z0-9-]+(\/[a-z0-9-]+)*$/.test(name) || !existsSync(file)) return sendJson(res, 404, { error: 'Not found.' });

  const mod = await import(pathToFileURL(file).href);
  const handler = mod[req.method === 'HEAD' ? 'GET' : req.method];
  if (typeof handler !== 'function') {
    const allow = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].filter((m) => typeof mod[m] === 'function').join(', ');
    return sendJson(res, 405, { error: 'Method not allowed.' }, { allow });
  }

  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (value !== undefined) headers.set(key, Array.isArray(value) ? value.join(', ') : value);
  }
  if (!headers.has('x-forwarded-for')) headers.set('x-forwarded-for', req.socket.remoteAddress ?? '');
  const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : await readBody(req);

  const response = await handler(new Request(url, { method: req.method, headers, body }));
  res.writeHead(response.status, Object.fromEntries(response.headers));
  res.end(req.method === 'HEAD' ? undefined : Buffer.from(await response.arrayBuffer()));
}

async function notFound(res) {
  const page = await readFile(join(PUBLIC_DIR, '404.html')).catch(() => 'Not found');
  res.writeHead(404, { 'content-type': 'text/html; charset=utf-8' });
  res.end(page);
}

async function serveStatic(req, res, url) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { allow: 'GET, HEAD' });
    return res.end();
  }
  let pathname;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    return notFound(res);
  }
  // Clean URLs like Vercel: /admin serves admin.html.
  const candidates = pathname.endsWith('/') ? [`${pathname}index.html`] : [pathname, `${pathname}.html`];
  for (const candidate of candidates) {
    const file = resolve(PUBLIC_DIR, `.${candidate}`);
    if (!file.startsWith(PUBLIC_DIR + sep)) return notFound(res);
    const info = await stat(file).catch(() => null);
    if (!info?.isFile()) continue;
    res.writeHead(200, {
      'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
      'content-length': info.size,
      'cache-control': 'no-cache',
    });
    return res.end(req.method === 'HEAD' ? undefined : await readFile(file));
  }
  return notFound(res);
}

export function createAppServer() {
  return createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host ?? 'localhost'}`);
    for (const [key, value] of Object.entries(SECURITY_HEADERS)) res.setHeader(key, value);
    try {
      if (url.pathname.startsWith('/api/')) await serveApi(req, res, url);
      else await serveStatic(req, res, url);
    } catch (err) {
      const status = err.status ?? 500;
      if (status === 500) console.error(err);
      if (!res.headersSent) sendJson(res, status, { error: status === 413 ? 'That request is too large.' : 'Internal server error.' });
      else res.end();
    }
  });
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  try {
    process.loadEnvFile(join(ROOT, '.env'));
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  const port = Number(process.env.PORT) || 3000;
  createAppServer().listen(port, async () => {
    let storage;
    try {
      const { getStore } = await import('./lib/store.js');
      const store = await getStore();
      storage =
        store.mode === 'sheets'
          ? 'Google Sheets'
          : `local files in ./${process.env.DATA_DIR || 'data'} (add Google settings to .env to use Sheets)`;
    } catch (err) {
      storage = `not ready: ${err.message}`;
    }
    const admin = process.env.ADMIN_PASSCODE ? '' : '  (set ADMIN_PASSCODE in .env to turn on)';
    console.log(`
  Honors defense scheduler

  Form        http://localhost:${port}
  Dashboard   http://localhost:${port}/admin${admin}
  Storage     ${storage}
`);
  });
}
