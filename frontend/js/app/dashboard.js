import { api, formatDateRange, formatDateTime, formatMoney } from '../api.js';
import { getLang, t, tl } from '../i18n.js';
import { displayEventType, esc, eventStatusChip, formatErrorAlert, qs, qsa, toast } from '../ui.js';

function renderConsolidatedSection(cons, eventTypes = []) {
  if (!cons) return '';
  const tot = cons.totals || {};
  const isN3 = cons.level === 'N3';
  const lang = getLang();
  return `<section class="card stack">
    <div class="row between">
      <div>
        <h2 class="mb-0">${esc(isN3 ? t('dash_cons_n3') : t('dash_cons_n2'))}</h2>
        <p class="small muted mb-0">${esc(isN3 ? t('dash_cons_n3_sub') : t('dash_cons_n2_sub'))}</p>
      </div>
    </div>
    <div class="grid-4">
      <div class="card-soft"><div class="small muted">${esc(t('dash_stat_events'))}</div><div class="metric-val">${tot.events || 0}</div></div>
      <div class="card-soft"><div class="small muted">${esc(t('dash_stat_subs'))}</div><div class="metric-val">${tot.submissions || 0}</div></div>
      <div class="card-soft"><div class="small muted">${esc(t('dash_stat_regs_paid'))}</div><div class="metric-val">${tot.registrations || 0} (${tot.paid || 0})</div></div>
      <div class="card-soft"><div class="small muted">${esc(t('dash_stat_budget_rev'))}</div><div class="small mono"><strong>${esc(formatMoney(tot.allocated_budget || 0))}</strong><br>${esc(formatMoney(tot.revenue || 0))}</div></div>
    </div>

    ${isN3 && cons.faculties?.length ? `
      <div class="table-wrap">
        <table>
          <thead><tr><th>${esc(t('dash_col_faculty'))}</th><th>${esc(t('dash_stat_events'))}</th><th>${esc(t('dash_col_nat_int'))}</th><th>${esc(t('dash_col_validated'))}</th><th>${esc(t('dash_col_participants'))}</th><th>${esc(t('dash_col_alloc_budget'))}</th><th>${esc(t('dash_col_revenue'))}</th></tr></thead>
          <tbody>
            ${cons.faculties.map((f) => `<tr>
              <td><strong>${esc(f.name)}</strong></td>
              <td class="mono">${f.events}</td>
              <td class="mono">${f.nat_int}</td>
              <td class="mono">${f.validated}</td>
              <td class="mono">${f.participants}</td>
              <td class="mono">${esc(formatMoney(f.allocated_budget))}</td>
              <td class="mono">${esc(formatMoney(f.revenue))}</td>
            </tr>`).join('')}
          </tbody>
        </table>
      </div>` : ''}

    ${!isN3 && cons.breakdown?.length ? `
      <div class="table-wrap">
        <table>
          <thead><tr><th>${esc(t('dash_col_entity'))}</th><th>${esc(t('type'))}</th><th>${esc(t('dash_stat_events'))}</th><th>${esc(t('dash_col_participants'))}</th><th>${esc(t('dash_col_alloc_budget'))}</th></tr></thead>
          <tbody>
            ${cons.breakdown.map((b) => `<tr>
              <td><strong>${esc(b.name)}</strong></td>
              <td class="small muted">${esc(b.type)}</td>
              <td class="mono">${b.events}</td>
              <td class="mono">${b.participants}</td>
              <td class="mono">${esc(formatMoney(b.allocated_budget))}</td>
            </tr>`).join('')}
          </tbody>
        </table>
      </div>` : ''}

    ${isN3 && eventTypes.length ? `
      <details>
        <summary class="btn outline sm">${esc(t('dash_manage_types', { n: eventTypes.length }))}</summary>
        <form id="n3-types-form" class="stack-sm mt-1">
          <div class="table-wrap">
            <table>
              <thead><tr><th>${esc(t('type'))}</th><th>${esc(t('evf_scope'))}</th><th>${esc(t('dash_col_min_days'))}</th><th>${esc(t('dash_col_active'))}</th></tr></thead>
              <tbody>
                ${eventTypes.map((et) => `<tr class="et-row" data-code="${esc(et.code)}">
                  <td><strong>${esc(lang === 'en' && et.label_en ? et.label_en : et.label_fr)}</strong> <span class="mono small muted">(${esc(et.code)})</span></td>
                  <td><span class="chip">${esc(et.scope)}</span></td>
                  <td><input type="number" class="et-days w-xs" min="0" max="365" value="${et.min_lead_days}"></td>
                  <td><input type="checkbox" class="et-active w-auto" ${et.is_active ? 'checked' : ''}></td>
                </tr>`).join('')}
              </tbody>
            </table>
          </div>
          <div class="row end"><button type="submit" class="btn sm">${esc(t('save'))}</button></div>
        </form>
      </details>` : ''}
  </section>`;
}

export async function renderDashboard({ session, container }) {
  const u = session.user;
  const isCons = ['N2', 'N3'].includes(u.role);
  const canCollab = ['N3', 'N2', 'N1', 'N4', 'A2'].includes(u.role);
  try {
    const [evRes, revRes, regRes, consRes, typesRes, collabRes] = await Promise.all([
      api('/api/events').catch(() => ({ events: [] })),
      api('/api/reviews').catch(() => ({ reviews: [] })),
      api('/api/registrations/mine').catch(() => ({ registrations: [] })),
      isCons ? api('/api/dashboards/consolidated').catch(() => null) : Promise.resolve(null),
      u.role === 'N3' ? api('/api/admin/event-types').catch(() => ({ types: [] })) : Promise.resolve({ types: [] }),
      canCollab ? api('/api/collaborations').catch(() => ({ collaborations: [] })) : Promise.resolve({ collaborations: [] }),
    ]);

    const collaborations = collabRes.collaborations || [];
    const pendingCollabs = collaborations.filter((c) => c.status === 'submitted');

    const events = evRes.events || [];
    const pendingBatches = evRes.pending_batches || [];
    const reviews = revRes.reviews || [];
    const registrations = regRes.registrations || [];
    const pendingValidation = events.filter((e) =>
      (['N1', 'N4'].includes(u.role) && e.status === 'submitted') ||
      (u.role === 'N2' && e.status === 'n1_approved') ||
      (u.role === 'N3' && e.status === 'n2_approved'));
    const pendingIds = new Set(pendingValidation.map((e) => e.id));
    const listEvents = events.filter((e) => !pendingIds.has(e.id));
    const pendingReviews = reviews.filter((r) => r.review_status !== 'completed');

    container.innerHTML = `<div class="stack">
      <div>
        <h1 class="mb-0">${esc(t('dash_hello', { name: u.full_name }))}</h1>
        <p class="small muted mb-0">${esc(t('dash_sub'))}</p>
      </div>

      ${renderConsolidatedSection(consRes, typesRes?.types || [])}

      ${pendingBatches.length ? `
        <section class="card stack-sm">
          <div class="row between">
            <h2 class="mb-0">${esc(t('dash_batches_title'))}</h2>
            <span class="chip brand">${pendingBatches.length}</span>
          </div>
          <div class="table-wrap">
            <table>
              <thead><tr><th>${esc(t('dash_batch_col'))}</th><th>${esc(t('verify_event'))}</th><th>${esc(t('dash_batch_req_amt'))}</th><th>${esc(t('status'))}</th><th class="text-right">${esc(t('action'))}</th></tr></thead>
              <tbody>
                ${pendingBatches.map((b) => `<tr>
                  <td><strong class="mono">${esc(b.batch_code)}</strong><div class="small muted">${esc(b.title)}</div></td>
                  <td>${esc(b.event_title)}<div class="small muted">${esc(b.entity_name)}</div></td>
                  <td class="mono">${b.total_requests} · ${esc(formatMoney(b.total_amount))}</td>
                  <td><span class="chip ${b.status === 'n2_approved' ? 'info' : 'warn'}">${esc(tl('batchStatus', b.status))}</span></td>
                  <td class="text-right"><a href="#/events/${b.event_id}/requests" class="btn sm">${esc(t('dash_examine'))}</a></td>
                </tr>`).join('')}
              </tbody>
            </table>
          </div>
        </section>` : ''}

      ${pendingValidation.length ? `
        <section class="card stack-sm">
          <div class="row between">
            <h2 class="mb-0">${esc(t('dash_to_validate'))}</h2>
            <span class="chip warn">${esc(t('dash_pending_count', { n: pendingValidation.length }))}</span>
          </div>
          <div class="table-wrap">
            <table>
              <thead><tr><th>${esc(t('verify_event'))}</th><th>${esc(t('ev_organizer'))}</th><th>${esc(t('status'))}</th><th>${esc(t('dates'))}</th><th class="text-right">${esc(t('action'))}</th></tr></thead>
              <tbody>
                ${pendingValidation.map((ev) => `<tr>
                  <td>
                    <strong>${esc(ev.title)}</strong>
                    <div class="small muted">${esc(ev.entity_name)} ${ev.has_overlap ? `<span class="chip warn">${esc(t('dash_overlap_rg15'))}</span>` : ''}</div>
                  </td>
                  <td>${esc(ev.organizer_name)}</td>
                  <td>${eventStatusChip(ev.status)}</td>
                  <td class="mono">${esc(formatDateRange(ev.start_date, ev.end_date))}</td>
                  <td class="text-right"><a href="#/events/${ev.id}" class="btn sm">${esc(t('dash_examine'))}</a></td>
                </tr>`).join('')}
              </tbody>
            </table>
          </div>
        </section>` : ''}

      ${pendingReviews.length ? `
        <section class="card stack-sm">
          <div class="row between">
            <h2 class="mb-0">${esc(t('dash_reviews_due'))}</h2>
            ${reviews.length > pendingReviews.length ? `<a href="#/reviews" class="small">${esc(t('dash_all_reviews', { n: reviews.length }))}</a>` : ''}
          </div>
          <div class="table-wrap">
            <table>
              <thead><tr><th>${esc(t('reg_tx_ref'))}</th><th>${esc(t('title'))}</th><th>${esc(t('verify_event'))}</th><th>${esc(t('evd_rev_deadline'))}</th><th class="text-right">${esc(t('action'))}</th></tr></thead>
              <tbody>
                ${pendingReviews.map((r) => `<tr>
                  <td class="mono">${esc(r.submission_ref)}</td>
                  <td><strong>${esc(r.title)}</strong><div class="small muted">${esc(r.theme)}</div></td>
                  <td class="small">${esc(r.event_title)}</td>
                  <td class="mono small">${esc(formatDateTime(r.due_at))}</td>
                  <td class="text-right"><a href="#/reviews/${r.assignment_id}" class="btn sm">${esc(t('dash_evaluate'))}</a></td>
                </tr>`).join('')}
              </tbody>
            </table>
          </div>
        </section>` : ''}

      ${listEvents.length ? `
        <section class="card stack-sm">
          <div class="row between">
            <h2 class="mb-0">${esc(pendingValidation.length ? t('dash_other_events') : t('dash_events'))}</h2>
            <span class="small muted">${esc(t('dash_files_count', { n: listEvents.length }))}</span>
          </div>
          <div class="table-wrap">
            <table>
              <thead><tr><th>${esc(t('verify_event'))}</th><th>${esc(t('type'))}</th><th>${esc(t('status'))}</th><th>${esc(t('dates'))}</th><th class="text-right">${esc(t('action'))}</th></tr></thead>
              <tbody>
                ${listEvents.map((ev) => `<tr>
                  <td>
                    <strong>${esc(ev.title)}</strong>
                    <div class="small muted">${esc(ev.entity_name)} · ${esc(ev.organizer_name)} ${ev.has_overlap ? `<span class="chip warn">${esc(t('dash_overlap_rg15_short'))}</span>` : ''}</div>
                  </td>
                  <td>${esc(displayEventType(ev))}</td>
                  <td>${eventStatusChip(ev.status)}</td>
                  <td class="mono">${esc(formatDateRange(ev.start_date, ev.end_date))}</td>
                  <td class="text-right"><a href="#/events/${ev.id}" class="btn outline sm">${esc(t('open_arrow'))}</a></td>
                </tr>`).join('')}
              </tbody>
            </table>
          </div>
        </section>` : (!pendingReviews.length && !pendingValidation.length && !consRes ? `
        <section class="card stack-sm">
          <h2 class="mb-0">${esc(t('dash_welcome'))}</h2>
          <p class="muted mb-0">${esc(t('dash_welcome_sub'))}</p>
        </section>` : '')}

      ${canCollab && pendingCollabs.length ? `
        <section class="card stack-sm">
          <div class="row between">
            <div>
              <h2 class="mb-0">${esc(t('dash_collab_title'))}</h2>
              <p class="small muted mb-0">${esc(t('dash_collab_sub'))}</p>
            </div>
            <span class="chip warn">${esc(t('dash_pending_wait', { n: pendingCollabs.length }))}</span>
          </div>
          <div class="stack-sm">
            ${pendingCollabs.map((c) => `<div class="card-soft stack-sm collab-item" data-cid="${c.id}">
              <div class="row between">
                <div>
                  <strong>${esc(c.title)}</strong>
                  <div class="small muted">${esc(c.organization_name)}${c.city_country ? ` · ${esc(c.city_country)}` : ''} · ${esc(c.contact_name)} (${esc(c.contact_email)})</div>
                </div>
                <span class="chip info">${esc(tl('collabKind', c.kind))}</span>
              </div>
              <p class="small mb-0">${esc(c.description)}</p>
              ${c.prizes_or_contribution ? `<div class="small"><strong>${esc(t('dash_collab_prizes'))}</strong> ${esc(c.prizes_or_contribution)}</div>` : ''}
              <div class="row between">
                <label class="row small"><input type="checkbox" class="collab-draft-cb w-auto" checked> <span>${esc(t('dash_collab_create_draft'))}</span></label>
                <div class="row">
                  <button type="button" class="btn secondary sm collab-review-btn" data-status="approved">${esc(t('dash_approve'))}</button>
                  <button type="button" class="btn danger sm collab-review-btn" data-status="rejected">${esc(t('dash_reject'))}</button>
                </div>
              </div>
            </div>`).join('')}
          </div>
        </section>` : ''}

      ${registrations.length ? `
        <section class="card stack-sm">
          <h2 class="mb-0">${esc(t('dash_my_regs'))}</h2>
          <div class="table-wrap">
            <table>
              <thead><tr><th>${esc(t('verify_event'))}</th><th>${esc(t('category'))}</th><th>${esc(t('amount'))}</th><th>${esc(t('status'))}</th><th>${esc(t('reg_docs_section'))}</th></tr></thead>
              <tbody>
                ${registrations.map((r) => `<tr>
                  <td><a href="/e/${encodeURIComponent(r.slug)}"><strong>${esc(r.event_title)}</strong></a></td>
                  <td>${esc(tl('category', r.category))}</td>
                  <td class="mono">${esc(formatMoney(r.amount))}</td>
                  <td><span class="chip ${r.status === 'paid' ? 'ok' : 'warn'}">${esc(r.status === 'paid' ? t('paid_fem') : t('pending_short'))}</span></td>
                  <td class="row">${(r.documents || []).map((d) => `<a href="${esc(d.url)}" target="_blank" rel="noopener" class="btn outline sm">${esc(d.label)}</a>`).join('') || esc(t('none'))}</td>
                </tr>`).join('')}
              </tbody>
            </table>
          </div>
        </section>` : ''}
    </div>`;

    const typesForm = qs('#n3-types-form', container);
    if (typesForm) {
      typesForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const types = qsa('.et-row', typesForm).map((row) => ({
          code: row.dataset.code,
          min_lead_days: Number(row.querySelector('.et-days').value || 0),
          is_active: row.querySelector('.et-active').checked,
        }));
        try {
          await api('/api/admin/event-types', { method: 'PUT', body: { types } });
          toast(t('op_saved'), 'ok');
        } catch (err) {
          toast(err.message, 'danger');
        }
      });
    }

    qsa('.collab-review-btn', container).forEach((btn) => {
      btn.addEventListener('click', async () => {
        const card = btn.closest('.collab-item');
        const cid = Number(card.dataset.cid);
        const createDraft = Boolean(card.querySelector('.collab-draft-cb')?.checked);
        btn.disabled = true;
        try {
          const out = await api(`/api/collaborations/${cid}/review`, {
            method: 'POST',
            body: {
              status: btn.dataset.status,
              create_event_draft: btn.dataset.status === 'approved' ? createDraft : false,
            },
          });
          toast(t(btn.dataset.status === 'approved' ? 'dash_collab_approved_toast' : 'dash_collab_rejected_toast'), 'ok');
          if (out.linked_event_id) {
            window.location.hash = `#/events/${out.linked_event_id}`;
          } else {
            await renderDashboard({ session, container });
          }
        } catch (err) {
          toast(err.message, 'danger');
          btn.disabled = false;
        }
      });
    });
  } catch (err) {
    container.innerHTML = formatErrorAlert(err);
  }
}
