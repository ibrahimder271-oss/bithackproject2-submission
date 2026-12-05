import { route, json, readJson, clientIp, intParam, notFound } from '@/lib/http';
import { requireUser } from '@/lib/auth';
import { requireEventAccess } from '@/lib/rbac';
import { awardSchema } from '@/lib/validation';
import { one } from '@/lib/db';
import { setSubmissionAward } from '@/lib/postevent';

/** Bonus M6 — Attribution Prix de la meilleure communication / du meilleur poster + certificat Recteur */
export const POST = route(async (request, ctx) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const sub = await one('SELECT id, event_id FROM submissions WHERE id = ?', [intParam(id)]);
  if (!sub) throw notFound('Soumission introuvable.');
  const { event } = await requireEventAccess(user, sub.event_id, ['chair', 'manage']);
  const { award } = awardSchema.parse(await readJson(request, 1024));
  return json(await setSubmissionAward(event, sub.id, award, user, clientIp(request)));
});
