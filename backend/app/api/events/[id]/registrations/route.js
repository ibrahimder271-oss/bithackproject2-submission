import { NextResponse } from 'next/server';
import { route, json, intParam } from '@/lib/http';
import { requireUser } from '@/lib/auth';
import { requireEventAccess } from '@/lib/rbac';
import { query } from '@/lib/db';
import { eventStats } from '@/lib/events';
import { CATEGORY_LABELS } from '@/lib/labels';
import { signedUrl } from '@/lib/storage';
import { eventIsOver, issueAttestation, issuePaymentDocuments } from '@/lib/registrations';

function csvCell(v) {
  let s = v == null ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

/** IN-06 / RG-17 — Liste des inscrits (complète pour organisateur, trésorier et logistique ; lecture ◎ pour N1–N4) + export CSV */
export const GET = route(async (request, ctx) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const { event, access } = await requireEventAccess(user, intParam(id), 'registrationsRead');
  const full = access.manage || access.finance || access.logistics;
  const showPayments = access.manage || access.finance;
  const rows = await query(
    `SELECT r.id, r.full_name, r.email, r.phone, r.institution, r.category, r.attendance_mode,
            r.dietary_needs, r.accessibility_needs, r.needs_meal, r.amount, r.status,
            r.transaction_ref, r.paid_at, r.present, r.checked_in_at, r.created_at, o.residence_name, b.nights,
            (b.nights * o.price_per_night) AS accommodation_cost,
            sp.full_name AS sponsored_by_name
       FROM registrations r
       LEFT JOIN accommodation_bookings b ON b.registration_id = r.id
       LEFT JOIN accommodation_offers o ON o.id = b.offer_id
       LEFT JOIN registrations sp ON sp.id = r.sponsored_by_registration_id
      WHERE r.event_id = ? ORDER BY r.full_name`,
    [event.id],
  );
  const list = rows.map((r) => ({
    ...r,
    email: full ? r.email : undefined,
    phone: full ? r.phone : undefined,
    transaction_ref: showPayments ? r.transaction_ref : undefined,
  }));
  if (request.nextUrl.searchParams.get('format') === 'csv') {
    const header = ['Nom', 'E-mail', 'Téléphone', 'Établissement', 'Catégorie', 'Mode', 'Montant (DZD)', 'Statut', 'Référence transaction', 'Payé le (UTC)', 'Présent', 'Pointé le (UTC)', 'Hébergement', 'Nuits', 'Coût hébergement (DZD)'];
    const lines = list.map((r) => [r.full_name, r.email, r.phone, r.institution, CATEGORY_LABELS[r.category] || r.category,
      r.attendance_mode === 'online' ? 'En ligne' : 'Présentiel', r.amount,
      r.status === 'paid' ? 'Payé' : 'En attente de paiement', r.transaction_ref, r.paid_at, r.present ? 'Oui' : 'Non', r.checked_in_at,
      r.residence_name, r.nights, r.accommodation_cost].map(csvCell).join(';'));
    const csv = '﻿' + [header.map(csvCell).join(';'), ...lines].join('\r\n');
    return new NextResponse(csv, {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="inscrits-${event.slug}.csv"`,
      },
    });
  }
  if (full) {
    const over = eventIsOver(event);
    for (const r of list) {
      if (r.status === 'paid') {
        const docs = await issuePaymentDocuments(r.id);
        r.badge_url = signedUrl('doc', docs.badge.id);
        r.receipt_url = signedUrl('doc', docs.receipt.id);
        if (r.present && over) {
          const att = await issueAttestation(r, event);
          r.attestation_url = signedUrl('doc', att.id);
        }
      }
    }
  }
  return json({ registrations: list, stats: await eventStats(event.id), full_access: full });
});
