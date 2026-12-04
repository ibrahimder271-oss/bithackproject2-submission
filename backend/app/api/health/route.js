import { route, json } from '@/lib/http';
import { one } from '@/lib/db';

export const GET = route(async () => {
  await one('SELECT 1 AS ok');
  return json({ status: 'ok', time: new Date().toISOString() });
});
