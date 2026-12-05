import { route, json, clientIp } from '@/lib/http';
import { checkInOnline, requireRegistrationByToken } from '@/lib/registrations';

export const POST = route(async (request) => {
  const reg = await requireRegistrationByToken(request);
  return json(await checkInOnline(reg, clientIp(request)));
});
