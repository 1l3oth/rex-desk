import { t } from './i18n.js';
import { readAloudOn, toggleReadAloud, speakingNow, stopSpeaking } from '/chat-speak.js';
import { openImage } from '/chat-viewer.js';
// The island: a black pill at the top centre that shows only when something needs the person (a question or an approval
// from any agent) or while replies are read aloud. It springs open with who asks and the question, and for approvals the
// same Approve, Deny or Change as in Needs you, sent through the same form and API. Esc or a click outside folds it to a
// small pill that stays folded until the person opens it or a new ask comes. Nothing waits and nothing is read aloud: no island at all.
// The "working" count in the window bar opens a small list of the agents working right now, each a click from its chat.

const plain = text => String(text || '').replace(/mcp__[a-z0-9_]+?__/gi, '').replace(/\s+/g, ' ').trim();
const SPEAKER = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5 6 9H3v6h3l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/></svg>';
const CHEV = dir => `<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="${dir < 0 ? 'M10 4 6 8l4 4' : 'M6 4l4 4-4 4'}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const CHECK = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path class="isl-tick" d="M5 12.5l4.5 4.5L19 7.5"/></svg>';

// drafts: what was typed in a Change box, per ask, so folding and opening again never loses it.
const state = { open: false, hover: false, index: 0, seen: null, sig: '', done: 0, change: '', drafts: {} };
let ctxRef = null, island = null;

// Who asks: the agent behind the run (Rex Agent, a specialist, or an agent answering in a room).
function who(ctx, item) {
  const snap = ctx.ui.snap, run = ctx.runById(item.runId), agents = snap.specialists || [];
  if (run?.role === 'coordinator' && run.main) return { name: t('Rex Agent'), agent: agents.find(agent => agent.id === 'main') || null };
  const agent = agents.find(entry => entry.id === (run?.roomAgent || run?.specialistId)) || null;
  return { name: agent?.name || run?.title || t('Agent'), agent };
}

// The asks the island can show: every pending question and approval, oldest first, so they are stepped through in order.
const asks = ctx => ctx.pending().slice().sort((left, right) => String(left.createdAt).localeCompare(String(right.createdAt)));
// An approval with nothing to fill in answers right here; a picture review gets OK or a change; anything else opens.
// Open goes to the ask itself in Needs you, picked and in view, where every kind (typed fields, option buttons) is answered.
const kindOf = item => {
  if (item.kind === 'review') return 'review';
  const properties = Object.keys(item.request?.requestedSchema?.properties || {});
  return item.kind === 'approval' && !properties.length && !item.request?.questions?.length ? 'approval' : 'other';
};
const aloudHere = ctx => ['run', 'main', 'room'].includes(ctx.ui.view?.type) && readAloudOn(ctx.draftKey());

function actions(ctx, item) {
  const { esc } = ctx, kind = kindOf(item), openButton = `<button type="button" class="isl-btn" data-island-open="${esc(item.id)}">${t`Open`}</button>`;
  if (kind === 'approval') return `<form class="isl-act" data-interaction="${esc(item.id)}" data-island-form novalidate><button class="isl-btn" name="decision" value="decline" formnovalidate>${t`Deny`}</button>${openButton}<button class="isl-btn primary" name="decision" value="accept">${t`Approve`}</button></form>`;
  if (kind === 'review') {
    if (state.change === item.id) return `<form class="isl-act col" data-interaction="${esc(item.id)}" data-island-form data-island-change novalidate><textarea class="isl-text" name="change" data-type="string" rows="2" placeholder="${t`What to change`}" aria-label="${t`What to change`}">${esc(state.drafts[item.id] || '')}</textarea><div class="isl-row"><button type="button" class="isl-btn" data-island-cancel>${t`Cancel`}</button><button class="isl-btn primary" name="decision" value="accept">${t`Send`}</button></div></form>`;
    return `<form class="isl-act" data-interaction="${esc(item.id)}" data-island-form novalidate><button type="button" class="isl-btn" data-island-change-open>${t`Change`}</button>${openButton}<button class="isl-btn primary" name="decision" value="accept">${t`Approve`}</button></form>`;
  }
  return `<div class="isl-act">${openButton}</div>`;
}

// The pictures a review ask holds, as small thumbnails: the same files and links Needs you shows (so the same sign-in and
// access), never a new route. Before and After only when the picture's own title says so. Up to three in one row, two and a count when there are more, the count opening
// the rest in the viewer. A page or another file is a small Open button; a picture that does not load says so quietly.
const SHOWN = 3;
const askPictures = ctx => (asks(ctx)[state.index]?.request?.pictures || []).filter(picture => picture?.url && String(picture.type || '').startsWith('image/')).map(picture => ({ src: picture.url, alt: picture.title || '' }));
const sideOf = title => /\bbefore\b/i.test(title) ? t('Before') : /\bafter\b/i.test(title) ? t('After') : '';
function shots(ctx, item) {
  if (kindOf(item) !== 'review') return '';
  const { esc } = ctx, pictures = (item.request?.pictures || []).filter(picture => picture?.url);
  if (!pictures.length) return '';
  const images = pictures.filter(picture => String(picture.type || '').startsWith('image/')), others = pictures.filter(picture => !images.includes(picture));
  // One row at most: three pictures, or two and a count for the rest.
  const room = images.length > SHOWN ? SHOWN - 1 : SHOWN;
  const thumbs = images.slice(0, room).map(picture => {
    const side = sideOf(picture.title || ''), name = esc(picture.title || t('Picture'));
    return `<button type="button" class="isl-shot" data-island-pic="${esc(picture.url)}" title="${name}" aria-label="${t`Open picture`}: ${name}"><img src="${esc(picture.url)}" alt="${name}" loading="lazy" draggable="false">${side ? `<span class="isl-side">${esc(side)}</span>` : ''}</button>`;
  }).join('');
  const more = images.length > room ? `<button type="button" class="isl-shot isl-more" data-island-pic="${esc(images[room].url)}" aria-label="${t`${images.length - room} more pictures`}">+${images.length - room}</button>` : '';
  const files = others.slice(0, 2).map(picture => `<button type="button" class="isl-file" ${picture.page ? `data-page-open="${esc(picture.url)}"` : `data-open-url="${esc(picture.url)}"`}>${esc(picture.title || t('Open'))}</button>`).join('');
  return `${thumbs || more ? `<div class="isl-shots">${thumbs}${more}</div>` : ''}${files ? `<div class="isl-files">${files}</div>` : ''}`;
}

function speaker(ctx) {
  if (!aloudHere(ctx)) return '';
  const talking = speakingNow();
  return `<button type="button" class="isl-voice${talking ? ' talking' : ''}" data-island-voice title="${talking ? t('Stop reading aloud') : t('Replies are read aloud. Press to turn it off')}" aria-label="${talking ? t('Stop reading aloud') : t('Turn off reading replies aloud')}">${SPEAKER}<span class="isl-wave" aria-hidden="true"><i></i><i></i><i></i></span></button>`;
}

function html(ctx, list) {
  const { esc } = ctx;
  if (state.done) return `<div class="isl-done" role="status">${CHECK}<span>${t`Sent`}</span></div>`;
  if (!list.length) return `<div class="isl-pill only-voice">${speaker(ctx)}<span class="isl-label">${t`Reading replies aloud`}</span></div>`;
  state.index = Math.min(state.index, list.length - 1);
  const item = list[state.index], asker = who(ctx, item), many = list.length > 1;
  const avatar = ctx.avatar({ name: asker.name, agent: asker.agent, size: 'sm' });
  const pill = `<div class="isl-pill">${avatar}<span class="isl-label"><b>${esc(asker.name)}</b> ${t`needs you`}</span>${many ? `<span class="isl-count">${list.length}</span>` : ''}${speaker(ctx)}</div>`;
  const step = many ? `<span class="isl-step"><button type="button" class="isl-nav" data-island-step="-1" aria-label="${t`Previous`}" ${state.index ? '' : 'disabled'}>${CHEV(-1)}</button><span>${t`${state.index + 1} of ${list.length}`}</span><button type="button" class="isl-nav" data-island-step="1" aria-label="${t`Next`}" ${state.index < list.length - 1 ? '' : 'disabled'}>${CHEV(1)}</button></span>` : '';
  const body = `<div class="isl-body"><div class="isl-head">${avatar}<b class="isl-name">${esc(asker.name)}</b>${step}${speaker(ctx)}</div><p class="isl-q">${esc(plain(item.title))}</p>${shots(ctx, item)}${actions(ctx, item)}</div>`;
  return state.open ? body : pill;
}

// Sizes the black shape to what it holds, so width and height spring between the pill and the open card.
function fit() {
  const inner = island.firstElementChild; if (!inner) return;
  island.style.width = `${Math.ceil(inner.offsetWidth)}px`; island.style.height = `${Math.ceil(inner.offsetHeight)}px`;
}

export function syncIsland(ctx = ctxRef) {
  if (!ctx?.ui?.snap || !island) return;
  const list = asks(ctx), ids = list.map(item => item.id);
  // A new ask springs the island open on its own; the first look at the app only notes what was already waiting.
  if (state.seen) { const fresh = ids.findIndex(id => !state.seen.has(id)); if (fresh >= 0) { state.open = true; state.folded = false; state.index = fresh; } }
  // Every ask seen stays noted, so a refresh that briefly leaves one out never springs it open again after it was folded.
  state.seen = new Set([...(state.seen || []), ...ids]);
  if (!list.length) { state.open = false; state.change = ''; }
  const show = Boolean(state.done || list.length || aloudHere(ctx));
  const sig = JSON.stringify([show, state.open, state.index, state.done, state.change, ids, list[state.index]?.title, (list[state.index]?.request?.pictures || []).map(picture => picture?.url).join(), aloudHere(ctx), speakingNow(), (ctx.ui.snap.specialists || []).map(agent => agent.id + agent.name).join()]);
  if (sig === state.sig) return;
  // While a change is typed, a refresh leaves the box alone. Checked before the drawing is noted, so the next change (a fold)
  // still draws: before, it was noted as drawn here, and the island stayed open after a click outside or Esc.
  if (state.open && island.contains(document.activeElement) && document.activeElement.tagName === 'TEXTAREA') return;
  state.sig = sig;
  island.hidden = !show; island.classList.toggle('open', state.open && Boolean(list.length) && !state.done);
  if (!show) { island.innerHTML = ''; return; }
  island.innerHTML = `<div class="isl-inner">${html(ctx, list)}</div>`;
  fit();
}

// Folding keeps an open Change box and its text for when it opens again; focus leaves the island so the fold draws.
function setOpen(open) {
  if (state.open === open) return;
  if (!open && island.contains(document.activeElement)) document.activeElement.blur();
  state.open = open; state.sig = ''; syncIsland();
}
// Folded on purpose (a press outside, Esc, Open): hover no longer opens it, only a click or a new ask.
const fold = () => { state.hover = false; state.folded = true; setOpen(false); };
// Opens an ask in Needs you the way its row there opens: picked, shown on the right (over the list on a phone) and scrolled into view.
function openInNeedsYou(ctx, id) {
  if (!id) return;
  fold(); ctx.ui.nySelected = id; ctx.ui.nyOpen = true; ctx.open('inbox');
  requestAnimationFrame(() => document.querySelector(`.ny-item[data-ny-pick="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest' }));
}

// The window bar's working count: a small list of who works right now, each opening its chat.
function workingList(ctx) {
  const { esc } = ctx, snap = ctx.ui.snap, rows = [];
  const main = (snap.runs || []).find(run => run.role === 'coordinator' && run.main && ['starting', 'running', 'queued', 'verifying'].includes(run.state));
  if (main) rows.push({ name: t('Rex Agent'), agent: (snap.specialists || []).find(agent => agent.id === 'main') || null, line: plain(main.title) || t('Working'), open: 'data-open="main" data-id=""' });
  for (const agent of snap.specialists || []) {
    if (agent.id === 'main' || !['busy', 'replying'].includes(agent.status?.state)) continue;
    const label = agent.status.label === 'Replying in a room…' ? t('Replying in a room') : agent.status.label === 'Replying…' ? t('Replying in its chat') : agent.status.label;
    const open = agent.status.state === 'busy' && agent.status.runId ? `data-open="run" data-id="${esc(agent.status.runId)}"` : `data-open="specialist" data-id="${esc(agent.id)}"`;
    rows.push({ name: agent.name, agent, line: label, open });
  }
  if (!rows.length) return `<p class="wk-empty">${t`No agent is working right now.`}</p>`;
  return rows.map(row => `<button type="button" class="wk-row" role="menuitem" ${row.open}>${ctx.avatar({ name: row.name, agent: row.agent, size: 'sm' })}<span class="wk-text"><b>${esc(row.name)}</b><span>${esc(row.line)}</span></span></button>`).join('');
}
function closeWorking() { document.getElementById('wk-pop')?.remove(); document.querySelector('.win-working')?.setAttribute('aria-expanded', 'false'); }
function openWorking(button) {
  closeWorking();
  const pop = document.createElement('div'); pop.id = 'wk-pop'; pop.className = 'wk-pop'; pop.setAttribute('role', 'menu'); pop.setAttribute('aria-label', t('Agents working right now'));
  pop.innerHTML = `<div class="wk-title">${t`Working now`}</div>${workingList(ctxRef)}`;
  document.body.append(pop);
  const box = button.getBoundingClientRect(), width = pop.offsetWidth;
  pop.style.top = `${Math.round(box.bottom + 6)}px`; pop.style.left = `${Math.round(Math.max(8, Math.min(innerWidth - width - 8, box.left + box.width / 2 - width / 2)))}px`;
  button.setAttribute('aria-expanded', 'true');
}

export function wireIsland(ctx) {
  ctxRef = ctx;
  island = document.createElement('div'); island.id = 'island'; island.className = 'island'; island.hidden = true;
  island.setAttribute('role', 'region'); island.setAttribute('aria-label', t('Needs you')); island.setAttribute('aria-live', 'polite');
  // The island hangs from the top edge like a notch: a dock pinned to the edge holds it, and the dock's two small curves
  // (the notch's shoulders) follow the island's width as it springs open.
  const dock = document.createElement('div'); dock.className = 'island-dock'; dock.append(island);
  document.body.append(dock);
  // Hover opens it; leaving folds it again unless it was opened on purpose (a click, or a new ask).
  island.addEventListener('mouseenter', () => { if (!state.open && !state.folded && asks(ctx).length && matchMedia('(hover: hover)').matches) { state.hover = true; setOpen(true); } });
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
    if (event.target.closest('[data-island-change-open]')) { state.change = asks(ctx)[state.index]?.id || ''; state.hover = false; state.sig = ''; syncIsland(); island.querySelector('textarea')?.focus(); return; }
    if (event.target.closest('[data-island-cancel]')) { delete state.drafts[state.change]; state.change = ''; state.sig = ''; syncIsland(); return; }
    const go = event.target.closest('[data-island-open]');
    if (go) { openInNeedsYou(ctx, go.dataset.islandOpen); return; }
    if (!state.open && asks(ctx).length) { state.hover = false; state.folded = false; setOpen(true); return; }
    // A click on the open card itself (its question, who asks, the space around) opens the ask too, never nothing. With a mouse
    // the card is already open from the hover, so this is where most first clicks land. Its own controls keep their jobs.
    if (state.open && !state.done && !event.target.closest('button,a,input,textarea,select,label')) { openInNeedsYou(ctx, asks(ctx)[state.index]?.id); return; }
    if (state.open) state.hover = false;
  });
  // Approve, Deny and Change go through the app's own answer handler (the same form Needs you sends). Here the island only
  // checks a change is written, then shows a short check and folds.
  // A thumbnail that does not load: a quiet line instead of a broken picture.
  island.addEventListener('error', event => {
    const image = event.target; if (image?.tagName !== 'IMG' || !image.closest('.isl-shot')) return;
    const shot = image.closest('.isl-shot'), gone = document.createElement('span'); gone.className = 'isl-shot isl-gone'; gone.setAttribute('role', 'img'); gone.textContent = t('Not on this computer yet');
    shot.replaceWith(gone); fit();
  }, true);
  island.addEventListener('input', event => { if (event.target.matches('textarea[name=change]') && state.change) state.drafts[state.change] = event.target.value; });
  island.addEventListener('submit', event => {
    const form = event.target.closest('[data-island-form]'); if (!form) return;
    if (form.hasAttribute('data-island-change') && !form.querySelector('textarea')?.value.trim()) { event.preventDefault(); event.stopImmediatePropagation(); form.querySelector('textarea')?.focus(); return; }
    // The answer handler reads this form after this listener, so the check replaces it only on the next turn.
    setTimeout(() => { delete state.drafts[state.change]; state.change = ''; state.open = false; state.hover = false; state.done = Date.now(); state.sig = ''; syncIsland(); });
    setTimeout(() => { state.done = 0; state.sig = ''; syncIsland(); }, 1200);
  });
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    // Esc closes the big picture first (the viewer does that itself); only the next Esc folds the island.
    if (document.getElementById('img-viewer')?.open) return;
    if (document.getElementById('wk-pop')) { closeWorking(); return; }
    if (state.open) fold();
  });
  // Any press outside folds it: caught on the way down, so a panel that stops its own clicks cannot keep the island open.
  document.addEventListener('pointerdown', event => {
    if (state.open && !island.contains(event.target) && !event.target.closest?.('#img-viewer')) fold();
    if (document.getElementById('wk-pop') && !event.target.closest('#wk-pop, .win-working')) closeWorking();
  }, true);
  // A press inside a frame (a page or file preview) never reaches this page; the frame taking focus is the sign of it.
  addEventListener('blur', () => setTimeout(() => { if (state.open && document.activeElement?.tagName === 'IFRAME') fold(); }));
  // The working count in the window bar is a button that opens the list, instead of jumping to Rex Agent's chat.
  document.addEventListener('click', event => {
    const pill = event.target.closest('.win-working');
    if (pill) { event.preventDefault(); event.stopImmediatePropagation(); if (document.getElementById('wk-pop')) closeWorking(); else openWorking(pill); return; }
    if (event.target.closest('#wk-pop [data-open]')) setTimeout(closeWorking);
  }, true);
  // The speaker's wave follows the voice: checked a few times a second only while reading aloud is on.
  setInterval(() => { if (aloudHere(ctx)) syncIsland(); }, 400);
}
