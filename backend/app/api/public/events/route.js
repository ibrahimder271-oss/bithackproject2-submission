import { route, json } from '@/lib/http';
import { publicEventList, cfpState } from '@/lib/events';

/** Liste publique des événements validés (accessible sans connexion) */
export const GET = route(async () => {
  const list = await publicEventList();
  return json(
    { events: list.map((e) => ({ ...e, cfp_state: cfpState(e) })) },
    { headers: { 'Cache-Control': 'public, max-age=30, stale-while-revalidate=60' } },
  );
});
