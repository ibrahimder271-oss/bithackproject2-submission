import { exec, nowSql, one } from '../db.js';
import { randomCode } from '../tokens.js';

/**
 * MOCK de la plateforme ASJP / CERIST — PO-03 : indexation des actes et attribution de DOI.
 */
export async function index({ volumeTitle, year, papers }) {
  const prefix = '10.48xxx/asjp';
  const volumeDoi = `${prefix}.${year}.${randomCode(6).toLowerCase()}`;
  await exec(
    'INSERT INTO mock_asjp_records (doi, title, metadata, created_at) VALUES (?, ?, ?, ?)',
    [volumeDoi, volumeTitle.slice(0, 300), JSON.stringify({ type: 'proceedings', year, count: papers.length }), nowSql()],
  );
  const paperDois = [];
  for (const [i, p] of papers.entries()) {
    const doi = `${volumeDoi}.${String(i + 1).padStart(3, '0')}`;
    await exec(
      'INSERT INTO mock_asjp_records (doi, title, metadata, created_at) VALUES (?, ?, ?, ?)',
      [doi, p.title.slice(0, 300), JSON.stringify({ type: 'paper', number: p.number, authors: p.authors, keywords: p.keywords }), nowSql()],
    );
    paperDois.push({ number: p.number, doi });
  }
  return { volumeDoi, paperDois, status: 'indexed' };
}

export async function getRecord(doi) {
  const row = await one('SELECT doi, title, metadata, created_at FROM mock_asjp_records WHERE doi = ?', [doi]);
  if (!row) return null;
  return { ...row, metadata: JSON.parse(row.metadata) };
}
