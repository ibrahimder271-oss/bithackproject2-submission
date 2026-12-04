import { exec, query } from './db.js';

/**
 * Journal horodaté (à la milliseconde, UTC) de toutes les actions sensibles :
 * validations N2/N3, décisions, assignations, paiements, pointages, documents.
 */
export async function audit({ eventId = null, actorId = null, action, targetType, targetId = null, details = null, ip = null }, conn = null) {
  const ts = new Date().toISOString().slice(0, 23).replace('T', ' ');
  const text = details == null ? null : (typeof details === 'string' ? details : JSON.stringify(details)).slice(0, 1000);
  await exec(
    `INSERT INTO audit_log (event_id, actor_id, action, target_type, target_id, details, ip, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [eventId, actorId, action, targetType, targetId, text, ip, ts],
    conn,
  );
}

export async function auditTrail(targetType, targetId) {
  return query(
    `SELECT a.action, a.details, a.created_at, u.full_name AS actor_name, u.role AS actor_role
       FROM audit_log a LEFT JOIN users u ON u.id = a.actor_id
      WHERE a.target_type = ? AND a.target_id = ?
      ORDER BY a.created_at ASC, a.id ASC`,
    [targetType, targetId],
  );
}

export async function eventLog(eventId) {
  return query(
    `SELECT a.action, a.target_type, a.target_id, a.details, a.created_at,
            u.full_name AS actor_name, u.role AS actor_role
       FROM audit_log a LEFT JOIN users u ON u.id = a.actor_id
      WHERE a.event_id = ?
      ORDER BY a.created_at DESC, a.id DESC`,
    [eventId],
  );
}
