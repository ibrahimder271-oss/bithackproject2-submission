import { api, formatDateRange, formatDateTime, formatMoney, regApi } from './api.js';
import { onLangChange, t, tl, translateStaticDom } from './i18n.js';
import { icon } from './icons.js';
import { initShell } from './shell.js';
import { esc, formatErrorAlert, qs, qsa, renderTimeline, toast } from './ui.js';

let currentSlug = '';
let currentToken = '';
let currentSession = null;

function readTokenFromHash() {
  const m = window.location.hash.match(/token=([^&]+)/);
  return m ? decodeURIComponent(m[1]) : '';
}

function renderRegistrationForm(ev, draft = null) {
  const allowedModes = ev.format === 'online' ? ['online'] : ev.format === 'presential' ? ['presential'] : ['presential', 'online'];
  const defaultMode = (draft?.attendance_mode && allowedModes.includes(draft.attendance_mode))
    ? draft.attendance_mode
    : (ev.presential_full && allowedModes.includes('online') ? 'online' : allowedModes[0]);

  const fees = ['presenter', 'listener', 'student'].map((cat) => {
    const f = ev.fees?.find((x) => x.category === cat);
    if (!f) return null;
    const amt = defaultMode === 'online' && f.amount_online != null ? Number(f.amount_online) : Number(f.amount);
    return {
      category: cat,
      label: tl('category', cat),
      amount: amt,
      amountPresential: Number(f.amount),
      amountOnline: f.amount_online != null ? Number(f.amount_online) : Number(f.amount),
    };
  }).filter(Boolean);

  const user = currentSession?.user;
  const selCat = draft?.category || fees[0]?.category || '';
  const selFee = fees.find((f) => f.category === selCat) || fees[0];

  const catDesc = (cat) => (cat === 'presenter'
    ? t('reg_presenter_desc')
    : cat === 'student'
      ? t('reg_student_desc')
      : t('reg_listener_desc'));

  return `<div class="layout-side">
    <form id="reg-form" class="card stack">
      ${allowedModes.length > 1 ? `
        <div>
          <h2 class="mb-0">Mode de participation (RG-16)</h2>
          <div class="grid-2 mt-1" id="mode-group">
            <label class="radio-card${defaultMode === 'presential' ? ' selected' : ''}">
              <input type="radio" name="attendance_mode" value="presential" ${defaultMode === 'presential' ? 'checked' : ''}>
              <div><strong>Présentiel</strong><div class="small muted">${ev.presential_full ? 'Complet — inscription possible en liste d’attente (IN-05)' : 'Sur place avec badge QR'}</div></div>
            </label>
            <label class="radio-card${defaultMode === 'online' ? ' selected' : ''}">
              <input type="radio" name="attendance_mode" value="online" ${defaultMode === 'online' ? 'checked' : ''}>
              <div><strong>En ligne</strong><div class="small muted">Lien personnel de visioconférence</div></div>
            </label>
          </div>
        </div>` : `<input type="hidden" name="attendance_mode" value="${esc(defaultMode)}">`}

      <div>
        <h2 class="mb-0">${esc(t('reg_step1'))}</h2>
        <p class="small muted mb-0">${esc(t('reg_step1_sub'))}</p>
      </div>
      <div class="stack-sm" id="cat-group">
        ${fees.map((f) => `
          <label class="radio-card${f.category === selFee?.category ? ' selected' : ''}">
            <input type="radio" name="category" value="${esc(f.category)}" ${f.category === selFee?.category ? 'checked' : ''} data-pres="${f.amountPresential}" data-on="${f.amountOnline}" data-amount="${f.amount}">
            <div class="row between flex-1">
              <div>
                <strong>${esc(f.label)}</strong>
                <div class="small muted">${esc(catDesc(f.category))}</div>
              </div>
              <strong class="mono fee-disp">${esc(formatMoney(f.amount))}</strong>
            </div>
          </label>`).join('')}
      </div>

      <div>
        <h2 class="mb-0">${esc(t('reg_step2'))}</h2>
        <p class="small muted mb-0">${esc(t('reg_step2_sub'))}</p>
      </div>

      <div class="form-grid">
        <div class="field">
          <label for="reg-name">${esc(t('full_name'))} *</label>
          <input id="reg-name" name="full_name" type="text" required minlength="3" maxlength="150" value="${esc(draft?.full_name ?? user?.full_name ?? '')}">
        </div>
        <div class="field">
          <label for="reg-email">${esc(t('email'))} *</label>
          <input id="reg-email" name="email" type="email" required value="${esc(draft?.email ?? user?.email ?? '')}">
        </div>
        <div class="field">
          <label for="reg-inst">${esc(t('institution'))} *</label>
          <input id="reg-inst" name="institution" type="text" required minlength="2" maxlength="200" value="${esc(draft?.institution ?? user?.institution ?? '')}">
        </div>
        <div class="field">
          <label for="reg-phone">${esc(t('reg_phone_opt'))}</label>
          <input id="reg-phone" name="phone" type="tel" value="${esc(draft?.phone ?? '')}">
        </div>
        <div class="field">
          <label for="reg-diet">Régime alimentaire (Bonus)</label>
          <select id="reg-diet" name="dietary_needs">
            <option value="standard">Standard</option>
            <option value="vegetarian">Végétarien</option>
            <option value="gluten_free">Sans gluten</option>
            <option value="diabetic">Diabétique</option>
            <option value="other">Autre</option>
          </select>
        </div>
        <div class="field">
          <label for="reg-acc-needs">Accessibilité / Besoins PMR (opt.)</label>
          <input id="reg-acc-needs" name="accessibility_needs" type="text" maxlength="250" placeholder="Ex : accès fauteuil roulant...">
        </div>
      </div>

      <label class="row small">
        <input type="checkbox" id="reg-meal" name="needs_meal" class="w-auto" checked>
        <span>Je souhaite bénéficier des pauses-café et repas prévus (calcul logistique).</span>
      </label>

      ${ev.presential_full ? `<label class="row small">
        <input type="checkbox" id="reg-waitlist" name="allow_waitlist" class="w-auto" checked>
        <span>La capacité présentielle est atteinte : m'inscrire automatiquement sur la liste d'attente (IN-05) si je choisis le présentiel.</span>
      </label>` : ''}

      <label class="row small">
        <input type="checkbox" id="reg-consent" name="consent" class="w-auto" required>
        <span>J'accepte le traitement de mes données personnelles pour la gestion de cette manifestation scientifique (loi 18-07, RG-12). *</span>
      </label>

      <div id="reg-error"></div>

      <div class="row between">
        <a href="/e/${encodeURIComponent(ev.slug)}" class="btn outline">${icon('arrowLeft', 'icon')} ${esc(t('reg_back_ev'))}</a>
        <button type="submit" class="btn navy lg" id="reg-submit-btn">${esc(t('reg_submit'))}</button>
      </div>
    </form>

    <aside class="stack">
      <section class="card stack-sm">
        <h2 class="mb-0">${esc(t('reg_summary'))}</h2>
        <div class="small muted">${esc(ev.title)}</div>
        <dl class="kv">
          <dt>${esc(t('dates'))}</dt><dd>${esc(formatDateRange(ev.start_date, ev.end_date))}</dd>
          <dt>${esc(t('location'))}</dt><dd>${esc(ev.location || 'UBMA Annaba')}</dd>
          <dt>Format</dt><dd>${esc(tl('eventFormat', ev.format || 'presential'))}</dd>
          <dt>${esc(t('reg_selected_fee'))}</dt><dd><strong id="summary-amount" class="mono">${esc(formatMoney(selFee?.amount || 0))}</strong></dd>
        </dl>
        ${ev.accommodation?.length ? `
          <hr>
          <div class="small"><strong>${esc(t('ev_accommodation'))} :</strong> ${ev.accommodation.length} ${esc(t('reg_acc_hint'))}</div>` : ''}
      </section>
    </aside>
  </div>`;
}

function renderDossier(data) {
  const { registration: reg, event: ev, fees = [], payments, documents, accommodation, requests = [], sponsored = [], timeline, visio_sessions: visioSessions = [] } = data;
  const isPaid = reg.status === 'paid';
  const isWaitlisted = reg.status === 'waitlisted';
  const isCancelled = reg.status === 'cancelled';
  const statusTone = isPaid ? 'ok' : isWaitlisted ? 'info' : isCancelled ? 'danger' : 'warn';
  const statusLabel = isPaid ? t('reg_paid_confirmed') : isWaitlisted ? "En liste d'attente (IN-05)" : isCancelled ? 'Annulée' : t('pending_payment');

  const docsHtml = documents.length
    ? `<div class="stack-sm">${documents.map((d) => `
        <div class="card-soft row between">
          <div>
            <strong>${esc(d.label)}</strong>
            <div class="mono muted">${esc(d.verification_code)}</div>
          </div>
          <div class="row">
            <a href="/verify.html?code=${encodeURIComponent(d.verification_code)}" class="btn outline sm" target="_blank" rel="noopener">${icon('qr', 'icon')} ${esc(t('verify'))}</a>
            <a href="${esc(d.url)}" class="btn sm" target="_blank" rel="noopener">${icon('download', 'icon')} ${esc(t('download_pdf'))}</a>
          </div>
        </div>`).join('')}</div>`
    : `<p class="muted small mb-0">${esc(t('reg_docs_empty'))}</p>`;

  const unpaidTargets = [
    ...(!isPaid && !isWaitlisted && !isCancelled ? [{ id: reg.id, label: `${t('reg_sponsor_me')} — ${reg.full_name}`, amount: Number(reg.amount) }] : []),
    ...sponsored
      .filter((sp) => sp.status !== 'paid' && sp.status !== 'cancelled')
      .map((sp) => ({ id: sp.id, label: `${sp.full_name} (${tl('category', sp.category)})`, amount: Number(sp.amount) })),
  ];
  const initialTotal = unpaidTargets.reduce((s, item) => s + item.amount, 0);

  const payHtml = !unpaidTargets.length
    ? (isPaid
      ? `<div class="card-soft small row between"><span>${esc(t('reg_tx_ref'))} : <strong class="mono">${esc(reg.transaction_ref || t('none'))}</strong></span><strong class="mono">${esc(formatMoney(reg.amount))}</strong></div>`
      : isWaitlisted
        ? `<div class="alert info small">Vous êtes en <strong>liste d'attente (IN-05)</strong>. Dès qu'une place en présentiel se libère, vous serez notifié(e) et pourrez finaliser le paiement.</div>`
        : `<div class="alert danger small">Cette inscription a été annulée.</div>`)
    : `<form id="pay-form" class="stack-sm">
         ${unpaidTargets.length > 1 || isPaid ? `
           <div class="stack-sm">
             <div class="small"><strong>${esc(t('reg_sponsor_select_label'))}</strong></div>
             ${unpaidTargets.map((item) => `
               <label class="card-soft row between">
                 <span class="row"><input type="checkbox" class="pay-target-cb w-auto" value="${item.id}" data-amount="${item.amount}" checked> <span>${esc(item.label)}</span></span>
                 <strong class="mono">${esc(formatMoney(item.amount))}</strong>
               </label>`).join('')}
           </div>` : `<input type="hidden" class="pay-target-single" value="${unpaidTargets[0].id}">`}
         <p class="small muted mb-0">${esc(t('reg_choose_gw'))} <strong id="pay-total-lbl" class="mono">${esc(formatMoney(initialTotal))}</strong> :</p>
         <div class="grid-3">
           ${['CIB', 'SATIM', 'DAHABIA'].map((gw, idx) => `
             <label class="radio-card${idx === 0 ? ' selected' : ''}">
               <input type="radio" name="gateway" value="${gw}" ${idx === 0 ? 'checked' : ''}>
               <div>
                 <strong>${gw}</strong>
                 <div class="small muted">${gw === 'DAHABIA' ? 'Edahabia' : gw === 'CIB' ? 'CIB' : 'SATIM'}</div>
               </div>
             </label>`).join('')}
         </div>
         <div id="pay-error"></div>
         <div class="row end">
           <button type="submit" class="btn lg" id="pay-btn">${esc(t('reg_pay_btn'))} (<span id="pay-btn-amt">${esc(formatMoney(initialTotal))}</span>)</button>
         </div>
       </form>`;

  const sponsorFees = ['presenter', 'listener', 'student']
    .map((cat) => {
      const f = fees.find((x) => x.category === cat);
      return f ? { category: cat, label: tl('category', cat), amount: Number(f.amount) } : null;
    })
    .filter(Boolean);

  const sponsorSection = !isCancelled && sponsorFees.length ? `
    <section class="card stack-sm">
      <div>
        <div class="row between">
          <h2 class="mb-0">${esc(t('reg_sponsor_title'))}</h2>
          <span class="chip brand">Tiers / Sponsor</span>
        </div>
        <p class="small muted mb-0">${esc(t('reg_sponsor_sub'))}</p>
      </div>

      ${sponsored.length ? `
        <div class="stack-sm">
          <div class="small"><strong>${esc(t('reg_sponsor_list_title'))} (${sponsored.length})</strong></div>
          ${sponsored.map((sp) => `
            <div class="card-soft row between">
              <div>
                <strong>${esc(sp.full_name)}</strong> <span class="small muted">(${esc(sp.email)})</span>
                <div class="small muted">${esc(sp.institution)} · ${esc(tl('category', sp.category))} · <strong class="mono">${esc(formatMoney(sp.amount))}</strong></div>
              </div>
              <div class="row">
                <span class="chip ${sp.status === 'paid' ? 'ok' : 'warn'}">${esc(sp.status === 'paid' ? t('paid') : t('pending_short'))}</span>
                ${sp.status === 'paid' && sp.badge_code ? `<a href="/verify.html?code=${encodeURIComponent(sp.badge_code)}" target="_blank" rel="noopener" class="btn outline sm">${icon('qr', 'icon')} ${esc(t('verify'))}</a>` : ''}
              </div>
            </div>`).join('')}
        </div>` : ''}

      <form id="sponsor-form" class="card-soft stack-sm">
        <div class="form-grid">
          <div class="field">
            <label for="sp-cat">${esc(t('category'))} *</label>
            <select id="sp-cat" name="category">
              ${sponsorFees.map((f) => `<option value="${esc(f.category)}">${esc(f.label)} — ${esc(formatMoney(f.amount))}</option>`).join('')}
            </select>
          </div>
          <div class="field">
            <label for="sp-name">${esc(t('full_name'))} *</label>
            <input id="sp-name" name="full_name" type="text" required minlength="3" maxlength="150" placeholder="Dr. / Doctorant…">
          </div>
          <div class="field">
            <label for="sp-email">${esc(t('email'))} *</label>
            <input id="sp-email" name="email" type="email" required>
          </div>
          <div class="field">
            <label for="sp-inst">${esc(t('institution'))} *</label>
            <input id="sp-inst" name="institution" type="text" required minlength="2" maxlength="200" value="${esc(reg.institution || '')}">
          </div>
        </div>
        <div id="sponsor-error"></div>
        <div class="row end">
          <button type="submit" class="btn outline sm" data-mode="basket">${esc(t('reg_sponsor_add_btn'))}</button>
          <button type="submit" class="btn sm" data-mode="paynow">${esc(t('reg_sponsor_pay_now_btn'))}</button>
        </div>
      </form>
    </section>` : '';

  const paymentsHistory = payments.length
    ? `<div class="table-wrap mt-1">
         <table>
           <thead><tr><th>${esc(t('reg_tx_ref'))}</th><th>${esc(t('reg_gw_col'))}</th><th>${esc(t('amount'))}</th><th>${esc(t('status'))}</th><th>${esc(t('date'))}</th></tr></thead>
           <tbody>
             ${payments.map((p) => {
               const pLabel = p.status === 'succeeded' ? t('pay_ok') : p.status === 'failed' ? t('pay_fail') : t('pay_wait');
               return `<tr>
                 <td class="mono">${esc(p.transaction_ref)}</td>
                 <td>${esc(p.gateway)}</td>
                 <td class="mono">${esc(formatMoney(p.amount))}</td>
                 <td><span class="chip ${p.status === 'succeeded' ? 'ok' : p.status === 'failed' ? 'danger' : 'warn'}">${esc(pLabel)}</span>${p.failure_reason ? `<div class="small muted">${esc(p.failure_reason)}</div>` : ''}</td>
                 <td class="mono small">${esc(formatDateTime(p.created_at))}</td>
               </tr>`;
             }).join('')}
           </tbody>
         </table>
       </div>`
    : '';

  const onlineBox = isPaid && (reg.attendance_mode === 'online' || ['hybrid', 'online'].includes(ev.format))
    ? `<section class="card stack-sm">
        <h2 class="mb-0">Accès en ligne (RG-16 / IN-04)</h2>
        <p class="small muted mb-0">Votre connexion par ce lien personnel enregistre automatiquement votre présence.</p>
        <div class="row">
          <button type="button" id="online-checkin-btn" class="btn">${reg.present ? 'Présence en ligne enregistrée ✔' : 'Se connecter à la session (pointer ma présence)'}</button>
        </div>
        ${visioSessions.length ? `<ul class="list-plain mt-1">${visioSessions.map((vs) => `<li><strong>${esc(vs.title)}</strong> (${esc(vs.day)} ${esc(vs.start_time.slice(0, 5))}) : <a href="${esc(vs.visio_url)}" target="_blank" rel="noopener">${esc(vs.visio_url)}</a></li>`).join('')}</ul>` : ''}
      </section>`
    : '';

  const booking = accommodation?.booking;
  const offers = accommodation?.offers || [];
  let accSection = '';
  if (booking) {
    accSection = `<section class="card stack-sm">
      <h2 class="mb-0">${esc(t('reg_acc_booked'))}</h2>
      <div class="alert ok">
        <strong>${esc(booking.residence_name)}</strong> · ${esc(booking.nights)} ${esc(t('nights'))} · ${esc(t('reg_acc_total'))} <strong class="mono">${esc(formatMoney(booking.total_cost))}</strong>
      </div>
    </section>`;
  } else if (offers.length && reg.attendance_mode !== 'online') {
    accSection = `<section class="card stack-sm">
      <h2 class="mb-0">${esc(t('ev_accommodation'))}</h2>
      <p class="small muted mb-0">${esc(t('reg_acc_sub'))}${!isPaid ? esc(t('reg_acc_added_note')) : esc(t('reg_acc_onsite_note'))}</p>
      <div id="acc-error"></div>
      <div class="stack-sm">
        ${offers.map((o) => `
          <form class="card-soft row between acc-offer-form" data-offer-id="${o.id}">
            <div>
              <strong>${esc(o.residence_name)}</strong>
              <div class="small muted">${esc(formatMoney(o.price_per_night))} ${esc(t('per_night'))} · ${o.remaining > 0 ? `<span class="chip ok">${esc(t('places_left', { n: o.remaining }))}</span>` : `<span class="chip danger">${esc(t('full_quota'))}</span>`}</div>
            </div>
            ${o.remaining > 0 ? `
              <div class="row">
                <label class="small" for="nights-${o.id}">${esc(t('nights'))}</label>
                <input id="nights-${o.id}" name="nights" type="number" min="1" max="14" value="1" class="w-xs">
                <button type="submit" class="btn secondary sm">${esc(t('reserve'))}</button>
              </div>` : ''}
          </form>`).join('')}
      </div>
    </section>`;
  }

  return `<div class="layout-side">
    <div class="stack">
      <section class="card stack-sm">
        <div class="row between">
          <h2 class="mb-0">${esc(t('reg_dossier_of', { name: reg.full_name }))}</h2>
          <div class="row">
            ${reg.sponsor_name ? `<span class="chip info">${esc(t('reg_sponsored_chip', { name: reg.sponsor_name }))}</span>` : ''}
            <span class="chip ${statusTone}">${esc(statusLabel)}</span>
          </div>
        </div>
        <dl class="kv mt-1">
          <dt>${esc(t('email'))}</dt><dd>${esc(reg.email)}</dd>
          <dt>${esc(t('institution'))}</dt><dd>${esc(reg.institution)}</dd>
          <dt>${esc(t('category'))}</dt><dd>${esc(tl('category', reg.category))} (${esc(reg.attendance_mode === 'online' ? 'En ligne' : 'Présentiel')})</dd>
          <dt>${esc(t('amount'))}</dt><dd class="mono">${esc(formatMoney(reg.amount))}</dd>
          <dt>${esc(t('verify_presence'))}</dt><dd>${reg.present ? `<span class="chip ok">${esc(t('confirmed'))}</span>` : `<span class="chip">${esc(t('not_checked_in'))}</span>`}</dd>
        </dl>
        ${!isCancelled && ev.status !== 'closed' ? `<div class="row end mt-1"><button type="button" id="cancel-reg-btn" class="btn outline sm">Annuler mon inscription (libérer ma place)</button></div>` : ''}
      </section>

      ${onlineBox}

      <section class="card stack-sm">
        <h2 class="mb-0">${esc(t('reg_payment_section'))}</h2>
        ${payHtml}
        ${paymentsHistory}
      </section>

      ${sponsorSection}

      <section class="card stack-sm">
        <h2 class="mb-0">${esc(t('reg_docs_section'))}</h2>
        ${docsHtml}
      </section>

      ${accSection}

      <section class="card stack-sm">
        <h2 class="mb-0">${esc(t('req_new_title'))}</h2>
        ${requests.length ? `
          <div class="stack-sm">
            ${requests.map((rq) => `
              <div class="card-soft row between">
                <div>
                  <strong>${esc(rq.subject)}</strong>
                  <div class="small muted">${esc(tl('reqType', rq.request_type))}${Number(rq.requested_amount) > 0 ? ` · ${esc(formatMoney(rq.requested_amount))}` : ''}</div>
                  ${rq.resolution_note ? `<div class="small mt-1">${esc(rq.resolution_note)}</div>` : ''}
                </div>
                <span class="chip ${rq.status === 'approved' ? 'ok' : rq.status === 'rejected' ? 'danger' : rq.status === 'n2_approved' ? 'info' : 'warn'}">${esc(tl('reqStatus', rq.status))}</span>
              </div>`).join('')}
          </div>` : ''}
        <form id="reg-req-form" class="stack-sm mt-1">
          <div class="form-grid">
            <div class="field">
              <label for="rq-type">${esc(t('req_type_label'))}</label>
              <select id="rq-type" name="request_type">
                <option value="fee_waiver">${esc(tl('reqType', 'fee_waiver'))} (${esc(t('req_n2n3_badge'))})</option>
                <option value="accommodation_grant">${esc(tl('reqType', 'accommodation_grant'))} (${esc(t('req_n2n3_badge'))})</option>
                <option value="travel_grant">${esc(tl('reqType', 'travel_grant'))} (${esc(t('req_n2n3_badge'))})</option>
                <option value="quota_extension">${esc(tl('reqType', 'quota_extension'))} (${esc(t('req_n2n3_badge'))})</option>
                <option value="certificate_rectification">${esc(tl('reqType', 'certificate_rectification'))} (${esc(t('req_direct_badge'))})</option>
              </select>
            </div>
            <div class="field">
              <label for="rq-amount">${esc(t('req_amount_label'))}</label>
              <input id="rq-amount" name="requested_amount" type="number" min="0" step="100" value="0">
            </div>
            <div class="field field-full">
              <label for="rq-subject">${esc(t('req_subject_label'))}</label>
              <input id="rq-subject" name="subject" type="text" required minlength="4" maxlength="200">
            </div>
            <div class="field field-full">
              <label for="rq-details">${esc(t('req_details_label'))}</label>
              <textarea id="rq-details" name="details" required minlength="10"></textarea>
            </div>
          </div>
          <div id="reg-req-error"></div>
          <div class="row end"><button type="submit" class="btn outline sm" id="reg-req-submit">${esc(t('req_send_btn'))}</button></div>
        </form>
      </section>
    </div>

    <aside class="stack">
      <section class="card stack-sm">
        <h2 class="mb-0">${esc(t('reg_timeline'))}</h2>
        ${renderTimeline(timeline)}
      </section>
      <div class="alert info small">
        <strong>${esc(t('reg_personal_link'))}</strong> ${esc(t('reg_bookmark'))}
      </div>
    </aside>
  </div>`;
}

async function loadDossier(token) {
  const root = qs('#reg-root');
  currentToken = token;
  try {
    const data = await regApi('/api/registrations/me', token);
    currentSlug = data.event.slug;
    qs('#reg-bc-event').innerHTML = `<a href="/e/${encodeURIComponent(data.event.slug)}">${esc(data.event.title)}</a>`;
    qs('#reg-title').textContent = `${t('reg_bc')} — ${data.event.title}`;
    qs('#reg-sub').textContent = `${formatDateRange(data.event.start_date, data.event.end_date)} · ${data.event.location || 'UBMA Annaba'}`;
    root.innerHTML = renderDossier(data);

    const onlineBtn = qs('#online-checkin-btn');
    if (onlineBtn) {
      onlineBtn.addEventListener('click', async () => {
        try {
          const out = await regApi('/api/registrations/me/checkin-online', token, { method: 'POST', body: {} });
          toast('Présence en ligne enregistrée.', 'ok');
          if (out.sessions?.[0]?.visio_url) window.open(out.sessions[0].visio_url, '_blank', 'noopener');
          await loadDossier(token);
        } catch (err) {
          toast(err.message, 'danger');
        }
      });
    }

    qs('#cancel-reg-btn')?.addEventListener('click', async () => {
      try {
        const out = await regApi('/api/registrations/me/cancel', token, { method: 'POST', body: {} });
        toast(out.waitlist_promoted ? 'Inscription annulée — place libérée et attribuée à la liste d’attente.' : 'Inscription annulée.', 'ok');
        await loadDossier(token);
      } catch (err) {
        toast(err.message, 'danger');
      }
    });

    qsa('#pay-form .radio-card input').forEach((inp) => {
      inp.addEventListener('change', () => {
        qsa('#pay-form .radio-card').forEach((c) => c.classList.remove('selected'));
        inp.closest('.radio-card')?.classList.add('selected');
      });
    });

    const payForm = qs('#pay-form');
    if (payForm) {
      const updatePayTotal = () => {
        const cbs = qsa('.pay-target-cb', payForm);
        if (!cbs.length) return;
        let tot = 0;
        let cnt = 0;
        cbs.forEach((cb) => {
          if (cb.checked) {
            tot += Number(cb.dataset.amount || 0);
            cnt++;
          }
        });
        const lbl = qs('#pay-total-lbl', payForm);
        const btnAmt = qs('#pay-btn-amt', payForm);
        if (lbl) lbl.textContent = formatMoney(tot);
        if (btnAmt) btnAmt.textContent = formatMoney(tot);
        const btn = qs('#pay-btn', payForm);
        if (btn) btn.disabled = cnt === 0;
      };
      qsa('.pay-target-cb', payForm).forEach((cb) => cb.addEventListener('change', updatePayTotal));

      payForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const gw = payForm.querySelector('input[name="gateway"]:checked')?.value || 'CIB';
        const selectedTargets = qsa('.pay-target-cb:checked', payForm).map((cb) => Number(cb.value));
        const single = qs('.pay-target-single', payForm);
        const targetIds = selectedTargets.length ? selectedTargets : (single ? [Number(single.value)] : undefined);
        const btn = qs('#pay-btn');
        btn.disabled = true;
        try {
          const res = await regApi('/api/registrations/me/pay', token, {
            method: 'POST',
            body: { gateway: gw, ...(targetIds ? { target_registration_ids: targetIds } : {}) },
          });
          sessionStorage.setItem(`ubma_reg_return_${res.transaction_ref}`, JSON.stringify({ event: currentSlug, token }));
          sessionStorage.setItem('ubma_last_reg', JSON.stringify({ event: currentSlug, token }));
          window.location.href = res.gateway_url;
        } catch (err) {
          qs('#pay-error').innerHTML = formatErrorAlert(err);
          btn.disabled = false;
        }
      });
    }

    const spForm = qs('#sponsor-form');
    if (spForm) {
      let spMode = 'basket';
      qsa('button[type="submit"]', spForm).forEach((b) => {
        b.addEventListener('click', () => { spMode = b.dataset.mode || 'basket'; });
      });
      spForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        qs('#sponsor-error').innerHTML = '';
        const fd = new FormData(spForm);
        try {
          const created = await regApi('/api/registrations/me/sponsor', token, {
            method: 'POST',
            body: {
              category: fd.get('category'),
              full_name: fd.get('full_name'),
              email: fd.get('email'),
              institution: fd.get('institution'),
            },
          });
          if (spMode === 'paynow') {
            const gw = payForm?.querySelector('input[name="gateway"]:checked')?.value || 'CIB';
            const res = await regApi('/api/registrations/me/pay', token, {
              method: 'POST',
              body: { gateway: gw, target_registration_ids: [created.id] },
            });
            sessionStorage.setItem(`ubma_reg_return_${res.transaction_ref}`, JSON.stringify({ event: currentSlug, token }));
            sessionStorage.setItem('ubma_last_reg', JSON.stringify({ event: currentSlug, token }));
            window.location.href = res.gateway_url;
            return;
          }
          toast(`${created.full_name} — ${t('reg_saved')}`, 'ok');
          await loadDossier(token);
        } catch (err) {
          qs('#sponsor-error').innerHTML = formatErrorAlert(err);
        }
      });
    }

    qsa('.acc-offer-form').forEach((form) => {
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const offerId = Number(form.dataset.offerId);
        const nights = Number(form.querySelector('input[name="nights"]')?.value || 1);
        try {
          const res = await regApi('/api/registrations/me/accommodation', token, {
            method: 'POST',
            body: { offer_id: offerId, nights },
          });
          toast(`${t('reg_acc_booked')} : ${res.residence_name} (${res.nights})`, 'ok');
          await loadDossier(token);
        } catch (err) {
          qs('#acc-error').innerHTML = formatErrorAlert(err);
        }
      });
    });

    const reqForm = qs('#reg-req-form');
    if (reqForm) {
      reqForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const btn = qs('#reg-req-submit');
        btn.disabled = true;
        qs('#reg-req-error').innerHTML = '';
        try {
          const fd = new FormData(reqForm);
          await regApi('/api/registrations/me/requests', token, {
            method: 'POST',
            body: {
              request_type: fd.get('request_type'),
              subject: fd.get('subject'),
              details: fd.get('details'),
              requested_amount: Number(fd.get('requested_amount') || 0),
            },
          });
          toast(t('op_saved'), 'ok');
          await loadDossier(token);
        } catch (err) {
          qs('#reg-req-error').innerHTML = formatErrorAlert(err);
          btn.disabled = false;
        }
      });
    }
  } catch (err) {
    root.innerHTML = `${formatErrorAlert(err)}<div class="mt-1"><a href="/" class="btn outline">${esc(t('back_portal'))}</a></div>`;
  }
}

async function loadNewRegistration(slug) {
  const root = qs('#reg-root');
  const existingForm = qs('#reg-form');
  const draft = existingForm ? {
    attendance_mode: existingForm.querySelector('input[name="attendance_mode"]:checked')?.value || existingForm.querySelector('input[name="attendance_mode"]')?.value,
    category: existingForm.querySelector('input[name="category"]:checked')?.value,
    full_name: qs('#reg-name')?.value,
    email: qs('#reg-email')?.value,
    institution: qs('#reg-inst')?.value,
    phone: qs('#reg-phone')?.value,
  } : null;

  try {
    const res = await api(`/api/public/events/${encodeURIComponent(slug)}`);
    const ev = res.event;
    qs('#reg-bc-event').innerHTML = `<a href="/e/${encodeURIComponent(ev.slug)}">${esc(ev.title)}</a>`;
    qs('#reg-title').textContent = `${t('reg_bc')} — ${ev.title}`;
    qs('#reg-sub').textContent = `${formatDateRange(ev.start_date, ev.end_date)} · ${ev.location || 'UBMA Annaba'}`;

    if (!ev.registration_open) {
      root.innerHTML = `<div class="alert warn">${esc(t('reg_closed'))}</div>`;
      return;
    }

    root.innerHTML = renderRegistrationForm(ev, draft);

    const refreshPrices = () => {
      const mode = qs('#reg-form').querySelector('input[name="attendance_mode"]:checked')?.value
        || qs('#reg-form').querySelector('input[name="attendance_mode"]')?.value || 'presential';
      qsa('#cat-group input[name="category"]').forEach((inp) => {
        const amt = mode === 'online' ? inp.dataset.on : inp.dataset.pres;
        inp.dataset.amount = amt;
        const disp = inp.closest('.radio-card')?.querySelector('.fee-disp');
        if (disp) disp.textContent = formatMoney(amt);
        if (inp.checked) qs('#summary-amount').textContent = formatMoney(amt);
      });
    };

    qsa('#mode-group input[name="attendance_mode"]').forEach((inp) => {
      inp.addEventListener('change', () => {
        qsa('#mode-group .radio-card').forEach((c) => c.classList.remove('selected'));
        inp.closest('.radio-card')?.classList.add('selected');
        refreshPrices();
      });
    });

    qsa('#cat-group input[name="category"]').forEach((inp) => {
      inp.addEventListener('change', () => {
        qsa('#cat-group .radio-card').forEach((c) => c.classList.remove('selected'));
        inp.closest('.radio-card')?.classList.add('selected');
        qs('#summary-amount').textContent = formatMoney(inp.dataset.amount);
      });
    });

    qs('#reg-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const form = e.currentTarget;
      const btn = qs('#reg-submit-btn');
      btn.disabled = true;
      qs('#reg-error').innerHTML = '';
      try {
        const fd = new FormData(form);
        const payload = {
          category: fd.get('category'),
          attendance_mode: fd.get('attendance_mode') || 'presential',
          full_name: fd.get('full_name'),
          email: fd.get('email'),
          institution: fd.get('institution'),
          phone: fd.get('phone') || null,
          dietary_needs: fd.get('dietary_needs') || 'standard',
          accessibility_needs: fd.get('accessibility_needs') || null,
          needs_meal: qs('#reg-meal')?.checked ?? true,
          allow_waitlist: Boolean(qs('#reg-waitlist')?.checked),
          consent: qs('#reg-consent').checked,
        };
        const out = await api(`/api/public/events/${encodeURIComponent(slug)}/register`, {
          method: 'POST',
          body: payload,
        });
        currentToken = out.token;
        sessionStorage.setItem('ubma_last_reg', JSON.stringify({ event: slug, token: out.token }));
        window.history.replaceState(null, '', `/register.html?event=${encodeURIComponent(slug)}#token=${encodeURIComponent(out.token)}`);
        toast(t('reg_saved'), 'ok');
        await loadDossier(out.token);
      } catch (err) {
        qs('#reg-error').innerHTML = formatErrorAlert(err);
        btn.disabled = false;
      }
    });
  } catch (err) {
    root.innerHTML = formatErrorAlert(err);
  }
}

async function renderLandingSelector() {
  const root = qs('#reg-root');
  const res = await api('/api/public/events').catch(() => ({ events: [] }));
  const openEvents = (res.events || []).filter((e) => e.status === 'validated');

  root.innerHTML = `<div class="layout-split">
    <div class="card stack-sm">
      <h2 class="mb-0">${esc(t('reg_new_title'))}</h2>
      <p class="small muted mb-0">${esc(t('reg_new_sub'))}</p>
      <div class="stack-sm">
        ${openEvents.map((ev) => `
          <a href="/register.html?event=${encodeURIComponent(ev.slug)}" class="card-soft row between">
            <div>
              <strong>${esc(ev.title)}</strong>
              <div class="small muted">${esc(formatDateRange(ev.start_date, ev.end_date))} · ${esc(ev.location || '')}</div>
            </div>
            <span class="btn navy sm">${esc(t('ev_register_btn'))}</span>
          </a>`).join('') || `<p class="muted small mb-0">${esc(t('reg_none_open'))}</p>`}
      </div>
    </div>

    <form id="resume-form" class="card stack-sm">
      <h2 class="mb-0">${esc(t('reg_resume_title'))}</h2>
      <p class="small muted mb-0">${esc(t('reg_resume_sub'))}</p>
      <div class="field">
        <label for="resume-token">${esc(t('reg_resume_label'))}</label>
        <input id="resume-token" type="text" required placeholder="https://…#token=…">
      </div>
      <div class="row end">
        <button type="submit" class="btn">${esc(t('reg_resume_btn'))}</button>
      </div>
    </form>
  </div>`;

  qs('#resume-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const raw = qs('#resume-token').value.trim();
    const m = raw.match(/token=([^&]+)/);
    const tok = m ? decodeURIComponent(m[1]) : raw;
    if (tok) {
      window.history.replaceState(null, '', `/register.html#token=${encodeURIComponent(tok)}`);
      await loadDossier(tok);
    }
  });
}

async function renderCurrent() {
  translateStaticDom();
  if (currentToken) {
    await loadDossier(currentToken);
  } else if (currentSlug) {
    await loadNewRegistration(currentSlug);
  } else {
    await renderLandingSelector();
  }
}

async function boot() {
  currentSession = await initShell({ activeNav: 'events' });
  const params = new URLSearchParams(window.location.search);
  currentSlug = params.get('event') || '';
  currentToken = readTokenFromHash();

  onLangChange(() => renderCurrent());
  await renderCurrent();
}

boot();
