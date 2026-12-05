import { route, json, intParam, notFound } from '@/lib/http';
import { one, query } from '@/lib/db';

function parseCv(raw) {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw);
    return v && typeof v === 'object' ? v : null;
  } catch {
    return null;
  }
}

/**
 * Page CV publique d'un membre du comité scientifique :
 * uniquement accessible si l'utilisateur siège dans le comité scientifique d'au moins un événement validé/clôturé.
 * Ne divulgue jamais e-mail privé, mot de passe, ni évaluations en double aveugle (CO-04 / RG-12).
 */
export const GET = route(async (request, ctx) => {
  const { id } = await ctx.params;
  const userId = intParam(id);

  const committees = await query(
    `SELECT e.id AS event_id, e.slug AS event_slug, e.title AS event_title, e.title_en AS event_title_en,
            e.type AS event_type, e.start_date, e.end_date, e.location,
            cm.role AS committee_role, cm.affiliation AS committee_affiliation
       FROM committee_members cm
       JOIN events e ON e.id = cm.event_id
      WHERE cm.user_id = ? AND cm.committee = 'scientific' AND e.status IN ('validated', 'closed')
      ORDER BY e.start_date DESC`,
    [userId],
  );

  if (!committees.length) {
    throw notFound('Profil scientifique introuvable.');
  }

  const user = await one(
    `SELECT u.id, u.full_name, u.institution, u.specialty, u.academic_title, u.lab_unit, u.cv_json,
            en.name AS entity_name
       FROM users u
       LEFT JOIN entities en ON en.id = u.entity_id
      WHERE u.id = ?`,
    [userId],
  );
  if (!user) throw notFound('Profil scientifique introuvable.');

  const fallbackDomains = user.specialty
    ? String(user.specialty).split(/[,;·]/).map((s) => s.trim()).filter(Boolean)
    : ['Recherche scientifique', 'Comité de lecture'];

  const cv = parseCv(user.cv_json) || {
    campus: user.institution.includes('Badji Mokhtar') ? 'Campus Sidi Amar — Annaba' : user.institution,
    faculty: user.entity_name || null,
    lab: user.lab_unit || null,
    bio_fr: `${user.full_name} est enseignant(e)-chercheur(se) affilié(e) à ${user.institution} et membre actif des comités scientifiques de la plateforme PUI R6.`,
    bio_en: `${user.full_name} is a researcher and faculty member affiliated with ${user.institution} serving on scientific conference committees.`,
    domains: fallbackDomains,
    education: [],
    experience: [],
    publications: [],
  };

  return json({
    member: {
      id: user.id,
      full_name: user.full_name,
      academic_title: user.academic_title || 'Enseignant(e)-chercheur(se)',
      institution: user.institution,
      lab_unit: user.lab_unit || cv.lab || null,
      entity_name: user.entity_name || cv.faculty || null,
      cv,
    },
    committees,
  });
});
