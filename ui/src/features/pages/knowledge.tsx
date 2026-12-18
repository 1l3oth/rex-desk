import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { useQuery } from '@tanstack/react-query';
import { t } from '../../lib/i18n';
import { api } from '../../lib/api';
import { queryClient, useSnapshot } from '../../lib/query';
import { useUi } from '../../lib/ui-store';
import { graphStyle, startGraph, type GraphCard } from '../../lib/graph';
import type { Snapshot } from '../../lib/types';
import { initials } from '../../classic/av';
import { nav } from '../../classic/open';
import { Stage } from '../../classic/stage';
import { openFile } from '../../components/chat/viewer';

// Knowledge: what the agents know about you, as a list you can edit, or as a graph of you, your agents, projects and notes.
type Profile = { name?: string; email?: string; photo?: { updatedAt?: string }; sections: { title: string; items: string[] }[]; projects: { slug: string; purpose?: string }[]; agents: { id: string; name: string }[] };
type Snap = Snapshot & { memory?: { secondBrain?: boolean; brainCandidates?: string[] } };
const say = (text: string, bad = false) => useUi.getState().say(text, bad);
const hue = (value: number) => ({ '--h': value } as CSSProperties);
const refresh = async () => { await queryClient.invalidateQueries({ queryKey: ['profile'] }); await queryClient.refetchQueries({ queryKey: ['state'] }); };
const run = (job: () => Promise<unknown>) => void job().catch((error: Error) => say(error.message, true));
const workingStates = ['starting', 'running', 'queued', 'verifying'];
export async function askMain(text: string) {
  const snap = queryClient.getQueryData<Snapshot & { computer?: string }>(['state']);
  const main = (snap?.runs || []).find(item => item.role === 'coordinator' && (item as { main?: boolean }).main && !(item as { roomAgent?: unknown }).roomAgent && (item as { computer?: string }).computer === snap?.computer);
  if (main) await api(`/runs/${main.id}/${workingStates.includes(main.state) ? 'say' : 'resume'}`, { method: 'POST', data: { text } }); else await api('/main', { method: 'POST', data: { prompt: text } });
  nav.open?.('main');
}

function BrainBar({ snap }: { snap: Snap }) {
  if (snap.memory?.secondBrain !== false) return null;
  const found = snap.memory.brainCandidates?.[0];
  return (
    <div className="card brainbar"><div><b>{t`Your agents don't know your second brain yet.`}</b><span className="muted small">{t`${found ? t` Found ${found}.` : ''} Rex Agent can set it up for all of them.`}</span></div>
      <button type="button" className="btn primary small" onClick={() => run(() => askMain(t`Help me set up my second brain for all agents.${found ? t` I think it is at ${found}.` : ''} Ask me how I want you to use it.`))}>{t`Set it up`}</button></div>
  );
}

function noteText(item: string) { const match = /^(.*?)\s+\((\d{4}-\d{2}-\d{2})(, may change)?\)$/.exec(item); return match ? { text: match[1], when: match[2], soft: Boolean(match[3]) } : { text: item, when: '', soft: false }; }
const KINDS = () => [['explain', t('How to explain things to me'), t('Explain'), t('Format, length, detail, examples: how every agent answers you.'), t('Short answer first, then the steps as a numbered list')],
  ['likes', t('Likes'), t('Likes'), t('What works well for you.'), t('Plain words, no jargon')],
  ['dislikes', t('Dislikes'), t('Dislikes'), t('What agents should stop doing.'), t('Long walls of text')],
  ['works', t('How they work'), t('How you work'), t('Your habits, tools and rules.'), t('I test on my phone before I merge')],
  ['personality', t('Personality'), t('Personality'), t('How you think, so agents meet you where you are.'), t('I learn by doing; show me, then explain')],
  ['about', t('About them'), t('About you'), t('Facts about you.'), t('I speak Khmer, English and Korean')]];
const X = <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" /></svg>;

async function savePhoto(file: File) {
  const bitmap = await createImageBitmap(file), scale = Math.min(1, 512 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas'); canvas.width = Math.round(bitmap.width * scale); canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  await api('/profile/photo', { method: 'POST', data: { data: canvas.toDataURL('image/jpeg', 0.9).split(',')[1] } });
  say(t('Profile photo saved.')); await refresh();
}

function KnowledgeList({ snap, profile }: { snap: Snap; profile: Profile }) {
  const name = profile.name || t('You'), plain = (text?: string) => String(text || '').replace(/\*\*|__|`/g, '');
  const itemsOf = (title: string) => (profile.sections.find(section => section.title === title)?.items || []).map(noteText);
  const [picked, setPicked] = useState(''), [typed, setTyped] = useState('');
  const kinds = KINDS(), tab = kinds.some(kind => kind[0] === picked) ? picked : (kinds.find(item => itemsOf(item[1]).length) || kinds[0])[0];
  const [kind, title, label, hint, example] = kinds.find(item => item[0] === tab)!;
  const total = kinds.reduce((sum, item) => sum + itemsOf(item[1]).length, 0), items = itemsOf(title);
  const add = (event: React.FormEvent) => {
    event.preventDefault(); const text = typed.trim(); if (!text) return;
    run(async () => { await api('/profile/notes', { method: 'POST', data: { kind, text } }); setTyped(''); (document.activeElement as HTMLElement | null)?.blur?.(); say(t('Saved. Every agent follows it from now on.')); await refresh(); });
  };
  return (
    <div data-feature="knowledge" className="page kl"><BrainBar snap={snap} /><div className="kl-body">
      <aside className="kl-side">
        <div className="kl-me">{profile.photo ? <img className="kl-photo" src={`/api/profile/photo?v=${encodeURIComponent(profile.photo.updatedAt || '')}`} alt={name} /> : <div className="kl-photo kl-initials" aria-hidden="true">{initials(name)}</div>}<div><h2>{name}</h2>{profile.email ? <p>{profile.email}</p> : null}</div></div>
        <div className="kl-stats"><div><b>{total}</b><span>{t`things known`}</span></div><div><b>{profile.projects.length}</b><span>{t`projects`}</span></div><div><b>{profile.agents.length}</b><span>{t`agents`}</span></div></div>
        <div className="kl-actions"><label className="btn small pf-upload">{profile.photo ? t('Change photo') : t('Add a photo')}<input type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={event => { const file = event.target.files?.[0]; if (file) void savePhoto(file).catch((error: Error) => say(error.message || t('That picture could not be read.'), true)); }} /></label>
          {profile.photo ? <button type="button" className="btn small" onClick={() => run(async () => { await api('/profile/photo', { method: 'DELETE' }); await refresh(); })}>{t`Remove`}</button> : null}</div>
        {profile.projects.length ? <><h3>{t`Projects`}</h3><div className="kl-chips">{profile.projects.map(project => <button type="button" key={project.slug} onClick={() => nav.open?.('project', project.slug)} title={plain(project.purpose)}>{project.slug}</button>)}</div></> : null}
        {profile.agents.length ? <><h3>{t`Agents`}</h3><div className="kl-chips">{profile.agents.map(agent => <button type="button" key={agent.id} onClick={() => nav.open?.('specialist', agent.id)}>{agent.name}</button>)}</div></> : null}
        <p className="kl-file">{t`Kept in .rexdesk/user.md. Every agent reads it before it answers you.`}</p>
      </aside>
      <div className="kl-main">
        <div className="kl-tabs" role="tablist" aria-label={t`What the agents know`}>{kinds.map(([key, heading, short]) => <button key={key} type="button" role="tab" aria-selected={key === tab} className={key === tab ? 'on' : ''} onClick={() => setPicked(key)}>{short}<span>{itemsOf(heading).length}</span></button>)}</div>
        <section className="kl-panel" role="tabpanel"><header><h2>{label}</h2><p>{hint}</p></header>
          <form className="kl-add" onSubmit={add}><input name="text" type="text" maxLength={240} placeholder={t`Add one, for example: ${example}`} aria-label={t`Add to ${label}`} autoComplete="off" value={typed} onChange={event => setTyped(event.target.value)} /><button className="btn primary small">{t`Add`}</button></form>
          {items.length ? <ul className="kl-list">{items.map(item => <li key={item.text}><span className="kl-text">{item.text}</span><span className="kl-meta">{item.when}{item.soft ? <em>{t`may change`}</em> : null}</span>
            <button type="button" className="kl-x" onClick={() => run(async () => { await api('/profile/notes', { method: 'DELETE', data: { kind, text: item.text } }); await refresh(); })} title={t`Remove`} aria-label={t`Remove this`}>{X}</button></li>)}</ul>
            : <p className="kl-empty">{t`Nothing here yet. Agents add to it when they notice what works, or add your own above.`}</p>}
        </section>
      </div>
    </div></div>
  );
}

const STYLES = () => [['tree', t`Tree`], ['focus', t`Drift`], ['all', t`Everything`]];
function KnowledgeGraph() {
  const host = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null), engine = useRef<ReturnType<typeof startGraph> | null>(null);
  const [mode, setMode] = useState(graphStyle()), [count, setCount] = useState(''), [legend, setLegend] = useState<{ hue: number; label: string }[]>([]), [card, setCard] = useState<GraphCard | null>(null);
  const [span, setSpan] = useState<[number, number] | null>(null), [until, setUntil] = useState(0);
  useEffect(() => {
    if (!host.current || !canvas.current) return;
    setCount(t`Reading your knowledge…`); setLegend([]); setCard(null); setSpan(null); setUntil(0);
    const graph = startGraph(host.current, canvas.current, { onCount: setCount, onLegend: setLegend, onCard: setCard, onSpan: setSpan }); engine.current = graph;
    return () => graph.stop();
  }, [mode]);
  const pick = (value: string) => { if (value === mode) return; try { localStorage.setItem('rex-knowledge-style', value); } catch { /* private window */ } setMode(value); };
  return (
    <div className="kg" id="kg" ref={host}>
      <canvas key={mode} ref={canvas} className="kg-canvas" aria-label={t`Knowledge graph`} />
      <div className="kg-top">
        <div className="kg-search"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg><input type="search" placeholder={t`Find in your knowledge`} aria-label={t`Find in your knowledge`} onInput={event => engine.current?.search(event.currentTarget.value)} /></div>
        <div className="kg-style" role="tablist" aria-label={t`How much to show`}>{STYLES().map(([value, label]) => <button key={value} type="button" role="tab" className={value === mode ? 'on' : ''} aria-selected={value === mode} onClick={() => pick(value)}>{label}</button>)}</div>
        <span className="kg-count" role="status">{count}</span><span className="kg-grow" />
      </div>
      <div className="kg-legend">{legend.map(item => <span key={item.label}><i style={hue(item.hue)} />{item.label}</span>)}</div>
      <aside className="kg-card" hidden={!card}>{card ? <>
        <button type="button" className="kg-x" onClick={() => engine.current?.show(-1)} aria-label={t`Close`}>×</button><span className="kg-kind" style={hue(card.hue)}>{card.kind}</span><h3>{card.title}</h3>
        {card.text ? <p>{card.text}</p> : null}
        {card.friends.length ? <><h4>{t`Linked to`}</h4><div className="kg-links">{card.friends.map(friend => <button type="button" key={friend.index} onClick={() => engine.current?.show(friend.index)}><i style={hue(friend.hue)} />{friend.label}</button>)}</div></> : null}
        {card.file ? <button type="button" className="btn small" onClick={() => void openFile(card.file)}>{t`Open the note`}</button> : null}
      </> : null}</aside>
      {span ? <label className="kg-time"><span>{until && until < span[1] ? t`Up to ${new Date(until).toLocaleDateString()}` : t`All of it, up to today`}</span>
        <input type="range" min={span[0]} max={span[1]} step={Math.max(1, Math.round((span[1] - span[0]) / 200))} value={until || span[1]} aria-label={t`Replay how your memory grew`} onChange={event => { const value = Number(event.currentTarget.value); setUntil(value); engine.current?.until(value >= span[1] ? 0 : value); }} /></label> : null}
      <div className="kg-hint">{t`Drag the space to move · scroll to zoom · click a light to read it`}</div>
    </div>
  );
}

const viewSaved = () => { try { return localStorage.getItem('rex-knowledge-view') === 'list' ? 'list' : 'graph'; } catch { return 'graph'; } };
export function KnowledgePage() {
  const snap = useSnapshot().data as Snap | undefined;
  const profile = useQuery({ queryKey: ['profile'], queryFn: () => api<Profile>('/profile') });
  const [view, setView] = useState(viewSaved), graph = view === 'graph';
  const pick = (value: 'graph' | 'list') => { try { localStorage.setItem('rex-knowledge-view', value); } catch { /* private window */ } setView(value); };
  if (!snap) return null;
  return (
    <div className="md-in"><Stage title={t('Knowledge')} meta={graph ? t('You, your agents and your second brain') : t('Your profile, from what the agents learned')} top
      actions={<div className="kg-switch" role="tablist" aria-label={t`How to look at your knowledge`}><button type="button" role="tab" aria-selected={graph} className={graph ? 'on' : ''} onClick={() => pick('graph')}>{t`Graph`}</button><button type="button" role="tab" aria-selected={!graph} className={graph ? '' : 'on'} onClick={() => pick('list')}>{t`List`}</button></div>}>
      {graph ? <KnowledgeGraph /> : <KnowledgeList snap={snap} profile={profile.data || { sections: [], projects: [], agents: [] }} />}
    </Stage></div>
  );
}
export default KnowledgePage;
