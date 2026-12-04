# Sécurité — checklist

| Exigence | Implémentation |
|---|---|
| bcrypt | `lib/auth.js` (coût 12), comparaison à temps constant y compris pour un e-mail inconnu |
| Session courte / cookie sûr | JWT HS256 120 min dans cookie `httpOnly`, `SameSite=Strict`, `Secure` en HTTPS ; `token_version` invalide les JWT à la déconnexion |
| Rôles vérifiés côté serveur | `lib/rbac.js` (matrice CDC), rôle relu en base à chaque requête ; rôles évaluateur/auteur par événement |
| Rate limit login/signup | `lib/rateLimit.js` : échecs comptés par IP + compte, verrouillage 15 min après 5 échecs ; signup 5/h/IP |
| Requêtes préparées | `lib/db.js` : `execute()` + `?` partout, `multipleStatements:false` ; colonnes dynamiques issues de listes blanches |
| Compte MySQL restreint | `db/create-app-user.sql` : `r6_app` SELECT/INSERT/UPDATE/DELETE uniquement ; `DB_USER=root` refusé au démarrage |
| Validation serveur | zod (`lib/validation.js`), objets stricts, balises HTML et caractères de contrôle supprimés |
| XSS / CSP | Front sans `innerHTML` (DOM + `textContent`), CSP `script-src 'self'` sans inline ; échappement HTML des e-mails |
| Uploads | PDF seulement (extension, MIME, signature `%PDF-`, parse pdf-lib), 10 Mo, renommage UUID, stockage hors `public/`, URL signées HMAC temporaires, copie anonymisée sans métadonnées |
| HTTPS | middleware : redirection 308 en production ; HSTS + `upgrade-insecure-requests` si `APP_URL` en https ; config refuse un APP_URL http en prod |
| En-têtes (équiv. helmet) | `next.config.mjs` : CSP, nosniff, X-Frame-Options DENY, Referrer-Policy, Permissions-Policy, COOP/CORP, `poweredByHeader:false` |
| CORS | `middleware.js` : uniquement `ALLOWED_ORIGINS` + `APP_URL` ; POST/PUT/DELETE d'une autre origine → 403 (anti-CSRF) |
| .env hors Git | `.gitignore` ; `.env.example` fourni ; secrets par défaut refusés en production |
| Pas de stack trace | `lib/http.js` : 500 générique + `requestId`, détail uniquement dans les logs serveur |
| Paiement | aucune donnée de carte ; webhook HMAC + idempotence (UNIQUE) + verrous `FOR UPDATE` |

## XAMPP : mot de passe root et port 3306
1. phpMyAdmin → *Comptes utilisateurs* → `root` (localhost, 127.0.0.1, ::1) → *Modifier les privilèges* → *Changer le mot de passe*.
   Ou en console : `mysql -u root` puis `ALTER USER 'root'@'localhost' IDENTIFIED BY 'MotDePasseFort!';` (idem pour `127.0.0.1` et `::1`).
2. Mettre à jour `xampp/phpMyAdmin/config.inc.php` (`$cfg['Servers'][$i]['auth_type'] = 'cookie';`).
3. Ne jamais exposer 3306 : dans `my.ini` mettre `bind-address=127.0.0.1`, et ne pas ouvrir 3306 dans le pare-feu ni sur la box/routeur.
4. L'application utilise uniquement `r6_app` (jamais root) ; le mot de passe root ne sert qu'à `npm run db:init` et n'est pas stocké.
