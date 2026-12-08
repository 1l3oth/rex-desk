import { t } from '../../../public/i18n.js';
import { esc } from '../../../public/html.js';
// Per kind: [hue, size, mass]
const KINDS = { you: [212, 24, 7], agent: [268, 15, 3.6], project: [158, 9.5, 2.6], brain: [38, 13, 5], branch: [200, 8.5, 2.2], fact: [200, 4, 1], lesson: [268, 4, 1], note: [226, 2.3, 0.8] };
const NAMED = new Set(['you', 'agent', 'project', 'brain', 'branch']);
const BRANCH_HUE = { explain: 190, personality: 320, likes: 150, dislikes: 2, works: 48, about: 222 };
const LABELS = { you: t('You'), agent: t('Agent'), project: t('Project'), brain: t('Second brain'), branch: t('About you'), fact: t('What agents know'), lesson: t('Lesson'), note: t('Note') };
let live: any = null;
const FOCUS_NOTES = 70;
const style = () => { try { const saved = localStorage.getItem('rex-knowledge-style'); return ['tree', 'focus', 'all'].includes(saved as any) ? saved : 'tree'; } catch { return 'tree'; } };
const TREE_NOTES = 200;

function mount(host: any) {
  if (live?.host === host) return;
  live?.stop();
  host.innerHTML = `<canvas class="kg-canvas" aria-label="${t`Knowledge graph`}"></canvas>
    <div class="kg-top"><div class="kg-search"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><input type="search" placeholder="${t`Find in your knowledge`}" aria-label="${t`Find in your knowledge`}"></div><div class="kg-style" role="tablist" aria-label="${t`How much to show`}"><button type="button" role="tab" data-kg-style="tree">${t`Tree`}</button><button type="button" role="tab" data-kg-style="focus">${t`Drift`}</button><button type="button" role="tab" data-kg-style="all">${t`Everything`}</button></div><span class="kg-count" role="status">${t`Reading your knowledge…`}</span><span class="kg-grow"></span></div>
    <div class="kg-legend"></div><aside class="kg-card" hidden></aside><div class="kg-hint">${t`Drag the space to move · scroll to zoom · click a light to read it`}</div>`;
  const canvas = host.querySelector('canvas'), context = canvas.getContext('2d'), card = host.querySelector('.kg-card'), count = host.querySelector('.kg-count');
  const state = { host, nodes: [] as any[], links: [] as any[], positions: new Float32Array(0), shown: new Float32Array(0), near: [], view: { x: 0, y: 0, k: 0.9 }, target: { x: 0, y: 0, k: 0.9 }, hover: -1, picked: -1, drag: null, match: null, born: performance.now(), alive: true };
  const mode = style(), tree = mode === 'tree';
  const worker = tree ? { postMessage() {}, terminate() {} } : new Worker('../../../public/graph-worker.js');
  (worker as any).onmessage = ({ data }: any) => { state.positions = data; if (state.shown.length !== data.length) state.shown = Float32Array.from(data); };
  const hueOf = (node: any) => node.kind === 'branch' || node.kind === 'fact' ? (BRANCH_HUE as any)[node.group] ?? 200 : (KINDS as any)[node.kind]?.[0] ?? 210;
  const sizeOf = (node: any) => ((KINDS as any)[node.kind]?.[1] ?? 4) + (node.kind === 'note' ? Math.min(5, Math.sqrt(node.degree || 0) * 0.55) : Math.min(5, Math.sqrt(node.degree || 0) * 0.5));
  const face = new Image(); face.src = '/api/profile/photo'; face.onerror = () => { (face as any).failed = true; };
  const initials = (label: any) => label.replace(/[_-]+/g, ' ').split(/\s+/).filter(Boolean).slice(0, 2).map((word: any) => word[0].toUpperCase()).join('');

  for (const button of host.querySelectorAll('[data-kg-style]')) { const on = button.dataset.kgStyle === mode; button.classList.toggle('on', on); button.setAttribute('aria-selected', String(on)); }
  fetch('/api/knowledge', { headers: { 'x-rex-desk': '1' } }).then(reply => reply.json()).then(graph => {
    if (!state.alive) return;
    const everything = graph.nodes.length;
    if (mode !== 'all') {
      const degree = new Map(); for (const [from, to] of graph.links) { degree.set(from, (degree.get(from) || 0) + 1); degree.set(to, (degree.get(to) || 0) + 1); }
      const keep = new Set(graph.nodes.filter((node: any) => node.kind === 'note').sort((a: any, b: any) => (degree.get(b.id) || 0) - (degree.get(a.id) || 0)).slice(0, tree ? TREE_NOTES : FOCUS_NOTES).map((node: any) => node.id));
      graph.nodes = graph.nodes.filter((node: any) => node.kind !== 'note' || keep.has(node.id));
      const ids = new Set(graph.nodes.map((node: any) => node.id)); graph.links = graph.links.filter(([from, to]: any) => ids.has(from) && ids.has(to));
      const linked = new Set(graph.links.flat()); for (const id of keep) if (!linked.has(id)) graph.links.push(['brain', id]);
    }
    const index = new Map(graph.nodes.map((node: any, position: any) => [node.id, position]));
    state.nodes = graph.nodes.map((node: any) => ({ ...node, degree: 0 }));
    const pairs = [];
    for (const [from, to] of graph.links) { const a = index.get(from), b = index.get(to); if (a === undefined || b === undefined || a === b) continue; pairs.push(a, b); (state.nodes[(a as any)] as any).degree++; (state.nodes[(b as any)] as any).degree++; }
    state.links = (Uint32Array.from(pairs) as any);
    state.near = (state.nodes.map(() => []) as any);
    for (let k = 0; k < pairs.length; k += 2) { (state.near[(pairs[k] as any)] as any).push(pairs[k + 1]); (state.near[(pairs[k + 1] as any)] as any).push(pairs[k]); }
    for (const node of state.nodes) { (node as any).hue = hueOf(node); (node as any).size = sizeOf(node); }
    const hubs = new Set(state.nodes.map((node, position) => [node, position]).filter(([node]) => (node as any).kind === 'note').sort((a, b) => (b[0] as any).degree - (a[0] as any).degree).slice(0, 12).map(([, position]) => position));
    state.nodes.forEach((node, position) => { (node as any).named = NAMED.has((node as any).kind) || hubs.has(position); });
    (state as any).order = state.nodes.map((_, position) => position).sort((a, b) => (state.nodes[b] as any).size - (state.nodes[a] as any).size);
    const mass = Float32Array.from(state.nodes, node => (KINDS as any)[(node as any).kind]?.[2] ?? 1);
    if (tree) plant(); else worker.postMessage({ type: 'start', count: state.nodes.length, links: state.links, mass });
    const kinds = [...new Set(state.nodes.map(node => (node as any).kind))].filter(kind => kind !== 'fact' && kind !== 'lesson');
    host.querySelector('.kg-legend').innerHTML = kinds.map(kind => `<span><i data-h="${(KINDS as any)[kind][0]}"></i>${(LABELS as any)[kind]}</span>`).join(''); tint(host.querySelector('.kg-legend'));
    count.textContent = mode !== 'all' ? t`${state.nodes.length.toLocaleString()} of ${everything.toLocaleString()} lights` : t`${state.nodes.length.toLocaleString()} lights, ${(pairs.length / 2).toLocaleString()} links`;
  }).catch(error => { count.textContent = t`The graph could not load: ${error.message}`; });

  let width = 0, height = 0, ratio = 1;
  const resize = () => { ratio = Math.min(2, devicePixelRatio || 1); width = host.clientWidth; height = host.clientHeight; canvas.width = Math.round(width * ratio); canvas.height = Math.round(height * ratio); };
  const watcher = new ResizeObserver(resize); watcher.observe(host); resize();
  const toWorld = (px: any, py: any) => [(px - width / 2) / state.view.k - state.view.x, (py - height / 2) / state.view.k - state.view.y];
  function plant() {
    const total = state.nodes.length, parent = new Int32Array(total).fill(-1), depth = new Int32Array(total).fill(-1), kids: number[][] = state.nodes.map(() => []), order = [];
    const root = Math.max(0, state.nodes.findIndex(node => (node as any).kind === 'you')); depth[root] = 0; order.push(root);
    const hang = (child: any, from: any) => { depth[child] = depth[from] + 1; parent[child] = from; kids[from].push(child as any); order.push(child); };
    const isNote = (i: any) => (state.nodes[i] as any).kind === 'note', trunk = state.nodes.findIndex(node => (node as any).kind === 'brain'), stem = trunk >= 0 ? trunk : root;
    for (let at = 0; at < order.length; at++) { const from = order[at]; for (const to of [...state.near[from]].sort((a, b) => (state.nodes[b] as any).size - (state.nodes[a] as any).size)) if (depth[to] < 0 && !isNote(to)) hang(to, from); }
    const notes = state.nodes.map((_, position) => position).filter(isNote).sort((a, b) => (state.nodes[b] as any).degree - (state.nodes[a] as any).degree);
    const topics = notes.slice(0, Math.min(16, Math.max(4, Math.round(notes.length / 16))));
    for (const topic of topics) hang(topic, stem);
    const isTopic = new Set(topics);
    for (const note of notes) {
      if (depth[note] >= 0) continue;
      const project = (state.near[note] as any).find((other: any) => (state.nodes[other] as any).kind === 'project');
      const topic = (state.near[note] as any).filter((other: any) => isTopic.has(other)).sort((a: any, b: any) => (state.nodes[b] as any).degree - (state.nodes[a] as any).degree)[0];
      hang(note, project ?? topic ?? topics.slice().sort((a, b) => kids[a].length - kids[b].length)[0] ?? stem);
    }
    for (let i = 0; i < total; i++) if (depth[i] < 0) hang(i, root);
    order.sort((a, b) => depth[a] - depth[b]);
    // A branch's share of the circle grows with what it carries, but slowly, so one huge branch does not squeeze the rest.
    const leaves = new Float32Array(total); for (let at = order.length - 1; at >= 0; at--) { const i = order[at]; leaves[i] = (kids[i].length ? Math.pow(kids[i].reduce((sum, kid) => sum + leaves[kid], 0), 0.82) : 1) + ((state.nodes[i] as any).size >= 8 ? 2.5 : 0); }
    const perRing: any = []; for (const i of order) perRing[depth[i]] = (perRing[depth[i]] || 0) + 1;
    const from = new Float32Array(total), to = new Float32Array(total); to[root] = 6.2832;
    const brainShare = trunk >= 0 && kids[root].includes(trunk as any) ? 0.4 : 0, evenRoot = (kid: any) => kid === trunk ? brainShare * (kids[root].length - 1) / (1 - brainShare || 1) : 1;
    for (const i of order) { const weigh = (kid: any) => i === root ? evenRoot(kid) : leaves[kid], whole = kids[i].reduce((sum, kid) => sum + weigh(kid), 0); let start = from[i]; for (const kid of kids[i]) { const share = (to[i] - from[i]) * weigh(kid) / whole; from[kid] = start; to[kid] = start + share; start += share; } }
    const ring = [0];
    for (let d = 1; d < perRing.length; d++) { let need = d === 1 ? Math.max(170, kids[root].length * 46 / (6.2832 * (1 - brainShare))) : ring[d - 1] + 150; for (const i of order) if (depth[i] === d - 1 && kids[i].length > 1) need = Math.max(need, Math.min(ring[d - 1] + 230, kids[i].reduce((sum, kid) => sum + (state.nodes[kid] as any).size * 2 + 9, 0) / Math.max(0.05, to[i] - from[i]))); ring[d] = need; }
    const final = new Float32Array(total * 2);
    for (const i of order) { const middle = (from[i] + to[i]) / 2 - 1.5708; final[i * 2] = Math.cos(middle) * ring[depth[i]]; final[i * 2 + 1] = Math.sin(middle) * ring[depth[i]]; }
    const edges = []; for (const i of order) if (parent[i] >= 0) edges.push(parent[i], i);
    state.links = (Uint32Array.from(edges) as any);
    Object.assign(state, { tree: { parent, depth, order, final, last: perRing.length - 1 }, appear: new Float32Array(total), positions: new Float32Array(total * 2), shown: new Float32Array(total * 2), born: performance.now() });
  }
  function growTree(now: any) {
    const { parent, depth, order, final, last } = (state as any).tree, seconds = (now - state.born) / 1000, wait = Math.min(0.26, 2.4 / Math.max(1, last));
    if ((state as any).tree.done) return;
    for (const i of order) {
      const p = parent[i]; if (p < 0) { (state as any).appear[i] = Math.min(1, seconds / 0.4); continue; }
      const t = Math.min(1, Math.max(0, (seconds - 0.25 - (depth[i] - 1) * wait) / 0.7)), eased = 1 - Math.pow(1 - t, 3);
      (state as any).appear[i] = eased;
      state.positions[i * 2] = state.positions[p * 2] + (final[i * 2] - final[p * 2]) * eased; state.positions[i * 2 + 1] = state.positions[p * 2 + 1] + (final[i * 2 + 1] - final[p * 2 + 1]) * eased;
    }
    state.shown.set(state.positions);
    if (seconds > 0.25 + last * wait + 0.8) (state as any).tree.done = true;
  }
  // Colours are set from script: the page's safety rules do not allow style written into the markup.
  function tint(scope: any) { for (const element of scope.querySelectorAll('[data-h]')) element.style.setProperty('--h', element.dataset.h); }
  function fit() {
    if ((state as any).touched || !state.nodes.length) return;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    const where = (state as any).tree ? (state as any).tree.final : state.positions;
    for (let i = 0; i < state.nodes.length; i++) { const x = where[i * 2], y = where[i * 2 + 1]; if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; }
    if (!Number.isFinite(minX)) return;
    state.target = { k: Math.min(1.6, Math.max(0.1, Math.min(width / (maxX - minX + 160), height / (maxY - minY + 160)))), x: -(minX + maxX) / 2, y: -(minY + maxY) / 2 };
  }
  const fitting = setInterval(fit, 300); setTimeout(() => clearInterval(fitting), 9000);
  function nodeAt(px: any, py: any) {
    const [wx, wy] = toWorld(px, py); let best = -1, bestDistance = Infinity;
    for (let i = 0; i < state.nodes.length; i++) {
      const dx = state.shown[i * 2] - wx, dy = state.shown[i * 2 + 1] - wy, reach = (state.nodes[i] as any).size * Math.pow(state.view.k, -0.5) + 6 / state.view.k, distance = dx * dx + dy * dy;
      if (distance < reach * reach && distance < bestDistance) { best = i; bestDistance = distance; }
    }
    return best;
  }

  function draw(now: any) {
    if (!state.alive || !host.isConnected) { stop(); return; }
    requestAnimationFrame(draw);
    if (state.shown.length < state.nodes.length * 2 || state.positions.length !== state.shown.length) return;
    const { nodes, shown, positions, view, target } = state, dark = document.documentElement.dataset.theme === 'dark';
    if ((state as any).tree) growTree(now); else for (let i = 0; i < positions.length; i++) shown[i] += (positions[i] - shown[i]) * 0.22;
    view.x += (target.x - view.x) * 0.16; view.y += (target.y - view.y) * 0.16; view.k += (target.k - view.k) * 0.16;
    context.setTransform(ratio, 0, 0, ratio, 0, 0); context.clearRect(0, 0, width, height);
    context.translate(width / 2, height / 2); context.scale(view.k, view.k); context.translate(view.x, view.y);
    const focus = state.hover >= 0 ? state.hover : state.picked, friends = focus >= 0 ? new Set([focus, ...state.near[focus]]) : null, grow = (state as any).tree ? 1 : Math.min(1, (now - state.born) / 900), seen = (state as any).appear;
    const dim = (i: any) => friends ? (friends.has(i) ? 1 : 0.12) : state.match ? ((state.match as any).has(i) ? 1 : 0.1) : 1;
    context.lineWidth = 1 / view.k;
    context.strokeStyle = dark ? `rgba(190,205,255,${(state as any).tree ? 0.2 : 0.11})` : `rgba(40,60,110,${(state as any).tree ? 0.22 : 0.13})`; context.beginPath();
    for (let k = 0; k < state.links.length; k += 2) { const a = state.links[k], b = state.links[k + 1]; if (friends && (a === focus || b === focus)) continue; context.moveTo(shown[a * 2], shown[a * 2 + 1]); context.lineTo(shown[b * 2], shown[b * 2 + 1]); }
    context.globalAlpha = friends || state.match ? 0.35 : 1; context.stroke(); context.globalAlpha = 1;
    if (friends) {
      context.lineWidth = 1.6 / view.k; context.strokeStyle = `hsla(${(nodes[focus] as any).hue},90%,${dark ? 72 : 48}%,.75)`; context.beginPath();
      for (const other of (state.near[focus] as any)) { context.moveTo(shown[focus * 2], shown[focus * 2 + 1]); context.lineTo(shown[other * 2], shown[other * 2 + 1]); }
      context.stroke();
      const travel = (now / 1400) % 1; context.fillStyle = dark ? '#fff' : `hsl(${(nodes[focus] as any).hue},90%,40%)`;
      for (const other of (state.near[focus] as any).slice(0, 60)) { const sx = shown[focus * 2] + (shown[other * 2] - shown[focus * 2]) * travel, sy = shown[focus * 2 + 1] + (shown[other * 2 + 1] - shown[focus * 2 + 1]) * travel; context.beginPath(); context.arc(sx, sy, 1.6 / view.k, 0, 6.2832); context.fill(); }
    }
    // Lights: a soft halo, a glass body, and a small highlight. They grow slower than the zoom, so coming closer
    // spreads them apart instead of blowing them up.
    const zoomed = Math.pow(view.k, -0.5);
    const left = -view.x - width / 2 / view.k - 40, right = -view.x + width / 2 / view.k + 40, top = -view.y - height / 2 / view.k - 40, bottom = -view.y + height / 2 / view.k + 40;
    // The vault's notes are by far the most: all of one brightness are drawn as a single shape, not one by one.
    for (const bright of [true, false]) {
      context.beginPath(); let any = false;
      for (let i = 0; i < nodes.length; i++) {
        const node = nodes[i]; if ((node as any).kind !== 'note' || i === focus || (dim(i) === 1) !== bright) continue;
        const x = shown[i * 2], y = shown[i * 2 + 1]; if (x < left || x > right || y < top || y > bottom) continue;
        const radius = (node as any).size * zoomed * grow * (seen ? seen[i] : 1); if (radius < 0.05) continue; context.moveTo(x + radius, y); context.arc(x, y, radius, 0, 6.2832); any = true;
      }
      if (!any) continue;
      context.globalAlpha = bright ? 1 : 0.12; context.fillStyle = `hsla(226,${dark ? 38 : 34}%,${dark ? 74 : 46}%,${dark ? 0.62 : 0.7})`; context.fill();
    }
    context.globalAlpha = 1;
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i], x = shown[i * 2], y = shown[i * 2 + 1];
      if ((node as any).kind === 'note' && i !== focus) continue;
      if (x < left || x > right || y < top || y > bottom) continue;
      const big = (node as any).size >= 8, pulse = big ? 1 + Math.sin(now / 900 + i) * 0.04 : 1, radius = (node as any).size * zoomed * pulse * grow * (seen ? seen[i] : 1) * (i === focus ? 1.25 : 1), alpha = dim(i);
      if (radius < 0.05) continue;
      context.globalAlpha = alpha;
      if (big || i === focus) { const halo = context.createRadialGradient(x, y, radius * 0.6, x, y, radius * 2.6); halo.addColorStop(0, `hsla(${(node as any).hue},95%,62%,${dark ? 0.42 : 0.3})`); halo.addColorStop(1, `hsla(${(node as any).hue},95%,62%,0)`); context.fillStyle = halo; context.beginPath(); context.arc(x, y, radius * 2.6, 0, 6.2832); context.fill(); }
      const note = (node as any).kind === 'note';
      context.fillStyle = note ? `hsla(${(node as any).hue},${dark ? 38 : 34}%,${dark ? 74 : 46}%,${dark ? 0.62 : 0.7})` : `hsl(${(node as any).hue},${big ? 82 : 70}%,${dark ? (big ? 62 : 66) : (big ? 50 : 54)}%)`;
      context.beginPath(); context.arc(x, y, radius, 0, 6.2832); context.fill();
      if ((node as any).kind === 'you' && face.complete && face.naturalWidth && !(face as any).failed) {
        context.save(); context.beginPath(); context.arc(x, y, Math.max(0.1, radius - 1.5), 0, 6.2832); context.clip(); const side = Math.max(0.2, (radius - 1.5) * 2), crop = Math.min(face.naturalWidth, face.naturalHeight);
        context.drawImage(face, (face.naturalWidth - crop) / 2, (face.naturalHeight - crop) / 2, crop, crop, x - side / 2, y - side / 2, side, side); context.restore();
        context.lineWidth = 1.5; context.strokeStyle = `hsla(${(node as any).hue},95%,72%,.95)`; context.beginPath(); context.arc(x, y, radius, 0, 6.2832); context.stroke();
      } else if ((node as any).kind === 'agent' || (node as any).kind === 'you') {
        context.fillStyle = 'rgba(255,255,255,.96)'; context.font = `700 ${radius * 0.82}px "Segoe UI Variable Text","Segoe UI",system-ui,sans-serif`; context.textAlign = 'center'; context.textBaseline = 'middle'; context.fillText(initials((node as any).label), x, y + radius * 0.04);
      } else if (!note && radius * view.k > 5) { context.fillStyle = 'rgba(255,255,255,.45)'; context.beginPath(); context.arc(x - radius * 0.3, y - radius * 0.34, radius * 0.3, 0, 6.2832); context.fill(); }
    }
    context.textAlign = 'center'; context.textBaseline = 'top';
    // The biggest lights are named first; a name that would land on another one is left out, and at most 140 are drawn.
    const taken = new Set(); let written = 0;
    for (const i of (state as any).order || []) {
      if (written >= 140) break;
      const node = nodes[i], x = shown[i * 2], y = shown[i * 2 + 1];
      if (x < left || x > right || y < top || y > bottom) continue;
      const near = friends?.has(i) || (state.match as any)?.has(i), fade = (node as any).named || near ? 1 : Math.min(1, Math.max(0, (view.k - 1.5) / 0.7));
      if (fade <= 0.02 || (seen && seen[i] < 0.95) || (state.match && !(state.match as any).has(i) && !friends?.has(i))) continue;
      const sx = (x + view.x) * view.k, sy = (y + view.y + (node as any).size * zoomed * 1.25) * view.k + 3, cell = `${Math.round(sx / 110)}:${Math.round(sy / 20)}`;
      if (taken.has(cell) && i !== focus) continue; taken.add(cell); written++;
      const size = ((node as any).named && (node as any).kind !== 'note' ? 12.5 : 11) / view.k;
      context.globalAlpha = fade * dim(i); context.font = `${(node as any).named ? 600 : 500} ${size}px "Segoe UI Variable Text","Segoe UI",system-ui,sans-serif`;
      context.fillStyle = dark ? 'rgba(236,240,250,.94)' : 'rgba(22,28,44,.92)';
      context.fillText((node as any).label.length > 30 ? `${(node as any).label.slice(0, 29)}…` : (node as any).label, x, y + (node as any).size * zoomed * 1.25 + 3 / view.k);
    }
    context.globalAlpha = 1;
  }
  requestAnimationFrame(draw);

  function show(index: any) {
    state.picked = index;
    if (index < 0) { card.hidden = true; return; }
    const node = state.nodes[index], friends = (state.near[index] as any).map((other: any) => state.nodes[other]).sort((a: any, b: any) => b.size - a.size).slice(0, 8);
    (state as any).touched = true;
    card.innerHTML = `<button type="button" class="kg-x" aria-label="${t`Close`}">×</button><span class="kg-kind" data-h="${(node as any).hue}">${esc((LABELS as any)[(node as any).kind] || (node as any).kind)}</span><h3>${esc((node as any).kind === 'fact' || (node as any).kind === 'lesson' ? (node as any).text : (node as any).label)}</h3>
      ${(node as any).text && (node as any).kind !== 'fact' && (node as any).kind !== 'lesson' ? `<p>${esc((node as any).text)}</p>` : ''}
      ${friends.length ? `<h4>${t`Linked to`}</h4><div class="kg-links">${friends.map((friend: any) => `<button type="button" data-kg-go="${state.nodes.indexOf(friend as any)}"><i data-h="${friend.hue}"></i>${esc(friend.label)}</button>`).join('')}</div>` : ''}
      ${(node as any).file ? `<button type="button" class="btn small" data-file-open="${esc((node as any).file)}">${t`Open the note`}</button>` : ''}`;
    tint(card); card.hidden = false;
    state.target = { x: -state.shown[index * 2], y: -state.shown[index * 2 + 1], k: Math.max(state.view.k, 2.2) };
  }

  const point = (event: any) => { const box = canvas.getBoundingClientRect(); return [event.clientX - box.left, event.clientY - box.top]; };
  const fingers = new Map();
  const pinchStart = () => { const [a, b] = [...fingers.values()], mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2, [wx, wy] = toWorld(mx, my); (state as any).pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, k: state.target.k, wx, wy }; state.drag = null; };
  canvas.addEventListener('pointerdown', (event: any) => {
    // A gesture's first contact means no other finger is down; stale entries were presses that never reported lifting and broke clicks.
    if (event.isPrimary) { fingers.clear(); (state as any).pinch = null; (state as any).lifted = false; }
    const [px, py] = point(event); fingers.set(event.pointerId, [px, py]); (state as any).touched = true;
    try { canvas.setPointerCapture(event.pointerId); } catch { /* the pointer is already gone: nothing to follow */ }
    if (fingers.size === 2) { pinchStart(); return; }
    if (fingers.size > 2) return;
    const index = nodeAt(px, py); state.drag = ({ index, px, py, moved: false, x: state.target.x, y: state.target.y } as any);
  });
  canvas.addEventListener('pointermove', (event: any) => {
    if (!fingers.has(event.pointerId) || fingers.size < 2 || !(state as any).pinch) return;
    fingers.set(event.pointerId, point(event));
    const [a, b] = [...fingers.values()], pinch = (state as any).pinch, px = (a[0] + b[0]) / 2, py = (a[1] + b[1]) / 2;
    const k = Math.min(6, Math.max(0.12, pinch.k * (Math.hypot(a[0] - b[0], a[1] - b[1]) || 1) / pinch.d));
    state.target = { k, x: (px - width / 2) / k - pinch.wx, y: (py - height / 2) / k - pinch.wy }; state.view = { ...state.target };
  });
  const lift = (event: any) => { fingers.delete(event.pointerId); if (fingers.size < 2 && (state as any).pinch) { (state as any).pinch = null; state.drag = null; (state as any).lifted = true; } };
  canvas.addEventListener('pointermove', (event: any) => {
    if ((state as any).pinch) return;
    const [px, py] = point(event), drag = state.drag;
    if (!drag) { const over = nodeAt(px, py); if (over !== state.hover) { state.hover = over; canvas.style.cursor = over >= 0 ? 'pointer' : 'grab'; } return; }
    if (Math.abs(px - (drag as any).px) + Math.abs(py - (drag as any).py) > 4) (drag as any).moved = true;
    if (!(drag as any).moved) return;
    if ((drag as any).index >= 0 && !(state as any).tree) { const [wx, wy] = toWorld(px, py); worker.postMessage({ type: 'drag', index: (drag as any).index, x: wx, y: wy }); }
    else { state.target.x = state.view.x = (drag as any).x + (px - (drag as any).px) / state.view.k; state.target.y = state.view.y = (drag as any).y + (py - (drag as any).py) / state.view.k; }
  });
  canvas.addEventListener('pointercancel', lift);
  canvas.addEventListener('lostpointercapture', lift);
  canvas.addEventListener('pointerup', (event: any) => { const pinched = (state as any).lifted || (state as any).pinch; lift(event); if (pinched) { if (!fingers.size) (state as any).lifted = false; return; } const drag = state.drag; state.drag = null; if (!drag) return; if ((drag as any).index >= 0 && (drag as any).moved) worker.postMessage({ type: 'drop', index: (drag as any).index }); else if (!(drag as any).moved) show((drag as any).index); });
  canvas.addEventListener('pointerleave', () => { state.hover = -1; });
  canvas.addEventListener('wheel', (event: any) => {
    event.preventDefault(); (state as any).touched = true;
    const [px, py] = point(event), [wx, wy] = toWorld(px, py), k = Math.min(6, Math.max(0.12, state.target.k * Math.exp(-event.deltaY * 0.0016)));
    state.target = { k, x: (px - width / 2) / k - wx, y: (py - height / 2) / k - wy };
  }, { passive: false });
  host.addEventListener('click', (event: any) => {
    const go = event.target.closest('[data-kg-go]'); if (go) { show(Number(go.dataset.kgGo)); return; }
    if (event.target.closest('.kg-x')) show(-1);
    const pick = event.target.closest('[data-kg-style]');
    if (pick && pick.dataset.kgStyle !== mode) { try { localStorage.setItem('rex-knowledge-style', pick.dataset.kgStyle); } catch {} stop(); host.replaceChildren(); mount(host); }
  });
  host.querySelector('input').addEventListener('input', (event: any) => {
    const words = event.target.value.trim().toLowerCase();
    (state as any).touched = true;
    if (!words) { state.match = null; return; }
    const found = new Set(); state.nodes.forEach((node, index) => { if (`${(node as any).label} ${(node as any).text || ''}`.toLowerCase().includes(words)) found.add(index); });
    state.match = (found as any);
    if (found.size) { let sx = 0, sy = 0; for (const index of found) { sx += state.shown[(index as any) * 2]; sy += state.shown[(index as any) * 2 + 1]; } state.target = { x: -sx / found.size, y: -sy / found.size, k: found.size === 1 ? 1.8 : state.target.k }; }
  });

  function stop() { if (!state.alive) return; state.alive = false; clearInterval(fitting); worker.postMessage({ type: 'stop' }); worker.terminate(); watcher.disconnect(); if (live === state) live = null; }
  (state as any).stop = stop; live = state;
}

const look: any = () => { const host = document.getElementById('kg'); if (host && !host.querySelector('canvas')) mount(host); else if (!host && live) live.stop(); };
let lookQueued = false;
new MutationObserver(() => { if (lookQueued) return; lookQueued = true; requestAnimationFrame(() => { lookQueued = false; look(); }); }).observe(document.body, { childList: true, subtree: true });
look();
