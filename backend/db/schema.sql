-- =====================================================================
--  PUI — Module R6 « Manifestations scientifiques »
--  Schéma MySQL 8 / MariaDB 10.4+ (compatible XAMPP)
--  Encodage : utf8mb4 — Moteur : InnoDB (clés étrangères, transactions)
--  Toutes les dates/heures (DATETIME) sont stockées en UTC.
-- =====================================================================

CREATE DATABASE IF NOT EXISTS r6_manifestations
  CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE r6_manifestations;

SET FOREIGN_KEY_CHECKS = 0;
DROP TABLE IF EXISTS participant_requests, request_batches, event_collaborators,
  mock_asjp_records, mock_bib_records, mock_r13_reservations, mock_r13_rooms,
  collaborations, event_surveys, event_partners,
  accommodation_bookings, accommodation_offers, notifications, audit_log, generated_documents,
  webhook_events, payment_attempt_items, payment_attempts, registrations, event_fees, invited_speakers, program_items, program_sessions,
  review_scores, review_assignments, review_criteria, submission_files, submission_authors,
  submissions, committee_members, themes, event_validations, events, university_calendar, event_types, users, entities;
SET FOREIGN_KEY_CHECKS = 1;

-- ---------------------------------------------------------------------
-- Structure organisationnelle (université > faculté > département > labo)
-- faculty_id / department_id dénormalisés pour les contrôles RBAC N1/N2.
-- ---------------------------------------------------------------------
CREATE TABLE entities (
  id            INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  type          ENUM('university','faculty','department','lab') NOT NULL,
  name          VARCHAR(200) NOT NULL,
  parent_id     INT UNSIGNED NULL,
  faculty_id    INT UNSIGNED NULL,
  department_id INT UNSIGNED NULL,
  CONSTRAINT fk_entities_parent FOREIGN KEY (parent_id) REFERENCES entities(id) ON DELETE RESTRICT,
  INDEX idx_entities_faculty (faculty_id),
  INDEX idx_entities_department (department_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------
-- Référentiel des types d'événements et délais (RG-02, RG-14, géré par N3)
-- ---------------------------------------------------------------------
CREATE TABLE event_types (
  code           VARCHAR(30) PRIMARY KEY,
  label_fr       VARCHAR(120) NOT NULL,
  label_en       VARCHAR(120) NOT NULL,
  label_ar       VARCHAR(120) NOT NULL,
  scope          ENUM('local','national','international') NOT NULL,
  min_lead_days  SMALLINT UNSIGNED NOT NULL DEFAULT 30,
  is_active      TINYINT(1) NOT NULL DEFAULT 1,
  position       SMALLINT UNSIGNED NOT NULL DEFAULT 0
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------
-- Calendrier universitaire (RG-03 : jours fériés, vacances, examens)
-- ---------------------------------------------------------------------
CREATE TABLE university_calendar (
  id          INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  title       VARCHAR(200) NOT NULL,
  kind        ENUM('holiday','vacation','exam') NOT NULL,
  start_date  DATE NOT NULL,
  end_date    DATE NOT NULL,
  INDEX idx_calendar_dates (start_date, end_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------
-- Utilisateurs. Rôles globaux du CDC v6 :
--  A1 étudiant · A2 enseignant · A3 personnel ATS · N1 département
--  N2 faculté · N3 rectorat · N4 directeur de laboratoire · EXT externe
-- Les rôles « évaluateur » / « auteur » / comité d'organisation sont PAR ÉVÉNEMENT.
-- ---------------------------------------------------------------------
CREATE TABLE users (
  id                 INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  email              VARCHAR(190) NOT NULL,
  password_hash      CHAR(60) NULL,               -- bcrypt ; NULL tant qu'une invitation n'est pas acceptée
  full_name          VARCHAR(150) NOT NULL,
  role               ENUM('A1','A2','A3','N1','N2','N3','N4','EXT') NOT NULL,
  institution        VARCHAR(200) NOT NULL,
  specialty          VARCHAR(250) NULL,
  academic_title     VARCHAR(180) NULL,
  lab_unit           VARCHAR(200) NULL,
  cv_json            MEDIUMTEXT NULL,
  entity_id          INT UNSIGNED NULL,
  is_active          TINYINT(1) NOT NULL DEFAULT 1,
  token_version      INT UNSIGNED NOT NULL DEFAULT 0, -- incrémenté à la déconnexion : invalide les JWT émis
  invite_token_hash  CHAR(64) NULL,
  invite_expires_at  DATETIME NULL,
  failed_logins      SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  locked_until       DATETIME NULL,
  last_login_at      DATETIME NULL,
  created_at         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_users_email (email),
  UNIQUE KEY uq_users_invite (invite_token_hash),
  INDEX idx_users_role (role),
  CONSTRAINT fk_users_entity FOREIGN KEY (entity_id) REFERENCES entities(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------
-- Événements (M1 : EV-01 … EV-10)
-- Circuit selon la portée (RG-02) :
--   local         : draft → submitted (N1/N4) → n1_approved (N2 final) → validated
--   nat / intl    : draft → submitted (N1/N4) → n1_approved (N2) → n2_approved (N3) → validated
--   faculté org   : draft → n1_approved (N2) → ...
--   rectorat org  : draft → n2_approved (N3) → validated
-- ---------------------------------------------------------------------
CREATE TABLE events (
  id                        INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  slug                      VARCHAR(120) NOT NULL,
  type                      VARCHAR(30) NOT NULL,
  custom_type               VARCHAR(150) NULL,
  scope                     ENUM('local','national','international') NOT NULL DEFAULT 'local',
  format                    ENUM('presential','hybrid','online') NOT NULL DEFAULT 'presential',
  is_competition            TINYINT(1) NOT NULL DEFAULT 0,
  competition_prizes        TEXT NULL,
  competition_rules         TEXT NULL,
  partner_universities      VARCHAR(500) NULL,
  title                     VARCHAR(250) NOT NULL,
  title_en                  VARCHAR(250) NULL,
  cover_image               VARCHAR(255) NULL,
  description               TEXT NULL,
  description_en            TEXT NULL,
  objectives                TEXT NULL,
  organizer_id              INT UNSIGNED NOT NULL,
  entity_id                 INT UNSIGNED NOT NULL,
  start_date                DATE NULL,
  end_date                  DATE NULL,
  location                  VARCHAR(250) NULL,
  room_code                 VARCHAR(30) NULL,
  room_reservation_ref      VARCHAR(40) NULL,
  max_capacity              SMALLINT UNSIGNED NULL,
  estimated_budget          DECIMAL(12,2) NULL,
  budget_breakdown          TEXT NULL,
  actual_expenses           DECIMAL(12,2) NOT NULL DEFAULT 0,
  allocated_budget          DECIMAL(12,2) NULL,
  budget_code               VARCHAR(40) NULL,
  resources_allocated       TEXT NULL,
  status                    ENUM('draft','submitted','n1_approved','n2_approved','validated','returned','closed','cancelled','postponed') NOT NULL DEFAULT 'draft',
  return_reason             TEXT NULL,
  cancel_reason             VARCHAR(500) NULL,
  cfp_open_date             DATETIME NULL,
  cfp_deadline              DATETIME NULL,
  review_deadline           DATETIME NULL,
  author_reg_deadline       DATE NULL,
  submission_format         VARCHAR(500) NULL,
  reviewers_per_submission  TINYINT UNSIGNED NOT NULL DEFAULT 2,
  assignment_done_at        DATETIME NULL,
  submitted_at              DATETIME NULL,
  published_at              DATETIME NULL,
  closed_at                 DATETIME NULL,
  proceedings_doc_id        INT UNSIGNED NULL,
  bib_reference             VARCHAR(80) NULL,
  asjp_doi                  VARCHAR(80) NULL,
  final_report_doc_id       INT UNSIGNED NULL,
  created_at                DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at                DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_events_slug (slug),
  INDEX idx_events_status (status),
  INDEX idx_events_type (type),
  INDEX idx_events_organizer (organizer_id),
  INDEX idx_events_entity (entity_id),
  INDEX idx_events_dates (start_date, end_date),
  CONSTRAINT fk_events_organizer FOREIGN KEY (organizer_id) REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT fk_events_entity FOREIGN KEY (entity_id) REFERENCES entities(id) ON DELETE RESTRICT,
  CONSTRAINT chk_events_dates CHECK (end_date IS NULL OR start_date IS NULL OR end_date >= start_date),
  CONSTRAINT chk_events_reviewers CHECK (reviewers_per_submission BETWEEN 1 AND 5)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Avis motivés N1/N4, N2, N3 (EV-03, W1)
CREATE TABLE event_validations (
  id                INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  event_id          INT UNSIGNED NOT NULL,
  level             ENUM('N1','N4','N2','N3') NOT NULL,
  decision          ENUM('approved','rejected') NOT NULL,
  opinion           TEXT NOT NULL,
  resources         TEXT NULL,
  allocated_budget  DECIMAL(12,2) NULL,
  budget_code       VARCHAR(40) NULL,
  decided_by        INT UNSIGNED NOT NULL,
  decided_at        DATETIME NOT NULL,
  INDEX idx_validations_event (event_id, decided_at),
  CONSTRAINT fk_validations_event FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE,
  CONSTRAINT fk_validations_user FOREIGN KEY (decided_by) REFERENCES users(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE themes (
  id        INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  event_id  INT UNSIGNED NOT NULL,
  title     VARCHAR(200) NOT NULL,
  title_en  VARCHAR(200) NULL,
  position  SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  INDEX idx_themes_event (event_id, position),
  CONSTRAINT fk_themes_event FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Comités scientifique et d'organisation (EV-05, EV-06, RG-17) — rôle PAR événement
CREATE TABLE committee_members (
  id           INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  event_id     INT UNSIGNED NOT NULL,
  user_id      INT UNSIGNED NOT NULL,
  committee    ENUM('scientific','organization') NOT NULL DEFAULT 'scientific',
  role         ENUM('chair','reviewer','org_chair','treasurer','logistics','communication','volunteer') NOT NULL,
  affiliation  VARCHAR(200) NOT NULL,
  specialty    VARCHAR(250) NULL,
  is_external  TINYINT(1) NOT NULL DEFAULT 0,
  invited_at   DATETIME NOT NULL,
  accepted_at  DATETIME NULL,
  UNIQUE KEY uq_committee (event_id, user_id, committee),
  INDEX idx_committee_user (user_id),
  CONSTRAINT fk_committee_event FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE,
  CONSTRAINT fk_committee_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Critères pondérés de notation (CO-06)
CREATE TABLE review_criteria (
  id        INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  event_id  INT UNSIGNED NOT NULL,
  label     VARCHAR(120) NOT NULL,
  weight    DECIMAL(5,2) NOT NULL,
  position  SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  INDEX idx_criteria_event (event_id, position),
  CONSTRAINT fk_criteria_event FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE,
  CONSTRAINT chk_criteria_weight CHECK (weight > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Soumissions (CO-01 … CO-10)
CREATE TABLE submissions (
  id                INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  event_id          INT UNSIGNED NOT NULL,
  number            VARCHAR(30) NOT NULL,
  submitter_id      INT UNSIGNED NOT NULL,
  theme_id          INT UNSIGNED NOT NULL,
  title             VARCHAR(300) NOT NULL,
  abstract          TEXT NOT NULL,
  keywords          VARCHAR(400) NOT NULL,
  language          ENUM('fr','en','ar') NOT NULL DEFAULT 'fr',
  preferred_format  ENUM('oral','poster') NOT NULL DEFAULT 'oral',
  status            ENUM('submitted','under_review','reviewed','accepted','rejected','minor_revision','revised','withdrawn') NOT NULL DEFAULT 'submitted',
  decision          ENUM('accepted','rejected','minor_revision') NULL,
  accepted_format   ENUM('oral','poster') NULL,
  award             ENUM('best_paper','best_poster') NULL,
  decision_comment  TEXT NULL,
  decided_by        INT UNSIGNED NULL,
  decided_at        DATETIME NULL,
  withdrawn_reason  VARCHAR(250) NULL,
  withdrawn_at      DATETIME NULL,
  similarity_score  DECIMAL(4,1) NULL,
  current_version   SMALLINT UNSIGNED NOT NULL DEFAULT 1,
  has_final         TINYINT(1) NOT NULL DEFAULT 0,
  asjp_doi          VARCHAR(80) NULL,
  created_at        DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_submissions_number (number),
  INDEX idx_submissions_event (event_id, status),
  INDEX idx_submissions_submitter (submitter_id),
  CONSTRAINT fk_submissions_event FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE,
  CONSTRAINT fk_submissions_submitter FOREIGN KEY (submitter_id) REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT fk_submissions_theme FOREIGN KEY (theme_id) REFERENCES themes(id) ON DELETE RESTRICT,
  CONSTRAINT fk_submissions_decider FOREIGN KEY (decided_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE submission_authors (
  id                INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  submission_id     INT UNSIGNED NOT NULL,
  position          SMALLINT UNSIGNED NOT NULL,
  full_name         VARCHAR(150) NOT NULL,
  email             VARCHAR(190) NOT NULL,
  affiliation       VARCHAR(200) NOT NULL,
  is_corresponding  TINYINT(1) NOT NULL DEFAULT 0,
  UNIQUE KEY uq_sub_author_pos (submission_id, position),
  INDEX idx_sub_author_email (email),
  CONSTRAINT fk_sub_authors_submission FOREIGN KEY (submission_id) REFERENCES submissions(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Versions des fichiers (initiale, révisée liée à l'originale, finale)
CREATE TABLE submission_files (
  id             INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  submission_id  INT UNSIGNED NOT NULL,
  version        SMALLINT UNSIGNED NOT NULL,
  kind           ENUM('initial','revised','final') NOT NULL,
  stored_name    CHAR(40) NOT NULL,      -- nom aléatoire (UUID) : jamais le nom fourni par l'utilisateur
  anon_name      CHAR(45) NULL,          -- copie sans métadonnées d'auteur, servie aux évaluateurs
  original_name  VARCHAR(255) NOT NULL,
  size_bytes     INT UNSIGNED NOT NULL,
  sha256         CHAR(64) NOT NULL,
  page_count     SMALLINT UNSIGNED NULL,
  uploaded_at    DATETIME NOT NULL,
  UNIQUE KEY uq_sub_file_version (submission_id, version),
  CONSTRAINT fk_sub_files_submission FOREIGN KEY (submission_id) REFERENCES submissions(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Assignation + évaluation (CO-03 … CO-07)
CREATE TABLE review_assignments (
  id                    INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  submission_id         INT UNSIGNED NOT NULL,
  reviewer_id           INT UNSIGNED NOT NULL,
  status                ENUM('assigned','completed','coi_declined') NOT NULL DEFAULT 'assigned',
  coi_reason            VARCHAR(500) NULL,
  assigned_at           DATETIME NOT NULL,
  due_at                DATETIME NULL,
  reminder_count        SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  last_reminded_at      DATETIME NULL,
  overall_score         DECIMAL(5,2) NULL,
  recommendation        ENUM('accept','minor_revision','reject') NULL,
  comment_to_authors    TEXT NULL,
  comment_confidential  TEXT NULL,
  completed_at          DATETIME NULL,
  UNIQUE KEY uq_assignment (submission_id, reviewer_id),
  INDEX idx_assignment_reviewer (reviewer_id, status),
  CONSTRAINT fk_assign_submission FOREIGN KEY (submission_id) REFERENCES submissions(id) ON DELETE CASCADE,
  CONSTRAINT fk_assign_reviewer FOREIGN KEY (reviewer_id) REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT chk_assign_score CHECK (overall_score IS NULL OR (overall_score >= 0 AND overall_score <= 10))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE review_scores (
  assignment_id  INT UNSIGNED NOT NULL,
  criterion_id   INT UNSIGNED NOT NULL,
  score          DECIMAL(4,2) NOT NULL,
  PRIMARY KEY (assignment_id, criterion_id),
  CONSTRAINT fk_scores_assignment FOREIGN KEY (assignment_id) REFERENCES review_assignments(id) ON DELETE CASCADE,
  CONSTRAINT fk_scores_criterion FOREIGN KEY (criterion_id) REFERENCES review_criteria(id) ON DELETE CASCADE,
  CONSTRAINT chk_scores_range CHECK (score >= 0 AND score <= 10)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Programme détaillé (PR-01 … PR-04, RG-16)
CREATE TABLE program_sessions (
  id            INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  event_id      INT UNSIGNED NOT NULL,
  title         VARCHAR(200) NOT NULL,
  session_type  ENUM('oral','poster','keynote') NOT NULL DEFAULT 'oral',
  day           DATE NOT NULL,
  start_time    TIME NOT NULL,
  end_time      TIME NOT NULL,
  room          VARCHAR(100) NULL,
  visio_url     VARCHAR(500) NULL,
  chair_name    VARCHAR(150) NULL,
  INDEX idx_sessions_event (event_id, day, start_time),
  CONSTRAINT fk_sessions_event FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Conférenciers invités (PR-02, PR-05)
CREATE TABLE invited_speakers (
  id                  INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  event_id            INT UNSIGNED NOT NULL,
  full_name           VARCHAR(150) NOT NULL,
  email               VARCHAR(190) NULL,
  affiliation         VARCHAR(200) NOT NULL,
  talk_title          VARCHAR(300) NOT NULL,
  delivery_mode       ENUM('presential','remote') NOT NULL DEFAULT 'presential',
  travel_cost         DECIMAL(10,2) NOT NULL DEFAULT 0,
  accommodation_cost  DECIMAL(10,2) NOT NULL DEFAULT 0,
  registration_id     INT UNSIGNED NULL,
  created_at          DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_speakers_event (event_id),
  CONSTRAINT fk_speakers_event FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE program_items (
  id             INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  session_id     INT UNSIGNED NOT NULL,
  submission_id  INT UNSIGNED NULL,
  speaker_id     INT UNSIGNED NULL,
  presenter_name VARCHAR(150) NOT NULL,
  delivery_mode  ENUM('presential','remote') NOT NULL DEFAULT 'presential',
  start_time     TIME NOT NULL,
  end_time       TIME NOT NULL,
  UNIQUE KEY uq_program_submission (submission_id),
  INDEX idx_items_session (session_id, start_time),
  CONSTRAINT fk_items_session FOREIGN KEY (session_id) REFERENCES program_sessions(id) ON DELETE CASCADE,
  CONSTRAINT fk_items_submission FOREIGN KEY (submission_id) REFERENCES submissions(id) ON DELETE CASCADE,
  CONSTRAINT fk_items_speaker FOREIGN KEY (speaker_id) REFERENCES invited_speakers(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Tarifs par catégorie (IN-01, RG-09 : présentiel et en ligne)
CREATE TABLE event_fees (
  event_id       INT UNSIGNED NOT NULL,
  category       ENUM('presenter','listener','student') NOT NULL,
  amount         DECIMAL(10,2) NOT NULL,
  amount_online  DECIMAL(10,2) NULL,
  PRIMARY KEY (event_id, category),
  CONSTRAINT fk_fees_event FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE,
  CONSTRAINT chk_fees_amount CHECK (amount >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Inscriptions (IN-01 … IN-06, RG-12, RG-16). UNIQUE(event_id,email) : jamais de doublon.
CREATE TABLE registrations (
  id                 INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  event_id                      INT UNSIGNED NOT NULL,
  user_id                       INT UNSIGNED NULL,
  sponsored_by_registration_id  INT UNSIGNED NULL,
  category                      ENUM('presenter','listener','student','speaker','volunteer') NOT NULL,
  attendance_mode    ENUM('presential','online') NOT NULL DEFAULT 'presential',
  full_name          VARCHAR(150) NOT NULL,
  email              VARCHAR(190) NOT NULL,
  phone              VARCHAR(30) NULL,
  institution        VARCHAR(200) NOT NULL,
  dietary_needs      ENUM('standard','vegetarian','gluten_free','diabetic','other') NOT NULL DEFAULT 'standard',
  accessibility_needs VARCHAR(250) NULL,
  needs_meal         TINYINT(1) NOT NULL DEFAULT 1,
  consent_given      TINYINT(1) NOT NULL DEFAULT 1,
  consent_at         DATETIME NULL,
  amount             DECIMAL(10,2) NOT NULL,
  status             ENUM('pending_payment','paid','cancelled','waitlisted') NOT NULL DEFAULT 'pending_payment',
  access_token_hash  CHAR(64) NOT NULL,     -- le participant externe accède à son dossier sans compte
  resume_token_hash  CHAR(64) NULL,         -- lien de reprise envoyé par e-mail (nouvelle demande avec le même e-mail)
  badge_code         CHAR(20) NOT NULL,     -- code du QR du badge (scan ATS)
  transaction_ref    VARCHAR(40) NULL,
  paid_at            DATETIME NULL,
  present            TINYINT(1) NOT NULL DEFAULT 0,
  checked_in_at      DATETIME NULL,
  checked_in_by      INT UNSIGNED NULL,
  created_at         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_registration_event_email (event_id, email),
  UNIQUE KEY uq_registration_token (access_token_hash),
  UNIQUE KEY uq_registration_resume (resume_token_hash),
  UNIQUE KEY uq_registration_badge (badge_code),
  INDEX idx_registration_status (event_id, status),
  INDEX idx_registration_user (user_id),
  CONSTRAINT fk_reg_event FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE,
  CONSTRAINT fk_reg_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT fk_reg_sponsor FOREIGN KEY (sponsored_by_registration_id) REFERENCES registrations(id) ON DELETE SET NULL,
  CONSTRAINT fk_reg_checker FOREIGN KEY (checked_in_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Tentatives de paiement (passerelle simulée). AUCUNE donnée de carte n'est stockée.
CREATE TABLE payment_attempts (
  id               INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  registration_id  INT UNSIGNED NOT NULL,
  transaction_ref  VARCHAR(40) NOT NULL,
  gateway          ENUM('SATIM','CIB','DAHABIA') NOT NULL,
  amount           DECIMAL(10,2) NOT NULL,
  status           ENUM('initiated','succeeded','failed','expired','refund_required') NOT NULL DEFAULT 'initiated',
  failure_reason   VARCHAR(200) NULL,
  created_at       DATETIME NOT NULL,
  updated_at       DATETIME NOT NULL,
  UNIQUE KEY uq_payment_ref (transaction_ref),
  INDEX idx_payment_registration (registration_id, status),
  CONSTRAINT fk_payment_registration FOREIGN KEY (registration_id) REFERENCES registrations(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Détail des bénéficiaires d'une tentative de paiement (soi-même et/ou tiers parrainés)
CREATE TABLE payment_attempt_items (
  id               INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  attempt_id       INT UNSIGNED NOT NULL,
  registration_id  INT UNSIGNED NOT NULL,
  amount           DECIMAL(10,2) NOT NULL,
  UNIQUE KEY uq_attempt_reg (attempt_id, registration_id),
  CONSTRAINT fk_pai_attempt FOREIGN KEY (attempt_id) REFERENCES payment_attempts(id) ON DELETE CASCADE,
  CONSTRAINT fk_pai_reg FOREIGN KEY (registration_id) REFERENCES registrations(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Webhooks reçus : la contrainte UNIQUE garantit l'idempotence.
CREATE TABLE webhook_events (
  id                INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  gateway_event_id  VARCHAR(64) NOT NULL,
  transaction_ref   VARCHAR(40) NOT NULL,
  payload           TEXT NOT NULL,
  received_at       DATETIME NOT NULL,
  UNIQUE KEY uq_webhook_event (gateway_event_id),
  INDEX idx_webhook_ref (transaction_ref)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Documents générés (D-01 … D-05, RG-11 : tous avec QR vérifiable)
CREATE TABLE generated_documents (
  id                 INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  type               ENUM('receipt','badge','attestation','comm_attestation','reviewer_attestation','org_attestation','volunteer_attestation','program_pdf','abstracts_book','participants_list','attendance_sheet','proceedings','review_report','final_report','invitation_letter','award_attestation') NOT NULL,
  target_type        ENUM('registration','submission','event','committee','assignment','session','speaker') NOT NULL,
  target_id          INT UNSIGNED NOT NULL,
  event_id           INT UNSIGNED NOT NULL,
  verification_code  CHAR(20) NOT NULL,
  holder_name        VARCHAR(150) NULL,
  stored_name        CHAR(40) NOT NULL,
  created_at         DATETIME NOT NULL,
  UNIQUE KEY uq_doc_code (verification_code),
  UNIQUE KEY uq_doc_target (type, target_type, target_id),
  INDEX idx_doc_event (event_id),
  CONSTRAINT fk_doc_event FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Journal horodaté (validations, décisions, paiements, pointages, modifications programme…)
CREATE TABLE audit_log (
  id           BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  event_id     INT UNSIGNED NULL,
  actor_id     INT UNSIGNED NULL,
  action       VARCHAR(60) NOT NULL,
  target_type  VARCHAR(30) NOT NULL,
  target_id    INT UNSIGNED NULL,
  details      VARCHAR(1000) NULL,
  ip           VARCHAR(45) NULL,
  created_at   DATETIME(3) NOT NULL,
  INDEX idx_audit_event (event_id, created_at),
  INDEX idx_audit_target (target_type, target_id, created_at),
  CONSTRAINT fk_audit_event FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE SET NULL,
  CONSTRAINT fk_audit_actor FOREIGN KEY (actor_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Notifications in-app (doublées par e-mail SMTP, ex. MailHog)
CREATE TABLE notifications (
  id          INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id     INT UNSIGNED NULL,
  email       VARCHAR(190) NOT NULL,
  subject     VARCHAR(200) NOT NULL,
  body        TEXT NOT NULL,
  link        VARCHAR(300) NULL,
  email_sent  TINYINT(1) NOT NULL DEFAULT 0,
  read_at     DATETIME NULL,
  created_at  DATETIME NOT NULL,
  INDEX idx_notif_user (user_id, read_at, created_at),
  CONSTRAINT fk_notif_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Hébergement en résidence universitaire (IN-06, bonus M6)
CREATE TABLE accommodation_offers (
  id               INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  event_id         INT UNSIGNED NOT NULL,
  residence_name   VARCHAR(200) NOT NULL,
  total_places     SMALLINT UNSIGNED NOT NULL,
  price_per_night  DECIMAL(10,2) NOT NULL DEFAULT 0,
  INDEX idx_accommodation_event (event_id),
  CONSTRAINT fk_accommodation_event FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE accommodation_bookings (
  id               INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  offer_id         INT UNSIGNED NOT NULL,
  registration_id  INT UNSIGNED NOT NULL,
  nights           TINYINT UNSIGNED NOT NULL,
  created_at       DATETIME NOT NULL,
  UNIQUE KEY uq_booking_registration (registration_id),
  INDEX idx_booking_offer (offer_id),
  CONSTRAINT fk_booking_offer FOREIGN KEY (offer_id) REFERENCES accommodation_offers(id) ON DELETE CASCADE,
  CONSTRAINT fk_booking_registration FOREIGN KEY (registration_id) REFERENCES registrations(id) ON DELETE CASCADE,
  CONSTRAINT chk_booking_nights CHECK (nights BETWEEN 1 AND 14)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Co-organisateurs et sponsors (Bonus M1/M7)
CREATE TABLE event_partners (
  id                  INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  event_id            INT UNSIGNED NOT NULL,
  name                VARCHAR(200) NOT NULL,
  kind                ENUM('co_organizer','sponsor') NOT NULL DEFAULT 'co_organizer',
  logo_url            VARCHAR(255) NULL,
  website             VARCHAR(300) NULL,
  contribution_amount DECIMAL(12,2) NOT NULL DEFAULT 0,
  created_at          DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_partners_event (event_id),
  CONSTRAINT fk_partners_event FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Questionnaire de satisfaction post-événement (Bonus M6)
CREATE TABLE event_surveys (
  id                INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  event_id          INT UNSIGNED NOT NULL,
  registration_id   INT UNSIGNED NULL,
  overall_rating    TINYINT UNSIGNED NOT NULL,
  org_rating        TINYINT UNSIGNED NOT NULL,
  scientific_rating TINYINT UNSIGNED NOT NULL,
  comment           TEXT NULL,
  created_at        DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_survey_reg (event_id, registration_id),
  INDEX idx_survey_event (event_id),
  CONSTRAINT fk_survey_event FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE,
  CONSTRAINT chk_survey_ratings CHECK (overall_rating BETWEEN 1 AND 5 AND org_rating BETWEEN 1 AND 5 AND scientific_rating BETWEEN 1 AND 5)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Collaborations inter-universitaires & Compétitions étudiantes
CREATE TABLE collaborations (
  id                     INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  kind                   ENUM('university_collab','student_competition','partnership') NOT NULL DEFAULT 'university_collab',
  title                  VARCHAR(250) NOT NULL,
  organization_name      VARCHAR(200) NOT NULL,
  organization_type      ENUM('university','research_lab','enterprise','student_club','other') NOT NULL DEFAULT 'university',
  city_country           VARCHAR(150) NULL,
  contact_name           VARCHAR(150) NOT NULL,
  contact_email          VARCHAR(190) NOT NULL,
  contact_phone          VARCHAR(30) NULL,
  description            TEXT NOT NULL,
  objectives             TEXT NULL,
  proposed_dates         VARCHAR(150) NULL,
  expected_participants  SMALLINT UNSIGNED NULL,
  prizes_or_contribution VARCHAR(400) NULL,
  linked_event_id        INT UNSIGNED NULL,
  status                 ENUM('submitted','approved','rejected') NOT NULL DEFAULT 'submitted',
  review_note            TEXT NULL,
  reviewed_by            INT UNSIGNED NULL,
  reviewed_at            DATETIME NULL,
  created_at             DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_collab_status (status, kind),
  CONSTRAINT fk_collab_event FOREIGN KEY (linked_event_id) REFERENCES events(id) ON DELETE SET NULL,
  CONSTRAINT fk_collab_reviewer FOREIGN KEY (reviewed_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- =====================================================================
--  Extension 1 : Collaborateurs délégués par l'organisateur
-- =====================================================================
CREATE TABLE event_collaborators (
  id              INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  event_id        INT UNSIGNED NOT NULL,
  user_id         INT UNSIGNED NOT NULL,
  collab_role     ENUM('co_organizer','request_coordinator','logistics_coordinator','scientific_secretary') NOT NULL,
  can_edit_event  TINYINT(1) NOT NULL DEFAULT 0,
  can_triage_req  TINYINT(1) NOT NULL DEFAULT 0,
  can_ai_assist   TINYINT(1) NOT NULL DEFAULT 0,
  can_logistics   TINYINT(1) NOT NULL DEFAULT 0,
  invited_by      INT UNSIGNED NOT NULL,
  created_at      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_event_collab (event_id, user_id),
  INDEX idx_collab_user (user_id),
  CONSTRAINT fk_ev_collab_event FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE,
  CONSTRAINT fk_ev_collab_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_ev_collab_inviter FOREIGN KEY (invited_by) REFERENCES users(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- =====================================================================
--  Extensions 2 & 3 : Demandes des participants, tri IA et lots N2/N3
-- =====================================================================
CREATE TABLE request_batches (
  id               INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  event_id         INT UNSIGNED NOT NULL,
  batch_code       VARCHAR(40) NOT NULL,
  title            VARCHAR(200) NOT NULL,
  created_by       INT UNSIGNED NOT NULL,
  ai_summary       TEXT NULL,
  organizer_note   TEXT NULL,
  total_requests   INT UNSIGNED NOT NULL DEFAULT 0,
  total_amount     DECIMAL(12,2) NOT NULL DEFAULT 0,
  status           ENUM('draft','pending_n2','n2_approved','approved','rejected') NOT NULL DEFAULT 'draft',
  n2_decided_by    INT UNSIGNED NULL,
  n2_decision      ENUM('approved','rejected') NULL,
  n2_opinion       TEXT NULL,
  n2_decided_at    DATETIME NULL,
  n3_decided_by    INT UNSIGNED NULL,
  n3_decision      ENUM('approved','rejected') NULL,
  n3_opinion       TEXT NULL,
  n3_budget_code   VARCHAR(40) NULL,
  n3_decided_at    DATETIME NULL,
  created_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_batch_code (batch_code),
  INDEX idx_batch_event_status (event_id, status),
  CONSTRAINT fk_batch_event FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE,
  CONSTRAINT fk_batch_creator FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT fk_batch_n2 FOREIGN KEY (n2_decided_by) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT fk_batch_n3 FOREIGN KEY (n3_decided_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE participant_requests (
  id                     INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  event_id               INT UNSIGNED NOT NULL,
  registration_id        INT UNSIGNED NULL,
  user_id                INT UNSIGNED NULL,
  requester_name         VARCHAR(150) NOT NULL,
  requester_email        VARCHAR(190) NOT NULL,
  institution            VARCHAR(200) NOT NULL,
  participant_category   ENUM('presenter','listener','student') NOT NULL DEFAULT 'listener',
  request_type           ENUM('fee_waiver','accommodation_grant','travel_grant','quota_extension','certificate_rectification') NOT NULL,
  subject                VARCHAR(200) NOT NULL,
  details                TEXT NOT NULL,
  requested_amount       DECIMAL(10,2) NOT NULL DEFAULT 0,
  requires_dean_director TINYINT(1) NOT NULL DEFAULT 1,
  priority_score         TINYINT UNSIGNED NOT NULL DEFAULT 50,
  ai_recommendation      ENUM('approve','escalate_batch','waitlist','reject') NULL,
  ai_confidence          TINYINT UNSIGNED NULL,
  ai_rationale           TEXT NULL,
  ai_analyzed_at         DATETIME NULL,
  status                 ENUM('pending','ai_triaged','in_batch','n2_approved','approved','rejected','waitlisted') NOT NULL DEFAULT 'pending',
  batch_id               INT UNSIGNED NULL,
  resolution_note        TEXT NULL,
  resolved_by            INT UNSIGNED NULL,
  resolved_at            DATETIME NULL,
  created_at             DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at             DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_req_event_status (event_id, status),
  INDEX idx_req_batch (batch_id),
  INDEX idx_req_reg (registration_id),
  CONSTRAINT fk_req_event FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE,
  CONSTRAINT fk_req_reg FOREIGN KEY (registration_id) REFERENCES registrations(id) ON DELETE SET NULL,
  CONSTRAINT fk_req_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT fk_req_batch FOREIGN KEY (batch_id) REFERENCES request_batches(id) ON DELETE SET NULL,
  CONSTRAINT fk_req_resolver FOREIGN KEY (resolved_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- =====================================================================
--  Systèmes externes SIMULÉS (mocks) — R13 salles, BIB, ASJP/CERIST
-- =====================================================================
CREATE TABLE mock_r13_rooms (
  code      VARCHAR(30) PRIMARY KEY,
  name      VARCHAR(150) NOT NULL,
  building  VARCHAR(150) NOT NULL,
  capacity  SMALLINT UNSIGNED NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE mock_r13_reservations (
  id          INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  reference   VARCHAR(40) NOT NULL,
  room_code   VARCHAR(30) NOT NULL,
  start_date  DATE NOT NULL,
  end_date    DATE NOT NULL,
  holder      VARCHAR(200) NOT NULL,
  created_at  DATETIME NOT NULL,
  UNIQUE KEY uq_r13_ref (reference),
  INDEX idx_r13_room_dates (room_code, start_date, end_date),
  CONSTRAINT fk_r13_room FOREIGN KEY (room_code) REFERENCES mock_r13_rooms(code) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE mock_bib_records (
  id           INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  reference    VARCHAR(80) NOT NULL,
  title        VARCHAR(300) NOT NULL,
  metadata     TEXT NOT NULL,
  created_at   DATETIME NOT NULL,
  UNIQUE KEY uq_bib_ref (reference)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE mock_asjp_records (
  id           INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  doi          VARCHAR(80) NOT NULL,
  title        VARCHAR(300) NOT NULL,
  metadata     TEXT NOT NULL,
  created_at   DATETIME NOT NULL,
  UNIQUE KEY uq_asjp_doi (doi)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
