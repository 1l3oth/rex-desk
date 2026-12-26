import type { Ref } from 'react';
import { createPortal } from 'react-dom';
import { useState } from 'react';
import { flushSync } from 'react-dom';
import { api } from '../../lib/api';
import { t } from '../../lib/i18n';
import { dayOf } from '../../lib/lock';
import { useUi } from '../../lib/ui-store';

const lines = (key: string) => [key.slice(0, 19), key.slice(20)];
const words = () => [t('Rex Desk recovery key'), t`Made ${dayOf(Date.now())}.`, t('It opens your locked cloud copy when all your computers are gone. Whoever has it can read your desk, so keep it safe.')];
const shell = () => (window as unknown as { __REX_SHELL?: string }).__REX_SHELL || '';

// The desktop window saves a file through the app on this computer, a browser by itself. Either way it stays on this computer.
async function saveAsFile(key: string) {
  const { say } = useUi.getState(), [title, made, what] = words(), name = `${title}.txt`, text = new Blob([[title, '', ...lines(key), '', made, what, ''].join('\r\n')], { type: 'text/plain;charset=utf-8' });
  if (!shell()) {
    const link = document.createElement('a'); link.href = URL.createObjectURL(text); link.download = name; document.body.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(link.href), 2000);
    say(t('Saved. Move it to another device too, not just here.')); return;
  }
  try {
    const saved = await fetch(`/api/downloads/save?name=${encodeURIComponent(name)}`, { method: 'POST', headers: { 'x-rex-desk': '1', 'Content-Type': 'application/octet-stream' }, credentials: 'same-origin', body: text });
    const answer = await saved.json().catch(() => ({})) as { path?: string; name?: string; error?: string }; if (!saved.ok || !answer.path) throw new Error(answer.error || t`Saving failed (${saved.status}).`);
    say(t`Saved to Downloads: ${answer.name || name}`, false, { label: t('Show in folder'), run: () => { void api('/downloads/show', { method: 'POST', data: { path: answer.path } }).catch((error: Error) => say(error.message, true)); } });
  } catch (error) { say(t`Download failed: ${(error as Error).message || t('unknown error')}`, true); }
}

/** The recovery key on the page, with the two ways to keep it. */
export function KeyBox({ value, at }: { value: string; at?: Ref<HTMLDivElement> }) {
  const [paper, setPaper] = useState(false), [first, second] = lines(value), [title, made, what] = words();
  // Only the sheet is printed (styles/lock.css), and it is gone again right after.
  const print = () => { flushSync(() => setPaper(true)); document.documentElement.classList.add('lk-printing'); try { window.print(); } finally { document.documentElement.classList.remove('lk-printing'); setPaper(false); } };
  return (
    <div className="st-box" ref={at}><div className="lk-key">
      <code>{first}<br />{second}</code>
      <span><button type="button" className="btn" onClick={print}>{t('Print')}</button><button type="button" className="btn" onClick={() => void saveAsFile(value)}>{t('Save as file')}</button></span>
      {paper ? createPortal(<div className="lk-paper"><h1>{title}</h1><p className="lk-paper-key">{first}<br />{second}</p><p>{made}</p><p>{what}</p></div>, document.body) : null}
    </div></div>
  );
}
