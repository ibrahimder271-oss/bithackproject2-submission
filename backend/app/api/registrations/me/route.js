import { route, json } from '@/lib/http';
import { query, one } from '@/lib/db';
import { auditTrail } from '@/lib/audit';
import { accommodationOffers, eventIsOver, issueAttestation, issuePaymentDocuments, requireRegistrationByToken } from '@/lib/registrations';
import { registrationTimeline } from '@/lib/timeline';
import { signedUrl } from '@/lib/storage';
import { loadEvent } from '@/lib/rbac';
import { CATEGORY_LABELS, DOC_LABELS } from '@/lib/labels';

/**
 * Espace du participant (sans compte) : authentifié par le jeton personnel reçu à l'inscription,
 * transmis dans l'en-tête X-Registration-Token (jamais dans l'URL envoyée au serveur).
 */
export const GET = route(async (request) => {
  const reg = await requireRegistrationByToken(request);
  const event = await loadEvent(reg.event_id);
  if (reg.status === 'paid') await issuePaymentDocuments(reg.id);
  if (reg.status === 'paid' && reg.present && eventIsOver(event)) await issueAttestation(reg, event);
  const [payments, docs, log, booking, offers] = await Promise.all([
    query('SELECT transaction_ref, gateway, amount, status, failure_reason, created_at, updated_at FROM payment_attempts WHERE registration_id = ? ORDER BY id', [reg.id]),
    query(`SELECT id, type, verification_code, created_at FROM generated_documents WHERE target_type = 'registration' AND target_id = ? ORDER BY id`, [reg.id]),
    auditTrail('registration', reg.id),
    one('SELECT b.nights, o.residence_name, o.price_per_night, (b.nights * o.price_per_night) AS total_cost FROM accommodation_bookings b JOIN accommodation_offers o ON o.id = b.offer_id WHERE b.registration_id = ?', [reg.id]),
    accommodationOffers(reg.event_id),
  ]);
  const attestation = docs.find((d) => d.type === 'attestation');
  return json({
    registration: {
      full_name: reg.full_name, email: reg.email, institution: reg.institution, phone: reg.phone,
      category: reg.category, category_label: CATEGORY_LABELS[reg.category], amount: reg.amount, status: reg.status,
      transaction_ref: reg.transaction_ref, paid_at: reg.paid_at, present: !!reg.present, created_at: reg.created_at,
    },
    event: { title: event.title, slug: event.slug, start_date: event.start_date, end_date: event.end_date, location: event.location, status: event.status },
    payments,
    documents: docs.map((d) => ({ type: d.type, label: DOC_LABELS[d.type], verification_code: d.verification_code, created_at: d.created_at, url: signedUrl('doc', d.id) })),
    accommodation: { booking, offers: offers.map((o) => ({ ...o, remaining: Math.max(0, Number(o.remaining)) })) },
    timeline: registrationTimeline(reg, log, { attestation }),
  });
});
