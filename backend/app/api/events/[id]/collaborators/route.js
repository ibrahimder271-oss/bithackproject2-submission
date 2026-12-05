import { route, json, readJson, clientIp, intParam } from '@/lib/http';
import { requireUser } from '@/lib/auth';
import { collaboratorSchema } from '@/lib/validation';
import { requireEventAccess } from '@/lib/rbac';
import { addCollaborator, listCollaborators } from '@/lib/collaborators';
import { enforce, MIN } from '@/lib/rateLimit';

export const GET = route(async (request, ctx) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const { event } = await requireEventAccess(user, intParam(id), ['manage', 'requestsRead']);
  return json({ collaborators: await listCollaborators(event.id) });
});

export const POST = route(async (request, ctx) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const { event } = await requireEventAccess(user, intParam(id), 'managePrimary');
  enforce([{ key: `collab:${user.id}`, limit: 40, windowMs: 60 * MIN }]);
  const data = collaboratorSchema.parse(await readJson(request, 4096));
  const created = await addCollaborator(event, user, data, clientIp(request));
  return json(created, { status: 201 });
});
