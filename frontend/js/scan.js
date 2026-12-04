import { renderCheckin } from './app/checkin.js';
import { onLangChange, translateStaticDom } from './i18n.js';
import { initShell } from './shell.js';
import { qs } from './ui.js';

async function boot() {
  const session = await initShell({ activeNav: 'workspace' });
  translateStaticDom();
  if (!session?.user) {
    window.location.href = '/login.html?next=/scan.html';
    return;
  }
  const container = qs('#scan-root');
  if (!container) return;
  await renderCheckin({ container });
  onLangChange(async () => {
    translateStaticDom();
    await renderCheckin({ container });
  });
}

boot();
