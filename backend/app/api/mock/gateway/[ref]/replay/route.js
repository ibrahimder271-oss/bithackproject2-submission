import { route, json } from '@/lib/http';
import { gatewayReplay } from '@/lib/registrations';

export const POST = route(async (request, ctx) => {
  const { ref } = await ctx.params;
  return json(await gatewayReplay(ref));
});
