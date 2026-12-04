import { setImmediate } from 'node:timers';
import nodemailer from 'nodemailer';
import { config } from './config.js';
import { exec, nowSql, query } from './db.js';

let transporter = null;
function mailer() {
  const { smtp } = config();
  if (!smtp.host) return null;
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: smtp.host,
      port: smtp.port,
      secure: smtp.port === 465,
      ignoreTLS: smtp.port === 1025, // MailHog (test local) ne parle pas TLS
      connectionTimeout: 4000,
      greetingTimeout: 4000,
      socketTimeout: 6000,
    });
  }
  return transporter;
}

export function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** Envoi d'e-mail best effort : une panne SMTP ne bloque jamais l'action métier */
export async function sendEmail(to, subject, text, link, attachments = []) {
  const t = mailer();
  if (!t) return false;
  const url = link ? (link.startsWith('http') ? link : `${config().appUrl}${link}`) : null;
  const html = `<div style="font-family:Arial,sans-serif;font-size:14px;color:#1b2430">
      <p>${escapeHtml(text).replace(/\n/g, '<br>')}</p>
      ${url ? `<p><a href="${escapeHtml(url)}">${escapeHtml(url)}</a></p>` : ''}
      <hr><p style="color:#667">Plateforme PUI — R6 Manifestations scientifiques</p></div>`;
  try {
    await t.sendMail({ from: config().smtp.from, to, subject, text: url ? `${text}\n\n${url}` : text, html, attachments });
    return true;
  } catch (err) {
    console.error(`[mail] échec d'envoi à ${to} : ${err.message}`);
    return false;
  }
}

/**
 * Notification in-app (si userId) + e-mail.
 * L'e-mail est envoyé après la réponse (non bloquant) pour garder l'API rapide.
 */
export async function notify({ userId = null, email, subject, body, link = null, attachments = [] }, conn = null) {
  const res = await exec(
    `INSERT INTO notifications (user_id, email, subject, body, link, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
    [userId, email, subject.slice(0, 200), body, link, nowSql()],
    conn,
  );
  const id = res.insertId;
  setImmediate(async () => {
    const sent = await sendEmail(email, subject, body, link, attachments);
    if (sent) {
      try { await exec('UPDATE notifications SET email_sent = 1 WHERE id = ?', [id]); } catch { /* ignoré */ }
    }
  });
  return id;
}

export async function notifyUser(userId, subject, body, link = null, conn = null) {
  const rows = await query('SELECT email FROM users WHERE id = ?', [userId], conn);
  if (!rows.length) return null;
  return notify({ userId, email: rows[0].email, subject, body, link }, conn);
}
