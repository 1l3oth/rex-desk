import { useEffect, useRef, useState } from 'react';
import { t } from '../../lib/i18n';
import { useSnapshot } from '../../lib/query';
import type { Agent, Snapshot } from '../../lib/types';
import { Av, WithDot } from '../../classic/av';
import { nav } from '../../classic/open';
import { StageHead } from '../../classic/stage';
import { showOverlay } from '../../components/overlay';

// Split view: up to four chats side by side, each in its own frame; drag a bar onto another pane to swap them.
type Pane = { type: string; id: string };
type Room = { id: string; name: string };
type Snap = Snapshot & { rooms?: Room[] };
type Choice = Pane & { label: string; hint: string; state?: { word: string; dot: string; rank: number }; agent?: Agent | null };
const KEY = 'rex-split';
const read = (): Pane[] => { try { const saved = JSON.parse(localStorage.getItem(KEY) || '[]'); return Array.isArray(saved) ? saved.slice(0, 4) : []; } catch { return []; } };
const write = (panes: Pane[]) => { try { localStorage.setItem(KEY, JSON.stringify(panes.slice(0, 4))); } catch { /* private window */ } };

const STATE = (): Record<string, [string, string, number]> => ({ busy: [t('Working'), 'working', 0], replying: [t('Working'), 'working', 0], waiting: [t('Needs you'), 'warn', 1], idle: [t('Asleep'), 'good', 2], offline: [t('Offline'), 'off', 3] });
const stateOf = (status?: { state?: string; label?: string }) => { const [word, dot, rank] = STATE()[status?.state || ''] || [t('Ready'), 'good', 2]; return { word: ['busy', 'replying'].includes(status?.state || '') && status?.label ? status.label : word, dot, rank }; };
function choices(snap: Snap): Choice[] {
  const agents = snap.specialists || [], main = agents.find(agent => agent.kind === 'main');
  return [{ type: 'main', id: '', label: t('Rex Agent'), hint: t('Knows every project'), state: stateOf(main?.status), agent: null },
    ...agents.filter(agent => agent.kind !== 'main').map(agent => ({ type: 'specialist', id: agent.id, label: agent.name, hint: agent.projectSlug || '', state: stateOf(agent.status), agent })),
    ...(snap.rooms || []).map(room => ({ type: 'room', id: room.id, label: room.name, hint: t('Group chat') }))];
}
const hashOf = (snap: Snap, pane: Pane) => {
  if (pane.type === 'specialist') { const agent = (snap.specialists || []).find(item => item.id === pane.id); if (agent?.runId) return `#/run/${encodeURIComponent(agent.runId)}`; }
  return pane.type === 'main' ? '#/main' : `#/${pane.type}/${encodeURIComponent(pane.id)}`;
};

function AddChat({ snap, panes, add }: { snap: Snap; panes: Pane[]; add: (pane: Pane) => void }) {
  const [words, setWords] = useState(''), find = useRef<HTMLInputElement>(null);
  useEffect(() => { find.current?.focus(); }, []);
  const used = new Set(panes.map(item => `${item.type}:${item.id}`));
  const free = choices(snap).filter(item => !used.has(`${item.type}:${item.id}`)).map((item, order) => ({ item, order })).sort((a, b) => (a.item.state?.rank ?? 9) - (b.item.state?.rank ?? 9) || a.order - b.order).map(entry => entry.item);
  return (
    <div className="sp-add-in"><h3>{t`Add a chat`}</h3><p>{t`Put up to four chats side by side.`}</p>
      <div className="sp-find"><input ref={find} type="search" placeholder={t`Find an agent or a group chat`} aria-label={t`Find a chat`} onInput={event => setWords(event.currentTarget.value.trim().toLowerCase())} /></div>
      <ul className="sp-choices">{free.map(item => (
        <li key={`${item.type}:${item.id}`} hidden={Boolean(words) && !`${item.label} ${item.hint}`.toLowerCase().includes(words)}><button type="button" onClick={() => add({ type: item.type, id: item.id })}>
          {item.state ? <WithDot dot={item.state.dot}><Av name={item.label} agent={item.agent || null} size="sm" /></WithDot> : null}
          <span className="sp-ct"><b>{item.label}</b><small>{item.state ? <><span className={`sp-st ${item.state.dot}`}>{item.state.word}</span> · </> : null}{item.hint}</small></span>
        </button></li>
      ))}{free.length ? null : <li className="muted">{t`Every chat is already open.`}</li>}</ul>
    </div>
  );
}

const CLOSE = <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>;
export function SplitPage() {
  const snap = (useSnapshot().data || {}) as Snap;
  const [panes, setPanes] = useState(read), [dragging, setDragging] = useState(-1), [over, setOver] = useState(-1);
  const keep = (next: Pane[]) => { write(next); setPanes(next.slice(0, 4)); };
  const add = (pane: Pane) => { if (panes.length < 4) keep([...panes, pane]); };
  const nameOf = (pane: Pane) => choices(snap).find(item => item.type === pane.type && item.id === pane.id)?.label || t('Chat');
  const popUp = () => showOverlay(close => (
    <div className="dialog-back sp-pop" onClick={event => { if (event.target === event.currentTarget) close(); }} onKeyDown={event => { if (event.key === 'Escape') close(); }}>
      <div className="dialog sp-dialog" role="dialog" aria-label={t`Add a chat`}><button type="button" className="ra-x" onClick={close} aria-label={t`Close`}>×</button><AddChat snap={snap} panes={read()} add={pane => { close(); const now = read(); if (now.length < 4) keep([...now, pane]); }} /></div>
    </div>
  ));
  const drop = (to: number) => { if (dragging >= 0 && to !== dragging && panes[to] && panes[dragging]) { const next = [...panes]; [next[to], next[dragging]] = [next[dragging], next[to]]; keep(next); } setDragging(-1); setOver(-1); };
  const count = panes.length + (panes.length ? 0 : 1);
  return (
    <div className="stage-main">
      <div><div id="head"><StageHead title={t('Split view')} meta={panes.length ? t`${panes.length} of 4 chats` : t('Put chats side by side')}
        actions={panes.length && panes.length < 4 ? <button type="button" className="btn small" onClick={popUp}><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg> {t`Add a chat`}</button> : null} /></div></div>
      <div className="feed" id="feed"><div className="feed-inner" id="feed-inner">
        <div className={`sp-grid sp-n${Math.max(1, count)}${dragging >= 0 ? ' sp-dragging' : ''}`} id="sp-grid">
          {panes.map((pane, index) => (
            <section key={`${pane.type}:${pane.id}`} className={`sp-pane${over === index && index !== dragging ? ' sp-over' : ''}`} data-sp={index}
              onDragOver={event => { if (dragging < 0) return; event.preventDefault(); setOver(index); }} onDrop={event => { event.preventDefault(); drop(index); }}>
              <header className="sp-bar" draggable title={t`Drag onto another pane to swap them`}
                onDragStart={event => { setDragging(index); event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', String(index)); }} onDragEnd={() => { setDragging(-1); setOver(-1); }}>
                <span className="sp-grip" aria-hidden="true">⋮⋮</span><b>{nameOf(pane)}</b><span className="spacer" />
                <button type="button" className="sp-btn" onClick={() => nav.open?.(pane.type, pane.id)} title={t`Open it alone`} aria-label={t`Open ${nameOf(pane)} alone`}><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" /></svg></button>
                <button type="button" className="sp-btn" onClick={() => keep(panes.filter((_, at) => at !== index))} title={t`Close this pane`} aria-label={t`Close this pane`}>{CLOSE}</button>
              </header>
              <iframe className="sp-frame" src={`/?embed=1${hashOf(snap, pane)}`} title={nameOf(pane)} loading="lazy" />
            </section>
          ))}
          {panes.length ? null : <section className="sp-pane sp-add"><AddChat snap={snap} panes={panes} add={add} /></section>}
        </div>
      </div></div>
    </div>
  );
}
export default SplitPage;
