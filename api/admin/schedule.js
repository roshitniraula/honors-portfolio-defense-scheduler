// PUT /api/admin/schedule: save the defense schedule to the Schedule tab (passcode required).
import { sanitizeScheduleRow } from '../../lib/records.js';
import { HttpError, json, readJson, requireAdmin, route } from '../../lib/http.js';
import { getStore } from '../../lib/store.js';

export const PUT = route(async (request) => {
  requireAdmin(request);
  const body = await readJson(request, 512 * 1024);
  if (!Array.isArray(body?.rows) || body.rows.length > 1000) {
    throw new HttpError(400, 'Send the schedule as a list of up to 1,000 rows.');
  }
  const rows = body.rows.map(sanitizeScheduleRow);
  if (rows.some((r) => !r)) throw new HttpError(422, 'Some schedule rows weren’t valid. Generate the schedule again and retry.');
  const store = await getStore();
  await store.saveSchedule(rows);
  return json({ ok: true, saved: rows.length, savedAt: new Date().toISOString() });
});
