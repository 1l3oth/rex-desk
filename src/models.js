import { resolveCommand } from './processes.js';

// Claude Code lists a family by a bare name ("opus"), which always runs the newest one; an id with a version never moves. "[1m]" at the end is a size, not a version.
const claudeRow = item => item.id === 'default' ? item : /\d/.test(item.id.replace(/\[.*$/, '')) ? { ...item, pinned: true } : { ...item, follows: item.label.replace(/\s*[\d([].*$/, '') || item.label };

const versionOf = label => (/\d+(?:\.\d+)*/.exec(label)?.[0] || '').split('.').map(Number);
const familyOf = label => label.toLowerCase().replace(/\d+(?:\.\d+)*/, '').replace(/[\s\-_]+/g, ' ').trim();
const newer = (left, right) => { for (let at = 0; at < Math.max(left.length, right.length); at++) { const gap = (left[at] || 0) - (right[at] || 0); if (gap) return gap > 0; } return false; };
// The newest of each family first, then the older ones in the AI's own order.
export function newestFirst(items) {
  const heads = new Map();
  for (const item of items) { const family = familyOf(item.label), best = heads.get(family); if (!best || newer(versionOf(item.label), versionOf(best.label))) heads.set(family, item); }
  const first = new Set(heads.values());
  return [...items.filter(item => first.has(item)), ...items.filter(item => !first.has(item))];
}

export async function fetchModels({ env = process.env, sdk, timeoutMs = 30000 } = {}) {
  const { query } = sdk || await import('@anthropic-ai/claude-agent-sdk');
  const controller = new AbortController();
  // eslint-disable-next-line require-yield
  const idle = (async function* () { await new Promise(resolve => controller.signal.addEventListener('abort', resolve, { once: true })); })();
  const executable = resolveCommand('claude');
  const session = query({ prompt: idle, options: { env, abortController: controller, ...(executable.command.includes('/') || executable.command.includes('\\') ? { pathToClaudeCodeExecutable: executable.command } : {}) } });
  let timer;
  try {
    const list = await Promise.race([session.supportedModels(), new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Claude Code did not list its models in time.')), timeoutMs); })]);
    return (list || []).filter(item => item?.value).map(item => ({ id: String(item.value), label: String(item.displayName || item.value), hint: String(item.description || '') })).map(claudeRow);
  } finally { clearTimeout(timer); controller.abort(); try { session.close?.(); } catch {} }
}
