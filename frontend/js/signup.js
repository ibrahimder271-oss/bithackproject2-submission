import { api } from './api.js';
import { onLangChange, t, translateStaticDom } from './i18n.js';
import { clearSessionCache, initShell } from './shell.js';
import { formatErrorAlert, qs, toast } from './ui.js';

async function boot() {
  await initShell({ activeNav: 'workspace' });
  translateStaticDom();
  onLangChange(() => translateStaticDom());

  qs('#signup-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = qs('#signup-submit');
    const errBox = qs('#signup-error');
    errBox.innerHTML = '';
    btn.disabled = true;
    try {
      const fd = new FormData(e.currentTarget);
      await api('/api/auth/signup', {
        method: 'POST',
        body: {
          full_name: fd.get('full_name'),
          email: fd.get('email'),
          institution: fd.get('institution'),
          password: fd.get('password'),
        },
      });
      clearSessionCache();
      toast(t('signup_ok'), 'ok');
      window.location.href = '/app';
    } catch (err) {
      errBox.innerHTML = formatErrorAlert(err);
      btn.disabled = false;
    }
  });
}

boot();
