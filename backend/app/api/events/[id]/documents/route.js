import { route, json, intParam } from '@/lib/http';
import { requireUser } from '@/lib/auth';
import { requireEventAccess } from '@/lib/rbac';
import { query } from '@/lib/db';
import { signedUrl } from '@/lib/storage';
import { DOC_LABELS } from '@/lib/labels';

/** Documents de niveau événement + attestations personnelles liées */
export const GET = route(async (request, ctx) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const { event, access } = await requireEventAccess(user, intParam(id), 'read');
  const allowFinalReport = access.manage || ['N1', 'N2', 'N3', 'N4'].includes(user.role);
  const docs = await query(
    `SELECT id, type, target_type, target_id, holder_name, verification_code, created_at
       FROM generated_documents
      WHERE event_id = ?
        AND (
          target_type = 'event'
          OR type IN ('comm_attestation','reviewer_attestation','org_attestation','volunteer_attestation','invitation_letter','award_attestation')
        )
      ORDER BY created_at DESC, id DESC`,
    [event.id],
  );
  const filtered = docs.filter((d) => {
    if (d.type === 'final_report' && !allowFinalReport) return false;
    if (d.type === 'participants_list' && !(access.manage || access.registrationsRead || access.logistics)) return false;
    if (d.type === 'attendance_sheet' && !(access.manage || access.logistics)) return false;
    return true;
  });
  return json({
    documents: filtered.map((d) => ({
      ...d,
      label: DOC_LABELS[d.type] || d.type,
      url: signedUrl('doc', d.id),
    })),
  });
});
