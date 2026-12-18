import { readdirSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

const MAX_NOTES = 1500, MAX_BYTES = 80000, KEEP_MS = 5 * 60000, SKIP = new Set(['node_modules', 'attachments', 'output', 'raw', 'Clippings']);
const GROUPS = { 'How to explain things to me': 'explain', Personality: 'personality', Likes: 'likes', Dislikes: 'dislikes', 'How they work': 'works', 'About them': 'about' };
const clean = text => String(text || '').replace(/\s*\(\d{4}-\d{2}-\d{2}[^)]*\)\s*$/, '').trim();
const short = (text, size = 46) => { const one = clean(text).replace(/\s+/g, ' '); return one.length > size ? `${one.slice(0, size - 1)}…` : one; };

function vaultFiles(root) {
  const found = [], walk = (folder, depth) => {
    if (found.length >= MAX_NOTES || depth > 8) return;
    let entries; try { entries = readdirSync(folder, { withFileTypes: true }); } catch { return; }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (found.length >= MAX_NOTES) return;
      if (entry.name.startsWith('.')) continue;
      const full = path.join(folder, entry.name);
      if (entry.isDirectory()) { if (!SKIP.has(entry.name)) walk(full, depth + 1); }
      else if (entry.name.toLowerCase().endsWith('.md')) found.push(full);
    }
  };
  walk(path.join(root, 'wiki'), 0);
  walk(root, 0);
  return [...new Set(found)];
}

const cache = new Map();
export function vaultGraph(root, { now = Date.now() } = {}) {
  if (!root) return Promise.resolve({ nodes: [], links: [], total: 0 });
  const cached = cache.get(root); if (cached && now - cached.at < KEEP_MS) return cached.graph;
  const graph = readVault(root).catch(() => ({ nodes: [], links: [], total: 0 }));
  cache.set(root, { at: now, graph });
  return graph;
}
async function readVault(root) {
  let total = 0; try { if (!statSync(root).isDirectory()) return { nodes: [], links: [], total: 0 }; } catch { return { nodes: [], links: [], total: 0 }; }
  const files = vaultFiles(root), byName = new Map(), nodes = [], links = [];
  for (const file of files) {
    const name = path.basename(file, path.extname(file)), key = name.toLowerCase();
    if (byName.has(key)) continue;
    const relative = path.relative(root, file).replaceAll('\\', '/');
    const node = { id: `note:${relative.toLowerCase()}`, kind: 'note', label: name, group: relative.split('/').slice(0, -1).join('/') || 'vault', file };
    byName.set(key, node); nodes.push(node);
  }
  total = nodes.length;
  const texts = new Array(nodes.length);
  for (let from = 0; from < nodes.length; from += 96) await Promise.all(nodes.slice(from, from + 96).map((node, offset) => readFile(node.file, 'utf8').then(text => { texts[from + offset] = text.slice(0, MAX_BYTES); }, () => {})));
  for (const [position, node] of nodes.entries()) {
    const text = texts[position]; if (text === undefined) continue;
    node.text = text.replace(/^---[\s\S]*?---\s*/, '').replace(/[#>*`_]/g, '').replace(/\s+/g, ' ').trim().slice(0, 320);
    const seen = new Set();
    for (const match of text.matchAll(/\[\[([^\]|#\n]+)(?:#[^\]|\n]*)?(?:\|[^\]\n]*)?\]\]/g)) {
      const target = byName.get(path.basename(match[1].trim()).toLowerCase());
      if (target && target !== node && !seen.has(target.id)) { seen.add(target.id); links.push([node.id, target.id]); }
    }
  }
  return { nodes, links, total };
}

// The graph from linked memory: every note and link in the database (no 1,500-note cap), each with the time it appeared,
// so the page can replay how the memory grew. Notes nobody wrote yet (wanted) show faintly.
export function memoryGraph(linked) {
  const notes = linked.notes().filter(note => note.status !== 'archived'), { out, wanted } = linked.links(), at = new Map(notes.map(note => [note.id, note.createdAt || note.updatedAt || '']));
  const kindOf = note => (['rule', 'lesson', 'safety'].includes(note.kind) ? 'lesson' : 'note');
  const nodes = notes.map(note => ({ id: `mem:${note.id}`, kind: kindOf(note), label: note.name, text: note.summary, group: note.layer, at: at.get(note.id), parent: note.layer === 'agent' ? `agent:${note.scope}` : note.layer === 'user' ? 'brain' : `project:${note.scope}` }));
  const links = [];
  for (const [from, targets] of out) for (const to of targets) if (at.has(from) && at.has(to)) links.push([`mem:${from}`, `mem:${to}`, [at.get(from), at.get(to)].sort().at(-1)]);
  for (const [slug, item] of wanted) { const id = `wanted:${slug}`; nodes.push({ id, kind: 'wanted', label: item.name, text: 'Linked to, not written yet.', group: 'wanted', at: item.from.map(from => at.get(from)).filter(Boolean).sort()[0] || '' }); for (const from of item.from) if (at.has(from)) links.push([`mem:${from}`, id, at.get(from)]); }
  return { nodes, links };
}

export async function knowledgeGraph({ profile = {}, name = 'You', agents = [], brainPath = '', memory = null } = {}) {
  const nodes = [{ id: 'you', kind: 'you', label: name || 'You' }], links = [], ids = new Set(['you']);
  const add = (node, parent) => { if (!ids.has(node.id)) { ids.add(node.id); nodes.push(node); } if (parent) links.push([parent, node.id]); return node.id; };
  for (const section of memory ? [] : profile.sections || []) {
    const group = GROUPS[section.title] || section.title.toLowerCase().replace(/\W+/g, '-');
    const hub = add({ id: `kind:${group}`, kind: 'branch', label: section.title === 'About them' ? 'About you' : section.title === 'How they work' ? 'How you work' : section.title, group }, 'you');
    section.items.forEach((item, index) => add({ id: `fact:${group}:${index}`, kind: 'fact', label: short(item), text: clean(item), group }, hub));
  }
  for (const project of profile.projects || []) add({ id: `project:${project.slug}`, kind: 'project', label: project.name || project.slug, text: project.purpose || '', group: 'project' }, 'you');
  for (const agent of agents) {
    const id = add({ id: `agent:${agent.id}`, kind: 'agent', label: agent.name, text: agent.purpose || '', group: 'agent', agent: agent.id }, 'you');
    if (agent.project) { add({ id: `project:${agent.project}`, kind: 'project', label: agent.project, group: 'project' }); links.push([id, `project:${agent.project}`]); }
    if (!memory) (agent.lessons || []).forEach((lesson, index) => add({ id: `lesson:${agent.id}:${index}`, kind: 'lesson', label: short(lesson), text: clean(lesson), group: 'lesson' }, id));
  }
  if (memory) {
    const linked = new Set(memory.links.flatMap(([from, to]) => [from, to]));
    if (memory.nodes.some(node => node.parent === 'brain')) add({ id: 'brain', kind: 'brain', label: 'Memory', text: `${memory.nodes.length} notes`, group: 'brain' }, 'you');
    for (const node of memory.nodes) {
      const { parent, ...rest } = node; add(rest);
      if (parent && !linked.has(node.id)) { if (parent.startsWith('project:') && !ids.has(parent)) add({ id: parent, kind: 'project', label: parent.slice(8), group: 'project' }, 'you'); if (ids.has(parent)) links.push([parent, node.id]); }
    }
    links.push(...memory.links);
    return { nodes, links, brain: null, memory: true };
  }
  const vault = await vaultGraph(brainPath);
  if (vault.nodes.length) {
    const linked = new Set(vault.links.flat());
    const hub = add({ id: 'brain', kind: 'brain', label: 'Second brain', text: `${vault.total} notes in ${brainPath}`, group: 'brain' }, 'you');
    for (const note of vault.nodes) {
      add({ id: note.id, kind: 'note', label: note.label, text: note.text, group: note.group, file: note.file });
      const project = /(?:^|\/)project\/([^/]+)/.exec(note.group)?.[1];
      if (project && ids.has(`project:${project}`)) links.push([`project:${project}`, note.id]);
      else if (!linked.has(note.id) || /^wiki$/.test(note.group) && /^index$/i.test(note.label)) links.push([hub, note.id]);
    }
    links.push(...vault.links);
  }
  return { nodes: nodes.map(({ file, ...node }) => ({ ...node, ...(file ? { file } : {}) })), links, brain: brainPath ? { path: brainPath, notes: vault.total, limit: MAX_NOTES } : null };
}
