import { exec, nowSql, one } from '../db.js';
import { randomCode } from '../tokens.js';

export async function archive({ title, year, editors, papers, isbnPrefix = '978-9931' }) {
  const reference = `BIB-UBMA-${year}-${randomCode(6)}`;
  const isbn = `${isbnPrefix}-${String(Math.floor(Math.random() * 90000) + 10000)}-${Math.floor(Math.random() * 9)}`;
  const citation = `${editors.join(', ')} (éd.). ${title}. Actes. Annaba : Université Badji Mokhtar, ${year}. ISBN ${isbn}.`;
  const metadata = { title, year, editors, papers, isbn, citation };
  await exec(
    'INSERT INTO mock_bib_records (reference, title, metadata, created_at) VALUES (?, ?, ?, ?)',
    [reference, title.slice(0, 300), JSON.stringify(metadata), nowSql()],
  );
  return { reference, isbn, citation, catalogUrl: `/api/mock/bib/records/${reference}` };
}

export async function getRecord(reference) {
  const row = await one('SELECT reference, title, metadata, created_at FROM mock_bib_records WHERE reference = ?', [reference]);
  if (!row) return null;
  return { ...row, metadata: JSON.parse(row.metadata) };
}
