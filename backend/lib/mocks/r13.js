import { exec, nowSql, one, query } from '../db.js';
import { randomCode } from '../tokens.js';

/**
 * MOCK du système R13 (réservation des salles) — EV-05.
 * Exposé en REST sous /api/mock/r13/* (clé X-Api-Key) et appelé en interne par le module R6.
 */

export async function listRooms() {
  return query('SELECT code, name, building, capacity FROM mock_r13_rooms ORDER BY building, name');
}

/** Disponibilité d'une salle sur une période [start, end] (dates incluses) */
export async function checkAvailability(roomCode, startDate, endDate, ignoreReference = null) {
  const room = await one('SELECT code, name, building, capacity FROM mock_r13_rooms WHERE code = ?', [roomCode]);
  if (!room) return { exists: false, available: false, conflicts: [] };
  const conflicts = await query(
    `SELECT reference, start_date, end_date, holder FROM mock_r13_reservations
      WHERE room_code = ? AND start_date <= ? AND end_date >= ? AND (? IS NULL OR reference <> ?)
      ORDER BY start_date`,
    [roomCode, endDate, startDate, ignoreReference, ignoreReference],
  );
  return { exists: true, room, available: conflicts.length === 0, conflicts };
}

/** Réserve une salle ; échoue (409 côté API) si elle est déjà prise */
export async function reserve(roomCode, startDate, endDate, holder, conn = null) {
  const avail = await checkAvailability(roomCode, startDate, endDate);
  if (!avail.exists) return { ok: false, reason: 'Salle inconnue' };
  if (!avail.available) return { ok: false, reason: 'Salle déjà réservée sur cette période', conflicts: avail.conflicts };
  const reference = `R13-${randomCode(8)}`;
  await exec(
    `INSERT INTO mock_r13_reservations (reference, room_code, start_date, end_date, holder, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [reference, roomCode, startDate, endDate, holder.slice(0, 200), nowSql()],
    conn,
  );
  return { ok: true, reference };
}

/** Libère une réservation R13 existante (modification de salle ou de dates) */
export async function release(reference, conn = null) {
  if (!reference) return;
  await exec('DELETE FROM mock_r13_reservations WHERE reference = ?', [reference], conn);
}
