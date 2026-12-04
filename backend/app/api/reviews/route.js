import { route, json } from '@/lib/http';
import { requireUser } from '@/lib/auth';
import { myReviews } from '@/lib/submissions';

/** Évaluations assignées à l'utilisateur — vue double aveugle (aucun nom ni affiliation) */
export const GET = route(async () => {
  const user = await requireUser();
  return json({ reviews: await myReviews(user) });
});
