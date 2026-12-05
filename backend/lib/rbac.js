import { one, query } from './db.js';
import { forbidden, notFound } from './errors.js';

/**
 * Matrice RBAC (extrait CDC v6) appliquée côté serveur.
 *
 *  Module                         A1 A2 A3 N1 N2 N3 N4
 *  Création / gestion événements  ✗  ✓  ◎  ✓  ✓  ✓  ✓
 *  Validation des événements      ✗  ✗  ✗  ✓  ✓  ✓  ✓
 *  Inscriptions et paiements      ✓  ✓  ✓  ◎  ◎  ◎  ◎
 *
 *  - A2 (enseignant), N1 (chef de département) et N4 (directeur de labo) créent et gèrent.
 *  - N1/N4 : 1er niveau de validation des événements de son département / laboratoire.
 *  - N2 : lecture + validation (finale pour événements locaux, intermédiaire pour nat/intl) de sa faculté.
 *  - N3 : lecture + validation finale des événements nationaux/internationaux + gestion types/délais.
 *  - A3 : lecture seule (logistique) des événements validés + liste des inscrits + pointage.
 *  - Comités scientifique & d'organisation : droits PAR événement.
 */

export const ROLE_LABELS = {
  A1: 'Étudiant',
  A2: 'Enseignant / organisateur',
  A3: 'Personnel ATS',
  N1: 'Chef de département',
  N2: 'Faculté (doyen)',
  N3: 'Rectorat',
  N4: 'Directeur de laboratoire',
  EXT: 'Externe',
};

export const EVENT_CREATOR_ROLES = ['A2', 'N4', 'N1'];

export function canCreateEvent(user) {
  return EVENT_CREATOR_ROLES.includes(user.role);
}

/** Détermine le circuit de validation selon la portée (RG-02) et l'entité organisatrice */
export function validationCircuit(scope, entityType) {
  if (entityType === 'university') return ['N3'];
  if (entityType === 'faculty') return scope === 'local' ? ['N2'] : ['N2', 'N3'];
  return scope === 'local' ? ['N1_N4', 'N2'] : ['N1_N4', 'N2', 'N3'];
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
    read: false, manage: false, managePrimary: false,
    validateN1: false, validateN2: false, validateN3: false,
    batchValidateN2: false, batchValidateN3: false,
    chair: false, reviewer: false, logistics: false, finance: false, registrationsRead: false,
    requestsRead: false, requestsTriage: false, aiTriage: false, collaboratorRole: null,
  };
  if (!user || !event) return access;

  const isOrganizer = event.organizer_id === user.id;
  const ue = await userEntity(user);
  const notDraft = event.status !== 'draft';
  const published = ['validated', 'closed'].includes(event.status);
  const circuit = validationCircuit(event.scope || 'local', event.entity_type);

  if (isOrganizer) {
    Object.assign(access, {
      read: true, manage: true, managePrimary: true, registrationsRead: true, logistics: true, finance: true,
      requestsRead: true, requestsTriage: true, aiTriage: true,
    });
  }

  if (user.role === 'N4' && ue && ue.id === event.entity_id) {
    Object.assign(access, {
      read: true, manage: true, managePrimary: true, registrationsRead: true, logistics: true, finance: true,
      requestsRead: true, requestsTriage: true, aiTriage: true,
      validateN1: event.status === 'submitted' && circuit.includes('N1_N4'),
    });
  }
  if (user.role === 'N1' && ue && notDraft) {
    const deptId = ue.type === 'department' ? ue.id : ue.department_id;
    if (deptId && (deptId === event.entity_department_id || deptId === event.entity_id)) {
      Object.assign(access, {
        read: true, registrationsRead: true, requestsRead: true,
        validateN1: event.status === 'submitted' && circuit.includes('N1_N4'),
      });
    }
  }
  if (user.role === 'N2' && ue && notDraft) {
    const facultyId = ue.type === 'faculty' ? ue.id : ue.faculty_id;
    if (facultyId && facultyId === event.entity_faculty_id) {
      Object.assign(access, {
        read: true, registrationsRead: true, requestsRead: true,
        validateN2: event.status === 'n1_approved' && circuit.includes('N2'),
        batchValidateN2: true,
      });
    }
  }
  if (user.role === 'N3' && notDraft) {
    Object.assign(access, {
      read: true, registrationsRead: true, requestsRead: true,
      validateN3: event.status === 'n2_approved' && circuit.includes('N3'),
      batchValidateN3: true,
    });
  }
  if (user.role === 'A3' && published) {
    Object.assign(access, { read: true, registrationsRead: true, logistics: true });
  }

  const collab = await one(
    `SELECT collab_role, can_edit_event, can_triage_req, can_ai_assist, can_logistics
       FROM event_collaborators WHERE event_id = ? AND user_id = ?`,
    [event.id, user.id],
  );
  if (collab) {
    access.read = true;
    access.collaboratorRole = collab.collab_role;
    if (collab.can_edit_event) access.manage = true;
    if (collab.can_logistics) { access.logistics = true; access.registrationsRead = true; }
    if (collab.can_triage_req) { access.requestsRead = true; access.requestsTriage = true; access.registrationsRead = true; }
    if (collab.can_ai_assist) { access.aiTriage = true; access.requestsRead = true; }
  }

  const memberships = await query(
    'SELECT committee, role FROM committee_members WHERE event_id = ? AND user_id = ?',
    [event.id, user.id],
  );
  for (const m of memberships) {
    if (m.committee === 'scientific' && notDraft) {
      access.read = true;
      if (m.role === 'chair') { access.chair = true; access.aiTriage = true; }
      if (m.role === 'reviewer') access.reviewer = true;
    } else if (m.committee === 'organization' && notDraft) {
      access.read = true;
      if (m.role === 'org_chair') Object.assign(access, { manage: true, registrationsRead: true, logistics: true, finance: true, requestsRead: true, requestsTriage: true, aiTriage: true });
      if (m.role === 'treasurer') Object.assign(access, { registrationsRead: true, finance: true, requestsRead: true });
      if (m.role === 'logistics') Object.assign(access, { logistics: true, registrationsRead: true });
      if (m.role === 'volunteer') Object.assign(access, { logistics: true });
      if (m.role === 'communication') access.editPublic = true;
    }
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

/** Liste des événements visibles par l'utilisateur, selon son rôle (agenda interne consolidé EV-04) */
export async function visibleEvents(user) {
  const ue = await userEntity(user);
  const base = `SELECT e.id, e.slug, e.type, e.scope, e.format, e.title, e.status, e.start_date, e.end_date, e.location,
                       e.cfp_deadline, e.organizer_id, e.entity_id, en.name AS entity_name, en.type AS entity_type,
                       en.faculty_id AS entity_faculty_id, u.full_name AS organizer_name, e.updated_at
                  FROM events e
                  JOIN entities en ON en.id = e.entity_id
                  JOIN users u ON u.id = e.organizer_id`;
  const where = ['e.organizer_id = ?'];
  const params = [user.id];

  where.push("e.id IN (SELECT event_id FROM committee_members WHERE user_id = ?) AND e.status <> 'draft'");
  params.push(user.id);

  where.push('e.id IN (SELECT event_id FROM event_collaborators WHERE user_id = ?)');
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

  const rows = await query(`${base} WHERE (${where.join(') OR (')}) ORDER BY e.updated_at DESC`, params);

  // Signalement RG-15 dans l'agenda interne : chevauchement national/international sur une même faculté
  const natInt = rows.filter((r) => ['national', 'international'].includes(r.scope) && r.start_date && r.end_date && !['returned', 'cancelled'].includes(r.status));
  return rows.map((r) => {
    const overlap = ['national', 'international'].includes(r.scope) && r.start_date && r.end_date
      ? natInt.some((o) => o.id !== r.id && o.entity_faculty_id && o.entity_faculty_id === r.entity_faculty_id && o.start_date <= r.end_date && o.end_date >= r.start_date)
      : false;
    return { ...r, has_overlap: overlap };
  });
}
