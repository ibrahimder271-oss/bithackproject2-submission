import { REQUEST_TYPE_LABELS, formatMoney } from './labels.js';

const PRIORITY_KEYWORDS = [
  'doctorant', 'phd', 'thèse', 'these', 'présentateur', 'presentateur',
  'communication acceptée', 'acceptee', 'oral', 'poster',
  'hors wilaya', 'tamanrasset', 'adrar', 'béchar', 'bechar', 'ouargla', 'constantine', 'oran', 'alger', 'usthb',
  'sans financement', 'bourse', 'handicap', 'étudiant', 'etudiant', 'international',
];

const DUPLICATE_PENALTY_NOTE = 'Demandes multiples détectées pour le même participant.';

/**
 * Copilote IA déterministe (scoring sémantique + contrainte budgétaire + statut académique)
 * Aucune dépendance externe requise : fonctionne hors-ligne avec explication transparente.
 */
export function scoreParticipantRequest(req, ctx = {}) {
  const text = `${req.subject || ''} ${req.details || ''}`.toLowerCase();
  let score = 45;
  const reasons = [];

  if (!req.requires_dean_director || req.request_type === 'certificate_rectification') {
    score += 32;
    reasons.push('demande administrative sans impact financier (traitable directement)');
  } else if (req.request_type === 'fee_waiver') {
    score += 18;
    reasons.push("exonération de frais d'inscription");
  } else if (req.request_type === 'accommodation_grant') {
    score += 14;
    reasons.push("demande d'hébergement universitaire");
  } else if (req.request_type === 'travel_grant') {
    score += 10;
    reasons.push('demande de prise en charge déplacement');
  } else if (req.request_type === 'quota_extension') {
    score += 12;
    reasons.push('extension exceptionnelle de quota');
  }

  if (req.participant_category === 'presenter') {
    score += 18;
    reasons.push('catégorie présentateur');
  } else if (req.participant_category === 'student') {
    score += 14;
    reasons.push('profil étudiant / doctorant');
  }

  const emailLower = String(req.requester_email || '').toLowerCase();
  if (ctx.acceptedAuthorEmails?.has(emailLower)) {
    score += 20;
    reasons.push('communication scientifique acceptée');
  } else if (ctx.presenterEmails?.has(emailLower)) {
    score += 10;
    reasons.push('auteur d’une soumission déposée');
  }

  let kwHits = 0;
  for (const kw of PRIORITY_KEYWORDS) {
    if (text.includes(kw)) kwHits++;
  }
  if (kwHits > 0) {
    score += Math.min(18, kwHits * 6);
    reasons.push('justification académique ou géographique solide');
  }

  if (String(req.details || '').trim().length < 25) {
    score -= 15;
    reasons.push('justification trop succincte');
  }

  const amount = Number(req.requested_amount || 0);
  const remainingBudget = ctx.remainingBudget != null ? Number(ctx.remainingBudget) : Infinity;
  const budgetExceeded = amount > 0 && remainingBudget < amount;
  if (budgetExceeded) {
    score -= 18;
    reasons.push('dépasse le reliquat budgétaire estimé');
  }

  if (req.request_type === 'accommodation_grant' && ctx.remainingAccommodation != null && ctx.remainingAccommodation <= 0) {
    score -= 12;
    reasons.push('résidences universitaires complètes');
  }

  const duplicateCount = Number(ctx.duplicateCount || 0);
  if (duplicateCount > 1) {
    score -= Math.min(25, (duplicateCount - 1) * 14);
    reasons.push(DUPLICATE_PENALTY_NOTE);
  }

  let recommendation;
  let confidence;

  if (duplicateCount > 2 || score < 38) {
    recommendation = 'reject';
    confidence = 86;
  } else if (!req.requires_dean_director && score >= 60) {
    recommendation = 'approve';
    confidence = 94;
  } else if (budgetExceeded) {
    recommendation = 'waitlist';
    confidence = 88;
    reasons.push('dépasse l’enveloppe résiduelle disponible');
  } else if (score >= 64) {
    recommendation = 'escalate_batch';
    confidence = Math.min(96, 78 + Math.round((score - 64) / 2));
  } else if (score >= 48) {
    recommendation = 'waitlist';
    confidence = 76;
  } else {
    recommendation = 'reject';
    confidence = 74;
  }

  const actionNote = recommendation === 'escalate_batch'
    ? 'Éligible pour regroupement en lot N2 (Doyen) → N3 (Directeur/Rectorat).'
    : recommendation === 'waitlist'
      ? 'À placer en liste d’attente ou réévaluer selon reliquat.'
      : 'Priorité insuffisante au regard des critères académiques.';

  return {
    priority_score: Math.max(5, Math.min(99, Math.round(score))),
    ai_recommendation: recommendation,
    ai_confidence: confidence,
    ai_rationale: `${actionNote} Facteurs : ${reasons.join(', ') || 'analyse standard'}.`,
  };
}

/** Synthèse exécutive pour un lot haute volumétrie soumis à N2 (Doyen) et N3 (Directeur/Rectorat) */
export function generateBatchExecutiveSummary(event, items) {
  const byType = new Map();
  const institutions = new Set();
  let totalAmount = 0;
  let scoreSum = 0;

  for (const it of items) {
    byType.set(it.request_type, (byType.get(it.request_type) || 0) + 1);
    if (it.institution) institutions.add(it.institution);
    totalAmount += Number(it.requested_amount || 0);
    scoreSum += Number(it.priority_score || 50);
  }

  const budgetBase = Number(event.allocated_budget || event.estimated_budget || 0);
  const pct = budgetBase > 0 ? Math.round((totalAmount / budgetBase) * 1000) / 10 : 0;
  const avgScore = items.length ? Math.round(scoreSum / items.length) : 0;
  const breakdown = Array.from(byType.entries())
    .map(([k, n]) => `${n} ${REQUEST_TYPE_LABELS[k] || k}`)
    .join(', ');

  return `Synthèse IA (${items.length} demande(s), ${institutions.size} établissement(s)) : ${breakdown}. ` +
    `Impact financier total : ${formatMoney(totalAmount)}` +
    `${budgetBase > 0 ? ` (${pct}% du budget de la manifestation)` : ''}. ` +
    `Score de priorité moyen : ${avgScore}/100. Recommandation : validation groupée N2/N3 sous réserve de disponibilité budgétaire.`;
}

/** Aide IA facultative pour l'avis motivé N2 / N3 sur un événement */
export function draftEventValidationBrief(event, counts = {}) {
  const subs = Number(counts.submissions || 0);
  const regs = Number(counts.registrations || 0);
  const ratio = Number(event.estimated_budget || 0);
  return {
    readiness_score: (event.objectives && event.room_code && ratio > 0) ? 92 : 76,
    suggested_n2_opinion: `Intérêt scientifique avéré pour « ${event.title} » (${event.entity_name}). ` +
      `Objectifs conformes aux axes du PUI, salle ${event.room_code || 'à confirmer'} prévue et budget prévisionnel de ${formatMoney(ratio)}. Avis favorable sous réserve du visa budgétaire N3.`,
    suggested_n3_opinion: `Validation budgétaire finale accordée pour « ${event.title} » (${subs} soumission(s), ${regs} inscrit(s)). ` +
      `Enveloppe allouée imputée sur le chapitre des manifestations scientifiques.`,
  };
}
