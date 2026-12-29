import { t } from '../../lib/i18n';

// The classic confirm box (public/confirm.js): confirm() returns false at once in the macOS app, so it has its own.
const RISKY = /^(?:delete|remove|clear|end|unsend|throw away|stop|sign (?:this computer )?out|keep .* out of)\b/i;
// keep: the words of the button that changes nothing. It is the main one then, so Enter keeps things as they are.
export function askConfirm(message: string, { ok = '', keep = '', danger = RISKY.test(String(message).trim()), holdMs = 0 } = {}): Promise<boolean> {
  const [title, ...rest] = String(message).split(/\n\s*\n/);
  // holdMs: the second press of a double tap, or a held Enter, must not answer the question the first one opened.
  const opened = Date.now(), tooSoon = () => Date.now() - opened < holdMs;
  return new Promise(resolve => {
    const back = document.createElement('div'), before = document.activeElement as HTMLElement | null;
    back.className = 'dialog-back confirm-back';
    const box = Object.assign(document.createElement('div'), { className: 'dialog confirm' });
    box.setAttribute('role', 'alertdialog'); box.setAttribute('aria-modal', 'true'); box.setAttribute('aria-labelledby', 'confirm-title');
    box.append(Object.assign(document.createElement('p'), { id: 'confirm-title', className: 'confirm-text', textContent: title }));
    if (rest.length) box.append(Object.assign(document.createElement('p'), { className: 'confirm-more', textContent: rest.join('\n\n') }));
    const foot = Object.assign(document.createElement('div'), { className: 'confirm-foot' });
    const no = Object.assign(document.createElement('button'), { type: 'button', className: `btn${keep ? ' primary' : ''}`, textContent: keep || t('Cancel') }); no.dataset.confirm = 'no';
    const yes = Object.assign(document.createElement('button'), { type: 'button', className: keep ? 'btn stop-red' : `btn primary${danger ? ' danger-fill' : ''}`, textContent: ok || t('OK') }); yes.dataset.confirm = 'yes';
    foot.append(no, yes); box.append(foot); back.append(box);
    const done = (answer: boolean) => { back.remove(); document.removeEventListener('keydown', key, true); before?.focus?.(); resolve(answer); };
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); done(false); }
      else if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); event.stopPropagation(); if (!tooSoon() && !(holdMs && event.repeat)) done((document.activeElement as HTMLElement | null)?.dataset?.confirm !== 'no'); }
      else if (event.key === 'Tab') { const buttons = [no, yes], at = buttons.indexOf(document.activeElement as HTMLButtonElement); event.preventDefault(); buttons[(at + (event.shiftKey ? -1 : 1) + 2) % 2].focus(); }
    };
    back.addEventListener('click', event => { if (tooSoon()) return; const button = (event.target as HTMLElement).closest<HTMLElement>('[data-confirm]'); if (button) done(button.dataset.confirm === 'yes'); else if (event.target === back) done(false); });
    document.addEventListener('keydown', key, true);
    document.body.append(back); (keep ? no : yes).focus();
  });
}
