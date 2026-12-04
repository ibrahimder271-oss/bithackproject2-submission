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

export const EVENT_TYPES = ['conf_nat', 'conf_int', 'journee_etude', 'workshop', 'seminaire'];
export const CATEGORIES = ['presenter', 'listener', 'student'];
export const GATEWAYS = ['SATIM', 'CIB', 'DAHABIA'];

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

/** Brouillon : tout est optionnel sauf le type et le titre (sauvegarde automatique) */
export const eventDraftSchema = z.strictObject({
  type: z.enum(EVENT_TYPES, { error: "Type d'événement invalide." }),
  title: text(3, 250, 'Le titre'),
  title_en: optText(250),
  description: optText(5000),
  description_en: optText(5000),
  objectives: optText(5000),
  entity_id: id.optional().nullable(),
  start_date: dateOnly.optional().nullable(),
  end_date: dateOnly.optional().nullable(),
  location: optText(250),
  room_code: optText(30),
  estimated_budget: money.optional().nullable(),
  cfp_open_date: isoDateTime.optional().nullable(),
  cfp_deadline: isoDateTime.optional().nullable(),
  review_deadline: isoDateTime.optional().nullable(),
  submission_format: optText(500),
  reviewers_per_submission: z.coerce.number().int().min(1).max(5).optional(),
  themes: z.array(themeInput).max(20).optional(),
  fees: z.strictObject({ presenter: money, listener: money, student: money }).optional(),
  criteria: z.array(criterionInput).max(10).optional(),
  accommodation: z.array(accommodationInput).max(5).optional(),
});

/** Règles complètes vérifiées à la soumission pour validation (W1 étape 1) */
export function checkEventComplete(ev, { themes, fees, criteria }) {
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
  if (ev.start_date && ev.end_date && ev.end_date < ev.start_date) {
    errors.push({ field: 'end_date', message: 'La date de fin précède la date de début.' });
  }
  if (ev.start_date && ev.start_date < today) {
    errors.push({ field: 'start_date', message: 'La date de début est déjà passée.' });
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

// ---------------- Validation N2 / N3 (EV-02) ----------------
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

// ---------------- Comité (EV-03) ----------------
export const committeeSchema = z.strictObject({
  email,
  full_name: text(3, 150, 'Le nom'),
  affiliation: text(2, 200, "L'affiliation"),
  role: z.enum(['chair', 'reviewer']),
  is_external: z.boolean(),
});

// ---------------- Soumissions (CO-02) ----------------
export const authorInput = z.strictObject({
  full_name: text(3, 150, "Le nom de l'auteur"),
  email,
  affiliation: text(2, 200, "L'affiliation"),
  is_corresponding: z.boolean().optional().default(false),
});

export const submissionSchema = z.strictObject({
  title: text(5, 300, 'Le titre'),
  abstract: text(100, 5000, 'Le résumé'),
  keywords: text(3, 400, 'Les mots-clés'),
  theme_id: id,
  authors: z.array(authorInput).min(1, 'Au moins un auteur.').max(15, '15 auteurs maximum.'),
});

// ---------------- Évaluation (CO-05) ----------------
export const reviewSchema = z.strictObject({
  scores: z.array(z.strictObject({
    criterion_id: id,
    score: z.coerce.number().min(0, 'Note entre 0 et 10.').max(10, 'Note entre 0 et 10.'),
  })).min(1).max(10),
  comment_to_authors: text(20, 5000, 'Le commentaire aux auteurs'),
  comment_confidential: optText(5000),
});

export const decisionSchema = z.strictObject({
  decision: z.enum(['accepted', 'rejected', 'minor_revision']),
  comment: optText(3000),
});

// ---------------- Inscriptions (IN-01, IN-02, IN-07) ----------------
export const registrationSchema = z.strictObject({
  category: z.enum(CATEGORIES, { error: 'Catégorie invalide.' }),
  full_name: text(3, 150, 'Le nom'),
  email,
  phone: z.string().transform((v) => v.replace(/[\s.-]/g, ''))
    .pipe(z.union([z.literal(''), z.string().regex(/^\+?[0-9]{8,15}$/, 'Numéro de téléphone invalide.')]))
    .transform((v) => v || null)
    .nullable()
    .optional(),
  institution: text(2, 200, "L'établissement"),
});

export const payInitSchema = z.strictObject({
  gateway: z.enum(GATEWAYS, { error: 'Passerelle invalide.' }),
});

export const accommodationBookingSchema = z.strictObject({
  offer_id: id,
  nights: z.coerce.number().int().min(1).max(14),
});

// ---------------- Programme (EV-06) ----------------
const timeStr = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Heure invalide (HH:MM).');
export const programSchema = z.strictObject({
  sessions: z.array(z.strictObject({
    title: text(2, 200, 'Le titre de session'),
    day: dateOnly,
    start_time: timeStr,
    end_time: timeStr,
    room: optText(100),
    chair_name: optText(150),
    items: z.array(z.strictObject({
      submission_id: id,
      presenter_name: text(3, 150, 'Le présentateur'),
      start_time: timeStr,
      end_time: timeStr,
    })).max(20),
  })).max(40),
});

export const checkinSchema = z.strictObject({
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{20}$/, 'Code de badge invalide.'),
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
