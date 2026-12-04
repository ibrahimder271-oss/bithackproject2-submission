import { route, json } from '@/lib/http';
import { requireUser } from '@/lib/auth';
import { consolidatedDashboard } from '@/lib/events';

/** M7 (TB-02 & TB-03) — Tableaux de bord consolidés Faculté (N2) et Rectorat (N3) */
export const GET = route(async () => {
  const user = await requireUser();
  return json(await consolidatedDashboard(user));
});
