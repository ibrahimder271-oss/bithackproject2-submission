import { route, json, intParam } from '@/lib/http';
import { requireUser } from '@/lib/auth';
import { requireEventAccess } from '@/lib/rbac';
import { query } from '@/lib/db';
import { signedUrl } from '@/lib/storage';
import { DOC_LABELS } from '@/lib/labels';

/** Documents de niveau événement (actes, rapport final) : URL signées temporaires */
export const GET = route(async (request, ctx) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const { event, access } = await requireEventAccess(user, intParam(id), 'read');
  const types = access.manage || ['N2', 'N3'].includes(user.role) ? ['proceedings', 'final_report'] : ['proceedings'];
  const docs = await query(
    `SELECT id, type, verification_code, created_at FROM generated_documents WHERE event_id = ? AND target_type = 'event' AND type IN (?, ?)`,
    [event.id, types[0], types[1] || types[0]],
  );
  return json({
    documents: docs.map((d) => ({ ...d, label: DOC_LABELS[d.type], url: signedUrl('doc', d.id) })),
  });
});
