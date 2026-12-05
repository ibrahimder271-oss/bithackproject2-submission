import { route, json } from '@/lib/http';
import { requireUser } from '@/lib/auth';
import { consolidatedDashboard } from '@/lib/events';

export const GET = route(async () => {
  const user = await requireUser();
  return json(await consolidatedDashboard(user));
});
