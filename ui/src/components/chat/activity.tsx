import { useState, type ReactNode } from 'react';
import { t } from '../../lib/i18n';
import { hhmm, type FileChange } from '../../lib/chat';
import { clip, toolLine, type ToolStep } from '../../lib/tool-line';
import { hideSecrets } from '../../../../src/hide-secrets.js';
export { toolLine, type ToolStep };

type Input = Record<string, unknown>;
export type { FileChange };
export type TermEntry = { id?: string; tool?: string; input?: Input; at: string; who?: string; output?: { text?: string; failed?: boolean; createdAt?: string; at?: string } };

// A file an agent changed: its name and counts, and the changed lines when opened. Open files stay open across redraws.
const openChanges = new Set<string>();
const changeKey = (change: FileChange) => [change.file, change.added, change.removed, change.created ? 1 : 0, (change.diff || []).length].join('|');
/** The changed lines themselves. */
export function Diff({ change }: { change: FileChange }) {
  if (change.hidden) return <p className="muted small">{t`Not shown: this file usually holds secrets.`}</p>;
  if (!change.diff.length) return <p className="muted small">{t`No line changes.`}</p>;
  return <pre className="diff">{change.diff.map((line, index) => line === '…' ? <span key={index} className="dgap">⋯</span> : <span key={index} className={line[0] === '+' ? 'dadd' : 'ddel'}>{line}</span>)}{change.more ? <span className="dgap">{t`… ${change.more} more lines`}</span> : null}</pre>;
}
export function Change({ change }: { change?: FileChange | null }) {
  if (!change) return null;
  const key = changeKey(change), name = String(change.file).split(/[\\/]/).filter(Boolean).slice(-3).join('/');
  return (
    <details className="dfile" data-dfile={key} open={openChanges.has(key)} onToggle={event => { if (event.currentTarget.open) openChanges.add(key); else openChanges.delete(key); }}>
      <summary><span className="dname" title={change.file}>{change.created ? t('Created') : t('Changed')} {name}</span><span className="dchg add">+{change.added}</span><span className="dchg del">−{change.removed}</span></summary>
      <Diff change={change} />
    </details>
  );
}

// The terminal tab: every shell command, newest turn first, with its last lines of output; filter by state and search.
const openTerm = new Set<string>(), closedTerm = new Set<string>();
const NOISE = /^(Shell cwd was reset to .*|\[This command modified .*)$/;
// Under a second says nothing: the time of day stands there.
const took = (from: string, to?: string) => { const seconds = Math.max(0, Math.round((new Date(to || '').getTime() - new Date(from).getTime()) / 1000)); return !to || !seconds ? '' : seconds < 60 ? t`${seconds}s` : `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`; };
// "fail 0" and "0 failed" are good news.
const tone = (text: string) => /\b(fail(?:ed|s)?\s*[:=]?\s*0|0\s+fail(?:ed|ures?)?)\b/i.test(text) ? 'ok' : /(error|exception|denied|not found|exceeded|✖|✗|\bfail)/i.test(text) ? 'bad' : /(\bpass|\bok\b|done|success|✔|✓)/i.test(text) ? 'ok' : '';
export const stateOf = (entry: TermEntry) => entry.output ? (entry.output.failed ? 'bad' : 'ok') : 'run';
// A failed command that passed when it ran again later is no longer something to look at.
const same = (entry: TermEntry) => `${entry.who || ''}|${String(entry.input?.command || '').replace(/\s+/g, ' ').trim()}`;
function settledIn(entries: TermEntry[]) {
  const passed = new Set<string>(), settled = new Set<TermEntry>();
  for (let at = entries.length - 1; at >= 0; at -= 1) { const entry = entries[at], state = stateOf(entry); if (!entry.input?.command) continue; if (state === 'ok') passed.add(same(entry)); else if (state === 'bad' && passed.has(same(entry))) settled.add(entry); }
  return settled;
}
export const linesOf = (entry: TermEntry) => String(entry.output?.text || '').split(/\r?\n/).filter(text => text.trim() && !NOISE.test(text.trim()));
export const saidOf = (entry: TermEntry) => clip(hideSecrets(String(entry.input?.description || entry.input?.command || '')) || toolLine(entry), 90);

function TermLine({ entry, face, settled }: { entry: TermEntry; face?: (entry: TermEntry) => ReactNode; settled: boolean }) {
  const id = entry.id || entry.at;
  const [all, setAll] = useState(false), [copied, setCopied] = useState(false);
  const out = entry.output, state = stateOf(entry), said = saidOf(entry), lines = linesOf(entry), shown = all ? lines : lines.slice(-6);
  const open = closedTerm.has(id) ? false : openTerm.has(id) || (state === 'bad' && !settled) || state === 'run';
  const command = String(entry.input?.command || '');
  const copy = () => { void navigator.clipboard?.writeText(`${entry.tool === 'PowerShell' ? 'PS>' : '$'} ${command}`.trim() + `\n${lines.join('\n')}`); setCopied(true); setTimeout(() => setCopied(false), 1200); };
  return (
    <details className={`tl ${settled ? 'settled' : state}`} id={`term-${id}`} data-entry={id} data-state={state} open={open}
      onToggle={event => { if (event.currentTarget.open) { openTerm.add(id); closedTerm.delete(id); } else { openTerm.delete(id); closedTerm.add(id); } }}>
      <summary>
        {face ? <span className="tl-face">{face(entry)}<i className={`tl-dot ${settled ? '' : state}`} /></span>
          : settled ? <span className="tl-st settled" role="img" aria-label={t('A later step put this right')} title={t('A later step put this right')}>✓</span>
          : <span className={`tl-st ${state}`} aria-label={state === 'ok' ? t('Passed') : state === 'bad' ? t('Failed') : t('Running')}>{state === 'ok' ? '✓' : state === 'bad' ? '!' : ''}</span>}
        <span className="tl-what" title={said}>{said}</span><span className="tl-time">{state === 'run' ? '…' : took(entry.at, out?.createdAt || out?.at) || hhmm(entry.at)}</span>
      </summary>
      <div className="tl-body">
        <code className="tl-cmd"><span>{entry.tool === 'PowerShell' ? 'PS>' : '$'}</span> {command}</code>
        {shown.length ? <pre className={all ? 'tl-full' : 'tl-out'}>{shown.map((text, index) => <span key={index} className={all ? undefined : tone(text)}>{text}{index < shown.length - 1 ? '\n' : ''}</span>)}</pre>
          : <p className="tl-none">{out ? t`No output.` : t`Still running…`}</p>}
        <div className="tl-links">
          {!all && lines.length > shown.length ? <button type="button" className="linkish" onClick={() => setAll(true)}>{t`Show all ${lines.length} lines`}</button> : null}
          <button type="button" className="linkish" onClick={copy}>{copied ? t('Copied') : t`Copy`}</button>
        </div>
      </div>
    </details>
  );
}

const termFilter = { show: 'all', words: '' };
export function Terminal({ entries, face, onClose, yours = null }: { entries: TermEntry[]; face?: (entry: TermEntry) => ReactNode; onClose?: () => void; yours?: ReactNode }) {
  const [show, setShow] = useState(termFilter.show), [words, setWords] = useState(termFilter.words);
  const pick = (value: string) => { termFilter.show = value; setShow(value); };
  const groups: { start: number; end: number; items: TermEntry[] }[] = [];
  for (const entry of entries) { const at = new Date(entry.at).getTime(), last = groups.at(-1); if (!last || at - last.end > 120000) groups.push({ start: at, end: at, items: [entry] }); else { last.items.push(entry); last.end = at; } }
  const settled = settledIn(entries), failed = entries.filter(entry => entry.output?.failed && !settled.has(entry)).length, running = entries.filter(entry => !entry.output).length;
  const find = words.trim().toLowerCase();
  const visible = (entry: TermEntry) => (show === 'all' || (stateOf(entry) === show && !settled.has(entry))) && (!find || `${saidOf(entry)} ${entry.input?.command || ''} ${linesOf(entry).join(' ')}`.toLowerCase().includes(find));
  return (
    <>
      {onClose ? <div className="side-head"><strong>{t`Terminal`}</strong><span className="muted">{entries.length === 1 ? t`${entries.length} command` : t`${entries.length} commands`}</span><span className="spacer" /><button type="button" className="btn small" onClick={onClose} aria-label={t`Close the terminal panel`}>{t`Close`}</button></div> : null}
      <div className="tl-bar" role="toolbar" aria-label={t`Show`}>
        <button type="button" className={show === 'all' ? 'on' : ''} onClick={() => pick('all')}>{t`All`}</button>
        <button type="button" className={show === 'run' ? 'on' : ''} onClick={() => pick('run')}>{t('Running')}{running ? <> <b>{running}</b></> : null}</button>
        <button type="button" className={show === 'bad' ? 'on' : ''} onClick={() => pick('bad')}>{t('Failed')}{failed ? <> <b className="bad">{failed}</b></> : null}</button>
        <label className="tl-find">
          <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
          <input type="search" placeholder={t`Search`} aria-label={t`Search commands and output`} value={words} onChange={event => { termFilter.words = event.target.value; setWords(termFilter.words); }} />
        </label>
      </div>
      <div className="side-body tl-list" id="side-body">
        {yours}
        {groups.length ? groups.slice().reverse().map(group => (
          <div key={group.start} style={{ display: 'contents' }}>
            <div className="tl-turn">{group.items.length === 1 ? t`${hhmm(new Date(group.start).toISOString())} · ${group.items.length} step` : t`${hhmm(new Date(group.start).toISOString())} · ${group.items.length} steps`}</div>
            {group.items.slice().reverse().filter(visible).map(entry => <TermLine key={entry.id || entry.at} entry={entry} face={face} settled={settled.has(entry)} />)}
          </div>
        )) : <p className="tl-none">{t`No commands yet.`}</p>}
      </div>
    </>
  );
}
