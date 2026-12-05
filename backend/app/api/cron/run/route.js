import { Buffer } from 'node:buffer';
import { timingSafeEqual } from 'node:crypto';
import { route, json, unauthorized } from '@/lib/http';
import { config } from '@/lib/config';
import { nowSql, query } from '@/lib/db';
import { enforceAuthorRegistrations, remindLateReviewers } from '@/lib/review';
import { expireStaleAttempts } from '@/lib/registrations';
import { autoCloseEndedEvents } from '@/lib/postevent';
import { audit } from '@/lib/audit';
import { notifyUser } from '@/lib/notify';

/**
 * Tâches planifiées (appelées par scripts/cron.js toutes les 5 min, en-tête X-Cron-Secret) :
 *  - alerte organisateur lorsque des recommandations d'affectation sont prêtes à être approuvées ;
 *  - relances automatiques des évaluateurs (W2 étape 3) ;
 *  - rappels J-7 et retrait automatique RG-08 des communications sans auteur inscrit ;
 *  - clôture automatique à la fin d'un événement & délivrance automatique des attestations avec cachet du Recteur ;
 *  - expiration des tentatives de paiement restées sans réponse (résilience).
 */
export const POST = route(async (request) => {
  const given = Buffer.from(String(request.headers.get('x-cron-secret') || ''));
  const expected = Buffer.from(config().cronSecret);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw unauthorized();

  const due = await query(
    `SELECT e.id, e.title, e.organizer_id FROM events e
      WHERE e.status = 'validated' AND e.assignment_done_at IS NULL AND e.cfp_deadline IS NOT NULL AND e.cfp_deadline < ?
        AND EXISTS (SELECT 1 FROM submissions s WHERE s.event_id = e.id AND s.status = 'submitted')`,
    [nowSql()],
  );
  const assignmentAlerts = [];
  for (const e of due) {
    const already = await query(`SELECT id FROM audit_log WHERE event_id = ? AND action = 'event.assignment_alerted' LIMIT 1`, [e.id]);
    if (!already.length) {
      await audit({ eventId: e.id, actorId: null, action: 'event.assignment_alerted', targetType: 'event', targetId: e.id, details: 'En attente d’approbation du superviseur' });
      await notifyUser(e.organizer_id, `Approbation requise : affectation des évaluateurs — ${e.title}`,
        `L'appel à communications est clos. Les recommandations d'évaluateurs par domaine sont prêtes : votre approbation finale est requise avant l'envoi.`,
        `/app.html#/events/${e.id}/submissions`);
      assignmentAlerts.push(e.id);
    }
  }
  const reminders = await remindLateReviewers();
  const rg08 = await enforceAuthorRegistrations();
  const autoClosed = await autoCloseEndedEvents();
  await expireStaleAttempts();
  return json({ assignmentAlerts, reminders, rg08, autoClosed, at: new Date().toISOString() });
});
