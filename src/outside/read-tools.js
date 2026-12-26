// The only tools Codex has in a locked talk: read, list and search inside one folder. Started as: node read-tools.js <folder>
import path from 'node:path';
import { closeSync, fstatSync, lstatSync, openSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { insidePath } from './text.js';

const OUTSIDE = 'Only files inside this folder can be read.';
const MOST = { bytes: 2 * 1024 * 1024, lines: 2000, letters: 60000, names: 500, hits: 200, files: 20000 };

const resolved = (root, wanted) => {
  const full = insidePath(root, wanted || '.');
  if (!full) throw new Error(OUTSIDE);
  return full;
};
function textOf(root, full) {
  const file = openSync(full, 'r');
  try {
    // Looked at again on what was opened: the name may lead elsewhere by now.
    const opened = fstatSync(file), named = lstatSync(full);
    if (!opened.isFile() || named.isSymbolicLink() || opened.ino !== named.ino || opened.nlink > 1 || insidePath(root, path.relative(realpathSync.native(root), realpathSync.native(full))) !== full) throw new Error(OUTSIDE);
    if (opened.size > MOST.bytes) throw new Error('This file is too large to read.');
    const bytes = readFileSync(file);
    if (bytes.includes(0)) throw new Error('This is not a text file.');
    return bytes.toString('utf8');
  } finally { closeSync(file); }
}
// Links are not followed and not named.
function* files(folder, seen = { count: 0 }) {
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    if (++seen.count > MOST.files) return;
    const full = path.join(folder, entry.name);
    if (entry.isDirectory()) yield* files(full, seen); else if (entry.isFile()) yield full;
  }
}

export const readTools = root => {
  const base = () => resolved(root, '.'), shown = full => path.relative(base(), full).replaceAll('\\', '/') || '.';
  return {
    desk_list_files: ({ path: wanted } = {}) => {
      const entries = readdirSync(resolved(root, wanted), { withFileTypes: true }).filter(entry => entry.isFile() || entry.isDirectory());
      return entries.slice(0, MOST.names).map(entry => `${entry.name}${entry.isDirectory() ? '/' : ''}`).join('\n') || '(empty)';
    },
    desk_read_file: ({ path: wanted, from = 1 }) => {
      const lines = textOf(root, resolved(root, wanted)).split('\n'), start = Math.max(1, Math.trunc(from) || 1);
      const part = lines.slice(start - 1, start - 1 + MOST.lines).join('\n').slice(0, MOST.letters);
      return start - 1 + MOST.lines < lines.length || part.length === MOST.letters ? `${part}\n(cut: the file has ${lines.length} lines)` : part;
    },
    // Plain words, not a pattern: a pattern can take minutes.
    desk_search_files: ({ words, path: wanted }) => {
      const wantedWords = String(words || '').toLowerCase(), from = resolved(root, wanted), hits = [];
      if (!wantedWords) return 'Nothing to search for.';
      for (const file of lstatSync(from).isFile() ? [from] : files(from)) {
        let text; try { text = textOf(root, resolved(root, path.relative(base(), file))); } catch { continue; }
        for (const [index, line] of text.split('\n').entries()) if (line.toLowerCase().includes(wantedWords)) { hits.push(`${shown(file)}:${index + 1}: ${line.trim().slice(0, 200)}`); if (hits.length >= MOST.hits) return hits.join('\n'); }
      }
      return hits.join('\n') || 'Not found.';
    },
  };
};

const INPUT = {
  desk_list_files: { description: 'List the files of a folder.', inputSchema: { path: z.string().optional() } },
  desk_read_file: { description: 'Read a text file, from a line number if given.', inputSchema: { path: z.string(), from: z.number().optional() } },
  desk_search_files: { description: 'Find the lines that hold some words.', inputSchema: { words: z.string(), path: z.string().optional() } },
};
export const READ_TOOLS = Object.keys(INPUT);

// Compared as real paths: an app folder reached through a link would otherwise start nothing.
if (process.argv[1] && realpathSync.native(process.argv[1]) === realpathSync.native(fileURLToPath(import.meta.url))) {
  const server = new McpServer({ name: 'rex_read', version: '1.0.0' }), tools = readTools(process.argv[2]);
  for (const [name, config] of Object.entries(INPUT)) server.registerTool(name, { ...config, annotations: { readOnlyHint: true } }, async input => {
    try { return { content: [{ type: 'text', text: tools[name](input) }] }; }
    catch (error) { return { isError: true, content: [{ type: 'text', text: error.code ? OUTSIDE : error.message }] }; }
  });
  await server.connect(new StdioServerTransport());
}
