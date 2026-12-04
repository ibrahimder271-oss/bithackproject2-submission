import { NextResponse } from 'next/server';
import { route, notFound } from '@/lib/http';
import { readCoverFile } from '@/lib/storage';

/** Lecture publique des images de couverture téléversées (vérifiées par UUID + magic bytes) */
export const GET = route(async (_request, ctx) => {
  const { file } = await ctx.params;
  let data;
  try {
    data = await readCoverFile(file);
  } catch {
    throw notFound('Image introuvable.');
  }
  return new NextResponse(data.buf, {
    headers: {
      'Content-Type': data.mime,
      'Cache-Control': 'public, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff',
    },
  });
});
