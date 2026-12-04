import { NextResponse } from 'next/server';
import { route, intParam, forbidden, notFound, badRequest } from '@/lib/http';
import { one } from '@/lib/db';
import { readStored, verifySignedUrl } from '@/lib/storage';

/**
 * Téléchargement d'un PDF par URL SIGNÉE ET TEMPORAIRE (HMAC + expiration).
 * kind = sub (fichier de soumission ; variante orig | anon) ou doc (document généré).
 */
export const GET = route(async (request, ctx) => {
  const { kind, id } = await ctx.params;
  if (!['sub', 'doc'].includes(kind)) throw notFound();
  const fileId = intParam(id);
  const sp = request.nextUrl.searchParams;
  const variant = sp.get('v') || 'orig';
  if (!['orig', 'anon'].includes(variant)) throw badRequest();
  if (!verifySignedUrl(kind, fileId, variant, sp.get('exp'), sp.get('sig'))) {
    throw forbidden('Lien expiré ou invalide. Rechargez la page pour obtenir un nouveau lien.');
  }
  let buf;
  let filename;
  if (kind === 'sub') {
    const f = await one(
      `SELECT f.stored_name, f.anon_name, f.version, s.number FROM submission_files f JOIN submissions s ON s.id = f.submission_id WHERE f.id = ?`,
      [fileId],
    );
    if (!f) throw notFound();
    buf = await readStored('uploads', variant === 'anon' ? f.anon_name : f.stored_name);
    filename = `${f.number}-v${f.version}${variant === 'anon' ? '-anonyme' : ''}.pdf`;
  } else {
    const d = await one('SELECT stored_name, type, verification_code FROM generated_documents WHERE id = ?', [fileId]);
    if (!d) throw notFound();
    buf = await readStored('generated', d.stored_name);
    filename = `${d.type}-${d.verification_code}.pdf`;
  }
  return new NextResponse(buf, {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `inline; filename="${filename}"`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
});
