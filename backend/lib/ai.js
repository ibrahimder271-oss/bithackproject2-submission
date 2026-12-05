import { formatMoney, REQUEST_TYPE_LABELS } from './labels.js';

/**
 * Moteur d'aide à la décision IA pour le tri des demandes participants,
 * la constitution de lots haute volumétrie N2/N3 et l'aide à la validation.
 *
 * Fonctionne de manière déterministe hors-ligne (scoring sémantique + règles métier
 * budgétaires et quotas) et peut être enrichi optionnellement si OPENAI_API_KEY est configurée.
 */

const HIGH_SIGNAL_KEYWORDS = [
  'doctorant', 'these', 'thèse', 'accepte', 'acceptée', 'communication', 'orale', 'poster',
  'hors wilaya', 'laboratoire', 'sans financement', 'urgence', 'demonstration', 'démonstration',
];
const LOW_SIGNAL_PATTERN = /\b(doublon|spam|faux|factice|sans motif)\b/;

/** Évalue purement une demande participant selon contexte (soumissions, budget, quota, doublons) */
export function scoreParticipantRequest(req, ctx = {}) {
  const {
    presenterEmails = new Set(),
    acceptedAuthorEmails = new Set(),
    duplicateCount = 1,
    remainingBudget = 500000,
    remainingAccommodation = 10,
  } = ctx;

  const text = `${req.subject || ''} ${req.details || ''}`.toLowerCase();
  const email = String(req.requester_email || '').toLowerCase();
  const amount = Number(req.requested_amount || 0);
  const requiresN2N3 = Boolean(req.requires_dean_director);

  // Détection d'anomalie / doublon / demande manifestement non fondée
  if (duplicateCount > 2 || LOW_SIGNAL_PATTERN.test(text)) {
    return {
      priority_score: 22,
      ai_recommendation: 'reject',
      ai_confidence: 92,
      ai_rationale: duplicateCount > 2
        ? `Rejet suggéré : ${duplicateCount} demandes actives détectées pour ${email} (risque de doublon).`
        : 'Rejet suggéré : motif insuffisant ou mention incohérente détectée par analyse sémantique.',
    };
  }

  let score = 46;
  const reasons = [];

  if (req.participant_category === 'presenter' || presenterEmails.has(email)) {
    score += 22;
    reasons.push('intervenant/présentateur');
  } else if (req.participant_category === 'student') {
    score += 18;
    reasons.push('profil étudiant / doctorant');
  } else {
    score += 6;
    reasons.push('profil auditeur');
  }

  if (acceptedAuthorEmails.has(email)) {
    score += 12;
    reasons.push('auteur avec communication acceptée');
  }

  const hits = HIGH_SIGNAL_KEYWORDS.filter((kw) => text.includes(kw)).length;
  if (hits > 0) {
    score += Math.min(14, hits * 5);
    reasons.push('justification académique détaillée');
  }

  if (amount > 0 && remainingBudget > 0) {
    const ratio = amount / remainingBudget;
    if (ratio <= 0.02) {
      score += 6;
    } else if (ratio > 0.15) {
      score -= 12;
      reasons.push('impact budgétaire élevé');
    }
  }

  if (!requiresN2N3) {
    // Demande administrative simple (rectification badge/attestation, duplicata...) → traitement direct
    score = Math.max(score, 76);
    return {
      priority_score: Math.min(99, score),
      ai_recommendation: 'approve',
      ai_confidence: 95,
      ai_rationale: `Traitement direct recommandé (${reasons.join(', ')}) : aucun impact budgétaire ni quota requis.`,
    };
  }

  let recommendation;
  let confidence;

  if (req.request_type === 'accommodation_grant' && remainingAccommodation <= 0 && score < 78) {
    recommendation = 'waitlist';
    confidence = 84;
    reasons.push('quota résidence saturé');
  } else if (amount > remainingBudget && remainingBudget > 0) {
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
