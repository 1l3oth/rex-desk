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

type Missing = { error?: string; title?: string; body?: string; name?: string; reason?: string; holder?: string; retry?: boolean };
// Why a file could not come, in the person's language: the desk sends the reason, the words are made here.
export function missingText(answer: Missing, status: number) {
  const name = answer.name || t('The file'), there = answer.holder || t('your other computer'), There = answer.holder || t('Your other computer');
  switch (answer.reason) {
    case 'offline': return t`${name} is on ${there}, which is off. Turn it on with Rex Desk open, then try again.`;
    case 'no-answer': return t`${There} is on, but it did not send ${name} in time.`;
    case 'failed': return t`${There} is on, but the link to it failed before ${name} came over.`;
    case 'phones-off': return t`${There} has its phone link turned off, so it cannot send ${name}. Turn it on there in Settings, Devices, or open the file on that computer.`;
    case 'deleted': return t`${name} was removed from ${there}, and the cloud backup does not have a copy.`;
    case 'deleted-here': return t`${name} was deleted from this computer.`;
    case 'not-found': return t`${name} is not on any of your computers that are on, and not in the cloud backup.`;
    default: return answer.title ? `${t(answer.title)} ${t(answer.body || '')}`.trim() : answer.error || (status === 404 ? t('That file is not there any more.') : t`The file could not be read (${status}).`);
  }
}

class Missed extends Error { retry: boolean; constructor(message: string, retry: boolean) { super(message); this.retry = retry; } }

// Into the person's Downloads folder, and says so, with the way there.
async function toDownloads(name: string, content: Blob) {
  const say = useUi.getState().say;
  const saved = await fetch(`/api/downloads/save?name=${encodeURIComponent(name)}`, { method: 'POST', headers: { 'x-rex-desk': '1', 'Content-Type': 'application/octet-stream' }, credentials: 'same-origin', body: content });
  const answer = await saved.json().catch(() => ({})) as { path?: string; name?: string; error?: string };
  if (!saved.ok || !answer.path) throw new Error(answer.error || t`Saving failed (${saved.status}).`);
  say(t`Saved to Downloads: ${answer.name || name}`, false, { label: t('Show in folder'), run: () => { void api('/downloads/show', { method: 'POST', data: { path: answer.path } }).catch((error: Error) => say(error.message, true)); } });
}

type Picker = (options: unknown) => Promise<{ createWritable: () => Promise<{ write: (text: string) => Promise<void>; close: () => Promise<void> }> }>;
/** Saves a text where the person chooses. A window that cannot ask (the Mac app) puts it into Downloads. Empty when they changed their mind. */
export async function saveText(name: string, text: string): Promise<'' | 'chosen' | 'downloads'> {
  const pick = (window as unknown as { showSaveFilePicker?: Picker }).showSaveFilePicker;
  if (pick) {
    try { const out = await (await pick.call(window, { suggestedName: name, types: [{ accept: { 'text/plain': ['.txt'] } }] })).createWritable(); await out.write(text); await out.close(); return 'chosen'; }
    catch (error) { if ((error as Error).name === 'AbortError') return ''; }
  }
  const content = new Blob([text], { type: 'text/plain' });
  if (shell()) { await toDownloads(name, content); return 'downloads'; }
  const link = document.createElement('a'); link.href = URL.createObjectURL(content); link.download = name;
  document.body.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(link.href), 2000);
  return 'chosen';
}

export async function download(href: string) {
  const say = useUi.getState().say;
  // A file from another computer can take a few seconds: say so, instead of a click that seems to do nothing.
  let slow = window.setTimeout(function waiting() { say(t('Getting the file…')); slow = window.setTimeout(waiting, 2500); }, 700);
  try {
    const got = await fetch(href, { credentials: 'same-origin' });
    if (!got.ok) {
      // The desk says why (the other computer is off, did not answer, the file was removed...); words only, never its page.
      const answer = /json/i.test(got.headers.get('content-type') || '') ? await got.json().catch(() => ({})) as Missing : {};
      throw new Missed(missingText(answer, got.status), Boolean(answer.retry));
    }
    await toDownloads(fileNameOf(got.headers.get('content-disposition'), href), await got.blob());
  } catch (error) {
    if (error instanceof Missed) say(error.message, true, error.retry ? { label: t('Try again'), run: () => void download(href) } : undefined);
    else say(t`Download failed: ${(error as Error).message || t('unknown error')}`, true);
  } finally { window.clearTimeout(slow); }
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
