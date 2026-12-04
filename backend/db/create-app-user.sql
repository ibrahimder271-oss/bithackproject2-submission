-- =====================================================================
--  Compte MySQL DÉDIÉ à l'application (principe du moindre privilège)
--  À exécuter UNE FOIS en tant que root (ou via `npm run db:init`,
--  qui remplace automatiquement le mot de passe par DB_PASSWORD du .env).
--
--  L'application n'a besoin que du DML : pas de DROP / ALTER / GRANT /
--  FILE / SUPER. Le compte n'est accessible que depuis localhost.
--  Remplacez __APP_DB_PASSWORD__ par un mot de passe long et aléatoire
--  (ex. : node -e "console.log(require('crypto').randomBytes(24).toString('base64url'))").
-- =====================================================================

CREATE USER IF NOT EXISTS 'r6_app'@'localhost' IDENTIFIED BY '__APP_DB_PASSWORD__';
CREATE USER IF NOT EXISTS 'r6_app'@'127.0.0.1' IDENTIFIED BY '__APP_DB_PASSWORD__';

-- Si le compte existait déjà, on resynchronise son mot de passe
ALTER USER 'r6_app'@'localhost' IDENTIFIED BY '__APP_DB_PASSWORD__';
ALTER USER 'r6_app'@'127.0.0.1' IDENTIFIED BY '__APP_DB_PASSWORD__';

-- Aucun droit global
REVOKE ALL PRIVILEGES, GRANT OPTION FROM 'r6_app'@'localhost';
REVOKE ALL PRIVILEGES, GRANT OPTION FROM 'r6_app'@'127.0.0.1';

-- Uniquement lecture/écriture des données de la base r6_manifestations
GRANT SELECT, INSERT, UPDATE, DELETE ON r6_manifestations.* TO 'r6_app'@'localhost';
GRANT SELECT, INSERT, UPDATE, DELETE ON r6_manifestations.* TO 'r6_app'@'127.0.0.1';

FLUSH PRIVILEGES;
