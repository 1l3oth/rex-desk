// Runs first in the locked frame of a widget an agent made: src/widget-page.js puts it in front of the agent's own page, and a frame
// of ours around it, so Rex Desk is two windows up.
// It takes live data from Rex Desk, hands orders over, says when something went wrong, and closes the few ways to the
// outside that a browser leaves open in a page without a network (test/widget-locked-browser.test.js tries them all).
(() => {
  const root = document.documentElement, desk = window.parent.parent, own = Number(root.dataset.from) || 0, TROUBLES = 5, told = new Set();
  // Where the browser can, it tells Rex Desk itself whether the person just pressed something in here.
  const post = message => desk.postMessage({ rex: 1, ...message }, { targetOrigin: '*', includeUserActivation: true });
  const trouble = text => {
    const said = String(text || 'Something went wrong.').slice(0, 300);
    if (told.has(said) || told.size >= TROUBLES) return;
    told.add(said); post({ kind: 'trouble', text: said });
  };
  // Told with the line of the agent's own page.
  const place = line => (line > own ? ` (line ${line - own} of your page)` : '');
  const failed = error => trouble(`${error?.message || error}${place(Number(/:(\d+):\d+/.exec(error?.stack || '')?.[1]) || 0)}`);

  // A link, a frame or a new script could each open a line of its own, so nothing in here can make one: not by its name, not in a
  // piece of HTML (the browser hands every such text to our policy), and not by turning into another page. The page's own script
  // may change what the browser brings, so what is needed here is taken out first and the texts it relies on are frozen.
  function lockIn() {
    const { apply, get, getOwnPropertyDescriptor } = Reflect, nameOf = getOwnPropertyDescriptor(Element.prototype, 'localName').get;
    const OUT = { __proto__: null, link: 1, iframe: 1, frame: 1, frameset: 1, fencedframe: 1, object: 1, embed: 1, base: 1, meta: 1, portal: 1, script: 1 };
    const WRITTEN = new RegExp(`<(?=(?:[^\\s<>/]*:)?(?:${Object.keys(OUT).join('|')})\\b)`, 'gi');
    const checked = made => { if (apply(nameOf, made, []) in OUT) throw new Error('A widget cannot make links, frames or scripts.'); return made; };
    const swap = (from, name, ours) => { const real = get(from, name); from[name] = function swapped(one, two) { return ours((...given) => apply(real, this, given), one, two); }; };
    swap(Document.prototype, 'createElement', (real, name) => checked(real(name)));
    swap(Document.prototype, 'createElementNS', (real, space, name) => checked(real(space, name)));
    swap(CustomElementRegistry.prototype, 'define', (real, name, kind) => real(name, kind));
    swap(DOMParser.prototype, 'parseFromString', (real, text) => real(text, 'text/html'));
    DOMImplementation.prototype.createDocument = undefined;
    for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection', 'RTCDataChannel', 'WebTransport', 'XSLTProcessor']) {
      Object.defineProperty(window, name, { value: undefined, writable: false, configurable: false });
    }
    // A press must not put the widget's own text on the clipboard.
    Object.defineProperty(Document.prototype, 'execCommand', { value: undefined, writable: false, configurable: false });
    Object.freeze(RegExp.prototype); Object.freeze(String.prototype);
    window.trustedTypes?.createPolicy('default', { createHTML: text => `${text}`.replace(WRITTEN, '&lt;') });
  }

  function listenForTrouble() {
    // A press on a link would only leave an empty block behind.
    window.addEventListener('click', event => { if (event.target.closest?.('a[href]')) { event.preventDefault(); trouble('A widget cannot open links.'); } }, true);
    window.addEventListener('error', event => trouble(`${event.message}${place(event.lineno)}`));
    window.addEventListener('unhandledrejection', event => failed(event.reason));
    document.addEventListener('securitypolicyviolation', event => trouble(`Blocked: ${event.effectiveDirective} ${event.blockedURI}. A widget has no internet; hand things over with "values".`));
  }

  // Numbers and times in the person's language.
  function words() {
    const MINUTE = 60000, time = value => new Date(value), nothing = value => value === null || value === undefined || value === '' || Number.isNaN(value);
    const format = (kind, options) => new Intl[kind](root.lang || 'en', options), shown = (value, show) => (nothing(value) ? '–' : show(value));
    const num = (value, digits = 0) => shown(value, () => format('NumberFormat', { maximumFractionDigits: digits }).format(value));
    const short = value => shown(value, () => format('NumberFormat', { notation: 'compact', maximumFractionDigits: 1 }).format(value));
    const clock = value => shown(value, () => format('DateTimeFormat', { hour: '2-digit', minute: '2-digit' }).format(time(value)));
    const date = value => shown(value, () => format('DateTimeFormat', { day: 'numeric', month: 'short' }).format(time(value)));
    const unit = (value, name) => format('NumberFormat', { style: 'unit', unit: name, unitDisplay: 'short' }).format(value);
    const left = value => shown(value, () => {
      const minutes = Math.max(0, Math.round(typeof value === 'number' ? value : Math.abs(time(value) - Date.now()) / MINUTE)), hours = Math.floor(minutes / 60);
      return hours ? `${unit(hours, 'hour')} ${unit(minutes % 60, 'minute')}` : unit(minutes, 'minute');
    });
    const sameDay = (one, other = Date.now()) => time(one).toDateString() === time(other).toDateString();
    // The week of today (0), the one before (-1): it moves on by itself on Monday.
    const week = (shift = 0) => {
      const now = new Date(), monday = now.getDate() - (now.getDay() + 6) % 7 + shift * 7, day = at => new Date(now.getFullYear(), now.getMonth(), monday + at);
      const days = Array.from({ length: 7 }, (_, at) => day(at)), from = days[0], to = day(7);
      const within = value => !nothing(value) && time(value) >= from && time(value) < to;
      return { days, from, to, within, name: format('DateTimeFormat', { day: 'numeric', month: 'short' }).formatRange(from, days[6]) };
    };
    return { num, short, time: clock, date, left, sameDay, week };
  }

  // What moves in a widget. The page says what it shows; how it moves, and its quiet form in Calm, stand here. Every call draws anew.
  // Only transform and opacity move, in the browser's own clock, so a widget costs next to nothing while it lives.
  const still = () => root.hasAttribute('data-calm') || matchMedia('(prefers-reduced-motion: reduce)').matches;
  const make = (tag, look, inside = []) => { const node = document.createElement(tag); node.className = look; node.append(...inside); return node; };
  const part = value => Math.max(0, Math.min(1, Number(value) || 0)), signs = text => text.split('');
  const rest = node => { for (const old of node.getAnimations()) old.cancel(); };
  const go = (node, frames, options) => { rest(node); return node.animate(frames, options); };

  // The line. With a list it stands and a light runs along it; with a function it asks for the next value twice a second and flows on.
  function flowing() {
    const TICK = 500, GAP = 8.5, LATE = 2, SPARE = 4, EDGE = 9, TOP = 9, FOOT = 4, SLOW = 10000, lines = new WeakMap(), SOFT = 'cubic-bezier(.5,0,.5,1)';
    const thin = (one, percent) => `color-mix(in srgb, ${one} ${percent}%, transparent)`, heightOf = (value, high) => high - FOOT - part(value) * (high - FOOT - TOP);
    function trace(brush, dots) {
      const half = (dots[1][0] - dots[0][0]) / 2; brush.beginPath(); brush.moveTo(...dots[0]);
      dots.slice(1).forEach(([x, y], at) => brush.bezierCurveTo(dots[at][0] + half, dots[at][1], x - half, y, x, y));
    }
    function paint(canvas, dots, { wide, high }) {
      const ratio = Math.min(3, devicePixelRatio || 1), brush = canvas.getContext('2d'), line = getComputedStyle(canvas).color, last = dots.at(-1)[0];
      Object.assign(canvas, { width: Math.round(wide * ratio), height: Math.round(high * ratio) }); Object.assign(canvas.style, { width: `${wide}px`, height: `${high}px` }); brush.scale(ratio, ratio);
      const along = brush.createLinearGradient(0, 0, last, 0), under = brush.createLinearGradient(0, 0, 0, high);
      along.addColorStop(0, thin(line, 45)); along.addColorStop(0.5, thin(line, 90)); along.addColorStop(1, line); under.addColorStop(0, thin(line, 30)); under.addColorStop(1, thin(line, 2));
      Object.assign(brush, { lineWidth: 1.9, lineJoin: 'round', strokeStyle: along, fillStyle: under, shadowColor: thin(line, 55), shadowBlur: 7 * ratio });
      trace(brush, dots); brush.stroke(); brush.shadowBlur = 0; brush.lineTo(last, high); brush.lineTo(dots[0][0], high); brush.closePath(); brush.fill();
    }
    /** A list, drawn once: the light walks along it again and again. */
    function stand({ canvas, head, light, values }, wide, high) {
      const step = (wide - EDGE) / (values.length - 1), dots = values.map((value, at) => [at * step, heightOf(value, high)]), at = ([x, y]) => `translate(${x}px,${y}px)`;
      const walk = dots.map((dot, count) => ({ transform: at(dot), opacity: Math.sin(count / (dots.length - 1) * Math.PI) }));
      paint(canvas, dots, { wide: wide - EDGE, high }); rest(canvas); rest(head); head.style.transform = at(dots.at(-1));
      light.hidden = false; go(light, walk, { duration: 4200, iterations: Infinity });
    }
    const ask = line => { try { return part(line.source()); } catch (error) { failed(error); line.source = () => 0; return 0; } };
    /** What comes is drawn a moment before it is seen, so the browser only slides the picture. */
    function flowOn(line, wide, high) {
      const now = Number(document.timeline.currentTime) || performance.now(), tick = Math.floor(now / TICK), end = wide - EDGE + SPARE * GAP, many = Math.ceil(end / GAP) + 2;
      if (!line.tick || tick - line.tick > many) line.tick = tick - 1;
      while (line.tick < tick) { line.values.push(ask(line)); line.tick += 1; }
      while (line.values.length < many) line.values.unshift(line.values[0]);
      line.values.splice(0, line.values.length - many);
      const dots = line.values.map((value, at) => [end - (many - 1 - at) * GAP, heightOf(value, high)]), shift = ticks => ({ transform: `translateX(${ticks * GAP}px)` });
      paint(line.canvas, dots, { wide: end, high }); rest(line.light); line.light.hidden = true;
      const slide = go(line.canvas, [shift(LATE - SPARE), shift(LATE - 2 * SPARE)], { duration: SPARE * TICK, fill: 'both' });
      const rise = go(line.head, dots.slice(-LATE - 1).map(([, y]) => ({ transform: `translate(${wide - EDGE}px,${y}px)`, easing: SOFT })), { duration: LATE * TICK, fill: 'both' });
      slide.startTime = tick * TICK; rise.startTime = tick * TICK; line.timer = setTimeout(() => draw(line), Math.max(30, (tick + 1) * TICK - now + 6));
    }
    function bars(line, wide) {
      if (line.runs) { line.values = [...line.values, ask(line)].slice(-24); line.timer = setTimeout(() => draw(line), SLOW); }
      for (const each of [line.canvas, line.head, line.light]) rest(each);
      line.bars.replaceChildren(...line.values.slice(-Math.floor(wide / 7)).map(value => { const bar = make('i', ''); bar.style.height = `${Math.max(4, value * 100)}%`; return bar; }));
    }
    function draw(line) {
      clearTimeout(line.timer); const { clientWidth: wide, clientHeight: high } = line.node, quiet = still();
      line.node.classList.toggle('quiet', quiet); if (!line.seen || document.hidden || wide < 20 || high < 12) return;
      if (quiet) bars(line, wide); else (line.runs ? flowOn : stand)(line, wide, high);
    }
    function begin(node) {
      const line = { node, canvas: make('canvas', ''), head: make('i', 'head'), light: make('i', 'light'), bars: make('span', 'bars'), seen: true, values: [] }, again = () => draw(line);
      lines.set(node, line); node.classList.add('flow'); node.setAttribute('aria-hidden', 'true'); node.append(make('div', '', [line.canvas]), line.light, line.head, line.bars);
      new ResizeObserver(again).observe(node); document.addEventListener('visibilitychange', again);
      new IntersectionObserver(([entry]) => { line.seen = entry.isIntersecting; again(); }).observe(node);
      return line;
    }
    return (node, source) => {
      const line = lines.get(node) || begin(node), runs = typeof source === 'function', given = Array.isArray(source) && source.length > 1 ? source.map(Number) : [0, 0];
      if (runs && !line.runs) { line.values = []; line.tick = 0; }
      if (!runs) { const most = Math.max(...given.filter(Number.isFinite), 1e-9); line.values = given.map(value => part(value / most)); }
      Object.assign(line, { source, runs }); draw(line);
    };
  }

  /** Sixty short lines around what stands in the node; share (0 to 1) of them burn. going: a light runs around. */
  function ring(node, share, { going = false } = {}) {
    const TICKS = 60, SVG = 'http://www.w3.org/2000/svg';
    if (!node.classList.contains('ring')) {
      const dial = document.createElementNS(SVG, 'svg'); dial.setAttribute('viewBox', '0 0 120 120'); dial.setAttribute('aria-hidden', 'true');
      for (let at = 0; at < TICKS; at++) {
        const one = document.createElementNS(SVG, 'path'), turn = at / TICKS * Math.PI * 2, spot = far => `${(60 + Math.sin(turn) * far).toFixed(2)} ${(60 - Math.cos(turn) * far).toFixed(2)}`;
        one.setAttribute('d', `M${spot(at % 5 ? 47 : 44.5)}L${spot(54)}`); dial.append(one);
      }
      node.prepend(dial); node.classList.add('ring');
    }
    node.classList.toggle('going', going === true);
    [...node.firstElementChild.children].forEach((one, at) => one.classList.toggle('on', at < Math.ceil(part(share) * TICKS)));
  }

  /** A number whose digits roll to the next one. */
  function roll(node, value) {
    const text = String(value ?? ''), shape = text.replace(/\d/g, '0'), strip = () => make('span', '', [make('i', '', signs('0123456789').map(one => make('b', '', [one])))]);
    if (still()) {
      if (node.dataset.rolls) for (const name of ['data-rolls', 'role', 'aria-label']) node.removeAttribute(name);
      if (node.childElementCount || node.textContent !== text) node.textContent = text;
      return;
    }
    if (node.dataset.rolls !== shape) { node.replaceChildren(make('span', 'odo', signs(text).map(sign => (/\d/.test(sign) ? strip() : make('u', '', [sign]))))); node.dataset.rolls = shape; }
    node.setAttribute('role', 'img'); node.setAttribute('aria-label', text);
    signs(text).forEach((sign, at) => { if (/\d/.test(sign)) node.firstChild.children[at].firstChild.style.transform = `translateY(${-10 * sign}%)`; });
  }

  /** The whole pane fills up, like a battery; Rex Desk draws it behind the widget. Nothing given: it is empty again. */
  let filled = '';
  function fill(share, { tone = 'good', going = false, cap = false } = {}) {
    const next = { at: share === null || share === undefined ? -1 : part(share), tone: String(tone), going: going === true, cap: cap === true }, said = JSON.stringify(next);
    if (said !== filled) { filled = said; post({ kind: 'fill', ...next }); }
  }

  /** One of a few: a sunk track, and a drop of glass that slides under what is picked. list: [value, word]. */
  function choice(node, list, picked, each) {
    const at = list.findIndex(([value]) => value === picked), shape = JSON.stringify(list), was = Number(node.dataset.at ?? at);
    if (node.dataset.list !== shape) {
      const button = ([, word]) => { const one = make('button', '', [String(word)]); one.type = 'button'; return one; };
      node.dataset.list = shape; node.classList.add('choice'); node.setAttribute('role', 'group'); node.style.setProperty('--n', list.length); node.replaceChildren(make('i', ''), ...list.map(button));
    }
    const track = node.firstElementChild; node.dataset.at = at; node.style.setProperty('--at', Math.max(0, at)); track.style.opacity = at < 0 ? 0 : 1;
    if (was !== at && !still()) track.animate([{ scale: '1 1' }, { scale: '1.16 .86', offset: 0.4 }, { scale: '1 1' }], { duration: 420, easing: 'cubic-bezier(.35,.1,.2,1)' });
    [...node.querySelectorAll('button')].forEach((one, count) => { one.setAttribute('aria-pressed', String(count === at)); one.onclick = () => each(list[count][0]); });
  }

  // What the page works with, and what comes back from Rex Desk.
  function talk() {
    let draw = null, last = null, orders = 0;
    const waiting = new Map(), worn = new Set(), text = value => (typeof value === 'string' ? value.slice(0, 80) : '');
    const show = () => { if (!draw || !last) return; try { draw(last.data, last.info); } catch (error) { failed(error); } };
    const on = each => { if (typeof each !== 'function') throw new Error('rex.on needs a function.'); draw = each; show(); };
    const order = (what, value) => new Promise(done => { orders += 1; waiting.set(orders, done); post({ kind: 'do', n: orders, what: String(what), value }); });
    const write = said => post({ kind: 'write', text: String(said || '').slice(0, 300) });
    Object.defineProperty(window, 'rex', { value: Object.freeze({ on, do: order, write, ...words(), roll, ring, fill, choice, flow: flowing() }) });
    const dress = ({ size, look = {}, dark, calm, lang }) => {
      root.dataset.size = ['s', 'm', 'l'].includes(size) ? size : 'm';
      root.toggleAttribute('data-calm', calm === true); root.lang = text(lang) || 'en'; root.style.colorScheme = dark === false ? 'light' : 'dark'; root.dataset.theme = root.style.colorScheme;
      for (const [name, value] of Object.entries(look)) if (/^[a-z]+$/.test(name) && text(value)) root.style.setProperty(`--${name}`, text(value));
    };
    // The letters of the look: this page can load none itself, so Rex Desk hands them over.
    const letters = ({ sans, faces = [] }) => {
      if (typeof sans === 'string') root.style.setProperty('--sans', sans.slice(0, 300));
      for (const { family, weight, range, bytes } of faces) {
        const name = [family, weight, range].join(); if (worn.has(name)) continue; // another look brought them before
        worn.add(name); document.fonts.add(new FontFace(family, bytes, { weight, unicodeRange: range }));
      }
    };
    const heard = {
      letters,
      ping: () => post({ kind: 'pong' }),
      done: message => { waiting.get(message.n)?.({ ok: message.ok === true, why: text(message.why) }); waiting.delete(message.n); },
      data: message => { dress(message); last = { data: message.data || {}, info: { size: root.dataset.size, calm: message.calm === true, computer: text(message.computer) } }; show(); },
    };
    window.addEventListener('message', event => { if (event.source === desk && event.data?.rex === 1 && Object.hasOwn(heard, event.data.kind)) heard[event.data.kind](event.data); });
  }

  // The block is as high as what stands in it.
  let height = 0;
  const measure = () => { const next = Math.ceil(document.body.getBoundingClientRect().height); if (next !== height) { height = next; post({ kind: 'height', height }); } };
  document.addEventListener('DOMContentLoaded', () => { new ResizeObserver(measure).observe(document.body); measure(); post({ kind: 'ready' }); });
  // From here on the page's own script runs: when nothing more is heard, it hangs.
  listenForTrouble(); talk(); lockIn(); post({ kind: 'here' });
})();
