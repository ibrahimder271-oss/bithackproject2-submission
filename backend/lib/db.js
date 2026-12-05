import mysql from 'mysql2/promise';
import { config } from './config.js';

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
    dateStrings: true,
    decimalNumbers: true,
    multipleStatements: false,
  });
}

export function pool() {
  if (!globalThis.__r6Pool) globalThis.__r6Pool = createPool();
  return globalThis.__r6Pool;
}

const norm = (params) => params.map((p) => (p === undefined ? null : p));

export async function query(sql, params = [], conn = null) {
  const [rows] = await (conn || pool()).execute(sql, norm(params));
  return rows;
}

export async function one(sql, params = [], conn = null) {
  const rows = await query(sql, params, conn);
  return rows[0] ?? null;
}

export async function exec(sql, params = [], conn = null) {
  const [res] = await (conn || pool()).execute(sql, norm(params));
  return res;
}

export async function tx(fn) {
  const conn = await pool().getConnection();
  try {
    await conn.beginTransaction();
    const result = await fn(conn);
    await conn.commit();
    return result;
  } catch (err) {
    try { await conn.rollback(); } catch (rollbackErr) { void rollbackErr; }
    throw err;
  } finally {
    conn.release();
  }
}

export function placeholders(list) {
  if (!list.length) throw new Error('placeholders() : liste vide');
  return list.map(() => '?').join(', ');
}

export function toSqlDateTime(date) {
  const d = date instanceof Date ? date : new Date(date);
  return d.toISOString().slice(0, 19).replace('T', ' ');
}

export function nowSql() {
  return toSqlDateTime(new Date());
}

export function fromSqlDateTime(s) {
  if (!s) return null;
  return new Date(String(s).replace(' ', 'T') + 'Z');
}
