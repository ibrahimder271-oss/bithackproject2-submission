import { one, query } from './db.js';
import { forbidden, notFound } from './errors.js';

/**
 * Matrice RBAC (extrait CDC v6) appliquée côté serveur.
 *
 *  Module                         A1 A2 A3 N1 N2 N3 N4
 *  Création / gestion événements  ✗  ✓  ◎  ◎  ✓  ✓  ✓
 *  Inscriptions et paiements      ✓  ✓  ✓  ◎  ◎  ◎  ◎
 *
 *  - A2 (organisateur) et N4 (directeur de labo) créent et gèrent ; N4 gère aussi
 *    tous les événements de SON laboratoire (mêmes droits que l'organisateur).
 *  - N2 : lecture + 1re validation des événements de sa faculté.
 *  - N3 : lecture + validation finale (budget, code budgétaire) de tous les événements.
 *  - N1 : lecture seule des événements de son département.
 *  - A3 : lecture seule (logistique) des événements validés + liste des inscrits + pointage.
 *  - Président / évaluateur / auteur : rôles PAR événement (committee_members, submissions).
 */

export const ROLE_LABELS = {
  A1: 'Étudiant',
  A2: 'Enseignant / organisateur',
  A3: 'Personnel ATS',
  N1: 'Département',
  N2: 'Faculté (doyen)',
  N3: 'Rectorat',
  N4: 'Directeur de laboratoire',
  EXT: 'Externe',
};

export const EVENT_CREATOR_ROLES = ['A2', 'N4'];

export function canCreateEvent(user) {
  return EVENT_CREATOR_ROLES.includes(user.role);
}

export async function loadEvent(eventId, conn = null) {
  return one(
    `SELECT e.*, en.name AS entity_name, en.type AS entity_type,
            en.faculty_id AS entity_faculty_id, en.department_id AS entity_department_id,
            u.full_name AS organizer_name, u.email AS organizer_email
       FROM events e
       JOIN entities en ON en.id = e.entity_id
       JOIN users u ON u.id = e.organizer_id
      WHERE e.id = ?`,
    [eventId],
    conn,
  );
}

async function userEntity(user) {
  if (!user.entity_id) return null;
  return one('SELECT id, type, faculty_id, department_id FROM entities WHERE id = ?', [user.entity_id]);
}

/** Calcule tous les droits d'un utilisateur sur un événement */
export async function eventAccess(user, event) {
  const access = {
    read: false, manage: false, validateN2: false, validateN3: false,
    chair: false, reviewer: false, logistics: false, registrationsRead: false,
  };
  if (!user || !event) return access;

  const isOrganizer = event.organizer_id === user.id;
  const ue = await userEntity(user);
  const notDraft = event.status !== 'draft';
  const published = event.status === 'validated' || event.status === 'closed';

  if (isOrganizer) Object.assign(access, { read: true, manage: true, registrationsRead: true, logistics: true });

  if (user.role === 'N4' && ue && ue.id === event.entity_id) {
    Object.assign(access, { read: true, manage: true, registrationsRead: true, logistics: true });
  }
  if (user.role === 'N2' && ue && notDraft) {
    const facultyId = ue.type === 'faculty' ? ue.id : ue.faculty_id;
    if (facultyId && facultyId === event.entity_faculty_id) {
      Object.assign(access, { read: true, registrationsRead: true, validateN2: event.status === 'submitted' });
    }
  }
  if (user.role === 'N3' && notDraft) {
    Object.assign(access, { read: true, registrationsRead: true, validateN3: event.status === 'n2_approved' });
  }
  if (user.role === 'N1' && ue && notDraft) {
    const deptId = ue.type === 'department' ? ue.id : ue.department_id;
    if (deptId && deptId === event.entity_department_id) {
      Object.assign(access, { read: true, registrationsRead: true });
    }
  }
  if (user.role === 'A3' && published) {
    Object.assign(access, { read: true, registrationsRead: true, logistics: true });
  }

  const member = await one(
    'SELECT role FROM committee_members WHERE event_id = ? AND user_id = ?',
    [event.id, user.id],
  );
  if (member && notDraft) {
    access.read = true;
    if (member.role === 'chair') access.chair = true;
    if (member.role === 'reviewer') access.reviewer = true;
  }
  return access;
}

/** Charge l'événement et vérifie un droit ; 404 si l'utilisateur ne peut même pas le lire */
export async function requireEventAccess(user, eventId, right = 'read') {
  const event = await loadEvent(eventId);
  if (!event) throw notFound('Événement introuvable.');
  const access = await eventAccess(user, event);
  if (!access.read) throw notFound('Événement introuvable.');
  const rights = Array.isArray(right) ? right : [right];
  if (!rights.some((r) => access[r])) throw forbidden();
  return { event, access };
}

/** Peut prendre les décisions finales sur les soumissions : président du comité ou gestionnaire */
export function canDecide(access) {
  return access.chair || access.manage;
}

/** Liste des événements visibles par l'utilisateur, selon son rôle */
export async function visibleEvents(user) {
  const ue = await userEntity(user);
  const base = `SELECT e.id, e.slug, e.type, e.title, e.status, e.start_date, e.end_date, e.location,
                       e.cfp_deadline, e.organizer_id, e.entity_id, en.name AS entity_name,
                       u.full_name AS organizer_name, e.updated_at
                  FROM events e
                  JOIN entities en ON en.id = e.entity_id
                  JOIN users u ON u.id = e.organizer_id`;
  const where = ['e.organizer_id = ?'];
  const params = [user.id];

  where.push('e.id IN (SELECT event_id FROM committee_members WHERE user_id = ?) AND e.status <> \'draft\'');
  params.push(user.id);

  if (user.role === 'N4' && ue) { where.push('e.entity_id = ?'); params.push(ue.id); }
  if (user.role === 'N3') where.push("e.status <> 'draft'");
  if (user.role === 'N2' && ue) {
    where.push("(en.faculty_id = ? AND e.status <> 'draft')");
    params.push(ue.type === 'faculty' ? ue.id : ue.faculty_id ?? 0);
  }
  if (user.role === 'N1' && ue) {
    where.push("(en.department_id = ? AND e.status <> 'draft')");
    params.push(ue.type === 'department' ? ue.id : ue.department_id ?? 0);
  }
  if (user.role === 'A3') where.push("e.status IN ('validated','closed')");

  return query(`${base} WHERE (${where.join(') OR (')}) ORDER BY e.updated_at DESC`, params);
}
