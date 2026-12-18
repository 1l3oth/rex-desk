import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync, rmSync, chmodSync, rmdirSync } from 'node:fs';
import path from 'node:path';
import { looksSecret } from './agent-notes.js';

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
  constructor(store, { onNote = null } = {}) { this.store = store; this.graph = null; store.on?.('change', event => { if (event?.kind === 'memnote') { this.graph = null; onNote?.(); } }); }
  get(id) { const note = this.store.get('memnote', id); return note && !note.deleted ? note : null; }
  notes() { return this.store.list('memnote').filter(note => !note.deleted); }
  check({ layer, scope = '', name, summary = '', body = '', kind = 'note', actions = [] }) {
    if (!LAYERS.includes(layer)) throw new Error(`Pick a layer: ${LAYERS.join(', ')}.`);
    if (layer !== 'user' && !String(scope).trim()) throw new Error(`A ${layer} note needs its ${layer === 'project' ? 'project' : layer === 'agent' ? 'agent' : 'team'}.`);
    if (!slugOf(name)) throw new Error('Give the note a name.');
    if (!MEMORY_KINDS.includes(kind)) throw new Error(`Pick a kind: ${MEMORY_KINDS.join(', ')}.`);
    const text = String(body).replace(/\r\n/g, '\n').trim(), line = String(summary || text.split('\n').find(item => item.trim()) || '').replace(/^[#>*\-\s]+/, '').replace(/\s+/g, ' ').trim();
    if (!text) throw new Error('Write what the note says.');
    if (Buffer.byteLength(text) > BODY_CAP) throw new Error(`That note is ${Math.ceil(Buffer.byteLength(text) / 1024)} KB; a note holds 4 KB. Split it into linked notes (one per ## section) under a hub note.`);
    if (looksSecret(text) || looksSecret(line) || looksSecret(name)) throw new Error('That looks like a key, token or password. Never keep secrets in memory; write where it is kept instead.');
    const tags = [...new Set([].concat(actions || []).map(String))];
    const unknown = tags.find(tag => !ACTIONS.includes(tag)); if (unknown) throw new Error(`Unknown action "${unknown}". Use: ${ACTIONS.join(', ')}.`);
    return { text, summary: line.length > SUMMARY_CAP ? `${line.slice(0, SUMMARY_CAP - 1)}…` : line, actions: tags };
  }
  save(input, { by = '', why = '' } = {}) {
    const { layer, scope = '', name, kind = 'note', source = '' } = input, checked = this.check(input);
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
  resolve(name, from) {
    const slug = slugOf(name), candidates = [noteId(from.layer, from.scope, name)];
    if (from.layer === 'agent' || from.layer === 'manager') candidates.push(...this.notes().filter(note => note.layer === 'project' && slugOf(note.name) === slug).map(note => note.id));
    candidates.push(noteId('user', '', name));
    return candidates.find(id => this.get(id)) || this.notes().find(note => slugOf(note.name) === slug)?.id || '';
  }
  links() {
    if (this.graph) return this.graph;
    const out = new Map(), back = new Map(), wanted = new Map();
    for (const note of this.notes()) {
      const targets = [];
      for (const name of linkNames(note.body)) {
        const target = this.resolve(name, note);
        if (!target) { const slug = slugOf(name); if (!wanted.has(slug)) wanted.set(slug, { name, from: [] }); wanted.get(slug).from.push(note.id); continue; }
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
    const { out } = this.links(), underHub = new Set(plain.filter(note => note.kind === 'hub').flatMap(hub => out.get(hub.id) || []));
    const order = { agent: 0, project: 1, manager: 2, user: 3 }, line = note => `- [[${note.name}]]${note.kind === 'note' ? '' : ` (${note.kind})`}${note.status === 'asked' ? ' (waits for the person\'s OK)' : ''}: ${note.summary}`;
    const byRecent = (left, right) => (order[left.layer] - order[right.layer]) || String(right.updatedAt).localeCompare(String(left.updatedAt));
    const render = (list, more) => {
      const groups = new Map();
      for (const note of [...list].sort(byRecent)) { const key = `${note.layer}|${note.scope}`; if (!groups.has(key)) groups.set(key, []); groups.get(key).push(note); }
      const text = [...groups].map(([key, items]) => { const [layer, scope] = key.split('|'); return [`## ${LAYER_TITLE[layer]}${scope && layer !== 'agent' ? `: ${label(layer, scope)}` : ''}`, ...items.map(line)].join('\n'); });
      if (keep.length) text.push(`${keep.length} rule${keep.length === 1 ? '' : 's'} and lessons: the ones that fit your work come to you before you act; desk_memory_search finds the rest.`);
      if (more) text.push(`${more} more note${more === 1 ? '' : 's'}: desk_memory_search finds them.`);
      return text.join('\n\n');
    };
    let list = plain, text = render(list, 0);
    if (tokensOf(text) > budget) { list = plain.filter(note => !underHub.has(note.id)); text = render(list, plain.length - list.length); }
    while (tokensOf(text) > budget && list.length) { list = [...list].sort(byRecent); list.pop(); text = render(list, plain.length - list.length); }
    return { text, notes: list.length, folded: plain.length - list.length, rules: keep.length, tokens: tokensOf(text) };
  }
  // A read-only markdown copy for any AI or for Obsidian: START.md lists every note, each a link to its file.
  exportMarkdown(directory, { label = (layer, scope) => scope } = {}) {
    const notesDir = path.join(directory, 'notes'), wanted = new Map(), lines = new Map();
    for (const note of [...this.notes()].sort((left, right) => left.name.localeCompare(right.name))) {
      const folder = note.layer === 'user' ? 'person' : `${note.layer}-${fileName(label(note.layer, note.scope))}`;
      let file = path.join(folder, `${fileName(note.name)}.md`); for (let n = 2; wanted.has(file); n++) file = path.join(folder, `${fileName(note.name)} ${n}.md`);
      wanted.set(file, `---\nlayer: ${note.layer}\nkind: ${note.kind}\nstatus: ${note.status}\nupdated: ${note.updatedAt}\n---\n# ${note.name}\n\n${note.body}\n`);
      if (!lines.has(folder)) lines.set(folder, []); lines.get(folder).push(`- [${note.name}](notes/${file.split(path.sep).join('/').replace(/ /g, '%20')})${note.kind === 'note' ? '' : ` (${note.kind})`}: ${note.summary}`);
    }
    const put = (file, text) => { if (existsSync(file)) { if (readFileSync(file, 'utf8') === text) return false; chmodSync(file, 0o644); } mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, text); chmodSync(file, 0o444); return true; };
    let changed = 0; for (const [file, text] of wanted) if (put(path.join(notesDir, file), text)) changed++;
    const sweep = folder => { if (!existsSync(folder)) return; for (const entry of readdirSync(folder, { withFileTypes: true })) { const full = path.join(folder, entry.name); if (entry.isDirectory()) { sweep(full); if (!readdirSync(full).length) rmdirSync(full); } else if (!wanted.has(path.relative(notesDir, full))) { chmodSync(full, 0o644); rmSync(full); changed++; } } };
    sweep(notesDir);
    const start = ['# Memory', '', 'Start here. This is a read-only copy of the memory Rex Desk keeps; edits here are lost.', 'Agents with Rex Desk tools use desk_memory_index, desk_memory_open, desk_memory_search and desk_memory_write instead.', 'Links in notes look like [[note name]], as in Obsidian.', '',
      ...[...lines].sort(([left], [right]) => left.localeCompare(right)).flatMap(([folder, items]) => [`## ${folder === 'person' ? 'About the person' : folder}`, ...items, ''])].join('\n');
    put(path.join(directory, 'START.md'), start);
    return { notes: wanted.size, changed };
  }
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
  return { take: 'merged', note: { ...local, body: lines.join('\n'), version: randomUUID(), baseVersion: local.version, lineage, updatedAt: now(), by: 'merge', status: local.status === 'confirmed' ? 'asked' : local.status } };
}
