import { api, formatDateTime, formatMoney } from '../api.js';
import { t, tl } from '../i18n.js';
import { icon } from '../icons.js';
import { esc, formatErrorAlert, qs, qsa, toast } from '../ui.js';

function statusChip(status) {
  const tone = status === 'approved'
    ? 'ok'
    : status === 'rejected'
      ? 'danger'
      : status === 'n2_approved' || status === 'ai_triaged'
        ? 'info'
        : 'warn';
  return `<span class="chip ${tone}">${esc(tl('reqStatus', status))}</span>`;
}

function batchChip(status) {
  const tone = status === 'approved'
    ? 'ok'
    : status === 'rejected'
      ? 'danger'
      : status === 'n2_approved'
        ? 'info'
        : 'warn';
  return `<span class="chip ${tone}">${esc(tl('batchStatus', status))}</span>`;
}

function recChip(rec) {
  if (!rec) return '';
  const tone = rec === 'approve' ? 'ok' : rec === 'escalate_batch' ? 'info' : rec === 'rejected' || rec === 'reject' ? 'danger' : 'warn';
  return `<span class="chip ${tone}">${esc(tl('aiRec', rec))}</span>`;
}

export async function renderRequestsTab(target, eventId, session, onChanged = null) {
  let filter = 'open';
  const selectedIds = new Set();

  const load = async () => {
    try {
      const data = await api(`/api/events/${eventId}/requests`);
      const { requests = [], batches = [], counts = {}, access = {} } = data;
      const canTriage = !!(access.requestsTriage || access.manage);
      const canAi = !!(access.aiTriage || canTriage);
      const canN2 = !!access.batchValidateN2;
      const canN3 = !!access.batchValidateN3;

      const filtered = requests.filter((r) => {
        if (filter === 'open') return ['pending', 'ai_triaged', 'waitlisted'].includes(r.status);
        if (filter === 'n2n3') return r.requires_dean_director && ['pending', 'ai_triaged', 'waitlisted'].includes(r.status);
        if (filter === 'direct') return !r.requires_dean_director && ['pending', 'ai_triaged'].includes(r.status);
        return true;
      });

      const selectableOpen = filtered.filter((r) => ['pending', 'ai_triaged', 'waitlisted'].includes(r.status));
      const allOpenSelected = selectableOpen.length > 0 && selectableOpen.every((r) => selectedIds.has(r.id));

      const aiCardHtml = canAi ? `
        <section class="card ai-copilot-card stack-sm">
          <div class="row between">
            <div>
              <div class="row">
                <span class="chip brand">IA</span>
                <h2 class="mb-0">${esc(t('req_ai_title'))}</h2>
              </div>
              <p class="small muted mb-0">${esc(t('req_sub'))}</p>
            </div>
            <div class="row">
              <button type="button" id="ai-scan-btn" class="btn navy sm">${esc(t('req_ai_scan'))}</button>
              ${canTriage ? `<button type="button" id="ai-apply-btn" class="btn secondary sm">${esc(t('req_ai_apply'))}</button>` : ''}
              ${canTriage ? `<button type="button" id="ai-autobatch-btn" class="btn sm">${esc(t('req_ai_autobatch'))}</button>` : ''}
            </div>
          </div>
          <div id="ai-triage-msg"></div>
        </section>` : '';

      const batchCardsHtml = batches.map((b) => {
        const bItems = requests.filter((r) => r.batch_id === b.id);
        const canActN2 = canN2 && b.status === 'pending_n2';
        const canActN3 = canN3 && b.status === 'n2_approved';
        const canAct = canActN2 || canActN3;

        return `
          <div class="card-soft stack-sm batch-card" data-bid="${b.id}">
            <div class="row between">
              <div>
                <div class="row">
                  <span class="chip mono">${esc(b.batch_code)}</span>
                  ${batchChip(b.status)}
                  <span class="chip">${b.total_requests} dem. · <strong class="mono">${esc(formatMoney(b.total_amount))}</strong></span>
                </div>
                <h3 class="mt-1 mb-0">${esc(b.title)}</h3>
                <div class="small muted">${esc(b.created_by_name)} · ${esc(formatDateTime(b.created_at))}</div>
              </div>
            </div>
            ${b.ai_summary ? `<div class="alert info small mb-0"><strong>Synthèse IA :</strong> ${esc(b.ai_summary)}</div>` : ''}
            ${b.organizer_note ? `<p class="small muted mb-0"><strong>Note :</strong> ${esc(b.organizer_note)}</p>` : ''}
            ${b.n2_opinion ? `<div class="small"><strong>Doyen (N2 — ${esc(b.n2_name || '')}) :</strong> ${esc(b.n2_opinion)} <span class="mono muted">(${esc(formatDateTime(b.n2_decided_at))})</span></div>` : ''}
            ${b.n3_opinion ? `<div class="small"><strong>Directeur / Rectorat (N3 — ${esc(b.n3_name || '')}) :</strong> ${esc(b.n3_opinion)} ${b.n3_budget_code ? `<span class="chip ok mono">${esc(b.n3_budget_code)}</span>` : ''}</div>` : ''}

            ${bItems.length ? `
              <details class="small">
                <summary class="cursor-pointer"><strong>${bItems.length} demande(s) incluse(s) dans ce lot</strong></summary>
                ${canAct ? `<p class="muted mt-1 mb-0">${esc(t('req_exclude_hint'))}</p>` : ''}
                <div class="table-wrap mt-1">
                  <table>
                    <thead><tr>${canAct ? '<th>Excl.</th>' : ''}<th>Participant</th><th>Type & Objet</th><th>Montant</th><th>Score IA</th></tr></thead>
                    <tbody>
                      ${bItems.map((it) => `<tr>
                        ${canAct ? `<td><input type="checkbox" class="excl-item" value="${it.id}" aria-label="Exclure"></td>` : ''}
                        <td><strong>${esc(it.requester_name)}</strong><div class="muted">${esc(it.institution)}</div></td>
                        <td><strong>${esc(tl('reqType', it.request_type))}</strong><div>${esc(it.subject)}</div></td>
                        <td class="mono">${esc(formatMoney(it.requested_amount))}</td>
                        <td class="mono">${it.priority_score}/100</td>
                      </tr>`).join('')}
                    </tbody>
                  </table>
                </div>
              </details>` : ''}

            ${canAct ? `
              <form class="batch-val-form card stack-sm mt-1" data-bid="${b.id}" data-level="${canActN3 ? 'N3' : 'N2'}">
                <h4 class="mb-0">${esc(canActN3 ? t('req_n3_sign') : t('req_n2_sign'))}</h4>
                <div class="form-grid">
                  <div class="field${canActN3 ? '' : ' field-full'}">
                    <label>${esc(t('evd_val_opinion'))}</label>
                    <input type="text" name="opinion" required minlength="6" value="${esc(canActN3 ? 'Validation budgétaire groupée approuvée.' : 'Avis favorable de la faculté pour ce lot.')}">
                  </div>
                  ${canActN3 ? `
                    <div class="field">
                      <label>${esc(t('evd_val_code_label'))}</label>
                      <input type="text" name="budget_code" class="mono" placeholder="2027-R6-0142" value="2027-R6-0142">
                    </div>` : ''}
                </div>
                <div class="batch-val-err"></div>
                <div class="row end">
                  <button type="submit" class="btn danger sm" data-dec="rejected">${esc(t('req_reject_batch'))}</button>
                  <button type="submit" class="btn secondary sm" data-dec="approved">${esc(t('req_approve_batch'))}</button>
                </div>
              </form>` : ''}
          </div>`;
      }).join('');

      target.innerHTML = `<div class="stack">
        <div class="grid-4">
          <div class="card metric-card"><div><div class="small muted">Demandes en attente</div><div class="metric-val">${(counts.pending || 0) + (counts.ai_triaged || 0)}</div></div><div class="metric-icon amber">${icon('doc', 'icon-lg')}</div></div>
          <div class="card metric-card"><div><div class="small muted">Requiert Doyen + Directeur</div><div class="metric-val">${counts.requires_n2_n3_open || 0}</div></div><div class="metric-icon red">${icon('users', 'icon-lg')}</div></div>
          <div class="card metric-card"><div><div class="small muted">En lots N2 / N3</div><div class="metric-val">${counts.in_batch || 0}</div></div><div class="metric-icon blue">${icon('check', 'icon-lg')}</div></div>
          <div class="card metric-card"><div><div class="small muted">Enveloppe sollicitée</div><div class="metric-val mono">${esc(formatMoney(counts.total_requested_amount || 0))}</div></div></div>
        </div>

        ${aiCardHtml}

        <section class="card stack-sm">
          <div class="row between">
            <h2 class="mb-0">${esc(t('req_batches_title'))}</h2>
            <span class="chip">${batches.length}</span>
          </div>
          ${batchCardsHtml || `<p class="muted small mb-0">${esc(t('req_batches_empty'))}</p>`}
        </section>

        <section class="card stack-sm">
          <div class="row between">
            <h2 class="mb-0">${esc(t('req_title'))} (${filtered.length})</h2>
            <div class="row">
              <button type="button" class="btn ${filter === 'open' ? '' : 'outline'} sm req-filter" data-f="open">${esc(t('req_filter_open'))}</button>
              <button type="button" class="btn ${filter === 'n2n3' ? '' : 'outline'} sm req-filter" data-f="n2n3">${esc(t('req_filter_n2n3'))}</button>
              <button type="button" class="btn ${filter === 'direct' ? '' : 'outline'} sm req-filter" data-f="direct">${esc(t('req_filter_direct'))}</button>
              <button type="button" class="btn ${filter === 'all' ? '' : 'outline'} sm req-filter" data-f="all">${esc(t('req_filter_all'))}</button>
              ${canTriage ? `<button type="button" id="open-batch-create" class="btn navy sm" ${selectedIds.size ? '' : 'disabled'}>${esc(t('req_batch_selected', { n: selectedIds.size }))}</button>` : ''}
            </div>
          </div>

          <div id="batch-create-host"></div>

          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  ${canTriage ? `<th><input type="checkbox" id="sel-all-reqs" ${allOpenSelected ? 'checked' : ''} aria-label="Tout sélectionner"></th>` : ''}
                  <th>Participant</th>
                  <th>Demande & Justification</th>
                  <th>Circuit & Montant</th>
                  <th>Analyse IA</th>
                  <th>Statut</th>
                  ${canTriage ? '<th class="text-right">Action</th>' : ''}
                </tr>
              </thead>
              <tbody>
                ${filtered.map((r) => {
                  const isOpen = ['pending', 'ai_triaged', 'waitlisted'].includes(r.status);
                  return `<tr>
                    ${canTriage ? `<td>${isOpen ? `<input type="checkbox" class="req-pick" value="${r.id}" ${selectedIds.has(r.id) ? 'checked' : ''}>` : ''}</td>` : ''}
                    <td>
                      <strong>${esc(r.requester_name)}</strong>
                      <div class="small muted">${esc(r.institution)}</div>
                      <span class="chip">${esc(tl('category', r.participant_category))}</span>
                    </td>
                    <td>
                      <strong>${esc(r.subject)}</strong>
                      <div class="small muted">${esc(tl('reqType', r.request_type))}</div>
                      <div class="small">${esc(r.details)}</div>
                    </td>
                    <td>
                      <div class="mono"><strong>${esc(formatMoney(r.requested_amount))}</strong></div>
                      <span class="chip ${r.requires_dean_director ? 'brand' : 'ok'}">${esc(r.requires_dean_director ? t('req_n2n3_badge') : t('req_direct_badge'))}</span>
                    </td>
                    <td class="small">
                      ${r.ai_recommendation ? `${recChip(r.ai_recommendation)} <span class="mono">${r.priority_score}/100</span><div class="muted mt-1">${esc(r.ai_rationale || '')}</div>` : `<span class="muted">Non scorée (${r.priority_score})</span>`}
                    </td>
                    <td>
                      ${statusChip(r.status)}
                      ${r.batch_code ? `<div class="mono small muted mt-1">${esc(r.batch_code)}</div>` : ''}
                      ${r.resolution_note ? `<div class="small muted mt-1">${esc(r.resolution_note)}</div>` : ''}
                    </td>
                    ${canTriage ? `
                      <td class="text-right">
                        ${isOpen ? `<div class="row end">
                          ${!r.requires_dean_director ? `<button type="button" class="btn secondary sm req-dec" data-rid="${r.id}" data-dec="approved">${esc(t('req_approve_direct'))}</button>` : ''}
                          <button type="button" class="btn outline sm req-dec" data-rid="${r.id}" data-dec="waitlisted">${esc(t('req_waitlist'))}</button>
                          <button type="button" class="btn danger sm req-dec" data-rid="${r.id}" data-dec="rejected">${esc(t('req_reject'))}</button>
                        </div>` : `<span class="muted small">${esc(r.resolved_by_name || '')}</span>`}
                      </td>` : ''}
                  </tr>`;
                }).join('') || `<tr><td colspan="7" class="muted">Aucune demande dans cette vue.</td></tr>`}
              </tbody>
            </table>
          </div>
        </section>
      </div>`;

      qsa('.req-filter', target).forEach((btn) => {
        btn.addEventListener('click', () => {
          filter = btn.dataset.f;
          load();
        });
      });

      const syncBatchBtn = () => {
        const btn = qs('#open-batch-create', target);
        if (btn) {
          btn.disabled = selectedIds.size === 0;
          btn.textContent = t('req_batch_selected', { n: selectedIds.size });
        }
      };

      const selAll = qs('#sel-all-reqs', target);
      if (selAll) {
        selAll.addEventListener('change', () => {
          for (const r of selectableOpen) {
            if (selAll.checked) selectedIds.add(r.id);
            else selectedIds.delete(r.id);
          }
          qsa('.req-pick', target).forEach((cb) => { cb.checked = selAll.checked; });
          syncBatchBtn();
        });
      }

      qsa('.req-pick', target).forEach((cb) => {
        cb.addEventListener('change', () => {
          const id = Number(cb.value);
          if (cb.checked) selectedIds.add(id);
          else selectedIds.delete(id);
          syncBatchBtn();
        });
      });

      const runAiAction = async (applyDirect, btn) => {
        btn.disabled = true;
        try {
          const out = await api(`/api/events/${eventId}/ai/triage`, {
            method: 'POST',
            body: { apply_direct: applyDirect },
          });
          toast(`${t('op_saved')} (${out.analyzed} analysée(s), ${out.direct_resolved} résolue(s) directement)`, 'ok');
          await load();
        } catch (err) {
          qs('#ai-triage-msg', target).innerHTML = formatErrorAlert(err);
          btn.disabled = false;
        }
      };

      const scanBtn = qs('#ai-scan-btn', target);
      if (scanBtn) scanBtn.addEventListener('click', () => runAiAction(false, scanBtn));
      const applyBtn = qs('#ai-apply-btn', target);
      if (applyBtn) applyBtn.addEventListener('click', () => runAiAction(true, applyBtn));

      const autoBatchBtn = qs('#ai-autobatch-btn', target);
      if (autoBatchBtn) {
        autoBatchBtn.addEventListener('click', async () => {
          autoBatchBtn.disabled = true;
          try {
            const out = await api(`/api/events/${eventId}/batches`, {
              method: 'POST',
              body: {
                title: `Lot IA haute priorité — ${new Date().toISOString().slice(0, 10)}`,
                organizer_note: 'Regroupement automatique par IA des demandes prioritaires requérant avis N2 (Doyen) et N3 (Directeur/Rectorat).',
                auto_select_ai: true,
                submit_to_dean: true,
              },
            });
            toast(`${out.batch_code} transmis au Doyen (N2) (${out.total_requests} demande(s))`, 'ok');
            selectedIds.clear();
            await load();
            if (onChanged) await onChanged();
          } catch (err) {
            qs('#ai-triage-msg', target).innerHTML = formatErrorAlert(err);
            autoBatchBtn.disabled = false;
          }
        });
      }

      const openBatchBtn = qs('#open-batch-create', target);
      if (openBatchBtn) {
        openBatchBtn.addEventListener('click', () => {
          const host = qs('#batch-create-host', target);
          host.innerHTML = `<form id="manual-batch-form" class="card-soft stack-sm">
            <h3 class="mb-0">${esc(t('req_batch_modal_title'))}</h3>
            <div class="form-grid">
              <div class="field">
                <label>${esc(t('req_batch_name_label'))}</label>
                <input name="title" type="text" required minlength="4" value="Lot d'approbation n° ${batches.length + 1} (${selectedIds.size} demandes)">
              </div>
              <div class="field">
                <label>${esc(t('req_batch_note_label'))}</label>
                <input name="organizer_note" type="text" value="Transmission groupée pour signature Doyen (N2) puis Directeur/Rectorat (N3).">
              </div>
            </div>
            <div id="batch-form-err"></div>
            <div class="row end">
              <button type="button" id="cancel-batch-btn" class="btn outline sm">${esc(t('cancel'))}</button>
              <button type="submit" class="btn sm">${esc(t('req_batch_submit'))}</button>
            </div>
          </form>`;
          qs('#cancel-batch-btn', host).addEventListener('click', () => { host.innerHTML = ''; });
          qs('#manual-batch-form', host).addEventListener('submit', async (e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            try {
              const out = await api(`/api/events/${eventId}/batches`, {
                method: 'POST',
                body: {
                  title: fd.get('title'),
                  organizer_note: fd.get('organizer_note') || null,
                  request_ids: Array.from(selectedIds),
                  submit_to_dean: true,
                },
              });
              selectedIds.clear();
              toast(`${out.batch_code} transmis au Doyen (N2)`, 'ok');
              await load();
              if (onChanged) await onChanged();
            } catch (err) {
              qs('#batch-form-err', host).innerHTML = formatErrorAlert(err);
            }
          });
        });
      }

      qsa('.req-dec', target).forEach((btn) => {
        btn.addEventListener('click', async () => {
          btn.disabled = true;
          try {
            await api(`/api/events/${eventId}/requests/${btn.dataset.rid}/decision`, {
              method: 'POST',
              body: { decision: btn.dataset.dec },
            });
            toast(t('op_saved'), 'ok');
            await load();
          } catch (err) {
            toast(err.message, 'danger');
            btn.disabled = false;
          }
        });
      });

      qsa('.batch-val-form', target).forEach((form) => {
        let chosenDec = 'approved';
        qsa('button[type="submit"]', form).forEach((b) => {
          b.addEventListener('click', () => { chosenDec = b.dataset.dec; });
        });
        form.addEventListener('submit', async (e) => {
          e.preventDefault();
          const card = form.closest('.batch-card');
          const excludeIds = qsa('.excl-item:checked', card).map((cb) => Number(cb.value));
          const fd = new FormData(form);
          try {
            const out = await api(`/api/events/${eventId}/batches/${form.dataset.bid}/validate`, {
              method: 'POST',
              body: {
                decision: chosenDec,
                opinion: fd.get('opinion'),
                ...(fd.get('budget_code') ? { budget_code: fd.get('budget_code') } : {}),
                exclude_request_ids: excludeIds,
              },
            });
            toast(`${t('op_saved')} (${out.processed} demande(s))`, 'ok');
            await load();
            if (onChanged) await onChanged();
          } catch (err) {
            qs('.batch-val-err', form).innerHTML = formatErrorAlert(err);
          }
        });
      });
    } catch (err) {
      target.innerHTML = formatErrorAlert(err);
    }
  };

  await load();
}
