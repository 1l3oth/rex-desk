import { useEffect, useRef } from 'react';
import { less } from '../lib/calm';
import { TICK, between, didSomething, finished, goOn, newFlow, type Bead, type Flow } from './flow';

// Draws the flowing line of the desk. Twice a second a new end is drawn; between that the browser only slides the picture, so it
// runs at the screen's own rate and costs next to nothing. The line shows the moment LATE points ago: what comes next is
// already drawn when the picture slides there.
const GAP = 8.5, LATE = 2, SPARE = 4, TOP = 9, FOOT = 4, OLD = 0.32, SOFT_STEP = 'cubic-bezier(.5, 0, .5, 1)';
const flows = new Map<string, Flow>();

type Colours = { line: string; bright: string; bead: string };
const pen = () => document.createElement('canvas').getContext('2d', { willReadFrequently: true });
let probe: CanvasRenderingContext2D | null = null;
const read = new Map<string, [number, number, number]>();
/** The colour as numbers, whatever way the browser writes it. */
function numbers(colour: string): [number, number, number] {
  const had = read.get(colour); if (had) return had;
  probe ||= pen(); if (!probe) return [128, 128, 128];
  probe.canvas.width = 1; probe.canvas.height = 1; probe.fillStyle = colour; probe.fillRect(0, 0, 1, 1);
  const [red, green, blue] = probe.getImageData(0, 0, 1, 1).data, value: [number, number, number] = [red, green, blue];
  read.set(colour, value); return value;
}
const soft = (colour: string, alpha: number) => `rgba(${numbers(colour).join(',')},${alpha})`;
/** The styles say the three colours (public/side-glass.css), so a new look is right at the next point. */
function coloursOf(canvas: HTMLElement): Colours {
  const { color, outlineColor, columnRuleColor } = getComputedStyle(canvas);
  return { line: color, bright: outlineColor, bead: columnRuleColor };
}

type Place = { wide: number; high: number; end: number };
const heightOf = (value: number, { high }: Place) => high - FOOT - value * (high - FOOT - TOP);
function trace(brush: CanvasRenderingContext2D, dots: [number, number][]) {
  brush.beginPath(); brush.moveTo(...dots[0]);
  for (let at = 1; at < dots.length; at++) { const [fromX, fromY] = dots[at - 1], [x, y] = dots[at]; brush.bezierCurveTo(fromX + GAP / 2, fromY, x - GAP / 2, y, x, y); }
}
function dot(brush: CanvasRenderingContext2D, [x, y]: [number, number], size: number, colour: string) {
  brush.beginPath(); brush.arc(x, y, size, 0, 7); brush.fillStyle = colour; brush.fill();
}
/** The picture holds the line up to its newest point, which stands at `end`. */
function draw(canvas: HTMLCanvasElement, flow: Flow, place: Place) {
  const { wide, high, end } = place, ratio = Math.min(3, devicePixelRatio || 1), brush = canvas.getContext('2d'); if (!brush) return;
  const colour = coloursOf(canvas), width = Math.round(wide * ratio), height = Math.round(high * ratio), count = Math.min(flow.points.length, Math.ceil(end / GAP) + 2);
  if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
  const first = flow.points.length - count, dots = flow.points.slice(-count).map((value, index): [number, number] => [end - (count - 1 - index) * GAP, heightOf(value, place)]);
  brush.setTransform(ratio, 0, 0, ratio, 0, 0); brush.clearRect(0, 0, wide, high);
  const run = brush.createLinearGradient(0, 0, end, 0); run.addColorStop(0, soft(colour.line, 0.55)); run.addColorStop(0.5, soft(colour.line, 0.9)); run.addColorStop(1, soft(colour.bright, 1));
  Object.assign(brush, { lineWidth: 1.9, lineJoin: 'round', strokeStyle: run, shadowColor: soft(colour.line, 0.55), shadowBlur: 7 * ratio });
  trace(brush, dots); brush.stroke(); brush.shadowBlur = 0;
  brush.lineTo(end, high); brush.lineTo(dots[0][0], high); brush.closePath();
  const under = brush.createLinearGradient(0, 0, 0, high); under.addColorStop(0, soft(colour.line, 0.3)); under.addColorStop(1, soft(colour.line, 0.02)); brush.fillStyle = under; brush.fill();
  drawBeads(brush, flow, place, { first, colour: colour.bead });
  fadeOld(brush, place, colour.line);
}
/** Paler to the left, where it is old. In the picture itself: a soft edge laid over a picture that slides has to be put on again for every drawn
 *  frame. The picture slides half a step to both sides of where the edge is right. */
function fadeOld(brush: CanvasRenderingContext2D, { wide, high, end }: Place, colour: string) {
  const from = SPARE * GAP - (less() ? 0 : (LATE - 0.5) * GAP), edge = brush.createLinearGradient(from, 0, from + end * OLD, 0);
  edge.addColorStop(0, soft(colour, 0)); edge.addColorStop(1, soft(colour, 1));
  brush.globalCompositeOperation = 'destination-in'; brush.fillStyle = edge; brush.fillRect(0, 0, wide, high); brush.globalCompositeOperation = 'source-over';
}
function drawBeads(brush: CanvasRenderingContext2D, flow: Flow, place: Place, { first, colour }: { first: number; colour: string }) {
  for (const bead of flow.beads) {
    const at = bead.at / TICK - (flow.tick - flow.points.length + 1); if (at < first || at > flow.points.length - 1) continue;
    const spot: [number, number] = [place.end - (flow.points.length - 1 - at) * GAP, heightOf(between(flow.points, at), place)];
    dot(brush, spot, 6.6, soft(colour, 0.2)); dot(brush, spot, 3.6, soft(colour, 1));
  }
}

type Parts = { box: HTMLElement; canvas: HTMLCanvasElement; head: HTMLElement; pop: HTMLElement };
const clock = () => Number(document.timeline.currentTime) || performance.now();
/** Everything in the browser's own clock, so the picture and the point at its end never drift apart. */
function slide({ canvas, head }: Parts, flow: Flow, place: Place) {
  const startTime = flow.tick * TICK, heights = flow.points.slice(-LATE - 1).map(value => ({ transform: `translateY(${heightOf(value, place)}px)`, easing: SOFT_STEP }));
  for (const node of [canvas, head]) for (const old of node.getAnimations()) old.cancel();
  const move = canvas.animate([{ transform: `translateX(${LATE * GAP}px)` }, { transform: `translateX(${(LATE - SPARE) * GAP}px)` }], { duration: SPARE * TICK, fill: 'both' });
  const rise = head.animate(heights, { duration: LATE * TICK, fill: 'both' });
  move.startTime = startTime; rise.startTime = startTime;
}
function begin(parts: Parts, flow: Flow) {
  const { box, canvas, head } = parts; let timer = 0, seen = true, shape = '', drawn = 0;
  const place = (): Place => { const end = box.clientWidth - TOP; return { end: end + SPARE * GAP, wide: end + SPARE * GAP, high: box.clientHeight }; };
  const next = () => {
    clearTimeout(timer); if (!seen || document.hidden || !box.isConnected) return;
    const now = clock(); goOn(flow, now);
    const where = place(), key = `${where.wide} ${where.high}`;
    if (where.wide > 40 && (flow.tick !== drawn || key !== shape)) { shape = key; drawn = flow.tick; draw(canvas, flow, where); if (less()) still(where); else slide(parts, flow, where); }
    timer = window.setTimeout(next, Math.max(30, (flow.tick + 1) * TICK - now + 6));
  };
  const still = (where: Place) => { head.style.transform = `translateY(${heightOf(flow.points.at(-1) ?? 0, where)}px)`; };
  const again = () => { shape = ''; next(); };
  const watch = new IntersectionObserver(([entry]) => { seen = entry.isIntersecting; again(); }), size = new ResizeObserver(again);
  watch.observe(box); size.observe(box); document.addEventListener('visibilitychange', again); next();
  return () => { clearTimeout(timer); watch.disconnect(); size.disconnect(); document.removeEventListener('visibilitychange', again); };
}

type LineProps = {
  /** Whose line it is; it goes on when the widget changes its size. */ id: string; /** Another word with everything the agent does. */ moved: string;
  /** What it finished, and how long ago in milliseconds. */ done: { id: string; ago: number }[];
};
export function FlowLine({ id, moved, done }: LineProps) {
  const box = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null), head = useRef<HTMLElement>(null), pop = useRef<HTMLElement>(null), was = useRef(moved);
  const latest = useRef(done), ids = done.map(one => one.id).join();
  useEffect(() => { latest.current = done; });
  useEffect(() => {
    if (!box.current || !canvas.current || !head.current || !pop.current) return;
    const now = clock(), had = flows.get(id), flow = had && had.tick > now / TICK - 60 ? had : newFlow(now, latest.current.map((one): Bead => ({ id: one.id, at: now - one.ago })));
    flows.set(id, flow);
    return begin({ box: box.current, canvas: canvas.current, head: head.current, pop: pop.current }, flow);
  }, [id]);
  useEffect(() => { const flow = flows.get(id); if (flow && was.current !== moved) didSomething(flow, clock()); was.current = moved; }, [id, moved]);
  useEffect(() => {
    const flow = flows.get(id); if (!flow || !finished(flow, latest.current.map(one => one.id), clock()) || less()) return;
    const frames = [{ transform: 'scale(0)', opacity: 1 }, { transform: 'scale(1.7)', opacity: 1, offset: 0.45 }, { transform: 'scale(1)', opacity: 0 }];
    pop.current?.animate(frames, { duration: 700, delay: LATE * TICK, easing: 'ease-out' });
  }, [id, ids]);
  return (
    <div ref={box} className="nd-line" aria-hidden="true">
      <div><canvas ref={canvas} /></div>
      <i ref={head} className="nd-end"><i /><i ref={pop} /></i>
    </div>
  );
}
