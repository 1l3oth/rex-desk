import { initPickers } from '../../../public/chat-pick.js';
import { esc } from '../../../public/html.js';
import { useNavigate } from '@tanstack/react-router';
import { queryClient } from '../lib/query';
import { useUi } from '../lib/ui-store';
import type { Snapshot } from '../lib/types';

// Light on purpose: the sidebar needs these at start, while the page drawing (view.tsx) loads only when a page opens.
export const classicPages = new Set(['inbox', 'market', 'tasks', 'task', 'specialist', 'devices', 'monitor', 'worktrees', 'net', 'exp', 'playbooks', 'person', 'project', 'split']);
export const nav: { open: ((type: string, id?: string) => void) | null } = { open: null };

export function useClassicOpen() {
  const go = useNavigate();
  const open = (type: string, id = '') => {
    if (type === 'main') return void go({ to: '/chat' });
    if (type === 'room-new') return void import('../components/rooms/classic').then(module => module.newRoomDialog(queryClient.getQueryData<Snapshot>(['state'])!, roomId => open('room', roomId)));
    if (type === 'agent-new') return void import('../features/agents/actions').then(module => module.newAgent()).catch((error: Error) => useUi.getState().say(error.message, true));
    if (type === 'run') return void go({ to: '/chat/$runId', params: { runId: id } });
    if (type === 'room' && id) return void go({ to: '/room/$roomId', params: { roomId: id } });
    if (type === 'specialist' && !id) return open('agent-new');
    if (type === 'settings') return void go({ to: '/$section', params: { section: 'settings' }, search: id ? { tab: id } as any : undefined }); // eslint-disable-line @typescript-eslint/no-explicit-any
    if (classicPages.has(type)) return void go({ to: '/$section', params: { section: type }, search: id ? { id } as any : undefined }); // eslint-disable-line @typescript-eslint/no-explicit-any
    if (type === 'notices') return void document.querySelector<HTMLElement>('[data-action="nt-panel"]')?.click();
    void go({ to: '/chat' });
  };
  nav.open ||= open;
  return open;
}

// The page drawing and Settings load on first use; once loaded (or warmed in the background) they draw at once, with no loading pause.
// The classic picker listens on the whole page, so it is wired once for every screen that draws one.
let pickersWired = false;
export function wirePickers(ctx: unknown = { ui: {}, esc }) { if (pickersWired) return; pickersWired = true; initPickers(ctx); }

export const loaded: { settings?: typeof import('./settings'); agent?: typeof import('../features/agents/page'); market?: typeof import('../features/market/page') } = {};
export const loadAgent = () => import('../features/agents/page').then(module => (loaded.agent = module));
export const loadMarket = () => import('../features/market/page').then(module => (loaded.market = module));
export const loadSettings = () => import('./settings').then(module => (loaded.settings = module));
