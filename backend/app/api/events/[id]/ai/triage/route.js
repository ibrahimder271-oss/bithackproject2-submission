import { route, json, readJson, clientIp, intParam, forbidden } from '@/lib/http';
import { requireUser } from '@/lib/auth';
import { aiTriageSchema } from '@/lib/validation';
import { requireEventAccess } from '@/lib/rbac';
import { runAiTriage } from '@/lib/requests';
import { enforce, MIN } from '@/lib/rateLimit';

/** Tri IA et traitement direct par l'organisateur ou un collaborateur habilité */
export const POST = route(async (request, ctx) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const { event, access } = await requireEventAccess(user, intParam(id), ['aiTriage', 'requestsTriage', 'manage']);
  enforce([{ key: `ai_triage:${user.id}`, limit: 40, windowMs: MIN }]);
  const data = aiTriageSchema.parse(await readJson(request, 2048));
  if (data.apply_direct && !(access.requestsTriage || access.manage)) {
    throw forbidden("Seul l'organisateur ou un collaborateur habilité au traitement peut appliquer les décisions IA.");
  }
  const result = await runAiTriage(event, user, { applyDirect: data.apply_direct, threshold: data.threshold }, clientIp(request));
  return json(result);
});
