import { route, json, readJson, clientIp, intParam, conflict } from '@/lib/http';
import { requireUser } from '@/lib/auth';
import { requireEventAccess } from '@/lib/rbac';
import { programSchema } from '@/lib/validation';
import { programForEditor, saveProgram } from '@/lib/events';

/** EV-06 — Programme détaillé (sessions, horaires, présentateurs) */
export const GET = route(async (request, ctx) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const { event } = await requireEventAccess(user, intParam(id), ['manage', 'chair']);
  return json(await programForEditor(event.id));
});

export const PUT = route(async (request, ctx) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const { event } = await requireEventAccess(user, intParam(id), ['manage', 'chair']);
  if (!['validated', 'closed'].includes(event.status)) throw conflict("Le programme se construit après la validation de l'événement.");
  const data = programSchema.parse(await readJson(request, 200000));
  return json(await saveProgram(event, data.sessions, user, clientIp(request)));
});
