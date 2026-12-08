import { t } from '../../lib/i18n';
import { api, refresh, snapNow, toast } from '../settings/ctx';

// A computer that was never named asks for a name the first time Devices opens.
export function nameComputer() {
  return new Promise<void>(resolve => {
    const self = snapNow().devices?.self || {};
    const back = document.createElement('div'); back.className = 'dialog-back newpc-back';
    const form = document.createElement('form'); form.className = 'dialog newpc-dialog'; form.setAttribute('role', 'dialog'); form.setAttribute('aria-modal', 'true'); form.setAttribute('aria-labelledby', 'newpc-title');
    const head = document.createElement('h2'); head.id = 'newpc-title'; head.textContent = t('Name this computer');
    const note = document.createElement('p'); note.className = 'muted'; note.textContent = t('So you can tell your computers apart, like Home or Work.');
    const box = document.createElement('input'); box.name = 'name'; box.maxLength = 40; box.value = self.name || ''; box.setAttribute('aria-label', t('Name of this computer')); box.autocomplete = 'off';
    const foot = document.createElement('div'); foot.className = 'confirm-foot';
    const skip = document.createElement('button'); skip.type = 'button'; skip.className = 'btn'; skip.dataset.newpcSkip = ''; skip.textContent = t('Not now');
    const save = document.createElement('button'); save.className = 'btn primary'; save.textContent = t('Save');
    foot.append(skip, save); form.append(head, note, box, foot); back.append(form);
    const done = () => { back.remove(); document.removeEventListener('keydown', key, true); resolve(); };
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); done(); } };
    back.addEventListener('click', event => { if (event.target === back || (event.target as Element).closest('[data-newpc-skip]')) done(); });
    form.addEventListener('submit', async event => {
      event.preventDefault();
      const name = box.value.trim(); if (!name) return;
      try { await api('/peers', { method: 'POST', data: { action: 'rename', name } }); toast(t`This computer is now ${name}.`); await refresh(); done(); } catch (error) { toast((error as Error).message, true); }
    });
    document.addEventListener('keydown', key, true);
    document.body.append(back); box.focus(); box.select();
  });
}

export function wireNameComputer(open: (type: string, id?: string) => void) {
  document.addEventListener('click', event => {
    const button = (event.target as Element).closest?.('[data-open="devices"]'); if (!button || snapNow().devices?.self?.named !== false || document.querySelector('.newpc-back')) return;
    event.preventDefault(); event.stopPropagation();
    void nameComputer().then(() => open('devices', ''));
  }, true);
}
