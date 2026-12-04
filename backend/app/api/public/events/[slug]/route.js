import { route, json, notFound, badRequest } from '@/lib/http';
import { publicEvent, cfpState } from '@/lib/events';
import { accommodationOffers, eventOpenForRegistration } from '@/lib/registrations';

/**
 * EV-04 — Page publique générée à partir des données ; publiée uniquement après validation N3.
 * Réponse mise en cache (serveur 30 s + Cache-Control) pour absorber les pics d'inscriptions.
 */
export const GET = route(async (request, ctx) => {
  const { slug } = await ctx.params;
  if (!/^[a-z0-9-]{3,120}$/.test(slug)) throw badRequest('Identifiant invalide.');
  const ev = await publicEvent(slug);
  if (!ev) throw notFound('Événement introuvable ou non encore publié.');
  const { _id, ...pub } = ev;
  const accommodation = (await accommodationOffers(_id)).map((o) => ({
    id: o.id, residence_name: o.residence_name, price_per_night: o.price_per_night, remaining: Math.max(0, Number(o.remaining)),
  }));
  return json(
    { event: { ...pub, id: _id, cfp_state: cfpState(ev), registration_open: eventOpenForRegistration(ev), accommodation } },
    { headers: { 'Cache-Control': 'public, max-age=30, stale-while-revalidate=60' } },
  );
});
