import { route, json } from '@/lib/http';
import { publicEventList, cfpState } from '@/lib/events';
import { query } from '@/lib/db';

/** Liste publique des événements validés + facultés pour l'agenda consolidé (EV-04) */
export const GET = route(async () => {
  const [list, faculties] = await Promise.all([
    publicEventList(),
    query(`SELECT id, name FROM entities WHERE type = 'faculty' ORDER BY name`),
  ]);
  return json(
    { events: list.map((e) => ({ ...e, cfp_state: cfpState(e) })), faculties },
    { headers: { 'Cache-Control': 'public, max-age=30, stale-while-revalidate=60' } },
  );
});
