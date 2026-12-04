import process from 'node:process';

/**
 * Configuration centralisée, lue depuis les variables d'environnement (.env).
 * Refuse de démarrer en production avec des secrets absents, trop courts ou par défaut.
 */

function required(name, { minLength = 0 } = {}) {
  const value = process.env[name];
  if (!value) throw new Error(`Variable d'environnement manquante : ${name}`);
  if (value.length < minLength) throw new Error(`${name} doit contenir au moins ${minLength} caractères`);
  if (process.env.NODE_ENV === 'production' && /change_me/i.test(value)) {
    throw new Error(`${name} contient encore une valeur par défaut : générez un secret aléatoire`);
  }
  return value;
}

function int(name, fallback) {
  const n = Number.parseInt(process.env[name] ?? '', 10);
  return Number.isFinite(n) ? n : fallback;
}

let cached = null;

export function config() {
  if (cached) return cached;
  cached = {
    isProd: process.env.NODE_ENV === 'production',
    appUrl: (process.env.APP_URL || 'http://localhost:3000').replace(/\/$/, ''),
    trustProxy: process.env.TRUST_PROXY === 'true',
    demoMode: process.env.DEMO_MODE === 'true',
    db: {
      host: process.env.DB_HOST || '127.0.0.1',
      port: int('DB_PORT', 3306),
      database: process.env.DB_NAME || 'r6_manifestations',
      user: required('DB_USER'),
      password: process.env.DB_PASSWORD || '',
    },
    jwtSecret: required('JWT_SECRET', { minLength: 32 }),
    fileUrlSecret: required('FILE_URL_SECRET', { minLength: 32 }),
    webhookSecret: required('PAYMENT_WEBHOOK_SECRET', { minLength: 32 }),
    cronSecret: required('CRON_SECRET', { minLength: 32 }),
    mockApiKey: required('MOCK_API_KEY', { minLength: 16 }),
    sessionTtlMinutes: int('SESSION_TTL_MINUTES', 120),
    signedUrlTtl: int('SIGNED_URL_TTL_SECONDS', 600),
    maxUploadBytes: int('MAX_UPLOAD_MB', 10) * 1024 * 1024,
    smtp: {
      host: process.env.SMTP_HOST || '',
      port: int('SMTP_PORT', 1025),
      from: process.env.SMTP_FROM || 'Plateforme R6 <no-reply@localhost>',
    },
  };
  const local = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(cached.appUrl);
  cached.https = cached.appUrl.startsWith('https://');
  if (cached.isProd && !cached.https && !local) {
    throw new Error('En production, APP_URL doit être en https:// (HTTPS obligatoire).');
  }
  if (cached.db.user === 'root') {
    throw new Error("DB_USER=root est interdit : utilisez le compte dédié r6_app (voir db/create-app-user.sql)");
  }
  return cached;
}
