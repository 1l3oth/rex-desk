/* eslint-disable @typescript-eslint/no-explicit-any */
import '../styles/side-activity.css';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { hhmm, type ChatEvent, type FileChange } from '../lib/chat';
import { still } from '../lib/calm';
import { t } from '../lib/i18n';
import { freshen, queryClient } from '../lib/query';
import { lineText } from '../lib/tool-line';
import type { Badge } from '../lib/chat-head';
import { canShow, forYou, joinDoings, stepNow, wayOf, type DoneRow, type DoneStep, type Doings, type Stop } from '../lib/way';
import { hideSecrets } from '../../../src/hide-secrets.js';
import { ICONS } from '../components/chat/head';
import { SubAgentCard, jumpToSub, subagentsFromEvents } from '../components/chat/sidebits';
import { Av, RexCore } from './av';
import { nav } from './open';
import { usePanes } from './panes';
import { useSideTab } from './side-tab';
import type { Doing } from './side-frame';

// Activity: one line from the start to the answer. The agent's face stands where it is right now. The rows come from
// src/doings.js, their place on the line from lib/way.ts; code and commands show only after a press.
const kept = new Set<string>();
const useKept = (id: string, first = false) => {
  const [open, setOpen] = useState(() => kept.has(id) || (first && !kept.has(`-${id}`)));
  return [open, () => { kept.delete(open ? id : `-${id}`); kept.add(open ? `-${id}` : id); setOpen(!open); }] as const;
};
const icon = (body: ReactNode, width = 2) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{body}</svg>;
const DONE = icon(<path d="M20 6 9 17l-5-5" />, 3.2), BAD = icon(<path d="M6 6l12 12M18 6 6 18" />, 2.6), NEXT = icon(<path d="m9 6 6 6-6 6" />, 2.2), MOON = icon(<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" />, 1.9);
const OFF = icon(<path d="M12 2.5v9M18.4 6.6a9 9 0 1 1-12.8 0" />, 2), PERSON = icon(<><circle cx="12" cy="8" r="4" /><path d="M5 20c.8-3.6 3.6-5.5 7-5.5s6.200 1.900 7 5.500" /></>);
const KIND: Record<string, Badge> = { Writing: 'edit', Reading: 'search', Testing: 'test', 'Running a command': 'command' };
const iconOf = (row: DoneRow) => row.kind === 'trouble' || row.state === 'failed' ? BAD : row.kind === 'you' ? PERSON : ICONS[(row.steps && KIND[row.steps.at(-1)?.verb || '']) || 'think'];

export function long(seconds = 0) {
  const minutes = Math.round(seconds / 60);
  if (minutes < 1) return t('under 1 min');
  if (minutes < 60) return t`${minutes} min`;
  return minutes < 1440 ? t`${Math.floor(minutes / 60)} h ${minutes % 60} min` : t`${Math.round(minutes / 1440)}d`;
}
export const clock = (seconds: number) => `${seconds >= 3600 ? `${Math.floor(seconds / 3600)}:` : ''}${String(Math.floor(seconds / 60) % 60).padStart(seconds >= 3600 ? 2 : 1, '0')}:${String(seconds % 60).padStart(2, '0')}`;

const askedFor = new Map<string, string>();
/** The rows of this chat: read when Activity opens, then only what is new, together with the changes the page hears anyway. */
export function useDoings(runId: string, mark: string) {
  const queryKey = ['doing', runId], query = useQuery({
    queryKey, staleTime: Infinity, structuralSharing: false, retry: 1,
    queryFn: async () => {
      const had = queryClient.getQueryData<Doings & { ahead: number }>(queryKey), news = await api<Doings>(`/runs/${encodeURIComponent(runId)}/doing${had ? `?after=${had.rev}&list=${encodeURIComponent(had.list)}` : ''}`);
      // The clock of the computer it works on can go ahead of or behind the one that shows it.
      return { ...joinDoings(had, news), ahead: news.now ? Date.parse(news.now) - Date.now() : 0 };
    },
  });
  const seen = useRef(mark);
  // What was kept from the last time may be old: opening the page reads once.
  useEffect(() => { if (queryClient.getQueryData(['doing', runId])) void freshen(queryClient, ['doing', runId]); }, [runId]);
  useEffect(() => {
    if (seen.current === mark) return;
    seen.current = mark; if (askedFor.get(runId) === mark) return;
    askedFor.set(runId, mark); void freshen(queryClient, ['doing', runId]);
  }, [mark, runId]);
  return query;
}

/** Counts by itself, without drawing anything else again. */
export function Since({ at, ahead, show, every = 1000 }: { at: string; ahead: number; show: (seconds: number) => string; every?: number }) {
  const node = useRef<HTMLTimeElement>(null), words = () => show(Math.max(0, Math.floor((Date.now() + ahead - Date.parse(at)) / 1000)));
  useEffect(() => { const timer = setInterval(() => { if (node.current && !document.hidden) node.current.textContent = words(); }, every); return () => clearInterval(timer); });
  return Number.isNaN(Date.parse(at)) ? null : <time ref={node}>{words()}</time>;
}

// ---- What a step changed or ran
const WORDS = /("(?:[^"\\]|\\.)*"?|'(?:[^'\\]|\\.)*'?|`[^`]*`?)|(\/\/.*|#\s.*)|\b(export|function|return|const|let|if|else|for|import|from|null|true|false|class|await|async|new|def)\b|\b([A-Za-z_]\w*)(?=\()/g;
function Colored({ text }: { text: string }) {
  const out: ReactNode[] = []; let at = 0;
  for (const found of text.matchAll(WORDS)) { if (found.index > at) out.push(text.slice(at, found.index)); out.push(<u key={found.index} className={found[1] ? 'c-s' : found[2] ? 'c-c' : found[3] ? 'c-k' : 'c-f'}>{found[0]}</u>); at = found.index + found[0].length; }
  return <>{out}{text.slice(at)}</>;
}
const ROOM = 14;
function CodeView({ change }: { change: FileChange }) {
  const [all, setAll] = useState(false), lines = all ? change.diff : change.diff.slice(0, ROOM), left = change.diff.length - lines.length;
  if (change.hidden) return <p className="wk-note">{t`Not shown: this file usually holds secrets.`}</p>;
  if (!change.diff.length) return <p className="wk-note">{t`No line changes.`}</p>;
  return <>
    <ol className="wk-code" tabIndex={0} aria-label={t('What changed')}>{lines.map((line, index) => line === '…' ? <li key={index} className="gap">⋯</li> : <li key={index} className={line[0] === '+' ? 'new' : 'old'}><i aria-hidden="true">{line[0] === '+' ? '+' : '−'}</i><code><Colored text={hideSecrets(line.slice(1))} /></code></li>)}</ol>
    {left ? <button type="button" className="wk-more" onClick={() => setAll(true)}>{t`Show ${left} more lines`}</button> : change.more ? <p className="wk-note">{t`… ${change.more} more lines`}</p> : null}
  </>;
}
const NOISE = /^(Shell cwd was reset to .*|\[This command modified .*)$/;
function RunView({ step, tool, out }: { step: DoneStep; tool?: ChatEvent; out?: ChatEvent }) {
  const lines = hideSecrets(String(out?.text || '').replace(/\u001b\[[0-9;]*m/g, '')).split(/\r?\n/).filter(line => line.trim() && !NOISE.test(line.trim())).slice(-ROOM);
  return <>
    {step.pass !== undefined ? <p className="wk-score"><b>{step.pass}</b>{t`of ${step.pass + (step.fail || 0)} tests passed`}{step.fail ? <em>{t`${step.fail} failed`}</em> : null}</p> : null}
    <pre className="wk-out" tabIndex={0} aria-label={t('What it ran')}><b>{hideSecrets(String(tool?.input?.command || tool?.input?.cmd || ''))}</b>{lines.length ? `\n${lines.join('\n')}` : ''}</pre>
    {lines.length ? null : <p className="wk-note">{out ? t`No output.` : t`Still running…`}</p>}
  </>;
}
function StepView({ runId, step }: { runId: string; step: DoneStep }) {
  const one = (at: string) => api<ChatEvent[]>(`/runs/${encodeURIComponent(runId)}/messages?from=${at}&to=${at}`).then(list => list.find(event => String(event.sequence) === at) || null);
  const tool = useQuery({ queryKey: ['doing-step', runId, step.id], queryFn: () => one(step.id), staleTime: Infinity }), out = useQuery({ queryKey: ['doing-step', runId, step.out], queryFn: () => one(step.out!), enabled: Boolean(step.shell && step.out), staleTime: Infinity });
  if (tool.isPending || (step.shell && step.out && out.isPending)) return <div className="wk-view"><p className="wk-note">{t('Loading…')}</p></div>;
  const event = tool.data as (ChatEvent & { change?: FileChange }) | null | undefined;
  if (!event) return <div className="wk-view"><p className="wk-note">{t('This is not kept any more.')}</p></div>;
  return <div className="wk-view">{event.change ? <CodeView change={event.change} /> : <RunView step={step} tool={event} out={out.data || undefined} />}</div>;
}
const Counts = ({ step }: { step: DoneStep }) => step.file ? <span className="wk-counts"><i className="add">+{step.added}</i>{step.removed ? <i className="del">−{step.removed}</i> : null}</span> : null;

// ---- The rows
function StepRow({ runId, step }: { runId: string; step: DoneStep }) {
  const [open, flip] = useKept(`step:${runId}:${step.id}`), words = <><span className="wk-line">{lineText(step.line)}</span><Counts step={step} /></>;
  return <li className={step.failed ? 'bad' : ''}>{canShow(step) ? <button type="button" className="wk-did" aria-expanded={open} onClick={flip}>{words}</button> : <div className="wk-did">{words}</div>}{open && canShow(step) ? <StepView runId={runId} step={step} /> : null}</li>;
}
const rowWords = (row: DoneRow): string => {
  const who = row.who?.name || row.to?.name || '';
  return row.kind === 'you' ? t`You: ${row.text || ''}` : row.kind === 'answer' ? (row.to ? t`Answered ${who}: ${row.text || ''}` : t`Answered you: ${row.text || ''}`) : row.kind === 'trouble' ? row.text || '' : row.kind === 'sent' ? t`Asked ${who}: ${lineText(row.title)}`
    : row.kind === 'back' ? (row.state === 'needs-manager' ? t`${who} asks: ${row.text || ''}` : t`${who} answered: ${row.text || lineText(row.title)}`) : row.kind === 'got' ? t`${who} asked: ${lineText(row.title)}` : lineText(row.title);
};
export type About = { runId: string; snap: any; talk: () => void };
const whoOf = (snap: any, id = '') => id === 'main' ? null : (snap.specialists || []).find((agent: any) => agent.id === id);
function Face({ snap, id, name }: { snap: any; id: string; name: string }) { return id === 'main' ? <RexCore size="xs" /> : <Av name={name} agent={whoOf(snap, id) || null} size="xs" />; }

/** What opens under a row: its steps, or its one step at once. */
function Inside({ row, about }: { row: DoneRow; about: About }) {
  const steps = row.steps || [];
  if (row.who || row.to) return <div className="wk-view low"><p>{row.text || lineText(row.title)}</p><button type="button" className="wk-btn" onClick={about.talk}>{t('Open the talk')}</button></div>;
  if (!steps.length) return <div className="wk-view low"><p>{row.text}</p></div>;
  if (steps.length === 1 && !row.earlier) return <StepView runId={about.runId} step={steps[0]} />;
  return <ul className="wk-steps">{row.earlier ? <li><p className="wk-note">{t`${row.earlier} earlier steps`}</p></li> : null}{steps.map(step => <StepRow key={step.id} runId={about.runId} step={step} />)}</ul>;
}
const opens = (row: DoneRow) => row.steps?.length ? row.steps.length > 1 || canShow(row.steps[0]) : (row.text || '').length > 60 || Boolean(row.who || row.to);
function RowItem({ row, about, fresh }: { row: DoneRow; about: About; fresh: boolean }) {
  const [open, flip] = useKept(`row:${about.runId}:${row.id}`), who = row.who || row.to;
  const inner = <>{who ? <Face snap={about.snap} id={who.id} name={who.name} /> : iconOf(row)}<span className="wk-line">{rowWords(row)}</span><time>{hhmm(row.at)}</time></>;
  return <li className={`${row.state === 'failed' || row.kind === 'trouble' ? 'bad' : ''}${fresh ? ' fresh' : ''}`}>{opens(row) ? <button type="button" className="wk-did pic" aria-expanded={open} onClick={flip}>{inner}</button> : <div className="wk-did pic">{inner}</div>}{open && opens(row) ? <Inside row={row} about={about} /> : null}</li>;
}

// ---- Where it is now
const useShown = (() => { let on = false; const all = new Set<(value: boolean) => void>(); return () => { const [shown, set] = useState(on); useEffect(() => { all.add(set); set(on); return () => { all.delete(set); }; }, []); return [shown, () => { on = !on; all.forEach(tell => tell(on)); }] as const; }; })();
const HANDS = new Set(['Asking another agent']);
export function LiveCard({ words, step, row, since, ahead, waits, about }: { words: string; step: DoneStep | null; row?: DoneRow; since: string; ahead: number; waits: boolean; about: About }) {
  const [shown, flip] = useShown(), can = canShow(step), hands = Boolean(step && HANDS.has(step.verb)), before = row?.steps ? row.steps.length - 1 + (row.earlier || 0) : 0, [list, flipList] = useKept(`now:${about.runId}:${row?.id || ''}`);
  const label = can ? shown ? t('Hide') : step!.file ? t('Show the code') : step!.verb === 'Testing' ? t('Show the tests') : t('Show what it runs') : '';
  // A long silence is said, not judged: a big answer or a slow program takes its time.
  const quiet = (seconds: number) => `${!waits && !(step && !step.out && step.shell) && seconds >= 300 ? `${t`No movement for ${Math.floor(seconds / 60)} min`} · ` : ''}${clock(seconds)}`;
  return <section className="wk-card">
    <div className="wk-top"><b role="status">{words}</b>{since ? <Since key={since} at={since} ahead={ahead} show={quiet} /> : null}</div>
    {can || hands ? <div className="wk-do">{can && shown && step!.file ? <span className="wk-file"><code>{step!.file}</code><Counts step={step!} /></span> : null}{can ? <button type="button" className="wk-btn" aria-expanded={shown} onClick={flip}>{label}</button> : <button type="button" className="wk-btn" onClick={about.talk}>{t('Open the talk')}</button>}</div> : null}
    {can && shown ? <StepView key={step!.id} runId={about.runId} step={step!} /> : null}
    {before ? <><button type="button" className="wk-more" aria-expanded={list} onClick={flipList}>{before === 1 ? t('1 step before this') : t`${before} steps before this`}</button>{list ? <ul className="wk-steps">{row!.steps!.slice(0, -1).map(one => <StepRow key={one.id} runId={about.runId} step={one} />)}</ul> : null}</> : null}
  </section>;
}
// The question itself stands in the chat; from here it is only shown the way.
function toChat(id: string) {
  if (matchMedia('(max-width: 980px)').matches && usePanes.getState().side) usePanes.getState().toggle('side');
  requestAnimationFrame(() => {
    const cards = document.querySelectorAll<HTMLElement>('#feed .qfloat'), card = [...cards].at(-1), feed = document.getElementById('feed');
    if (!card && id) { nav.open?.('inbox', id); return; }
    if (card) { card.scrollIntoView({ block: 'center', behavior: still() ? 'auto' : 'smooth' }); card.querySelector<HTMLElement>('input, textarea, button')?.focus({ preventScroll: true }); }
    else { feed?.scrollTo({ top: feed.scrollHeight }); document.getElementById('draft')?.focus({ preventScroll: true }); }
  });
}
export type Pose = { kind: 'works' | 'waits' | 'ask' | 'stopped' | 'off' | 'meeting' | 'asleep'; title: string; text?: string; since?: string; id?: string; room?: any };
export function AskCard({ pose }: { pose: Pose }) {
  return <section className="wk-card ask"><div className="wk-top"><b>{pose.title}</b>{pose.since ? <time>{hhmm(pose.since)}</time> : null}</div>{pose.text ? <p>{pose.text}</p> : null}
    <button type="button" className="wk-more" onClick={() => toChat(pose.id || '')}>{pose.kind === 'ask' ? t('Answer in the chat') : t('Go on in the chat')}{NEXT}</button></section>;
}
export function Rest({ pose }: { pose: Pose }) {
  const since = pose.since ? <time>{t`since ${hhmm(pose.since)}`}</time> : null;
  return <div className="wk-rest"><div className="wk-top"><b role="status">{pose.title}</b>{since}</div><p>{pose.text}</p></div>;
}
export function Meeting({ room, snap }: { room: any; snap: any }) {
  const said = (member: any) => member.state === 'waiting' ? t('Needs you') : member.writing ? t('Writes something now') : ['busy', 'replying'].includes(member.state) ? t('Working') : member.state === 'offline' ? t('Offline') : t('Asleep');
  return <section className="wk-card meet"><div className="wk-top"><b role="status">{t`In the meeting “${room.name}”`}</b></div>
    <ul>{(room.members || []).filter((member: any) => member.id !== 'you').map((member: any) => <li key={member.id} className={member.writing ? 'on' : ''}><Face snap={snap} id={member.id} name={member.name || ''} /><b>{member.name}</b><small>{said(member)}</small></li>)}</ul>
    <button type="button" className="wk-btn" onClick={() => nav.open?.('room', room.id)}>{t('Open the meeting')}</button></section>;
}

/** The one thing that is true of the agent now. The order says what counts more. */
export function poseOf({ snap, run, agent, working, doing, stopped, last }: { snap: any; run: any; agent: any; working: boolean; doing: Doing; stopped: boolean; last: string }): Pose {
  const place = agent.device || t('Its computer'), state = agent.status?.state;
  if (state === 'offline') return { kind: 'off', title: t`${place} is off`, text: t('The work goes on when that computer is on again.') };
  const asked = (snap.interactions || []).find((item: any) => item.runId === run.id && item.state === 'pending');
  if (asked || run.state === 'waiting' || (state === 'waiting' && !working)) return { kind: 'ask', title: t('Needs you'), text: String(asked?.title || '') || t('It has a question for you.'), since: asked?.createdAt, id: asked?.id || '' };
  if (working) return run.activity?.wait ? { kind: 'waits', title: doing.line } : { kind: 'works', title: doing.line };
  if (stopped) return { kind: 'stopped', title: t('Stopped'), text: t('It got stuck several times, so Rex Desk stopped it.') };
  if (run.state === 'failed' || run.state === 'interrupted') return { kind: 'stopped', title: run.state === 'failed' ? t('Failed') : t('Cut off'), text: t('Write to it in the chat and it goes on.') };
  if (run.waitingOn) return { kind: 'waits', title: doing.line };
  const room = (snap.rooms || []).find((one: any) => !one.endedAt && (one.members || []).some((member: any) => member.id === agent.id && member.writing));
  if (room) return { kind: 'meeting', title: '', room };
  return { kind: 'asleep', title: agent.status?.watching ? doing.line : t('Asleep'), text: t('It wakes up when you or another agent writes to it.'), since: last };
}

export type ActivityProps = {
  snap: any; run: any; agent: any; events: ChatEvent[]; working: boolean; stopped: boolean; title: string; doing: Doing; face: ReactNode; facts: string[];
  after: { id: string; title: string }[];
};
export function ActivityTab({ snap, run, agent, events, working, stopped, title, doing, face, facts, after }: ActivityProps) {
  const talk = () => useSideTab.getState().set('messages'), about: About = { runId: run.id, snap, talk };
  const team = (snap.teamTasks || []).filter((task: any) => task.managerId === agent.id || task.workerId === agent.id).map((task: any) => `${task.id}${task.state}`).join();
  const { data, isPending } = useDoings(run.id, [events.findLast(event => event.sequence)?.sequence || 0, run.state, run.workNotes?.at || '', run.workNotes?.plan?.at || '', team].join('|'));
  const rows = data?.rows || [], ahead = data?.ahead || 0, end = rows.at(-1), pose = poseOf({ snap, run, agent, working, doing, stopped, last: end?.end || end?.at || '' });
  const busy = working || ['ask', 'waits', 'stopped'].includes(pose.kind), way = wayOf({ rows, plan: data?.plan, busy });
  const step = pose.kind === 'works' ? stepNow(rows) : null, moved = [data?.moved || '', run.activity?.at || ''].sort().at(-1)!;
  const [born] = useState(() => new Date().toISOString()), [all, showAll] = useKept(`all:${run.id}`);
  const subs = subagentsFromEvents(events, { runId: run.id }).reverse();
  const tone = pose.kind === 'works' ? 'on' : pose.kind === 'ask' || pose.kind === 'stopped' ? 'ask' : pose.kind === 'waits' ? '' : pose.kind === 'meeting' ? 'on' : 'zz';
  const card = pose.kind === 'works' || pose.kind === 'waits' ? <LiveCard words={pose.title} step={step} row={pose.kind === 'works' ? rows.findLast(row => row.state === 'now') : undefined} since={moved} ahead={ahead} waits={pose.kind === 'waits'} about={about} /> : pose.kind === 'ask' || pose.kind === 'stopped' ? <AskCard pose={pose} /> : pose.kind === 'meeting' ? <Meeting room={pose.room} snap={snap} /> : <Rest pose={pose} />;
  const here = <div className="wk-here"><span className={`wk-face ${tone}`}>{face}{tone === 'zz' ? <i className="wk-zz">{pose.kind === 'off' ? OFF : MOON}</i> : null}</span>{card}</div>;
  const letter = [...String(snap.person || '')][0]?.toUpperCase() || '', at = way.stops.findIndex(stop => stop.kind === 'now');
  // Without steps with names every row is a stop: a long piece of work shows its start and the last few.
  const named = way.stops.some(stop => stop.name), done = way.stops.filter(stop => stop.kind === 'done'), hidden = !named && !all && done.length > 7 ? new Set(done.slice(1, -5).map(stop => stop.key)) : new Set<string>();
  const line = useWalk(at < 0 ? way.stops.length : at), last = done.at(-1);
  const heading = title || lineText(way.stops[0]?.lead?.kind === 'got' ? way.stops[0].lead.title : null) || (busy ? t('Working on your message') : t('Nothing to do right now'));
  const list = (stop: Stop, few = false) => <Rows rows={stop.rows.filter(row => !(row.state === 'now' && pose.kind === 'works'))} few={few} about={about} born={born} id={`${run.id}:${stop.key}`} />;
  return (
    <div className="side-body">
      <header className="wk-head"><h2 className="wk-job">{heading}</h2>{working && way.began ? <Since at={way.began} ahead={ahead} every={20000} show={seconds => t`${long(seconds)} so far`} /> : null}</header>
      <button type="button" className="wk-facts" onClick={() => useSideTab.getState().set('about')} title={t('Its AI and computer')}>{facts.map((fact, index) => <span key={index} style={{ display: 'contents' }}>{index ? <i aria-hidden="true" /> : null}<span>{fact}</span></span>)}</button>
      <ol className="wk-way" ref={line} aria-label={t('What it did, does and does next')}>
        {way.stops.map((stop, index) => hidden.has(stop.key) ? index === 1 ? <li key="more" className="wk-stop done more"><button type="button" className="wk-more" onClick={showAll}>{t`${hidden.size} earlier`}</button></li> : null
          : stop.kind === 'done' ? <DoneStop key={stop.key} stop={stop} about={about} open={named && !busy && stop === last} rows={list(stop)} />
          : stop.kind === 'now' ? <li key={stop.key} className={`wk-stop now${stop.name ? '' : ' bare'}`} aria-current="step">{stop.name ? <><i className="wk-mark" /><div className="wk-hd"><b>{stop.name}</b>{stop.seconds ? <time>{long(stop.seconds)}</time> : null}</div></> : null}{list(stop, true)}{here}</li>
          : <li key={stop.key} className="wk-stop next"><i className={`wk-mark${letter && (stop.answer === true || forYou(stop.name)) ? ' you' : ''}`}>{letter && (stop.answer === true || forYou(stop.name)) ? letter : ''}</i><div className="wk-hd"><b>{stop.name || (stop.answer === true ? t('Answer to you') : t`Answer to ${(stop.answer as { name: string })?.name || ''}`)}</b></div></li>)}
        {at < 0 ? <li className="wk-stop now bare end">{here}</li> : null}
      </ol>
      {!isPending && !rows.length && pose.kind === 'asleep' ? <p className="wk-none">{t`Nothing done yet. Write to ${agent.name}, and you see every step here.`}</p> : null}
      {subs.length ? <section className="sa-list"><h3 className="wk-h">{t('Helpers')}<span>{subs.length}</span></h3>{subs.map(item => <SubAgentCard key={item.id} item={item} live={working} onJump={jumpToSub} />)}</section> : null}
      {after.length ? <section className="wk-after"><h3 className="wk-h">{t('After this')}</h3><ul>{after.map(task => <li key={task.id}>{task.title}</li>)}</ul></section> : null}
    </div>
  );
}

function Rows({ rows, few, about, born, id }: { rows: DoneRow[]; few: boolean; about: About; born: string; id: string }) {
  const [all, showAll] = useKept(`rows:${id}`), shown = few && !all ? rows.slice(-2) : rows, earlier = rows.length - shown.length;
  if (!rows.length) return null;
  return <>{earlier ? <button type="button" className="wk-more" onClick={showAll}>{t`${earlier} earlier`}</button> : null}<ul className="wk-rows">{shown.map(row => <RowItem key={row.id} row={row} about={about} fresh={row.at > born} />)}</ul></>;
}
function DoneStop({ stop, about, open: first, rows }: { stop: Stop; about: About; open: boolean; rows: ReactNode }) {
  const { lead } = stop, [open, flip] = useKept(`stop:${about.runId}:${stop.key}`, first), can = lead ? opens(lead) : stop.rows.length > 0, who = lead?.who || lead?.to;
  const bad = lead?.kind === 'trouble' || lead?.state === 'failed', words = !lead ? stop.name : lead.kind === 'you' ? t('You wrote') : lead.kind === 'answer' && !lead.to ? t('Answered you') : rowWords(lead);
  const note = lead?.kind === 'you' || (lead?.kind === 'answer' && !lead.to) ? lead.text : '';
  const inner = <><b>{words}</b><time>{lead ? hhmm(lead.at) : stop.seconds ? long(stop.seconds) : ''}</time></>;
  return <li className={`wk-stop done${bad ? ' bad' : ''}`}><i className="wk-mark">{who ? <Face snap={about.snap} id={who.id} name={who.name} /> : bad ? BAD : DONE}</i>{can && !note ? <button type="button" className="wk-hd" aria-expanded={open} onClick={flip}>{inner}</button> : <div className="wk-hd">{inner}</div>}{note ? <p className="wk-said">{note}</p> : null}{open && can && !note ? lead ? <Inside row={lead} about={about} /> : rows : null}</li>;
}

// The face walks down the line when a step is done.
function useWalk(at: number) {
  const line = useRef<HTMLOListElement>(null), was = useRef({ at, top: 0 });
  useLayoutEffect(() => {
    const box = line.current, face = box?.querySelector<HTMLElement>('.wk-here > .wk-face'); if (!box || !face) return;
    const top = face.getBoundingClientRect().top - box.getBoundingClientRect().top, scale = box.getBoundingClientRect().width / box.offsetWidth || 1, by = (was.current.top - top) / scale;
    if (was.current.at !== at && was.current.top && !still()) face.animate([{ transform: `translateY(${by}px)` }, { transform: 'none' }], { duration: 700, easing: 'cubic-bezier(.22,1,.36,1)' });
    was.current = { at, top };
  });
  return line;
}

/** Where the panel is closed: the way back to what the agent does. */
export function WhatItDoes({ face, asks }: { face: ReactNode; asks: boolean }) {
  const open = () => { useSideTab.getState().set(''); usePanes.getState().toggle('side'); requestAnimationFrame(() => document.getElementById('side-page')?.focus()); };
  return <button type="button" className={`ch-pill wk-open${asks ? ' ask' : ''}`} data-open-side onClick={open} title={t('Show what it does')} aria-label={t('What it does')}>{face}<span>{t('What it does')}</span></button>;
}
