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

const DOMAIN_SYNONYMS = {
  ia: ['intelligence artificielle', 'artificial intelligence', 'ai', 'machine learning', 'deep learning', 'apprentissage', 'nlp', 'taln', 'llm', 'vision', 'neural', 'donnees', 'data'],
  securite: ['cybersecurite', 'cybersecurity', 'security', 'securite', 'cryptographie', 'crypto', 'ids', 'intrusion', 'reseaux', 'network', 'cloud', 'ctf'],
  mecanique: ['mecanique', 'mechanical', 'materiaux', 'materials', 'ingenierie', 'cad', 'thermique'],
  math: ['mathematiques', 'mathematics', 'algebre', 'analyse', 'statistique', 'edp', 'optimisation'],
};

function normTokens(str) {
  const clean = String(str || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  const base = clean ? clean.split(/\s+/).filter((w) => w.length >= 2) : [];
  const expanded = new Set(base);
  for (const [, syns] of Object.entries(DOMAIN_SYNONYMS)) {
    const matchesDomain = syns.some((s) => clean.includes(s) || base.includes(s));
    if (matchesDomain) {
      for (const s of syns) expanded.add(s);
    }
  }
  return { clean, tokens: [...expanded] };
}

/** Calcule le score de pertinence thématique (ex: séminaire IA -> enseignants IA) */
export function scoreTopicMatch(topicText, reviewerSpecialty) {
  if (!reviewerSpecialty) return { score: 0, matchedTerms: [] };
  const topic = normTokens(topicText);
  const spec = normTokens(reviewerSpecialty);
  if (!topic.tokens.length || !spec.tokens.length) return { score: 0, matchedTerms: [] };

  const topicSet = new Set(topic.tokens);
  const matched = [];
  let score = 0;
  for (const tk of spec.tokens) {
    if (topicSet.has(tk)) {
      score += tk.includes(' ') ? 3 : 2;
      if (!matched.includes(tk)) matched.push(tk);
    }
  }
  return { score, matchedTerms: matched.slice(0, 5) };
}

/**
 * Recommandation intelligente d'évaluateurs selon le domaine (IA / Sécurité / etc.),
 * le respect strict des conflits d'intérêt (CO-03) et l'équilibre de charge.
 * Retourne des propositions pour approbation finale par l'organisateur/superviseur.
 */
export function computeRecommendedAssignments(submissions, reviewers, n, eventContext = '') {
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

  const prepared = submissions.map((s) => {
    const subTopic = [eventContext, s.theme, s.title, s.keywords, s.abstract].filter(Boolean).join(' ');
    const eligible = eligibleFor(s).map((r) => {
      const m = scoreTopicMatch(subTopic, r.specialty);
      return { ...r, matchScore: m.score, matchedTerms: m.matchedTerms, recommended: m.score > 0 };
    });
    return {
      s,
      eligible,
      needed: Math.max(0, n - (s.alreadyAssigned || []).length),
    };
  });
  prepared.sort((a, b) => a.eligible.length - b.eligible.length || a.s.id - b.s.id);

  const assignments = [];
  const candidatesBySubmission = new Map();
  const shortfalls = [];

  for (const { s, eligible, needed } of prepared) {
    const ranked = [...eligible].sort((a, b) =>
      b.matchScore - a.matchScore ||
      load.get(a.userId) - load.get(b.userId) ||
      a.userId - b.userId);
    candidatesBySubmission.set(s.id, ranked.map((r) => ({
      userId: r.userId,
      name: r.name,
      affiliation: r.affiliation,
      specialty: r.specialty || '',
      load: load.get(r.userId),
      matchScore: r.matchScore,
      matchedTerms: r.matchedTerms,
      recommended: r.recommended,
    })));
    if (needed === 0) continue;
    const picked = ranked.slice(0, needed);
    for (const r of picked) {
      assignments.push({
        submissionId: s.id,
        reviewerId: r.userId,
        matchScore: r.matchScore,
        matchedTerms: r.matchedTerms,
        recommended: r.recommended,
      });
      load.set(r.userId, load.get(r.userId) + 1);
    }
    if (picked.length < needed) shortfalls.push({ submissionId: s.id, missing: needed - picked.length });
  }
  return { assignments, candidatesBySubmission, shortfalls };
}
