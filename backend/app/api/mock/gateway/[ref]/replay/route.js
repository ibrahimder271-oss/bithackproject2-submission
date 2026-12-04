import { route, json } from '@/lib/http';
import { gatewayReplay } from '@/lib/registrations';

/** Démo : la passerelle renvoie le même webhook → aucun double traitement (idempotence) */
export const POST = route(async (request, ctx) => {
  const { ref } = await ctx.params;
  return json(await gatewayReplay(ref));
});
