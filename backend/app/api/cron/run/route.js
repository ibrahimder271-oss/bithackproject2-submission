import { timingSafeEqual } from 'node:crypto';
import { route, json, unauthorized } from '@/lib/http';
import { config } from '@/lib/config';
import { nowSql, query } from '@/lib/db';
import { remindLateReviewers, runAssignment } from '@/lib/review';
import { expireStaleAttempts } from '@/lib/registrations';

/**
 * Tâches planifiées (appelées par scripts/cron.js toutes les 5 min, en-tête X-Cron-Secret) :
 *  - assignation automatique à la clôture de l'appel (W2 étape 2) ;
 *  - relances automatiques des évaluateurs (W2 étape 3) ;
 *  - expiration des tentatives de paiement restées sans réponse (résilience).
 */
export const POST = route(async (request) => {
  const given = Buffer.from(String(request.headers.get('x-cron-secret') || ''));
  const expected = Buffer.from(config().cronSecret);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw unauthorized();
  const due = await query(
    `SELECT id FROM events WHERE status = 'validated' AND assignment_done_at IS NULL AND cfp_deadline IS NOT NULL AND cfp_deadline < ?`,
    [nowSql()],
  );
  const assigned = [];
  for (const e of due) assigned.push({ event: e.id, ...(await runAssignment(e.id)) });
  const reminders = await remindLateReviewers();
  await expireStaleAttempts();
  return json({ assigned, reminders, at: new Date().toISOString() });
});
