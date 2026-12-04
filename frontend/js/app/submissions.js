import { api, formatDateTime } from '../api.js';
import { t, tl } from '../i18n.js';
import { icon } from '../icons.js';
import { esc, formatErrorAlert, qs, qsa, renderTimeline, submissionStatusChip, toast } from '../ui.js';
import { bindDecisionForm, renderDecisionFormHtml } from './chair.js';

export async function renderSubmissionsList({ container }) {
  try {
    const [subRes, pubRes] = await Promise.all([
      api('/api/submissions/mine'),
      api('/api/public/events').catch(() => ({ events: [] })),
    ]);
    const subs = subRes.submissions || [];
    const openEvents = (pubRes.events || []).filter((e) => e.cfp_state === 'open');

    container.innerHTML = `<div class="stack">
      <div class="row between">
        <div>
          <h1 class="mb-0">${esc(t('sub_my_title'))}</h1>
          <p class="small muted mb-0">${esc(t('sub_my_sub'))}</p>
        </div>
        ${openEvents.length ? `
          <div class="row">
            <select id="quick-sub-ev" class="w-md">
              ${openEvents.map((e) => `<option value="${esc(e.slug)}">${esc(e.title.slice(0, 50))}</option>`).join('')}
            </select>
            <button type="button" id="quick-sub-go" class="btn">${icon('plus', 'icon')} ${esc(t('sub_new_btn'))}</button>
          </div>` : ''}
      </div>

      <div class="card">
        ${subs.length ? `
          <div class="table-wrap">
            <table>
              <thead><tr><th>N°</th><th>${esc(t('title'))}</th><th>${esc(t('verify_event'))}</th><th>${esc(t('sub_version'))}</th><th>${esc(t('status'))}</th><th class="text-right">${esc(t('action'))}</th></tr></thead>
              <tbody>
                ${subs.map((s) => `<tr>
                  <td class="mono">${esc(s.number)}</td>
                  <td><strong>${esc(s.title)}</strong><div class="small muted">${esc(s.theme)} · ${esc((s.language || 'fr').toUpperCase())} / ${esc(s.accepted_format || s.preferred_format || 'oral')}</div></td>
                  <td class="small">${esc(s.event_title)}</td>
                  <td class="mono">v${s.current_version}${s.has_final ? ` <span class="chip ok">${esc(t('sub_final_chip'))}</span>` : ''}</td>
                  <td>${submissionStatusChip(s.status)}</td>
                  <td class="text-right"><a href="#/submissions/${s.id}" class="btn outline sm">${esc(t('details_arrow'))}</a></td>
                </tr>`).join('')}
              </tbody>
            </table>
          </div>` : `<p class="muted mb-0">${esc(t('sub_empty'))}</p>`}
      </div>
    </div>`;

    const goBtn = qs('#quick-sub-go', container);
    if (goBtn) {
      goBtn.addEventListener('click', () => {
        const slug = qs('#quick-sub-ev', container).value;
        window.location.hash = `#/submit/${encodeURIComponent(slug)}`;
      });
    }
  } catch (err) {
    container.innerHTML = formatErrorAlert(err);
  }
}

export async function renderSubmissionDetail({ container }, subId) {
  const load = async () => {
    try {
      const s = await api(`/api/submissions/${subId}`);
      const decTone = s.decision === 'accepted' ? 'ok' : s.decision === 'rejected' ? 'danger' : 'warn';
      const canDecideHere = s.view === 'manager' && !['accepted', 'rejected', 'submitted', 'minor_revision', 'withdrawn'].includes(s.status);

      const verKindLabel = (kind) => (kind === 'initial'
        ? t('sub_ver_initial')
        : kind === 'revised'
          ? t('sub_ver_revised')
          : t('sub_ver_final'));

      container.innerHTML = `<div class="stack">
        <div class="row between">
          <div>
            <div class="small muted"><a href="${s.view === 'manager' ? `#/events/${s.event_id}/submissions` : '#/submissions'}">${icon('arrowLeft', 'icon')} ${esc(t('back'))}</a></div>
            <div class="row mt-1">
              <span class="chip mono">${esc(s.number)}</span>
              ${submissionStatusChip(s.status)}
              <span class="chip">${esc((s.language || 'fr').toUpperCase())} / ${esc(s.accepted_format || s.preferred_format || 'oral')}</span>
              ${s.similarity_score != null ? `<span class="chip ${Number(s.similarity_score) >= 15 ? 'warn' : 'info'}">Similarité (CO-10) : ${esc(s.similarity_score)}%</span>` : ''}
              ${s.asjp_doi ? `<span class="chip info mono">DOI : ${esc(s.asjp_doi)}</span>` : ''}
            </div>
            <h1 class="mt-1 mb-0">${esc(s.title)}</h1>
            <p class="small muted mb-0">${esc(s.event_title)} · ${esc(t('theme'))} : ${esc(s.theme)}</p>
          </div>
        </div>

        ${s.withdrawn_reason ? `<div class="alert danger"><strong>Communication retirée :</strong> ${esc(s.withdrawn_reason)}</div>` : ''}

        ${s.decision ? `
          <div class="alert ${decTone}">
            <strong>${esc(t('ch_decide_title'))} : ${esc(tl('decision', s.decision))}${s.accepted_format ? ` (${esc(s.accepted_format)})` : ''}</strong>
            ${s.decided_at ? ` (${esc(formatDateTime(s.decided_at))})` : ''}
            ${s.decision_comment ? `<div class="small mt-1">${esc(s.decision_comment)}</div>` : ''}
          </div>` : ''}

        <div class="layout-side">
          <div class="stack">
            <section class="card stack-sm">
              <h2 class="mb-0">${esc(t('sub_abs_authors'))}</h2>
              <p class="mb-0">${esc(s.abstract)}</p>
              <div class="small muted"><strong>${esc(t('keywords'))} :</strong> ${esc(s.keywords)}</div>
              <ul class="list-plain mt-1">
                ${(s.authors || []).map((a) => `<li><strong>${esc(a.full_name)}</strong> — <span class="muted">${esc(a.affiliation)}</span>${a.is_corresponding ? ` <span class="chip brand">${esc(t('sub_corr_short'))}</span>` : ''}</li>`).join('')}
              </ul>
            </section>

            ${s.can_upload ? `
              <form id="ver-form" class="card stack-sm">
                <h2 class="mb-0">${esc(s.can_upload === 'final' ? t('sub_upload_final') : t('sub_upload_rev'))}</h2>
                <input id="ver-file" type="file" accept="application/pdf,.pdf" required>
                <div id="ver-error"></div>
                <div class="row end"><button type="submit" class="btn">${esc(t('sub_send_pdf'))}</button></div>
              </form>` : ''}

            ${canDecideHere ? renderDecisionFormHtml({ number: s.number, preferred_format: s.preferred_format }) : ''}

            <section class="card stack-sm">
              <div class="row between">
                <h2 class="mb-0">${esc(t('sub_report_title'))}</h2>
                ${s.report_document_id ? `<button type="button" id="rep-pdf-btn" class="btn outline sm">${icon('download', 'icon')} PDF</button>` : ''}
              </div>
              ${(s.reviews || []).length ? s.reviews.map((r, idx) => `
                <div class="card-soft stack-sm">
                  <div class="row between">
                    <strong>${esc(r.label || r.reviewer_name || `#${idx + 1}`)}</strong>
                    <strong class="mono">${r.status === 'coi_declined' ? '<span class="chip danger">COI</span>' : (r.overall_score != null ? `${esc(r.overall_score)} / 10` : esc(t('pending_short')))}</strong>
                  </div>
                  ${(r.scores || []).length ? `<div class="row">${r.scores.map((sc) => `<span class="chip">${esc(sc.criterion)} : ${sc.score ?? t('none')}/10</span>`).join('')}</div>` : ''}
                  ${r.comment_to_authors ? `<p class="small mb-0">${esc(r.comment_to_authors)}</p>` : ''}
                  ${r.comment_confidential ? `<p class="small muted mb-0"><em>${esc(r.comment_confidential)}</em></p>` : ''}
                </div>`).join('') : `<p class="muted small mb-0">${esc(t('sub_no_reviews'))}</p>`}
            </section>

            <section class="card stack-sm">
              <h2 class="mb-0">${esc(t('sub_files_title'))}</h2>
              ${(s.files || []).map((f) => `
                <div class="card-soft row between">
                  <div>
                    <strong>${esc(t('sub_version'))} ${f.version} (${esc(verKindLabel(f.kind))})</strong> — <span class="small muted">${esc(f.original_name)}</span>
                    <div class="mono small muted">${f.page_count} p. · ${Math.round(f.size_bytes / 1024)} Ko</div>
                  </div>
                  <button type="button" class="btn outline sm open-file-btn" data-ver="${f.version}">${icon('download', 'icon')} ${esc(t('open_pdf'))}</button>
                </div>`).join('')}
            </section>
          </div>

          <aside class="card stack-sm">
            <h2 class="mb-0">${esc(t('sub_timeline_title'))}</h2>
            ${renderTimeline(s.timeline)}
          </aside>
        </div>
      </div>`;

      qsa('.open-file-btn', container).forEach((btn) => {
        btn.addEventListener('click', async () => {
          try {
            const res = await api(`/api/submissions/${subId}/file-url?version=${btn.dataset.ver}`);
            window.open(res.url, '_blank', 'noopener');
          } catch (err) {
            toast(err.message, 'danger');
          }
        });
      });

      const repBtn = qs('#rep-pdf-btn', container);
      if (repBtn) {
        repBtn.addEventListener('click', async () => {
          try {
            const res = await api(`/api/submissions/${subId}/report-url`);
            window.open(res.url, '_blank', 'noopener');
          } catch (err) {
            toast(err.message, 'danger');
          }
        });
      }

      const verForm = qs('#ver-form', container);
      if (verForm) {
        verForm.addEventListener('submit', async (e) => {
          e.preventDefault();
          const fd = new FormData();
          fd.set('file', qs('#ver-file', container).files[0]);
          try {
            await api(`/api/submissions/${subId}/versions`, { method: 'POST', body: fd });
            toast(t('op_saved'), 'ok');
            await load();
          } catch (err) {
            qs('#ver-error', container).innerHTML = formatErrorAlert(err);
          }
        });
      }

      if (canDecideHere) {
        bindDecisionForm(container, subId, load);
      }
    } catch (err) {
      container.innerHTML = formatErrorAlert(err);
    }
  };

  await load();
}
