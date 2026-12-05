export const EVENT_TYPE_LABELS = {
  conf_int: 'Conférence internationale',
  conf_nat: 'Conférence nationale',
  colloque_int: 'Colloque international',
  colloque_nat: 'Colloque national',
  ecole_thematique: "École thématique ou école d'été",
  journee_etude: "Journée d'étude",
  seminaire: 'Séminaire',
  workshop: 'Workshop ou atelier',
  journee_doctorale: 'Journée doctorale',
  table_ronde: 'Table ronde ou conférence-débat',
  autre: 'Autre / Événement personnalisé',
};

export function eventTypeLabel(ev) {
  if (ev?.type === 'autre' && ev?.custom_type) return ev.custom_type;
  return EVENT_TYPE_LABELS[ev?.type] || ev?.type || '';
}

export const FORMAT_LABELS = {
  presential: 'Présentiel',
  hybrid: 'Hybride',
  online: 'En ligne',
};

export const CATEGORY_LABELS = {
  presenter: 'Présentateur',
  listener: 'Auditeur',
  student: 'Étudiant',
  speaker: 'Conférencier invité',
  volunteer: 'Bénévole',
};

export const DECISION_LABELS = {
  accepted: 'Acceptée',
  rejected: 'Refusée',
  minor_revision: 'Révision mineure',
};

export const COMMITTEE_ROLE_LABELS = {
  chair: 'Président du comité scientifique',
  reviewer: 'Évaluateur',
  org_chair: "Président du comité d'organisation",
  treasurer: 'Trésorier',
  logistics: 'Logistique & accueil',
  communication: 'Communication',
  volunteer: 'Bénévole (A1)',
};

export const DOC_LABELS = {
  receipt: 'Reçu de paiement',
  badge: 'Badge nominatif',
  attestation: 'Attestation de participation',
  comm_attestation: 'Attestation de communication',
  reviewer_attestation: "Attestation d'évaluateur",
  org_attestation: "Attestation de membre du comité d'organisation",
  volunteer_attestation: 'Attestation de bénévolat',
  program_pdf: 'Programme officiel',
  abstracts_book: 'Livre des résumés',
  participants_list: 'Liste des participants',
  attendance_sheet: "Feuille d'émargement",
  proceedings: "Livre d'actes",
  review_report: "Rapport d'évaluation anonymisé",
  final_report: 'Rapport final',
  invitation_letter: "Lettre d'invitation officielle (Visa)",
  award_attestation: 'Certificat de distinction (Prix)',
};

export const COLLAB_ROLE_LABELS = {
  co_organizer: 'Co-organisateur',
  request_coordinator: 'Chargé des demandes & participants',
  logistics_coordinator: 'Coordinateur logistique & accueil',
  scientific_secretary: 'Secrétaire scientifique',
};

export const REQUEST_TYPE_LABELS = {
  fee_waiver: "Exonération / bourse d'inscription",
  accommodation_grant: 'Hébergement en résidence universitaire',
  travel_grant: 'Frais de mission / déplacement',
  quota_extension: 'Extension de quota / priorité',
  certificate_rectification: 'Rectification attestation / badge',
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
