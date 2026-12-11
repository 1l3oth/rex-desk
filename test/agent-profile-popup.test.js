import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = file => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');

test('the agent profile opens as a popup over the current screen from a chat header, a room member and a room message (L658)', () => {
  const page = read('ui/src/features/agents/page.tsx'), store = read('ui/src/features/agents/store.ts'), root = read('ui/src/routes/__root.tsx');
  assert.match(store, /export const openProfile = /, 'one way to open it from anywhere');
  assert.match(root, /<ProfilePopHost \/>/, 'mounted once, inside the router so its buttons can open pages');
  assert.match(page, /export function ProfilePop\(\)/);
  assert.match(page, /event\.key === 'Escape'/, 'Esc closes it');
  assert.match(page, /onMouseDown=\{event => \{ if \(event\.target === event\.currentTarget\) close\(\); \}\}/, 'a click outside closes it');
  assert.match(page, /close\(\); open\('specialist', agent\.id\)/, 'Open the full profile still opens the page');
  assert.match(page, /<Stage title=\{agent\.name\}[^\n]*<AgentProfile agent=\{agent\} snap=\{snap\} \/>/, 'the full page and the popup draw the same profile');
  assert.match(read('ui/src/components/chat/page.tsx'), /onProfile=\{run\.main \? \(\) => openProfile\('main'\)/, 'chat header name');
  assert.match(read('ui/src/classic/stage.tsx'), /className="head-name" onClick=\{onTitle\}/);
  assert.match(read('ui/src/components/rooms/side.tsx'), /openProfile\(person\.id\)/, 'room member');
  assert.match(read('ui/src/components/rooms/room.tsx'), /openProfile\(message\.from\.id\)/, 'room message avatar');
  const css = read('public/chat.css');
  assert.match(css, /\.agp-pop\{position:fixed;inset:0;z-index:19/, 'under dialogs it opens (z 20), so a confirm box stacks on top');
  assert.match(css, /@media \(max-width:760px\)\{\n {2}\.agp-pop\{place-items:end stretch;padding:0\}\n {2}\.agp-pop-sheet\{width:100%;height:calc\(100dvh - 10px\)/, 'a full-height sheet on a phone');
  assert.match(read('public/glass.css'), /\.agp-pop-sheet\{background:var\(--solid\)/, 'solid, never see-through glass');
});
