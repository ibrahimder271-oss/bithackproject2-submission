import { route, json } from '@/lib/http';
import { requireUser } from '@/lib/auth';
import { query } from '@/lib/db';
import { signedUrl } from '@/lib/storage';
import { DOC_LABELS } from '@/lib/labels';
import { eventIsOver, issueAttestation, issuePaymentDocuments } from '@/lib/registrations';
import { loadEvent } from '@/lib/rbac';

/** Inscriptions de l'utilisateur connecté (A1/A2/…) avec ses documents (reçu, badge, attestation après clôture) */
export const GET = route(async () => {
  const user = await requireUser();
  const regs = await query(
    `SELECT r.id, r.event_id, r.category, r.amount, r.status, r.present, r.paid_at, r.created_at,
            e.title AS event_title, e.slug
       FROM registrations r JOIN events e ON e.id = r.event_id WHERE r.user_id = ? ORDER BY r.created_at DESC`,
    [user.id],
  );
  const out = [];
  for (const r of regs) {
    if (r.status === 'paid') {
      await issuePaymentDocuments(r.id);
      if (r.present) {
        const ev = await loadEvent(r.event_id);
        if (ev && eventIsOver(ev)) await issueAttestation(r, ev);
      }
    }
    const docs = await query(
      `SELECT id, type FROM generated_documents WHERE target_type = 'registration' AND target_id = ? ORDER BY FIELD(type, 'receipt', 'badge', 'attestation')`,
      [r.id],
    );
    out.push({ ...r, documents: docs.map((d) => ({ type: d.type, label: DOC_LABELS[d.type], url: signedUrl('doc', d.id) })) });
  }
  return json({ registrations: out });
});
