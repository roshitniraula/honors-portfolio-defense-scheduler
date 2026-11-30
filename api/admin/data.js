// GET /api/admin/data: everything the staff dashboard shows (passcode required).
import { json, requireAdmin, route } from '../../lib/http.js';
import { getStore } from '../../lib/store.js';

export const GET = route(async (request) => {
  requireAdmin(request);
  const store = await getStore();
  const data = await store.loadAll();
  return json({ ...data, storage: store.mode, fetchedAt: new Date().toISOString() });
});
