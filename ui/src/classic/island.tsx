// @ts-nocheck
/* eslint-disable */
// The classic Needs you island (public/chat-island.js), copied as it was: the React app draws it outside its own tree and calls syncIsland on every state change.
import { Composer } from '../components/chat/composer';
import { answerWithFeedback } from '../lib/answer';
import { statusText, t } from '../lib/i18n';
import { nowText } from './rail';
import { doingText } from '../lib/tool-line';
import { readAloudOn, toggleReadAloud, speakingNow, stopSpeaking } from '../lib/speak';
import { openImage } from '../components/chat/viewer';
import { useTaskUi } from '../lib/task-store';
import { useHeld } from '../lib/held';
import { inboxEntries, netEntries, outsideEntries, thereEntries } from '../lib/inbox';
import { trackView } from '../lib/playbook';
import { AskTile } from '../features/net/ai-bits';
import { Fragment, useRef, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { QueryClientProvider } from '@tanstack/react-query';
import { queryClient } from '../lib/query';
import { Av } from './av';
import { openProfile } from '../features/agents/store';
import { Track } from '../components/playbook';
import { whenHere } from '../lib/late-picture';
import { SmallPicture } from '../components/small-picture';
const track = entry => <Track view={trackView(entry.playbook, { stepId: entry.stepId, round: entry.round })} />;

const plain = text => String(text || '').replace(/mcp__[a-z0-9_]+?__/gi, '').replace(/\s+/g, ' ').trim();
const SPEAKER = <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M11 5 6 9H3v6h3l5 4z" /><path d="M15.5 8.5a5 5 0 0 1 0 7" /></svg>;
const CHEV = dir => <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d={dir < 0 ? 'M10 4 6 8l4 4' : 'M6 4l4 4-4 4'} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>;
const CHECK = <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path className="isl-tick" d="M5 12.5l4.5 4.5L19 7.5" /></svg>;

const state = { open: false, userOpen: false, hover: false, index: 0, seen: null, sig: '', done: 0, change: '', drafts: {}, gonePics: new Set(), foundPics: new Map() };
let ctxRef = null, island = null, leaving = 0, view = null, workRoot = null;
const face = person => person.ask || person.there ? <AskTile ask={person.ask} size={26} /> : <Av name={person.name} agent={person.agent} size="sm" />;

function who(ctx, item) {
  if (item.outside?.runId) return { name: item.who.name, agent: item.who.agent };
  if (item.outside || item.there) return { name: item.who.name, agent: null, ask: item.outside, there: item.there };
  if (item.net) return { name: item.who.name, agent: item.who.agent };
  const snap = ctx.ui.snap, run = ctx.runById(item.runId), agents = snap.specialists || [];
  if (run?.role === 'coordinator' && run.main) return { name: t('Rex Agent'), agent: agents.find(agent => agent.id === 'main') || null };
  const agent = agents.find(entry => entry.id === (run?.roomAgent || run?.specialistId)) || null;
  return { name: agent?.name || run?.title || t('Agent'), agent };
}

const online = ctx => [...netEntries(ctx.ui.snap), ...outsideEntries(ctx.ui.snap), ...thereEntries(ctx.ui.snap)].map(entry => ({ ...entry, title: entry.text, createdAt: entry.at }));
const asks = ctx => [...ctx.pending(), ...online(ctx)].sort((left, right) => String(left.createdAt).localeCompare(String(right.createdAt)));
// The number the Needs you page shows: phones, sign-ins and wake-ups wait there too.
const inLine = ctx => inboxEntries(ctx.ui.snap).filter(entry => !useHeld.getState().hidden.includes(entry.id)).length;
const kindOf = item => {
  if (item.net) return 'net';
  if (item.outside) return 'outside';
  if (item.there) return 'there';
  if (item.kind === 'review') return 'review';
  const properties = Object.keys(item.request?.requestedSchema?.properties || {});
  return item.kind === 'approval' && !properties.length && !item.request?.questions?.length ? 'approval' : 'other';
};
const aloudHere = ctx => ['run', 'main', 'room'].includes(ctx.ui.view?.type) && readAloudOn(ctx.draftKey());

const progress = ctx => ctx.ui.snap.progress || [];
function progWho(ctx, entry) {
  const agents = ctx.ui.snap.specialists || [];
  if (entry.agentId === 'main') return { name: t('Rex Agent'), agent: agents.find(agent => agent.id === 'main') || null };
  const agent = agents.find(agent => agent.id === entry.agentId) || null;
  return { name: agent?.name || t('Agent'), agent };
}
const progMinutes = entry => entry.activity?.at ? Math.max(0, Math.round((Date.now() - Date.parse(entry.activity.at)) / 60000)) : 0;
function progActivityText(entry) {
  if (!entry.activity?.verb) return '';
  const verb = doingText(entry.activity), mins = progMinutes(entry);
  return mins >= 1 ? `${verb} · ${t`${mins}m`}` : verb;
}

// The chat's own message box in the island (L660): words, pasted or dropped pictures and files answer the agent.
function IslandReply({ item }) {
  const sent = () => { state.change = ''; state.open = false; state.hover = false; state.done = Date.now(); state.declined = false; state.sig = ''; syncIsland(); setTimeout(() => { state.done = 0; state.sig = ''; syncIsland(); }, 1200); };
  const onSend = async (text, files) => { if (!text.trim() && !files.length) return false; const ok = await answerWithFeedback(item, text, files, {}, { shown: saysSent() }); if (ok) setTimeout(sent); return ok; };
  const say = kindOf(item) === 'approval' ? t('Not this way? Tell the agent what you want…') : kindOf(item) === 'review' ? t`What to change` : t('Write your answer…');
  // The box grows as pictures arrive and lines are typed: the island grows with it.
  const box = useRef(null);
  useEffect(() => { const watch = new ResizeObserver(() => fit()); if (box.current) watch.observe(box.current); return () => watch.disconnect(); }, []);
  return <div ref={box} className="isl-act col isl-reply"><Composer embedded chatKey={`ask:${item.id}`} commands={[]} placeholder={say} onSend={onSend} /><div className="isl-row"><button type="button" className="isl-btn" data-island-cancel>{t`Cancel`}</button></div></div>;
}
function actions(ctx, item) {
  const kind = kindOf(item), openButton = <button type="button" className="isl-btn" data-island-open={item.id}>{t`Open`}</button>;
  if (kind === 'net') return <div className="isl-act"><button type="button" className="isl-btn primary" data-island-net={item.net.kind === 'talk' ? item.net.id : ''}>{t`Open`}</button></div>;
  if (kind === 'there') return <div className="isl-act"><button type="button" className="isl-btn primary" data-island-open={item.id}>{t`Open`}</button></div>;
  if (kind === 'outside') return <div className="isl-act"><button type="button" className="isl-btn primary" data-island-open={item.id}>{t`Read and answer`}</button></div>;
  if (state.change === item.id) return <IslandReply item={item} />;
  const reply = label => <button type="button" className="isl-btn" data-island-change-open>{label}</button>;
  if (kind === 'approval') return <form className="isl-act" data-interaction={item.id} data-island-form noValidate><button className="isl-btn" name="decision" value="decline" formNoValidate>{t`Deny`}</button>{reply(t('Reply'))}{openButton}<button className="isl-btn primary" name="decision" value="accept">{t`Approve`}</button></form>;
  if (kind === 'review') return <form className="isl-act" data-interaction={item.id} data-island-form noValidate>{reply(t`Change`)}{openButton}<button className="isl-btn primary" name="decision" value="accept">{t`Approve`}</button></form>;
  return <div className="isl-act">{reply(t('Reply'))}{openButton}</div>;
}


const SHOWN = 3;
const askPictures = ctx => (asks(ctx)[state.index]?.request?.pictures || []).filter(picture => picture?.url && String(picture.type || '').startsWith('image/')).map(picture => ({ src: picture.url, alt: picture.title || '' }));
const sideOf = title => /\bbefore\b/i.test(title) ? t('Before') : /\bafter\b/i.test(title) ? t('After') : '';
// It is looked for again until it is here, then it takes its place by itself.
function pictureGone(url) {
  if (state.gonePics.has(url)) return;
  const draw = () => { state.sig = ''; syncIsland(); };
  state.gonePics.add(url); draw();
  whenHere(url, here => { state.foundPics.set(url, here); state.gonePics.delete(url); draw(); }, () => {
    // Its question is answered or folded away: it is tried anew when it shows again.
    if (document.querySelector('.isl-gone')) return true;
    state.gonePics.delete(url); return false;
  });
}
function shots(ctx, item) {
  if (kindOf(item) !== 'review') return null;
  const pictures = (item.request?.pictures || []).filter(picture => picture?.url);
  if (!pictures.length) return null;
  const images = pictures.filter(picture => String(picture.type || '').startsWith('image/')), others = pictures.filter(picture => !images.includes(picture));
  const room = images.length > SHOWN ? SHOWN - 1 : SHOWN;
  const thumbs = images.slice(0, room).map(picture => {
    const side = sideOf(picture.title || ''), name = picture.title || t('Picture');
    // A picture that does not load (not synced to this computer yet) says so instead of a broken image.
    if (state.gonePics.has(picture.url)) return <span key={picture.url} className="isl-shot isl-gone" role="img">{t('Not on this computer yet')}</span>;
    return <button key={picture.url} type="button" className="isl-shot" data-island-pic={picture.url} title={name} aria-label={`${t`Open picture`}: ${name}`}><SmallPicture src={state.foundPics.get(picture.url) || picture.url} alt={name} draggable={false} onError={() => pictureGone(picture.url)} />{side ? <span className="isl-side">{side}</span> : null}</button>;
  });
  const more = images.length > room ? <button type="button" className="isl-shot isl-more" data-island-pic={images[room].url} aria-label={t`${images.length - room} more pictures`}>+{images.length - room}</button> : null;
  const files = others.slice(0, 2).map(picture => <button key={picture.url} type="button" className="isl-file" {...(picture.page ? { 'data-page-open': picture.url } : { 'data-open-url': picture.url })}>{picture.title || t('Open')}</button>);
  return <>{thumbs.length || more ? <div className="isl-shots">{thumbs}{more}</div> : null}{files.length ? <div className="isl-files">{files}</div> : null}</>;
}

function speaker(ctx) {
  if (!aloudHere(ctx)) return null;
  const talking = speakingNow();
  return <button type="button" className={`isl-voice${talking ? ' talking' : ''}`} data-island-voice title={talking ? t('Stop reading aloud') : t('Replies are read aloud. Press to turn it off')} aria-label={talking ? t('Stop reading aloud') : t('Turn off reading replies aloud')}>{SPEAKER}<span className="isl-wave" aria-hidden="true"><i /><i /><i /></span></button>;
}

function progPill(ctx, prog) {
  const entry = prog[0];
  return <div className="isl-pill isl-prog-pill">{face(progWho(ctx, entry))}<div className="isl-prog-mini">{track(entry)}</div>{prog.length > 1 ? <span className="isl-count" aria-label={t`${prog.length - 1} more`}>+{prog.length - 1}</span> : null}{speaker(ctx)}</div>;
}
function progCard(ctx, prog) {
  const voice = speaker(ctx);
  return (
    <div className="isl-body isl-prog">
      {prog.map(entry => { const act = progActivityText(entry); return (
        <div key={`${entry.taskId}:${entry.agentId}`} className="isl-prog-row"><div className="isl-prog-top">{face(progWho(ctx, entry))}<span className="isl-prog-title" title={entry.title || ''}>{entry.title ? (entry.number ? `#${entry.number} ${entry.title}` : entry.title) : t('Untitled')}</span><button type="button" className="isl-btn" data-prog-open={entry.agentId || ''} data-prog-run={entry.runId || ''}>{t`Open chat`}</button></div>
          <div className="isl-prog-full">{track(entry)}</div>{act ? <span className="isl-prog-act">{act}</span> : null}</div>
      ); })}
      {voice ? <div className="isl-prog-voice">{voice}</div> : null}
    </div>
  );
}

function html(ctx, list, prog) {
  if (state.done) return <div className="isl-done" role="status">{CHECK}<span>{state.declined ? t('Declined') : t`Sent`}</span></div>;
  if (!list.length) {
    if (prog.length) { state.shownId = ''; return state.open ? progCard(ctx, prog) : progPill(ctx, prog); }
    return <div className="isl-pill only-voice">{speaker(ctx)}<span className="isl-label">{t`Reading replies aloud`}</span></div>;
  }
  state.index = Math.min(state.index, list.length - 1);
  const item = list[state.index], asker = who(ctx, item), many = list.length > 1, line = inLine(ctx);
  state.shownId = item.id;
  if (!state.open) return <div className="isl-pill">{face(asker)}<span className="isl-label"><b>{asker.name}</b> {t`needs you`}</span>{line > 1 ? <span className="isl-count">{line}</span> : <span className="isl-count isl-one" aria-hidden="true">1</span>}{speaker(ctx)}</div>;
  const step = many ? <span className="isl-step"><button type="button" className="isl-nav" data-island-step="-1" aria-label={t`Previous`} disabled={!state.index}>{CHEV(-1)}</button><span>{line === list.length ? t`${state.index + 1} of ${line}` : t`${line} in line`}</span><button type="button" className="isl-nav" data-island-step="1" aria-label={t`Next`} disabled={state.index >= list.length - 1}>{CHEV(1)}</button></span> : null;
  return <div className="isl-body"><div className="isl-head">{face(asker)}{asker.agent ? <button type="button" className="isl-name head-name" onClick={() => openProfile(asker.agent.id)} title={t`Open ${asker.name}'s profile`}>{asker.name}</button> : <b className="isl-name">{asker.name}</b>}{step}{speaker(ctx)}</div><p className="isl-q">{plain(item.title)}</p>{shots(ctx, item)}{actions(ctx, item)}</div>;
}

// The island shows Sent after an answer, except as the thin strip at the top of a phone browser (no notch, no window bar):
// there the toast says it instead, so the answer is confirmed once either way.
const saysSent = () => { const root = document.documentElement.classList; return !matchMedia('(max-width: 760px)').matches || !root.contains('isl-slim') || root.contains('has-win-bar'); };
const CUTOUT = { width: '126px', height: '37px' };
const growsFromCamera = () => document.documentElement.classList.contains('isl-island-phone') && !matchMedia('(prefers-reduced-motion: reduce)').matches;
function stayed() { clearTimeout(leaving); leaving = 0; island.classList.remove('leaving'); }
function gone() { stayed(); island.hidden = true; view?.render(null); state.drawn = null; }
function leave() {
  if (leaving) return;
  if (island.hidden || !growsFromCamera()) { gone(); return; }
  island.classList.remove('open'); island.classList.add('leaving'); Object.assign(island.style, CUTOUT);
  leaving = setTimeout(gone, 420);
}

function expand() {
  if (state.open || state.done || !(asks(ctxRef).length || progress(ctxRef).length)) return;
  state.hover = false; state.folded = false; state.userOpen = true; setOpen(true);
}

// The pill hangs over the middle of the page title row. Over the name of the page it moves to the right of it, as far as the buttons there leave room;
// what still reaches under it ends before it, with "...".
function clampTitle(tries = 8) {
  // A page opened straight from its address draws its title a moment after the pill.
  const title = document.querySelector('.stage-head .head-title'); if (!title) { if (tries > 0) setTimeout(() => clampTitle(tries - 1), 250); return; }
  if (!island) return;
  title.style.maxWidth = '';
  const pill = island.getBoundingClientRect(), row = title.getBoundingClientRect(), name = title.querySelector('h1'), dock = island.parentElement;
  // The size it grows to, not the one of this moment.
  const wide = parseFloat(island.style.width) || pill.width, high = parseFloat(island.style.height) || pill.height, middle = document.documentElement.clientWidth / 2, free = middle - wide / 2 - 16 - row.left;
  // A pill that ends above the words (the thin line on a phone) covers nothing.
  const covers = !island.hidden && wide > 0 && pill.top + high > (row.top + row.bottom) / 2 - 10;
  // The open card grows from where the pill hangs, and it still has to fit.
  let aside = parseFloat(dock.style.getPropertyValue('--isl-x')) || 0;
  if (!state.open) {
    const need = name ? name.getBoundingClientRect().left - row.left + name.scrollWidth : 0, end = title.nextElementSibling?.getBoundingClientRect().right || 0;
    aside = covers ? Math.max(0, Math.min(Math.ceil(need - free), Math.floor(end - 16 - middle - wide / 2), Math.floor(middle - 202))) : 0;
    dock.style.setProperty('--isl-x', `${aside}px`);
  }
  title.style.maxWidth = covers ? `${Math.max(120, Math.floor(free + aside))}px` : '';
}
function fit() {
  const inner = island.firstElementChild; if (!inner) return;
  island.style.width = `${Math.ceil(inner.offsetWidth)}px`; island.style.height = `${Math.ceil(inner.offsetHeight)}px`;
  clampTitle();
}
function centerCurrent() {
  for (const cur of island.querySelectorAll('.pbt-step.current')) {
    const box = cur.closest('.pbt-steps'); if (!box || box.scrollWidth <= box.clientWidth + 1) continue;
    const bb = box.getBoundingClientRect(), cb = cur.getBoundingClientRect();
    box.scrollLeft += (cb.left - bb.left) - (box.clientWidth - cb.width) / 2;
  }
}

// The Outside AIs page shows its own new cards, so the pill only counts them there.
const onNet = () => /^#\/(?:net|exp)\b/.test(location.hash);
export function syncIsland(ctx = ctxRef) {
  if (!ctx?.ui?.snap || !island) return;
  drawWorking();
  const list = asks(ctx), ids = list.map(item => item.id), prog = progress(ctx);
  // The Needs you page says it all itself: nothing shows over it, and a new question joins the line there.
  const { atDesk } = useTaskUi.getState();
  if (atDesk) { state.open = false; state.userOpen = false; state.hover = false; }
  if (state.seen && !atDesk) { const fresh = list.findIndex(item => !state.seen.has(item.id) && !((item.net || (item.outside && !item.outside.runId) || item.there) && onNet())); if (fresh >= 0) { state.open = true; state.folded = false; state.userOpen = false; state.index = fresh; } }
  state.seen = new Set([...(state.seen || []), ...ids]);
  // One card for all that waits there: put away and back again, it is new.
  if (!ids.includes('there')) state.seen.delete('there');
  if (!list.length) { state.change = ''; if (!state.userOpen) state.open = false; }
  if (!prog.length && !list.length) state.open = false;
  const show = !atDesk && Boolean(state.done || list.length || prog.length || aloudHere(ctx));
  const working = Boolean(prog.length) && !list.length;
  const progSig = !working ? prog.map(entry => `${entry.taskId}:${entry.agentId}`).join('|') : prog.map(entry => `${entry.taskId}:${entry.stepId}:${entry.round}:${progActivityText(entry)}:${entry.changedAt}`).join('|');
  const sig = JSON.stringify([inLine(ctx), show, state.open, state.index, state.done, state.change, ids, list[state.index]?.title, (list[state.index]?.request?.pictures || []).map(picture => picture?.url).join(), progSig, aloudHere(ctx), speakingNow(), (ctx.ui.snap.specialists || []).map(agent => agent.id + agent.name).join()]);
  if (sig === state.sig) return;
  if (state.open && island.contains(document.activeElement) && document.activeElement.tagName === 'TEXTAREA') return;
  state.sig = sig;
  if (!show) { leave(); return; }
  const appears = island.hidden || Boolean(leaving);
  stayed(); island.hidden = false;
  island.classList.toggle('open', state.open && Boolean(list.length || prog.length) && !state.done);
  island.classList.toggle('progress', working && !state.done);
  island.classList.toggle('asking', Boolean(list.length) && !working && !state.done);
  draw(<div className="isl-inner">{html(ctx, list, prog)}</div>);
  const grow = appears && growsFromCamera();
  if (grow) island.style.transition = 'none';
  fit(); centerCurrent();
  if (grow) { const { width, height } = island.style; Object.assign(island.style, CUTOUT); void island.offsetWidth; island.style.transition = ''; Object.assign(island.style, { width, height }); }
}

// React draws the island and keeps what did not change (a half-typed answer, the scroll of a step row).
// A different face (open or not, sent or not) starts fresh, as the pill and the card are not the same element.
function draw(node) {
  view ||= createRoot(island);
  const face = `${island.classList.contains('open')}:${Boolean(state.done)}`;
  flushSync(() => view.render(<QueryClientProvider client={queryClient}><Fragment key={face}>{node}</Fragment></QueryClientProvider>));
  state.drawn = true;
}

function setOpen(open) {
  if (state.open === open) return;
  if (!open && island.contains(document.activeElement)) document.activeElement.blur();
  state.open = open; state.sig = ''; syncIsland();
}
const fold = () => { state.hover = false; state.folded = true; state.userOpen = false; setOpen(false); };
function openInNeedsYou(ctx, id) {
  if (!id) return;
  fold(); useTaskUi.getState().set({ picked: id, nyOpen: true }); ctx.open('inbox');
}

function workingList(ctx) {
  const snap = ctx.ui.snap, rows = [];
  const main = (snap.runs || []).find(run => run.role === 'coordinator' && run.main && ['starting', 'running', 'queued', 'verifying'].includes(run.state));
  if (main) { const agent = (snap.specialists || []).find(agent => agent.id === 'main') || null; rows.push({ key: 'main', name: t('Rex Agent'), agent, line: nowText(agent?.status?.now) || plain(main.title) || t('Working'), open: ['main', ''] }); }
  for (const agent of snap.specialists || []) {
    if (agent.id === 'main' || !['busy', 'replying'].includes(agent.status?.state)) continue;
    const label = agent.status.label === 'Replying in a room…' ? t('Replying in a room') : agent.status.label === 'Replying…' ? t('Replying in its chat') : statusText(agent.status.label);
    rows.push({ key: agent.id, name: agent.name, agent, line: [nowText(agent.status.now), label].filter(Boolean).join(' · '), open: agent.status.state === 'busy' && agent.status.runId ? ['run', agent.status.runId] : ['specialist', agent.id] });
  }
  if (!rows.length) return <p className="wk-empty">{t`No agent is working right now.`}</p>;
  return rows.map(row => <button key={row.key} type="button" className="wk-row" role="menuitem" data-open={row.open[0]} data-id={row.open[1]}>{face(row)}<span className="wk-text"><b>{row.name}</b><span>{row.line}</span></span></button>);
}
const drawWorking = () => workRoot?.render(<QueryClientProvider client={queryClient}><div className="wk-title">{t`Working now`}</div>{workingList(ctxRef)}<button type="button" className="wk-row wk-all" role="menuitem" data-open="tasks" data-id="">{t`See all tasks`}</button></QueryClientProvider>);
function closeWorking() { workRoot?.unmount(); workRoot = null; document.getElementById('wk-pop')?.remove(); document.querySelector('.win-working')?.setAttribute('aria-expanded', 'false'); }
function openWorking(button) {
  closeWorking();
  const pop = document.createElement('div'); pop.id = 'wk-pop'; pop.className = 'wk-pop'; pop.setAttribute('role', 'menu'); pop.setAttribute('aria-label', t('Agents working right now'));
  document.body.append(pop);
  workRoot = createRoot(pop);
  flushSync(drawWorking);
  const box = button.getBoundingClientRect(), width = pop.offsetWidth;
  pop.style.top = `${Math.round(box.bottom + 6)}px`; pop.style.left = `${Math.round(Math.max(8, Math.min(innerWidth - width - 8, box.left + box.width / 2 - width / 2)))}px`;
  button.setAttribute('aria-expanded', 'true');
}

// A page cannot use the real Dynamic Island: it draws black around the camera, placed by CSS from the top inset (--sat).
function tagIslandPhone() {
  let sat = 0, around = false;
  try {
    sat = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--sat')) || 0;
    const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
    around = standalone && /iPhone/.test(navigator.userAgent) && matchMedia('(orientation: portrait)').matches && sat >= 55;
  } catch { }
  const root = document.documentElement.classList, was = root.value;
  for (const [name, on] of [['isl-island-phone', around], ['isl-notch', !around && sat >= 44], ['isl-slim', sat < 20]]) if (root.contains(name) !== on) root.toggle(name, on);
  if (root.value !== was && island && !island.hidden && !leaving) fit();
}

export function wireIsland(ctx) {
  ctxRef = ctx;
  useHeld.subscribe((now, was) => { if (now.hidden !== was.hidden) queueMicrotask(() => syncIsland()); });
  tagIslandPhone(); requestAnimationFrame(tagIslandPhone);
  addEventListener('load', tagIslandPhone); addEventListener('pageshow', tagIslandPhone); addEventListener('resize', tagIslandPhone); addEventListener('orientationchange', tagIslandPhone);
  matchMedia('(display-mode: standalone)').addEventListener?.('change', tagIslandPhone);
  island = document.createElement('div'); island.id = 'island'; island.className = 'island'; island.dataset.feature = 'island'; island.hidden = true;
  // A page opened for the first time may draw its name a little later.
  for (const kind of ['resize', 'hashchange']) addEventListener(kind, () => { for (const wait of [150, 700]) setTimeout(() => clampTitle(), wait); });
  new MutationObserver(() => requestAnimationFrame(() => clampTitle())).observe(island, { attributes: true, attributeFilter: ['hidden'] });
  island.setAttribute('role', 'region'); island.setAttribute('aria-label', t('Needs you')); island.setAttribute('aria-live', 'polite');
  const dock = document.createElement('div'); dock.className = 'island-dock'; dock.append(island);
  (document.querySelector('.win-slot') || document.body).append(dock);
  // A phone keyboard can pan the page: move only the dock back to the top, on touch screens only (desktop pinch zoom must not).
  const view = window.visualViewport, phone = matchMedia('(pointer: coarse)'), pin = () => { const down = phone.matches ? Math.max(0, Math.round(view.offsetTop)) : 0; dock.style.translate = down ? `0 ${down}px` : ''; };
  view?.addEventListener('scroll', pin); view?.addEventListener('resize', pin);
  let press = 0, held = false, from = null;
  const letPress = () => { clearTimeout(press); press = 0; };
  dock.addEventListener('pointerdown', event => {
    letPress(); held = false; from = { x: event.clientX, y: event.clientY };
    if (!state.open) press = setTimeout(() => { held = true; expand(); }, 450);
  });
  dock.addEventListener('pointermove', event => { if (press && Math.hypot(event.clientX - from.x, event.clientY - from.y) > 10) letPress(); });
  for (const type of ['pointerup', 'pointercancel', 'pointerleave']) dock.addEventListener(type, letPress);
  dock.addEventListener('touchend', event => { if (held && event.cancelable) event.preventDefault(); }, { passive: false });
  dock.addEventListener('contextmenu', event => { if (!event.target.closest('textarea') && matchMedia('(pointer: coarse)').matches) event.preventDefault(); });
  dock.addEventListener('click', event => { if (held) { held = false; event.stopPropagation(); event.preventDefault(); } }, true);
  dock.addEventListener('mousedown', event => { if (!event.target.closest('textarea') && !island.contains(document.activeElement) && document.activeElement?.matches?.('textarea,input,[contenteditable=true]')) event.preventDefault(); });
  island.addEventListener('mouseenter', () => { if (!state.open && !state.folded && (asks(ctx).length || progress(ctx).length) && matchMedia('(hover: hover)').matches) { state.hover = true; setOpen(true); } });
  island.addEventListener('mouseleave', () => { if (state.hover && !island.contains(document.activeElement)) { state.hover = false; setOpen(false); } });
  island.addEventListener('click', event => {
    const voice = event.target.closest('[data-island-voice]');
    if (voice) { event.stopPropagation(); if (speakingNow()) stopSpeaking(); else { toggleReadAloud(ctx.draftKey()); ctx.toast(t('Replies are no longer read aloud.')); ctx.renderAll(); } state.sig = ''; syncIsland(); return; }
    const pic = event.target.closest('[data-island-pic]');
    if (pic) { state.hover = false; openImage(pic.dataset.islandPic, askPictures(ctx)); return; }
    const file = event.target.closest('[data-open-url]');
    if (file) { state.hover = false; window.open(file.dataset.openUrl, '_blank', 'noopener'); return; }
    const stepBy = event.target.closest('[data-island-step]');
    if (stepBy) { state.index = Math.max(0, state.index + Number(stepBy.dataset.islandStep)); state.change = ''; state.hover = false; state.sig = ''; syncIsland(); return; }
    if (event.target.closest('[data-island-change-open]')) { state.change = asks(ctx)[state.index]?.id || ''; state.hover = false; state.sig = ''; syncIsland(); setTimeout(() => island.querySelector('textarea')?.focus()); return; }
    if (event.target.closest('[data-island-cancel]')) { delete state.drafts[state.change]; state.change = ''; state.sig = ''; syncIsland(); return; }
    const online = event.target.closest('[data-island-net]');
    if (online) { fold(); ctx.open('net', online.dataset.islandNet); return; }
    const go = event.target.closest('[data-island-open]');
    if (go) { openInNeedsYou(ctx, go.dataset.islandOpen); return; }
    const progOpen = event.target.closest('[data-prog-open]');
    if (progOpen) { fold(); const agentId = progOpen.dataset.progOpen; if (agentId && ctx.openChatFor) ctx.openChatFor(agentId); else if (progOpen.dataset.progRun) ctx.open('run', progOpen.dataset.progRun); return; }
    if (!state.open && (asks(ctx).length || progress(ctx).length)) { expand(); return; }
    if (state.open && !state.done && asks(ctx).length && state.shownId && !event.target.closest('button,a,input,textarea,select,label')) { openInNeedsYou(ctx, state.shownId); return; }
    if (state.open) state.hover = false;
  });
  island.addEventListener('input', event => { if (event.target.matches('textarea[name=change]') && state.change) state.drafts[state.change] = event.target.value; });
  island.addEventListener('submit', event => {
    const form = event.target.closest('[data-island-form]'); if (!form) return;
    if (form.hasAttribute('data-island-change') && !form.querySelector('textarea')?.value.trim()) { event.preventDefault(); event.stopImmediatePropagation(); form.querySelector('textarea')?.focus(); return; }
    const declined = event.submitter?.value === 'decline';
    setTimeout(() => { delete state.drafts[state.change]; state.change = ''; state.open = false; state.hover = false; state.done = Date.now(); state.declined = declined; state.sig = ''; syncIsland(); });
    setTimeout(() => { state.done = 0; state.sig = ''; syncIsland(); }, 1200);
  });
  // The classic chat.js answer handler, for the island's own forms only (React cards answer their own).
  island.addEventListener('submit', async event => {
    const form = event.target.closest('[data-island-form]'); if (!form || event.defaultPrevented) return; event.preventDefault();
    const decision = event.submitter?.value || 'accept', content = {};
    for (const field of form.querySelectorAll('[data-type]')) { const value = field.value; if (value !== '') content[field.name] = value; }
    document.activeElement?.blur?.();
    try { await ctx.api(`/interactions/${form.dataset.interaction}/answer`, { method: 'POST', data: { action: decision, content } }); if (!saysSent()) ctx.toast(decision === 'accept' ? t('Sent to the agent.') : t('Declined.')); await ctx.refresh(); }
    catch (error) { ctx.toast(error.message, true); }
  });
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    if (document.getElementById('img-viewer')?.open) return;
    if (document.getElementById('wk-pop')) { closeWorking(); return; }
    if (state.open) fold();
  });
  document.addEventListener('pointerdown', event => {
    if (state.open && !dock.contains(event.target) && !event.target.closest?.('#img-viewer')) fold();
    if (document.getElementById('wk-pop') && !event.target.closest('#wk-pop, .win-working')) closeWorking();
  }, true);
  // A press inside a frame (a page or file preview) never reaches this page; the frame taking focus is the sign of it.
  addEventListener('blur', () => setTimeout(() => { if (state.open && document.activeElement?.tagName === 'IFRAME') fold(); }));
  document.addEventListener('click', event => {
    const pill = event.target.closest('.win-working');
    if (pill) { event.preventDefault(); event.stopImmediatePropagation(); if (document.getElementById('wk-pop')) closeWorking(); else openWorking(pill); return; }
    if (event.target.closest('#wk-pop [data-open]')) setTimeout(closeWorking);
  }, true);
  setInterval(() => { if (aloudHere(ctx)) syncIsland(); }, 400);
}
