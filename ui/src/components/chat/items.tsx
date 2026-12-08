import { createContext, memo, useContext, useState } from 'react';
import { Link } from '@tanstack/react-router';
import { toolLine } from '../../../../public/chat-activity.js';
import { t } from '../../lib/i18n';
import { anyTokens, attachedFiles, clearedText, hhmm, tokenText, type Answered, type Item, type Step, type Sub } from '../../lib/chat';
import { markdown } from '../../lib/rich';
import { Avatar } from '../views';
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

export function Bubble({ mine = false, name, avatar, time, html, voice = false, children, onUnsend, eventId }: { mine?: boolean; name: string; avatar?: string; time?: string; html?: string; voice?: boolean; children?: React.ReactNode; onUnsend?: () => void; eventId?: string }) {
  const agentId = useContext(AgentId);
  return (
    <div className={`msg${mine ? ' mine' : ''}`} data-event={eventId || undefined}>
      {mine ? null : <Avatar agent={{ id: agentId, name, avatar }} />}
      <div className="bubble">
        <div className="who"><strong>{name}</strong>{voice ? <span className="tag">{t('Spoken')}</span> : null}{time ? <time>{time}</time> : null}
          {onUnsend ? <button type="button" className="unsend" onClick={onUnsend} title={t('Unsend')} aria-label={t('Unsend this message')}>{t('Unsend')}</button> : null}
        </div>
        {html ? <div className="md" dangerouslySetInnerHTML={{ __html: html }} /> : null}
        {children}
      </div>
    </div>
  );
}

function Files({ text }: { text: string }) {
  const { files } = attachedFiles(text);
  const chat = useContext(PinChat);
  if (!files.length) return null;
  const pictures = files.filter(file => file.picture).map(file => ({ src: file.url, alt: file.name }));
  return (
    <div className="att">
      {files.map(file => file.picture
        ? <span key={file.path} className="att-item"><Thumb url={file.url} name={file.name} path={file.path} list={pictures} />{chat ? <PinButton chat={chat} kind="media" item={{ url: file.url, path: file.path, name: file.name }} /> : null}</span>
        : file.video ? <video key={file.path} className="md-media" src={file.url} controls preload="metadata" aria-label={file.name} />
        : <span key={file.path} className="att-item"><button type="button" className="att-card" title={file.path} onClick={() => void openFile(file.path)}><b>{file.name}</b><small>{(file.name.split('.').pop() || '').slice(0, 4).toUpperCase()}</small></button>{chat ? <PinButton chat={chat} kind="file" item={{ url: file.url, path: file.path, name: file.name }} /> : null}</span>)}
    </div>
  );
}

// A picture that no longer loads (moved or deleted) shows as a file card, never a broken image.
function Thumb({ url, name, path, list }: { url: string; name: string; path: string; list: { src: string; alt: string }[] }) {
  const [broken, setBroken] = useState(false);
  if (broken) return <button type="button" className="att-card" title={path} onClick={() => void openFile(path)}><b>{name}</b><small>{t('Not found')}</small></button>;
  return <button type="button" className="att-thumb" title={name} onClick={() => openImage(url, list)}><img src={url} alt={name} loading="lazy" onError={() => setBroken(true)} /></button>;
}

export function Steps({ steps, open: startOpen }: { steps: Step[]; open: boolean }) {
  const [open, setOpen] = useState<boolean | null>(null);
  const last = steps.at(-1)!;
  return (
    <details className="steps" open={open ?? startOpen} onToggle={event => setOpen((event.target as HTMLDetailsElement).open)}>
      <summary><span className="count">{steps.length === 1 ? t('1 step') : t`${steps.length} steps`}</span><span className="latest">{toolLine(last)}</span></summary>
      <ul>
        {steps.map((step, index) => (
          <li key={`${step.id || ''}:${index}`} className={step.failed || step.output?.failed ? 'bad' : ''}><time>{hhmm(step.at)}</time><span>{toolLine(step)}</span></li>
        ))}
      </ul>
    </details>
  );
}

function SubAgent({ item, live }: { item: Sub; live: boolean }) {
  const state = item.done ? (item.failed ? 'failed' : 'done') : live ? 'working' : 'stopped';
  const label = { working: t('Working…'), done: t('Done'), failed: t('Failed'), stopped: t('Stopped') }[state];
  const description = typeof item.input.description === 'string' ? item.input.description : '';
  const prompt = typeof item.input.prompt === 'string' ? item.input.prompt : '';
  return (
    <details className={`subagent ${state}`}>
      <summary><i className={`dot ${state}`} aria-hidden="true" /><span className="sa-main"><b>{t('Sub-agent')}{description ? `: ${description}` : ''}</b><small>{item.steps.length === 1 ? t`${item.steps.length} step` : t`${item.steps.length} steps`}</small></span><span className="state">{label}</span></summary>
      <div className="sa-body">
        {prompt ? <><p className="sa-h">{t('Asked')}</p><div className="md" dangerouslySetInnerHTML={{ __html: markdown(prompt) }} /></> : null}
        {item.steps.length ? <><p className="sa-h">{t('Steps')}</p><ol>{item.steps.slice(-40).map((step, index) => <li key={index}><b>{step.tool}</b> {Object.values(step.input || {}).filter(value => typeof value === 'string').join(' · ').slice(0, 140)}</li>)}</ol></> : null}
        {item.result || item.text ? <><p className="sa-h">{t('Reported back')}</p><div className="md" dangerouslySetInnerHTML={{ __html: markdown(item.result || item.text) }} /></> : null}
      </div>
    </details>
  );
}

type Report = { state?: string; failed?: number; done?: number; until?: string; line?: string; title?: string; agent?: string; running?: number; taskId?: string };
function ReportNote({ report, at }: { report: Report; at: string }) {
  const head = report.state === 'batch' ? (report.failed ? t`All finished: ${report.done} done, ${report.failed} failed` : t('All done'))
    : report.state === 'done' ? t('Done') : report.state === 'limit' ? t('Stopped on a usage limit') : t('Failed');
  const line = report.state === 'limit' ? t`It carries on by itself at ${hhmm(report.until)}.` : report.line;
  const tone = report.state === 'failed' || report.failed ? 'bad' : report.state === 'limit' ? 'warn' : 'good';
  return (
    <div className={`report ${tone}`} role="status">
      <i aria-hidden="true" />
      <span className="report-text"><b>{head}</b> {report.state === 'batch' ? line : <>{report.title} · {report.agent}{line ? <span className="report-line">{line}</span> : null}{report.running ? <span className="report-line">{report.running === 1 ? t('1 still running') : t`${report.running} still running`}</span> : null}</>}</span>
      <time>{hhmm(at)}</time>
      <Link className="btn small" to="/$section" params={{ section: 'tasks' }}>{t('Open')}</Link>
    </div>
  );
}

export const RowView = memo(function RowView({ row, agentName, agentAvatar, live, onUnsend, onShowEarlier }: { row: Row; agentName: string; agentAvatar?: string; live: boolean; onUnsend: (sequence: number) => void; onShowEarlier: () => void }) {
  if (row.kind === 'steps') return <Steps steps={row.steps} open={live && row.last} />;
  if (row.kind === 'qa') {
    const item = row.item;
    if (item.role === 'qa-ask') return <Bubble name={agentName} avatar={agentAvatar} time={hhmm(item.at)} html={markdown(item.title.replace(/mcp__[a-z0-9_]+?__/gi, ''))}>{item.labels.length > 1 ? <ol className="qa-list">{item.labels.map(label => <li key={label}>{label}</li>)}</ol> : item.labels.length === 1 ? <p className="qa-one"><b>{item.labels[0]}</b></p> : null}</Bubble>;
    const body = item.action !== 'accept' ? <em>{item.approval ? t('Declined') : item.action === 'expired' ? t('Question dropped') : t('Skipped')}</em>
      : item.approval ? <em>{t('Approved')}</em> : item.rows.length > 1 ? item.rows.map(answer => <div key={answer.label} className="qa-ans"><span className="muted">{answer.label}</span><br />{String(answer.value)}</div>) : item.rows.length ? String(item.rows[0].value) : <em>{t('Sent')}</em>;
    return <Bubble mine name={t('You')} time={hhmm(item.at)}><div className="md">{body}</div></Bubble>;
  }
  const item = row.item;
  switch (item.role) {
    case 'human': {
      const { text } = attachedFiles(item.text);
      return <Bubble mine name={t('You')} time={hhmm(item.at)} voice={item.voice} html={markdown(text)} onUnsend={item.sequence ? () => onUnsend(item.sequence!) : undefined}><Files text={item.text} /></Bubble>;
    }
    case 'agent':
      return <Bubble name={agentName} avatar={agentAvatar} time={hhmm(item.at)} html={markdown(item.text)} eventId={item.uid}><div className="reply-tools"><SpeakButton text={item.text} />{item.tokens ? <span className="tok" title={t('Tokens this reply used')}>{tokenText(item.tokens)}</span> : null}</div></Bubble>;
    case 'cleared':
      return <div className="divider"><span>{item.keep ? t`Fresh session · ${clearedText(item)}` : t`Chat cleared · ${clearedText(item)}`}{item.tokens ? ` · ${anyTokens(item.tokens)}` : ''}</span>{item.earlier ? <button type="button" className="btn small quiet" onClick={onShowEarlier}>{t('Show earlier messages')}</button> : null}</div>;
    case 'stuck':
      return <div className="note warn" role="status">{t('This agent got stuck, so I stopped it. Your chat is kept.')}</div>;
    case 'subagent':
      return <SubAgent item={item} live={live} />;
    case 'report':
      return <ReportNote report={item.report as unknown as Report} at={item.at} />;
    case 'error':
      return <div className="card bad" role="alert"><h4>{t('Needs attention')}</h4><div className="md" dangerouslySetInnerHTML={{ __html: markdown(clearedText(item)) }} /></div>;
    default:
      return <div className="note">{clearedText(item)}{item.tokens ? ` · ${anyTokens(item.tokens)}` : ''} · {hhmm(item.at)}</div>;
  }
});
