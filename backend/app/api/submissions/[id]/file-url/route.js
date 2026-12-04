import { route, json, intParam, notFound } from '@/lib/http';
import { requireUser } from '@/lib/auth';
import { canDecide, eventAccess, loadEvent } from '@/lib/rbac';
import { one } from '@/lib/db';
import { signedUrl } from '@/lib/storage';

/**
 * URL signée et temporaire d'une version du PDF.
 * Auteur et président/organisateur : original. Les évaluateurs passent par /api/reviews/:id
 * qui ne fournit que la copie anonymisée.
 */
export const GET = route(async (request, ctx) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const sub = await one('SELECT id, event_id, submitter_id, current_version FROM submissions WHERE id = ?', [intParam(id)]);
  if (!sub) throw notFound('Soumission introuvable.');
  const isAuthor = sub.submitter_id === user.id;
  const access = await eventAccess(user, await loadEvent(sub.event_id));
  if (!isAuthor && !canDecide(access)) throw notFound('Soumission introuvable.');
  const v = request.nextUrl.searchParams.get('version');
  const version = v ? intParam(v, 'version') : sub.current_version;
  const file = await one('SELECT id FROM submission_files WHERE submission_id = ? AND version = ?', [sub.id, version]);
  if (!file) throw notFound('Version introuvable.');
  return json({ url: signedUrl('sub', file.id, 'orig') });
});
