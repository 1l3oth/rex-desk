import { existsSync, readdirSync, readFileSync } from 'node:fs';

// The classic page files are gone: their code lives in the React app now. A test that read a classic file reads where that code went.
const dir = folder => readdirSync(new URL(`../${folder}/`, import.meta.url)).filter(name => /\.tsx?$/.test(name)).map(name => `${folder}/${name}`);
const MOVED = {
  'chat.js': () => [...dir('ui/src/classic'), 'ui/src/components/chat/page.tsx', 'ui/src/components/chat/head.tsx', 'ui/src/components/chat/items.tsx', 'ui/src/main.tsx', 'ui/src/routes/__root.tsx'],
  'chat.html': ['ui/index.html'],
  'chat-island.js': ['ui/src/classic/island.tsx'],
  'chat-glass.js': ['ui/src/routes/__root.tsx', 'ui/src/classic/skins.ts'],
  'chat-composer.js': ['ui/src/components/chat/composer.tsx', 'ui/src/components/chat/voice.tsx', 'ui/src/components/chat/options.tsx'],
  'chat-settings.js': () => dir('ui/src/features/settings'),
  'chat-firstrun.js': ['ui/src/features/welcome/ai-step.tsx'],
  'chat-devices.js': ['ui/src/features/pages/devices.tsx'],
  'chat-exp.js': ['ui/src/features/pages/exp.tsx'],
  'chat-agents.js': () => [...dir('ui/src/features/agents'), 'ui/src/components/chat/extras.tsx'],
  'chat-sidebar.js': ['rail', 'rail-bar', 'desks', 'meetings', 'rows'].map(name => `ui/src/classic/${name}.tsx`),
  'chat-inbox.js': ['ui/src/components/tasks/inbox.tsx', 'ui/src/lib/inbox.ts'],
  'ui-files-window': ['ui/src/components/files/window.tsx'],
  'chat-activity.js': ['ui/src/components/chat/activity.tsx'],
  'chat-avatar.js': ['ui/src/components/avatar-picker.tsx'],
  'chat-card.js': ['ui/src/lib/sign-in.ts'],
  'chat-connectors.js': ['ui/src/features/settings/tab-connectors.tsx'],
  'chat-copy.js': ['ui/src/components/chat/copy.tsx'],
  'chat-graph.js': ['ui/src/lib/graph.ts', 'ui/src/features/pages/knowledge.tsx'],
  'chat-groups.js': ['ui/src/components/groups.tsx'],
  'chat-lanes.js': ['ui/src/components/tasks/lanes.tsx', 'ui/src/lib/tasks.ts'],
  'chat-markdown.js': ['ui/src/lib/markdown.ts'],
  'chat-media.js': ['ui/src/components/files/shared.tsx', 'ui/src/components/chat/items.tsx'],
  'chat-notices.js': ['ui/src/components/notices.tsx', 'ui/src/lib/notices.ts'],
  'chat-palette.js': ['ui/src/components/palette.tsx'],
  'chat-pick-agents.js': ['ui/src/components/pick-agents.tsx'],
  'chat-pick.js': ['ui/src/components/picker.tsx'],
  'chat-pins.js': ['ui/src/components/chat/pins.tsx'],
  'chat-playbook.js': ['ui/src/components/playbook.tsx', 'ui/src/lib/playbook.ts'],
  'chat-rooms.js': ['ui/src/components/rooms/side.tsx', 'ui/src/components/rooms/room.tsx', 'ui/src/classic/av.tsx'],
  'chat-setup.js': ['ui/src/components/chat/setup.tsx', 'ui/src/lib/setup.ts'],
  'chat-shadow.js': ['ui/src/components/chat/clones.tsx', 'ui/src/lib/clones.ts'],
  'chat-sidetabs.js': ['ui/src/components/chat/sidebits.tsx'],
  'chat-skeleton.js': ['ui/src/components/chat/sidebits.tsx'],
  'chat-speak.js': ['ui/src/lib/speak.ts'],
  'chat-star.js': ['ui/src/components/star.tsx'],
  'chat-subagents.js': ['ui/src/components/chat/sidebits.tsx'],
  'chat-update.js': ['ui/src/components/update.tsx', 'ui/src/lib/update.ts'],
  'chat-webpush.js': ['ui/src/lib/webpush.ts', 'ui/src/components/webpush.tsx'],
  'chat-where.js': ['ui/src/classic/side.tsx', 'ui/src/features/agents/page.tsx'],
  'chat-work.js': ['ui/src/components/chat/sidebits.tsx'],
  'chat-worktrees.js': ['ui/src/features/pages/worktrees.tsx'],
  'chat-files.js': ['ui/src/components/files/window.tsx'],
  'files-window.js': ['ui/src/components/files/window.tsx', 'ui/src/main.tsx'],
  'chat-voice': ['ui/src/components/chat/voice.tsx'],
};
// lint/tests-for.mjs asks this too.
export function filesOf(name) {
  const moved = MOVED[name];
  return typeof moved === 'function' ? moved() : moved || [`public/${name}`];
}
export function source(file) {
  return filesOf(file).filter(name => existsSync(new URL(`../${name}`, import.meta.url))).map(name => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8')).join('\n');
}
