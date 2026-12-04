import { api } from '../api.js';
import { t, tl } from '../i18n.js';
import { icon } from '../icons.js';
import { esc, formatErrorAlert, qs, qsa, submissionStatusChip, toast } from '../ui.js';

export function renderDecisionFormHtml(sub, { titlePrefix = null, showCancel = false } = {}) {
  const heading = titlePrefix || t('ch_decide_title');
  const prefFmt = sub?.preferred_format || 'oral';
  return `<form id="decide-form" class="card stack-sm">
    <div class="row between">
      <h2 class="mb-0">${esc(heading)}${sub?.number ? ` — ${esc(sub.number)}` : ''}</h2>
      ${showCancel ? `<button type="button" id="close-decide-btn" class="btn outline sm">${esc(t('cancel'))}</button>` : ''}
    </div>
    ${sub?.title ? `<p class="small muted mb-0">${esc(sub.title)}${sub.average_score != null ? ` (<strong class="mono">${esc(sub.average_score)}/10</strong>)` : ''}${sub.divergence ? ' · <span class="chip danger">Divergence</span>' : ''}</p>` : ''}
    <div class="grid-3">
      <div class="field">
        <label for="dec-choice">${esc(t('ch_decision_label'))}</label>
        <select id="dec-choice" name="decision">
          <option value="accepted">${esc(tl('decision', 'accepted'))}</option>
          <option value="minor_revision">${esc(tl('decision', 'minor_revision'))}</option>
          <option value="rejected">${esc(tl('decision', 'rejected'))}</option>
        </select>
      </div>
      <div class="field">
        <label for="dec-fmt">Format retenu (si accepté)</label>
        <select id="dec-fmt" name="accepted_format">
          <option value="oral" ${prefFmt === 'oral' ? 'selected' : ''}>Oral</option>
          <option value="poster" ${prefFmt === 'poster' ? 'selected' : ''}>Poster</option>
        </select>
      </div>
      <div class="field">
        <label for="dec-comment">${esc(t('ch_comment_opt'))}</label>
        <input id="dec-comment" name="comment" type="text">
      </div>
    </div>
    <div id="dec-error"></div>
    <div class="row end"><button type="submit" class="btn">${esc(t('ch_decide_submit'))}</button></div>
  </form>`;
}

export function bindDecisionForm(root, subId, onDone) {
  const decForm = qs('#decide-form', root);
  if (!decForm) return;
  decForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(decForm);
    const decision = fd.get('decision');
    try {
      await api(`/api/submissions/${subId}/decision`, {
        method: 'POST',
        body: {
          decision,
          ...(decision === 'accepted' ? { accepted_format: fd.get('accepted_format') } : {}),
          comment: fd.get('comment') || null,
        },
      });
      toast(t('op_saved'), 'ok');
      if (onDone) await onDone();
    } catch (err) {
      qs('#dec-error', root).innerHTML = formatErrorAlert(err);
    }
  });
}

export async function renderChairTab(target, eventId, session) {
  let selectedSubId = null;

  const load = async () => {
    try {
      const dash = await api(`/api/events/${eventId}/submissions`);
      const prog = dash.progress || { total: 0, completed: 0, percent: 0 };
      const subs = dash.submissions || [];
      const revs = dash.reviewers || [];
      const activeSub = selectedSubId ? subs.find((s) => s.id === selectedSubId) : null;

      target.innerHTML = `<div class="stack">
        <div class="row between">
          <p class="small muted mb-0">${esc(t('ch_req_note', { n: subs.length, k: dash.reviewers_per_submission }))}</p>
          <div class="row">
            <button type="button" id="rg08-btn" class="btn outline sm">Vérifier inscriptions (RG-08)</button>
            <button type="button" id="remind-btn" class="btn outline sm">${esc(t('ch_remind'))}</button>
            <button type="button" id="assign-btn" class="btn ${dash.assignment_done_at ? 'outline' : ''} sm">${esc(dash.assignment_done_at ? t('ch_assign_more') : t('ch_assign'))}</button>
          </div>
        </div>

        <div id="chair-msg"></div>

        <div class="grid-3">
          <div class="card stack-sm">
            <div class="row between">
              <span class="small muted">${esc(t('ch_progress'))}</span>
              <strong class="mono">${prog.completed} / ${prog.total} (${prog.percent}%)</strong>
            </div>
            <div class="progress-track"><div class="progress-fill" data-pct="${prog.percent}"></div></div>
          </div>
          <div class="card metric-card">
            <div><div class="small muted">${esc(t('ch_subs_count'))}</div><div class="metric-val">${subs.length}</div></div>
            <div class="metric-icon red">${icon('doc', 'icon-lg')}</div>
          </div>
          <div class="card metric-card">
            <div><div class="small muted">${esc(t('ch_revs_count'))}</div><div class="metric-val">${revs.length}</div></div>
            <div class="metric-icon blue">${icon('users', 'icon-lg')}</div>
          </div>
        </div>

        <div class="card stack-sm">
          <h2 class="mb-0">${esc(t('ch_subs_title'))}</h2>
          <div class="table-wrap">
            <table>
              <thead><tr><th>N°</th><th>${esc(t('title'))}</th><th>${esc(t('reviewer_label'))}</th><th>${esc(t('ch_avg_score'))}</th><th>${esc(t('status'))}</th><th class="text-right">${esc(t('actions'))}</th></tr></thead>
              <tbody>
                ${subs.map((s) => `<tr>
                  <td class="mono">${esc(s.number)}</td>
                  <td>
                    <strong>${esc(s.title)}</strong>
                    <div class="small muted">
                      ${esc(s.theme)} · ${esc(s.authors || '')} (${esc(s.affiliations || '')})
                      · <span class="mono">${esc((s.language || 'fr').toUpperCase())} / ${esc(s.accepted_format || s.preferred_format || 'oral')}</span>
                      ${s.similarity_score != null ? ` · <span class="chip ${Number(s.similarity_score) >= 15 ? 'warn' : ''}">Sim. ${esc(s.similarity_score)}%</span>` : ''}
                    </div>
                  </td>
                  <td class="small">
                    ${(s.reviewers || []).map((r) => `<div>${esc(r.name)} <span class="muted">(${esc(r.affiliation || '')})</span> — ${r.status === 'completed' ? `<strong class="mono">${esc(r.score)}/10</strong>` : `<span class="chip warn">${esc(t('pending_short'))}</span>`}</div>`).join('') || `<span class="muted">${esc(t('ch_unassigned'))}</span>`}
                    ${s.late > 0 ? `<div class="mt-1"><span class="chip danger">${esc(t('ch_late', { n: s.late }))}</span></div>` : ''}
                  </td>
                  <td class="mono">
                    ${s.average_score != null ? `<strong>${esc(s.average_score)}/10</strong>` : esc(t('none'))}
                    ${s.divergence ? `<div class="mt-1"><span class="chip danger">Divergence (${esc(s.divergence_spread)})</span></div>` : ''}
                  </td>
                  <td>${submissionStatusChip(s.status)}</td>
                  <td class="text-right">
                    <div class="row end">
                      <a href="#/submissions/${s.id}" class="btn outline sm">${esc(t('ch_view_btn'))}</a>
                      ${dash.can_decide && !['accepted', 'rejected', 'submitted', 'minor_revision', 'withdrawn'].includes(s.status)
                        ? `<button type="button" class="btn sm decide-open-btn" data-sid="${s.id}">${esc(t('ch_decide_btn'))}</button>` : ''}
                    </div>
                  </td>
                </tr>`).join('') || `<tr><td colspan="6" class="muted">${esc(t('ch_subs_empty'))}</td></tr>`}
              </tbody>
            </table>
          </div>
        </div>

        ${revs.length ? `
          <div class="card stack-sm">
            <h2 class="mb-0">${esc(t('ch_revs_load'))}</h2>
            <div class="table-wrap">
              <table>
                <thead><tr><th>${esc(t('reviewer_label'))}</th><th>${esc(t('institution'))}</th><th>${esc(t('ch_subs_count'))}</th><th>${esc(t('ch_progress'))}</th></tr></thead>
                <tbody>
                  ${revs.map((r) => `<tr>
                    <td><strong>${esc(r.name)}</strong></td>
                    <td class="small muted">${esc(r.affiliation || t('none'))}</td>
                    <td class="mono">${r.assigned}</td>
                    <td class="mono">${r.done} / ${r.assigned}</td>
                  </tr>`).join('')}
                </tbody>
              </table>
            </div>
          </div>` : ''}

        ${activeSub ? renderDecisionFormHtml(activeSub, { showCancel: true }) : ''}
      </div>`;

      const fill = target.querySelector('.progress-fill');
      if (fill) fill.style.width = `${Math.min(100, Number(fill.dataset.pct || 0))}%`;

      qs('#assign-btn', target).addEventListener('click', async () => {
        const btn = qs('#assign-btn', target);
        btn.disabled = true;
        try {
          const out = await api(`/api/events/${eventId}/assign`, {
            method: 'POST',
            body: session.demo_mode ? { close_now: true } : {},
          });
          toast(`${t('op_saved')} (${out.assigned})`, 'ok');
          await load();
        } catch (err) {
          qs('#chair-msg', target).innerHTML = formatErrorAlert(err);
          btn.disabled = false;
        }
      });

      qs('#remind-btn', target).addEventListener('click', async () => {
        try {
          const out = await api(`/api/events/${eventId}/reminders`, { method: 'POST', body: {} });
          toast(`${t('op_saved')} (${out.reminded})`, 'ok');
        } catch (err) {
          qs('#chair-msg', target).innerHTML = formatErrorAlert(err);
        }
      });

      qs('#rg08-btn', target).addEventListener('click', async () => {
        try {
          const out = await api(`/api/events/${eventId}/enforce-rg08`, {
            method: 'POST',
            body: session.demo_mode ? { force: true } : {},
          });
          toast(`RG-08 : ${out.withdrawn} retirée(s), ${out.reminded} rappel(s)`, 'ok');
          await load();
        } catch (err) {
          qs('#chair-msg', target).innerHTML = formatErrorAlert(err);
        }
      });

      qsa('.decide-open-btn', target).forEach((b) => {
        b.addEventListener('click', () => {
          selectedSubId = Number(b.dataset.sid);
          load();
        });
      });

      const closeDec = qs('#close-decide-btn', target);
      if (closeDec) closeDec.addEventListener('click', () => { selectedSubId = null; load(); });

      if (activeSub) {
        bindDecisionForm(target, activeSub.id, async () => {
          selectedSubId = null;
          await load();
        });
      }
    } catch (err) {
      target.innerHTML = formatErrorAlert(err);
    }
  };

  await load();
}
