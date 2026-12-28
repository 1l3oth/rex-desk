// The teams of the sidebar as desks: who sits where, how big, how each one looks. No page and no words in here, so a test reads it alone.
export type Mood = 'working' | 'waiting' | 'stopped' | 'here' | 'asleep' | 'away';
type Person = { id: string; name: string; projectSlug?: string; device?: string; remote?: boolean; status?: { state?: string } };
type Saved = { pins?: string[]; order?: string[] };
type Sidebar = { agents?: Saved; groups?: { id: string; name: string; agents?: string[] }[] };

export type CloneLook<A = Person> = { id: string; agent: A; mood: Mood; task: unknown; active: boolean };
export type SeatLook<A = Person> = { id: string; name: string; agent: A; mood: Mood; text: string; dot: string; unread: number; active: boolean; apart: string; hidden: boolean; warm: string; ttl: number; clones: CloneLook<A>[] };
export type DeskKind = 'pinned' | 'group' | 'team' | 'other' | 'away';
export type Desk<S> = { key: string; kind: DeskKind; id: string; name: string; list: S[] };

export function arrange<T extends { id: string; name: string }>(items: T[], saved: Saved = {}) {
  const byId = new Map(items.map(item => [item.id, item])), pins = (saved.pins || []).filter(id => byId.has(id)), pinned = new Set(pins);
  const rank = new Map((saved.order || []).map((id, index) => [id, index]));
  const byOrder = (left: T, right: T) => (rank.get(left.id) ?? 1e6) - (rank.get(right.id) ?? 1e6) || String(left.name).localeCompare(String(right.name));
  return { pinned: pins.map(id => byId.get(id)!), rest: items.filter(item => !pinned.has(item.id)).sort(byOrder) };
}

export const teamName = (slug: string) => String(slug || '').split(/[-_\s]+/).filter(Boolean).map(word => word.length <= 3 && word === word.toUpperCase() ? word : word[0].toUpperCase() + word.slice(1)).join(' ');
const isHere = (agent: Person) => agent.status?.state !== 'offline' && !agent.remote;

/** Pinned first, then the person's groups, the teams by name, agents of no project, and one desk per other computer. */
export function desksOf<A extends Person>(agents: A[], sidebar: Sidebar = {}): Desk<A>[] {
  const { pinned, rest: free } = arrange(agents, sidebar.agents), known = new Map(free.map(agent => [agent.id, agent])), desks: Desk<A>[] = [];
  if (pinned.length) desks.push({ key: 'pinned-agents', kind: 'pinned', id: '', name: '', list: pinned });
  for (const group of sidebar.groups || []) {
    if (!group?.id || !group.name) continue;
    const list = (group.agents || []).flatMap(id => { const agent = known.get(id); known.delete(id); return agent ? [agent] : []; });
    desks.push({ key: `group-${group.id}`, kind: 'group', id: group.id, name: group.name, list });
  }
  const teams = new Map<string, A[]>(), away = new Map<string, A[]>();
  for (const agent of free) {
    if (!known.has(agent.id)) continue;
    const [map, key] = isHere(agent) ? [teams, agent.projectSlug || ''] as const : [away, agent.device || ''] as const, list = map.get(key);
    if (list) list.push(agent); else map.set(key, [agent]);
  }
  const named = (map: Map<string, A[]>) => [...map].sort(([left], [right]) => Number(left === '') - Number(right === '') || teamName(left).localeCompare(teamName(right)));
  for (const [slug, list] of named(teams)) desks.push({ key: `team-${slug || 'none'}`, kind: slug ? 'team' : 'other', id: slug, name: teamName(slug), list });
  for (const [device, list] of named(away)) desks.push({ key: `away-${device}`, kind: 'away', id: device, name: device, list });
  return desks;
}

/** The short name under a face: the last word, without "Agent" or "Bot". A number keeps the word before it. */
export function shortName(name: string) {
  const own = name.split(/[\s_]+/).filter(word => word && !/^(agent|bot)$/i.test(word)), last = own.at(-1);
  if (!last || (/^\p{N}+$/u.test(last) && own.length < 2)) return name;
  return /^\p{N}+$/u.test(last) ? `${own.at(-2)} ${last}` : last;
}

// Up to this many share a row with another small desk.
const SMALL = 3;
/** Small desks stand two and two: one that would stand alone takes the next small one beside it. */
export function pairUp<D extends { list: unknown[] }>(desks: D[]): D[] {
  const left = [...desks], out: D[] = [];
  while (left.length) {
    const desk = left.shift()!; out.push(desk);
    if (desk.list.length > SMALL) continue;
    const next = left.findIndex(other => other.list.length <= SMALL);
    if (next >= 0) out.push(...left.splice(next, 1));
  }
  return out;
}
/** Which desks are half as wide: a small one beside a small one, both closed. Reads what pairUp gave. */
export function halves<D extends { key: string; list: unknown[] }>(desks: D[], open: (key: string) => boolean): Set<string> {
  const half = new Set<string>();
  for (let at = 0; at < desks.length; at++) {
    const [one, two] = [desks[at], desks[at + 1]]; if (one.list.length > SMALL || !two || two.list.length > SMALL) continue;
    if (!open(one.key) && !open(two.key)) half.add(one.key).add(two.key);
    at++;
  }
  return half;
}

// A bigger team stands in lines behind its desk, so a face never gets smaller than about 30 px.
const LINE = 7;
export const linesOf = (count: number) => Math.max(1, Math.ceil(count / LINE));
export const perLine = (count: number) => Math.max(1, Math.ceil(count / linesOf(count)));

const between = (low: number, value: number, high: number) => Math.round(Math.max(low, Math.min(high, value)));
// A desk front with names and without, how much of a face stands above it, and what each further line of faces adds (and its names).
const FRONT = { named: 51, plain: 36 }, ABOVE = 0.84, LINE_STEP = 1.3, LINE_NAMES = 16;
/** Few desks, big faces and names; many desks, small faces. Counted as if every desk were closed, so opening one never changes the others. */
export function sizesFor(height: number, desks: { key: string; list: unknown[] }[], taken = 0) {
  const rows = Math.max(1, desks.length - halves(desks, () => false).size / 2), lines = desks.reduce((sum, desk) => sum + linesOf(desk.list.length) - 1, 0), weight = rows * ABOVE + lines * LINE_STEP;
  const room = height - taken - (rows - 1) * 15, forFaces = (named: boolean) => room - rows * (named ? FRONT.named : FRONT.plain) - (named ? lines * LINE_NAMES : 0), named = forFaces(true) / weight >= 36, left = forFaces(named);
  const face = between(34, left / weight, 48);
  return { face, named, gap: between(13, 13 + (left - face * weight) / rows / 2, 24) };
}

/** What a desk says on its front, most urgent first. Clones count as their agent's work. */
export function countsOf(seats: SeatLook[]) {
  const all = seats.flatMap(seat => [seat.mood, ...seat.clones.map(clone => clone.mood)]), count = (mood: Mood) => all.filter(one => one === mood).length;
  return { waiting: count('waiting'), working: count('working'), stopped: count('stopped'), online: seats.some(seat => seat.dot === 'good'), away: seats.length > 0 && seats.every(seat => seat.mood === 'away') };
}

/** Where the faces sit around a round table seen from the front: the first at the back, the nearer the bigger. */
export function around(count: number, rx: number, ry: number) {
  return Array.from({ length: count }, (_, index) => {
    const angle = -Math.PI / 2 + (count % 2 ? 0 : Math.PI / count) + index * 2 * Math.PI / count, y = Math.sin(angle);
    return { x: Math.round(Math.cos(angle) * rx * 10) / 10, y: Math.round(y * ry * 10) / 10, scale: Math.round((0.94 + 0.06 * y) * 100) / 100, front: y > -0.15 };
  });
}

const same = <T extends object>(one: T, two: T, skip = '') => (Object.keys(one) as (keyof T)[]).every(key => key === skip || one[key] === two[key]);
/** The same picture as before, so the desk is not drawn again. */
export const sameDesk = (one: Desk<SeatLook>, two: Desk<SeatLook>) => one === two || (one.name === two.name && one.list.length === two.list.length
  && one.list.every((seat, at) => same(seat, two.list[at], 'clones') && seat.clones.length === two.list[at].clones.length && seat.clones.every((clone, index) => same(clone, two.list[at].clones[index]))));
