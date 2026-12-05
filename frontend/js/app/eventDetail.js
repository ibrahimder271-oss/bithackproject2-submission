import { api, formatDateRange, formatDateTime, formatMoney } from '../api.js';
import { t, tl } from '../i18n.js';
import { icon } from '../icons.js';
import { debounce, displayEventType, esc, eventStatusChip, formatErrorAlert, qs, qsa, renderTimeline, toast } from '../ui.js';
import { bindEventForm, buildEventFormHtml } from './eventForm.js';
import { renderChairTab } from './chair.js';
import { renderRequestsTab } from './requestsTriage.js';

export async function renderEventDetail({ session, container }, eventId, initialTab = null) {
  let activeTab = initialTab;

  const load = async () => {
    try {
      const data = await api(`/api/events/${eventId}`);
      const {
        event: ev, themes, fees, criteria, accommodation, speakers = [], partners = [], survey = null,
        validations, committee, collaborators = [], counts, circuit = [], warnings = {}, timeline, w4_timeline: w4, log, access,
      } = data;

      const canEdit = access.manage && ['draft', 'returned', 'validated'].includes(ev.status);
      const canValidate = access.validateN1 || access.validateN2 || access.validateN3;
      const canSeeSubmissions = (access.chair || access.manage) && ['validated', 'closed'].includes(ev.status);
      const canEditProgram = (access.manage || access.chair) && ['validated', 'closed'].includes(ev.status);
      const canManageCommittee = access.manage && ['validated', 'n2_approved', 'n1_approved', 'submitted', 'draft', 'returned'].includes(ev.status);
      const canSeeCollaborators = access.managePrimary || access.manage || access.collaboratorRole || (collaborators.length > 0 && (access.validateN2 || access.validateN3 || ['N1', 'N2', 'N3', 'N4'].includes(session.user.role)));
      const canSeeRequests = access.requestsRead || access.requestsTriage || access.aiTriage || access.batchValidateN2 || access.batchValidateN3 || access.manage;

      if (!activeTab) {
        activeTab = (canEdit && ['draft', 'returned'].includes(ev.status)) ? 'edit' : 'overview';
      }

      const valLabel = access.validateN1
        ? 'Avis N1/N4'
        : access.validateN2
          ? (circuit.includes('N3') ? t('evd_tab_val_n2') : 'Validation finale N2')
          : t('evd_tab_val_n3');

      const tabs = [
        { id: 'overview', label: t('evd_tab_overview') },
        ...(canEdit ? [{ id: 'edit', label: t('evd_tab_edit') }] : []),
        ...(canValidate ? [{ id: 'validate', label: valLabel }] : []),
        ...(access.manage || access.chair ? [{ id: 'committee', label: t('evd_tab_committee', { n: committee.length }) }] : []),
        ...(canSeeCollaborators ? [{ id: 'collaborators', label: t('evd_tab_collaborators', { n: collaborators.length }) }] : []),
        ...(canSeeRequests ? [{ id: 'requests', label: t('evd_tab_requests', { n: counts?.pending_requests ?? counts?.total_requests ?? 0 }) }] : []),
        ...(canSeeSubmissions ? [{ id: 'submissions', label: t('evd_tab_submissions', { n: counts?.submissions || 0 }) }] : []),
        ...(canEditProgram ? [{ id: 'program', label: t('evd_tab_program') }] : []),
        ...(access.registrationsRead ? [{ id: 'registrations', label: t('evd_tab_registrations', { n: counts?.registrations || 0 }) }] : []),
        ...((access.manage || access.chair || access.logistics) && ['validated', 'closed'].includes(ev.status) ? [{ id: 'closure', label: t('evd_tab_closure') }] : []),
      ];
      if (!tabs.some((tab) => tab.id === activeTab)) activeTab = 'overview';

      const warningItems = [
        ...(warnings.calendar || []).map((c) => `Calendrier universitaire (RG-03) : ${c.title} (${c.start_date} → ${c.end_date})`),
        ...(warnings.overlaps || []).map((o) => `Chevauchement faculté (RG-15) : « ${o.title} » (${o.start_date} → ${o.end_date})`),
      ];

      const headerHtml = `
        <div class="row between">
          <div class="stack-sm">
            <div class="row">
              <span class="chip brand">${esc(displayEventType(ev))}</span>
              <span class="chip info">${esc(tl('eventFormat', ev.format || 'presential'))}</span>
              ${ev.is_competition ? '<span class="chip ok">Compétition étudiante</span>' : ''}
              ${eventStatusChip(ev.status)}
              ${ev.budget_code ? `<span class="chip ok mono">${esc(ev.budget_code)}</span>` : ''}
            </div>
            <h1 class="mb-0">${esc(ev.title)}</h1>
            <div class="small muted">${esc(ev.entity_name)} · ${esc(ev.organizer_name)} · ${esc(formatDateRange(ev.start_date, ev.end_date))}</div>
          </div>
          <div class="row">
            ${canEdit ? `<button type="button" class="btn outline sm" data-switch-tab="edit">Modifier fond &amp; infos</button>` : ''}
            ${canEditProgram ? `<button type="button" class="btn outline sm" data-switch-tab="program">Horaires &amp; liens visio</button>` : ''}
            ${access.manage ? `<button type="button" id="ev-duplicate-btn" class="btn outline sm">Dupliquer (EV-09)</button>` : ''}
            ${['validated', 'closed', 'postponed'].includes(ev.status) ? `<a href="/e/${encodeURIComponent(ev.slug)}" target="_blank" rel="noopener" class="btn outline sm">${esc(t('evd_public_page'))}</a>` : ''}
          </div>
        </div>
        <div class="tabs" role="tablist">
          ${tabs.map((tab) => `<button type="button" class="tab-btn${tab.id === activeTab ? ' active' : ''}" data-tab="${tab.id}">${esc(tab.label)}</button>`).join('')}
        </div>`;

      let bodyHtml = '';

      if (activeTab === 'overview') {
        const feeItems = ['presenter', 'listener', 'student'].map((cat) => {
          const f = (fees || []).find((x) => x.category === cat);
          if (!f) return '';
          const onlineNote = f.amount_online != null ? ` / en ligne: ${formatMoney(f.amount_online)}` : '';
          return `<li class="row between"><span>${esc(tl('category', cat))}</span><strong class="mono">${esc(formatMoney(f.amount))}${esc(onlineNote)}</strong></li>`;
        }).join('');

        bodyHtml = `<div class="layout-side">
          <div class="stack">
            ${ev.status === 'returned' && ev.return_reason ? `<div class="alert danger"><strong>${esc(t('evd_return_reason'))}</strong> ${esc(ev.return_reason)}</div>` : ''}
            ${warningItems.length ? `<div class="alert warn small">${warningItems.map((w) => `<div>• ${esc(w)}</div>`).join('')}</div>` : ''}
            <section class="card stack-sm">
              <h2 class="mb-0">${esc(t('evd_summary'))}</h2>
              <p class="mb-0">${esc(ev.description || t('none'))}</p>
              ${ev.objectives ? `<div><strong>${esc(t('ev_objectives'))} :</strong><p class="muted mb-0">${esc(ev.objectives)}</p></div>` : ''}
              <dl class="kv mt-1">
                <dt>${esc(t('evd_place_room'))}</dt><dd>${esc(ev.location || t('none'))} ${ev.room_code ? `· <strong>${esc(ev.room_code)}</strong>` : ''} ${ev.room_reservation_ref ? `<span class="chip ok mono">${esc(ev.room_reservation_ref)}</span>` : ''}</dd>
                <dt>Format / Capacité</dt><dd>${esc(tl('eventFormat', ev.format || 'presential'))}${ev.max_capacity ? ` · ${esc(ev.max_capacity)} places max` : ''}</dd>
                <dt>${esc(t('evd_budget_est'))}</dt><dd class="mono">${ev.estimated_budget != null ? esc(formatMoney(ev.estimated_budget)) : esc(t('none'))}</dd>
                ${ev.allocated_budget != null ? `<dt>${esc(t('evd_budget_alloc'))}</dt><dd class="mono"><strong>${esc(formatMoney(ev.allocated_budget))}</strong></dd>` : ''}
                ${ev.resources_allocated ? `<dt>${esc(t('evd_resources'))}</dt><dd>${esc(ev.resources_allocated)}</dd>` : ''}
                <dt>${esc(t('evd_cfp_range'))}</dt><dd class="mono">${esc(formatDateTime(ev.cfp_open_date))} → ${esc(formatDateTime(ev.cfp_deadline))}</dd>
                <dt>${esc(t('evd_rev_deadline'))}</dt><dd class="mono">${esc(formatDateTime(ev.review_deadline))}</dd>
                ${ev.author_reg_deadline ? `<dt>Limite auteurs (RG-08)</dt><dd class="mono">${esc(ev.author_reg_deadline)}</dd>` : ''}
                ${ev.submission_format ? `<dt>${esc(t('ev_sub_format'))}</dt><dd>${esc(ev.submission_format)}</dd>` : ''}
              </dl>
            </section>

            <div class="grid-2">
              <section class="card stack-sm">
                <h3 class="mb-0">${esc(t('ev_themes'))}</h3>
                ${themes?.length ? `<ol class="mb-0">${themes.map((th) => `<li>${esc(th.title)}</li>`).join('')}</ol>` : `<p class="muted small mb-0">${esc(t('none'))}</p>`}
              </section>
              <section class="card stack-sm">
                <h3 class="mb-0">${esc(t('evd_fees_crit'))}</h3>
                <ul class="list-plain">${feeItems || `<li class="muted small">${esc(t('none'))}</li>`}</ul>
                ${criteria?.length ? `<hr><div class="small muted">${criteria.map((c) => `${esc(c.label)} (${esc(c.weight)}%)`).join(' · ')}</div>` : ''}
              </section>
            </div>

            ${accommodation?.length ? `
              <section class="card stack-sm">
                <h3 class="mb-0">${esc(t('evd_acc_offers'))}</h3>
                <ul class="list-plain">
                  ${accommodation.map((o) => `<li class="row between">
                    <span><strong>${esc(o.residence_name)}</strong> <span class="small muted">(${esc(formatMoney(o.price_per_night))} ${esc(t('per_night'))})</span></span>
                    <span class="chip ${Number(o.remaining) > 0 ? 'ok' : 'danger'}">${Math.max(0, Number(o.remaining))} / ${o.total_places}</span>
                  </li>`).join('')}
                </ul>
              </section>` : ''}

            <section class="card stack-sm">
              <div class="row between">
                <h3 class="mb-0">Co-organisateurs &amp; Sponsors (Bonus) — ${partners.length}</h3>
              </div>
              <div class="stack-sm">
                ${partners.map((p) => `<div class="card-soft row between">
                  <div><strong>${esc(p.name)}</strong> <span class="chip">${p.kind === 'co_organizer' ? 'Co-organisateur' : 'Sponsor'}</span> <span class="mono small">${esc(formatMoney(p.contribution_amount || 0))}</span></div>
                  ${access.manage ? `<button type="button" class="btn outline sm del-partner" data-pid="${p.id}">${esc(t('remove'))}</button>` : ''}
                </div>`).join('') || `<p class="small muted mb-0">${esc(t('none'))}</p>`}
              </div>
              ${access.manage ? `<form id="partner-form" class="form-grid mt-1">
                <input id="pt-name" type="text" placeholder="Nom organisme / sponsor *" required>
                <select id="pt-kind"><option value="co_organizer">Co-organisateur</option><option value="sponsor">Sponsor</option></select>
                <input id="pt-amt" type="number" min="0" step="100" placeholder="Contribution DZD (opt.)">
                <input id="pt-web" type="url" placeholder="Site web https://... (opt.)">
                <button type="submit" class="btn outline sm">+ Ajouter partenaire</button>
              </form>` : ''}
            </section>

            ${access.manage && !['closed', 'cancelled'].includes(ev.status) ? `
              <section class="card stack-sm">
                <h3 class="mb-0">Annulation ou report (EV-10)</h3>
                <form id="status-change-form" class="form-grid">
                  <select id="sc-action" name="action"><option value="postpone">Reporter l'événement</option><option value="cancel">Annuler l'événement</option></select>
                  <input id="sc-reason" name="reason" type="text" minlength="5" required placeholder="Motif officiel * (notifie tous les inscrits/auteurs)">
                  <input id="sc-start" name="new_start_date" type="date" placeholder="Nouvelle date début (si report)">
                  <input id="sc-end" name="new_end_date" type="date" placeholder="Nouvelle date fin (si report)">
                  <button type="submit" class="btn danger sm">Appliquer &amp; notifier</button>
                </form>
              </section>` : ''}

            ${survey?.count ? `<div class="alert info small">Satisfaction participants : <strong class="mono">${esc(survey.avg_overall)} / 5</strong> (${survey.count} réponse(s)).</div>` : ''}

            ${validations.length ? `
              <section class="card stack-sm">
                <h2 class="mb-0">${esc(t('evd_validations'))}</h2>
                ${validations.map((v) => `
                  <div class="card-soft">
                    <div class="row between">
                      <strong>${esc(tl('role', v.level))} — ${esc(v.decided_by)}</strong>
                      <span class="chip ${v.decision === 'approved' ? 'ok' : 'danger'}">${esc(v.decision === 'approved' ? t('evd_val_approved') : t('evd_val_rejected'))}</span>
                    </div>
                    <p class="small mt-1 mb-0">${esc(v.opinion)}</p>
                    <div class="mono small muted mt-1">${esc(formatDateTime(v.decided_at))}${v.budget_code ? ` · ${esc(v.budget_code)}` : ''}</div>
                  </div>`).join('')}
              </section>` : ''}

            ${log.length ? `
              <section class="card stack-sm">
                <h2 class="mb-0">${esc(t('evd_history'))}</h2>
                <div class="table-wrap">
                  <table>
                    <thead><tr><th>${esc(t('date'))}</th><th>${esc(t('full_name'))}</th><th>${esc(t('action'))}</th></tr></thead>
                    <tbody>
                      ${log.slice(0, 20).map((l) => `<tr>
                        <td class="mono small">${esc(formatDateTime(l.created_at))}</td>
                        <td class="small">${esc(l.actor_name || t('none'))}</td>
                        <td class="small">${esc(tl('action', l.action))}</td>
                      </tr>`).join('')}
                    </tbody>
                  </table>
                </div>
              </section>` : ''}
          </div>

          <aside class="stack">
            <section class="card stack-sm">
              <h2 class="mb-0">${esc(t('evd_timeline'))}</h2>
              ${renderTimeline(timeline)}
            </section>
            ${(ev.bib_reference || ev.asjp_doi) ? `
              <section class="card stack-sm">
                <h2 class="mb-0">${esc(t('ev_publications'))}</h2>
                <dl class="kv">
                  ${ev.bib_reference ? `<dt>BIB</dt><dd class="mono">${esc(ev.bib_reference)}</dd>` : ''}
                  ${ev.asjp_doi ? `<dt>ASJP (DOI)</dt><dd class="mono">${esc(ev.asjp_doi)}</dd>` : ''}
                </dl>
              </section>` : ''}
          </aside>
        </div>`;
      } else if (activeTab === 'edit') {
        const [entRes, roomRes] = await Promise.all([api('/api/entities'), api('/api/rooms')]);
        bodyHtml = buildEventFormHtml(ev, {
          entities: entRes.entities || [],
          rooms: roomRes.rooms || [],
          themes, fees, criteria, accommodation,
          userEntityId: session.user.entity_id,
        });
      } else if (activeTab === 'validate') {
        const isFinal = access.validateN3 || (access.validateN2 && !circuit.includes('N3'));
        bodyHtml = `<form id="val-form" class="card stack">
          <div>
            <h2 class="mb-0">${esc(valLabel)}</h2>
            <p class="small muted mb-0">${esc(t('evd_budget_est'))} : <strong class="mono">${esc(formatMoney(ev.estimated_budget))}</strong> · Portée : <span class="chip">${esc(ev.scope)}</span></p>
          </div>
          ${warningItems.length ? `<div class="alert warn small">${warningItems.map((w) => `<div>• ${esc(w)}</div>`).join('')}</div>` : ''}
          <div class="grid-2">
            <label class="radio-card selected">
              <input type="radio" name="decision" value="approved" checked>
              <div><strong>${esc(t('evd_val_approved'))}</strong><div class="small muted">${esc(isFinal ? t('val_n3_desc') : t('val_n2_desc'))}</div></div>
            </label>
            <label class="radio-card">
              <input type="radio" name="decision" value="rejected">
              <div><strong>${esc(t('evd_val_rejected'))}</strong><div class="small muted">${esc(t('val_rej_desc'))}</div></div>
            </label>
          </div>
          <div class="field">
            <div class="row between">
              <label for="val-opinion">${esc(t('evd_val_opinion'))}</label>
              <button type="button" id="val-ai-assist" class="btn outline sm">${esc(t('val_ai_assist_btn'))}</button>
            </div>
            <textarea id="val-opinion" name="opinion" required minlength="10"></textarea>
          </div>
          ${!isFinal ? `
            <div class="field">
              <label for="val-resources">${esc(t('evd_val_res_label'))}</label>
              <input id="val-resources" name="resources" type="text">
            </div>` : `
            <div class="form-grid">
              <div class="field">
                <label for="val-budget">${esc(t('evd_val_budget_label'))}</label>
                <input id="val-budget" name="allocated_budget" type="number" min="0" value="${esc(ev.estimated_budget ?? 0)}">
              </div>
              <div class="field">
                <label for="val-code">${esc(t('evd_val_code_label'))}</label>
                <input id="val-code" name="budget_code" type="text" class="mono" placeholder="2027-R6-0200">
              </div>
            </div>`}
          <div id="val-error"></div>
          <div class="row end"><button type="submit" class="btn lg" id="val-submit">${esc(t('evd_val_submit'))}</button></div>
        </form>`;
      } else if (activeTab === 'committee') {
        bodyHtml = `<div class="layout-side">
          <section class="card stack-sm">
            <h2 class="mb-0">${esc(t('evd_com_members'))}</h2>
            <div class="table-wrap">
              <table>
                <thead><tr><th>${esc(t('full_name'))}</th><th>Comité</th><th>${esc(t('role_label'))}</th><th>${esc(t('institution'))}</th><th>${esc(t('status'))}</th>${canManageCommittee ? '<th></th>' : ''}</tr></thead>
                <tbody>
                  ${committee.map((m) => `<tr>
                    <td>${m.user_id ? `<a href="/cv.html?id=${encodeURIComponent(m.user_id)}" target="_blank" rel="noopener" class="committee-link"><strong>${esc(m.full_name)}</strong></a>` : `<strong>${esc(m.full_name)}</strong>`}${m.email ? `<div class="mono small muted">${esc(m.email)}</div>` : ''}</td>
                    <td class="small">${esc(m.committee === 'organization' ? 'Organisation' : 'Scientifique')}</td>
                    <td><span class="chip ${['chair', 'org_chair'].includes(m.role) ? 'brand' : ''}">${esc(tl('committeeRole', m.role))}</span>${m.specialty ? `<div class="small muted mt-1">${esc(m.specialty)}</div>` : ''}</td>
                    <td class="small">${esc(m.affiliation)}</td>
                    <td>${m.accepted_at ? `<span class="chip ok">${esc(t('active_label'))}</span>` : `<span class="chip warn">${esc(t('invited_label'))}</span>`}</td>
                    ${canManageCommittee ? `<td><button type="button" class="btn outline sm del-member" data-mid="${m.id}">${esc(t('remove'))}</button></td>` : ''}
                  </tr>`).join('') || `<tr><td colspan="6" class="muted">${esc(t('com_empty'))}</td></tr>`}
                </tbody>
              </table>
            </div>
          </section>

          ${canManageCommittee ? `
            <form id="com-form" class="card stack-sm">
              <h2 class="mb-0">${esc(t('evd_com_add'))}</h2>
              <div class="field">
                <label for="com-search">${esc(t('evd_com_search'))}</label>
                <input id="com-search" type="search">
                <div id="com-suggestions" class="stack-sm"></div>
              </div>
              <div class="field">
                <label for="com-committee">Comité *</label>
                <select id="com-committee" name="committee">
                  <option value="scientific">Comité scientifique</option>
                  <option value="organization">Comité d'organisation</option>
                </select>
              </div>
              <div class="field">
                <label for="com-role">${esc(t('role_label'))} *</label>
                <select id="com-role" name="role">
                  <option value="reviewer">${esc(tl('committeeRole', 'reviewer'))}</option>
                  <option value="chair">${esc(tl('committeeRole', 'chair'))}</option>
                </select>
              </div>
              <div class="field"><label for="com-email">${esc(t('email'))} *</label><input id="com-email" name="email" type="email" required></div>
              <div class="field"><label for="com-name">${esc(t('full_name'))} *</label><input id="com-name" name="full_name" type="text" required minlength="3"></div>
              <div class="field"><label for="com-aff">${esc(t('institution'))} *</label><input id="com-aff" name="affiliation" type="text" required minlength="2"></div>
              <div class="field"><label for="com-spec">Spécialité / Domaine (ex : IA, Cybersécurité)</label><input id="com-spec" name="specialty" type="text" placeholder="Intelligence Artificielle, Sécurité..."></div>
              <label class="row"><input type="checkbox" id="com-ext" name="is_external" class="w-auto"> <span>${esc(t('evd_com_ext'))}</span></label>
              <div id="com-result"></div>
              <button type="submit" class="btn block">${esc(t('evd_com_btn'))}</button>
            </form>` : ''}
        </div>`;
      } else if (activeTab === 'collaborators') {
        bodyHtml = `<div class="layout-side">
          <section class="card stack-sm">
            <div>
              <h2 class="mb-0">${esc(t('col_title'))}</h2>
              <p class="small muted mb-0">${esc(t('col_sub'))}</p>
            </div>
            <div class="table-wrap">
              <table>
                <thead><tr><th>${esc(t('full_name'))}</th><th>${esc(t('col_role'))}</th><th>${esc(t('col_rights'))}</th>${access.managePrimary ? '<th></th>' : ''}</tr></thead>
                <tbody>
                  ${collaborators.map((c) => `<tr>
                    <td><strong>${esc(c.full_name)}</strong>${c.email ? `<div class="mono small muted">${esc(c.email)}</div>` : ''}<div class="small muted">${esc(c.institution || '')}</div></td>
                    <td><span class="chip brand">${esc(tl('collabRole', c.collab_role))}</span></td>
                    <td>
                      <div class="row">
                        ${c.can_edit_event ? `<span class="chip ok">${esc(t('col_right_edit'))}</span>` : ''}
                        ${c.can_triage_req ? `<span class="chip info">${esc(t('col_right_req'))}</span>` : ''}
                        ${c.can_ai_assist ? `<span class="chip info">${esc(t('col_right_ai'))}</span>` : ''}
                        ${c.can_logistics ? `<span class="chip">${esc(t('col_right_log'))}</span>` : ''}
                      </div>
                    </td>
                    ${access.managePrimary ? `<td><button type="button" class="btn outline sm del-collab" data-cid="${c.id}">${esc(t('remove'))}</button></td>` : ''}
                  </tr>`).join('') || `<tr><td colspan="4" class="muted">${esc(t('col_empty'))}</td></tr>`}
                </tbody>
              </table>
            </div>
          </section>
          ${access.managePrimary ? `
            <form id="collab-form" class="card stack-sm">
              <h2 class="mb-0">${esc(t('col_add'))}</h2>
              <div class="field">
                <label for="col-search">${esc(t('col_search'))}</label>
                <input id="col-search" type="search">
                <div id="col-suggestions" class="stack-sm"></div>
              </div>
              <div class="field"><label for="col-email">${esc(t('email'))} *</label><input id="col-email" name="email" type="email" required></div>
              <div class="field">
                <label for="col-role">${esc(t('col_role'))} *</label>
                <select id="col-role" name="collab_role">
                  <option value="co_organizer">${esc(tl('collabRole', 'co_organizer'))}</option>
                  <option value="request_coordinator">${esc(tl('collabRole', 'request_coordinator'))}</option>
                  <option value="scientific_secretary">${esc(tl('collabRole', 'scientific_secretary'))}</option>
                  <option value="logistics_coordinator">${esc(tl('collabRole', 'logistics_coordinator'))}</option>
                </select>
              </div>
              <div class="stack-sm small">
                <label class="row"><input type="checkbox" id="col-r-edit" class="w-auto" checked> <span>${esc(t('col_right_edit'))}</span></label>
                <label class="row"><input type="checkbox" id="col-r-req" class="w-auto" checked> <span>${esc(t('col_right_req'))}</span></label>
                <label class="row"><input type="checkbox" id="col-r-ai" class="w-auto" checked> <span>${esc(t('col_right_ai'))}</span></label>
                <label class="row"><input type="checkbox" id="col-r-log" class="w-auto" checked> <span>${esc(t('col_right_log'))}</span></label>
              </div>
              <div id="collab-err"></div>
              <button type="submit" class="btn block">${esc(t('col_add_btn'))}</button>
            </form>` : ''}
        </div>`;
      } else if (activeTab === 'requests') {
        bodyHtml = `<div id="requests-tab-root"><div class="card muted">${esc(t('loading'))}</div></div>`;
      } else if (activeTab === 'submissions') {
        bodyHtml = `<div id="chair-tab-root"><div class="card muted">${esc(t('loading'))}</div></div>`;
      } else if (activeTab === 'program') {
        const prog = await api(`/api/events/${ev.id}/program`);
        const spList = prog.speakers || speakers || [];
        bodyHtml = `<div class="stack">
          <div class="card stack-sm">
            <div class="row between">
              <h2 class="mb-0">Conférenciers invités (PR-02) — ${spList.length}</h2>
            </div>
            <div id="speakers-list" class="stack-sm">
              ${spList.map((sp) => `<div class="card-soft row between">
                <div><strong>${esc(sp.full_name)}</strong> <span class="small muted">(${esc(sp.affiliation)})</span> — « ${esc(sp.talk_title)} » <span class="chip">${esc(sp.delivery_mode === 'remote' ? 'À distance' : 'Sur place')}</span></div>
                <div class="row">
                  <button type="button" class="btn outline sm visa-letter-btn" data-spid="${sp.id}">Lettre Visa PDF</button>
                  <button type="button" class="btn outline sm del-speaker" data-spid="${sp.id}">${esc(t('remove'))}</button>
                </div>
              </div>`).join('') || `<p class="small muted mb-0">${esc(t('none'))}</p>`}
            </div>
            <form id="speaker-form" class="form-grid mt-1">
              <input id="sp-name" type="text" placeholder="Nom complet *" required>
              <input id="sp-aff" type="text" placeholder="Établissement *" required>
              <input id="sp-email" type="email" placeholder="E-mail (opt.)">
              <input id="sp-title" type="text" placeholder="Titre de l'intervention *" required>
              <select id="sp-mode"><option value="presential">Sur place</option><option value="remote">À distance</option></select>
              <button type="submit" class="btn outline sm">+ Ajouter invité</button>
            </form>
          </div>

          <div class="card stack">
            <div class="row between">
              <div>
                <h2 class="mb-0">${esc(t('evd_prog_title'))}</h2>
                <p class="small muted mb-0">${prog.accepted.length} ${esc(tl('decision', 'accepted'))} · ${spList.length} invité(s)</p>
              </div>
              <div class="row">
                <button type="button" id="add-session-btn" class="btn outline sm">${esc(t('evd_prog_add_sess'))}</button>
                <button type="button" id="save-program-btn" class="btn sm">${esc(t('evd_prog_save'))}</button>
              </div>
            </div>
            <div id="prog-error"></div>
            <div id="prog-sessions" class="stack">
              ${(prog.sessions || []).map((s, si) => renderSessionEditor(s, si, prog.accepted, spList, ev)).join('') || `<p class="muted small">${esc(t('prog_empty'))}</p>`}
            </div>
          </div>
        </div>`;
      } else if (activeTab === 'registrations') {
        const regRes = await api(`/api/events/${ev.id}/registrations`);
        const st = regRes.stats;
        bodyHtml = `<div class="stack">
          <div class="grid-4">
            <div class="card metric-card"><div><div class="small muted">${esc(t('evd_reg_total'))}</div><div class="metric-val">${st.registered}</div></div></div>
            <div class="card metric-card"><div><div class="small muted">${esc(t('evd_reg_paid'))}</div><div class="metric-val">${st.paid}${st.waitlisted ? ` (+${st.waitlisted} attente)` : ''}</div></div></div>
            <div class="card metric-card"><div><div class="small muted">${esc(t('evd_reg_present'))}</div><div class="metric-val">${st.present} (${st.attendanceRate}%)</div></div></div>
            <div class="card metric-card"><div><div class="small muted">${esc(t('evd_reg_revenue'))}</div><div class="metric-val mono">${esc(formatMoney(st.revenue))}</div></div></div>
          </div>
          ${st.meals ? `<div class="alert info small">Logistique pauses-café &amp; repas (Bonus) : <strong>${st.meals.coffee_breaks || 0} pauses-café</strong> · <strong>${st.meals.meals_needed || 0} repas</strong> · ${(st.meals.byDietary || []).map((d) => `${d.need}: ${d.count}`).join(' · ')}${st.meals.accessibility_count ? ` · ${st.meals.accessibility_count} besoin(s) PMR/accessibilité` : ''}</div>` : ''}
          <div class="card stack-sm">
            <div class="row between">
              <h2 class="mb-0">${esc(t('evd_reg_list'))}</h2>
              <div class="row">
                ${access.logistics ? `<a href="#/checkin" class="btn navy sm">${icon('qr', 'icon')} ${esc(t('evd_reg_checkin_btn'))}</a>` : ''}
                <a href="/api/events/${ev.id}/registrations?format=csv" class="btn outline sm">${icon('download', 'icon')} ${esc(t('evd_reg_csv'))}</a>
              </div>
            </div>
            <div class="table-wrap">
              <table>
                <thead><tr><th>${esc(t('full_name'))}</th><th>${esc(t('institution'))}</th><th>${esc(t('category'))}</th><th>Mode</th><th>${esc(t('amount'))}</th><th>${esc(t('accomm_col'))}</th><th>${esc(t('verify_payment'))}</th><th>${esc(t('verify_presence'))}</th>${regRes.full_access ? '<th>PDF</th>' : ''}</tr></thead>
                <tbody>
                  ${regRes.registrations.map((r) => `<tr>
                    <td><strong>${esc(r.full_name)}</strong>${r.email ? `<div class="small muted">${esc(r.email)}</div>` : ''}${r.sponsored_by_name ? `<span class="chip info">${esc(t('reg_sponsored_chip', { name: r.sponsored_by_name }))}</span>` : ''}</td>
                    <td class="small">${esc(r.institution)}</td>
                    <td>${esc(tl('category', r.category))}</td>
                    <td class="small">${esc(r.attendance_mode === 'online' ? 'En ligne' : 'Présentiel')}</td>
                    <td class="mono">${esc(formatMoney(r.amount))}</td>
                    <td class="small">${r.residence_name ? `${esc(r.residence_name)} (${r.nights})` : esc(t('none'))}</td>
                    <td><span class="chip ${r.status === 'paid' ? 'ok' : r.status === 'waitlisted' ? 'info' : r.status === 'cancelled' ? 'danger' : 'warn'}">${esc(r.status === 'paid' ? t('paid') : r.status === 'waitlisted' ? "Liste d'attente" : r.status === 'cancelled' ? t('cancel') : t('pending_short'))}</span></td>
                    <td>${r.present ? `<span class="chip ok">${esc(t('present_label'))}</span>` : `<span class="chip">${esc(t('absent_label'))}</span>`}</td>
                    ${regRes.full_access ? `<td><div class="row">${r.badge_url ? `<a href="${esc(r.badge_url)}" target="_blank" rel="noopener" class="btn outline sm">Badge</a>` : ''}${r.attestation_url ? `<a href="${esc(r.attestation_url)}" target="_blank" rel="noopener" class="btn sm">Attest.</a>` : ''}</div></td>` : ''}
                  </tr>`).join('') || `<tr><td colspan="9" class="muted">${esc(t('reg_empty'))}</td></tr>`}
                </tbody>
              </table>
            </div>
          </div>
        </div>`;
      } else if (activeTab === 'closure') {
        const docsRes = await api(`/api/events/${ev.id}/documents`);
        bodyHtml = `<div class="layout-side">
          <div class="stack">
            <section class="card stack-sm">
              <h2 class="mb-0">Éditions MVP (M6)</h2>
              <div id="editions-error"></div>
              <div class="grid-2">
                <button type="button" class="btn outline edition-btn" data-kind="program_pdf">Programme PDF (D-01)</button>
                <button type="button" class="btn outline edition-btn" data-kind="abstracts_book">Livre des résumés (D-02)</button>
                <button type="button" class="btn outline edition-btn" data-kind="participants_list">Liste participants PDF (D-04)</button>
                <button type="button" class="btn outline edition-btn" data-kind="attendance_sheet">Feuille d'émargement (D-04)</button>
              </div>
            </section>
            ${access.manage ? `
              <section class="card stack-sm">
                <h2 class="mb-0">${esc(t('evd_closure_title'))}</h2>
                <div id="m7-error"></div>
                <div class="grid-2">
                  <button type="button" class="btn secondary m7-action" data-act="close" ${ev.status === 'closed' ? 'disabled' : ''}>${esc(t('evd_close_btn'))}</button>
                  <button type="button" class="btn m7-action" data-act="proceedings">${esc(t('evd_proc_btn'))}</button>
                  <button type="button" class="btn navy m7-action" data-act="bib">${esc(t('evd_bib_btn'))}</button>
                  <button type="button" class="btn navy m7-action" data-act="asjp">${esc(t('evd_asjp_btn'))}</button>
                  <button type="button" class="btn outline m7-action field-full" data-act="final-report">${esc(t('evd_report_btn'))}</button>
                </div>
                <dl class="kv mt-1">
                  <dt>BIB</dt><dd class="mono">${esc(ev.bib_reference || t('none'))}</dd>
                  <dt>ASJP (DOI)</dt><dd class="mono">${esc(ev.asjp_doi || t('none'))}</dd>
                </dl>
              </section>` : ''}
            <section class="card stack-sm">
              <h2 class="mb-0">${esc(t('evd_docs_gen'))}</h2>
              ${(docsRes.documents || []).map((d) => `
                <div class="card-soft row between">
                  <div>
                    <strong>${esc(d.label)}</strong>${d.holder_name && d.target_type !== 'event' ? ` — <span class="small">${esc(d.holder_name)}</span>` : ''}
                    <div class="mono small muted">${esc(d.verification_code)}</div>
                  </div>
                  <div class="row">
                    <a href="/verify.html?code=${encodeURIComponent(d.verification_code)}" target="_blank" rel="noopener" class="btn outline sm">${icon('qr', 'icon')} ${esc(t('verify'))}</a>
                    <a href="${esc(d.url)}" target="_blank" rel="noopener" class="btn sm">${icon('download', 'icon')} PDF</a>
                  </div>
                </div>`).join('') || `<p class="muted small mb-0">${esc(t('none'))}</p>`}
            </section>
          </div>
          <aside class="card stack-sm">
            <h2 class="mb-0">${esc(t('evd_closure_timeline'))}</h2>
            ${renderTimeline(w4)}
          </aside>
        </div>`;
      }

      container.innerHTML = `<div class="stack">${headerHtml}${bodyHtml}</div>`;

      qsa('[data-tab]', container).forEach((btn) => {
        btn.addEventListener('click', () => {
          activeTab = btn.dataset.tab;
          load();
        });
      });
      qsa('[data-switch-tab]', container).forEach((btn) => {
        btn.addEventListener('click', () => {
          activeTab = btn.dataset.switchTab;
          load();
        });
      });

      qs('#ev-duplicate-btn', container)?.addEventListener('click', async () => {
        try {
          const out = await api(`/api/events/${ev.id}/duplicate`, { method: 'POST', body: {} });
          toast('Nouvelle édition créée en brouillon (EV-09).', 'ok');
          window.location.hash = `#/events/${out.id}`;
        } catch (err) {
          toast(err.message, 'danger');
        }
      });

      qs('#partner-form', container)?.addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          await api(`/api/events/${ev.id}/partners`, {
            method: 'POST',
            body: {
              name: qs('#pt-name', container).value.trim(),
              kind: qs('#pt-kind', container).value,
              contribution_amount: Number(qs('#pt-amt', container).value || 0),
              website: qs('#pt-web', container).value.trim() || null,
            },
          });
          toast('Partenaire ajouté', 'ok');
          await load();
        } catch (err) {
          toast(err.message, 'danger');
        }
      });

      qsa('.del-partner', container).forEach((btn) => {
        btn.addEventListener('click', async () => {
          try {
            await api(`/api/events/${ev.id}/partners/${btn.dataset.pid}`, { method: 'DELETE' });
            toast('Partenaire retiré', 'ok');
            await load();
          } catch (err) {
            toast(err.message, 'danger');
          }
        });
      });

      qs('#status-change-form', container)?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        try {
          const out = await api(`/api/events/${ev.id}/status-change`, {
            method: 'POST',
            body: {
              action: fd.get('action'),
              reason: fd.get('reason'),
              new_start_date: fd.get('new_start_date') || null,
              new_end_date: fd.get('new_end_date') || null,
            },
          });
          toast(`Statut mis à jour (${out.notified} personne(s) notifiée(s))`, 'ok');
          await load();
        } catch (err) {
          toast(err.message, 'danger');
        }
      });

      if (activeTab === 'requests') {
        await renderRequestsTab(qs('#requests-tab-root', container), ev.id, session);
      }

      if (activeTab === 'collaborators') {
        qsa('.del-collab', container).forEach((btn) => {
          btn.addEventListener('click', async () => {
            try {
              await api(`/api/events/${ev.id}/collaborators/${btn.dataset.cid}`, { method: 'DELETE' });
              toast(t('op_saved'), 'ok');
              await load();
            } catch (err) {
              toast(err.message, 'danger');
            }
          });
        });

        const presetMap = {
          co_organizer: [true, true, true, true],
          request_coordinator: [false, true, true, true],
          scientific_secretary: [false, true, true, false],
          logistics_coordinator: [false, false, false, true],
        };
        const roleSel = qs('#col-role', container);
        if (roleSel) {
          roleSel.addEventListener('change', () => {
            const p = presetMap[roleSel.value] || presetMap.request_coordinator;
            qs('#col-r-edit', container).checked = p[0];
            qs('#col-r-req', container).checked = p[1];
            qs('#col-r-ai', container).checked = p[2];
            qs('#col-r-log', container).checked = p[3];
          });
        }

        const cSearch = qs('#col-search', container);
        if (cSearch) {
          cSearch.addEventListener('input', debounce(async () => {
            const q = cSearch.value.trim();
            const box = qs('#col-suggestions', container);
            if (q.length < 2) { box.innerHTML = ''; return; }
            const res = await api(`/api/users/search?q=${encodeURIComponent(q)}`).catch(() => ({ users: [] }));
            box.innerHTML = (res.users || []).map((u) => `
              <button type="button" class="demo-btn pick-collab" data-email="${esc(u.email)}">
                <span><strong>${esc(u.full_name)}</strong> <span class="small muted">(${esc(u.email)})</span></span>
                <span class="chip">${esc(tl('role', u.role))}</span>
              </button>`).join('');
            qsa('.pick-collab', box).forEach((b) => {
              b.addEventListener('click', () => {
                qs('#col-email', container).value = b.dataset.email;
                box.innerHTML = '';
              });
            });
          }, 300));
        }

        const colForm = qs('#collab-form', container);
        if (colForm) {
          colForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            try {
              await api(`/api/events/${ev.id}/collaborators`, {
                method: 'POST',
                body: {
                  email: qs('#col-email', container).value.trim(),
                  collab_role: qs('#col-role', container).value,
                  can_edit_event: qs('#col-r-edit', container).checked,
                  can_triage_req: qs('#col-r-req', container).checked,
                  can_ai_assist: qs('#col-r-ai', container).checked,
                  can_logistics: qs('#col-r-log', container).checked,
                },
              });
              toast(t('op_saved'), 'ok');
              await load();
            } catch (err) {
              qs('#collab-err', container).innerHTML = formatErrorAlert(err);
            }
          });
        }
      }

      if (activeTab === 'submissions') {
        await renderChairTab(qs('#chair-tab-root', container), ev.id, session);
      }

      if (activeTab === 'edit') {
        bindEventForm({
          container,
          existingId: ev.id,
          eventStatus: ev.status,
          roomReservationRef: ev.room_reservation_ref,
          onSubmitted: () => { activeTab = 'overview'; load(); },
        });
      }

      if (activeTab === 'validate') {
        const aiBtn = qs('#val-ai-assist', container);
        if (aiBtn) {
          aiBtn.addEventListener('click', async () => {
            aiBtn.disabled = true;
            try {
              const brief = await api(`/api/events/${ev.id}/ai/validate-assist`);
              qs('#val-opinion', container).value = access.validateN3 ? brief.suggested_n3_opinion : brief.suggested_n2_opinion;
              toast(`Aide IA appliquée (maturité ${brief.readiness_score}%)`, 'ok');
            } catch (err) {
              toast(err.message, 'danger');
            } finally {
              aiBtn.disabled = false;
            }
          });
        }
        const isFinal = access.validateN3 || (access.validateN2 && !circuit.includes('N3'));
        qsa('#val-form .radio-card input', container).forEach((inp) => {
          inp.addEventListener('change', () => {
            qsa('#val-form .radio-card', container).forEach((c) => c.classList.remove('selected'));
            inp.closest('.radio-card')?.classList.add('selected');
          });
        });
        qs('#val-form', container).addEventListener('submit', async (e) => {
          e.preventDefault();
          const fd = new FormData(e.currentTarget);
          const payload = {
            decision: fd.get('decision'),
            opinion: fd.get('opinion'),
            ...(!isFinal && fd.get('resources') ? { resources: fd.get('resources') } : {}),
            ...(isFinal && fd.get('allocated_budget') != null && fd.get('allocated_budget') !== '' ? { allocated_budget: Number(fd.get('allocated_budget')) } : {}),
            ...(isFinal && fd.get('budget_code') ? { budget_code: fd.get('budget_code') } : {}),
          };
          qs('#val-submit', container).disabled = true;
          try {
            await api(`/api/events/${ev.id}/validate`, { method: 'POST', body: payload });
            toast(t('op_saved'), 'ok');
            activeTab = 'overview';
            await load();
          } catch (err) {
            qs('#val-error', container).innerHTML = formatErrorAlert(err);
            qs('#val-submit', container).disabled = false;
          }
        });
      }

      if (activeTab === 'committee') {
        const comSel = qs('#com-committee', container);
        const roleSel = qs('#com-role', container);
        if (comSel && roleSel) {
          const syncRoles = () => {
            const opts = comSel.value === 'organization'
              ? ['org_chair', 'treasurer', 'logistics', 'communication', 'volunteer']
              : ['reviewer', 'chair'];
            roleSel.innerHTML = opts.map((r) => `<option value="${r}">${esc(tl('committeeRole', r))}</option>`).join('');
          };
          comSel.addEventListener('change', syncRoles);
        }

        qsa('.del-member', container).forEach((btn) => {
          btn.addEventListener('click', async () => {
            try {
              await api(`/api/events/${ev.id}/committee/${btn.dataset.mid}`, { method: 'DELETE' });
              toast(t('op_saved'), 'ok');
              await load();
            } catch (err) {
              toast(err.message, 'danger');
            }
          });
        });

        const searchInp = qs('#com-search', container);
        if (searchInp) {
          searchInp.addEventListener('input', debounce(async () => {
            const q = searchInp.value.trim();
            const box = qs('#com-suggestions', container);
            if (q.length < 2) { box.innerHTML = ''; return; }
            const res = await api(`/api/users/search?q=${encodeURIComponent(q)}`).catch(() => ({ users: [] }));
            box.innerHTML = (res.users || []).map((u) => `
              <button type="button" class="demo-btn pick-user" data-email="${esc(u.email)}" data-name="${esc(u.full_name)}" data-aff="${esc(u.institution || 'UBMA')}" data-spec="${esc(u.specialty || '')}">
                <span><strong>${esc(u.full_name)}</strong> <span class="small muted">(${esc(u.email)})</span>${u.specialty ? `<div class="small muted">${esc(u.specialty)}</div>` : ''}</span>
                <span class="chip">${esc(tl('role', u.role))}</span>
              </button>`).join('');
            qsa('.pick-user', box).forEach((b) => {
              b.addEventListener('click', () => {
                qs('#com-email', container).value = b.dataset.email;
                qs('#com-name', container).value = b.dataset.name;
                qs('#com-aff', container).value = b.dataset.aff;
                if (qs('#com-spec', container)) qs('#com-spec', container).value = b.dataset.spec || '';
                qs('#com-ext', container).checked = false;
                box.innerHTML = '';
              });
            });
          }, 300));
        }

        const comForm = qs('#com-form', container);
        if (comForm) {
          comForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            const fd = new FormData(comForm);
            const payload = {
              email: fd.get('email'),
              full_name: fd.get('full_name'),
              affiliation: fd.get('affiliation'),
              specialty: fd.get('specialty') || null,
              committee: fd.get('committee'),
              role: fd.get('role'),
              is_external: qs('#com-ext', container).checked,
            };
            try {
              const out = await api(`/api/events/${ev.id}/committee`, { method: 'POST', body: payload });
              toast(t('op_saved'), 'ok');
              if (out.invite_link) {
                qs('#com-result', container).innerHTML = `<div class="alert ok small"><a href="${esc(out.invite_link)}" target="_blank">${esc(out.invite_link)}</a></div>`;
              } else {
                await load();
              }
            } catch (err) {
              qs('#com-result', container).innerHTML = formatErrorAlert(err);
            }
          });
        }
      }

      if (activeTab === 'program') {
        const progData = await api(`/api/events/${ev.id}/program`);
        const spList = progData.speakers || [];
        const spForm = qs('#speaker-form', container);
        if (spForm) {
          spForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            try {
              await api(`/api/events/${ev.id}/speakers`, {
                method: 'POST',
                body: {
                  full_name: qs('#sp-name', container).value.trim(),
                  affiliation: qs('#sp-aff', container).value.trim(),
                  email: qs('#sp-email', container).value.trim() || null,
                  talk_title: qs('#sp-title', container).value.trim(),
                  delivery_mode: qs('#sp-mode', container).value,
                },
              });
              toast(t('op_saved'), 'ok');
              await load();
            } catch (err) {
              toast(err.message, 'danger');
            }
          });
        }
        qsa('.visa-letter-btn', container).forEach((btn) => {
          btn.addEventListener('click', async () => {
            btn.disabled = true;
            try {
              const res = await api(`/api/events/${ev.id}/speakers/${btn.dataset.spid}/letter`, { method: 'POST', body: {} });
              toast("Lettre d'invitation générée", 'ok');
              window.open(res.url, '_blank', 'noopener');
              await load();
            } catch (err) {
              toast(err.message, 'danger');
              btn.disabled = false;
            }
          });
        });
        qsa('.del-speaker', container).forEach((btn) => {
          btn.addEventListener('click', async () => {
            try {
              await api(`/api/events/${ev.id}/speakers/${btn.dataset.spid}`, { method: 'DELETE' });
              toast(t('op_saved'), 'ok');
              await load();
            } catch (err) {
              toast(err.message, 'danger');
            }
          });
        });

        const sessionsWrap = qs('#prog-sessions', container);
        qs('#add-session-btn', container).addEventListener('click', () => {
          const idx = qsa('.sess-card', sessionsWrap).length;
          const div = document.createElement('div');
          div.innerHTML = renderSessionEditor({ title: '', session_type: 'oral', day: (ev.start_date || '').slice(0, 10), start_time: '09:00', end_time: '12:00', room: ev.room_code || '', visio_url: '', chair_name: '', items: [] }, idx, progData.accepted, spList, ev);
          if (sessionsWrap.querySelector('p')) sessionsWrap.innerHTML = '';
          sessionsWrap.appendChild(div.firstElementChild);
        });
        sessionsWrap.addEventListener('click', (e) => {
          if (e.target.closest('.rem-sess')) e.target.closest('.sess-card')?.remove();
          if (e.target.closest('.rem-item')) e.target.closest('.prog-item-row')?.remove();
          const addIt = e.target.closest('.add-item-btn');
          if (addIt) {
            const box = addIt.closest('.sess-card').querySelector('.sess-items');
            const firstSub = progData.accepted[0];
            const firstSp = !firstSub && spList[0];
            const row = document.createElement('div');
            row.innerHTML = renderItemRow({
              submission_id: firstSub?.id || null,
              speaker_id: firstSp?.id || null,
              presenter_name: firstSub?.first_author || firstSp?.full_name || '',
              delivery_mode: firstSp?.delivery_mode || 'presential',
              start_time: '09:30',
              end_time: '10:00',
            }, progData.accepted, spList);
            box.appendChild(row.firstElementChild);
          }
        });
        qs('#save-program-btn', container).addEventListener('click', async () => {
          const sessions = qsa('.sess-card', sessionsWrap).map((card) => ({
            title: card.querySelector('.s-title').value.trim(),
            session_type: card.querySelector('.s-type').value,
            day: card.querySelector('.s-day').value,
            start_time: card.querySelector('.s-start').value,
            end_time: card.querySelector('.s-end').value,
            room: card.querySelector('.s-room').value.trim() || null,
            visio_url: card.querySelector('.s-visio').value.trim() || null,
            chair_name: card.querySelector('.s-chair').value.trim() || null,
            items: qsa('.prog-item-row', card).map((r) => {
              const target = r.querySelector('.i-target').value;
              const isSp = target.startsWith('sp:');
              return {
                submission_id: !isSp && target ? Number(target.replace('sub:', '')) : null,
                speaker_id: isSp ? Number(target.replace('sp:', '')) : null,
                presenter_name: r.querySelector('.i-pres').value.trim(),
                delivery_mode: r.querySelector('.i-mode').value,
                start_time: r.querySelector('.i-start').value,
                end_time: r.querySelector('.i-end').value,
              };
            }),
          }));
          try {
            await api(`/api/events/${ev.id}/program`, { method: 'PUT', body: { sessions } });
            toast(t('op_saved'), 'ok');
            await load();
          } catch (err) {
            qs('#prog-error', container).innerHTML = formatErrorAlert(err);
          }
        });
      }

      if (activeTab === 'closure') {
        qsa('.edition-btn', container).forEach((btn) => {
          btn.addEventListener('click', async () => {
            btn.disabled = true;
            try {
              const doc = await api(`/api/events/${ev.id}/editions`, { method: 'POST', body: { kind: btn.dataset.kind } });
              toast(t('op_saved'), 'ok');
              window.open(doc.url, '_blank', 'noopener');
              await load();
            } catch (err) {
              qs('#editions-error', container).innerHTML = formatErrorAlert(err);
              btn.disabled = false;
            }
          });
        });
        qsa('.m7-action', container).forEach((btn) => {
          btn.addEventListener('click', async () => {
            btn.disabled = true;
            try {
              await api(`/api/events/${ev.id}/${btn.dataset.act}`, { method: 'POST', body: {} });
              toast(t('op_saved'), 'ok');
              await load();
            } catch (err) {
              qs('#m7-error', container).innerHTML = formatErrorAlert(err);
              btn.disabled = false;
            }
          });
        });
      }
    } catch (err) {
      container.innerHTML = formatErrorAlert(err);
    }
  };

  await load();
}

function renderItemRow(it, accepted, speakers = []) {
  const curVal = it.speaker_id ? `sp:${it.speaker_id}` : it.submission_id ? `sub:${it.submission_id}` : '';
  return `<div class="row prog-item-row">
    <select class="i-target flex-2">
      ${accepted.map((a) => `<option value="sub:${a.id}" ${curVal === `sub:${a.id}` ? 'selected' : ''}>${esc(a.number)} — ${esc(a.title.slice(0, 45))}</option>`).join('')}
      ${speakers.map((sp) => `<option value="sp:${sp.id}" ${curVal === `sp:${sp.id}` ? 'selected' : ''}>INVITÉ — ${esc(sp.full_name)}</option>`).join('')}
    </select>
    <input type="text" class="i-pres flex-1" placeholder="${esc(t('full_name'))}" value="${esc(it.presenter_name || '')}">
    <select class="i-mode w-sm">
      <option value="presential" ${(it.delivery_mode || 'presential') === 'presential' ? 'selected' : ''}>Sur place</option>
      <option value="remote" ${it.delivery_mode === 'remote' ? 'selected' : ''}>À distance</option>
    </select>
    <input type="time" class="i-start w-sm" value="${esc(it.start_time || '09:30')}">
    <input type="time" class="i-end w-sm" value="${esc(it.end_time || '10:00')}">
    <button type="button" class="btn outline sm rem-item">✕</button>
  </div>`;
}

function renderSessionEditor(s, idx, accepted, speakers, ev) {
  const hasTargets = accepted.length > 0 || speakers.length > 0;
  return `<div class="card-soft stack-sm sess-card" data-idx="${idx}">
    <div class="row between">
      <strong>${esc(t('session_label'))}</strong>
      <button type="button" class="btn outline sm rem-sess">${esc(t('del_session_btn'))}</button>
    </div>
    <div class="form-grid">
      <div class="field"><label>${esc(t('title'))} *</label><input type="text" class="s-title" value="${esc(s.title || '')}"></div>
      <div class="field"><label>Type</label>
        <select class="s-type">
          <option value="oral" ${(s.session_type || 'oral') === 'oral' ? 'selected' : ''}>Orale</option>
          <option value="poster" ${s.session_type === 'poster' ? 'selected' : ''}>Posters</option>
          <option value="keynote" ${s.session_type === 'keynote' ? 'selected' : ''}>Conférence invitée</option>
        </select>
      </div>
      <div class="field"><label>${esc(t('day_label'))} *</label><input type="date" class="s-day" value="${esc((s.day || ev.start_date || '').slice(0, 10))}"></div>
      <div class="field"><label>${esc(t('start_time_label'))} *</label><input type="time" class="s-start" value="${esc(s.start_time || '09:00')}"></div>
      <div class="field"><label>${esc(t('end_time_label'))} *</label><input type="time" class="s-end" value="${esc(s.end_time || '12:00')}"></div>
      <div class="field"><label>${esc(t('room_label'))}</label><input type="text" class="s-room" value="${esc(s.room || '')}"></div>
      <div class="field"><label>Lien visio (RG-16)</label><input type="url" class="s-visio" placeholder="https://meet.jit.si/..." value="${esc(s.visio_url || '')}"></div>
      <div class="field"><label>${esc(t('ev_chair_badge'))}</label><input type="text" class="s-chair" value="${esc(s.chair_name || '')}"></div>
    </div>
    <div class="row between mt-1">
      <strong class="small">${esc(t('interventions_label'))}</strong>
      <button type="button" class="btn outline sm add-item-btn" ${!hasTargets ? 'disabled' : ''}>${esc(t('add_comm_btn'))}</button>
    </div>
    <div class="sess-items stack-sm">${(s.items || []).map((it) => renderItemRow(it, accepted, speakers)).join('')}</div>
  </div>`;
}
