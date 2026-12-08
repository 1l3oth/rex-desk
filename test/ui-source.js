import { existsSync, readFileSync } from 'node:fs';

// The classic page files are gone: their code lives in the React app now. A test that read a classic file reads where that code went.
const MOVED = {
  'chat.js': ['ui/src/classic/live.ts', 'ui/src/classic/island.ts', 'ui/src/components/chat/page.tsx', 'ui/src/classic/rail.tsx', 'ui/src/main.tsx'],
  'chat-island.js': ['ui/src/classic/island.ts'],
  'ui-files-window': ['ui/src/components/files/window.tsx'],
  'chat-voice': ['ui/src/components/chat/voice.tsx'],
  'chat-glass.js': ['ui/src/routes/__root.tsx', 'ui/src/classic/skins.ts'],
};
const root = new URL('../', import.meta.url);
export function source(file) {
  const files = MOVED[file] || [`public/${file}`];
  return files.filter(name => existsSync(new URL(name, root))).map(name => readFileSync(new URL(name, root), 'utf8')).join('\n');
}
