import { route, json, clientIp } from '@/lib/http';
import { cancelRegistration, requireRegistrationByToken } from '@/lib/registrations';

export const POST = route(async (request) => {
  const reg = await requireRegistrationByToken(request);
  return json(await cancelRegistration(reg, clientIp(request)));
});
