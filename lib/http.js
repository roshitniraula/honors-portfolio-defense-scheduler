/**
 * Small helpers for the Web-standard (Request -> Response) API handlers that
 * Vercel runs and that server.js runs locally.
 */
import { createHash, timingSafeEqual } from 'node:crypto';

export class HttpError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

export function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
  });
}

/** Wrap a handler so thrown HttpErrors become JSON responses and anything else a safe 500. */
export function route(handler) {
  return async (request) => {
    try {
      return await handler(request);
    } catch (err) {
      if (err instanceof HttpError) return json({ error: err.message, ...err.extra }, err.status);
      console.error(err);
      return json({ error: 'Something went wrong on our side. Please try again in a minute.' }, 500);
    }
  };
}

export async function readJson(request, maxBytes = 64 * 1024) {
  if (!(request.headers.get('content-type') ?? '').includes('application/json')) {
    throw new HttpError(415, 'Send the request as JSON.');
  }
  const text = await request.text();
  if (text.length > maxBytes) throw new HttpError(413, 'That request is too large.');
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(400, 'That request was not valid JSON.');
  }
}

export function clientIp(request) {
  return (request.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || 'unknown';
}

// Per-instance sliding window. On serverless this is a speed bump, not a wall.
const hits = new Map();

export function rateLimit(key, limit, windowMs) {
  const now = Date.now();
  const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  if (recent.length >= limit) throw new HttpError(429, 'Too many requests. Please wait a few minutes and try again.');
  recent.push(now);
  hits.set(key, recent);
  if (hits.size > 5000) hits.clear();
}

const digest = (value) => createHash('sha256').update(String(value)).digest();

/** Throws unless the request carries `Authorization: Bearer <ADMIN_PASSCODE>`. */
export function requireAdmin(request) {
  const expected = process.env.ADMIN_PASSCODE;
  if (!expected) throw new HttpError(503, 'The staff dashboard is turned off. Set ADMIN_PASSCODE to turn it on.');
  const header = request.headers.get('authorization') ?? '';
  const given = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (given && timingSafeEqual(digest(given), digest(expected))) return;
  rateLimit(`admin-fail:${clientIp(request)}`, 10, 10 * 60 * 1000);
  throw new HttpError(401, 'That passcode is not right.');
}
