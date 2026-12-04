import { normalizeInstitution } from './validation.js';

/**
 * CO-03 — Assignation automatique de N évaluateurs par soumission.
 *
 * Règles :
 *  1. Conflit d'intérêt : un évaluateur n'évalue JAMAIS une soumission dont un auteur
 *     appartient à la même institution (comparaison normalisée : accents, casse, articles),
 *     ni une soumission dont il est lui-même auteur ou déposant.
 *  2. Charge équilibrée : on choisit en priorité les évaluateurs les moins chargés
 *     (charge existante + charge attribuée pendant ce tour).
 *  3. Les soumissions ayant le moins d'évaluateurs éligibles sont traitées en premier
 *     (heuristique « most constrained first ») pour éviter les impasses.
 *
 * Fonction PURE (testée dans tests/assignment.test.js).
 *
 * @param {Array<{id:number, submitterId:number, authors:Array<{email:string, affiliation:string}>, alreadyAssigned?:number[]}>} submissions
 * @param {Array<{userId:number, email:string, affiliation:string, load?:number}>} reviewers
 * @param {number} n  nombre d'évaluateurs par soumission
 * @returns {{ assignments: Array<{submissionId:number, reviewerId:number}>, shortfalls: Array<{submissionId:number, missing:number}> }}
 */
export function computeAssignments(submissions, reviewers, n) {
  const load = new Map(reviewers.map((r) => [r.userId, r.load || 0]));
  const reviewerInfo = reviewers.map((r) => ({
    ...r,
    inst: normalizeInstitution(r.affiliation),
    email: String(r.email || '').toLowerCase(),
  }));

  const eligibleFor = (s) => {
    const insts = new Set(s.authors.map((a) => normalizeInstitution(a.affiliation)));
    const emails = new Set(s.authors.map((a) => String(a.email || '').toLowerCase()));
    return reviewerInfo.filter((r) =>
      !insts.has(r.inst) &&
      !emails.has(r.email) &&
      r.userId !== s.submitterId &&
      !(s.alreadyAssigned || []).includes(r.userId));
  };

  const prepared = submissions.map((s) => ({
    s,
    eligible: eligibleFor(s),
    needed: Math.max(0, n - (s.alreadyAssigned || []).length),
  }));
  prepared.sort((a, b) => a.eligible.length - b.eligible.length || a.s.id - b.s.id);

  const assignments = [];
  const shortfalls = [];
  for (const { s, eligible, needed } of prepared) {
    if (needed === 0) continue;
    const ranked = [...eligible].sort((a, b) => load.get(a.userId) - load.get(b.userId) || a.userId - b.userId);
    const picked = ranked.slice(0, needed);
    for (const r of picked) {
      assignments.push({ submissionId: s.id, reviewerId: r.userId });
      load.set(r.userId, load.get(r.userId) + 1);
    }
    if (picked.length < needed) shortfalls.push({ submissionId: s.id, missing: needed - picked.length });
  }
  return { assignments, shortfalls };
}

/**
 * CO-05 — Note globale = moyenne pondérée des critères (0–10), arrondie au centième.
 * @param {Array<{criterion_id:number, score:number}>} scores
 * @param {Array<{id:number, weight:number}>} criteria
 */
export function weightedScore(scores, criteria) {
  const byId = new Map(scores.map((s) => [Number(s.criterion_id), Number(s.score)]));
  let total = 0;
  let weights = 0;
  for (const c of criteria) {
    if (!byId.has(Number(c.id))) throw new Error(`Critère ${c.id} non noté`);
    total += byId.get(Number(c.id)) * Number(c.weight);
    weights += Number(c.weight);
  }
  if (weights === 0) return 0;
  return Math.round((total / weights) * 100) / 100;
}
