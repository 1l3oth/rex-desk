import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { t, locale } from '../../lib/i18n';
import { api } from '../../lib/api';
import { nav } from '../../classic/open';
import { Stage } from '../../classic/stage';
import { PageSkeleton } from '../../components/views';
import { Wrong } from '../../components/chat/babysit';
import { Viewer, openImage, openPage } from '../../components/chat/viewer';
import { useAgentUi } from '../agents/store';

// Babysit dashboard: one live screen for everything the babysitters watch, read from runs, tasks, steps, proof and the decision log.
type Open = { type: string; id: string };
type Proof = { id: string; title: string; at: string; result: string; type: string; url: string; agent?: string };
type Row = { id: string; name: string; project: string; clone: boolean; runId: string; state: 'working' | 'waiting' | 'stuck' | 'done' | 'idle'; pausedUntil: string; sitterName: string;
  task: { id: string; number: string; title: string } | null; step: { name: string; index: number; total: number; names: string[]; round: number } | null;
  last: { text: string; at: string; kind: string } | null; tokens: number; better: { average: number | null; change: number | null; drafts: number; last: { action: string; text: string; why: string } | null } | null; proof: Proof[]; retries: number; doneToday: number };
type Left = { id: string; kind: 'result' | 'question'; agent: string; text: string; reason: string; at: string; open: Open; sitterName: string };
type Entry = { id: string; sitter: string; sitterName: string; at: string; agent: string; event: string; action: string; text: string; reason: string; wrong: { what: string } | null; open: Open };
type Blocker = { id: string; agent: string; clone?: boolean; text: string; at: string; reason?: string; round?: number; retries?: number; open: Open };
type Dashboard = { on: boolean; sitters: { id: string; name: string; runId: string }[]; summary: { working: number; waiting: number; done: number }; left: Left[]; agents: Row[]; blockers: Blocker[]; log: Entry[]; proof: Proof[] };

const TIP = 'rex-babysit-dashboard-tip';
const clock = (at: string) => at ? new Date(at).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' }) : '';
const tokens = (count: number) => count >= 1e6 ? `${(count / 1e6).toFixed(1)}M` : count >= 1e3 ? `${Math.round(count / 1e3)}k` : String(count);
const STATE: Record<Row['state'], () => string> = { working: () => t('Working'), waiting: () => t('Waiting'), stuck: () => t('Stuck'), done: () => t('Done'), idle: () => t('Idle') };
const ACTION: Record<string, () => string> = { answered: () => t('Answered'), acted: () => t('Acted'), asked: () => t('Asked you'), left: () => t('Left for you'), handed: () => t('Handed to you'), proof: () => t('Proof checked'), settled: () => t('Settled') };
const go = (open: Open) => nav.open?.(open.type, open.id);
const showProof = (item: Proof) => /^image\//.test(item.type) || /\.(png|jpe?g|gif|webp)$/i.test(item.url) ? openImage(item.url) : /\.html?$/i.test(item.url) ? openPage(item.url, item.title) : window.open(item.url, '_blank', 'noopener');

function Steps({ step }: { step: Row['step'] }) {
  if (!step) return <span className="muted">{t('No playbook step')}</span>;
  return (
    <span className="bd-steps" title={step.names.join(' > ')}>
      <span className="bd-dots" role="img" aria-label={t`Step ${step.index + 1} of ${step.total}: ${step.name}`}>{step.names.map((name, index) => <i key={name + index} className={index < step.index ? 'done' : index === step.index ? 'now' : ''} />)}</span>
      <small>{step.name}{step.round > 1 ? ` · ${t`round ${step.round}`}` : ''}</small>
    </span>
  );
}

export default function BabysitDashboard() {
  const query = useQuery({ queryKey: ['babysit-dashboard'], queryFn: () => api<Dashboard>('/babysit/dashboard'), refetchInterval: 3000, staleTime: 1000 });
  const [tip, setTip] = useState(() => !localStorage.getItem(TIP));
  const data = query.data;
  const meta = data?.on ? t`${data.summary.working} working · ${data.summary.waiting} waiting · ${data.summary.done} done today` : '';
  const body = () => {
    if (query.isPending) return <PageSkeleton rows={6} />;
    if (query.isError && !data) return <div className="notice bad" role="alert"><h2>{t('The dashboard did not load')}</h2><p className="muted">{(query.error as Error).message}</p><div className="actions"><button type="button" className="btn primary" onClick={() => void query.refetch()}>{t('Try again')}</button></div></div>;
    if (!data?.on) return <div className="empty bd-empty"><p><b>{t('Nothing being babysat.')}</b></p><p className="muted">{t('Turn on Babysit in a manager\'s chat. Its "..." menu has Babysit for me.')}</p></div>;
    return <>
      <p className="bd-sum" role="status">{meta}</p>
      {tip ? <p className="bs-tip bd-tip" role="note">{t('This screen updates by itself. Answer what is in Left for you; everything else the managers handle and log here with the rule they used.')} <button type="button" className="btn small" onClick={() => { localStorage.setItem(TIP, '1'); setTip(false); }}>{t('Got it')}</button></p> : null}
      <section className="card bd-left" aria-labelledby="bd-left-h">
        <h2 id="bd-left-h" className="bd-h">{t('Left for you')} {data.left.length ? <span className="bd-count">{data.left.length}</span> : null}</h2>
        {data.left.length ? <ul className="bd-list">{data.left.map(item => (
          <li key={item.id} className="bd-item"><span className={`bd-kind ${item.kind}`}>{item.kind === 'result' ? t('Result') : t('Question')}</span>
            <span className="bd-main"><b>{item.agent}</b><span title={item.text}>{item.text}</span><small className="muted">{item.reason} · {clock(item.at)}</small></span>
            <button type="button" className="btn small primary" onClick={() => go(item.open)}>{item.kind === 'result' ? t('Check') : t('Answer')}</button></li>
        ))}</ul> : <p className="muted bd-none">{t('Nothing for you right now.')}</p>}
      </section>
      {data.blockers.length ? <section className="card bd-block" aria-labelledby="bd-block-h">
        <h2 id="bd-block-h" className="bd-h">{t('Blockers and retries')}</h2>
        <ul className="bd-list">{data.blockers.map(item => (
          <li key={item.id} className="bd-item"><span className="bd-main"><b>{item.clone ? t`${item.agent} (clone)` : item.agent}</b><span title={item.text}>{item.text}</span><small className="muted">{[item.reason, item.retries ? t`tried ${item.retries} times` : item.round && item.round > 1 ? t`round ${item.round}` : '', clock(item.at)].filter(Boolean).join(' · ')}</small></span>
            <button type="button" className="btn small" onClick={() => go(item.open)}>{t('Open')}</button></li>
        ))}</ul>
      </section> : null}
      <section className="card bd-agents" aria-labelledby="bd-agents-h">
        <h2 id="bd-agents-h" className="bd-h">{t('Agents')} <small className="muted">{data.sitters.map(item => t`watched by ${item.name}`).join(', ')}</small></h2>
        <ul className="bd-rows">{data.agents.map(row => (
          <li key={row.id} className={`bd-row ${row.state}`}>
            <button type="button" className="bd-who" onClick={() => row.runId && go({ type: 'run', id: row.runId })} disabled={!row.runId}><b>{row.clone ? t`${row.name} (clone)` : row.name}</b><small className="muted">{row.project}</small></button>
            <span className="bd-task">{row.task ? <span title={row.task.title}>{row.task.number ? `#${row.task.number} ` : ''}{row.task.title}</span> : <span className="muted">{t('No task')}</span>}<Steps step={row.step} /></span>
            <span className={`bd-state ${row.state}`}>{row.pausedUntil ? t('Paused') : STATE[row.state]()}</span>
            <span className="bd-last">{row.last ? <><span title={row.last.text}>{row.last.text}</span><small className="muted">{clock(row.last.at)}</small></> : <span className="muted">{t('Nothing yet')}</span>}</span>
            <span className="bd-tok" title={t('Tokens used')}>{tokens(row.tokens)}<small className="muted">{t('tokens')}</small></span>
          </li>
        ))}</ul>
      </section>
      {data.agents.some(row => row.better?.average !== null && row.better?.average !== undefined || row.better?.last) ? <section className="card" aria-labelledby="bd-better-h">
        <h2 id="bd-better-h" className="bd-h">{t('Getting better')}</h2>
        <ul className="bd-list">{data.agents.filter(row => row.better && (row.better.average !== null || row.better.last)).map(row => (
          <li key={row.id} className="bd-item"><span className="bd-main"><b>{row.clone ? t`${row.name} (clone)` : row.name}</b>
            <span>{row.better!.average !== null ? t`Score ${row.better!.average}` : t('No score yet')}{row.better!.change ? ` (${row.better!.change > 0 ? '+' : ''}${row.better!.change})` : ''}{row.better!.drafts ? ` · ${t`${row.better!.drafts} skill drafts wait for you`}` : ''}</span>
            {row.better!.last ? <small className="muted" title={row.better!.last.why}>{row.better!.last.text}: {row.better!.last.why}</small> : null}</span>
            <button type="button" className="btn small" onClick={() => { useAgentUi.getState().setTab('better'); nav.open?.('specialist', row.id); }}>{t('Open')}</button></li>
        ))}</ul>
      </section> : null}
      <div className="bd-grid">
        <section className="card" aria-labelledby="bd-log-h">
          <h2 id="bd-log-h" className="bd-h">{t('Decisions')}</h2>
          {data.log.length ? <ul className="bd-list bs-log">{data.log.map(entry => (
            <li key={entry.id} className="bd-item sc-row"><span className="bd-main"><b><time dateTime={entry.at}>{clock(entry.at)}</time> {(ACTION[entry.action] || ACTION.acted)()} · {entry.agent}</b><span title={entry.text}>{entry.text}</span><small className="muted">{entry.reason}</small></span>
              {['answered', 'acted', 'proof'].includes(entry.action) ? <Wrong sitter={entry.sitter} entry={entry} /> : <button type="button" className="btn small" onClick={() => go(entry.open)}>{t('Open')}</button>}</li>
          ))}</ul> : <p className="muted bd-none">{t('No decisions yet. They show here with the rule each one used.')}</p>}
        </section>
        <section className="card" aria-labelledby="bd-proof-h">
          <h2 id="bd-proof-h" className="bd-h">{t('Proof')}</h2>
          {data.proof.length ? <ul className="bd-list">{data.proof.map(item => (
            <li key={item.id} className="bd-item"><span className={`bd-kind ${item.result}`}>{item.result === 'passed' ? t('Passed') : item.result === 'failed' ? t('Failed') : t('Info')}</span>
              <span className="bd-main"><b>{item.agent}</b><span title={item.title}>{item.title}</span><small className="muted">{clock(item.at)}</small></span>
              <button type="button" className="btn small" onClick={() => showProof(item)}>{t('View')}</button></li>
          ))}</ul> : <p className="muted bd-none">{t('Screenshots, test results and versions show here as agents share them.')}</p>}
        </section>
      </div>
    </>;
  };
  return (
    <div className="md-in"><Stage title={t('Babysit')} top>
      <div data-feature="babysit-dashboard" className="page bd">{body()}</div>
      <Viewer />
    </Stage></div>
  );
}
