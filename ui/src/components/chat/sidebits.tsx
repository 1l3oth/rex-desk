import type { ReactNode } from 'react';
import { t, locale } from '../../lib/i18n';
import { hhmm, type ChatEvent, type Sub } from '../../lib/chat';
import { markdown } from '../../lib/rich';

// Tabs on top of a side panel: an icon each, the open one with its name; tabs of one group sit together, a thin line parts the groups.
const ICONS: Record<string, ReactNode> = {
  profile: <><circle cx="12" cy="8" r="3.5" /><path d="M5 20c1-3.6 3.8-5.5 7-5.5s6 1.9 7 5.5" /></>,
  info: <><circle cx="12" cy="12" r="8.5" /><path d="M12 11v5M12 8h.01" /></>,
  activity: <path d="M3 12h4l3-7 4 14 3-7h4" />,
  team: <><circle cx="9" cy="8" r="3" /><path d="M3.5 19c.8-3 3-4.6 5.5-4.6s4.7 1.6 5.5 4.6" /><path d="M15.5 5.2a3 3 0 0 1 0 5.6M17.5 14.8c1.5.6 2.6 1.9 3 4.2" /></>,
  worktrees: <><circle cx="6" cy="5" r="2" /><circle cx="6" cy="19" r="2" /><circle cx="18" cy="8" r="2" /><path d="M6 7v10M18 10c0 4-6 3.5-11.2 7.4" /></>,
  connectors: <><path d="M9 7V4M15 7V4M7 7h10v4a5 5 0 0 1-10 0z" /><path d="M12 16v4" /></>,
  terminal: <><rect x="3" y="4.5" width="18" height="15" rx="2.5" /><path d="M7.5 10l3 2.5-3 2.5M13 15h4" /></>,
};
type SideTab = { id: string; label: string; icon?: string; count?: number; owed?: boolean; group?: string };
export function SideTabs({ tabs, current, onPick, close }: { tabs: SideTab[]; current: string; onPick: (id: string) => void; close?: ReactNode }) {
  return (
    <div className="side-head stabs" role="toolbar">
      {tabs.map((tab, index) => {
        const on = tab.id === current, split = index > 0 && tab.group !== tabs[index - 1].group;
        return (
          <span key={tab.id} style={{ display: 'contents' }}>
            {split ? <span className="stab-sep" aria-hidden="true" /> : null}
            <button type="button" className={`stab${on ? ' on' : ''}`} title={tab.label} aria-label={tab.label} aria-pressed={on} onClick={() => onPick(tab.id)}>
              <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{ICONS[tab.icon || tab.id] || ICONS.info}</svg>
              {on ? <span className="stab-l">{tab.label}</span> : null}
              {tab.count ? <span className={`stab-n${tab.owed ? ' owed' : ''}`}>{tab.count > 99 ? '99+' : tab.count}</span> : null}
            </button>
          </span>
        );
      })}
      <span className="spacer" />{close}
    </div>
  );
}
export const savedSideTab = (key: string) => { try { return localStorage.getItem(`rex-side-tab-${key}`) || ''; } catch { return ''; } };
export const saveSideTab = (key: string, tab: string) => { try { localStorage.setItem(`rex-side-tab-${key}`, String(tab || '')); } catch { /* private window */ } return tab; };

// The Team tab: tasks handed to or from this agent, then its sub-agents; a friendly note when there is neither.
export function Crew({ tasks, taskCount, subs, subCount, empty }: { tasks: ReactNode; taskCount: number; subs: ReactNode; subCount: number; empty: ReactNode }) {
  if (!taskCount && !subCount) return <>{empty}</>;
  return (
    <div className="side-body crew">
      {taskCount ? <section className="crew-part tm"><h3 className="crew-h">{t('Team tasks')}<span className="cnt">{taskCount}</span></h3>{tasks}</section> : null}
      {subCount ? <section className="crew-part sa-list"><h3 className="crew-h">{t('Sub-agents')}<span className="cnt">{subCount}</span></h3>{subs}</section> : null}
    </div>
  );
}
export const SideEmpty = ({ icon, children }: { icon: ReactNode; children: ReactNode }) => <div className="side-body"><div className="side-empty">{icon}<p>{children}</p></div></div>;
const TEAM_ICON = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="7" r="3" /><circle cx="5.5" cy="17" r="2.5" /><circle cx="18.5" cy="17" r="2.5" /><path d="M10.5 9.6 7 14.6M13.5 9.6 17 14.6" /></svg>;

// Sub-agents an agent started, read from its chat events. Each keeps its open or closed state across redraws.
export type SubAgent = Sub & { who?: string; runId?: string };
export function subagentsFromEvents(events: ChatEvent[], extra: { who?: string; runId?: string } = {}): SubAgent[] {
  const subs = new Map<string, SubAgent>(), list: SubAgent[] = [];
  for (const event of events) {
    if (event.kind === 'agent-tool' && event.tool === 'Agent' && event.id) {
      const sub: SubAgent = { role: 'subagent', id: event.id, input: event.input || {}, steps: [], text: '', done: false, failed: false, at: event.createdAt || '', ...extra };
      subs.set(event.id, sub);
      const parent = event.parent ? subs.get(event.parent) : undefined;
      if (parent) parent.steps.push({ tool: t('Agent'), input: { description: sub.input.description } }); else list.push(sub);
      continue;
    }
    const parent = event.parent ? subs.get(event.parent) : undefined;
    if (parent) { if (event.kind === 'agent-tool') parent.steps.push({ tool: event.tool, server: event.server, input: event.input }); else if (event.kind === 'subagent-text') parent.text = event.text || ''; else if (event.kind === 'steps') parent.more = (parent.more || 0) + event.missing!; continue; }
    if (event.kind === 'subagent-done' && event.id) { const sub = subs.get(event.id); if (sub) Object.assign(sub, { done: true, failed: Boolean(event.failed), result: event.text, endedAt: event.createdAt }); }
  }
  return list;
}
const subOpen = new Set<string>();
export function SubAgentCard({ item, live, onJump }: { item: SubAgent; live: boolean; onJump?: (item: SubAgent) => void }) {
  const input = item.input as { description?: string; type?: string; model?: string; prompt?: string };
  const state = item.done ? (item.failed ? 'failed' : 'done') : live ? 'working' : 'stopped';
  const label = { working: t('Working…'), done: t('Done'), failed: t('Failed'), stopped: t('Stopped') }[state];
  const count = item.steps.length + (item.more || 0), took = item.endedAt ? Math.max(1, Math.round((Date.parse(item.endedAt) - Date.parse(item.at)) / 1000)) : 0;
  const meta = [item.who, input.type, input.model, count === 1 ? t`${count} step` : t`${count} steps`, took ? (took < 60 ? `${took}s` : t`${Math.round(took / 60)} min`) : ''].filter(Boolean).join(' · ');
  return (
    <details className={`subagent ${state}`} open={subOpen.has(item.id)} data-sub={item.id} onToggle={event => { if (event.currentTarget.open) subOpen.add(item.id); else subOpen.delete(item.id); }}>
      <summary><span className={`sa-dot ${state}`} /><span className="sa-main"><b>{t('Sub-agent')}{input.description ? `: ${input.description}` : ''}</b><small>{meta}</small></span><span className="sa-state">{label}</span></summary>
      <div className="sa-body">
        {input.prompt ? <><p className="sa-h">{t`Asked`}</p><div className="md sa-text" dangerouslySetInnerHTML={{ __html: markdown(input.prompt) }} /></> : null}
        {item.steps.length ? <><p className="sa-h">{t`Steps`}</p><ol className="sa-steps">{item.steps.slice(-40).map((step, index) => <li key={index}><b>{step.tool}</b> {Object.values(step.input || {}).filter(value => typeof value === 'string').join(' · ').slice(0, 140)}</li>)}</ol></> : null}
        {item.result || item.text ? <><p className="sa-h">{t`Reported back`}</p><div className="md sa-text" dangerouslySetInnerHTML={{ __html: markdown(item.result || item.text) }} /></> : null}
        {onJump ? <button type="button" className="btn small quiet" onClick={() => onJump(item)}>{t`Show in chat`}</button> : null}
      </div>
    </details>
  );
}
// Show in chat: the same card in the chat, opened and scrolled into view.
export const jumpToSub = (item: SubAgent) => { const card = [...document.querySelectorAll<HTMLDetailsElement>(`details.subagent[data-sub="${CSS.escape(item.id)}"]`)].find(card => !card.closest('.side-body')); if (!card) return; card.open = true; subOpen.add(item.id); card.scrollIntoView({ block: 'center', behavior: 'smooth' }); };
export function SubAgents({ subs, live, onJump }: { subs: SubAgent[]; live: (item: SubAgent) => boolean; onJump?: (item: SubAgent) => void }) {
  if (!subs.length) return <SideEmpty icon={TEAM_ICON}>{t`No sub-agents yet. When an agent starts one, it is listed here.`}</SideEmpty>;
  return <div className="side-body sa-list">{[...subs].sort((left, right) => String(right.at).localeCompare(String(left.at))).map(item => <SubAgentCard key={item.id} item={item} live={live(item)} onJump={onJump} />)}</div>;
}

// The note under a chat when handed work ends: done, failed, a batch, or stopped on a usage limit.
export type WorkReportItem = { at: string; report: { state: string; failed?: number; done?: number; until?: string; line?: string; title?: string; agent?: string; running?: number; taskId?: string } };
const clock = (value?: string) => { const date = new Date(value || ''); if (Number.isNaN(+date)) return ''; const time = date.toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' }); return date.toDateString() === new Date().toDateString() ? time : `${date.toLocaleDateString(locale(), { month: 'short', day: 'numeric' })} ${time}`; };
export function WorkReport({ item }: { item: WorkReportItem }) {
  const report = item.report;
  const head = report.state === 'batch' ? (report.failed ? t`All finished: ${report.done} done, ${report.failed} failed` : t('All done'))
    : report.state === 'summary' ? (report.failed ? t`${report.done} done, ${report.failed} not done` : t`${report.done} done`)
    : report.state === 'done' ? t('Done') : report.state === 'limit' ? (report.until ? t('Stopped on a usage limit') : t('Its Claude sign-in has ended')) : t('Failed');
  const line = report.state === 'limit' ? (report.until ? t`It carries on by itself at ${clock(report.until)}.` : t('It carries on by itself after a new sign-in.')) : report.line;
  const tone = report.state === 'failed' || report.failed ? 'bad' : report.state === 'limit' ? 'warn' : 'good';
  return (
    <div data-feature="work-report" className={`wr-note ${tone}`} role="status"><i aria-hidden="true" />
      <span className="wr-text"><span className="wr-head">{head}</span>{' '}
        {report.state === 'batch' ? line : report.state === 'summary' ? <>{line}{report.running ? <span className="wr-line">{report.running === 1 ? t('1 still running') : t`${report.running} still running`}</span> : null}</> : <><b>{report.title}</b> · {report.agent}{line ? <span className="wr-line">{line}</span> : null}{report.running ? <span className="wr-line">{report.running === 1 ? t('1 still running') : t`${report.running} still running`}</span> : null}</>}
      </span>
      <time>{hhmm(item.at)}</time>
      <button type="button" className="btn small" data-open={report.taskId ? 'task' : 'tasks'} data-id={report.taskId || ''}>{t`Open`}</button>
    </div>
  );
}

// Grey loading rows while a list loads.
export const Skeleton = ({ rows = 4 }: { rows?: number }) => (
  <div className="st-box st-skel" role="status" aria-busy="true" aria-label={t`Loading`}>
    {Array.from({ length: rows }, (_, index) => <div key={index} className="st-skel-row"><i className="st-skel-a" style={{ width: `${[38, 52, 30, 46, 40][index % 5]}%` }} /><i className="st-skel-b" style={{ width: `${[64, 48, 72, 56, 60][index % 5]}%` }} /></div>)}
  </div>
);
