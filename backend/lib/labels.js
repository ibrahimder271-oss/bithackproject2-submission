export const EVENT_TYPE_LABELS = {
  conf_nat: 'Conférence nationale',
  conf_int: 'Conférence internationale',
  journee_etude: "Journée d'étude",
  workshop: 'Workshop',
  seminaire: 'Séminaire',
};

export const CATEGORY_LABELS = {
  presenter: 'Présentateur',
  listener: 'Auditeur',
  student: 'Étudiant',
};

export const DECISION_LABELS = {
  accepted: 'Acceptée',
  rejected: 'Refusée',
  minor_revision: 'Révision mineure',
};

export const DOC_LABELS = {
  receipt: 'Reçu de paiement',
  badge: 'Badge nominatif',
  attestation: 'Attestation de participation',
  proceedings: "Livre d'actes",
  review_report: "Rapport d'évaluation anonymisé",
  final_report: 'Rapport final',
};

export function formatMoney(amount) {
  const n = Number(amount || 0);
  return `${n.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).replace(/[\u202F\u00A0]/g, ' ')} DZD`;
}

export function formatDate(d) {
  if (!d) return '';
  const [y, m, day] = String(d).slice(0, 10).split('-');
  return `${day}/${m}/${y}`;
}

export function formatDateTime(s) {
  if (!s) return '';
  const d = new Date(String(s).replace(' ', 'T') + (String(s).includes('Z') ? '' : 'Z'));
  return d.toLocaleString('fr-FR', { timeZone: 'Africa/Algiers', dateStyle: 'short', timeStyle: 'short' }).replace(/[\u202F\u00A0]/g, ' ');
}
