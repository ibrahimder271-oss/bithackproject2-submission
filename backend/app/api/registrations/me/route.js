import { route, json } from '@/lib/http';
import { query, one } from '@/lib/db';
import { auditTrail } from '@/lib/audit';
import { accommodationOffers, eventIsOver, issueAttestation, issuePaymentDocuments, requireRegistrationByToken, sponsoredRegistrations } from '@/lib/registrations';
import { registrationTimeline } from '@/lib/timeline';
import { signedUrl } from '@/lib/storage';
import { loadEvent } from '@/lib/rbac';
import { CATEGORY_LABELS, DOC_LABELS } from '@/lib/labels';
import { listRegistrationRequests } from '@/lib/requests';

/** Espace du participant (sans compte), authentifié par X-Registration-Token */
export const GET = route(async (request) => {
  const reg = await requireRegistrationByToken(request);
  const event = await loadEvent(reg.event_id);
  if (reg.status === 'paid') await issuePaymentDocuments(reg.id);
  if (reg.status === 'paid' && reg.present && eventIsOver(event)) await issueAttestation(reg, event);
  const [payments, docs, log, booking, offers, visioSessions, requests, sponsored, fees, sponsorRow] = await Promise.all([
    query('SELECT transaction_ref, gateway, amount, status, failure_reason, created_at, updated_at FROM payment_attempts WHERE registration_id = ? ORDER BY id', [reg.id]),
    query(`SELECT id, type, verification_code, created_at FROM generated_documents WHERE target_type = 'registration' AND target_id = ? ORDER BY id`, [reg.id]),
    auditTrail('registration', reg.id),
    one('SELECT b.nights, o.residence_name, o.price_per_night, (b.nights * o.price_per_night) AS total_cost FROM accommodation_bookings b JOIN accommodation_offers o ON o.id = b.offer_id WHERE b.registration_id = ?', [reg.id]),
    accommodationOffers(reg.event_id),
    reg.status === 'paid' && (reg.attendance_mode === 'online' || ['hybrid', 'online'].includes(event.format))
      ? query(`SELECT title, day, start_time, end_time, visio_url FROM program_sessions WHERE event_id = ? AND visio_url IS NOT NULL ORDER BY day, start_time`, [reg.event_id])
      : [],
    listRegistrationRequests(reg.id),
    sponsoredRegistrations(reg.id),
    query('SELECT category, amount, amount_online FROM event_fees WHERE event_id = ?', [reg.event_id]),
    reg.sponsored_by_registration_id ? one('SELECT full_name FROM registrations WHERE id = ?', [reg.sponsored_by_registration_id]) : null,
  ]);
  const attestation = docs.find((d) => d.type === 'attestation');
  return json({
    registration: {
      id: reg.id, full_name: reg.full_name, email: reg.email, institution: reg.institution, phone: reg.phone,
      category: reg.category, category_label: CATEGORY_LABELS[reg.category] || reg.category,
      attendance_mode: reg.attendance_mode, dietary_needs: reg.dietary_needs, accessibility_needs: reg.accessibility_needs,
      needs_meal: !!reg.needs_meal, amount: reg.amount, status: reg.status,
      transaction_ref: reg.transaction_ref, paid_at: reg.paid_at, present: !!reg.present, created_at: reg.created_at,
      sponsor_name: sponsorRow?.full_name || null,
    },
    event: {
      id: event.id, title: event.title, slug: event.slug, format: event.format,
      start_date: event.start_date, end_date: event.end_date, location: event.location, status: event.status,
    },
    fees,
    visio_sessions: visioSessions,
    payments,
    documents: docs.map((d) => ({ type: d.type, label: DOC_LABELS[d.type], verification_code: d.verification_code, created_at: d.created_at, url: signedUrl('doc', d.id) })),
    accommodation: { booking, offers: offers.map((o) => ({ ...o, remaining: Math.max(0, Number(o.remaining)) })) },
    requests,
    sponsored,
    timeline: registrationTimeline(reg, log, { attestation }),
  });
});
