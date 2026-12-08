import { existsSync, readdirSync, readFileSync } from 'node:fs';

// The classic page files are gone: their code lives in the React app now. A test that read a classic file reads where that code went.
const dir = folder => readdirSync(new URL(`../${folder}/`, import.meta.url)).filter(name => /\.tsx?$/.test(name)).map(name => `${folder}/${name}`);
const MOVED = {
  'chat.js': () => [...dir('ui/src/classic'), 'ui/src/components/chat/page.tsx', 'ui/src/components/chat/items.tsx', 'ui/src/main.tsx', 'ui/src/routes/__root.tsx'],
  'chat.html': ['ui/index.html'],
  'chat-island.js': ['ui/src/classic/island.ts'],
  'chat-glass.js': ['ui/src/routes/__root.tsx', 'ui/src/classic/skins.ts'],
  'chat-composer.js': ['ui/src/components/chat/composer.tsx', 'ui/src/components/chat/voice.tsx', 'ui/src/components/chat/options.tsx'],
  'chat-settings.js': () => dir('ui/src/features/settings'),
  'chat-tour.js': ['ui/src/classic/tour.tsx', 'ui/src/features/settings/tour.ts'],
  'chat-firstrun.js': ['ui/src/classic/firstrun.tsx'],
  'chat-devices.js': ['ui/src/features/pages/devices.tsx'],
  'chat-exp.js': ['ui/src/features/pages/exp.tsx'],
  'chat-agents.js': () => [...dir('ui/src/features/agents'), 'ui/src/classic/chat-extras.ts'],
  'chat-sidebar.js': ['ui/src/classic/rail.tsx'],
  'chat-inbox.js': ['ui/src/components/tasks/inbox.tsx', 'ui/src/lib/inbox.ts'],
  'ui-files-window': ['ui/src/components/files/window.tsx'],
  'chat-voice': ['ui/src/components/chat/voice.tsx'],
};
export function source(file) {
  const moved = MOVED[file], files = typeof moved === 'function' ? moved() : moved || [`public/${file}`];
  return files.filter(name => existsSync(new URL(`../${name}`, import.meta.url))).map(name => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8')).join('\n');
}
