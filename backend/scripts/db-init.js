/**
 * Initialise la base : exécute db/schema.sql puis crée le compte applicatif restreint
 * (db/create-app-user.sql) avec le mot de passe DB_PASSWORD du .env.
 *
 * Les identifiants ADMIN ne sont JAMAIS stockés dans .env : passez-les le temps de la commande.
 *   Linux/macOS : DB_ADMIN_USER=root DB_ADMIN_PASSWORD='***' npm run db:init
 *   PowerShell  : $env:DB_ADMIN_PASSWORD='***'; npm run db:init
 * Sans DB_ADMIN_PASSWORD, le mot de passe est demandé de façon interactive.
 */
import dotenv from 'dotenv';
import mysql from 'mysql2/promise';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
dotenv.config({ path: path.join(root, '.env'), quiet: true });
dotenv.config({ quiet: true });

function ask(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => {
    rl.stdoutMuted = true;
    rl._writeToOutput = (s) => { if (!rl.stdoutMuted || s.includes(question)) rl.output.write(s); };
    rl.question(question, (answer) => { rl.close(); process.stdout.write('\n'); resolve(answer); });
  });
}

function splitSql(sql) {
  return sql
    .split('\n').filter((l) => !l.trim().startsWith('--')).join('\n')
    .split(/;\s*(?:\r?\n|$)/).map((s) => s.trim()).filter(Boolean);
}

async function main() {
  const appPassword = process.env.DB_PASSWORD;
  if (!appPassword || appPassword.length < 12 || /change_me/.test(appPassword)) {
    throw new Error('Définissez dans .env un DB_PASSWORD fort (12+ caractères) pour le compte r6_app.');
  }
  if ((process.env.DB_NAME || 'r6_manifestations') !== 'r6_manifestations') {
    throw new Error('schema.sql crée la base « r6_manifestations » : gardez DB_NAME=r6_manifestations.');
  }
  const adminUser = process.env.DB_ADMIN_USER || 'root';
  const adminPassword = process.env.DB_ADMIN_PASSWORD ?? await ask(`Mot de passe MySQL de « ${adminUser} » : `);

  const conn = await mysql.createConnection({
    host: process.env.DB_HOST || '127.0.0.1',
    port: Number(process.env.DB_PORT || 3306),
    user: adminUser,
    password: adminPassword,
    multipleStatements: false,
  });
  try {
    const schema = await readFile(path.join(root, 'db', 'schema.sql'), 'utf8');
    for (const stmt of splitSql(schema)) await conn.query(stmt);
    console.log('✔ Schéma créé (base r6_manifestations).');

    const userSql = await readFile(path.join(root, 'db', 'create-app-user.sql'), 'utf8');
    for (const stmt of splitSql(userSql)) {
      const count = (stmt.match(/'__APP_DB_PASSWORD__'/g) || []).length;
      // Mot de passe passé en paramètre (échappé par le client), jamais concaténé
      await conn.query(stmt.replace(/'__APP_DB_PASSWORD__'/g, '?'), Array(count).fill(appPassword));
    }
    // MySQL dans Docker : les connexions arrivent du réseau du conteneur (ex. 172.%), pas de localhost
    const extraHost = process.env.DB_APP_HOST;
    if (extraHost) {
      if (!/^[0-9.%]{1,20}$/.test(extraHost)) throw new Error('DB_APP_HOST invalide (ex. : 172.%)');
      await conn.query('CREATE USER IF NOT EXISTS ?@? IDENTIFIED BY ?', ['r6_app', extraHost, appPassword]);
      await conn.query('ALTER USER ?@? IDENTIFIED BY ?', ['r6_app', extraHost, appPassword]);
      await conn.query('GRANT SELECT, INSERT, UPDATE, DELETE ON r6_manifestations.* TO ?@?', ['r6_app', extraHost]);
    }
    console.log('✔ Compte applicatif r6_app créé (SELECT, INSERT, UPDATE, DELETE sur r6_manifestations uniquement).');
  } finally {
    await conn.end();
  }
  console.log('\nÉtape suivante : npm run db:seed');
}

main().catch((err) => {
  console.error('✖ Échec de l’initialisation :', err.message);
  process.exit(1);
});
