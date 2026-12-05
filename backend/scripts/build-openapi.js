/**
 * Génère ../frontend/openapi.json (OpenAPI 3.0.3) — documentation de l'API R6, mock de paiement inclus.
 *   node scripts/build-openapi.js
 * Consultable sur /api-docs.html ou importable dans Swagger Editor / Postman.
 */
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const ref = (name) => ({ $ref: `#/components/schemas/${name}` });
const json = (schema) => ({ 'application/json': { schema } });
const ok = (desc, schema = { type: 'object' }) => ({ description: desc, content: json(schema) });
const body = (schema, required = true) => ({ required, content: json(schema) });
const idParam = (name = 'id', desc = 'Identifiant') => ({ name, in: 'path', required: true, schema: { type: 'integer' }, description: desc });
const E = { 400: { $ref: '#/components/responses/BadRequest' }, 401: { $ref: '#/components/responses/Unauthorized' }, 403: { $ref: '#/components/responses/Forbidden' }, 404: { $ref: '#/components/responses/NotFound' }, 409: { $ref: '#/components/responses/Conflict' }, 429: { $ref: '#/components/responses/TooMany' } };
const err = (...codes) => Object.fromEntries(codes.map((c) => [c, E[c]]));
const cookie = [{ sessionCookie: [] }];
const regToken = [{ registrationToken: [] }];

function op(tag, summary, { description, security = cookie, params, requestBody, responses = {}, errors = [] } = {}) {
  return {
    tags: [tag], summary, ...(description ? { description } : {}), security,
    ...(params ? { parameters: params } : {}), ...(requestBody ? { requestBody } : {}),
    responses: { ...responses, ...err(...errors) },
  };
}

const spec = {
  openapi: '3.0.3',
  info: {
    title: 'PUI R6 — Manifestations scientifiques',
    version: '1.0.0',
    description: [
      'API du module R6 (CDC PUI v6.0, section 10) : événements et validation N2/N3, appel à communications',
      'avec évaluation en double aveugle, inscriptions et paiement simulé, badges/attestations à QR Code, post-événement.',
      '',
      '**Sécurité** : session par cookie httpOnly `r6_session` (JWT HS256 court, SameSite=Strict, Secure en HTTPS).',
      'Toute requête qui modifie l’état doit porter un en-tête `Origin` autorisé (CORS/CSRF). Erreurs : `{ error, details? }` ;',
      'les erreurs 500 ne renvoient qu’un `requestId` (aucune pile).',
    ].join('\n'),
  },
  servers: [{ url: '/', description: 'Serveur courant' }],
  tags: [
    { name: 'Authentification' }, { name: 'Événements (M1)' }, { name: 'Page publique (M2)' },
    { name: 'Appel à communications (M3)' }, { name: 'Évaluation (M3)' }, { name: 'Inscriptions et paiement (M4)' },
    { name: 'Badges et attestations (M5)' }, { name: 'Hébergement (M6)' }, { name: 'Post-événement (M7)' },
    { name: 'Demandes participants & IA' },
    { name: 'Collaborations & Compétitions' }, { name: 'Notifications' },
    { name: 'Mock passerelle de paiement' }, { name: 'Mocks R13 / BIB / ASJP' }, { name: 'Système' },
  ],
  paths: {
    '/api/auth/login': { post: op('Authentification', 'Connexion', {
      security: [], description: 'Limitée : 10 essais/15 min par IP, 5 par compte, verrouillage 15 min après 5 échecs. Pose le cookie de session.',
      requestBody: body({ type: 'object', required: ['email', 'password'], properties: { email: { type: 'string', format: 'email' }, password: { type: 'string' } } }),
      responses: { 200: ok('Connecté', { type: 'object', properties: { user: ref('UserSummary') } }) }, errors: [400, 401, 429] }) },
    '/api/auth/logout': { post: op('Authentification', 'Déconnexion (invalide tous les JWT émis)', { responses: { 200: ok('OK') } }) },
    '/api/auth/signup': { post: op('Authentification', 'Création d’un compte externe (auteur / participant)', {
      security: [], requestBody: body({ type: 'object', required: ['full_name', 'email', 'institution', 'password'], properties: { full_name: { type: 'string' }, email: { type: 'string', format: 'email' }, institution: { type: 'string' }, password: { type: 'string', description: '10+ caractères, majuscule, minuscule, chiffre, caractère spécial' } } }),
      responses: { 201: ok('Compte créé') }, errors: [400, 409, 429] }) },
    '/api/auth/me': { get: op('Authentification', 'Utilisateur courant et indicateurs de rôle', { responses: { 200: ok('Session', { type: 'object', properties: { user: { nullable: true, allOf: [ref('UserSummary')] }, demo_mode: { type: 'boolean' } } }) } }) },
    '/api/auth/invite': {
      get: op('Authentification', 'Informations d’une invitation au comité (EV-03)', { security: [], params: [{ name: 'token', in: 'query', required: true, schema: { type: 'string' } }], responses: { 200: ok('Invitation') }, errors: [404] }),
      post: op('Authentification', 'Activation du compte invité', { security: [], requestBody: body({ type: 'object', properties: { token: { type: 'string' }, full_name: { type: 'string' }, password: { type: 'string' } } }), responses: { 200: ok('Activé et connecté') }, errors: [400, 429] }),
    },
    '/api/events': {
      get: op('Événements (M1)', 'Événements visibles selon la matrice RBAC', { responses: { 200: ok('Liste', { type: 'object', properties: { events: { type: 'array', items: ref('EventSummary') } } }) }, errors: [401] }),
      post: op('Événements (M1)', 'Créer une proposition (brouillon) — A2 / N4', { requestBody: body(ref('EventInput')), responses: { 201: ok('Créé', ref('SaveResult')) }, errors: [400, 401, 403] }),
    },
    '/api/events/{id}': {
      get: op('Événements (M1)', 'Détail, timeline W1, journal horodaté, droits', { params: [idParam()], responses: { 200: ok('Détail') }, errors: [401, 404] }),
      put: op('Événements (M1)', 'Sauvegarder le brouillon (auto-save) / modifier', { params: [idParam()], requestBody: body(ref('EventInput')), responses: { 200: ok('Enregistré', ref('SaveResult')) }, errors: [400, 401, 403, 404, 409] }),
    },
    '/api/events/{id}/submit': { post: op('Événements (M1)', 'Soumettre pour validation N2 (accusé horodaté)', { params: [idParam()], responses: { 200: ok('Soumis') }, errors: [400, 403, 409] }) },
    '/api/events/{id}/validate': { post: op('Événements (M1)', 'Avis N2 ou validation N3 (budget + code budgétaire) ; refus = retour à l’organisateur', {
      params: [idParam()], requestBody: body({ type: 'object', required: ['decision', 'opinion'], properties: { decision: { type: 'string', enum: ['approved', 'rejected'] }, opinion: { type: 'string', minLength: 10 }, resources: { type: 'string' }, allocated_budget: { type: 'number', description: 'N3' }, budget_code: { type: 'string', description: 'N3, ex. 2027-R6-0142' } } }),
      responses: { 200: ok('Décision enregistrée') }, errors: [400, 403, 409] }) },
    '/api/events/{id}/committee': { post: op('Événements (M1)', 'Ajouter un membre (comité scientifique ou organisation)', {
      params: [idParam()], requestBody: body({ type: 'object', properties: { email: { type: 'string' }, full_name: { type: 'string' }, affiliation: { type: 'string' }, specialty: { type: 'string' }, committee: { type: 'string', enum: ['scientific', 'organization'] }, role: { type: 'string', enum: ['chair', 'reviewer', 'org_chair', 'treasurer', 'logistics', 'communication', 'volunteer'] }, is_external: { type: 'boolean' } } }),
      responses: { 201: ok('Ajouté') }, errors: [400, 403, 409] }) },
    '/api/events/{id}/committee/{memberId}': { delete: op('Événements (M1)', 'Retirer un membre', { params: [idParam(), idParam('memberId')], responses: { 200: ok('Retiré') }, errors: [403, 404, 409] }) },
    '/api/events/{id}/duplicate': { post: op('Événements (M1)', 'Dupliquer une manifestation en brouillon pour nouvelle édition (EV-09)', { params: [idParam()], responses: { 201: ok('Brouillon créé') }, errors: [403, 404] }) },
    '/api/events/{id}/status-change': { post: op('Événements (M1)', 'Annuler ou reporter une manifestation avec notification globale (EV-10)', { params: [idParam()], requestBody: body({ type: 'object', required: ['action', 'reason'], properties: { action: { type: 'string', enum: ['cancel', 'postpone'] }, reason: { type: 'string' }, new_start_date: { type: 'string', format: 'date', nullable: true }, new_end_date: { type: 'string', format: 'date', nullable: true } } }), responses: { 200: ok('Statut mis à jour') }, errors: [400, 403, 409] }) },
    '/api/events/{id}/partners': {
      get: op('Événements (M1)', 'Co-organisateurs et sponsors', { params: [idParam()], responses: { 200: ok('Liste') } }),
      post: op('Événements (M1)', 'Ajouter un co-organisateur ou sponsor', { params: [idParam()], requestBody: body({ type: 'object', required: ['name'], properties: { name: { type: 'string' }, kind: { type: 'string', enum: ['co_organizer', 'sponsor'] }, website: { type: 'string', nullable: true }, contribution_amount: { type: 'number' } } }), responses: { 201: ok('Ajouté') }, errors: [400, 403] }),
    },
    '/api/events/{id}/partners/{partnerId}': { delete: op('Événements (M1)', 'Retirer un co-organisateur ou sponsor', { params: [idParam(), idParam('partnerId')], responses: { 200: ok('Retiré') }, errors: [403, 404] }) },
    '/api/events/{id}/speakers': {
      get: op('Événements (M1)', 'Conférenciers invités (PR-02)', { params: [idParam()], responses: { 200: ok('Liste') } }),
      post: op('Événements (M1)', 'Ajouter un conférencier invité (prise en charge + inscription gratuite)', { params: [idParam()], requestBody: body({ type: 'object', required: ['full_name', 'affiliation', 'talk_title'], properties: { full_name: { type: 'string' }, email: { type: 'string' }, affiliation: { type: 'string' }, talk_title: { type: 'string' }, delivery_mode: { type: 'string', enum: ['presential', 'remote'] }, travel_cost: { type: 'number' }, accommodation_cost: { type: 'number' } } }), responses: { 201: ok('Ajouté') }, errors: [400, 403] }),
    },
    '/api/events/{id}/speakers/{speakerId}': { delete: op('Événements (M1)', 'Supprimer un conférencier invité', { params: [idParam(), idParam('speakerId')], responses: { 200: ok('Supprimé') }, errors: [403, 404] }) },
    '/api/events/{id}/speakers/{speakerId}/letter': { post: op('Événements (M1)', "Générer la lettre d'invitation officielle PDF pour visa (PR-05)", { params: [idParam(), idParam('speakerId')], responses: { 200: ok('Lettre PDF') }, errors: [403, 409] }) },
    '/api/admin/event-types': {
      get: op('Événements (M1)', 'Référentiel des types et délais minimaux (RG-02/RG-14)', { responses: { 200: ok('Types') } }),
      put: op('Événements (M1)', 'Mettre à jour les délais et types actifs (Rectorat N3)', { requestBody: body({ type: 'object', properties: { types: { type: 'array', items: { type: 'object', properties: { code: { type: 'string' }, min_lead_days: { type: 'integer' }, is_active: { type: 'boolean' } } } } } }), responses: { 200: ok('Mis à jour') }, errors: [400, 403] }),
    },
    '/api/dashboards/consolidated': { get: op('Post-événement (M7)', 'Tableaux de bord consolidés N2 (faculté) et N3 (université / 8 facultés)', { responses: { 200: ok('Indicateurs') }, errors: [403] }) },
    '/api/rooms': { get: op('Événements (M1)', 'Salles R13 et disponibilité (EV-05)', { params: [{ name: 'room', in: 'query', schema: { type: 'string' } }, { name: 'start', in: 'query', schema: { type: 'string', format: 'date' } }, { name: 'end', in: 'query', schema: { type: 'string', format: 'date' } }], responses: { 200: ok('Salles ou disponibilité') } }) },
    '/api/entities': { get: op('Événements (M1)', 'Entités organisatrices', { responses: { 200: ok('Entités') } }) },
    '/api/users/search': { get: op('Événements (M1)', 'Recherche de comptes (constitution du comité)', { params: [{ name: 'q', in: 'query', schema: { type: 'string' } }], responses: { 200: ok('Comptes') }, errors: [403] }) },
    '/api/events/{id}/program': {
      get: op('Événements (M1)', 'Programme (éditeur) + communications acceptées', { params: [idParam()], responses: { 200: ok('Programme') } }),
      put: op('Événements (M1)', 'Enregistrer le programme (EV-06)', { params: [idParam()], requestBody: body(ref('ProgramInput')), responses: { 200: ok('Publié') }, errors: [400, 403, 409] }),
    },
    '/api/events/{id}/cover': {
      post: op('Événements (M1)', "Téléverser l'image de couverture (PNG/JPG/WEBP, 3 Mo max)", { params: [idParam()], requestBody: { required: true, content: { 'multipart/form-data': { schema: { type: 'object', required: ['file'], properties: { file: { type: 'string', format: 'binary' } } } } } }, responses: { 200: ok('Image enregistrée') }, errors: [400, 403, 413] }),
    },
    '/api/public/covers/{file}': { get: op('Page publique (M2)', 'Image de couverture téléversée', { security: [], params: [{ name: 'file', in: 'path', required: true, schema: { type: 'string' } }], responses: { 200: { description: 'Image' } }, errors: [404] }) },
    '/api/public/events': { get: op('Page publique (M2)', 'Événements publiés (après N3)', { security: [], responses: { 200: ok('Liste') } }) },
    '/api/public/members/{id}': { get: op('Page publique (M2)', 'CV académique public d’un membre du comité scientifique', { security: [], params: [idParam()], responses: { 200: ok('Profil et CV') }, errors: [404] }) },
    '/api/public/events/{slug}/survey': {
      get: op('Page publique (M2)', 'Statistiques du questionnaire de satisfaction', { security: [], params: [{ name: 'slug', in: 'path', required: true, schema: { type: 'string' } }], responses: { 200: ok('Synthèse') }, errors: [404] }),
      post: op('Page publique (M2)', 'Soumettre un avis post-événement', { security: [], params: [{ name: 'slug', in: 'path', required: true, schema: { type: 'string' } }], requestBody: body({ type: 'object', required: ['overall_rating', 'org_rating', 'scientific_rating'], properties: { overall_rating: { type: 'integer', minimum: 1, maximum: 5 }, org_rating: { type: 'integer', minimum: 1, maximum: 5 }, scientific_rating: { type: 'integer', minimum: 1, maximum: 5 }, comment: { type: 'string' } } }), responses: { 201: ok('Enregistré') }, errors: [400, 404, 409] }),
    },
    '/api/public/collaborations': {
      get: op('Collaborations & Compétitions', 'Liste publique des collaborations et compétitions étudiantes approuvées', { security: [], responses: { 200: ok('Liste') } }),
      post: op('Collaborations & Compétitions', 'Proposer une collaboration inter-universitaire ou compétition étudiante', { security: [], requestBody: body({ type: 'object', required: ['title', 'organization_name', 'contact_name', 'contact_email', 'description'], properties: { kind: { type: 'string', enum: ['university_collab', 'student_competition', 'partnership'] }, title: { type: 'string' }, organization_name: { type: 'string' }, organization_type: { type: 'string', enum: ['university', 'research_lab', 'enterprise', 'student_club', 'other'] }, contact_name: { type: 'string' }, contact_email: { type: 'string', format: 'email' }, description: { type: 'string' } } }), responses: { 201: ok('Demande enregistrée') }, errors: [400, 429] }),
    },
    '/api/collaborations': { get: op('Collaborations & Compétitions', 'Demandes de collaboration (portail interne)', { responses: { 200: ok('Liste') }, errors: [401, 403] }) },
    '/api/collaborations/{id}/review': { post: op('Collaborations & Compétitions', 'Approuver ou refuser une collaboration (avec création optionnelle de brouillon)', { params: [idParam()], requestBody: body({ type: 'object', required: ['status'], properties: { status: { type: 'string', enum: ['approved', 'rejected'] }, review_note: { type: 'string' }, create_event_draft: { type: 'boolean' } } }), responses: { 200: ok('Décision enregistrée') }, errors: [400, 403, 404, 409] }) },
    '/api/events/{id}/submissions': {
      post: op('Appel à communications (M3)', 'Soumettre une communication (multipart)', {
        params: [idParam()], description: 'Refusée hors période d’appel (409). PDF uniquement, 10 Mo max., signature %PDF- vérifiée, renommé en UUID.',
        requestBody: { required: true, content: { 'multipart/form-data': { schema: { type: 'object', required: ['title', 'abstract', 'keywords', 'theme_id', 'authors', 'file'], properties: { title: { type: 'string' }, abstract: { type: 'string', minLength: 100 }, keywords: { type: 'string' }, theme_id: { type: 'integer' }, authors: { type: 'string', description: 'JSON : [{full_name,email,affiliation,is_corresponding}]' }, file: { type: 'string', format: 'binary' } } } } } },
        responses: { 201: ok('Accusé de réception', { type: 'object', properties: { id: { type: 'integer' }, number: { type: 'string' }, received_at: { type: 'string' } } }) }, errors: [400, 401, 409, 429] }),
      get: op('Évaluation (M3)', 'Tableau de bord du président (CO-06)', { params: [idParam()], responses: { 200: ok('Avancement, notes, évaluateurs') }, errors: [403, 404] }),
    },
    '/api/events/{id}/assign': {
      get: op('Évaluation (M3)', 'Prévisualisation des recommandations par spécialité (sans modifier la base)', { params: [idParam()], responses: { 200: ok('Recommandations') }, errors: [403, 404] }),
      post: op('Évaluation (M3)', 'Approbation et affectation finale (CO-03)', { params: [idParam()], requestBody: body({ type: 'object', properties: { close_now: { type: 'boolean', description: 'DEMO_MODE uniquement' }, approved_assignments: { type: 'array', items: { type: 'object', properties: { submission_id: { type: 'integer' }, reviewer_ids: { type: 'array', items: { type: 'integer' } } } } } } }, false), responses: { 200: ok('Assignations', { type: 'object', properties: { assigned: { type: 'integer' }, shortfalls: { type: 'array', items: { type: 'object' } } } }) }, errors: [400, 403, 409] }),
    },
    '/api/events/{id}/reminders': { post: op('Évaluation (M3)', 'Relancer les évaluateurs en retard', { params: [idParam()], responses: { 200: ok('Relances') } }) },
    '/api/submissions/mine': { get: op('Appel à communications (M3)', 'Mes soumissions', { responses: { 200: ok('Liste') } }) },
    '/api/submissions/{id}': { get: op('Appel à communications (M3)', 'Détail : vue auteur (anonymisée) ou président', { params: [idParam()], responses: { 200: ok('Soumission') }, errors: [404] }) },
    '/api/submissions/{id}/decision': { post: op('Évaluation (M3)', 'Décision + format accepté (oral/poster) + notification (CO-06/07)', { params: [idParam()], requestBody: body({ type: 'object', properties: { decision: { type: 'string', enum: ['accepted', 'rejected', 'minor_revision'] }, accepted_format: { type: 'string', enum: ['oral', 'poster'] }, comment: { type: 'string' } } }), responses: { 200: ok('Décision') }, errors: [403, 404, 409] }) },
    '/api/submissions/{id}/award': { post: op('Évaluation (M3)', 'Attribuer un prix scientifique (Meilleure comm. / Meilleur poster) + certificat', { params: [idParam()], requestBody: body({ type: 'object', properties: { award: { type: 'string', nullable: true, enum: ['best_paper', 'best_poster', null] } } }), responses: { 200: ok('Distinction') }, errors: [400, 403, 409] }) },
    '/api/events/{id}/enforce-rg08': { post: op('Évaluation (M3)', 'Vérifier / retirer les communications acceptées sans auteur inscrit (RG-08)', { params: [idParam()], requestBody: body({ type: 'object', properties: { force: { type: 'boolean' } } }, false), responses: { 200: ok('Résultat RG-08') }, errors: [403, 409] }) },
    '/api/submissions/{id}/versions': { post: op('Appel à communications (M3)', 'Déposer la version révisée (CO-08) ou finale (PO-01)', { params: [idParam()], requestBody: { required: true, content: { 'multipart/form-data': { schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } } } } } }, responses: { 201: ok('Version liée à la soumission d’origine') }, errors: [400, 404, 409] }) },
    '/api/submissions/{id}/file-url': { get: op('Appel à communications (M3)', 'URL signée temporaire du PDF (auteur / président)', { params: [idParam(), { name: 'version', in: 'query', schema: { type: 'integer' } }], responses: { 200: ok('URL signée') }, errors: [404] }) },
    '/api/submissions/{id}/report-url': { get: op('Évaluation (M3)', 'URL signée du rapport d’évaluation anonymisé', { params: [idParam()], responses: { 200: ok('URL signée') }, errors: [404] }) },
    '/api/reviews': { get: op('Évaluation (M3)', 'Mes évaluations — vue double aveugle (CO-04)', { responses: { 200: ok('Liste', { type: 'object', properties: { reviews: { type: 'array', items: ref('BlindSubmission') } } }) } }) },
    '/api/reviews/{id}': {
      get: op('Évaluation (M3)', 'Soumission anonymisée + critères + URL signée du PDF sans métadonnées', { params: [idParam()], responses: { 200: ok('Évaluation') }, errors: [404] }),
      post: op('Évaluation (M3)', 'Noter (CO-05) — note globale pondérée calculée par le serveur', { params: [idParam()], requestBody: body({ type: 'object', properties: { scores: { type: 'array', items: { type: 'object', properties: { criterion_id: { type: 'integer' }, score: { type: 'number', minimum: 0, maximum: 10 } } } }, recommendation: { type: 'string', enum: ['accept', 'minor_revision', 'reject'] }, comment_to_authors: { type: 'string' }, comment_confidential: { type: 'string' } } }), responses: { 200: ok('Note globale') }, errors: [400, 404, 409] }),
    },
    '/api/reviews/{id}/coi': { post: op('Évaluation (M3)', "Déclarer un conflit d'intérêt et réassigner automatiquement (CO-04/RG-06)", { params: [idParam()], requestBody: body({ type: 'object', required: ['reason'], properties: { reason: { type: 'string', minLength: 5 } } }), responses: { 200: ok('Réassigné') }, errors: [400, 404, 409] }) },
    '/api/files/{kind}/{id}': { get: op('Appel à communications (M3)', 'Téléchargement par URL signée (HMAC + expiration)', { security: [], params: [{ name: 'kind', in: 'path', required: true, schema: { type: 'string', enum: ['sub', 'doc'] } }, idParam(), { name: 'v', in: 'query', schema: { type: 'string', enum: ['orig', 'anon'] } }, { name: 'exp', in: 'query', schema: { type: 'integer' } }, { name: 'sig', in: 'query', schema: { type: 'string' } }], responses: { 200: { description: 'PDF', content: { 'application/pdf': {} } } }, errors: [403, 404] }) },
    '/api/public/events/{slug}/register': { post: op('Inscriptions et paiement (M4)', 'Inscription sans compte (IN-01) — tarif fixé par la catégorie et le format', { security: [], params: [{ name: 'slug', in: 'path', required: true, schema: { type: 'string' } }], requestBody: body({ type: 'object', properties: { category: { type: 'string', enum: ['presenter', 'listener', 'student'] }, attendance_mode: { type: 'string', enum: ['presential', 'online'] }, full_name: { type: 'string' }, email: { type: 'string' }, phone: { type: 'string', nullable: true }, institution: { type: 'string' }, dietary_needs: { type: 'string', enum: ['standard', 'vegetarian', 'gluten_free', 'diabetic', 'other'] }, accessibility_needs: { type: 'string', nullable: true }, needs_meal: { type: 'boolean' }, allow_waitlist: { type: 'boolean' }, consent: { type: 'boolean' } } }), responses: { 201: ok('Jeton personnel', { type: 'object', properties: { token: { type: 'string' }, amount: { type: 'number' }, status: { type: 'string' } } }) }, errors: [400, 404, 409, 429] }) },
    '/api/registrations/me': { get: op('Inscriptions et paiement (M4)', 'Dossier du participant (timeline W3, paiements, documents)', { security: regToken, responses: { 200: ok('Dossier') }, errors: [404] }) },
    '/api/registrations/me/cancel': { post: op('Inscriptions et paiement (M4)', "Annuler son inscription et promouvoir le prochain inscrit en liste d'attente (IN-05)", { security: regToken, responses: { 200: ok('Annulée') }, errors: [404, 409] }) },
    '/api/registrations/me/checkin-online': { post: op('Badges et attestations (M5)', 'Pointage de présence en ligne via lien personnel (RG-16)', { security: regToken, responses: { 200: ok('Pointage confirmé') }, errors: [404, 409] }) },
    '/api/registrations/me/pay': { post: op('Inscriptions et paiement (M4)', 'Lancer / relancer un paiement (même inscription, jamais de doublon)', { security: regToken, requestBody: body({ type: 'object', properties: { gateway: { type: 'string', enum: ['SATIM', 'CIB', 'DAHABIA'] } } }), responses: { 201: ok('Redirection passerelle', { type: 'object', properties: { transaction_ref: { type: 'string' }, gateway_url: { type: 'string' } } }) }, errors: [409, 429] }) },
    '/api/registrations/me/accommodation': { post: op('Hébergement (M6)', 'Réserver en résidence (quota respecté sous verrou)', { security: regToken, requestBody: body({ type: 'object', properties: { offer_id: { type: 'integer' }, nights: { type: 'integer' } } }), responses: { 201: ok('Réservé') }, errors: [404, 409] }) },
    '/api/registrations/mine': { get: op('Inscriptions et paiement (M4)', 'Inscriptions de l’utilisateur connecté', { responses: { 200: ok('Liste') } }) },
    '/api/events/{id}/registrations': { get: op('Inscriptions et paiement (M4)', 'Liste des inscrits + statistiques ; ?format=csv pour l’export (IN-06)', { params: [idParam(), { name: 'format', in: 'query', schema: { type: 'string', enum: ['csv'] } }], responses: { 200: ok('Inscrits') }, errors: [403, 404] }) },
    '/api/payments/webhook': { post: op('Inscriptions et paiement (M4)', 'Webhook de confirmation de la passerelle (signé, idempotent)', {
      security: [{ gatewaySignature: [] }], description: 'Signature : HMAC-SHA256 hexadécimal du corps brut avec PAYMENT_WEBHOOK_SECRET. Un même `id` d’événement n’est traité qu’une fois (contrainte UNIQUE).',
      requestBody: body(ref('WebhookPayload')), responses: { 200: ok('Reçu', { type: 'object', properties: { received: { type: 'boolean' }, duplicate: { type: 'boolean' }, paid: { type: 'boolean' } } }) }, errors: [400, 401] }) },
    '/api/checkin': { post: op('Badges et attestations (M5)', 'Scan du badge par l’ATS (IN-04) : confirme inscription + paiement, pointe la présence', { requestBody: body({ type: 'object', properties: { code: { type: 'string', pattern: '^[A-Z0-9]{20}$' } } }), responses: { 200: ok('Résultat du contrôle') }, errors: [400, 401, 403] }) },
    '/api/public/verify/{code}': { get: op('Badges et attestations (M5)', 'Vérification publique d’authenticité (QR Code)', { security: [], params: [{ name: 'code', in: 'path', required: true, schema: { type: 'string' } }], responses: { 200: ok('Résultat', { type: 'object', properties: { valid: { type: 'boolean' }, type: { type: 'string' }, holder_name: { type: 'string' } } }) }, errors: [400, 429] }) },
    '/api/events/{id}/close': { post: op('Badges et attestations (M5)', 'Clôturer l’événement : 5 types d’attestations RG-11 (IN-05)', { params: [idParam()], responses: { 200: ok('Clôturé') }, errors: [403, 409] }) },
    '/api/events/{id}/editions': { post: op('Post-événement (M7)', 'Générer une édition PDF (programme, résumés, liste inscrits, émargement)', { params: [idParam()], requestBody: body({ type: 'object', required: ['kind'], properties: { kind: { type: 'string', enum: ['program_pdf', 'abstracts_book', 'participants_list', 'attendance_sheet'] } } }), responses: { 200: ok('Édition générée') }, errors: [400, 403] }) },
    '/api/events/{id}/proceedings': { post: op('Post-événement (M7)', 'Générer le livre d’actes (PO-01)', { params: [idParam()], responses: { 200: ok('Actes') }, errors: [403, 409] }) },
    '/api/events/{id}/bib': { post: op('Post-événement (M7)', 'Archiver dans BIB (PO-02)', { params: [idParam()], responses: { 200: ok('Référence') }, errors: [403, 409] }) },
    '/api/events/{id}/asjp': { post: op('Post-événement (M7)', 'Transmettre à ASJP (PO-03)', { params: [idParam()], responses: { 200: ok('DOI') }, errors: [403, 409] }) },
    '/api/events/{id}/final-report': { post: op('Post-événement (M7)', 'Rapport final → N2 et N3 (PO-04)', { params: [idParam()], responses: { 200: ok('Rapport') }, errors: [403] }) },
    '/api/events/{id}/documents': { get: op('Post-événement (M7)', 'Documents de l’événement (URL signées)', { params: [idParam()], responses: { 200: ok('Documents') } }) },
    '/api/events/{id}/requests': {
      get: op('Demandes participants & IA', 'Lister les demandes participants, scores IA et lots N2/N3', { params: [idParam()], responses: { 200: ok('Demandes et lots') }, errors: [403, 404] }),
      post: op('Demandes participants & IA', 'Déposer une demande participant (utilisateur authentifié)', { params: [idParam()], requestBody: body({ type: 'object', required: ['request_type', 'subject', 'details'], properties: { request_type: { type: 'string', enum: ['fee_waiver', 'accommodation_grant', 'travel_grant', 'quota_extension', 'certificate_rectification'] }, subject: { type: 'string' }, details: { type: 'string' }, requested_amount: { type: 'number' } } }), responses: { 201: ok('Demande enregistrée') }, errors: [400, 404] }),
    },
    '/api/events/{id}/requests/{reqId}/decision': {
      post: op('Demandes participants & IA', 'Décision directe sur une demande non financière (ou refus/attente)', { params: [idParam(), idParam('reqId')], requestBody: body({ type: 'object', required: ['decision'], properties: { decision: { type: 'string', enum: ['approved', 'rejected', 'waitlisted'] }, note: { type: 'string' } } }), responses: { 200: ok('Décidée') }, errors: [403, 404, 409] }),
    },
    '/api/events/{id}/ai/triage': {
      post: op('Demandes participants & IA', 'Analyse IA haute volumétrie et traitement direct des demandes éligibles', { params: [idParam()], requestBody: body({ type: 'object', properties: { apply_direct: { type: 'boolean' }, threshold: { type: 'integer' } } }), responses: { 200: ok('Résultat du tri IA') }, errors: [403, 404] }),
    },
    '/api/events/{id}/ai/validate-assist': {
      get: op('Demandes participants & IA', 'Synthèse IA d’aide à la décision pour N2 (Doyen) et N3 (Rectorat)', { params: [idParam()], responses: { 200: ok('Brouillon d’avis IA') }, errors: [403, 404] }),
    },
    '/api/events/{id}/batches': {
      post: op('Demandes participants & IA', 'Regrouper des demandes en un lot d’approbation N2 → N3', { params: [idParam()], requestBody: body({ type: 'object', required: ['title'], properties: { title: { type: 'string' }, organizer_note: { type: 'string' }, request_ids: { type: 'array', items: { type: 'integer' } }, auto_select_ai: { type: 'boolean' }, submit_to_dean: { type: 'boolean' }, max_budget: { type: 'number' } } }), responses: { 201: ok('Lot créé') }, errors: [400, 403, 409] }),
    },
    '/api/events/{id}/batches/{batchId}/validate': {
      post: op('Demandes participants & IA', 'Validation groupée du lot par le Doyen (N2) puis le Directeur/Rectorat (N3)', { params: [idParam(), idParam('batchId')], requestBody: body({ type: 'object', required: ['decision', 'opinion'], properties: { decision: { type: 'string', enum: ['approved', 'rejected'] }, opinion: { type: 'string' }, budget_code: { type: 'string' }, exclude_request_ids: { type: 'array', items: { type: 'integer' } } } }), responses: { 200: ok('Lot validé/refusé') }, errors: [400, 403, 404, 409] }),
    },
    '/api/registrations/me/requests': {
      get: op('Demandes participants & IA', 'Lister les demandes déposées depuis un dossier d’inscription', { security: regToken, responses: { 200: ok('Demandes') }, errors: [404] }),
      post: op('Demandes participants & IA', 'Déposer une demande depuis le dossier d’inscription (sans compte)', { security: regToken, requestBody: body({ type: 'object', required: ['request_type', 'subject', 'details'], properties: { request_type: { type: 'string' }, subject: { type: 'string' }, details: { type: 'string' }, requested_amount: { type: 'number' } } }), responses: { 201: ok('Demande créée') }, errors: [400, 404] }),
    },
    '/api/notifications': {
      get: op('Notifications', 'Mes notifications in-app', { responses: { 200: ok('Liste') } }),
      post: op('Notifications', 'Marquer comme lues', { requestBody: body({ type: 'object', properties: { ids: { type: 'array', items: { type: 'integer' } }, all: { type: 'boolean' } } }), responses: { 200: ok('OK') } }),
    },
    '/api/mock/gateway/{ref}': {
      get: op('Mock passerelle de paiement', 'Écran de paiement (montant, marchand)', { security: [], params: [{ name: 'ref', in: 'path', required: true, schema: { type: 'string' } }], responses: { 200: ok('Transaction') }, errors: [404] }),
      post: op('Mock passerelle de paiement', 'Simuler l’issue : success | failure | timeout', { security: [], description: 'success/failure : la passerelle émet le webhook signé ; timeout : aucune réponse (l’inscription reste en attente).', params: [{ name: 'ref', in: 'path', required: true, schema: { type: 'string' } }], requestBody: body({ type: 'object', properties: { outcome: { type: 'string', enum: ['success', 'failure', 'timeout'] } } }), responses: { 200: ok('Résultat') }, errors: [400, 409] }),
    },
    '/api/mock/gateway/{ref}/replay': { post: op('Mock passerelle de paiement', 'Rejouer le dernier webhook (démonstration d’idempotence)', { security: [], params: [{ name: 'ref', in: 'path', required: true, schema: { type: 'string' } }], responses: { 200: ok('duplicate: true') } }) },
    '/api/mock/r13/rooms': { get: op('Mocks R13 / BIB / ASJP', 'R13 — salles', { security: [{ mockApiKey: [] }], responses: { 200: ok('Salles') }, errors: [401] }) },
    '/api/mock/r13/availability': { get: op('Mocks R13 / BIB / ASJP', 'R13 — disponibilité', { security: [{ mockApiKey: [] }], params: [{ name: 'room', in: 'query', schema: { type: 'string' } }, { name: 'start', in: 'query', schema: { type: 'string', format: 'date' } }, { name: 'end', in: 'query', schema: { type: 'string', format: 'date' } }], responses: { 200: ok('Disponibilité') }, errors: [400, 401] }) },
    '/api/mock/r13/reservations': { post: op('Mocks R13 / BIB / ASJP', 'R13 — réserver (409 si déjà réservée)', { security: [{ mockApiKey: [] }], requestBody: body({ type: 'object', properties: { room: { type: 'string' }, start: { type: 'string' }, end: { type: 'string' }, holder: { type: 'string' } } }), responses: { 201: ok('Réservé') }, errors: [401, 409] }) },
    '/api/mock/bib/records': { post: op('Mocks R13 / BIB / ASJP', 'BIB — archiver des actes', { security: [{ mockApiKey: [] }], responses: { 201: ok('Référence bibliographique') }, errors: [400, 401] }) },
    '/api/mock/bib/records/{ref}': { get: op('Mocks R13 / BIB / ASJP', 'BIB — notice', { security: [{ mockApiKey: [] }], params: [{ name: 'ref', in: 'path', required: true, schema: { type: 'string' } }], responses: { 200: ok('Notice') }, errors: [401, 404] }) },
    '/api/mock/asjp/index': { post: op('Mocks R13 / BIB / ASJP', 'ASJP — indexer et attribuer des DOI', { security: [{ mockApiKey: [] }], responses: { 201: ok('DOI') }, errors: [400, 401] }) },
    '/api/mock/asjp/records': { get: op('Mocks R13 / BIB / ASJP', 'ASJP — résoudre un DOI', { security: [{ mockApiKey: [] }], params: [{ name: 'doi', in: 'query', schema: { type: 'string' } }], responses: { 200: ok('Notice') }, errors: [400, 401, 404] }) },
    '/api/cron/run': { post: op('Système', 'Tâches planifiées (assignation, relances, expiration des paiements)', { security: [{ cronSecret: [] }], responses: { 200: ok('Rapport') }, errors: [401] }) },
    '/api/health': { get: op('Système', 'Santé (ping base de données)', { security: [], responses: { 200: ok('OK') } }) },
  },
  components: {
    securitySchemes: {
      sessionCookie: { type: 'apiKey', in: 'cookie', name: 'r6_session', description: 'JWT HS256 httpOnly, SameSite=Strict' },
      registrationToken: { type: 'apiKey', in: 'header', name: 'X-Registration-Token', description: 'Jeton personnel du participant (sans compte)' },
      gatewaySignature: { type: 'apiKey', in: 'header', name: 'X-Gateway-Signature', description: 'HMAC-SHA256 du corps brut' },
      mockApiKey: { type: 'apiKey', in: 'header', name: 'X-Api-Key' },
      cronSecret: { type: 'apiKey', in: 'header', name: 'X-Cron-Secret' },
    },
    responses: {
      BadRequest: { description: 'Données invalides', content: json(ref('Error')) },
      Unauthorized: { description: 'Authentification requise', content: json(ref('Error')) },
      Forbidden: { description: 'Droits insuffisants (contrôle serveur)', content: json(ref('Error')) },
      NotFound: { description: 'Introuvable (ou non visible pour ce profil)', content: json(ref('Error')) },
      Conflict: { description: 'Conflit d’état (délai dépassé, déjà payé, quota atteint…)', content: json(ref('Error')) },
      TooMany: { description: 'Trop de tentatives', content: json(ref('Error')) },
    },
    schemas: {
      Error: { type: 'object', properties: { error: { type: 'string' }, details: { type: 'array', items: { type: 'object', properties: { field: { type: 'string' }, message: { type: 'string' } } } }, requestId: { type: 'string' } } },
      UserSummary: { type: 'object', properties: { id: { type: 'integer' }, email: { type: 'string' }, full_name: { type: 'string' }, role: { type: 'string', enum: ['A1', 'A2', 'A3', 'N1', 'N2', 'N3', 'N4', 'EXT'] } } },
      EventSummary: { type: 'object', properties: { id: { type: 'integer' }, slug: { type: 'string' }, type: { type: 'string' }, scope: { type: 'string', enum: ['local', 'national', 'international'] }, format: { type: 'string', enum: ['presential', 'hybrid', 'online'] }, title: { type: 'string' }, status: { type: 'string', enum: ['draft', 'submitted', 'n1_approved', 'n2_approved', 'validated', 'returned', 'closed', 'cancelled', 'postponed'] }, start_date: { type: 'string', format: 'date' } } },
      EventInput: {
        type: 'object', required: ['type', 'title'],
        properties: {
          type: { type: 'string', enum: ['conf_int', 'conf_nat', 'colloque_int', 'colloque_nat', 'ecole_thematique', 'journee_etude', 'seminaire', 'workshop', 'journee_doctorale', 'table_ronde', 'autre'] },
          custom_type: { type: 'string', nullable: true }, scope: { type: 'string', enum: ['local', 'national', 'international'] },
          is_competition: { type: 'boolean' }, competition_prizes: { type: 'string', nullable: true }, competition_rules: { type: 'string', nullable: true }, partner_universities: { type: 'string', nullable: true },
          format: { type: 'string', enum: ['presential', 'hybrid', 'online'] }, max_capacity: { type: 'integer' }, author_reg_deadline: { type: 'string', format: 'date' }, actual_expenses: { type: 'number', nullable: true },
          title: { type: 'string' }, title_en: { type: 'string' }, cover_image: { type: 'string', nullable: true },
          description: { type: 'string' }, description_en: { type: 'string' }, objectives: { type: 'string' }, entity_id: { type: 'integer' },
          start_date: { type: 'string', format: 'date' }, end_date: { type: 'string', format: 'date' }, location: { type: 'string' }, room_code: { type: 'string' },
          estimated_budget: { type: 'number' }, cfp_open_date: { type: 'string', format: 'date-time' }, cfp_deadline: { type: 'string', format: 'date-time' },
          review_deadline: { type: 'string', format: 'date-time' }, submission_format: { type: 'string' }, reviewers_per_submission: { type: 'integer', minimum: 1, maximum: 5 },
          themes: { type: 'array', items: { type: 'object', properties: { id: { type: 'integer' }, title: { type: 'string' }, title_en: { type: 'string' } } } },
          fees: { type: 'object', properties: { presenter: { type: 'number' }, presenter_online: { type: 'number' }, listener: { type: 'number' }, listener_online: { type: 'number' }, student: { type: 'number' }, student_online: { type: 'number' } } },
          criteria: { type: 'array', items: { type: 'object', properties: { label: { type: 'string' }, weight: { type: 'number' } } } },
          accommodation: { type: 'array', items: { type: 'object', properties: { id: { type: 'integer' }, residence_name: { type: 'string' }, total_places: { type: 'integer' }, price_per_night: { type: 'number' } } } },
        },
      },
      SaveResult: { type: 'object', properties: { id: { type: 'integer' }, slug: { type: 'string' }, status: { type: 'string' }, room_warning: { type: 'string', nullable: true } } },
      ProgramInput: { type: 'object', properties: { sessions: { type: 'array', items: { type: 'object', properties: { title: { type: 'string' }, day: { type: 'string', format: 'date' }, start_time: { type: 'string', example: '09:00' }, end_time: { type: 'string' }, room: { type: 'string' }, chair_name: { type: 'string' }, items: { type: 'array', items: { type: 'object', properties: { submission_id: { type: 'integer' }, presenter_name: { type: 'string' }, start_time: { type: 'string' }, end_time: { type: 'string' } } } } } } } } },
      BlindSubmission: { type: 'object', description: 'Liste blanche : aucun nom, e-mail ni affiliation d’auteur', properties: { assignment_id: { type: 'integer' }, submission_ref: { type: 'string' }, event_title: { type: 'string' }, theme: { type: 'string' }, title: { type: 'string' }, abstract: { type: 'string' }, keywords: { type: 'string' }, review_status: { type: 'string' }, due_at: { type: 'string' } } },
      WebhookPayload: { type: 'object', required: ['id', 'type', 'transaction_ref', 'amount'], properties: { id: { type: 'string', description: 'Identifiant unique de l’événement passerelle (idempotence)' }, type: { type: 'string', enum: ['payment.succeeded', 'payment.failed'] }, transaction_ref: { type: 'string' }, amount: { type: 'number' }, currency: { type: 'string', example: 'DZD' }, gateway: { type: 'string' }, failure_reason: { type: 'string', nullable: true }, created: { type: 'integer' } } },
    },
  },
};

await writeFile(path.join(root, '..', 'frontend', 'openapi.json'), JSON.stringify(spec, null, 2) + '\n');
console.log(`✔ frontend/openapi.json (${Object.keys(spec.paths).length} chemins)`);
