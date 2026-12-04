import { Buffer } from 'node:buffer';
import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { PDFDocument, PDFName } from 'pdf-lib';
import { config } from './config.js';
import { badRequest, HttpError } from './errors.js';

/**
 * Stockage des fichiers HORS du dossier public/frontend :
 *  - type limité au PDF (extension + type MIME + signature binaire « %PDF- ») ;
 *  - taille limitée (MAX_UPLOAD_MB) ;
 *  - renommage systématique en UUID (le nom fourni n'est jamais utilisé sur disque) ;
 *  - accès uniquement via URL signée HMAC et temporaire (SIGNED_URL_TTL_SECONDS).
 */

const cwd = process.cwd();
const ROOT = existsSync(path.join(cwd, 'storage'))
  ? path.join(cwd, 'storage')
  : path.join(cwd, 'backend', 'storage');
export const UPLOAD_DIR = path.join(ROOT, 'uploads');
export const GENERATED_DIR = path.join(ROOT, 'generated');
export const COVER_DIR = path.join(ROOT, 'covers');
const SAFE_NAME = /^[a-f0-9-]{36}(\.anon)?\.pdf$/;
const SAFE_COVER = /^[a-f0-9-]{36}\.(png|jpg|webp)$/;

export async function ensureDirs() {
  await mkdir(UPLOAD_DIR, { recursive: true });
  await mkdir(GENERATED_DIR, { recursive: true });
  await mkdir(COVER_DIR, { recursive: true });
}

/** Valide un File (FormData) et renvoie son contenu */
export async function readPdfUpload(file) {
  if (!file || typeof file === 'string' || typeof file.arrayBuffer !== 'function') {
    throw badRequest('Le fichier PDF est obligatoire.');
  }
  const max = config().maxUploadBytes;
  if (file.size > max) throw new HttpError(413, `Fichier trop volumineux (max ${Math.round(max / 1048576)} Mo).`);
  if (file.size < 100) throw badRequest('Fichier vide ou corrompu.');
  const name = String(file.name || '');
  if (!/\.pdf$/i.test(name)) throw badRequest('Seuls les fichiers .pdf sont acceptés.');
  if (file.type && file.type !== 'application/pdf') throw badRequest('Type de fichier non autorisé (PDF uniquement).');
  const buf = Buffer.from(await file.arrayBuffer());
  if (buf.subarray(0, 5).toString('latin1') !== '%PDF-') throw badRequest("Le contenu du fichier n'est pas un PDF valide.");
  let pageCount;
  try {
    const doc = await PDFDocument.load(buf, { ignoreEncryption: false, updateMetadata: false });
    pageCount = doc.getPageCount();
  } catch {
    throw badRequest('PDF illisible, chiffré ou corrompu.');
  }
  const originalName = name.replace(/[^\p{L}\p{N} ._()-]/gu, '_').slice(0, 200) || 'document.pdf';
  return { buf, originalName, pageCount, size: buf.length, sha256: createHash('sha256').update(buf).digest('hex') };
}

/**
 * Enregistre le PDF sous un nom aléatoire + une copie « anonymisée » pour les évaluateurs :
 * les métadonnées (Author, Creator, Producer, Title, Subject, Keywords) sont effacées
 * (double aveugle, CO-04).
 */
export async function storeSubmissionPdf(buf) {
  await ensureDirs();
  const id = randomUUID();
  const storedName = `${id}.pdf`;
  const anonName = `${id}.anon.pdf`;
  await writeFile(path.join(UPLOAD_DIR, storedName), buf, { mode: 0o640 });
  const doc = await PDFDocument.load(buf, { updateMetadata: false });
  doc.setAuthor('');
  doc.setCreator('');
  doc.setProducer('');
  doc.setTitle('');
  doc.setSubject('');
  doc.setKeywords([]);
  doc.catalog.delete(PDFName.of('Metadata')); // flux XMP (peut contenir dc:creator)
  const anon = await doc.save({ useObjectStreams: true });
  await writeFile(path.join(UPLOAD_DIR, anonName), anon, { mode: 0o640 });
  return { storedName, anonName };
}

export async function storeGenerated(buf) {
  await ensureDirs();
  const storedName = `${randomUUID()}.pdf`;
  await writeFile(path.join(GENERATED_DIR, storedName), buf, { mode: 0o640 });
  return storedName;
}

export async function readStored(dir, name) {
  if (!SAFE_NAME.test(name)) throw badRequest('Nom de fichier invalide.'); // anti path traversal
  return readFile(path.join(dir === 'generated' ? GENERATED_DIR : UPLOAD_DIR, name));
}

function detectImageExt(buf) {
  if (buf.length < 12) return null;
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4E && buf[3] === 0x47) return 'png';
  if (buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF) return 'jpg';
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return 'webp';
  return null;
}

export async function storeCoverUpload(file) {
  if (!file || typeof file === 'string' || typeof file.arrayBuffer !== 'function') {
    throw badRequest('Le fichier image est obligatoire.');
  }
  const max = 3 * 1024 * 1024;
  if (file.size > max) throw new HttpError(413, 'Image trop volumineuse (max 3 Mo).');
  if (file.size < 100) throw badRequest('Image vide ou corrompue.');
  const buf = Buffer.from(await file.arrayBuffer());
  const ext = detectImageExt(buf);
  if (!ext) throw badRequest('Format image non supporté (PNG, JPG ou WEBP uniquement).');
  await ensureDirs();
  const fileName = `${randomUUID()}.${ext}`;
  await writeFile(path.join(COVER_DIR, fileName), buf, { mode: 0o640 });
  return `/api/public/covers/${fileName}`;
}

export async function readCoverFile(fileName) {
  if (!SAFE_COVER.test(String(fileName || ''))) throw badRequest('Image invalide.');
  const buf = await readFile(path.join(COVER_DIR, fileName));
  const ext = fileName.split('.').pop();
  const mime = ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg';
  return { buf, mime };
}

// ---------------- URL signées temporaires ----------------
function sign(payload) {
  return createHmac('sha256', config().fileUrlSecret).update(payload).digest('base64url');
}

/** kind: 'sub' (fichier de soumission) | 'doc' (document généré) ; variant: 'orig' | 'anon' */
export function signedUrl(kind, idValue, variant = 'orig') {
  const exp = Math.floor(Date.now() / 1000) + config().signedUrlTtl;
  const payload = `${kind}:${idValue}:${variant}:${exp}`;
  const sig = sign(payload);
  return `/api/files/${kind}/${idValue}?v=${variant}&exp=${exp}&sig=${sig}`;
}

export function verifySignedUrl(kind, idValue, variant, exp, sig) {
  if (!/^\d{10}$/.test(String(exp)) || typeof sig !== 'string' || sig.length > 100) return false;
  if (Number(exp) < Math.floor(Date.now() / 1000)) return false;
  const expected = Buffer.from(sign(`${kind}:${idValue}:${variant}:${exp}`));
  const given = Buffer.from(sig);
  return expected.length === given.length && timingSafeEqual(expected, given);
}
