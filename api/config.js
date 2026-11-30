// GET /api/config: the defense window the form should show.
import { json, route } from '../lib/http.js';
import { getStore } from '../lib/store.js';

export const GET = route(async () => {
  const store = await getStore();
  const settings = await store.getSettings();
  return json({ settings, storage: store.mode }, 200, {
    // Let Vercel's CDN absorb page-load traffic; settings changes show up within ~30 s.
    'cache-control': 'public, max-age=0, s-maxage=30, stale-while-revalidate=300',
  });
});
