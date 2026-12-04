import { api, formatDateTime } from '../api.js';
import { t } from '../i18n.js';
import { clearSessionCache, initShell } from '../shell.js';
import { esc, formatErrorAlert, qs, qsa, toast } from '../ui.js';

export async function renderNotifications({ container }) {
  const load = async () => {
    try {
      const res = await api('/api/notifications');
      const list = res.notifications || [];
      const unreadCount = list.filter((n) => !n.read_at).length;

      container.innerHTML = `<div class="stack">
        <div class="row between">
          <div>
            <h1 class="mb-0">${esc(t('notif_title'))}</h1>
            <p class="small muted mb-0">${esc(t('notif_unread', { u: unreadCount, t: list.length }))}</p>
          </div>
          ${unreadCount > 0 ? `<button type="button" id="mark-all-btn" class="btn outline sm">${esc(t('notif_mark_all'))}</button>` : ''}
        </div>

        <div class="stack-sm">
          ${list.map((n) => `
            <article class="card card-compact stack-sm">
              <div class="row between">
                <div class="row">
                  ${!n.read_at ? `<span class="chip brand">${esc(t('notif_new'))}</span>` : ''}
                  <strong>${esc(n.subject)}</strong>
                </div>
                <span class="mono small muted">${esc(formatDateTime(n.created_at))}</span>
              </div>
              <p class="small mb-0">${esc(n.body)}</p>
              <div class="row between">
                <div>${n.link ? `<a href="${esc(n.link)}" class="small"><strong>${esc(t('open_arrow'))}</strong></a>` : ''}</div>
                ${!n.read_at ? `<button type="button" class="btn outline sm mark-one-btn" data-nid="${n.id}">${esc(t('notif_mark_one'))}</button>` : ''}
              </div>
            </article>`).join('') || `<div class="card muted">${esc(t('notif_empty'))}</div>`}
        </div>
      </div>`;

      const markAll = qs('#mark-all-btn', container);
      if (markAll) {
        markAll.addEventListener('click', async () => {
          await api('/api/notifications', { method: 'POST', body: { all: true } });
          clearSessionCache();
          await initShell({ activeNav: 'workspace' });
          toast(t('notif_mark_all'), 'ok');
          await load();
        });
      }

      qsa('.mark-one-btn', container).forEach((btn) => {
        btn.addEventListener('click', async () => {
          await api('/api/notifications', { method: 'POST', body: { ids: [Number(btn.dataset.nid)] } });
          clearSessionCache();
          await initShell({ activeNav: 'workspace' });
          await load();
        });
      });
    } catch (err) {
      container.innerHTML = formatErrorAlert(err);
    }
  };

  await load();
}
