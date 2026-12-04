import { route, json, readJson, clientIp, intParam } from '@/lib/http';
import { requireUser } from '@/lib/auth';
import { eventDraftSchema } from '@/lib/validation';
import { requireEventAccess } from '@/lib/rbac';
import { eventDetail, saveEvent } from '@/lib/events';

export const GET = route(async (request, ctx) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const { event, access } = await requireEventAccess(user, intParam(id), 'read');
  return json(await eventDetail(event, access, user));
});

/** Sauvegarde (brouillon / auto-save) : gestionnaire ou membre communication (page publique) */
export const PUT = route(async (request, ctx) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const { access } = await requireEventAccess(user, intParam(id), ['manage', 'editPublic']);
  const data = eventDraftSchema.parse(await readJson(request));
  return json(await saveEvent(user, intParam(id), data, access, clientIp(request)));
});
