import { route, json } from '@/lib/http';
import { requireUser } from '@/lib/auth';
import { myReviews } from '@/lib/submissions';

export const GET = route(async () => {
  const user = await requireUser();
  return json({ reviews: await myReviews(user) });
});
