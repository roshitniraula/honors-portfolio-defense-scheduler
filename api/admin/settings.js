// PUT /api/admin/settings: change the defense window (passcode required).
import { normalizeSettings } from '../../public/js/shared/settings.js';
import { HttpError, json, readJson, requireAdmin, route } from '../../lib/http.js';
import { getStore } from '../../lib/store.js';

export const PUT = route(async (request) => {
  requireAdmin(request);
  const body = await readJson(request);
  const { ok, value, errors } = normalizeSettings(body?.settings ?? {});
  if (!ok) throw new HttpError(422, 'Please fix the highlighted settings.', { fields: errors });
  const store = await getStore();
  await store.saveSettings(value);
  return json({ ok: true, settings: value });
});
