import { route, json, intParam, notFound } from '@/lib/http';
import { requireUser } from '@/lib/auth';
import { canDecide, eventAccess, loadEvent } from '@/lib/rbac';
import { one } from '@/lib/db';
import { signedUrl } from '@/lib/storage';

/** CO-07 — Rapport d'évaluation anonymisé (PDF) */
export const GET = route(async (request, ctx) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const sub = await one('SELECT id, event_id, submitter_id FROM submissions WHERE id = ?', [intParam(id)]);
  if (!sub) throw notFound('Soumission introuvable.');
  const access = await eventAccess(user, await loadEvent(sub.event_id));
  if (sub.submitter_id !== user.id && !canDecide(access)) throw notFound('Soumission introuvable.');
  const doc = await one(`SELECT id FROM generated_documents WHERE type = 'review_report' AND target_type = 'submission' AND target_id = ?`, [sub.id]);
  if (!doc) throw notFound('Rapport non disponible.');
  return json({ url: signedUrl('doc', doc.id) });
});
