# PUI R6 — Manifestations scientifiques

Plateforme complète (MVP M1–M5 + bonus M6–M7) : proposition d'événement → validation N2/N3 → page publique →
appel à communications en double aveugle → inscriptions + paiement simulé → badges/attestations à QR Code → actes, BIB, ASJP, rapport final.

**Stack** : front HTML/CSS/JS vanilla (`frontend/`), back Node.js + Next.js 15 (route handlers `backend/app/api/`, serveur unifié des fichiers `frontend/` via `backend/app/[[...path]]/route.js`), MySQL/MariaDB.

## Structure du projet
- `backend/` : API Next.js (`app/api/`), logique métier (`lib/`), base MySQL (`db/`), scripts (`scripts/`), stockage privé (`storage/`), tests (`tests/`), configuration (`next.config.mjs`, `middleware.js`, `docker-compose.yml`, `.env.example`, `package.json`).
- `frontend/` : pages HTML (`*.html`), feuille de styles (`css/`), scripts client (`js/`), icône (`favicon.svg`) et spécification OpenAPI (`openapi.json`).
- `docs/` : documentation du projet (`REQUIREMENTS.md`, `SECURITY.md`).

## Installation (XAMPP ou MySQL 8)
```bash
npm run install:backend         # ou: cd backend && npm install
cp backend/.env.example backend/.env   # puis remplacer CHAQUE secret (voir commande dans le fichier)
DB_ADMIN_PASSWORD='mot_de_passe_root' npm run db:init   # schéma + compte r6_app restreint
npm run db:seed                 # données de démo (npm run db:seed -- --reset pour réinitialiser)
npm run build && npm start      # http://localhost:3000   (ou: npm run dev)
npm run cron                    # (autre terminal) assignation auto, relances, expiration paiements
```
PowerShell : `$env:DB_ADMIN_PASSWORD='...'; npm run db:init`. E-mails : MailHog (`docker compose -f backend/docker-compose.yml up -d mailhog`, http://localhost:8025).
Docker MySQL : `MYSQL_ROOT_PASSWORD=... docker compose -f backend/docker-compose.yml up -d` puis `DB_APP_HOST='172.%' DB_ADMIN_PASSWORD=... npm run db:init`.

Tests : `npm test` (unitaires) · `npm run test:e2e` (scénario de démo complet, serveur lancé, base fraîchement seedée).
API : `/api-docs.html` et `frontend/openapi.json`.

## Comptes de démo (mot de passe `Demo@2026!`)
| Rôle | E-mail |
|---|---|
| Directeur de labo N4 (scénario) | directeur.lri@univ-annaba.dz |
| Organisatrice A2 / présidente CNIA | organisateur@univ-annaba.dz |
| Doyen N2 | doyen.ft@univ-annaba.dz |
| Rectorat N3 | rectorat@univ-annaba.dz |
| Évaluatrice externe | evaluateur@univ-lyon1.fr |
| Auteur externe | auteur@usthb.dz |
| ATS A3 (badges) | ats@univ-annaba.dz |
| Département N1 (lecture) | chef.dept.info@univ-annaba.dz |
| Étudiant A1 | etudiant@univ-annaba.dz |

## Scénario de démo (7 min)
1. N4 : *Proposer un événement* (journée d'étude) → brouillon auto-sauvegardé → *Soumettre*.
2. N2 : onglet *Avis N2* → favorable. N3 : *Validation N3* (budget + code) → page publique en ligne.
3. N4 : onglet *Comité* (président + évaluateurs, dont externe invité).
4. Auteur externe : page publique → *Soumettre une communication*.
5. N4 : *Soumissions* → *Démo : clôturer l'appel et assigner* (2 évaluateurs, aucun de l'USTHB).
6. Évaluateurs : *Mes évaluations* (aucun nom d'auteur) → notation pondérée. Président : *Accepter*.
7. Participant : *S'inscrire* → paiement refusé → relance → payé (reçu + badge, rejeu webhook sans doublon).
8. ATS : `/scan.html` (caméra ou code). N4 : *Clôture et actes* → attestation → vérification sur `/verify.html`.
Données riches : conférence CNIA 2027 (appel ouvert, 12 soumissions, 30 inscrits) et JECS 2026 (terminée, pour M7).

## Hypothèses
- Paiement SATIM/CIB/Dahabia, R13, BIB, ASJP : simulés (mocks REST, clé `X-Api-Key`).
- `DEMO_MODE=true` autorise la clôture anticipée de l'appel et de l'événement (mettre `false` en production).
- bcrypt via `bcryptjs` (même algorithme, sans compilation native — fonctionne sous Windows/XAMPP).
- Stack « plus légère » acceptée par le CDC : JS + MySQL au lieu de TS + PostgreSQL ; API documentée en OpenAPI.

Voir `docs/SECURITY.md` et `docs/REQUIREMENTS.md`.
