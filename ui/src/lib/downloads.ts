import { api } from './api';
import { t } from './i18n';
import { useUi } from './ui-store';

// Download in the desktop app (L824). The window saved a file silently, with no sign, so a click on Download looked like
// nothing happened. Here any Download link of this desk (chat, page viewer, Files list, file window) hands the file to the
// computer, which saves it in Downloads; the person sees "Saved to Downloads" with Show in folder, or a plain error.
// Phones and browsers keep their own download, which already shows itself.
const shell = () => (window as unknown as { __REX_SHELL?: string }).__REX_SHELL || '';

// The name the server gave the file (Content-Disposition), else the last part of the address without the data-folder timestamp.
export function fileNameOf(header: string | null, href: string) {
  const star = /filename\*=UTF-8''([^;]+)/i.exec(header || '')?.[1], plain = /filename="([^"]+)"/i.exec(header || '')?.[1];
  if (star) { try { return decodeURIComponent(star); } catch { /* a bad name: fall back */ } }
  if (plain) return plain;
  const last = new URL(href, location.href).pathname.split('/').pop() || 'download';
  try { return decodeURIComponent(last).replace(/^\d{10,}-/, ''); } catch { return last; }
}

export async function download(href: string) {
  const say = useUi.getState().say;
  try {
    const got = await fetch(href, { credentials: 'same-origin' });
    if (!got.ok) {
      // The desk says why (the file is on the other computer and that one is off, not in the backup yet...); words only, never its page.
      const answer = /json/i.test(got.headers.get('content-type') || '') ? await got.json().catch(() => ({})) as { error?: string; title?: string; body?: string } : {};
      const said = answer.title ? `${t(answer.title)} ${t(answer.body || '')}`.trim() : answer.error || '';
      throw new Error(said ? said : got.status === 404 ? t('That file is not there any more.') : t`The file could not be read (${got.status}).`);
    }
    const name = fileNameOf(got.headers.get('content-disposition'), href);
    const saved = await fetch(`/api/downloads/save?name=${encodeURIComponent(name)}`, { method: 'POST', headers: { 'x-rex-desk': '1', 'Content-Type': 'application/octet-stream' }, credentials: 'same-origin', body: await got.blob() });
    const answer = await saved.json().catch(() => ({})) as { path?: string; name?: string; error?: string };
    if (!saved.ok || !answer.path) throw new Error(answer.error || t`Saving failed (${saved.status}).`);
    say(t`Saved to Downloads: ${answer.name || name}`, false, { label: t('Show in folder'), run: () => { void api('/downloads/show', { method: 'POST', data: { path: answer.path } }).catch((error: Error) => say(error.message, true)); } });
  } catch (error) {
    say(t`Download failed: ${(error as Error).message || t('unknown error')}`, true);
  }
}

// One listener for every Download link: a link to this desk's own files with the download attribute.
if (typeof document !== 'undefined' && shell()) {
  document.addEventListener('click', event => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = (event.target as Element | null)?.closest?.<HTMLAnchorElement>('a[download][href]');
    if (!link) return;
    const url = new URL(link.href, location.href);
    if (url.origin !== location.origin) return;
    event.preventDefault();
    void download(url.pathname + url.search);
  }, true);
}
