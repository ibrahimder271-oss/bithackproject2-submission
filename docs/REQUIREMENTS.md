# Couverture du CDC R6

| Exigence | Où |
|---|---|
| EV-01 proposition, validation temps réel, brouillon | `public/js/app/views-events.js` (eventFormView, auto-save 4 s), `lib/events.js saveEvent` |
| EV-02 N2 puis N3, avis motivé, refus avec motif | `app/api/events/[id]/validate`, `lib/events.js validateEvent` |
| EV-03 comité interne/externe, invitation | `app/api/events/[id]/committee`, `public/invite.html` |
| EV-04 page publique après N3 | `public/event.html`, `app/api/public/events/[slug]` (cache) |
| EV-05 (bonus) salle R13, conflit signalé | `lib/mocks/r13.js`, `/api/rooms`, `/api/mock/r13/*` |
| EV-06 (bonus) programme | `/api/events/[id]/program`, onglet *Programme* |
| CO-01 appel, refus après date limite | `lib/submissions.js createSubmission`, `cfpState` |
| CO-02 soumission + accusé n° | idem, notification + e-mail |
| CO-03 assignation N, charge, conflits | `lib/assignment.js` (testé), `lib/review.js runAssignment`, cron |
| CO-04 double aveugle serveur | `toBlindSubmission`, `toAuthorReviews`, PDF anonymisé |
| CO-05 critères pondérés, note globale | `weightedScore`, `/api/reviews/[id]` |
| CO-06 tableau du président, relances | `chairDashboard`, `/reminders`, cron |
| CO-07 notification + rapport anonymisé | `lib/review.js decide`, `buildReviewReport` |
| CO-08 (bonus) version révisée liée | `/api/submissions/[id]/versions` |
| IN-01 catégories/tarifs | `public/register.html`, tarif calculé serveur |
| IN-02 paiement simulé, échec sans doublon | `lib/registrations.js`, `public/pay.html`, webhook idempotent |
| IN-03 reçu PDF | `buildReceipt` |
| IN-04 badge QR + scan ATS | `buildBadge`, `public/scan.html`, `/api/checkin` |
| IN-05 attestation + vérification publique | `buildAttestation`, `/verify.html`, `/api/public/verify/[code]` |
| IN-06 (bonus) CSV + présents/inscrits | `/api/events/[id]/registrations?format=csv` |
| IN-07 (bonus) hébergement à quota | `bookAccommodation` (verrou FOR UPDATE) |
| PO-01..04 (bonus) actes, BIB, ASJP, rapport final | `lib/postevent.js`, onglet *Clôture et actes* |
| Workflows W1–W4 timeline horodatée | `lib/timeline.js`, `audit_log` |
| Notifications in-app + e-mail | `lib/notify.js` (MailHog) |
| Multilingue FR/EN/AR (RTL) | `public/js/i18n.js` |
| Responsive 360 px, accessibilité | `public/css/style.css`, labels/ARIA, navigation clavier |
| OpenAPI | `scripts/build-openapi.js` → `public/openapi.json`, `/api-docs.html` |
| Schéma BD | `db/schema.sql` |
| **Extension — Collaborateurs** | `backend/lib/collaborators.js`, `rbac.js`, onglet *Collaborateurs* (`eventDetail.js`) |
| **Extension — Copilote IA demandes & avis** | `backend/lib/ai.js`, `/api/events/[id]/ai/triage`, `/ai/validate-assist` |
| **Extension — Lots haute volumétrie N2/N3** | `backend/lib/requests.js`, `request_batches`, onglet *Demandes & IA* (`requestsTriage.js`), `dashboard.js` |
