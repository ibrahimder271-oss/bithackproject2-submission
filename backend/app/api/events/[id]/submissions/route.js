import { route, json, clientIp, intParam, notFound, HttpError } from '@/lib/http';
import { requireUser } from '@/lib/auth';
import { canDecide, eventAccess, loadEvent, requireEventAccess } from '@/lib/rbac';
import { chairDashboard, createSubmission } from '@/lib/submissions';
import { config } from '@/lib/config';
import { enforce, MIN } from '@/lib/rateLimit';
import { remindLateReviewers, runAssignment } from '@/lib/review';
import { nowSql } from '@/lib/db';

/** CO-06 — Tableau de bord du président (ou de l'organisateur) */
export const GET = route(async (request, ctx) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const { event, access } = await requireEventAccess(user, intParam(id), ['chair', 'manage']);
  // Tâches automatiques « paresseuses » : assignation à la clôture + relances (en plus du cron)
  if (event.status === 'validated' && !event.assignment_done_at && event.cfp_deadline && event.cfp_deadline < nowSql()) {
    await runAssignment(event.id, null, null);
  }
  if (event.assignment_done_at) await remindLateReviewers(event.id);
  const fresh = await loadEvent(event.id);
  return json({
    ...(await chairDashboard(event.id)),
    can_decide: canDecide(access),
    assignment_done_at: fresh.assignment_done_at,
    cfp_deadline: fresh.cfp_deadline,
    reviewers_per_submission: fresh.reviewers_per_submission,
  });
});

/** CO-02 — Soumission en ligne (multipart : champs + PDF) par tout utilisateur connecté */
export const POST = route(async (request, ctx) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  enforce([{ key: `submit:${user.id}`, limit: 10, windowMs: 60 * MIN }]);
  const event = await loadEvent(intParam(id));
  if (!event || !['validated'].includes(event.status)) throw notFound('Événement introuvable.');
  const len = Number(request.headers.get('content-length') || 0);
  if (len > config().maxUploadBytes + 200 * 1024) throw new HttpError(413, 'Requête trop volumineuse.');
  const form = await request.formData();
  const result = await createSubmission(user, event, form, clientIp(request));
  return json(result, { status: 201 });
});
