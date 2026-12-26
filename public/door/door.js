// The door people sign in through: a room drawn in 3D, shown as pictures, with our logo as its door.
// No framework, and it asks for nothing but its own pictures. The start page and the app use this same file.
//
//   const where = roomFor({ width, height, form })       where the door and the words stand in a window; plain numbers
//   const door = mountDoor(node, { base: '/door/' })     the room, in a box that fills the window
//   door.fit(where)                                      after every change of the window or of the words
//   keepFit(door, { wall, words, under, steady })        does the two lines above by itself, for a whole page
//   door.to(26, 1)                                       open to 26 degrees, the fourth square fully lit
//   door.letter('Lina')                                  her first letter, on the fourth square

// The two pictures: the words beside the door, or the door above the words. w, h: its size in units, the rest: the camera it was drawn with.
const ROOMS = {
  beside: { w: 1400, h: 686, cx: 1.15, cy: 1.62, cd: 3.5, fs: 0.9, sx: 0.166793, sy: -0.275 },
  above: { w: 1240, h: 1100, cx: 0.35, cy: 1.62, cd: 4.2, fs: 1.8064, sx: -0.083, sy: -0.6668 },
};
// The door in metres: how wide and thick it is, and where the fourth square sits.
const WIDE = 1.86, THICK = 0.13, SQUARE = { x: WIDE * 0.65, y: 0.12 + WIDE * 0.35, half: WIDE * 7 / 60 };
const ANGLES = [0, 4, 8, 12, 14, 16, 20, 24, 26, 28, 32, 36, 40, 44, 48, 52, 54, 56, 60, 64, 68, 72, 76, 78, 80, 84];
// Where the door comes to rest. There a sharp picture fades in over the light one that was used for the swing.
const RESTS = [0, 14, 26, 40, 54, 78];
// So much height stays over the words for the door in a low window.
const LEAST = 150;
const clamp = (low, value, high) => Math.min(high, Math.max(low, value));

/**
 * Where the room, the door and the words stand in a window.
 * A computer: the words stand on the wall beside the door. A phone, a tablet, half a screen: the door stands above the words and always fits there.
 * @param {{ width: number, height: number, form: number, steady?: number, under?: number, typing?: boolean }} window form: how high the words are at their normal size. under: what stands below them when they are under the door.
 *   steady: how much height every screen gets under the door, however long its words are, so the door and the title stand still. Longer words make the page longer.
 *   typing: a phone's keyboard is open. The door then slides up out of the window as far as the field needs it.
 * @returns {{ look: 'beside' | 'above', scale: number, x: number, y: number, zoom: number, left: number, top: number }} left, top: where the words may begin
 */
export function roomFor({ width, height, form, steady = 0, under = 0, typing = false }) {
  const zoom = clamp(1, Math.min(height / 800, (height - 72) / form), 1.22), words = 384 * zoom, big = Math.max(height / ROOMS.beside.h, width / ROOMS.beside.w);
  // Pushed to the left, the wall must still reach the right side of the window.
  const high = 545 * big + words + 72 > width ? Math.max(big, (words + 72) / (ROOMS.beside.w - 545)) : big, door = 545 * high;
  // The wall left of the door may leave the window, and the blue edge of the logo too: its four squares stay whole.
  const lack = Math.max(0, door + words + 72 - width);
  if (width >= 640 && lack <= 162 * high) return { look: 'beside', scale: high, x: -lack, y: Math.min(0, (height - ROOMS.beside.h * high) * 0.3), zoom, left: door - lack + Math.max(36, (width - door + lack - words) / 2.15), top: 0 };
  // Over the door is a strip of wall. It goes first when a few points are missing.
  const least = width / ROOMS.above.w, low = 378 * least + 8, free = height - under - (steady && !typing ? Math.min(steady, height - under - LEAST) : form), top = typing ? Math.max(0, free) : free < low - 70 * least ? low : free, scale = Math.max(least, Math.min(1.6, (width - 48) / 300, (top - 8) / 378));
  return { look: 'above', scale, x: (width - ROOMS.above.w * scale) / 2, y: Math.min(0, top - low), zoom: 1, left: 0, top };
}

/**
 * Keeps the window, the door and the words together for as long as the page stands. The wall gets data-look, --left, --zoom and --top; the page's own styles place the words with them.
 * @param {{ fit: (where: ReturnType<typeof roomFor>) => void }} door
 * @param {{ wall: HTMLElement, words: HTMLElement, under?: HTMLElement, steady?: number }} page wall holds the words, and under them what stands at the end of the page.
 *   steady: as in roomFor.
 * @returns {{ fit: () => void, where: () => ReturnType<typeof roomFor>, stop: () => void }} fit: call it for a new screen, before it is painted
 */
export function keepFit(door, { wall, words, under, steady = 0 }) {
  const view = window.visualViewport, sizes = new ResizeObserver(fit); let where = null, typed = false;
  function fit() { place(2); }
  // turns: the words are as high as their width makes them, and that can ask for the other look again.
  function place(turns) {
    // A phone's keyboard makes the window lower. Two fingers that zoom in do not, and the browser's own bar that goes away as the page scrolls must not move the door.
    const seen = Math.round(!view || view.scale > 1.01 ? innerHeight : view.height), before = wall.dataset.look, field = document.activeElement, typing = seen < innerHeight - 120 && words.contains(field) && field.matches('input'), height = typing ? seen : Math.round(parseFloat(getComputedStyle(wall).scrollPaddingBottom)) || seen;
    wall.toggleAttribute('data-typing', typing);
    const all = words.getBoundingClientRect(), form = typing ? (field.closest('form,[data-form]') || field).getBoundingClientRect().bottom - all.top + 16 : words.offsetHeight;
    where = roomFor({ width: document.documentElement.clientWidth, height, typing, form, steady, under: typing ? 0 : under?.offsetHeight });
    wall.dataset.look = where.look; wall.style.setProperty('--left', `${where.left / where.zoom}px`); wall.style.setProperty('--zoom', String(where.zoom)); wall.style.setProperty('--top', `${where.top}px`);
    if (where.look !== before && turns) return place(turns - 1);
    door.fit(where);
    // An iPhone moves the page by itself as its keyboard opens, to where the field was before.
    if (typing && !typed) scrollTo(0, clamp(0, where.top + form - height, where.top));
    typed = typing; if (typing) field.scrollIntoView({ block: 'nearest' });
  }
  sizes.observe(words); words.addEventListener('focusin', fit); addEventListener('resize', fit); view?.addEventListener('resize', fit); fit();
  return { fit, where: () => where, stop() { sizes.disconnect(); words.removeEventListener('focusin', fit); removeEventListener('resize', fit); view?.removeEventListener('resize', fit); } };
}

// Where a point of the door lands in the picture when the door stands open this far.
function spot(look, u, v, angle) {
  const c = ROOMS[look], turn = angle * Math.PI / 180, x = -WIDE / 2 + u * Math.cos(turn) + THICK / 2 * Math.sin(turn), z = -0.16 - u * Math.sin(turn) + THICK / 2 * Math.cos(turn), away = c.cd - z;
  return [c.w / 2 + ((x - c.cx) / away - c.sx) / c.fs * c.h, c.h / 2 - ((v - c.cy) / away - c.sy) / c.fs * c.h];
}
// The CSS transform that lays a box of 100 by 100 onto the fourth square, in the same perspective as the picture.
export function onGlass(look, angle) {
  const { x, y, half } = SQUARE, [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = [spot(look, x - half, y + half, angle), spot(look, x + half, y + half, angle), spot(look, x + half, y - half, angle), spot(look, x - half, y - half, angle)];
  const dx1 = x1 - x2, dx2 = x3 - x2, dy1 = y1 - y2, dy2 = y3 - y2, sx = x0 - x1 + x2 - x3, sy = y0 - y1 + y2 - y3, all = dx1 * dy2 - dx2 * dy1, g = (sx * dy2 - dx2 * sy) / all, h = (dx1 * sy - sx * dy1) / all;
  return `matrix3d(${[(x1 - x0 + g * x1) / 100, (y1 - y0 + g * y1) / 100, 0, g / 100, (x3 - x0 + h * x3) / 100, (y3 - y0 + h * y3) / 100, 0, h / 100, 0, 0, 1, 0, x0, y0, 0, 1].map(n => +n.toFixed(7)).join()})`;
}

/**
 * Puts the room into a box that fills the window. The words never wait for it: when no picture comes, the plain wall stays.
 * @param {HTMLElement} node
 * @param {{ base?: string, quiet?: boolean, light?: boolean }} options quiet: a short fade instead of the swing. light: only the small pictures.
 */
export function mountDoor(node, { base = '/door/', quiet = matchMedia('(prefers-reduced-motion: reduce)').matches, light = Boolean(navigator.connection?.saveData) } = {}) {
  const make = (tag, name) => Object.assign(document.createElement(tag), { className: name });
  // The canvas shows the small pictures while the door moves. At rest a sharp one fades in over it, and at angle 0 the dark one over that, as see-through as the square is lit.
  const plate = make('div', 'door-plate'), canvas = make('canvas', 'door-swing'), sharp = make('img', 'door-sharp'), dark = make('img', 'door-sharp'), mine = make('span', 'door-letter'), ctx = canvas.getContext('2d');
  node.setAttribute('aria-hidden', 'true'); sharp.alt = dark.alt = ''; plate.append(canvas, sharp, dark, mine); node.append(plate);
  // at, lit: where the door and the light are. shown: the angle of the picture on the canvas, which is behind when a picture is late.
  let pictures = new Map(), look = '', at = 0, shown = 0, lit = 0, frame = 0, trip = 0, ended = false, arrive = null;

  // One small picture: asked for once, unpacked before it is needed. One that does not come is not asked for again.
  function ask(name) {
    let one = pictures.get(name);
    if (!one) {
      const image = new Image(), set = pictures; one = { image, ready: false, wait: null }; set.set(name, one); image.src = `${base}${look}/${name}.webp`;
      one.wait = image.decode().then(() => { one.ready = true; if (!ended && set === pictures && !frame) paint(); }, () => {});
    }
    return one;
  }
  const picture = name => { const one = ask(name); return one.ready ? one.image : null; };
  // The two pictures around an angle. When one is late the closest that is there stands in, and when none is closer than what is shown, that stays.
  function around(angle) {
    const high = ANGLES.find(a => a >= angle - 1e-6) ?? 84, low = high - angle < 1e-6 ? high : ANGLES[ANGLES.indexOf(high) - 1], first = picture(low), second = high === low ? null : picture(high);
    if (first && (second || high === low)) return { first, second, share: second ? (angle - low) / (high - low) : 0, angle };
    let best = null, off = canvas.width > 1 ? Math.abs(shown - angle) : 99;
    for (const [name, one] of pictures) if (one.ready && name !== 'shut' && Math.abs(name - angle) < off) { off = Math.abs(name - angle); best = { first: one.image, second: null, share: 0, angle: name }; }
    return best;
  }
  const put = (image, alpha) => { if (!image || alpha <= 0) return; ctx.globalAlpha = Math.min(1, alpha); ctx.drawImage(image, 0, 0, canvas.width, canvas.height); };
  function paint() {
    if (!look) return;
    const shut = at < 0.01 && lit < 1 ? picture('shut') : null, open = at < 0.01 && lit <= 0 ? null : around(at), first = open?.first || shut;
    if (first) {
      if (canvas.width <= 1) { canvas.width = first.naturalWidth; canvas.height = first.naturalHeight; }
      if (open) { put(open.first, 1); put(open.second, open.share); }
      put(shut, open ? 1 - lit : 1); shown = open ? open.angle : 0; node.dataset.door = 'there';
    }
    sharp.style.opacity = sharp.dataset.on && (at > 0 || lit > 0) ? '1' : '0'; dark.style.opacity = dark.dataset.on ? String(1 - lit) : '0';
    mine.style.transform = onGlass(look, shown); mine.style.opacity = String(clamp(0, 1 - (shown - 66) / 12, 1));
    const on = clamp(0, (lit - 0.45) / 0.3, 1), mix = (a, b) => Math.round(a + (b - a) * on); mine.style.color = `rgb(${mix(238, 47)} ${mix(244, 98)} ${mix(255, 207)})`;
  }

  async function sharpen() {
    if (light || !look || !RESTS.includes(at)) return;
    const here = at, was = look, load = async (img, name) => { const src = `${base}${was}/sharp/${name}.webp`; if (img.getAttribute('src') !== src) img.src = src; await img.decode(); };
    try { await Promise.all([load(sharp, here), here ? null : load(dark, 'shut')]); } catch { return; }
    if (ended || frame || at !== here || look !== was) return;
    sharp.dataset.on = '1'; if (!here) dark.dataset.on = '1'; paint();
  }
  const soften = () => { for (const img of [sharp, dark]) { delete img.dataset.on; img.style.opacity = '0'; } };
  const wayTo = (from, to) => to >= from ? ANGLES.filter(a => a >= from - 4 && a <= to + 4) : ANGLES.filter(a => a <= from + 4 && a >= to - 4).reverse();
  function ahead(from, to) { // unpack the next pictures on the way, let go of those behind
    const way = wayTo(from, to); for (const angle of way.slice(0, 5)) ask(angle);
    for (const name of pictures.keys()) if (name !== 'shut' && name !== 0 && !way.includes(name) && Math.abs(name - shown) > 4) pictures.delete(name);
  }
  const inTime = (names, ms) => Promise.race([Promise.all(names.map(name => ask(name).wait)), new Promise(go => { setTimeout(go, ms); })]);
  function done() { const tell = arrive; arrive = null; tell?.(); }

  function swing(from, was, goal, glow) {
    const moves = goal !== from, wait = moves && glow > was ? 380 : 0, long = moves ? clamp(420, Math.abs(goal - from) * 17, 1500) : 0, began = performance.now(); let painted = 0;
    const step = now => {
      const gone = Math.max(0, now - began), shone = Math.min(1, gone / 380), turn = long ? clamp(0, (gone - wait) / long, 1) : 1, eased = turn < 0.5 ? 4 * turn ** 3 : 1 - (2 - 2 * turn) ** 3 / 2, end = turn >= 1 && shone >= 1;
      lit = end ? glow : was + (glow - was) * shone; at = end ? goal : from + (goal - from) * eased; frame = end ? 0 : requestAnimationFrame(step);
      if (moves) ahead(at, goal); paint(); painted++;
      if (!end) return; if (long && painted < (wait + long) / 90) quiet = true; // too slow for a swing: from now on it fades
      void sharpen(); done();
    };
    if (moves) soften(); frame = requestAnimationFrame(step);
  }
  function fade(goal, glow) { // the old picture goes away over the new one
    const old = make('canvas', 'door-was'); old.width = canvas.width; old.height = canvas.height; if (canvas.width > 1) old.getContext('2d').drawImage(canvas, 0, 0);
    if (goal !== at) { soften(); ahead(goal, goal); } plate.insertBefore(old, mine); at = goal; lit = glow; paint(); void sharpen();
    requestAnimationFrame(() => { old.dataset.gone = '1'; }); setTimeout(() => { old.remove(); done(); }, 220);
  }

  return {
    get angle() { return at; }, get light() { return lit; },
    fit(where) {
      if (where.look !== look) { look = where.look; pictures = new Map(); canvas.width = canvas.height = 1; delete node.dataset.door; soften(); if (!frame) void sharpen(); } // the other room: hidden until its first picture is there
      Object.assign(plate.style, { width: `${ROOMS[look].w}px`, height: `${ROOMS[look].h}px`, transform: `translate(${where.x}px,${where.y}px) scale(${where.scale})` }); plate.dataset.look = look; paint();
    },
    // angle 0 to 84, shine 0 dark to 1 lit. Never wait for it with the words: the promise only tells when the door has arrived, and it always comes, also on a page nobody looks at.
    to(angle, shine = lit, { quick = false } = {}) {
      const goal = clamp(0, angle, 84), glow = clamp(0, shine, 1), mineIs = ++trip; cancelAnimationFrame(frame); frame = 0; done();
      if (quick || !look || (goal === at && glow === lit)) { if (goal !== at) soften(); at = goal; lit = glow; paint(); void sharpen(); return Promise.resolve(); }
      return new Promise(tell => {
        arrive = tell; setTimeout(() => { if (arrive === tell) { if (!frame) return done(); cancelAnimationFrame(frame); frame = 0; at = goal; lit = glow; paint(); void sharpen(); done(); } }, 3000);
        // The door starts when its first pictures are there, at the latest after half a second.
        void inTime(quiet || goal === at ? [goal] : wayTo(at, goal).slice(1, 4), 500).then(() => { if (ended || mineIs !== trip) return; if (quiet) fade(goal, glow); else swing(at, lit, goal, glow); });
      });
    },
    // The first whole character, Khmer and Korean too.
    letter(name) { const next = [...[...String(name || '').trim()].slice(0, 1).join('').toUpperCase()][0] || ''; if (mine.textContent !== next) mine.textContent = next; },
    // Fetch the pictures up to this angle while the person reads, so the next swing starts at once. Call it when the words can be used.
    warm(angle) {
      if (light || !look) return; const here = look, from = at, idle = window.requestIdleCallback || (run => setTimeout(run, 300));
      idle(() => { if (ended || here !== look) return; for (const name of [...ANGLES.filter(a => a >= from && a <= angle), ...RESTS.includes(angle) ? [`sharp/${angle}`] : []]) new Image().src = `${base}${here}/${name}.webp`; });
    },
    end() { ended = true; cancelAnimationFrame(frame); done(); plate.remove(); },
  };
}
