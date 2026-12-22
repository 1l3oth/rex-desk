import { randomUUID } from 'node:crypto';
import disk from 'node:fs/promises';
import path from 'node:path';
import { looksSecret } from './agent-notes.js';
import { disputeKey, openDisputes } from './memory-clash.js';

export const LAYERS = ['user', 'project', 'manager', 'agent'];
export const MEMORY_KINDS = ['note', 'entry', 'rule', 'lesson', 'safety', 'howto', 'hub', 'stopped'];
export const KEEP_KINDS = new Set(['rule', 'lesson', 'safety']);
export const ACTIONS = ['commit', 'push', 'ui', 'release'];
export const BODY_CAP = 4096, SUMMARY_CAP = 160, VERSIONS = 30, INDEX_TOKENS = 1000;
export const tokensOf = text => Math.ceil(String(text || '').length / 4);
const LAYER_TITLE = { user: 'About the person', project: 'Project', manager: 'Manager', agent: 'Your own' };
const fileName = name => String(name).replace(/[\\/:*?"<>|\r\n\t]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, 100) || 'note';
const now = () => new Date().toISOString();
const LINK = /\[\[([^\]|#\n]+)(?:#[^\]|\n]*)?(?:\|[^\]\n]*)?\]\]/g;

export const slugOf = name => String(name || '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 80);
export const noteId = (layer, scope, name) => `${layer}:${layer === 'user' ? '' : scope}:${slugOf(name)}`;
export const linkNames = body => [...new Set([...String(body || '').matchAll(LINK)].map(match => match[1].trim()).filter(Boolean))];

export function splitSections(name, body) {
  const parts = String(body || '').split(/\n(?=## )/), head = parts[0].startsWith('## ') ? '' : parts.shift().trim();
  const children = parts.map(part => { const [first, ...rest] = part.split('\n'); return { name: `${name} - ${first.replace(/^##\s*/, '').trim()}`, body: rest.join('\n').trim() }; }).filter(child => child.body);
  return { hub: [head, ...children.map(child => `- [[${child.name}]]`)].filter(Boolean).join('\n'), children };
}

export class LinkedMemory {
  constructor(store, { onNote = null } = {}) {
    this.store = store; this.graph = null; this.names = null; this.worked = new WeakMap(); this.touched = new Set();
    store.on?.('change', event => { if (event?.kind === 'memnote') { this.graph = null; this.names = null; if (event.id) this.touched.add(event.id); onNote?.(); } });
  }
  // What is worked out from a note's text, kept until that note changes: a save must not make the next chat start read every note again.
  linksOf(note) {
    let kept = this.worked.get(note); if (!kept) { kept = linkNames(note.body).map(name => ({ name, slug: slugOf(name) })); this.worked.set(note, kept); }
    return kept;
  }
  // Notes by name, built once per change, so finding a linked note never walks all of them.
  byName() {
    if (this.names) return this.names;
    const slugs = new Map();
    for (const note of this.notes()) { const slug = note.id.slice(note.id.lastIndexOf(':') + 1), same = slugs.get(slug); if (same) same.push(note); else slugs.set(slug, [note]); }
    this.names = slugs; return slugs;
  }
  get(id) { const note = this.store.get('memnote', id); return note && !note.deleted ? note : null; }
  notes() { return this.store.list('memnote').filter(note => !note.deleted); }
  check({ layer, scope = '', name, summary = '', body = '', kind = 'note', actions = [] }, { long = false } = {}) {
    if (!LAYERS.includes(layer)) throw new Error(`Pick a layer: ${LAYERS.join(', ')}.`);
    if (layer !== 'user' && !String(scope).trim()) throw new Error(`A ${layer} note needs its ${layer === 'project' ? 'project' : layer === 'agent' ? 'agent' : 'team'}.`);
    if (!slugOf(name)) throw new Error('Give the note a name.');
    if (!MEMORY_KINDS.includes(kind)) throw new Error(`Pick a kind: ${MEMORY_KINDS.join(', ')}.`);
    const text = String(body).replace(/\r\n/g, '\n').trim(), line = String(summary || text.split('\n').find(item => item.trim()) || '').replace(/^[#>*\-\s]+/, '').replace(/\s+/g, ' ').trim();
    if (!text) throw new Error('Write what the note says.');
    if (!long && Buffer.byteLength(text) > BODY_CAP) throw new Error(`That note is ${Math.ceil(Buffer.byteLength(text) / 1024)} KB; a note holds 4 KB. Split it into linked notes (one per ## section) under a hub note.`);
    if (looksSecret(text) || looksSecret(line) || looksSecret(name)) throw new Error('That looks like a key, token or password. Never keep secrets in memory; write where it is kept instead.');
    const tags = [...new Set([].concat(actions || []).map(String))];
    const unknown = tags.find(tag => !ACTIONS.includes(tag)); if (unknown) throw new Error(`Unknown action "${unknown}". Use: ${ACTIONS.join(', ')}.`);
    return { text, summary: line.length > SUMMARY_CAP ? `${line.slice(0, SUMMARY_CAP - 1)}…` : line, actions: tags };
  }
  // `long`: the person's own answer about a note, which a join of two copies can have made longer than an agent may write.
  save(input, { by = '', why = '', long = false } = {}) {
    const { layer, scope = '', name, kind = 'note', source = '' } = input, checked = this.check(input, { long });
    const id = noteId(layer, scope, name), before = this.store.get('memnote', id);
    if (before && !before.deleted && before.body === checked.text && before.summary === checked.summary && before.kind === kind && String(before.actions) === String(checked.actions)) return before;
    if (before && !before.deleted) this.keepVersion(before, by);
    const lineage = before?.version ? [before.version, ...(before.lineage || [])].slice(0, VERSIONS) : [];
    const saved = { id, layer, scope: layer === 'user' ? '' : String(scope), name: String(name).trim().slice(0, 120), summary: checked.summary, body: checked.text, kind, actions: checked.actions, baseVersion: before?.version || '', lineage,
      status: input.status || before?.status || (kind === 'lesson' && source === 'eval' ? 'trial' : 'active'), source: source || before?.source || 'agent', version: randomUUID(),
      createdAt: before?.createdAt || now(), updatedAt: now(), by: String(by).slice(0, 40), ...(why ? { why: String(why).slice(0, 200) } : {}) };
    this.store.put('memnote', id, saved); this.graph = null; return saved;
  }
  // A status change (confirmed, archived) is a new version too, so another computer takes it instead of seeing the same version.
  setStatus(id, status, { by = '' } = {}) {
    const note = this.get(id); if (!note) return null;
    return this.store.put('memnote', id, { ...note, status, version: randomUUID(), baseVersion: note.version, lineage: [note.version, ...(note.lineage || [])].slice(0, VERSIONS), updatedAt: now(), ...(by ? { by: String(by).slice(0, 40) } : {}) });
  }
  keepVersion(note, by) {
    const versionId = `${note.id}|${note.version}`;
    this.store.put('memversion', versionId, { id: versionId, noteId: note.id, body: note.body, summary: note.summary, by: note.by, at: note.updatedAt, replacedAt: now(), replacedBy: String(by).slice(0, 40) });
    for (const old of this.versions(note.id).slice(VERSIONS)) this.store.delete('memversion', old.id);
  }
  versions(id) { const prefix = `${id}|`; return this.store.list('memversion').filter(item => item.id.startsWith(prefix)).sort((left, right) => String(right.replacedAt).localeCompare(String(left.replacedAt))); }
  remove(id, { by = '' } = {}) {
    const note = this.get(id); if (!note) return false;
    if (KEEP_KINDS.has(note.kind) && by !== 'person') throw new Error('Rules, lessons and safety notes are retired only by the person.');
    this.keepVersion(note, by); this.store.put('memnote', id, { ...note, deleted: true, body: '', updatedAt: now(), by: String(by).slice(0, 40) }); this.graph = null; return true;
  }
  // Which note a [[link]] in `from` means: its own layer first, then the project, the person, then any note of that name.
  resolve(slug, from) {
    const same = this.byName().get(slug); if (!same) return '';
    const scope = from.layer === 'user' ? '' : from.scope, inProject = from.layer === 'agent' || from.layer === 'manager';
    return (same.find(note => note.layer === from.layer && note.scope === scope) || (inProject && same.find(note => note.layer === 'project')) || same.find(note => note.layer === 'user') || same[0]).id;
  }
  // The names one note links to that no note has yet.
  wantedBy(id) { const note = this.get(id); return note ? this.linksOf(note).filter(link => !this.resolve(link.slug, note)).map(link => link.name) : []; }
  links() {
    if (this.graph) return this.graph;
    const out = new Map(), back = new Map(), wanted = new Map();
    for (const note of this.notes()) {
      const targets = [];
      for (const { name, slug } of this.linksOf(note)) {
        const target = this.resolve(slug, note);
        if (!target) { if (!wanted.has(slug)) wanted.set(slug, { name, from: [] }); wanted.get(slug).from.push(note.id); continue; }
        if (target === note.id) continue;
        targets.push(target); if (!back.has(target)) back.set(target, []); back.get(target).push(note.id);
      }
      out.set(note.id, targets);
    }
    this.graph = { out, back, wanted }; return this.graph;
  }
  open(id) {
    const note = this.get(id); if (!note) return null;
    const { out, back } = this.links(), brief = other => { const item = this.get(other); return item ? { id: item.id, name: item.name, summary: item.summary, kind: item.kind } : null; };
    return { ...note, links: (out.get(id) || []).map(brief).filter(Boolean), backlinks: (back.get(id) || []).map(brief).filter(Boolean) };
  }
  // A viewer is who reads: { agent (its brain id, or main), project, manager }. Rex Agent (main) reads and writes every layer.
  canRead(viewer, note) {
    if (!note) return false;
    if (viewer.agent === 'main' || note.layer === 'user') return true;
    if (note.layer === 'agent') return note.scope === viewer.agent;
    return Boolean(viewer.project) && note.scope === viewer.project;
  }
  reachable(viewer) { return this.notes().filter(note => this.canRead(viewer, note)); }
  find(viewer, ref) {
    const text = String(ref || '').trim(), direct = this.get(text);
    if (direct) { if (!this.canRead(viewer, direct)) throw new Error('That note is not in your memory.'); return direct; }
    const slug = slugOf(text.replace(/^\[\[|\]\]$/g, '')), order = [['agent', viewer.agent], ['project', viewer.project], ['manager', viewer.project], ['user', '']];
    for (const [layer, scope] of order) { const note = (layer === 'user' || scope) && this.get(noteId(layer, scope, text.replace(/^\[\[|\]\]$/g, ''))); if (note && this.canRead(viewer, note)) return note; }
    return this.reachable(viewer).find(note => slugOf(note.name) === slug) || null;
  }
  // Where a write lands and with what status. Notes about the person are theirs: an agent may add one as a suggestion, never change one.
  writeTarget(viewer, { layer = 'agent', scope = '' }) {
    if (!LAYERS.includes(layer)) throw new Error(`Pick a layer: ${LAYERS.join(', ')}.`);
    const main = viewer.agent === 'main';
    if (layer === 'agent') return { scope: main && scope ? scope : viewer.agent };
    if (layer === 'user') return { scope: '', suggest: !main };
    const target = scope || viewer.project;
    if (!target) throw new Error(`You have no project, so name the ${layer === 'project' ? 'project' : 'team'} (scope).`);
    if (!main && target !== viewer.project) throw new Error('You write only to your own project.');
    if (layer === 'manager' && !main && !viewer.manager) throw new Error('Only a manager agent writes manager notes.');
    return { scope: target };
  }
  write(viewer, input, { by = '' } = {}) {
    const target = this.writeTarget(viewer, input), id = noteId(input.layer || 'agent', target.scope, input.name), before = this.get(id), main = viewer.agent === 'main';
    if (target.suggest && before) throw new Error('Notes about the person are theirs: say the change to them in chat instead.');
    if (!main && input.kind === 'safety') throw new Error('Only the person sets safety rules.');
    if (!main && before && ['rule', 'safety'].includes(before.kind) && ['person', 'migration'].includes(before.source)) throw new Error('That rule came from the person. Only they change it.');
    return this.save({ ...input, layer: input.layer || 'agent', scope: target.scope, ...(target.suggest ? { status: 'asked' } : {}), source: input.source || (main ? 'main' : 'agent') }, { by, why: input.why || '' });
  }
  search(viewer, query, limit = 8) {
    const words = [...new Set(String(query || '').toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) || [])];
    if (!words.length) return [];
    return this.reachable(viewer).map(note => {
      const name = note.name.toLowerCase(), summary = String(note.summary).toLowerCase(), body = String(note.body).toLowerCase();
      let score = 0; for (const word of words) score += (name.includes(word) ? 3 : 0) + (summary.includes(word) ? 2 : 0) + (body.includes(word) ? 1 : 0);
      return { note, score };
    }).filter(item => item.score).sort((left, right) => right.score - left.score || String(right.note.updatedAt).localeCompare(String(left.note.updatedAt))).slice(0, limit)
      .map(({ note }) => ({ id: note.id, name: note.name, layer: note.layer, kind: note.kind, summary: note.summary }));
  }
  // The small index an agent starts with: one line per note it can reach, grouped by layer, within its token share.
  // Notes listed by a hub fold into it first; rules and lessons are never cut silently (counted, found by search).
  index(viewer, { budget = INDEX_TOKENS, label = (layer, scope) => scope } = {}) {
    const notes = this.reachable(viewer).filter(note => note.status !== 'archived'), keep = notes.filter(note => KEEP_KINDS.has(note.kind)), plain = notes.filter(note => !KEEP_KINDS.has(note.kind));
    const order = { agent: 0, project: 1, manager: 2, user: 3 }, line = note => `- [[${note.name}]]${note.kind === 'note' ? '' : ` (${note.kind})`}${note.status === 'asked' ? ' (waits for the person\'s OK)' : ''}: ${note.summary}`;
    const recent = note => String(note.updatedAt), byRecent = (left, right) => (order[left.layer] - order[right.layer]) || (recent(left) < recent(right) ? 1 : recent(left) > recent(right) ? -1 : 0);
    const room = budget * 4, rules = keep.length ? `${keep.length} rule${keep.length === 1 ? '' : 's'} and lessons: the ones that fit your work come to you before you act; desk_memory_search finds the rest.` : '';
    const rest = more => (more ? `${more} more note${more === 1 ? '' : 's'}: desk_memory_search finds them.` : '');
    // One pass over the sorted notes: each line's length is added up and the walk stops at the first that cannot fit, so the time
    // does not grow with how many are left out. It used to drop one note and write the whole list again, which took minutes with 34,000 notes.
    const fit = list => {
      const sorted = [...list].sort(byRecent), groups = new Map(), sizes = [0], placed = [];
      let size = 0;
      for (const note of sorted) {
        const key = `${note.layer}|${note.scope}`;
        if (!groups.has(key)) { const title = `## ${LAYER_TITLE[note.layer]}${note.scope && note.layer !== 'agent' ? `: ${label(note.layer, note.scope)}` : ''}`; size += title.length + (groups.size ? 2 : 0); groups.set(key, [title]); }
        const text = line(note); size += text.length + 1; if (size > room) break;
        groups.get(key).push(text); placed.push(key); sizes.push(size);
      }
      let count = sizes.length - 1;
      const tail = () => [rules, rest(plain.length - count)].filter(Boolean).join('\n\n'), whole = () => { const end = tail(); return sizes[count] + (end ? end.length + (sizes[count] ? 2 : 0) : 0); };
      while (count && whole() > room) { count--; groups.get(placed.pop()).pop(); }
      const text = [...groups.values()].filter(lines => lines.length > 1).map(lines => lines.join('\n'));
      return { text: [...text, tail()].filter(Boolean).join('\n\n'), count, all: count === sorted.length };
    };
    let shown = fit(plain);
    if (!shown.all) { const underHub = new Set(plain.filter(note => note.kind === 'hub').flatMap(hub => this.linksOf(hub).map(link => this.resolve(link.slug, hub)).filter(id => id !== hub.id))); shown = fit(plain.filter(note => !underHub.has(note.id))); }
    return { text: shown.text, notes: shown.count, folded: plain.length - shown.count, rules: keep.length, tokens: tokensOf(shown.text) };
  }
  // A read-only markdown copy for any AI or for Obsidian: one file per note, and a START.md that stays small.
  // It writes only what changed and never blocks: the work is cut into short pieces and every file call is asynchronous.
  // It once read all 34,000 files again after each saved note, on the thread that answers the app, and froze it.
  async exportMarkdown(directory, { label = (layer, scope) => scope, stopped = () => false } = {}) {
    const notesDir = path.join(directory, 'notes'), first = this.copied?.directory !== directory, done = first ? new Map() : this.copied.files;
    const touched = this.touched, wanted = new Map(), folders = new Map(), used = new Set(); this.touched = new Set();
    const pause = () => new Promise(resolve => setImmediate(resolve)); let step = 0, changed = 0, failed = 0;
    for (const note of this.notes()) {
      const folder = note.layer === 'user' ? 'person' : `${note.layer}-${fileName(label(note.layer, note.scope))}`, base = fileName(note.name);
      let file = path.join(folder, `${base}.md`), n = 1; while (used.has(file.toLowerCase())) file = path.join(folder, `${base} ${++n}.md`);
      used.add(file.toLowerCase()); wanted.set(file, { note, mark: `${note.id}|${note.version}`, clash: n > 1 });
      if (!folders.has(folder)) folders.set(folder, { count: 0, main: [] });
      const group = folders.get(folder); group.count++; if (note.kind === 'hub' || note.kind === 'entry') group.main.push({ note, file });
      if (++step % 200 === 0) { await pause(); if (stopped()) return { notes: wanted.size, changed, stopped: true }; }
    }
    const drop = async file => { const full = path.join(notesDir, file); try { await disk.chmod(full, 0o644); await disk.rm(full); changed++; } catch (error) { if (error.code !== 'ENOENT') failed++; } await disk.rmdir(path.dirname(full)).catch(() => {}); done.delete(file); };
    // The first pass after a start looks at what an earlier version left; later passes know what they wrote.
    if (first) {
      for (const folder of await disk.readdir(notesDir, { withFileTypes: true }).catch(() => [])) {
        const names = folder.isDirectory() ? (await disk.readdir(path.join(notesDir, folder.name)).catch(() => [])).map(name => path.join(folder.name, name)) : [folder.name];
        for (const file of names) { if (stopped()) return { notes: wanted.size, changed, stopped: true }; if (!wanted.has(file)) await drop(file); }
      }
    } else for (const file of [...done.keys()]) if (!wanted.has(file)) {
      // Thousands of notes can go at once: quitting does not wait for all their files, and the next pass takes the rest.
      if (stopped()) return { notes: wanted.size, changed, stopped: true };
      await drop(file);
    }
    for (const [file, { note, mark, clash }] of wanted) {
      if (++step % 200 === 0) await pause();
      if (done.get(file) === mark) continue;
      if (stopped()) return { notes: wanted.size, changed, stopped: true };
      const full = path.join(notesDir, file), text = `---\nlayer: ${note.layer}\nkind: ${note.kind}\nstatus: ${note.status}\nupdated: ${note.updatedAt}\n---\n# ${note.name}\n\n${note.body}\n`;
      try {
        // A file written after the note last changed, with the right length, is current: no need to read it.
        const there = first && !clash && !touched.has(note.id) ? await disk.stat(full).catch(() => null) : null;
        if (!(there && there.size === Buffer.byteLength(text) && there.mtimeMs >= Date.parse(note.updatedAt)) && await this.putFile(full, text)) changed++;
        done.set(file, mark);
      } catch { failed++; }
    }
    this.copied = { directory, files: done };
    await this.putFile(path.join(directory, 'START.md'), startPage(folders, wanted.size));
    return { notes: wanted.size, changed, ...(failed ? { failed } : {}) };
  }
  async putFile(file, text) {
    const before = await disk.readFile(file, 'utf8').catch(() => null); if (before === text) return false;
    if (before === null) await disk.mkdir(path.dirname(file), { recursive: true }); else await disk.chmod(file, 0o644);
    await disk.writeFile(file, text); await disk.chmod(file, 0o444); return true;
  }
}

// START.md: how many notes each folder holds and its main notes, never one line per note, so it stays small whatever the memory holds.
export const START_ROOM = 40000;
function startPage(folders, total) {
  const link = file => `notes/${file.split(path.sep).join('/').replace(/ /g, '%20')}`, count = number => `${number} note${number === 1 ? '' : 's'}`;
  const all = [...folders].sort(([left], [right]) => (left === 'person' ? -1 : right === 'person' ? 1 : left.localeCompare(right))), listed = all.slice(0, 150), share = Math.floor(START_ROOM / Math.max(1, listed.length));
  const text = ['# Memory', '', 'Start here. This is a read-only copy of the memory Rex Desk keeps; edits here are lost.', 'Agents with Rex Desk tools use desk_memory_index, desk_memory_open, desk_memory_search and desk_memory_write instead.', 'Links in notes look like [[note name]], as in Obsidian. A note\'s file is named after it, inside its folder.', '', `${count(total)} in ${all.length} folder${all.length === 1 ? '' : 's'}.`, ''];
  for (const [folder, { count: held, main }] of listed) {
    const lines = [`## ${folder === 'person' ? 'About the person' : folder}`, `${count(held)} in [notes/${folder}](${link(folder)}/)`];
    let room = share - Buffer.byteLength(lines.join('\n')) - 40, shown = 0;
    for (const { note, file } of main) { const line = `- [${note.name}](${link(file)}): ${note.summary}`; room -= Buffer.byteLength(line) + 1; if (room < 0) break; lines.push(line); shown++; }
    if (shown < main.length) lines.push(`- ${main.length - shown} more main notes`);
    text.push(...lines, '');
  }
  if (all.length > listed.length) text.push(`${all.length - listed.length} more folders in [notes](notes/).`, '');
  return text.join('\n');
}

// Two computers changed one note: which copy wins, or a line merge. Each save carries the versions it grew from (lineage),
// so a copy that already holds the other's version simply wins. Otherwise added lines from both are kept, in order.
export function mergeNotes(local, remote) {
  if (!local || local.version === remote.version) return { take: local ? 'local' : 'remote' };
  if ((remote.lineage || []).includes(local.version)) return { take: 'remote' };
  if ((local.lineage || []).includes(remote.version)) return { take: 'local' };
  const newer = String(remote._v || '') > String(local._v || '') ? 'remote' : 'local';
  if (local.deleted || remote.deleted || local.body === remote.body) return { take: newer };
  const lines = String(local.body).split('\n'), have = new Set(lines);
  let at = -1;
  for (const line of String(remote.body).split('\n')) {
    const found = lines.indexOf(line, at + 1);
    if (have.has(line) && found >= 0) { at = found; continue; }
    if (have.has(line)) continue;
    lines.splice(at + 1, 0, line); at += 1; have.add(line);
  }
  const lineage = [...new Set([local.version, remote.version, ...(local.lineage || []), ...(remote.lineage || [])])].slice(0, VERSIONS * 2);
  const note = { ...local, body: lines.join('\n'), version: randomUUID(), baseVersion: local.version, lineage, updatedAt: now(), by: 'merge' };
  // A quiet join keeps its status: nobody will be asked, so it must not say it waits for the person's OK.
  const open = openDisputes(note, [local.body, remote.body]), ask = open.length ? disputeKey(open) : '';
  return { take: 'merged', ask, note: { ...note, status: ask && local.status === 'confirmed' ? 'asked' : local.status } };
}
