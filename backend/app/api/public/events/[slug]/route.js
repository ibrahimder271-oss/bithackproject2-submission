import { route, json, notFound, badRequest } from '@/lib/http';
import { publicEvent, cfpState } from '@/lib/events';
import { accommodationOffers, eventOpenForRegistration } from '@/lib/registrations';
import { one } from '@/lib/db';

/**
 * EV-07 — Page publique générée à partir des données ; publiée après validation finale.
 * Réponse mise en cache (serveur 30 s + Cache-Control).
 */
export const GET = route(async (request, ctx) => {
  const { slug } = await ctx.params;
  if (!/^[a-z0-9-]{3,120}$/.test(slug)) throw badRequest('Identifiant invalide.');
  const ev = await publicEvent(slug);
  if (!ev) throw notFound('Événement introuvable ou non encore publié.');
  const { _id, ...pub } = ev;
  const [offers, capRow] = await Promise.all([
    accommodationOffers(_id),
    one(`SELECT COUNT(*) AS taken FROM registrations WHERE event_id = ? AND attendance_mode = 'presential' AND status <> 'cancelled'`, [_id]),
  ]);
  const accommodation = offers.map((o) => ({
    id: o.id, residence_name: o.residence_name, price_per_night: o.price_per_night, remaining: Math.max(0, Number(o.remaining)),
  }));
  const presentialTaken = Number(capRow?.taken || 0);
  const presentialFull = ev.max_capacity != null && presentialTaken >= Number(ev.max_capacity);
  return json(
    {
      event: {
        ...pub,
        id: _id,
        cfp_state: cfpState(ev),
        registration_open: eventOpenForRegistration(ev),
        presential_taken: presentialTaken,
        presential_full: presentialFull,
        accommodation,
      },
    },
    { headers: { 'Cache-Control': 'public, max-age=30, stale-while-revalidate=60' } },
  );
});
