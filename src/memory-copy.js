import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { BODY_CAP, noteId, splitSections } from './linked-memory.js';
import { PERSON_SECTIONS } from './memory.js';
import { brainOf } from './shadow-clone.js';

// The one-time copy of today's memory into linked notes. Each source is remembered by a fingerprint, so it can run again
// and copies only what changed. The old files and records are never touched: they stay as the backup.
const SAFETY = /\b(push|pushes|pushed|delet\w*|secret\w*|passwords?|tokens?|api keys?|money|pay\w*|charge\w*|refund\w*|customer data|customers?'? (?:data|databases?)|force)\b/i;
const ACTION_WORDS = { commit: /\bcommits?\b/i, push: /\bpush(?:es|ed)?\b/i, ui: /\b(ui|screens?|design|layout|css|page|pages)\b/i, release: /\b(release|ship|shipping|version)\b/i };
const VAULT_SKIP = new Set(['.obsidian', '.git', '.trash', 'node_modules']);
export const VAULT_LIMIT = 20000;
const hash = text => createHash('sha256').update(String(text)).digest('hex').slice(0, 24);
const read = file => { try { return readFileSync(file, 'utf8'); } catch { return ''; } };
const words = (text, count = 8) => String(text).replace(/\[\[|\]\]/g, '').replace(/[^\p{L}\p{N}' -]+/gu, ' ').trim().split(/\s+/).slice(0, count).join(' ');
const actionsOf = text => Object.entries(ACTION_WORDS).filter(([, pattern]) => pattern.test(text)).map(([action]) => action);
const ruleKind = (text, plain) => (SAFETY.test(text) ? 'safety' : plain);

// A body over 4 KB is split by ## headings under a hub, then by paragraphs into numbered parts, so nothing is cut.
export function pieces(name, body) {
  const text = String(body || '').replace(/\r\n/g, '\n').trim();
  if (Buffer.byteLength(text) <= BODY_CAP) return { notes: [{ name, body: text }] };
  const { hub, children } = splitSections(name, text);
  const parts = children.length ? children : [{ name, body: text }], out = [];
  for (const part of parts) {
    if (Buffer.byteLength(part.body) <= BODY_CAP) { out.push(part); continue; }
    let chunk = '', n = 1;
    const flush = () => { if (chunk.trim()) out.push({ name: `${part.name} (part ${n++})`, body: chunk.trim() }); chunk = ''; };
    for (const para of part.body.split(/\n{2,}/)) {
      for (let rest = para; rest;) {
        const room = BODY_CAP - Buffer.byteLength(chunk) - 4;
        if (Buffer.byteLength(rest) <= room) { chunk += `${rest}\n\n`; rest = ''; continue; }
        if (chunk.trim()) { flush(); continue; }
        const cut = rest.slice(0, Math.floor(BODY_CAP / 4)); chunk = cut; rest = rest.slice(cut.length); flush();
      }
    }
    flush();
  }
  const head = children.length ? hub.split('\n').filter(line => !line.startsWith('- [[')).join('\n').trim() : '';
  return { hub: [head, ...out.map(part => `- [[${part.name}]]`)].filter(Boolean).join('\n'), notes: out };
}

export class MemoryCopy {
  constructor(desk) { this.desk = desk; this.store = desk.store; this.linked = desk.linked; }
  // Every source today, each with a key, its text (for the fingerprint) and the notes it becomes.
  sources() {
    const list = [], store = this.store, memory = this.desk.memory;
    const agentName = id => (id === 'main' ? 'Rex Agent' : store.get('specialist', id)?.name || id);
    for (const note of store.list('agentnote')) {
      if (!note.text?.trim() || !['soul', 'memory'].includes(note.kind)) continue;
      const scope = note.id.slice(0, note.id.lastIndexOf(':'));
      if (store.get('specialist', scope)?.shadowOf) continue;
      const history = store.list('agentnotehist').filter(item => item.id.startsWith(`${note.id}:`)).sort((left, right) => String(left.replacedAt).localeCompare(String(right.replacedAt)));
      list.push({ key: `agentnote:${note.id}`, text: note.text, notes: () => {
        if (note.kind === 'soul') return [{ layer: 'agent', scope, name: `Who I am (${agentName(scope)})`, body: note.text, kind: 'entry', history }];
        // Memory is one note per ## section under a hub, whatever its size.
        const { hub, children } = splitSections('My notes', note.text);
        if (!children.length) { const split = pieces('My notes', note.text); return split.hub ? [{ layer: 'agent', scope, name: 'My notes', body: split.hub, kind: 'hub', history }, ...split.notes.map(part => ({ layer: 'agent', scope, name: part.name, body: part.body }))] : [{ layer: 'agent', scope, name: 'My notes', body: split.notes[0].body, history }]; }
        const parts = children.flatMap(child => pieces(child.name, child.body).notes);
        const head = hub.split('\n').filter(line => !line.startsWith('- [[')).join('\n').trim();
        return [{ layer: 'agent', scope, name: 'My notes', body: [head, ...parts.map(part => `- [[${part.name}]]`)].filter(Boolean).join('\n'), kind: 'hub', history }, ...parts.map(part => ({ layer: 'agent', scope, name: part.name, body: part.body }))];
      } });
    }
    for (const agent of store.list('specialist')) {
      if (agent.shadowOf) continue;
      for (const lesson of agent.lessons || []) {
        const text = String(lesson.text || '').trim(); if (!text) continue;
        // A trial lesson (from the eval or a teammate's review) is not the person's yet: the daily check-in asks about it.
        const trial = Boolean(lesson.trial), teammate = trial && /review|teammate/i.test(String(lesson.by || ''));
        list.push({ key: `lesson:${agent.id}:${hash(text)}`, text: `${text}${trial ? '|trial' : ''}`, notes: () => [{ layer: 'agent', scope: agent.id, name: `Lesson: ${words(text)}`, body: text, kind: ruleKind(text, 'lesson'), actions: actionsOf(text), source: trial ? (teammate ? 'teammate' : 'eval') : 'person', status: trial ? 'trial' : 'active', at: lesson.at || '' }] });
      }
    }
    const person = read(memory.file('user.md'));
    for (const [title, body] of this.sections(person)) {
      list.push({ key: `user.md:${title}`, text: body, notes: () => pieces(title, body).notes.map(part => ({ layer: 'user', name: part.name, body: part.body, source: 'person' })) });
    }
    for (const project of memory.list()) {
      const slug = project.slug, page = read(memory.file('projects', `${slug}.md`));
      if (page.trim()) list.push({ key: `project:${slug}`, text: page, notes: () => this.projectNotes(slug, page) });
      for (const line of read(memory.file('workflows', `${slug}.md`)).split('\n').filter(item => item.startsWith('- '))) {
        const rule = line.slice(2).replace(/\s+\(\d{4}-\d{2}-\d{2}[^)]*\)$/, '').trim(), day = /\((\d{4}-\d{2}-\d{2})[^)]*\)$/.exec(line)?.[1] || ''; if (!rule) continue;
        list.push({ key: `workflow:${slug}:${hash(rule)}`, text: rule, notes: () => [{ layer: 'project', scope: slug, name: `Rule: ${words(rule)}`, body: rule, kind: ruleKind(rule, 'rule'), actions: actionsOf(rule), source: 'person', at: day ? `${day}T00:00:00.000Z` : '' }] });
      }
    }
    for (const run of store.list('run')) {
      const file = run.workNotes?.file, agent = run.roomAgent || run.specialistId || (run.main ? 'main' : '');
      if (!file || !agent || !existsSync(file)) continue;
      const text = read(file).trim(), task = run.workNotes.taskId ? store.get('task', run.workNotes.taskId) : null;
      if (!text) continue;
      const label = task ? `#${task.taskNumber || task.externalId} ${task.titleEn || task.title}` : run.title || run.id;
      list.push({ key: `worknotes:${path.basename(file)}`, text, notes: () => [{ layer: 'agent', scope: brainOf(store, agent), name: `Where I stopped: ${words(label, 10)}`, body: pieces('x', text).notes[0].body, kind: 'stopped' }] });
    }
    for (const file of this.vaultFiles()) {
      list.push({ key: `vault:${file.relative}`, text: null, file: file.full, notes: () => {
        const body = read(file.full).replace(/^---\n[\s\S]*?\n---\n/, '').trim(); if (!body) return [];
        const split = pieces(file.name, body), source = 'vault';
        return split.hub ? [{ layer: 'user', name: file.name, body: split.hub, kind: 'hub', source }, ...split.notes.map(part => ({ layer: 'user', name: part.name, body: part.body, source }))] : [{ layer: 'user', name: file.name, body: split.notes[0].body, source }];
      } });
    }
    return list;
  }
  sections(text) {
    const out = [], titles = new Set(Object.values(PERSON_SECTIONS));
    for (const part of String(text || '').split(/\n(?=## )/)) {
      const heading = /^## (.+)\n/.exec(part); if (!heading) continue;
      const body = part.slice(heading[0].length).trim(); if (body && (titles.has(heading[1].trim()) || /^- /m.test(body))) out.push([heading[1].trim(), body]);
    }
    return out;
  }
  projectNotes(slug, page) {
    const part = title => { const at = page.indexOf(`\n## ${title}`); if (at < 0) return ''; const rest = page.slice(at + title.length + 4); const end = rest.search(/\n## /); return (end < 0 ? rest : rest.slice(0, end)).trim(); };
    const facts = page.split('\n').filter(line => /^- (Path|Remote|Branch when scanned|Stack):/.test(line)).join('\n');
    const notes = [], put = (name, body, kind = 'note') => { for (const item of pieces(name, body).notes) notes.push({ layer: 'project', scope: slug, name: item.name, body: item.body, kind }); };
    put(`${slug}: about`, [part('What it is for'), facts].filter(Boolean).join('\n\n'));
    const run = [part('Set up, test, run'), part('The project\'s own instructions')].filter(Boolean).join('\n\n'); if (run) put(`${slug}: how to run`, run, 'howto');
    const agents = part('Notes from agents').replace(/<!--[^>]*-->/g, '').trim(); if (agents) put(`${slug}: notes from agents`, agents);
    return notes;
  }
  vaultFolder() { return /Where:\s*`([^`]+)`/.exec(this.desk.memory.secondBrain() || '')?.[1] || ''; }
  vaultFiles() {
    const root = this.vaultFolder(); if (!root || !existsSync(root)) return [];
    const out = [];
    const walk = folder => {
      let entries; try { entries = readdirSync(folder, { withFileTypes: true }); } catch { return; }
      for (const entry of entries) {
        if (out.length >= VAULT_LIMIT) return;
        const full = path.join(folder, entry.name);
        if (entry.isDirectory()) { if (!VAULT_SKIP.has(entry.name) && !entry.name.startsWith('.')) walk(full); continue; }
        if (entry.isFile() && entry.name.toLowerCase().endsWith('.md')) out.push({ full, relative: path.relative(root, full).split(path.sep).join('/'), name: entry.name.slice(0, -3) });
      }
    };
    walk(root); return out;
  }
  fingerprint(source) {
    if (source.text !== null) return hash(source.text);
    try { const stat = statSync(source.file); return hash(`${stat.size}:${stat.mtimeMs}`); } catch { return ''; }
  }
  // Copies every new or changed source. Returns what it did; nothing that was copied before is copied again.
  run() {
    const made = { copied: 0, same: 0, skipped: [], notes: 0 }, taken = new Map();
    const sources = this.sources();
    for (const source of sources) {
      const print = this.fingerprint(source), before = this.store.get('memsource', source.key);
      if (before && before.hash === print && (before.notes || []).every(id => this.linked.get(id))) { made.same++; for (const id of before.notes || []) taken.set(id, source.key); continue; }
      const ids = [], problems = [];
      for (const note of source.notes()) {
        let { name } = note, id = noteId(note.layer, note.scope || '', name);
        if (taken.has(id) && taken.get(id) !== source.key) { name = `${name} (${source.key.split(':').slice(1).join(':').replace(/\.md$/, '')})`.slice(0, 120); id = noteId(note.layer, note.scope || '', name); }
        try {
          const saved = this.linked.save({ ...note, name, source: note.source || 'migration' }, { by: 'Rex Desk', why: 'Copied from the old memory' });
          if (note.history?.length && !this.linked.versions(saved.id).length) for (const old of note.history) this.store.put('memversion', `${saved.id}|${old.id}`, { id: `${saved.id}|${old.id}`, noteId: saved.id, body: old.text, summary: '', by: old.by, at: old.at, replacedAt: old.replacedAt, replacedBy: old.replacedBy });
          // A copied rule keeps the day the person gave it, so the rule check's last-14-days window means what it says.
          if (note.at && !Number.isNaN(Date.parse(note.at)) && saved.createdAt !== note.at) this.store.put('memnote', saved.id, { ...saved, createdAt: note.at });
          ids.push(saved.id); taken.set(saved.id, source.key); made.notes++;
        } catch (error) { problems.push(`${name}: ${error.message}`); }
      }
      this.store.put('memsource', source.key, { id: source.key, hash: print, notes: ids, problems, at: new Date().toISOString() });
      if (problems.length) made.skipped.push({ key: source.key, problems }); else made.copied++;
    }
    // A lesson or rule the person replaced (desk_learn with replaces) is gone from its card or file: its note goes too, with its versions kept.
    const live = new Set(sources.map(source => source.key)), agents = new Set(this.store.list('specialist').map(agent => agent.id));
    for (const kept of this.store.list('memsource')) {
      if (live.has(kept.id)) continue;
      const [kind, owner] = kept.id.split(':');
      const gone = (kind === 'lesson' && agents.has(owner)) || (kind === 'workflow' && existsSync(this.desk.memory.file('workflows', `${owner}.md`)));
      if (!gone) continue;
      for (const id of kept.notes || []) if (!taken.has(id)) { try { this.linked.remove(id, { by: 'person' }); made.retired = (made.retired || 0) + 1; } catch { /* already gone */ } }
      this.store.delete('memsource', kept.id);
    }
    return made;
  }
  // The check: every source has a matching fingerprint, every note it made is there, and nothing failed silently.
  // A source a note could not take (a secret in it) counts as checked: it stays only in the old files, named in the report.
  check() {
    const sources = this.sources(), missing = [], changed = [], left = [];
    let notes = 0;
    for (const source of sources) {
      const kept = this.store.get('memsource', source.key);
      if (!kept) { missing.push(source.key); continue; }
      if (kept.hash !== this.fingerprint(source)) changed.push(source.key);
      const gone = (kept.notes || []).filter(id => !this.linked.get(id)); if (gone.length) missing.push(...gone);
      notes += (kept.notes || []).length; if (kept.problems?.length) left.push({ key: source.key, problems: kept.problems });
    }
    return { clean: !missing.length && !changed.length, sources: sources.length, notes, missing, changed, left };
  }
  // Copy, check, and switch only on a clean check. Safe to run again at any start.
  copyAndCheck() {
    // The copy runs on one computer; another one receives its notes through sync and switches without copying again.
    const before0 = this.store.get('meta', 'linked-memory') || {};
    if (!before0.switchedAt && this.linked.notes().some(note => note.source === 'migration' && note.node && note.node !== this.store.nodeId)) {
      const at = new Date().toISOString(); this.store.put('meta', 'linked-memory', { ...before0, at, clean: true, switchedAt: at, received: true });
      return { copied: null, checked: null, switched: true, received: true };
    }
    const copied = this.run(), checked = this.check();
    const state = { at: new Date().toISOString(), clean: checked.clean, sources: checked.sources, notes: checked.notes, left: checked.left.length, missing: checked.missing.slice(0, 20), changed: checked.changed.slice(0, 20) };
    const before = this.store.get('meta', 'linked-memory') || {};
    this.store.put('meta', 'linked-memory', { ...before, ...state, switchedAt: before.switchedAt || (checked.clean ? state.at : '') });
    return { copied, checked, switched: Boolean(before.switchedAt || checked.clean) };
  }
  switched() { return Boolean(this.store.get('meta', 'linked-memory')?.switchedAt); }
}
