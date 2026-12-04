import { route, json, readJson, clientIp, intParam, badRequest } from '@/lib/http';
import { requireUser } from '@/lib/auth';
import { requireEventAccess } from '@/lib/rbac';
import { generateEditions } from '@/lib/postevent';
import { signedUrl } from '@/lib/storage';
import { DOC_LABELS } from '@/lib/labels';

const ALLOWED = ['program_pdf', 'abstracts_book', 'participants_list', 'attendance_sheet'];

/** M6 (D-01, D-02, D-04) — Génération des éditions PDF de l'événement */
export const POST = route(async (request, ctx) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const { event } = await requireEventAccess(user, intParam(id), ['manage', 'chair', 'logistics']);
  const body = await readJson(request, 1024);
  if (!ALLOWED.includes(body.kind)) throw badRequest("Type d'édition invalide.");
  const doc = await generateEditions(event, body.kind, user, clientIp(request));
  return json({
    id: doc.id,
    type: doc.type,
    label: DOC_LABELS[doc.type],
    verification_code: doc.verification_code,
    url: signedUrl('doc', doc.id),
  });
});
