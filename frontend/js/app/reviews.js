import { api, formatDateTime } from '../api.js';
import { t, tl } from '../i18n.js';
import { icon } from '../icons.js';
import { esc, formatErrorAlert, qs, qsa, toast } from '../ui.js';

export async function renderReviewsList({ container }) {
  try {
    const res = await api('/api/reviews');
    const reviews = res.reviews || [];

    container.innerHTML = `<div class="stack">
      <div>
        <h1 class="mb-0">${esc(t('rev_list_title'))}</h1>
        <p class="small muted mb-0">${esc(t('rev_list_sub'))}</p>
      </div>

      <div class="card">
        ${reviews.length ? `
          <div class="table-wrap">
            <table>
              <thead><tr><th>${esc(t('reg_tx_ref'))}</th><th>${esc(t('title'))}</th><th>${esc(t('verify_event'))}</th><th>${esc(t('evd_rev_deadline'))}</th><th>${esc(t('status'))}</th><th class="text-right">${esc(t('action'))}</th></tr></thead>
              <tbody>
                ${reviews.map((r) => `<tr>
                  <td class="mono">${esc(r.submission_ref)}</td>
                  <td><strong>${esc(r.title)}</strong><div class="small muted">${esc(r.theme)} · ${esc((r.language || 'fr').toUpperCase())} / ${esc(r.preferred_format || 'oral')}</div></td>
                  <td class="small">${esc(r.event_title)}</td>
                  <td class="mono small">${esc(formatDateTime(r.due_at))}</td>
                  <td><span class="chip ${r.review_status === 'completed' ? 'ok' : 'warn'}">${esc(r.review_status === 'completed' ? tl('subStatus', 'reviewed') : t('rev_to_evaluate'))}</span></td>
                  <td class="text-right"><a href="#/reviews/${r.assignment_id}" class="btn ${r.review_status === 'completed' ? 'outline' : ''} sm">${esc(r.review_status === 'completed' ? t('rev_view_btn') : t('dash_evaluate'))}</a></td>
                </tr>`).join('')}
              </tbody>
            </table>
          </div>` : `<p class="muted mb-0">${esc(t('rev_empty'))}</p>`}
      </div>
    </div>`;
  } catch (err) {
    container.innerHTML = formatErrorAlert(err);
  }
}

export async function renderReviewDetail({ container, navigate }, assignmentId) {
  try {
    const data = await api(`/api/reviews/${assignmentId}`);
    const { submission: sub, criteria, review, file_url: fileUrl } = data;
    const scoreMap = Object.fromEntries((review.scores || []).map((s) => [s.criterion_id, s.score]));

    container.innerHTML = `<div class="stack">
      <div class="row between">
        <div>
          <div class="small muted"><a href="#/reviews">${icon('arrowLeft', 'icon')} ${esc(t('ws_reviews'))}</a></div>
          <div class="row mt-1">
            <span class="chip mono">${esc(sub.submission_ref)}</span>
            <span class="chip info">${esc(t('rev_blind_badge'))}</span>
            <span class="chip">${esc((sub.language || 'fr').toUpperCase())} / ${esc(sub.preferred_format || 'oral')}</span>
            <span class="chip ${sub.review_status === 'completed' ? 'ok' : 'warn'}">${esc(sub.review_status === 'completed' ? t('rev_done_badge') : t('pending_short'))}</span>
          </div>
          <h1 class="mt-1 mb-0">${esc(sub.title)}</h1>
          <p class="small muted mb-0">${esc(sub.event_title)} · ${esc(sub.theme)}</p>
        </div>
        <div class="row">
          ${sub.review_status !== 'completed' ? `<button type="button" id="coi-btn" class="btn danger outline sm">Déclarer un conflit d'intérêt (COI)</button>` : ''}
          ${fileUrl ? `<a href="${esc(fileUrl)}" target="_blank" rel="noopener" class="btn outline">${icon('download', 'icon')} ${esc(t('rev_pdf_anon'))}</a>` : ''}
        </div>
      </div>

      <div id="coi-box" class="hidden card stack-sm">
        <h3 class="mb-0">Déclaration de conflit d'intérêt (CO-04 / RG-06)</h3>
        <p class="small muted mb-0">Cette soumission vous sera retirée et réassignée automatiquement à un autre évaluateur sans intervention humaine.</p>
        <input type="text" id="coi-reason" placeholder="Motif (ex. : collaboration récente, proximité…)">
        <div class="row end">
          <button type="button" id="coi-cancel" class="btn outline sm">${esc(t('cancel'))}</button>
          <button type="button" id="coi-confirm" class="btn danger sm">Confirmer le retrait COI</button>
        </div>
      </div>

      <div class="layout-split">
        <div class="stack">
          <section class="card stack-sm">
            <h2 class="mb-0">${esc(t('rev_manuscript'))}</h2>
            <p class="small mb-0">${esc(sub.abstract)}</p>
            <div class="small muted"><strong>${esc(t('keywords'))} :</strong> ${esc(sub.keywords)}</div>
          </section>
          ${fileUrl ? `<section class="card stack-sm">
            <h3 class="mb-0">${esc(t('rev_pdf_preview'))}</h3>
            <iframe class="pdf-frame" src="${esc(fileUrl)}" title="${esc(t('rev_pdf_anon'))}"></iframe>
          </section>` : ''}
        </div>

        <form id="review-form" class="card stack">
          <div class="row between">
            <h2 class="mb-0">${esc(t('rev_grid_title'))}</h2>
            <span class="chip brand mono" id="live-weighted">${esc(t('rev_score_label'))} : ${review.overall_score ?? t('none')} / 10</span>
          </div>

          <div class="stack-sm">
            ${criteria.map((c) => `
              <div class="card-soft row between">
                <div>
                  <strong>${esc(c.label)}</strong>
                  <div class="small muted">${esc(t('rev_weight_label'))} : ${esc(c.weight)}%</div>
                </div>
                <div class="row">
                  <input type="number" class="crit-score w-xs" data-cid="${c.id}" data-weight="${c.weight}" min="0" max="10" step="0.5" required value="${esc(scoreMap[c.id] ?? 7)}">
                  <span class="small muted">/ 10</span>
                </div>
              </div>`).join('')}
          </div>

          <div class="field">
            <label for="rev-rec">Recommandation (CO-06)</label>
            <select id="rev-rec" name="recommendation">
              <option value="accept" ${(review.recommendation || 'accept') === 'accept' ? 'selected' : ''}>Accepter</option>
              <option value="minor_revision" ${review.recommendation === 'minor_revision' ? 'selected' : ''}>Révision mineure</option>
              <option value="reject" ${review.recommendation === 'reject' ? 'selected' : ''}>Refuser</option>
            </select>
          </div>

          <div class="field">
            <label for="rev-pub">${esc(t('rev_pub_comment'))}</label>
            <textarea id="rev-pub" name="comment_to_authors" required minlength="20">${esc(review.comment_to_authors || '')}</textarea>
          </div>

          <div class="field">
            <label for="rev-conf">${esc(t('rev_conf_comment'))}</label>
            <textarea id="rev-conf" name="comment_confidential">${esc(review.comment_confidential || '')}</textarea>
          </div>

          <div id="rev-error"></div>
          <div class="row end">
            <button type="submit" class="btn lg" id="rev-submit-btn">${esc(t('rev_submit_btn'))}</button>
          </div>
        </form>
      </div>
    </div>`;

    const coiBtn = qs('#coi-btn', container);
    if (coiBtn) {
      coiBtn.addEventListener('click', () => qs('#coi-box', container).classList.remove('hidden'));
      qs('#coi-cancel', container).addEventListener('click', () => qs('#coi-box', container).classList.add('hidden'));
      qs('#coi-confirm', container).addEventListener('click', async () => {
        try {
          const out = await api(`/api/reviews/${assignmentId}/coi`, {
            method: 'POST',
            body: { reason: qs('#coi-reason', container).value.trim() || null },
          });
          toast(out.replaced ? "COI déclaré — soumission réassignée automatiquement." : "COI déclaré.", 'ok');
          if (navigate) navigate('/reviews');
          else window.location.hash = '#/reviews';
        } catch (err) {
          toast(err.message, 'danger');
        }
      });
    }

    const updateLiveScore = () => {
      let num = 0;
      let den = 0;
      qsa('.crit-score', container).forEach((inp) => {
        const w = Number(inp.dataset.weight || 0);
        const v = Number(inp.value || 0);
        num += v * w;
        den += w;
      });
      const avg = den > 0 ? Math.round((num / den) * 100) / 100 : 0;
      qs('#live-weighted', container).textContent = `${t('rev_score_label')} : ${avg} / 10`;
    };
    qsa('.crit-score', container).forEach((inp) => inp.addEventListener('input', updateLiveScore));
    updateLiveScore();

    qs('#review-form', container).addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = qs('#rev-submit-btn', container);
      btn.disabled = true;
      qs('#rev-error', container).innerHTML = '';
      try {
        const scores = qsa('.crit-score', container).map((inp) => ({
          criterion_id: Number(inp.dataset.cid),
          score: Number(inp.value),
        }));
        const out = await api(`/api/reviews/${assignmentId}`, {
          method: 'POST',
          body: {
            scores,
            recommendation: qs('#rev-rec', container).value,
            comment_to_authors: qs('#rev-pub', container).value.trim(),
            comment_confidential: qs('#rev-conf', container).value.trim() || null,
          },
        });
        toast(`${t('op_saved')} (${out.overall_score}/10)`, 'ok');
        await renderReviewDetail({ container, navigate }, assignmentId);
      } catch (err) {
        qs('#rev-error', container).innerHTML = formatErrorAlert(err);
        btn.disabled = false;
      }
    });
  } catch (err) {
    container.innerHTML = formatErrorAlert(err);
  }
}
