// The line that runs like light: how busy an agent was in the last seconds, one point every half second. What is drawn stays as it
// is; only the new end is added, so the page can slide the picture along without drawing it again.
export const TICK = 500, KEEP = 96;
export type Bead = { id: string; at: number };
export type Flow = { /** The number of the newest point: its time divided by TICK. */ tick: number; points: number[]; hits: number[]; beads: Bead[] };

const RISE = 350, FALL = 4200, LONG = 20000, clamp = (value: number) => Math.min(1, Math.max(0.03, value));
/** How high the line stands at a time: a quiet swell, and up with everything the agent does. */
export function heightAt(hits: number[], time: number): number {
  let rest = 1;
  for (const hit of hits) {
    const since = time - hit; if (since <= 0 || since > LONG) continue;
    rest *= 1 - 0.72 * (1 - Math.exp(-since / RISE)) * Math.exp(-since / FALL);
  }
  const swell = 0.13 + 0.05 * Math.sin(time / 2100) + 0.035 * Math.sin(time / 830 + 2);
  return clamp(swell + 0.86 * (1 - rest) * (1 + 0.1 * Math.sin(time / 640)));
}

/** A line that already knows what was done before the page looked. */
export function newFlow(now: number, done: Bead[]): Flow {
  const tick = Math.floor(now / TICK), hits = done.map(one => one.at);
  return { tick, hits, beads: done, points: Array.from({ length: KEEP }, (_, index) => heightAt(hits, (tick - KEEP + 1 + index) * TICK)) };
}
/** Goes on to this moment. After a long pause (a hidden window) nothing has to be caught up step by step. */
export function goOn(flow: Flow, now: number) {
  const tick = Math.floor(now / TICK); if (tick <= flow.tick) return;
  const missed = Math.min(KEEP, tick - flow.tick), fresh = Array.from({ length: missed }, (_, index) => heightAt(flow.hits, (tick - missed + 1 + index) * TICK));
  flow.points = [...flow.points, ...fresh].slice(-KEEP); flow.tick = tick;
  const old = now - KEEP * TICK;
  flow.hits = flow.hits.filter(hit => hit > now - LONG); flow.beads = flow.beads.filter(bead => bead.at > old);
}
/** The agent did something. */
export function didSomething(flow: Flow, now: number) { flow.hits.push(now); }
/** What it finished since the last look: a bead each, at the end of the line where the eye is. Gives back whether there was one. */
export function finished(flow: Flow, ids: string[], now: number): boolean {
  const known = new Set(flow.beads.map(bead => bead.id)), fresh = ids.filter(id => !known.has(id));
  for (const id of fresh) flow.beads.push({ id, at: now });
  return fresh.length > 0;
}

/** Between two points the line is drawn as a soft step; this is its height there. */
export function between(points: number[], place: number): number {
  const at = Math.floor(place), part = place - at, from = points[at] ?? points[0] ?? 0, to = points[at + 1] ?? from;
  return from + (to - from) * part * part * (3 - 2 * part);
}
