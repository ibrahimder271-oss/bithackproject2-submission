import { z } from 'zod';

/**
 * Schémas de validation serveur (zod). Toute entrée est validée ET nettoyée ici :
 *  - suppression des caractères de contrôle et des balises HTML (texte brut uniquement) ;
 *  - bornes de longueur, formats (e-mail, dates), énumérations strictes ;
 *  - objets « strict » : toute clé inattendue est rejetée.
 * L'échappement à l'affichage est fait côté client (textContent) et dans les PDF/e-mails.
 */

const CONTROL_CHARS = new RegExp(
  `[${String.fromCharCode(0)}-${String.fromCharCode(8)}${String.fromCharCode(0x0b)}${String.fromCharCode(0x0c)}${String.fromCharCode(0x0e)}-${String.fromCharCode(0x1f)}${String.fromCharCode(0x7f)}]`,
  'g',
);
const HTML_TAGS = /<\/?[a-zA-Z][^>]*>/g;

export function cleanText(value) {
  return String(value).replace(CONTROL_CHARS, '').replace(HTML_TAGS, '').trim();
}

export function countWords(value) {
  const s = String(value || '').trim();
  return s ? s.split(/\s+/).length : 0;
}

/** Texte nettoyé, longueur bornée */
export const text = (min, max, label = 'Ce champ') =>
  z.string({ error: `${label} est obligatoire.` })
    .transform(cleanText)
    .pipe(z.string()
      .min(min, min > 0 ? `${label} doit contenir au moins ${min} caractère(s).` : undefined)
      .max(max, `${label} ne doit pas dépasser ${max} caractères.`));

/** Texte facultatif : '' → null ; null accepté ; clé absente acceptée */
export const optText = (max, label = 'Ce champ') =>
  z.string()
    .transform(cleanText)
    .pipe(z.string().max(max, `${label} ne doit pas dépasser ${max} caractères.`))
    .transform((v) => v || null)
    .nullable()
    .optional();

export const email = z.string({ error: "L'adresse e-mail est obligatoire." })
  .trim().toLowerCase().max(190)
  .pipe(z.email({ error: 'Adresse e-mail invalide.' }));

export const password = z.string()
  .min(10, 'Le mot de passe doit contenir au moins 10 caractères.')
  .max(128, 'Mot de passe trop long.')
  .regex(/[a-z]/, 'Le mot de passe doit contenir une minuscule.')
  .regex(/[A-Z]/, 'Le mot de passe doit contenir une majuscule.')
  .regex(/[0-9]/, 'Le mot de passe doit contenir un chiffre.')
  .regex(/[^A-Za-z0-9]/, 'Le mot de passe doit contenir un caractère spécial.');

export const dateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date invalide (AAAA-MM-JJ).')
  .refine((s) => !Number.isNaN(Date.parse(s + 'T00:00:00Z')), 'Date invalide.');

/** Date-heure ISO 8601 (avec fuseau) → 'YYYY-MM-DD HH:MM:SS' UTC */
export const isoDateTime = z.string().max(40)
  .refine((s) => !Number.isNaN(Date.parse(s)), 'Date et heure invalides.')
  .transform((s) => new Date(s).toISOString().slice(0, 19).replace('T', ' '));

export const id = z.coerce.number().int().positive().max(4294967295);
export const money = z.coerce.number().min(0, 'Le montant doit être positif.').max(1e9, 'Montant trop élevé.')
  .transform((n) => Math.round(n * 100) / 100);

export const EVENT_TYPES = [
  'conf_int',
  'conf_nat',
  'colloque_int',
  'colloque_nat',
  'ecole_thematique',
  'journee_etude',
  'seminaire',
  'workshop',
  'journee_doctorale',
  'table_ronde',
];
export const ALL_EVENT_TYPES = [...EVENT_TYPES, 'autre'];
export const EVENT_FORMATS = ['presential', 'hybrid', 'online'];
export const SUB_LANGUAGES = ['fr', 'en', 'ar'];
export const SUB_FORMATS = ['oral', 'poster'];
export const CATEGORIES = ['presenter', 'listener', 'student'];
export const GATEWAYS = ['SATIM', 'CIB', 'DAHABIA'];
export const SCIENTIFIC_ROLES = ['chair', 'reviewer'];
export const ORG_ROLES = ['org_chair', 'treasurer', 'logistics', 'communication', 'volunteer'];
export const DIETARY_NEEDS = ['standard', 'vegetarian', 'gluten_free', 'diabetic', 'other'];

export const DEFAULT_MIN_LEAD_DAYS = {
  conf_int: 90,
  colloque_int: 90,
  conf_nat: 60,
  colloque_nat: 60,
  ecole_thematique: 60,
  journee_etude: 30,
  seminaire: 30,
  workshop: 30,
  journee_doctorale: 30,
  table_ronde: 30,
  autre: 15,
};

// ---------------- Authentification ----------------
export const loginSchema = z.strictObject({
  email,
  password: z.string().min(1, 'Mot de passe obligatoire.').max(128),
});

export const signupSchema = z.strictObject({
  full_name: text(3, 150, 'Le nom'),
  email,
  institution: text(2, 200, "L'établissement"),
  password,
});

export const acceptInviteSchema = z.strictObject({
  token: z.string().min(20).max(100).regex(/^[A-Za-z0-9_-]+$/),
  full_name: text(3, 150, 'Le nom'),
  password,
});

// ---------------- Événements (EV-01) ----------------
const themeInput = z.strictObject({
  id: id.optional(),
  title: text(2, 200, 'Le thème'),
  title_en: optText(200),
});
const criterionInput = z.strictObject({
  id: id.optional(),
  label: text(2, 120, 'Le critère'),
  weight: z.coerce.number().positive('Le poids doit être positif.').max(100),
});
const accommodationInput = z.strictObject({
  id: id.optional(),
  residence_name: text(2, 200, 'La résidence'),
  total_places: z.coerce.number().int().min(1).max(5000),
  price_per_night: money,
});
const budgetItemInput = z.strictObject({
  label: text(2, 120, 'Le poste budgétaire'),
  amount: money,
});

/** Brouillon : tout est optionnel sauf le type et le titre (sauvegarde automatique) */
export const eventDraftSchema = z.strictObject({
  type: z.enum(ALL_EVENT_TYPES, { error: "Type d'événement invalide." }),
  custom_type: optText(150, 'Le type personnalisé'),
  scope: z.enum(['local', 'national', 'international']).optional(),
  format: z.enum(EVENT_FORMATS).optional(),
  is_competition: z.boolean().optional(),
  competition_prizes: optText(2000, 'Les prix de compétition'),
  competition_rules: optText(3000, 'Le règlement de compétition'),
  partner_universities: optText(500, 'Les universités partenaires'),
  title: text(3, 250, 'Le titre'),
  title_en: optText(250),
  cover_image: z.string().trim().max(255)
    .regex(/^\/(assets\/events\/[a-z0-9-]+\.(png|jpg|webp)|api\/public\/covers\/[a-f0-9-]{36}\.(png|jpg|webp))$/i, 'Chemin d’image invalide.')
    .optional().nullable().or(z.literal('')).transform((v) => v || null),
  description: optText(5000),
  description_en: optText(5000),
  objectives: optText(5000),
  entity_id: id.optional().nullable(),
  start_date: dateOnly.optional().nullable(),
  end_date: dateOnly.optional().nullable(),
  location: optText(250),
  room_code: optText(30),
  max_capacity: z.coerce.number().int().min(1).max(50000).optional().nullable(),
  estimated_budget: money.optional().nullable(),
  actual_expenses: money.optional().nullable(),
  budget_breakdown: z.array(budgetItemInput).max(20).optional(),
  cfp_open_date: isoDateTime.optional().nullable(),
  cfp_deadline: isoDateTime.optional().nullable(),
  review_deadline: isoDateTime.optional().nullable(),
  author_reg_deadline: dateOnly.optional().nullable(),
  submission_format: optText(500),
  reviewers_per_submission: z.coerce.number().int().min(1).max(5).optional(),
  themes: z.array(themeInput).max(20).optional(),
  fees: z.strictObject({
    presenter: money,
    listener: money,
    student: money,
    presenter_online: money.optional().nullable(),
    listener_online: money.optional().nullable(),
    student_online: money.optional().nullable(),
  }).optional(),
  criteria: z.array(criterionInput).max(10).optional(),
  accommodation: z.array(accommodationInput).max(5).optional(),
});

/** Vérifie uniquement la cohérence chronologique des dates (utilisable à la création et lors des modifications) */
export function checkEventDatesOrder(ev) {
  const errors = [];
  if (ev.start_date && ev.end_date && ev.end_date < ev.start_date) {
    errors.push({ field: 'end_date', message: 'La date de fin précède la date de début.' });
  }
  if (ev.cfp_open_date && ev.cfp_deadline && ev.cfp_deadline <= ev.cfp_open_date) {
    errors.push({ field: 'cfp_deadline', message: "La date limite doit suivre l'ouverture de l'appel." });
  }
  if (ev.cfp_deadline && ev.review_deadline && ev.review_deadline <= ev.cfp_deadline) {
    errors.push({ field: 'review_deadline', message: "La date limite d'évaluation doit suivre la clôture de l'appel." });
  }
  if (ev.review_deadline && ev.start_date && ev.review_deadline.slice(0, 10) > ev.start_date) {
    errors.push({ field: 'review_deadline', message: "Les évaluations doivent se terminer avant l'événement." });
  }
  return errors;
}

/** Règles complètes vérifiées à la soumission pour validation (W1 étape 1, RG-14) */
export function checkEventComplete(ev, { themes, fees, criteria }, { minLeadDays = null } = {}) {
  const errors = [];
  const need = (cond, field, message) => { if (!cond) errors.push({ field, message }); };
  need(ev.objectives && ev.objectives.length >= 20, 'objectives', 'Les objectifs (20 caractères min.) sont obligatoires.');
  need(ev.entity_id, 'entity_id', "L'entité organisatrice est obligatoire.");
  need(ev.start_date, 'start_date', 'La date de début est obligatoire.');
  need(ev.end_date, 'end_date', 'La date de fin est obligatoire.');
  need(ev.location, 'location', 'Le lieu est obligatoire.');
  need(ev.estimated_budget != null, 'estimated_budget', 'Le budget prévisionnel est obligatoire.');
  need(ev.cfp_open_date, 'cfp_open_date', "La date d'ouverture de l'appel est obligatoire.");
  need(ev.cfp_deadline, 'cfp_deadline', "La date limite de soumission est obligatoire.");
  need(ev.review_deadline, 'review_deadline', "La date limite d'évaluation est obligatoire.");
  need(themes.length >= 1, 'themes', 'Au moins un thème est obligatoire.');
  need(criteria.length >= 1, 'criteria', "Au moins un critère d'évaluation est obligatoire.");
  need(fees && fees.length === 3, 'fees', 'Les tarifs des trois catégories sont obligatoires.');
  const today = new Date().toISOString().slice(0, 10);
  if (ev.start_date && ev.start_date < today) {
    errors.push({ field: 'start_date', message: 'La date de début est déjà passée.' });
  }
  const reqDays = minLeadDays ?? DEFAULT_MIN_LEAD_DAYS[ev.type] ?? 0;
  if (ev.start_date && ev.start_date >= today && reqDays > 0) {
    const diffDays = Math.floor((Date.parse(ev.start_date + 'T00:00:00Z') - Date.parse(today + 'T00:00:00Z')) / 86400000);
    if (diffDays < reqDays) {
      errors.push({
        field: 'start_date',
        message: `Délai minimal de dépôt non respecté (RG-14) : ${reqDays} jours requis avant l'événement (${diffDays} jour(s) restant(s)).`,
      });
    }
  }
  errors.push(...checkEventDatesOrder(ev));
  return errors;
}

// ---------------- Validation N1/N4, N2, N3 (EV-03) ----------------
export const validationSchema = z.strictObject({
  decision: z.enum(['approved', 'rejected']),
  opinion: text(10, 3000, "L'avis motivé"),
  resources: optText(2000),
  allocated_budget: money.optional().nullable(),
  budget_code: z.string().trim().toUpperCase()
    .pipe(z.union([z.literal(''), z.string().regex(/^[A-Z0-9][A-Z0-9./-]{2,39}$/, 'Code budgétaire invalide (ex. : 2026-R6-0142).')]))
    .transform((v) => v || null)
    .nullable()
    .optional(),
});

// ---------------- Référentiel des types & délais (N3) ----------------
export const eventTypesUpdateSchema = z.strictObject({
  types: z.array(z.strictObject({
    code: z.enum(ALL_EVENT_TYPES),
    min_lead_days: z.coerce.number().int().min(0).max(365),
    is_active: z.boolean(),
  })).min(1).max(20),
});

// ---------------- Comités (EV-05, EV-06, RG-17) ----------------
export const committeeSchema = z.strictObject({
  email,
  full_name: text(3, 150, 'Le nom'),
  affiliation: text(2, 200, "L'affiliation"),
  specialty: optText(250, 'La spécialité'),
  committee: z.enum(['scientific', 'organization']).optional().default('scientific'),
  role: z.enum([...SCIENTIFIC_ROLES, ...ORG_ROLES]),
  is_external: z.boolean(),
}).refine(
  (d) => (d.committee === 'scientific' ? SCIENTIFIC_ROLES.includes(d.role) : ORG_ROLES.includes(d.role)),
  { message: 'Rôle incompatible avec le comité sélectionné.' },
);

// ---------------- Soumissions (CO-02) ----------------
export const authorInput = z.strictObject({
  full_name: text(3, 150, "Le nom de l'auteur"),
  email,
  affiliation: text(2, 200, "L'affiliation"),
  is_corresponding: z.boolean().optional().default(false),
});

export const submissionSchema = z.strictObject({
  title: text(5, 300, 'Le titre'),
  abstract: text(100, 5000, 'Le résumé').refine((v) => countWords(v) <= 300, 'Le résumé ne doit pas dépasser 300 mots (RG-05).'),
  keywords: text(3, 400, 'Les mots-clés'),
  language: z.enum(SUB_LANGUAGES).optional().default('fr'),
  preferred_format: z.enum(SUB_FORMATS).optional().default('oral'),
  theme_id: id,
  authors: z.array(authorInput).min(1, 'Au moins un auteur.').max(15, '15 auteurs maximum.'),
});

// ---------------- Évaluation (CO-04, CO-06, CO-07) ----------------
export const reviewSchema = z.strictObject({
  scores: z.array(z.strictObject({
    criterion_id: id,
    score: z.coerce.number().min(0, 'Note entre 0 et 10.').max(10, 'Note entre 0 et 10.'),
  })).min(1).max(10),
  recommendation: z.enum(['accept', 'minor_revision', 'reject']).optional().default('accept'),
  comment_to_authors: text(20, 5000, 'Le commentaire aux auteurs'),
  comment_confidential: optText(5000),
});

export const coiSchema = z.strictObject({
  reason: optText(500),
});

export const decisionSchema = z.strictObject({
  decision: z.enum(['accepted', 'rejected', 'minor_revision']),
  accepted_format: z.enum(SUB_FORMATS).optional(),
  comment: optText(3000),
});

// ---------------- Inscriptions (IN-01, IN-02, IN-06, RG-12) ----------------
export const registrationSchema = z.strictObject({
  category: z.enum(CATEGORIES, { error: 'Catégorie invalide.' }),
  attendance_mode: z.enum(['presential', 'online']).optional().default('presential'),
  full_name: text(3, 150, 'Le nom'),
  email,
  phone: z.string().transform((v) => v.replace(/[\s.-]/g, ''))
    .pipe(z.union([z.literal(''), z.string().regex(/^\+?[0-9]{8,15}$/, 'Numéro de téléphone invalide.')]))
    .transform((v) => v || null)
    .nullable()
    .optional(),
  institution: text(2, 200, "L'établissement"),
  dietary_needs: z.enum(DIETARY_NEEDS).optional().default('standard'),
  accessibility_needs: optText(250, "Les besoins d'accessibilité"),
  needs_meal: z.boolean().optional().default(true),
  allow_waitlist: z.boolean().optional().default(false),
  consent: z.boolean().optional(),
});

export const payInitSchema = z.strictObject({
  gateway: z.enum(GATEWAYS, { error: 'Passerelle invalide.' }),
  target_registration_ids: z.array(id).min(1).max(20).optional(),
});

export const accommodationBookingSchema = z.strictObject({
  offer_id: id,
  nights: z.coerce.number().int().min(1).max(14),
});

// ---------------- Programme & Conférenciers invités (PR-01, PR-02) ----------------
const timeStr = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Heure invalide (HH:MM).');
const visioUrl = z.string().trim().max(500)
  .refine((v) => !v || /^https?:\/\//i.test(v), 'Lien de visioconférence invalide (http:// ou https://).')
  .transform((v) => v || null)
  .nullable()
  .optional();

export const programSchema = z.strictObject({
  sessions: z.array(z.strictObject({
    title: text(2, 200, 'Le titre de session'),
    session_type: z.enum(['oral', 'poster', 'keynote']).optional().default('oral'),
    day: dateOnly,
    start_time: timeStr,
    end_time: timeStr,
    room: optText(100),
    visio_url: visioUrl,
    chair_name: optText(150),
    items: z.array(z.strictObject({
      submission_id: id.optional().nullable(),
      speaker_id: id.optional().nullable(),
      presenter_name: text(3, 150, 'Le présentateur'),
      delivery_mode: z.enum(['presential', 'remote']).optional().default('presential'),
      start_time: timeStr,
      end_time: timeStr,
    }).refine((it) => Boolean(it.submission_id || it.speaker_id), { message: 'Communication ou invité requis.' })).max(30),
  })).max(40),
});

export const speakerSchema = z.strictObject({
  full_name: text(3, 150, 'Le nom complet'),
  email: email.optional().nullable(),
  affiliation: text(2, 200, "L'affiliation"),
  talk_title: text(3, 300, "Le titre de l'intervention"),
  delivery_mode: z.enum(['presential', 'remote']).optional().default('presential'),
  travel_cost: money.optional().default(0),
  accommodation_cost: money.optional().default(0),
});

export const checkinSchema = z.strictObject({
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{20}$/, 'Code de badge invalide.'),
});

export const assignApproveSchema = z.strictObject({
  close_now: z.boolean().optional(),
  approved_assignments: z.array(z.strictObject({
    submission_id: id,
    reviewer_ids: z.array(id).min(1).max(5),
  })).max(200).optional(),
});

export const eventStatusChangeSchema = z.strictObject({
  action: z.enum(['cancel', 'postpone']),
  reason: text(5, 500, 'Le motif'),
  new_start_date: dateOnly.optional().nullable(),
  new_end_date: dateOnly.optional().nullable(),
});

export const partnerSchema = z.strictObject({
  name: text(2, 200, 'Le nom du partenaire'),
  kind: z.enum(['co_organizer', 'sponsor']).default('co_organizer'),
  logo_url: optText(255),
  website: z.string().trim().max(300)
    .refine((v) => !v || /^https?:\/\//i.test(v), 'URL de site invalide (http:// ou https://).')
    .transform((v) => v || null).nullable().optional(),
  contribution_amount: money.optional().default(0),
});

export const awardSchema = z.strictObject({
  award: z.enum(['best_paper', 'best_poster']).nullable(),
});

export const surveySchema = z.strictObject({
  overall_rating: z.coerce.number().int().min(1).max(5),
  org_rating: z.coerce.number().int().min(1).max(5),
  scientific_rating: z.coerce.number().int().min(1).max(5),
  comment: optText(2000),
});

export const collaborationSchema = z.strictObject({
  kind: z.enum(['university_collab', 'student_competition', 'partnership']).default('university_collab'),
  title: text(5, 250, 'Le titre'),
  organization_name: text(2, 200, "L'université ou organisme"),
  organization_type: z.enum(['university', 'research_lab', 'enterprise', 'student_club', 'other']).default('university'),
  city_country: optText(150),
  contact_name: text(3, 150, 'Le nom du contact'),
  contact_email: email,
  contact_phone: optText(30),
  description: text(15, 4000, 'La description'),
  objectives: optText(2000),
  proposed_dates: optText(150),
  expected_participants: z.coerce.number().int().min(1).max(50000).optional().nullable(),
  prizes_or_contribution: optText(400),
});

export const collaborationReviewSchema = z.strictObject({
  status: z.enum(['approved', 'rejected']),
  review_note: optText(1000),
  create_event_draft: z.boolean().optional().default(false),
});

// ---------------- Collaborateurs d'événement ----------------
export const COLLAB_ROLES = ['co_organizer', 'request_coordinator', 'logistics_coordinator', 'scientific_secretary'];
export const collaboratorSchema = z.strictObject({
  email,
  collab_role: z.enum(COLLAB_ROLES, { error: 'Rôle de collaborateur invalide.' }),
  can_edit_event: z.boolean().optional(),
  can_triage_req: z.boolean().optional(),
  can_ai_assist: z.boolean().optional(),
  can_logistics: z.boolean().optional(),
});

// ---------------- Demandes participants, IA & Lots N2/N3 ----------------
export const REQUEST_TYPES = ['fee_waiver', 'accommodation_grant', 'travel_grant', 'quota_extension', 'certificate_rectification'];

export const participantRequestSchema = z.strictObject({
  request_type: z.enum(REQUEST_TYPES, { error: 'Type de demande invalide.' }),
  subject: text(4, 200, 'Objet de la demande'),
  details: text(10, 3000, 'Justification détaillée'),
  requested_amount: money.optional().default(0),
  category: z.enum(CATEGORIES).optional(),
  full_name: text(3, 150, 'Nom complet').optional(),
  email: email.optional(),
  institution: text(2, 200, 'Établissement').optional(),
  registration_id: id.optional().nullable(),
});

export const aiTriageSchema = z.strictObject({
  apply_direct: z.boolean().optional().default(false),
  threshold: z.coerce.number().int().min(30).max(95).optional().default(65),
});

export const requestDecisionSchema = z.strictObject({
  decision: z.enum(['approved', 'rejected', 'waitlisted']),
  note: optText(1000),
});

export const batchCreateSchema = z.strictObject({
  title: text(4, 200, 'Intitulé du lot'),
  organizer_note: optText(2000),
  request_ids: z.array(id).max(500).optional(),
  auto_select_ai: z.boolean().optional().default(false),
  submit_to_dean: z.boolean().optional().default(true),
  max_budget: money.optional().nullable(),
});

export const batchValidateSchema = z.strictObject({
  decision: z.enum(['approved', 'rejected']),
  opinion: text(6, 3000, "L'avis motivé"),
  budget_code: z.string().trim().toUpperCase()
    .pipe(z.union([z.literal(''), z.string().regex(/^[A-Z0-9][A-Z0-9./-]{2,39}$/, 'Code budgétaire invalide.')]))
    .transform((v) => v || null)
    .nullable()
    .optional(),
  exclude_request_ids: z.array(id).max(500).optional().default([]),
});

/** Normalise un nom d'établissement pour la détection de conflits d'intérêt */
export function normalizeInstitution(s) {
  return String(s || '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\b(l|d|de|du|des|la|le|les|of|the)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
