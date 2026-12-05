import { exec, nowSql, one, query } from './db.js';
import { audit } from './audit.js';
import { notifyUser } from './notify.js';
import { conflict, notFound } from './errors.js';
import { COLLAB_ROLE_LABELS } from './labels.js';

export const COLLAB_PRESETS = {
  co_organizer: { can_edit_event: 1, can_triage_req: 1, can_ai_assist: 1, can_logistics: 1 },
  request_coordinator: { can_edit_event: 0, can_triage_req: 1, can_ai_assist: 1, can_logistics: 1 },
  logistics_coordinator: { can_edit_event: 0, can_triage_req: 0, can_ai_assist: 0, can_logistics: 1 },
  scientific_secretary: { can_edit_event: 0, can_triage_req: 1, can_ai_assist: 1, can_logistics: 0 },
};

export async function listCollaborators(eventId) {
  return query(
    `SELECT c.id, c.event_id, c.user_id, c.collab_role, c.can_edit_event, c.can_triage_req,
            c.can_ai_assist, c.can_logistics, c.created_at,
            u.full_name, u.email, u.role AS global_role, u.institution
       FROM event_collaborators c
       JOIN users u ON u.id = c.user_id
      WHERE c.event_id = ?
      ORDER BY FIELD(c.collab_role, 'co_organizer', 'request_coordinator', 'scientific_secretary', 'logistics_coordinator'), u.full_name`,
    [eventId],
  );
}

export async function addCollaborator(event, actor, data, ip = null) {
  const target = await one(
    'SELECT id, email, full_name, role, is_active FROM users WHERE email = ?',
    [data.email],
  );
  if (!target || !target.is_active) {
    throw notFound("Aucun compte actif trouvé avec cette adresse e-mail.");
  }
  if (target.id === event.organizer_id) {
    throw conflict("L'organisateur principal possède déjà tous les droits sur cet événement.");
  }
  const existing = await one(
    'SELECT id FROM event_collaborators WHERE event_id = ? AND user_id = ?',
    [event.id, target.id],
  );
  if (existing) {
    throw conflict('Cet utilisateur est déjà collaborateur de cet événement.');
  }

  const preset = COLLAB_PRESETS[data.collab_role] || COLLAB_PRESETS.request_coordinator;
  const rights = {
    can_edit_event: data.can_edit_event !== undefined ? (data.can_edit_event ? 1 : 0) : preset.can_edit_event,
    can_triage_req: data.can_triage_req !== undefined ? (data.can_triage_req ? 1 : 0) : preset.can_triage_req,
    can_ai_assist: data.can_ai_assist !== undefined ? (data.can_ai_assist ? 1 : 0) : preset.can_ai_assist,
    can_logistics: data.can_logistics !== undefined ? (data.can_logistics ? 1 : 0) : preset.can_logistics,
  };

  const now = nowSql();
  const res = await exec(
    `INSERT INTO event_collaborators
       (event_id, user_id, collab_role, can_edit_event, can_triage_req, can_ai_assist, can_logistics, invited_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      event.id, target.id, data.collab_role,
      rights.can_edit_event, rights.can_triage_req, rights.can_ai_assist, rights.can_logistics,
      actor.id, now,
    ],
  );

  await audit({
    eventId: event.id,
    actorId: actor.id,
    action: 'collaborator.added',
    targetType: 'event',
    targetId: event.id,
    details: { collaborator: target.full_name, collab_role: data.collab_role, ...rights },
    ip,
  });

  await notifyUser(
    target.id,
    `Rôle collaborateur attribué — ${event.title}`,
    `${actor.full_name} vous a ajouté(e) comme « ${COLLAB_ROLE_LABELS[data.collab_role] || data.collab_role} » sur « ${event.title} ».`,
    `/app.html#/events/${event.id}`,
  );

  return {
    id: res.insertId,
    user_id: target.id,
    full_name: target.full_name,
    email: target.email,
    collab_role: data.collab_role,
    ...rights,
  };
}

export async function removeCollaborator(event, actor, collabId, ip = null) {
  const row = await one(
    `SELECT c.id, u.full_name, c.collab_role
       FROM event_collaborators c JOIN users u ON u.id = c.user_id
      WHERE c.id = ? AND c.event_id = ?`,
    [collabId, event.id],
  );
  if (!row) throw notFound('Collaborateur introuvable.');
  await exec('DELETE FROM event_collaborators WHERE id = ? AND event_id = ?', [collabId, event.id]);
  await audit({
    eventId: event.id,
    actorId: actor.id,
    action: 'collaborator.removed',
    targetType: 'event',
    targetId: event.id,
    details: { collaborator: row.full_name, collab_role: row.collab_role },
    ip,
  });
  return { deleted: true };
}
