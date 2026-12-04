/**
 * Timelines des workflows W1 / W2 / W3 / W4 : chaque étape est « done », « current » ou
 * « upcoming », avec l'horodatage de l'action correspondante (journal d'audit).
 */

function firstAt(log, ...actions) {
  const row = log.find((l) => actions.includes(l.action));
  return row ? row.created_at : null;
}
function lastAt(log, ...actions) {
  const rows = log.filter((l) => actions.includes(l.action));
  return rows.length ? rows[rows.length - 1].created_at : null;
}

function finalize(steps) {
  let currentSet = false;
  return steps.map((s) => {
    if (s.done) return { ...s, state: 'done' };
    if (!currentSet && !s.skipped) { currentSet = true; return { ...s, state: 'current' }; }
    return { ...s, state: s.skipped ? 'skipped' : 'upcoming' };
  });
}

/** W1 — Validation de l'événement selon sa portée (RG-02) */
export function eventTimeline(ev, log, circuit = null) {
  const now = new Date().toISOString().slice(0, 19).replace('T', ' ');
  const validated = ['validated', 'closed'].includes(ev.status);
  const stepsList = circuit || (ev.scope === 'local' ? ['N1_N4', 'N2'] : ['N1_N4', 'N2', 'N3']);

  const steps = [
    { key: 'draft', label: 'Proposition rédigée', at: firstAt(log, 'event.created'), done: true },
    {
      key: 'submitted',
      label: 'Proposition et budget soumis (accusé de réception)',
      at: lastAt(log, 'event.submitted'),
      done: ['submitted', 'n1_approved', 'n2_approved', 'validated', 'closed'].includes(ev.status),
    },
  ];

  if (stepsList.includes('N1_N4')) {
    steps.push({
      key: 'n1',
      label: 'Avis du département / laboratoire (N1/N4)',
      at: lastAt(log, 'event.n1_approved', 'event.n4_approved'),
      done: ['n1_approved', 'n2_approved', 'validated', 'closed'].includes(ev.status),
    });
  }
  if (stepsList.includes('N2')) {
    steps.push({
      key: 'n2',
      label: stepsList.includes('N3') ? 'Avis motivé de la faculté (N2)' : 'Validation finale de la faculté (N2) — budget et code budgétaire',
      at: lastAt(log, 'event.n2_approved'),
      done: ['n2_approved', 'validated', 'closed'].includes(ev.status),
    });
  }
  if (stepsList.includes('N3')) {
    steps.push({
      key: 'n3',
      label: 'Validation du rectorat (N3) — budget et code budgétaire',
      at: lastAt(log, 'event.n3_approved'),
      done: validated,
    });
  }

  steps.push(
    { key: 'published', label: 'Page publique publiée', at: ev.published_at, done: validated && !!ev.published_at },
    { key: 'cfp', label: "Ouverture de l'appel à communications", at: ev.cfp_open_date, done: validated && !!ev.cfp_open_date && ev.cfp_open_date <= now },
    { key: 'cfp_closed', label: "Clôture de l'appel et assignation des évaluateurs", at: ev.assignment_done_at || ev.cfp_deadline, done: validated && !!ev.assignment_done_at },
    { key: 'event', label: "Déroulement de l'événement", at: ev.start_date, done: ev.status === 'closed' || (validated && !!ev.end_date && ev.end_date < now.slice(0, 10)) },
    { key: 'closed', label: 'Clôture (attestations, actes, rapport final)', at: ev.closed_at, done: ev.status === 'closed' },
  );

  if (ev.status === 'returned') {
    const at = lastAt(log, 'event.n1_rejected', 'event.n4_rejected', 'event.n2_rejected', 'event.n3_rejected');
    steps.splice(2, 0, { key: 'returned', label: `Dossier renvoyé à l'organisateur : ${ev.return_reason || ''}`, at, done: false, alert: true });
    steps[1].done = false;
  }
  return finalize(steps);
}

/** W2 — Cycle d'une soumission */
export function submissionTimeline(sub, log, { assignedCount, completedCount }) {
  const decided = !!sub.decision;
  const steps = [
    { key: 'submitted', label: `Soumission n° ${sub.number} reçue (accusé de réception)`, at: sub.created_at, done: true },
    { key: 'assigned', label: 'Évaluateurs assignés', at: firstAt(log, 'submission.assigned'), done: assignedCount > 0 },
    { key: 'reviewed', label: `Évaluations (${completedCount}/${assignedCount || '—'})`, at: lastAt(log, 'review.completed'),
      done: assignedCount > 0 && completedCount >= assignedCount },
    { key: 'decision', label: 'Décision du président du comité', at: sub.decided_at, done: decided },
  ];
  if (sub.decision === 'minor_revision' || sub.status === 'revised') {
    steps.push({ key: 'revised', label: 'Dépôt de la version révisée', at: lastAt(log, 'submission.revised'), done: sub.status === 'revised' });
  }
  if (sub.decision === 'accepted') {
    steps.push({ key: 'final', label: 'Dépôt de la version finale (actes)', at: lastAt(log, 'submission.final'), done: !!sub.has_final });
  }
  return finalize(steps);
}

/** W3 — Inscription et participation */
export function registrationTimeline(reg, log, { attestation }) {
  return finalize([
    { key: 'registered', label: 'Inscription enregistrée', at: reg.created_at, done: true },
    { key: 'paid', label: 'Paiement confirmé et reçu émis', at: reg.paid_at, done: reg.status === 'paid' },
    { key: 'badge', label: reg.attendance_mode === 'online' ? 'Lien personnel de session disponible' : 'Badge nominatif disponible', at: reg.paid_at, done: reg.status === 'paid' },
    { key: 'present', label: reg.attendance_mode === 'online' ? 'Connexion en ligne enregistrée' : "Badge scanné à l'entrée", at: reg.checked_in_at, done: !!reg.present },
    { key: 'attestation', label: 'Attestation de participation délivrée', at: attestation?.created_at || null, done: !!attestation },
  ].map((s) => ({ ...s, at: s.at || (s.key === 'registered' ? firstAt(log, 'registration.created') : s.at) })));
}

/** W4 — Clôture et post-événement (bonus M7) */
export function closureTimeline(ev, log, counts = {}) {
  const accepted = Number(counts.accepted || 0);
  const finals = Number(counts.final_versions || 0);
  const finalsReady = (accepted > 0 && finals >= accepted) || !!ev.proceedings_doc_id;
  return finalize([
    { key: 'closed', label: 'Événement clôturé et attestations délivrées', at: ev.closed_at || lastAt(log, 'event.closed'), done: ev.status === 'closed' },
    { key: 'final_versions', label: `Dépôt des versions finales (${finals}/${accepted || '—'})`, at: lastAt(log, 'submission.final'), done: finalsReady },
    { key: 'proceedings', label: "Livre d'actes (PDF avec sommaire) généré", at: lastAt(log, 'event.proceedings_generated'), done: !!ev.proceedings_doc_id },
    { key: 'bib_asjp', label: 'Actes archivés dans BIB et transmis à ASJP', at: lastAt(log, 'event.asjp_indexed', 'event.bib_archived'), done: !!ev.bib_reference && !!ev.asjp_doi },
    { key: 'final_report', label: 'Rapport final produit et envoyé à N2 et N3', at: lastAt(log, 'event.final_report'), done: !!ev.final_report_doc_id },
  ]);
}
