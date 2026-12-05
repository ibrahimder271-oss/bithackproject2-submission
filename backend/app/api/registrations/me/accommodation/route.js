import { route, json, readJson, clientIp } from '@/lib/http';
import { accommodationBookingSchema } from '@/lib/validation';
import { bookAccommodation, requireRegistrationByToken } from '@/lib/registrations';

export const POST = route(async (request) => {
  const reg = await requireRegistrationByToken(request);
  const { offer_id, nights } = accommodationBookingSchema.parse(await readJson(request, 1024));
  return json(await bookAccommodation(reg, offer_id, nights, clientIp(request)), { status: 201 });
});
