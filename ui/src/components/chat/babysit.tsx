import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { t } from '../../lib/i18n';
import { api } from '../../lib/api';
import { queryClient } from '../../lib/query';
import { useUi } from '../../lib/ui-store';
import { nav } from '../../classic/open';
import { showOverlay } from '../overlay';

// Babysit for me: a manager or Rex Agent watches picked agents and unblocks them from the person's saved rules and lessons.
type Open = { type: string; id: string };
type Watched = { id: string; runId: string; name: string; project: string; clone: boolean; working: boolean; asking: boolean; state: string; doing: string; task?: string; pausedUntil: string };
type Left = { id: string; kind: 'result' | 'question'; agent: string; text: string; reason: string; at: string; open: Open };
type Entry = { id: string; at: string; agent: string; event: string; action: string; text: string; reason: string; wrong: { what: string } | null };
export type BabysitView = { sitter: string; on: boolean; tipSeen: boolean; watched: Watched[]; left: Left[]; log: Entry[]; learning?: Learning[] };
type Learning = { project: string; waiting: number; asks: string[] };
type Candidate = { id: string; name: string; project: string; clone: boolean; cloneOf: string; working: boolean; watched: boolean; takenBy: string };
type Candidates = { agents: Candidate[]; projects: string[] };

const say = (text: string, bad = false) => useUi.getState().say(text, bad);
const key = (sitter: string) => ['babysit', sitter];
const reload = (sitter: string) => Promise.all([queryClient.invalidateQueries({ queryKey: key(sitter) }), queryClient.invalidateQueries({ queryKey: ['babysit-dashboard'] })]);
const clock = (at: string) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const ACTION: Record<string, () => string> = { answered: () => t('Answered'), acted: () => t('Acted'), asked: () => t('Asked you'), left: () => t('Left for you'), handed: () => t('Handed to you'), proof: () => t('Proof checked') };

export function useBabysit(sitter: string, enabled = true) {
  return useQuery({ queryKey: key(sitter), queryFn: () => api<BabysitView>(`/babysit?sitter=${encodeURIComponent(sitter)}`), enabled: enabled && Boolean(sitter), refetchInterval: query => (query.state.data?.on ? 5000 : false), staleTime: 2000 });
}

export async function turnOff(sitter: string) {
  await api('/babysit', { method: 'POST', data: { sitter, on: false } }); say(t('Babysit is off. Questions come to you again.')); await reload(sitter);
}

function Picker({ sitter, runId, tip, close }: { sitter: string; runId: string; tip: boolean; close: () => void }) {
  const list = useQuery({ queryKey: ['babysit-candidates', sitter], queryFn: () => api<Candidates>(`/babysit?sitter=${encodeURIComponent(sitter)}&candidates=1`) });
  const [agents, setAgents] = useState<Set<string> | null>(null), [projects, setProjects] = useState<Set<string>>(new Set()), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const picked = agents ?? new Set((list.data?.agents || []).filter(item => item.watched).map(item => item.id));
  const flip = (set: Set<string>, id: string) => { const next = new Set(set); if (!next.delete(id)) next.add(id); return next; };
  const covered = (item: Candidate) => projects.has(item.project);
  const count = (list.data?.agents || []).filter(item => !item.takenBy && (picked.has(item.id) || covered(item))).length;
  const start = async () => {
    setBusy(true); setError('');
    try {
      await api('/babysit', { method: 'POST', data: { sitter, runId, on: true, agents: [...picked].filter(id => !(list.data?.agents || []).find(item => item.id === id && covered(item))), projects: [...projects] } });
      if (tip) void api('/babysit', { method: 'POST', data: { sitter, action: 'tip' } }).catch(() => {});
      say(t`Babysitting ${count} now.`); await reload(sitter); close();
    } catch (failure) { setError((failure as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className="dialog-back" role="presentation" tabIndex={-1} onClick={event => { if (event.target === event.currentTarget) close(); }} onKeyDown={event => { if (event.key === 'Escape') close(); }}>
      <form className="dialog ra-dialog bs-pick" aria-labelledby="bs-pick-title" onSubmit={event => { event.preventDefault(); void start(); }}>
        <header className="ra-head"><div><h2 id="bs-pick-title">{t('Babysit for me')}</h2><p>{t('Pick whom to watch. Their questions come here instead of to you: it answers from your saved rules and lessons, asks you only real gaps, and shows you live status and finished, proven results.')}</p></div><button type="button" className="ra-x" onClick={close} aria-label={t('Close')}>×</button></header>
        {tip ? <p className="bs-tip" role="note">{t('New: your agents ask it instead of you, and it answers from the rules and lessons you already taught them. When it knows nothing yet, it asks you a few questions first. Pushes, money, deleting data, sign-ins and product choices always stay with you.')}</p> : null}
        {list.isPending ? <p className="muted bs-state">{t('Loading agents…')}</p>
          : list.isError ? <p className="bs-state bs-error" role="alert">{(list.error as Error).message} <button type="button" className="btn small" onClick={() => void list.refetch()}>{t('Try again')}</button></p>
          : !list.data.agents.length ? <p className="muted bs-state">{t('No agents to watch yet. Agents of this project show here once they exist.')}</p>
          : <>
            {list.data.projects.length ? <div className="ra-chosen bs-projects" role="group" aria-label={t('Whole projects')}>
              {list.data.projects.map(slug => <button key={slug} type="button" className={`ra-chip${projects.has(slug) ? ' on' : ''}`} aria-pressed={projects.has(slug)} onClick={() => setProjects(flip(projects, slug))}>{t`All on ${slug}`}</button>)}
            </div> : null}
            <div className="ra-grid" role="group" aria-label={t('Agents and clones')}>
              {list.data.agents.map(item => { const on = picked.has(item.id) || covered(item); return (
                <button key={item.id} type="button" className={`ra-card${on ? ' on' : ''}`} aria-pressed={on} disabled={Boolean(item.takenBy) || covered(item)} title={item.takenBy ? t`${item.takenBy} already babysits ${item.name}` : undefined} onClick={() => setAgents(flip(picked, item.id))}>
                  <span className={`bs-dot${item.working ? ' on' : ''}`} aria-hidden="true" />
                  <span className="ra-text"><b>{item.clone ? t`${item.name} (clone)` : item.name}</b><small>{item.takenBy ? t`Watched by ${item.takenBy}` : [item.project, item.working ? t('Working') : t('Idle')].filter(Boolean).join(' · ')}</small></span>
                </button>
              ); })}
            </div>
          </>}
        {error ? <p className="bs-error" role="alert">{error}</p> : null}
        <footer className="ra-foot"><span className="ra-count">{count === 1 ? t('1 picked') : t`${count} picked`}</span><button className="btn" type="button" onClick={close}>{t('Cancel')}</button><button className="btn primary" type="submit" disabled={busy || !count}>{busy ? t('Starting…') : t('Start babysitting')}</button></footer>
      </form>
    </div>
  );
}
export const openBabysit = (sitter: string, runId: string, tip: boolean) => showOverlay(close => <Picker sitter={sitter} runId={runId} tip={tip} close={close} />);

export function Wrong({ sitter, entry }: { sitter: string; entry: Entry }) {
  const [open, setOpen] = useState(false), [text, setText] = useState(''), [busy, setBusy] = useState(false);
  if (entry.wrong) return <small className="bs-wrong-done">{t`Marked wrong: ${entry.wrong.what}`}</small>;
  if (!open) return <span className="sc-acts"><button type="button" className="btn small" onClick={() => setOpen(true)}>{t('That was wrong')}</button></span>;
  const save = async () => {
    setBusy(true);
    try { await api('/babysit', { method: 'POST', data: { sitter, action: 'wrong', entry: entry.id, what: text } }); say(t('Saved. It does it your way from now on.')); await reload(sitter); }
    catch (error) { say((error as Error).message, true); } finally { setBusy(false); }
  };
  return (
    <form className="bs-wrong" onSubmit={event => { event.preventDefault(); void save(); }}>
      <label><span>{t('What should it have done?')}</span><input type="text" value={text} maxLength={260} autoFocus onChange={event => setText(event.currentTarget.value)} /></label>
      <button type="submit" className="btn small primary" disabled={busy || !text.trim()}>{t('Save as a lesson')}</button><button type="button" className="btn small" onClick={() => setOpen(false)}>{t('Cancel')}</button>
    </form>
  );
}

export function BabysitPanel({ sitter, runId }: { sitter: string; runId: string }) {
  const view = useBabysit(sitter), [folded, setFolded] = useState(true);
  const data = view.data;
  if (!data?.on) return null;
  const learning = data.learning || [], asks = learning.reduce((sum, item) => sum + item.waiting, 0);
  const lead = asks ? t`Babysit is learning first: ${asks} questions for you` : data.left.length ? t`Babysitting ${data.watched.length}, ${data.left.length} left for you` : t`Babysitting ${data.watched.length}`;
  return (
    <section data-feature="babysit" className="sc-panel bs-panel" aria-label={t('Babysit for me')}>
      <div className="sc-panel-h">
        <button type="button" className="bs-fold" aria-expanded={!folded} onClick={() => setFolded(!folded)}><b>{lead}</b></button>
        <span className="sc-acts"><button type="button" className="btn small" onClick={() => nav.open?.('babysit', '')}>{t('Dashboard')}</button><button type="button" className="btn small" onClick={() => openBabysit(sitter, runId, false)}>{t('Change')}</button><button type="button" className="btn small" onClick={() => void turnOff(sitter).catch(error => say((error as Error).message, true))}>{t('Turn off')}</button></span>
      </div>
      {folded ? null : <div className="bs-body">
        {learning.length ? <><h3 className="bs-h">{t('Learning first')}</h3><ul>{learning.map(item => (
          <li key={item.project} className="sc-row"><span className="sc-main"><b>{item.project}</b><small className="bs-wrap">{item.waiting ? t`Nothing is saved yet about how you want this handled. Answer ${item.waiting} questions; until then its agents ask you as before.` : t('Reading the playbook and writing its questions.')}</small></span>
            {item.waiting ? <span className="sc-acts"><button type="button" className="btn small" onClick={() => nav.open?.('inbox', item.asks[0] || '')}>{t('Answer')}</button></span> : null}</li>
        ))}</ul></> : null}
        <h3 className="bs-h">{t('Left for you')}</h3>
        {data.left.length ? <ul>{data.left.map(item => (
          <li key={item.id} className="sc-row"><span className="sc-main"><b>{item.kind === 'result' ? t`Result ready: ${item.agent}` : t`Question: ${item.agent}`}</b><small title={item.text}>{item.text}</small><small className="bs-why">{item.reason}</small></span>
            <span className="sc-acts"><button type="button" className="btn small" onClick={() => nav.open?.(item.open.type, item.open.id)}>{item.kind === 'result' ? t('Check') : t('Answer')}</button></span></li>
        ))}</ul> : <p className="muted bs-empty">{t('Nothing for you right now.')}</p>}
        <h3 className="bs-h">{t('Watching')}</h3>
        {data.watched.length ? <ul>{data.watched.map(item => (
          <li key={item.id} className="sc-row"><span className={`bs-dot${item.working ? ' on' : ''}`} aria-hidden="true" />
            <span className="sc-main"><b>{item.clone ? t`${item.name} (clone)` : item.name}</b><small>{item.pausedUntil ? t('Paused while you talk to it') : item.asking ? t('Waiting for an answer') : item.working ? item.doing || t('Working') : t('Idle')}</small>{item.task ? <small title={item.task}>{item.task}</small> : null}</span>
            {item.runId ? <span className="sc-acts"><button type="button" className="btn small" onClick={() => nav.open?.('run', item.runId)}>{t('Open')}</button></span> : null}</li>
        ))}</ul> : <p className="muted bs-empty">{t('Nobody in this list is working right now.')}</p>}
        <h3 className="bs-h">{t('Decisions')}</h3>
        {data.log.length ? <ul className="bs-log">{data.log.slice(0, 20).map(entry => (
          <li key={entry.id} className="sc-row"><span className="sc-main"><b><time dateTime={entry.at}>{clock(entry.at)}</time> {(ACTION[entry.action] || ACTION.acted)()} · {entry.agent}</b><small title={entry.text}>{entry.text}</small><small className="bs-why">{entry.reason}</small></span>
            {['answered', 'acted', 'proof'].includes(entry.action) ? <Wrong sitter={sitter} entry={entry} /> : null}</li>
        ))}</ul> : <p className="muted bs-empty">{t('No decisions yet. They show here with the rule each one used.')}</p>}
      </div>}
    </section>
  );
}
