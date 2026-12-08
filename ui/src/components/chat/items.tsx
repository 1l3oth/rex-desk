import { createContext, memo, useContext, useEffect, useRef, useState } from 'react';
import { changeHtml, toolLine } from '../../../../public/chat-activity.js';
import { subagentHtml } from '../../../../public/chat-subagents.js';
import { reportHtml } from '../../../../public/chat-work.js';
import { esc } from '../../../../public/html.js';
import { t } from '../../lib/i18n';
import { anyTokens, attachedFiles, clearedText, hhmm, tokenText, type Answered, type Item, type Step, type Sub } from '../../lib/chat';
import { markdown } from '../../lib/rich';
import { PinButton } from './pins';
import { openFile, openImage } from './viewer';
import { SpeakButton } from './voice';

// The pin key of the chat on screen, so a picture or file in any message can be pinned.
export const PinChat = createContext<string | null>(null);
// The id of the agent this chat is with, so its replies show its own picture.
export const AgentId = createContext<string | undefined>(undefined);

export type Row =
  | { key: string; kind: 'item'; item: Exclude<Item, Step> }
  | { key: string; kind: 'steps'; steps: Step[]; last: boolean }
  | { key: string; kind: 'qa'; item: Answered };

// Tool steps in a row fold into one "N steps" line, the way the classic chat shows them.
export function toRows(items: (Item | Answered)[]): Row[] {
  const rows: Row[] = []; let group: Step[] = [];
  const flush = () => { if (group.length) rows.push({ key: `s:${group[0].at}:${group[0].id || ''}`, kind: 'steps', steps: group, last: false }); group = []; };
  items.forEach((item, index) => {
    if (item.role === 'tool') { group.push(item); return; }
    flush();
    const key = `${item.role}:${item.at}:${'sequence' in item ? item.sequence ?? '' : 'uid' in item ? item.uid : 'id' in item ? item.id : index}`;
    rows.push(item.role === 'qa-ask' || item.role === 'qa-answer' ? { key, kind: 'qa', item } : { key, kind: 'item', item });
  });
  flush();
  const tail = rows.at(-1); if (tail?.kind === 'steps') tail.last = true;
  return rows;
}

// The classic message (public/chat.js bubble): initials, name and time, the text, and Listen and Copy under a reply.
const UNSEND_ICON = '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.7 8.5h5.6l.7-8.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const COPY = '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><rect x="5.5" y="5.5" width="8" height="8" rx="1.6" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M3.5 10.5h-.5a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1h6.5a1 1 0 0 1 1 1v.5" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>';
const MIC = '<svg class="vmic" viewBox="0 0 16 16" width="12" height="12" role="img"><rect x="5.5" y="1.5" width="5" height="8" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M3 7.5a5 5 0 0 0 10 0M8 12.5v2" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>';
const initials = (name: string) => String(name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map(word => word[0]).join('').toUpperCase() || '?';
function CopyButton({ text }: { text: string }) {
  return <button type="button" className="copy-reply" title={t('Copy')} aria-label={t('Copy this message')} onClick={event => { void navigator.clipboard?.writeText(text); const button = event.currentTarget; button.classList.add('done'); setTimeout(() => button.classList.remove('done'), 1200); }} dangerouslySetInnerHTML={{ __html: COPY }} />;
}

export function Bubble({ mine = false, name, time, html, voice = false, children, onUnsend, eventId, text }: { mine?: boolean; name: string; avatar?: string; time?: string; html?: string; voice?: boolean; children?: React.ReactNode; onUnsend?: () => void; eventId?: string; text?: string }) {
  return (
    <div className={`msg ${mine ? 'mine' : ''}`} data-event={eventId || undefined}>
      {onUnsend ? <button type="button" className="unsend" onClick={onUnsend} title={t('Unsend')} aria-label={t('Unsend this message')} dangerouslySetInnerHTML={{ __html: UNSEND_ICON }} /> : null}
      <div className="avatar">{initials(name)}</div>
      <div className="bubble">
        <div className="who"><strong>{name}</strong><span>{time}{voice ? <> <span aria-label={t('Sent by voice')} dangerouslySetInnerHTML={{ __html: MIC }} /></> : null}</span></div>
        <div className="md">{html ? <span className="md-in" dangerouslySetInnerHTML={{ __html: html }} /> : null}{children}</div>
        {mine ? null : <div className="msg-acts">{text !== undefined ? <><SpeakButton text={text} /><CopyButton text={text} /></> : null}</div>}
      </div>
    </div>
  );
}

// Pictures sit above the text and other files under it, as in the classic chat (public/chat-media.js attachedFiles).
const FILE_ICON = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" aria-hidden="true"><path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4"/></svg>';
function Files({ text, part }: { text: string; part: 'top' | 'cards' }) {
  const { files } = attachedFiles(text);
  const chat = useContext(PinChat);
  const pictures = files.filter(file => file.picture).map(file => ({ src: file.url, alt: file.name }));
  if (part === 'top') {
    const thumbs = files.filter(file => file.picture);
    return thumbs.length ? <div className="att-thumbs">{thumbs.map(file => <Thumb key={file.path} url={file.url} name={file.name} path={file.path} list={pictures} chat={chat} />)}</div> : null;
  }
  const cards = files.filter(file => !file.picture);
  if (!cards.length) return null;
  return (
    <div className="att-cards">
      {cards.map(file => file.video ? <video key={file.path} className="md-media" src={file.url} controls preload="metadata" aria-label={file.name} />
        : <button key={file.path} type="button" className="att-card" title={file.path} onClick={() => void openFile(file.path)}><span dangerouslySetInnerHTML={{ __html: FILE_ICON }} /><span className="att-text"><b>{file.name}</b><small>{(file.name.split('.').pop() || '').slice(0, 4).toUpperCase()}</small></span>{chat ? <PinButton chat={chat} kind="file" item={{ url: file.url, path: file.path, name: file.name }} /> : null}</button>)}
    </div>
  );
}

// A picture that no longer loads (moved or deleted) shows as a file card, never a broken image.
function Thumb({ url, name, path, list, chat }: { url: string; name: string; path: string; list: { src: string; alt: string }[]; chat: string | null }) {
  const [broken, setBroken] = useState(false);
  if (broken) return <button type="button" className="att-card" title={path} onClick={() => void openFile(path)}><span dangerouslySetInnerHTML={{ __html: FILE_ICON }} /><span className="att-text"><b>{name}</b><small>{t('Not found')}</small></span></button>;
  return <a className="att-thumb" href={url} title={name} onClick={event => { event.preventDefault(); openImage(url, list); }}><img src={url} alt={name} loading="lazy" onError={() => setBroken(true)} />{chat ? <PinButton chat={chat} kind="media" item={{ url, path, name }} /> : null}</a>;
}

export function Steps({ steps, open: startOpen, onTerm }: { steps: Step[]; open: boolean; onTerm?: (id: string) => void }) {
  const [open, setOpen] = useState<boolean | null>(null);
  const last = steps.at(-1)!;
  return (
    <details className="steps" data-steps={String(steps[0].at)} open={open ?? startOpen} onToggle={event => setOpen((event.target as HTMLDetailsElement).open)}>
      <summary><span className="count">{steps.length === 1 ? '1 step' : t`${steps.length} steps`}</span><span className="latest">{toolLine(last)}</span></summary>
      <ul>
        {steps.map((step, index) => {
          const key = `${step.id || ''}:${index}`;
          if ((step.tool === 'Bash' || step.tool === 'PowerShell') && step.id) {
            const out = step.output;
            return <li key={key} className="step"><span className="when">{hhmm(step.at)}</span><span className="what">{toolLine(step)}</span><button type="button" className="linkish" onClick={() => onTerm?.(step.id!)}>{t('view')}</button><span className={`tstate ${out ? (out.failed ? 'bad' : 'ok') : 'run'}`}>{out ? (out.failed ? 'failed' : 'done') : 'running…'}</span></li>;
          }
          if (step.change) return <li key={key} className="step"><span className="when">{hhmm(step.at)}</span><span className="what" dangerouslySetInnerHTML={{ __html: changeHtml(step.change, esc) }} /></li>;
          return <li key={key} className={`step ${step.failed ? 'bad' : ''}`}><span className="when">{hhmm(step.at)}</span><span className="what">{toolLine(step)}</span></li>;
        })}
      </ul>
    </details>
  );
}

// Sub-agent cards and finished-work notes are drawn by the classic look's own functions, so they match it exactly.
const subOpen = new Set<string>();
function SubAgent({ item, live }: { item: Sub; live: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const host = box.current; if (!host) return;
    const keep = (event: Event) => { const card = event.target as HTMLDetailsElement; if (!card.matches?.('details.subagent')) return; if (card.open) subOpen.add(card.dataset.sub || ''); else subOpen.delete(card.dataset.sub || ''); };
    host.addEventListener('toggle', keep, true); return () => host.removeEventListener('toggle', keep, true);
  }, []);
  return <div className="raw-row" ref={box} dangerouslySetInnerHTML={{ __html: subagentHtml(item, live, { esc, markdown, openSubs: subOpen }) }} />;
}

export const RowView = memo(function RowView({ row, agentName, live, onUnsend, onShowEarlier, onTerm, onSignIn, provider = '' }: { row: Row; agentName: string; agentAvatar?: string; live: boolean; onUnsend: (sequence: number) => void; onShowEarlier: () => void; onTerm?: (id: string) => void; onSignIn?: () => void; provider?: string }) {
  if (row.kind === 'steps') return <Steps steps={row.steps} open={live && row.last} onTerm={onTerm} />;
  const tokens = (value: unknown) => typeof value === 'object' && value ? tokenText(value as never) : typeof value === 'number' ? anyTokens(value) : String(value ?? '');
  if (row.kind === 'qa') {
    const item = row.item;
    if (item.role === 'qa-ask') return <Bubble name={agentName} time={hhmm(item.at)} html={markdown(item.title.replace(/mcp__[a-z0-9_]+?__/gi, ''))}>{item.labels.length > 1 ? <ol className="qa-list">{item.labels.map(label => <li key={label}>{label}</li>)}</ol> : item.labels.length === 1 ? <p className="qa-one"><b>{item.labels[0]}</b></p> : null}</Bubble>;
    const body = item.action !== 'accept' ? <em>{item.approval ? t('Declined') : item.action === 'expired' ? '(question dropped)' : t('Skipped')}</em>
      : item.approval ? <em>{t('Approved')}</em> : item.rows.length > 1 ? item.rows.map(answer => <div key={answer.label} className="qa-ans"><span className="qa-l">{answer.label}</span><br />{String(answer.value)}</div>) : item.rows.length ? String(item.rows[0].value) : <em>{t('Sent')}</em>;
    return <Bubble mine name={t('You')} time={hhmm(item.at)}>{body}</Bubble>;
  }
  const item = row.item;
  switch (item.role) {
    case 'human': {
      const { text } = attachedFiles(item.text);
      return <Bubble mine name={t('You')} time={hhmm(item.at)} voice={item.voice} onUnsend={item.sequence ? () => onUnsend(item.sequence!) : undefined}><Files text={item.text} part="top" /><span className="md-in" dangerouslySetInnerHTML={{ __html: markdown(text) }} /><Files text={item.text} part="cards" /></Bubble>;
    }
    case 'agent':
      return <Bubble name={agentName} time={hhmm(item.at)} html={markdown(item.text)} eventId={item.uid} text={item.text}>{item.tokens ? <div className="tok" title={t('Tokens this reply used')}>{tokenText(item.tokens)}</div> : null}</Bubble>;
    case 'cleared':
      return <div className="cleared"><span>{item.keep ? t`Fresh session · ${clearedText(item)}` : t`Chat cleared · ${clearedText(item)}`}{item.tokens ? <> · <span className="tok">{tokens(item.tokens)}</span></> : null}</span>{item.earlier ? <button type="button" className="btn small quiet" onClick={onShowEarlier}>{t('Show earlier messages')}</button> : null}</div>;
    case 'stuck':
      return <div className="stuck-note" role="status"><svg className="stuck-icon" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M10 9v6M14 9v6" /></svg><span className="stuck-text">{t('This agent got stuck, so I stopped it. Your chat is kept.')}</span></div>;
    case 'subagent':
      return <SubAgent item={item} live={live} />;
    case 'report':
      return <div className="raw-row" dangerouslySetInnerHTML={{ __html: reportHtml(item, esc, hhmm) }} />;
    case 'error': {
      const needsSignIn = /is not installed|usage limit|limit reached|not signed in|not logged in|log ?in again|sign ?in again|unauthorized|401/i.test(item.text);
      return <div className="card bad"><h4>{t('Needs attention')}</h4><div className="md" dangerouslySetInnerHTML={{ __html: markdown(clearedText(item)) }} />{needsSignIn ? <button type="button" className="btn small primary" onClick={onSignIn} data-provider={provider || 'claude'}>{/is not installed/i.test(item.text) ? t('Install Claude Code') : t('Sign in again')}</button> : null}</div>;
    }
    default:
      return <div className="note">{clearedText(item)}{item.tokens ? <> · <span className="tok">{tokens(item.tokens)}</span></> : null} · {hhmm(item.at)}</div>;
  }
});
