import { route, json, clientIp, intParam } from '@/lib/http';
import { requireUser } from '@/lib/auth';
import { requireEventAccess } from '@/lib/rbac';
import { removeCollaborator } from '@/lib/collaborators';

export const DELETE = route(async (request, ctx) => {
  const user = await requireUser();
  const { id, collabId } = await ctx.params;
  const { event } = await requireEventAccess(user, intParam(id), 'managePrimary');
  return json(await removeCollaborator(event, user, intParam(collabId), clientIp(request)));
});
