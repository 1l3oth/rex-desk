import { t } from './i18n.js';
import { readAloudOn, toggleReadAloud, speakingNow, stopSpeaking } from '/chat-speak.js';
import { openImage } from '/chat-viewer.js';
import { renderTrack } from '/chat-playbook.js';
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
const state = { open: false, userOpen: false, showProg: false, hover: false, index: 0, seen: null, sig: '', done: 0, change: '', drafts: {} };
let ctxRef = null, island = null, bud = null, leaving = 0;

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

// Live task progress: one row per task an agent is working now, newest change first (the server already sorts and drops it
// when the switch is off). It shows only when nothing needs the person; an ask always wins over progress.
const progress = ctx => ctx.ui.snap.progress || [];
// The agent working a task, for its avatar and name.
function progWho(ctx, entry) {
  const agents = ctx.ui.snap.specialists || [];
  if (entry.agentId === 'main') return { name: t('Rex Agent'), agent: agents.find(agent => agent.id === 'main') || null };
  const agent = agents.find(agent => agent.id === entry.agentId) || null;
  return { name: agent?.name || t('Agent'), agent };
}
// The quiet activity line: the verb (its own words, Khmer where the app knows it) and how long it has run. No line when the AI
// sends no activity. Rounded to whole minutes, so the island refreshes this line at most once a minute, not every second.
const progMinutes = entry => entry.activity?.at ? Math.max(0, Math.round((Date.now() - Date.parse(entry.activity.at)) / 60000)) : 0;
function progActivityText(entry) {
  if (!entry.activity?.verb) return '';
  const verb = t(entry.activity.verb), mins = progMinutes(entry);
  return mins >= 1 ? `${verb} · ${t`${mins}m`}` : verb;
}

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

// The small pill while a playbook task runs: the agent's avatar, the current step name and one dot per step (CSS shows only
// the current step's name beside the dots). The row that changed last leads; "+N" counts the rest. No sentence, no piece count.
function progPill(ctx, prog) {
  const entry = prog[0], asker = progWho(ctx, entry);
  const avatar = ctx.avatar({ name: asker.name, agent: asker.agent, size: 'sm' });
  const track = renderTrack(entry.playbook, { stepId: entry.stepId, round: entry.round }, ctx.esc);
  const more = prog.length > 1 ? `<span class="isl-count" aria-label="${t`${prog.length - 1} more`}">+${prog.length - 1}</span>` : '';
  return `<div class="isl-pill isl-prog-pill">${avatar}<div class="isl-prog-mini">${track}</div>${more}${speaker(ctx)}</div>`;
}
// The open card: one compact row per task, with its title, the full track (step names, the owner on the current step), the
// quiet activity line and Open chat. Reuses the one track component; no second track, no ids or status keys shown.
function progCard(ctx, prog) {
  const { esc } = ctx;
  const rows = prog.map(entry => {
    const asker = progWho(ctx, entry), avatar = ctx.avatar({ name: asker.name, agent: asker.agent, size: 'sm' });
    const title = entry.title ? esc(entry.number ? `#${entry.number} ${entry.title}` : entry.title) : t('Untitled');
    const act = progActivityText(entry), activity = act ? `<span class="isl-prog-act">${esc(act)}</span>` : '';
    return `<div class="isl-prog-row"><div class="isl-prog-top">${avatar}<span class="isl-prog-title" title="${esc(entry.title || '')}">${title}</span><button type="button" class="isl-btn" data-prog-open="${esc(entry.agentId || '')}" data-prog-run="${esc(entry.runId || '')}">${t`Open chat`}</button></div><div class="isl-prog-full">${renderTrack(entry.playbook, { stepId: entry.stepId, round: entry.round }, esc)}</div>${activity}</div>`;
  }).join('');
  const voice = speaker(ctx);
  return `<div class="isl-body isl-prog">${rows}${voice ? `<div class="isl-prog-voice">${voice}</div>` : ''}<button type="button" class="isl-btn isl-prog-all" data-island-work>${t`All work`}</button></div>`;
}

function html(ctx, list, prog) {
  const { esc } = ctx;
  if (state.done) return `<div class="isl-done" role="status">${CHECK}<span>${t`Sent`}</span></div>`;
  // The open card shows the work instead of the ask only when the person opened it from the work's own small circle.
  if (!list.length || (state.open && state.showProg && prog.length)) {
    // Progress wins over the quiet voice pill; an ask (above) always wins over progress.
    if (prog.length) { state.shownId = ''; return state.open ? progCard(ctx, prog) : progPill(ctx, prog); }
    return `<div class="isl-pill only-voice">${speaker(ctx)}<span class="isl-label">${t`Reading replies aloud`}</span></div>`;
  }
  state.index = Math.min(state.index, list.length - 1);
  const item = list[state.index], asker = who(ctx, item), many = list.length > 1;
  state.shownId = item.id; // the ask drawn on screen, so a click opens exactly this one even if the list reorders meanwhile
  const avatar = ctx.avatar({ name: asker.name, agent: asker.agent, size: 'sm' });
  const pill = `<div class="isl-pill">${avatar}<span class="isl-label"><b>${esc(asker.name)}</b> ${t`needs you`}</span>${many ? `<span class="isl-count">${list.length}</span>` : `<span class="isl-count isl-one" aria-hidden="true">1</span>`}${speaker(ctx)}</div>`;
  const step = many ? `<span class="isl-step"><button type="button" class="isl-nav" data-island-step="-1" aria-label="${t`Previous`}" ${state.index ? '' : 'disabled'}>${CHEV(-1)}</button><span>${t`${state.index + 1} of ${list.length}`}</span><button type="button" class="isl-nav" data-island-step="1" aria-label="${t`Next`}" ${state.index < list.length - 1 ? '' : 'disabled'}>${CHEV(1)}</button></span>` : '';
  const body = `<div class="isl-body"><div class="isl-head">${avatar}<b class="isl-name">${esc(asker.name)}</b>${step}${speaker(ctx)}</div><p class="isl-q">${esc(plain(item.title))}</p>${shots(ctx, item)}${actions(ctx, item)}</div>`;
  return state.open ? body : pill;
}

// The three presentations of Apple's Live Activities, as far as a web page can draw them. Compact: one thing, drawn in one
// pill (on an iPhone with an island, on both sides of the camera). Minimal: more than one thing, so the island keeps the first
// and a small circle beside it holds the next (its agent, or a count of the rest). Expanded: a tap or a long press grows the
// card. Only phones draw the circle (CSS); the desktop keeps the count in the pill.
function minimal(ctx, list, prog) {
  const total = list.length + prog.length, show = !state.done && !state.open && total > 1;
  island.classList.toggle('multi', !state.done && total > 1);
  bud.hidden = !show; if (!show) return;
  const ask = list.length > 1, other = ask ? null : prog[list.length ? 0 : 1];
  const asker = total === 2 && other ? progWho(ctx, other) : null;
  const markup = asker ? ctx.avatar({ name: asker.name, agent: asker.agent, size: 'sm' }) : `<span>+${total - 1}</span>`;
  if (bud.dataset.html !== markup) { bud.dataset.html = markup; bud.innerHTML = markup; }
  bud.classList.toggle('asking', ask);
  bud.dataset.face = list.length && !ask ? 'progress' : '';
  bud.setAttribute('aria-label', t`${total - 1} more`);
}

// On an iPhone with a Dynamic Island the pill grows out of the camera's own shape and shrinks back into it before it goes.
const CUTOUT = { width: '126px', height: '37px' };
const growsFromCamera = () => document.documentElement.classList.contains('isl-island-phone') && !matchMedia('(prefers-reduced-motion: reduce)').matches;
function stayed() { clearTimeout(leaving); leaving = 0; island.classList.remove('leaving'); }
function gone() { stayed(); island.hidden = true; island.innerHTML = ''; state.drawn = null; }
function leave() {
  if (leaving) return;
  if (island.hidden || !growsFromCamera()) { gone(); return; }
  island.classList.remove('open', 'multi'); island.classList.add('leaving'); Object.assign(island.style, CUTOUT);
  leaving = setTimeout(gone, 420);
}

// Opens the card (a tap or a long press). From the small circle it opens what the circle holds.
function expand(face) {
  if (state.open || state.done || !(asks(ctxRef).length || progress(ctxRef).length)) return;
  state.showProg = face === 'progress'; state.hover = false; state.folded = false; state.userOpen = true; setOpen(true);
}

// Sizes the black shape to what it holds, so width and height spring between the pill and the open card.
function fit() {
  const inner = island.firstElementChild; if (!inner) return;
  island.style.width = `${Math.ceil(inner.offsetWidth)}px`; island.style.height = `${Math.ceil(inner.offsetHeight)}px`;
}
// Center the current step in each track, by scrolling only the track box so the current step is always on screen (never the page).
function centerCurrent() {
  for (const cur of island.querySelectorAll('.pbt-step.current')) {
    const box = cur.closest('.pbt-steps'); if (!box || box.scrollWidth <= box.clientWidth + 1) continue;
    const bb = box.getBoundingClientRect(), cb = cur.getBoundingClientRect();
    box.scrollLeft += (cb.left - bb.left) - (box.clientWidth - cb.width) / 2;
  }
}

export function syncIsland(ctx = ctxRef) {
  if (!ctx?.ui?.snap || !island) return;
  const list = asks(ctx), ids = list.map(item => item.id), prog = progress(ctx);
  // A new ask springs the island open on its own; the first look at the app only notes what was already waiting. Progress never
  // springs open by itself: it is passive, and an ask always takes priority over it.
  if (state.seen) { const fresh = ids.findIndex(id => !state.seen.has(id)); if (fresh >= 0) { state.showProg = false; state.open = true; state.folded = false; state.userOpen = false; state.index = fresh; } }
  // Every ask seen stays noted, so a refresh that briefly leaves one out never springs it open again after it was folded.
  state.seen = new Set([...(state.seen || []), ...ids]);
  // An ask that ends folds the island back to the pill, unless the person opened it on purpose: progress never holds the card
  // open by itself, so it no longer pops open when an ask clears.
  if (!list.length) { state.change = ''; if (!state.userOpen) state.open = false; }
  if (!prog.length && !list.length) state.open = false;
  if (!state.open || !prog.length) state.showProg = false;
  const show = Boolean(state.done || list.length || prog.length || aloudHere(ctx));
  // The progress part of the signature carries the rounded minute, not the raw time, so the activity line refreshes about once
  // a minute instead of every second.
  const working = Boolean(prog.length) && (!list.length || state.showProg);
  const progSig = !working ? prog.map(entry => `${entry.taskId}:${entry.agentId}`).join('|') : prog.map(entry => `${entry.taskId}:${entry.stepId}:${entry.round}:${entry.activity?.verb || ''}:${progMinutes(entry)}:${entry.changedAt}`).join('|');
  const sig = JSON.stringify([show, state.open, state.index, state.done, state.change, ids, list[state.index]?.title, (list[state.index]?.request?.pictures || []).map(picture => picture?.url).join(), progSig, aloudHere(ctx), speakingNow(), (ctx.ui.snap.specialists || []).map(agent => agent.id + agent.name).join()]);
  if (sig === state.sig) return;
  // While a change is typed, a refresh leaves the box alone. Checked before the drawing is noted, so the next change (a fold)
  // still draws: before, it was noted as drawn here, and the island stayed open after a click outside or Esc.
  if (state.open && island.contains(document.activeElement) && document.activeElement.tagName === 'TEXTAREA') return;
  state.sig = sig;
  if (!show) { bud.hidden = true; leave(); return; }
  const appears = island.hidden || Boolean(leaving);
  stayed(); island.hidden = false;
  island.classList.toggle('open', state.open && Boolean(list.length || prog.length) && !state.done);
  island.classList.toggle('progress', working && !state.done);
  island.classList.toggle('asking', Boolean(list.length) && !working && !state.done);
  minimal(ctx, list, prog);
  draw(`<div class="isl-inner">${html(ctx, list, prog)}</div>`);
  const grow = appears && growsFromCamera();
  if (grow) island.style.transition = 'none';
  fit(); centerCurrent();
  if (grow) { const { width, height } = island.style; Object.assign(island.style, CUTOUT); void island.offsetWidth; island.style.transition = ''; Object.assign(island.style, { width, height }); }
}

// An update touches only what changed, inside the island: the new drawing is compared with the last one and just those texts,
// attributes and parts are patched. A pill that turns into a card (or the other way) is drawn new, so it still fades in.
// It never reads, measures or writes anything outside the island, so an update cannot disturb someone typing.
function draw(markup) {
  const next = document.createElement('template'); next.innerHTML = markup;
  const view = `${island.classList.contains('open')}:${Boolean(state.done)}`;
  if (state.drawn && state.view === view && island.childElementCount) patch(island, state.drawn.content, next.content);
  else island.innerHTML = markup;
  state.drawn = next; state.view = view;
}
// Compared drawing to drawing, not with the screen, so what code added on screen later (a scroll place, a fallback) stays.
function patch(live, was, next) {
  const shown = [...live.childNodes], before = [...was.childNodes], after = [...next.childNodes];
  if (before.length !== after.length || shown.length !== before.length) { live.replaceChildren(...next.cloneNode(true).childNodes); return; }
  after.forEach((node, index) => {
    const old = before[index], here = shown[index];
    if (old.isEqualNode(node)) return;
    // Another ask is another form: it is drawn new, so a typed change never carries over to a different question.
    if (old.nodeName !== node.nodeName || here.nodeName !== node.nodeName || old.dataset?.interaction !== node.dataset?.interaction) { here.replaceWith(node.cloneNode(true)); return; }
    if (node.nodeType !== 1) { here.nodeValue = node.nodeValue; return; }
    for (const { name } of [...old.attributes]) if (!node.hasAttribute(name)) here.removeAttribute(name);
    for (const { name, value } of [...node.attributes]) if (old.getAttribute(name) !== value) here.setAttribute(name, value);
    patch(here, old, node);
  });
}

// Folding keeps an open Change box and its text for when it opens again; focus leaves the island so the fold draws.
function setOpen(open) {
  if (state.open === open) return;
  if (!open && island.contains(document.activeElement)) document.activeElement.blur();
  state.open = open; state.sig = ''; syncIsland();
}
// Folded on purpose (a press outside, Esc, Open): hover no longer opens it, only a click or a new ask.
const fold = () => { state.hover = false; state.folded = true; state.userOpen = false; state.showProg = false; setOpen(false); };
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
  pop.innerHTML = `<div class="wk-title">${t`Working now`}</div>${workingList(ctxRef)}<button type="button" class="wk-row wk-all" role="menuitem" data-open="work" data-id="">${t`See all work`}</button>`;
  document.body.append(pop);
  const box = button.getBoundingClientRect(), width = pop.offsetWidth;
  pop.style.top = `${Math.round(box.bottom + 6)}px`; pop.style.left = `${Math.round(Math.max(8, Math.min(innerWidth - width - 8, box.left + box.width / 2 - width / 2)))}px`;
  button.setAttribute('aria-expanded', 'true');
}

// A web page can never register in the real Dynamic Island (that takes a native Live Activity). It can only draw black around
// the camera, under the system's own clock and battery, while Rex Desk is on screen. That only looks right on
// an installed iPhone with an island (portrait, a top inset of 55 px or more). Every other phone keeps the pill at the very top
// too, in the status bar area: at a notch's lower edge (44 px or more), or, where the page has no status bar area at all
// (Android, an iPhone browser tab: under 20 px), as a slim tab on the top edge that stays clear of the header buttons. The
// place comes from the top inset alone (the --sat custom property, so a screenshot can set it) and is set by CSS: it floats,
// takes no row, and is only looked at again when the screen itself changes, never when the island updates. Another screen
// shape (the phone is turned) sizes the shape again.
function tagIslandPhone() {
  let sat = 0, around = false;
  try {
    sat = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--sat')) || 0;
    const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
    around = standalone && /iPhone/.test(navigator.userAgent) && matchMedia('(orientation: portrait)').matches && sat >= 55;
  } catch { /* an old browser: the slim tab */ }
  const root = document.documentElement.classList, was = root.value;
  for (const [name, on] of [['isl-island-phone', around], ['isl-notch', !around && sat >= 44], ['isl-slim', sat < 20]]) if (root.contains(name) !== on) root.toggle(name, on);
  if (root.value !== was && island && !island.hidden && !leaving) fit();
}

export function wireIsland(ctx) {
  ctxRef = ctx;
  tagIslandPhone(); requestAnimationFrame(tagIslandPhone);
  addEventListener('load', tagIslandPhone); addEventListener('resize', tagIslandPhone); addEventListener('orientationchange', tagIslandPhone);
  matchMedia('(display-mode: standalone)').addEventListener?.('change', tagIslandPhone);
  island = document.createElement('div'); island.id = 'island'; island.className = 'island'; island.hidden = true;
  island.setAttribute('role', 'region'); island.setAttribute('aria-label', t('Needs you')); island.setAttribute('aria-live', 'polite');
  // The island hangs from the top edge like a notch: a dock pinned to the edge holds it, and the dock's two small curves
  // (the notch's shoulders) follow the island's width as it springs open.
  const dock = document.createElement('div'); dock.className = 'island-dock'; dock.append(island);
  bud = document.createElement('button'); bud.type = 'button'; bud.className = 'isl-bud'; bud.hidden = true; dock.append(bud);
  document.body.append(dock);
  // When a phone keyboard pans the page, a fixed element can move with it: the dock alone is moved back to the top of what is seen.
  // Only on a touch screen: a desktop pinch zoom also changes the visual viewport and must leave the island where it is.
  const view = window.visualViewport, phone = matchMedia('(pointer: coarse)'), pin = () => { const down = phone.matches ? Math.max(0, Math.round(view.offsetTop)) : 0; dock.style.translate = down ? `0 ${down}px` : ''; };
  view?.addEventListener('scroll', pin); view?.addEventListener('resize', pin);
  // A long press grows the card, as on the real island. The lift that ends it does nothing more, so the focus stays put.
  let press = 0, held = false, from = null;
  const letPress = () => { clearTimeout(press); press = 0; };
  dock.addEventListener('pointerdown', event => {
    letPress(); held = false; from = { x: event.clientX, y: event.clientY };
    const face = event.target.closest('.isl-bud') ? bud.dataset.face : '';
    if (!state.open) press = setTimeout(() => { held = true; expand(face); }, 450);
  });
  dock.addEventListener('pointermove', event => { if (press && Math.hypot(event.clientX - from.x, event.clientY - from.y) > 10) letPress(); });
  for (const type of ['pointerup', 'pointercancel', 'pointerleave']) dock.addEventListener(type, letPress);
  dock.addEventListener('touchend', event => { if (held && event.cancelable) event.preventDefault(); }, { passive: false });
  dock.addEventListener('contextmenu', event => { if (!event.target.closest('textarea') && matchMedia('(pointer: coarse)').matches) event.preventDefault(); });
  dock.addEventListener('click', event => { if (held) { held = false; event.stopPropagation(); event.preventDefault(); } }, true);
  bud.addEventListener('click', () => expand(bud.dataset.face));
  // A tap on the island while the person types never takes the focus from their box, so the phone keyboard stays open. Only
  // a press on the island's own Change box moves it.
  dock.addEventListener('mousedown', event => { if (!event.target.closest('textarea') && !island.contains(document.activeElement) && document.activeElement?.matches?.('textarea,input,[contenteditable=true]')) event.preventDefault(); });
  // Hover opens it; leaving folds it again unless it was opened on purpose (a click, or a new ask).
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
    if (event.target.closest('[data-island-change-open]')) { state.change = asks(ctx)[state.index]?.id || ''; state.hover = false; state.sig = ''; syncIsland(); island.querySelector('textarea')?.focus(); return; }
    if (event.target.closest('[data-island-cancel]')) { delete state.drafts[state.change]; state.change = ''; state.sig = ''; syncIsland(); return; }
    if (event.target.closest('[data-island-work]')) { fold(); ctx.open('work'); return; }
    const go = event.target.closest('[data-island-open]');
    if (go) { openInNeedsYou(ctx, go.dataset.islandOpen); return; }
    // Open chat on a progress row: go to that agent's own chat for the task (not the raw work run) and fold the island.
    const progOpen = event.target.closest('[data-prog-open]');
    if (progOpen) { fold(); const agentId = progOpen.dataset.progOpen; if (agentId && ctx.openChatFor) ctx.openChatFor(agentId); else if (progOpen.dataset.progRun) ctx.open('run', progOpen.dataset.progRun); return; }
    if (!state.open && (asks(ctx).length || progress(ctx).length)) { expand(''); return; }
    // A click on the open ask card itself (its question, who asks, the space around) opens that exact ask in Needs you, by the id
    // drawn on screen, never nothing. On a progress card, a click on the space does nothing (Open chat is the action).
    if (state.open && !state.done && !state.showProg && asks(ctx).length && state.shownId && !event.target.closest('button,a,input,textarea,select,label')) { openInNeedsYou(ctx, state.shownId); return; }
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
    if (state.open && !dock.contains(event.target) && !event.target.closest?.('#img-viewer')) fold();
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
