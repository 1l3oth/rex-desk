import { randomUUID } from 'node:crypto';
import { looksSecret } from './agent-notes.js';

export const LAYERS = ['user', 'project', 'manager', 'agent'];
export const MEMORY_KINDS = ['note', 'entry', 'rule', 'lesson', 'safety', 'howto', 'hub', 'stopped'];
export const KEEP_KINDS = new Set(['rule', 'lesson', 'safety']);
export const ACTIONS = ['commit', 'push', 'ui', 'release'];
export const BODY_CAP = 4096, SUMMARY_CAP = 160, VERSIONS = 30;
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
  constructor(store) { this.store = store; this.graph = null; store.on?.('change', event => { if (event?.kind === 'memnote') this.graph = null; }); }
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
    const saved = { id, layer, scope: layer === 'user' ? '' : String(scope), name: String(name).trim().slice(0, 120), summary: checked.summary, body: checked.text, kind, actions: checked.actions,
      status: input.status || before?.status || (kind === 'lesson' && source === 'eval' ? 'trial' : 'active'), source: source || before?.source || 'agent', version: randomUUID(),
      createdAt: before?.createdAt || now(), updatedAt: now(), by: String(by).slice(0, 40), ...(why ? { why: String(why).slice(0, 200) } : {}) };
    this.store.put('memnote', id, saved); this.graph = null; return saved;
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
}
