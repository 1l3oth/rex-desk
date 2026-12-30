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

  // What the page works with, and what comes back from Rex Desk.
  function talk() {
    let draw = null, last = null, orders = 0;
    const waiting = new Map(), text = value => (typeof value === 'string' ? value.slice(0, 80) : '');
    const show = () => { if (!draw || !last) return; try { draw(last.data, last.info); } catch (error) { failed(error); } };
    const on = each => { if (typeof each !== 'function') throw new Error('rex.on needs a function.'); draw = each; show(); };
    const order = (what, value) => new Promise(done => { orders += 1; waiting.set(orders, done); post({ kind: 'do', n: orders, what: String(what), value }); });
    const write = said => post({ kind: 'write', text: String(said || '').slice(0, 300) });
    Object.defineProperty(window, 'rex', { value: Object.freeze({ on, do: order, write, ...words() }) });
    const dress = ({ size, look = {}, dark, calm, lang }) => {
      root.dataset.size = ['s', 'm', 'l'].includes(size) ? size : 'm';
      root.toggleAttribute('data-calm', calm === true); root.lang = text(lang) || 'en'; root.style.colorScheme = dark === false ? 'light' : 'dark';
      for (const [name, value] of Object.entries(look)) if (/^[a-z]+$/.test(name) && text(value)) root.style.setProperty(`--${name}`, text(value));
    };
    const heard = {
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
