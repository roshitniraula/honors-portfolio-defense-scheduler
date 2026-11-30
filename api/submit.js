// POST /api/submit: save one person's availability (replaces their earlier answer).
import { validateSubmission } from '../public/js/shared/validate.js';
import { HttpError, clientIp, json, rateLimit, readJson, route } from '../lib/http.js';
import { getStore } from '../lib/store.js';

export const POST = route(async (request) => {
  // Generous: a whole class on campus Wi-Fi can share one IP address.
  rateLimit(`submit:${clientIp(request)}`, 100, 10 * 60 * 1000);
  const body = await readJson(request);

  // Honeypot: people never see this field; bots tend to fill it in.
  if (body?.website) return json({ ok: true, status: 'created' });

  const store = await getStore();
  const settings = await store.getSettings();
  const { ok, value, errors } = validateSubmission(body, settings);
  if (!ok) throw new HttpError(422, 'Please fix the highlighted fields.', { fields: errors });

  const now = new Date().toISOString();
  const status = await store.upsertSubmission({ ...value, updatedAt: now }, settings);
  await store
    .log({ at: now, status, role: value.role, name: value.name, email: value.email, slots: value.slots.length })
    .catch((err) => console.error('[log] Could not write to the Log tab:', err.message));

  return json({ ok: true, status });
});
