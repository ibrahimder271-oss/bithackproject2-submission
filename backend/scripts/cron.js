/**
 * Planificateur local : appelle POST /api/cron/run toutes les 5 minutes
 * (assignation à la clôture de l'appel, relances automatiques, expiration des paiements).
 * En production, préférez une tâche cron système / systemd timer appelant la même URL.
 *   npm run cron
 */
import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
dotenv.config({ path: path.join(root, '.env'), quiet: true });
dotenv.config({ quiet: true });
const url = `${(process.env.APP_URL || 'http://localhost:3000').replace(/\/$/, '')}/api/cron/run`;
const everyMs = Number(process.env.CRON_INTERVAL_MS || 5 * 60 * 1000);

async function tick() {
  try {
    const res = await fetch(url, { method: 'POST', headers: { 'X-Cron-Secret': process.env.CRON_SECRET || '' } });
    const body = await res.json().catch(() => ({}));
    console.log(`[cron ${new Date().toISOString()}] ${res.status}`, JSON.stringify(body));
  } catch (err) {
    console.error(`[cron ${new Date().toISOString()}] échec : ${err.message}`);
  }
}

console.log(`Cron R6 : ${url} toutes les ${Math.round(everyMs / 1000)} s`);
await tick();
setInterval(tick, everyMs);
