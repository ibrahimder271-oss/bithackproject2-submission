import { route, json, badRequest } from '@/lib/http';
import { one } from '@/lib/db';
import { DOC_LABELS, CATEGORY_LABELS } from '@/lib/labels';
import { enforce, MIN } from '@/lib/rateLimit';
import { clientIp } from '@/lib/http';

/**
 * Page publique de vérification d'authenticité (QR Code des reçus, badges, attestations, actes, rapports).
 * Ne renvoie que le minimum nécessaire à la vérification (pas d'e-mail, pas de téléphone).
 */
export const GET = route(async (request, ctx) => {
  enforce([{ key: `verify:${clientIp(request)}`, limit: 60, windowMs: MIN }]);
  const { code } = await ctx.params;
  const c = String(code).toUpperCase();
  if (!/^[A-Z0-9]{20}$/.test(c)) throw badRequest('Code invalide.');
  const doc = await one(
    `SELECT d.type, d.target_type, d.target_id, d.holder_name, d.created_at, e.title AS event_title,
            e.start_date, e.end_date, e.location
       FROM generated_documents d JOIN events e ON e.id = d.event_id WHERE d.verification_code = ?`,
    [c],
  );
  if (!doc) return json({ valid: false, message: 'Aucun document authentique ne correspond à ce code.' });
  const result = {
    valid: true,
    type: doc.type,
    type_label: DOC_LABELS[doc.type],
    holder_name: doc.holder_name,
    issued_at: doc.created_at,
    event: { title: doc.event_title, start_date: doc.start_date, end_date: doc.end_date, location: doc.location },
  };
  if (doc.target_type === 'registration') {
    const reg = await one('SELECT category, status, paid_at, present, amount, transaction_ref FROM registrations WHERE id = ?', [doc.target_id]);
    result.registration = {
      category: CATEGORY_LABELS[reg.category],
      payment: reg.status === 'paid' ? 'Payée' : 'Non payée',
      paid_at: reg.paid_at,
      present: !!reg.present,
      ...(doc.type === 'receipt' ? { amount: reg.amount, transaction_ref: reg.transaction_ref } : {}),
    };
  }
  return json(result);
});
