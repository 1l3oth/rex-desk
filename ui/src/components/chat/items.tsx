import { createContext, memo, useContext, useRef, useState } from 'react';
import { Change, toolLine } from './activity';
import { SubAgentCard, WorkReport, type WorkReportItem } from './sidebits';
import { t } from '../../lib/i18n';
import { anyTokens, attachedFiles, attachmentText, clearedText, hhmm, tokenText, type Answered, type Item, type Step } from '../../lib/chat';
import { useNear } from '../../lib/older';
import { markdown } from '../../lib/rich';
import { PinButton } from './pins';
import { openFile, openImage } from './viewer';
import { FolderIcon, openFolder } from '../files/list';
import { SpeakButton } from './voice';
import { CopyButton } from './copy';
import { SmallPicture } from '../small-picture';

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
  // Keys never count from the top: older rows come in above, and a row that changed its key would lose its place on screen.
  const rows: Row[] = [], used = new Map<string, number>(); let group: Step[] = [];
  const flush = () => { if (group.length) rows.push({ key: `s:${rows.at(-1)?.key || group[0].at}`, kind: 'steps', steps: group, last: false }); group = []; };
  items.forEach(item => {
    if (item.role === 'tool') { group.push(item); return; }
    flush();
    const name = `${item.role}:${item.at}:${'sequence' in item ? item.sequence ?? '' : 'uid' in item ? item.uid : 'id' in item ? item.id : ''}`, again = used.get(name) || 0, key = again ? `${name}:${again}` : name;
    used.set(name, again + 1);
    rows.push(item.role === 'qa-ask' || item.role === 'qa-answer' ? { key, kind: 'qa', item } : { key, kind: 'item', item });
  });
  flush();
  const tail = rows.at(-1); if (tail?.kind === 'steps') tail.last = true;
  return rows;
}

// The classic message (public/chat.js bubble): initials, name and time, the text, and Listen and Copy under a reply.
const UNSEND_ICON = <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.7 8.5h5.6l.7-8.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>;
const MIC = <svg className="vmic" viewBox="0 0 16 16" width="12" height="12" role="img"><rect x="5.5" y="1.5" width="5" height="8" rx="2.5" fill="none" stroke="currentColor" strokeWidth="1.4" /><path d="M3 7.5a5 5 0 0 0 10 0M8 12.5v2" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" /></svg>;
const initials = (name: string) => String(name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map(word => word[0]).join('').toUpperCase() || '?';

export function Bubble({ mine = false, name, time, html, voice = false, children, onUnsend, eventId, text }: { mine?: boolean; name: string; avatar?: string; time?: string; html?: string; voice?: boolean; children?: React.ReactNode; onUnsend?: () => void; eventId?: string; text?: string }) {
  return (
    <div className={`msg ${mine ? 'mine' : ''}`} data-event={eventId || undefined}>
      {onUnsend ? <button type="button" className="unsend" onClick={onUnsend} title={t('Unsend')} aria-label={t('Unsend this message')}>{UNSEND_ICON}</button> : null}
      <div className="avatar">{initials(name)}</div>
      <div className="bubble">
        <div className="who"><strong>{name}</strong><span>{time}{voice ? <> <span aria-label={t('Sent by voice')}>{MIC}</span></> : null}</span></div>
        <div className="md">{html ? <span className="md-in" dangerouslySetInnerHTML={{ __html: html }} /> : null}{children}</div>
        {mine ? null : <div className="msg-acts">{text !== undefined ? <><SpeakButton text={text} /><CopyButton /></> : null}</div>}
      </div>
    </div>
  );
}

// Pictures sit above the text and other files under it, as in the classic chat (public/chat-media.js attachedFiles).
const FILE_ICON = <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" aria-hidden="true"><path d="M6 3h8l4 4v14H6z" /><path d="M14 3v4h4" /></svg>;
export function Files({ text, part }: { text: string; part: 'top' | 'cards' }) {
  const { files } = attachedFiles(text);
  const chat = useContext(PinChat);
  const pictures = files.filter(file => file.picture).map(file => ({ src: file.url, alt: file.name }));
  if (part === 'top') {
    const thumbs = files.filter(file => file.picture);
    return thumbs.length ? <div className="att-thumbs">{thumbs.map(file => <Thumb key={file.path} url={file.url} name={file.name} path={file.path} list={pictures} chat={chat} />)}</div> : null;
  }
  const cards = files.filter(file => !file.picture);
  if (!cards.length) return null;
  const folderOf = (file: { path: string; name: string }) => cards.some(other => other.path !== file.path && other.name === file.name) ? ` · ${file.path.split(/[\\/]/).filter(Boolean).at(-2) || ''}` : '';
  return (
    <div className="att-cards">
      {cards.map(file => file.video ? <video key={file.path} className="md-media" src={file.url} controls preload="metadata" aria-label={file.name} />
        : <button key={file.path} type="button" className="att-card" title={file.path} onClick={() => void (file.dir ? openFolder(file.path) : openFile(file.path))}>{file.dir ? <FolderIcon size={18} /> : FILE_ICON}<span className="att-text"><b>{file.name}</b><small>{file.dir ? t('Folder') : (file.name.split('.').pop() || '').slice(0, 4).toUpperCase()}{folderOf(file)}</small></span></button>)}
    </div>
  );
}

// A picture that no longer loads (moved or deleted) shows as a file card, never a broken image.
function Thumb({ url, name, path, list, chat }: { url: string; name: string; path: string; list: { src: string; alt: string }[]; chat: string | null }) {
  const [broken, setBroken] = useState(false);
  if (broken) return <button type="button" className="att-card" title={path} onClick={() => void openFile(path)}>{FILE_ICON}<span className="att-text"><b>{name}</b><small>{t('Not found')}</small></span></button>;
  return <a className="att-thumb" href={url} title={name} onClick={event => { event.preventDefault(); openImage(url, list); }}><SmallPicture src={url} alt={name} onError={() => setBroken(true)} />{chat ? <PinButton chat={chat} kind="media" item={{ url, path, name }} /> : null}</a>;
}

type Behind = NonNullable<Step['behind']>;
// Steps not read yet stand as one line in a list the person opened; they are read when it comes near the screen. A list that is
// open by itself, while the agent works, shows only its latest steps: all of them would push the person's message far up.
function StepsBehind({ behind, onSteps }: { behind: Behind; onSteps: (behind: Behind) => Promise<unknown> }) {
  const mark = useRef<HTMLLIElement>(null); useNear(mark, true, behind.read || behind.missing, () => onSteps(behind), 300);
  return <li ref={mark} className="step behind"><span className="what">{t('Loading…')}</span></li>;
}

export function Steps({ steps, open: startOpen, onTerm, onSteps }: { steps: Step[]; open: boolean; onTerm?: (id: string) => void; onSteps?: (behind: Behind) => Promise<unknown> }) {
  const [open, setOpen] = useState<boolean | null>(null), [asked, setAsked] = useState(false);
  const last = steps.at(-1)!, count = steps.reduce((sum, step) => sum + (step.behind?.missing ?? 1), 0);
  return (
    <details className="steps" data-steps={String(steps[0].at)} open={open ?? startOpen} onToggle={event => setOpen((event.target as HTMLDetailsElement).open)}>
      <summary onClick={() => setAsked(true)}><span className="count">{count === 1 ? '1 step' : t`${count} steps`}</span><span className="latest">{toolLine(last)}</span></summary>
      <ul>
        {steps.map((step, index) => {
          if (step.behind) return asked && (open ?? startOpen) && onSteps ? <StepsBehind key={`behind:${step.behind.from}`} behind={step.behind} onSteps={onSteps} /> : null;
          const key = step.id ? `${step.id}:${step.at}` : `${step.at}:${steps.length - index}`;
          if ((step.tool === 'Bash' || step.tool === 'PowerShell') && step.id) {
            const out = step.output;
            return <li key={key} className="step"><span className="when">{hhmm(step.at)}</span><span className="what">{toolLine(step)}</span><button type="button" className="linkish" onClick={() => onTerm?.(step.id!)}>{t('view')}</button><span className={`tstate ${out ? (out.failed ? 'bad' : 'ok') : 'run'}`}>{out ? (out.failed ? 'failed' : 'done') : 'running…'}</span></li>;
          }
          if (step.change) return <li key={key} className="step"><span className="when">{hhmm(step.at)}</span><span className="what"><Change change={step.change} /></span></li>;
          return <li key={key} className={`step ${step.failed ? 'bad' : ''}`}><span className="when">{hhmm(step.at)}</span><span className="what">{toolLine(step)}</span></li>;
        })}
      </ul>
    </details>
  );
}


// What became of the command on a card. Nobody wrote it, so it is a line and no bubble.
function Ran({ command, signIn, ended, action, agentName, time }: { command: string; signIn: boolean; ended: boolean; action: string; agentName: string; time: string }) {
  const good = action === 'accept';
  const text = !good ? action === 'expired' ? t`${agentName} no longer waits for this.` : t('Skipped')
    : ended ? signIn ? t`Sign-in finished: ${command}` : t`Finished: ${command}` : signIn ? t('You said you are signed in.') : t('You said it is done.');
  return <div className="note ran">{good ? <span className="tl-st ok" aria-hidden="true">✓</span> : null}<span>{text} · {time}</span></div>;
}

export const RowView = memo(function RowView({ row, agentName, live, onUnsend, onSteps, onShowEarlier, onTerm, onSignIn, provider = '' }: { row: Row; agentName: string; agentAvatar?: string; live: boolean; onUnsend: (sequence: number) => void; onSteps?: (behind: Behind) => Promise<unknown>; onShowEarlier: () => void; onTerm?: (id: string) => void; onSignIn?: () => void; provider?: string }) {
  if (row.kind === 'steps') return <Steps steps={row.steps} open={live && row.last} onTerm={onTerm} onSteps={onSteps} />;
  const tokens = (value: unknown) => typeof value === 'object' && value ? tokenText(value as never) : typeof value === 'number' ? anyTokens(value) : String(value ?? '');
  if (row.kind === 'qa') {
    const item = row.item;
    if (item.role === 'qa-ask') return <Bubble name={agentName} time={hhmm(item.at)} html={markdown(item.title.replace(/mcp__[a-z0-9_]+?__/gi, ''))}>{item.labels.length > 1 ? <ol className="qa-list">{item.labels.map(label => <li key={label}>{label}</li>)}</ol> : item.labels.length === 1 ? <p className="qa-one"><b>{item.labels[0]}</b></p> : null}</Bubble>;
    const body = item.action !== 'accept' ? <em>{item.approval ? t('Declined') : item.action === 'expired' ? '(question dropped)' : t('Skipped')}</em>
      : item.approval ? <em>{t('Approved')}</em> : item.rows.length > 1 ? item.rows.map(answer => <div key={answer.label} className="qa-ans"><span className="qa-l">{answer.label}</span><br />{String(answer.value)}</div>) : item.rows.length ? String(item.rows[0].value) : <em>{t('Sent')}</em>;
    // Words and files sent from the message box on the card (L660) show as written, with the pictures, never a bare "Declined".
    const note = item.feedback || item.files?.length ? `${item.feedback || ''}${attachmentText(item.files || [])}` : '';
    if (note) return <Bubble mine name={t('You')} time={hhmm(item.at)}>{item.action === 'accept' && (item.rows.length || item.approval) ? <div className="qa-ans">{body}</div> : null}<Files text={note} part="top" /><span className="md-in" dangerouslySetInnerHTML={{ __html: markdown(attachedFiles(note).text.trim()) }} /><Files text={note} part="cards" /></Bubble>;
    if (item.ran) return <Ran {...item.ran} action={item.action} agentName={agentName} time={hhmm(item.at)} />;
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
      return <SubAgentCard item={item} live={live} />;
    case 'report':
      return <WorkReport item={item as unknown as WorkReportItem} />;
    case 'error': {
      const needsSignIn = /is not installed|usage limit|limit reached|not signed in|not logged in|log ?in again|sign ?in again|unauthorized|401/i.test(item.text);
      return <div className="card bad"><h4>{t('Needs attention')}</h4><div className="md" dangerouslySetInnerHTML={{ __html: markdown(clearedText(item)) }} />{needsSignIn ? <button type="button" className="btn small primary" onClick={onSignIn} data-provider={provider || 'claude'}>{/is not installed/i.test(item.text) ? t('Install Claude Code') : t('Sign in again')}</button> : null}</div>;
    }
    default:
      return <div className="note">{clearedText(item)}{item.tokens ? <> · <span className="tok">{tokens(item.tokens)}</span></> : null} · {hhmm(item.at)}</div>;
  }
});
