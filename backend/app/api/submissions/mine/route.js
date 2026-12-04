import { route, json } from '@/lib/http';
import { requireUser } from '@/lib/auth';
import { mySubmissions } from '@/lib/submissions';

export const GET = route(async () => {
  const user = await requireUser();
  return json({ submissions: await mySubmissions(user) });
});
