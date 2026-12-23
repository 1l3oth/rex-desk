import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { t } from '../../lib/i18n';
import { api } from '../../lib/api';
import { queryClient, useSnapshot } from '../../lib/query';
import { useUi } from '../../lib/ui-store';
import type { Agent, Snapshot } from '../../lib/task-types';
import { nav } from '../../classic/open';
import { ICONS } from '../controls';
import { showOverlay } from '../overlay';
import { BigFace } from '../tasks/bits';
import '../../styles/tasks.css';
import '../../styles/babysit.css';

// Babysit for me: a manager or Rex Agent watches picked agents and unblocks them from the person's saved rules and lessons.
type Watched = { id: string; name: string };
export type Learning = { project: string; waiting: number; asks: string[] };
export type BabysitView = { sitter: string; on: boolean; tipSeen: boolean; agents?: string[]; projects?: string[]; answered?: number; watched: Watched[]; left: { id: string }[]; learning?: Learning[] };
type Candidate = { id: string; name: string; project: string; clone: boolean; cloneTask?: string; working: boolean; watched: boolean; takenBy: string };
type Candidates = { agents: Candidate[]; projects: string[] };

const say = (text: string, bad = false) => useUi.getState().say(text, bad);
const key = (sitter: string) => ['babysit', sitter];
export const reload = (sitter: string) => Promise.all([queryClient.invalidateQueries({ queryKey: key(sitter) }), queryClient.invalidateQueries({ queryKey: ['babysit-dashboard'] })]);
type Named = { name: string; clone?: boolean; cloneTask?: string };
export const plainName = (item: Named) => item.clone ? t`Clone · ${item.cloneTask || item.name}` : item.name;
/** An agent's name on one line. A clone is named by its task, which can be long, so it ends in dots. */
export const Who = (item: Named) => item.clone ? <span className="bby-who" title={plainName(item)}>{plainName(item)}</span> : <>{item.name}</>;

export function useBabysit(sitter: string, enabled = true) {
  return useQuery({ queryKey: key(sitter), queryFn: () => api<BabysitView>(`/babysit?sitter=${encodeURIComponent(sitter)}`), enabled: enabled && Boolean(sitter), refetchInterval: query => (query.state.data?.on ? 5000 : false), staleTime: 2000 });
}

export async function turnOff(sitter: string) {
  try { await api('/babysit', { method: 'POST', data: { sitter, on: false } }); say(t('Babysit is off. Questions come to you again.')); await reload(sitter); }
  catch (error) { say((error as Error).message, true); }
}

/** The face of an agent known by its id, at the size its place gives it. */
export function FaceOf({ id, name }: { id: string; name: string }) {
  const snap = (useSnapshot().data || {}) as Snapshot;
  const agent = id === 'main' ? snap.mainAgent || { id: 'main', name, kind: 'main' } as Agent : (snap.specialists || []).find(item => item.id === id) || { id, name } as Agent;
  return <BigFace agent={agent} snap={snap} />;
}

function Picker({ sitter, runId, tip, close }: { sitter: string; runId: string; tip: boolean; close: () => void }) {
  const list = useQuery({ queryKey: ['babysit-candidates', sitter], queryFn: () => api<Candidates>(`/babysit?sitter=${encodeURIComponent(sitter)}&candidates=1`), staleTime: 0 });
  const now = useBabysit(sitter);
  const [picks, setPicks] = useState<{ agents: Set<string>; projects: Set<string> } | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const all = list.data?.agents || [];
  const kept = new Set(now.data?.on ? now.data.projects || [] : []);
  const { agents, projects } = picks || { agents: new Set(now.data?.on ? all.filter(item => item.watched && !kept.has(item.project)).map(item => item.id) : []), projects: kept };
  const free = (item: Candidate) => !item.takenBy, on = (item: Candidate) => free(item) && (agents.has(item.id) || projects.has(item.project));
  const count = all.filter(on).length;
  // Every agent of a project picked one by one reads as the whole project picked.
  const whole = (slug: string) => { const mine = all.filter(item => item.project === slug && free(item)); return projects.has(slug) || (mine.length > 0 && mine.every(on)); };
  const project = (slug: string) => { const next = new Set(projects), people = new Set(agents); next.delete(slug); if (!whole(slug)) next.add(slug); for (const item of all) if (item.project === slug) people.delete(item.id); setPicks({ agents: people, projects: next }); };
  // Taking one agent out of a whole project keeps the others picked one by one.
  const agent = (item: Candidate) => {
    const next = new Set(projects), people = new Set(agents);
    if (next.delete(item.project)) { for (const other of all) if (other.project === item.project && other.id !== item.id && free(other)) people.add(other.id); }
    else if (!people.delete(item.id)) people.add(item.id);
    setPicks({ agents: people, projects: next });
  };
  const start = async () => {
    setBusy(true); setError('');
    try {
      await api('/babysit', { method: 'POST', data: { sitter, runId, on: true, agents: [...agents], projects: [...projects] } });
      if (tip) void api('/babysit', { method: 'POST', data: { sitter, action: 'tip' } }).catch(() => {});
      say(t`Babysitting ${count} now.`); await reload(sitter); close();
    } catch (failure) { setError((failure as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className="dialog-back bby-back" role="presentation" tabIndex={-1} onClick={event => { if (event.target === event.currentTarget) close(); }} onKeyDown={event => { if (event.key === 'Escape') close(); }}>
      <form className="bby-pick" role="dialog" aria-modal="true" aria-labelledby="bby-pick-title" onSubmit={event => { event.preventDefault(); void start(); }}>
        <header><h2 id="bby-pick-title">{t('Who should I watch?')}</h2><button type="button" className="ctl icon" onClick={close} aria-label={t('Close')} autoFocus>{ICONS.cross}</button></header>
        <p className="bby-say">{t('Their questions come to me, and I answer from the rules you saved.')} {tip ? `${t('If I know nothing yet, I ask you a few questions first.')} ` : ''}{t('Publishing, money, deleting, sign-ins and product choices always stay with you.')}</p>
        {list.isPending || now.isPending ? <div className="bby-faces bby-wait" role="status" aria-label={t('Loading agents…')}>{[0, 1, 2].map(index => <span key={index}><i /><b /></span>)}</div>
          : list.isError ? <p className="bby-wrong" role="alert">{(list.error as Error).message} <button type="button" className="ctl" onClick={() => void list.refetch()}>{t('Try again')}</button></p>
          : !all.length ? <p className="bby-say">{t('No agents to watch yet. Agents of this project show here once they exist.')}</p>
          : <>
            {list.data.projects.length ? <div className="bby-all" role="group" aria-label={t('Whole projects')}>{list.data.projects.map(slug => <button key={slug} type="button" className={`ctl${whole(slug) ? ' set' : ''}`} aria-pressed={whole(slug)} onClick={() => project(slug)}>{t`All of ${slug}`}</button>)}</div> : null}
            <div className={`bby-faces${all.some(item => item.clone) ? ' tall' : ''}`} role="group" aria-label={t('Agents and clones')}>{all.map(item => (
              <button key={item.id} type="button" className={on(item) ? 'on' : ''} aria-pressed={on(item)} disabled={!free(item)} onClick={() => agent(item)}>
                <span className="bby-face"><FaceOf id={item.id} name={item.name} />{on(item) ? <i>{ICONS.tick}</i> : null}</span>
                <span><b title={item.cloneTask || undefined}>{item.cloneTask || item.name}</b><small>{[item.clone && t('Clone'), ...(item.takenBy ? [t`${item.takenBy} watches`] : [item.project, item.working ? t('working') : t('idle')])].filter(Boolean).join(', ')}</small></span>
              </button>
            ))}</div>
          </>}
        {error ? <p className="bby-wrong" role="alert">{error}</p> : null}
        <footer><button className="ctl text bby-cancel" type="button" onClick={close}>{t('Cancel')}</button><button className={`ctl${count ? ' main' : ''}`} type="submit" disabled={busy || !count}>{busy ? t('Starting…') : count ? t`Start babysitting ${count}` : t('Pick someone first')}</button></footer>
      </form>
    </div>
  );
}
export const openBabysit = (sitter: string, runId: string, tip: boolean) => showOverlay(close => <Picker sitter={sitter} runId={runId} tip={tip} close={close} />);

/** The small pill beside "..." in the chat head while Babysit is on; it opens the page. In a narrow head only the faces and the number stay. */
export function BabysitPill({ sitter }: { sitter: string }) {
  const data = useBabysit(sitter).data;
  if (!data?.on) return null;
  const count = data.watched.length, learning = Boolean(data.learning?.length), asks = (data.learning || []).reduce((sum, item) => sum + item.waiting, 0), left = data.left.length, waits = asks + left;
  const questions = asks === 1 ? t('1 question for you') : t`${asks} questions for you`;
  const spoken = [learning && t('Learning first'), t`Babysitting ${count}`, learning && !asks && t('reading how you work'), asks && questions, left && t`${left} left for you`, data.answered && t`answered ${data.answered}`].filter(Boolean).join(', ');
  return (
    <button type="button" data-feature="babysit" className="ch-pill bby-pill" aria-label={`${spoken}. ${t('Open Babysit')}`} title={spoken} onClick={() => nav.open?.('babysit')}>
      {count ? <span className="bby-few">{data.watched.slice(0, 2).map(item => <FaceOf key={item.id} id={item.id} name={item.name} />)}</span> : null}
      <span className="wide">{learning ? t('Learning first') : t`Babysitting ${count}`}</span>
      {waits ? <mark><span className="wide">{left ? t`${waits} for you` : asks === 1 ? t('1 question') : t`${asks} questions`}</span><span className="slim">{waits}</span></mark>
        : <>{data.answered ? <small className="wide">{t`answered ${data.answered}`}</small> : null}<span className="slim">{count}</span></>}
    </button>
  );
}
