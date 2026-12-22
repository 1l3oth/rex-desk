// Fails when a fixed AI model name is written in the app: every list must come from what the AI offers now.
//   node scripts/model-ids-check.mjs
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FOLDERS = ['src', 'public', 'ui/src', 'scripts', 'desktop'], SKIP = new Set(['node_modules', 'app', 'target', 'i18n']);
const FAMILIES = 'opus|sonnet|haiku|fable|claude|gpt|gemini|codex|astra|sol|terra|luna|qwen|llama|gemma|mistral|devstral|deepseek|kimi|glm|grok|phi|nemotron|minimax|ornith|bonsai|lfm';
// A family with a version ("opus-5-5", "Sonnet 5.5", "gpt-6-luna", "qwen3:8b"), or a versioned id of any vendor ("vendor/name-4").
const MODEL = new RegExp(`(?<![\\w])(?!claude code)(?:${FAMILIES})(?:[-_ ][a-z]+)?[-_ :]?\\d+(?:[.:-]\\w+)*|['"\`]~?(?:anthropic|openai|google|x-ai|meta-llama|mistralai|deepseek|qwen)/[\\w.-]*\\d[\\w.:-]*`, 'gi');
// Speech engines with one model each, not models a person picks for an agent.
const ALLOWED = { 'src/voice.js': /^qwen3-asr/i };

export function fixedModels(source, file = '') {
  return source.split('\n').flatMap((line, index) => [...line.matchAll(MODEL)].filter(match => !ALLOWED[file]?.test(match[0])).map(match => ({ file, line: index + 1, text: match[0] })));
}
function files(folder) {
  let entries = []; try { entries = readdirSync(path.join(root, folder), { withFileTypes: true }); } catch { return []; }
  return entries.flatMap(entry => entry.isDirectory() ? (SKIP.has(entry.name) ? [] : files(`${folder}/${entry.name}`)) : /\.(js|mjs|cjs|ts|tsx|html)$/.test(entry.name) ? [`${folder}/${entry.name}`] : []);
}
export const checkRepo = () => FOLDERS.flatMap(files).filter(file => file !== 'scripts/model-ids-check.mjs').flatMap(file => fixedModels(readFileSync(path.join(root, file), 'utf8'), file));

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const found = checkRepo();
  for (const item of found) console.log(`${item.file}:${item.line} writes a fixed model name: ${item.text}. Take it from the AI's own list, or use a name that follows the newest one (like "opus").`);
  console.log(found.length ? `${found.length} fixed model names.` : 'No fixed model names.');
  process.exitCode = found.length ? 1 : 0;
}
