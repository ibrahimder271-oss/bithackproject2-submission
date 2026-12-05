import { route, json, clientIp, intParam } from '@/lib/http';
import { requireUser } from '@/lib/auth';
import { requireEventAccess } from '@/lib/rbac';
import { issueSpeakerInvitationLetter } from '@/lib/postevent';
import { signedUrl } from '@/lib/storage';

/** PR-05 (Bonus) — Lettre d'invitation officielle PDF pour visa (avec cachet du Recteur) */
export const POST = route(async (request, ctx) => {
  const user = await requireUser();
  const { id, speakerId } = await ctx.params;
  const { event } = await requireEventAccess(user, intParam(id), ['manage', 'chair']);
  const doc = await issueSpeakerInvitationLetter(event, intParam(speakerId), user, clientIp(request));
  return json({ document_id: doc.id, verification_code: doc.verification_code, url: signedUrl('doc', doc.id) }, { status: 201 });
});
