import mysql from 'mysql2/promise';
import { config } from './config.js';

/**
 * Pool MySQL unique. TOUTES les requêtes passent par des requêtes préparées
 * (pool.execute + placeholders « ? ») : aucune concaténation de valeurs dans le SQL.
 */

function createPool() {
  const { db } = config();
  return mysql.createPool({
    host: db.host,
    port: db.port,
    user: db.user,
    password: db.password,
    database: db.database,
    waitForConnections: true,
    connectionLimit: 10,
    maxIdle: 10,
    idleTimeout: 60000,
    queueLimit: 0,
    charset: 'utf8mb4',
    dateStrings: true, // DATE → 'YYYY-MM-DD', DATETIME → 'YYYY-MM-DD HH:MM:SS' (UTC), sans conversion de fuseau
    decimalNumbers: true,
    multipleStatements: false, // interdit l'empilement de requêtes (défense en profondeur contre l'injection)
  });
}

export function pool() {
  if (!globalThis.__r6Pool) globalThis.__r6Pool = createPool();
  return globalThis.__r6Pool;
}

// mysql2 refuse undefined dans les paramètres : on le traduit en NULL
const norm = (params) => params.map((p) => (p === undefined ? null : p));

/** SELECT → tableau de lignes */
export async function query(sql, params = [], conn = null) {
  const [rows] = await (conn || pool()).execute(sql, norm(params));
  return rows;
}

/** SELECT → première ligne ou null */
export async function one(sql, params = [], conn = null) {
  const rows = await query(sql, params, conn);
  return rows[0] ?? null;
}

/** INSERT/UPDATE/DELETE → ResultSetHeader (insertId, affectedRows) */
export async function exec(sql, params = [], conn = null) {
  const [res] = await (conn || pool()).execute(sql, norm(params));
  return res;
}

/** Exécute fn(conn) dans une transaction ; rollback automatique en cas d'erreur. */
export async function tx(fn) {
  const conn = await pool().getConnection();
  try {
    await conn.beginTransaction();
    const result = await fn(conn);
    await conn.commit();
    return result;
  } catch (err) {
    try { await conn.rollback(); } catch { /* ignoré */ }
    throw err;
  } finally {
    conn.release();
  }
}

/** Génère « ?, ?, ? » pour une clause IN paramétrée */
export function placeholders(list) {
  if (!list.length) throw new Error('placeholders() : liste vide');
  return list.map(() => '?').join(', ');
}

/** Date JS → 'YYYY-MM-DD HH:MM:SS' (UTC) pour les colonnes DATETIME */
export function toSqlDateTime(date) {
  const d = date instanceof Date ? date : new Date(date);
  return d.toISOString().slice(0, 19).replace('T', ' ');
}

export function nowSql() {
  return toSqlDateTime(new Date());
}

/** 'YYYY-MM-DD HH:MM:SS' (UTC) → Date */
export function fromSqlDateTime(s) {
  if (!s) return null;
  return new Date(String(s).replace(' ', 'T') + 'Z');
}
