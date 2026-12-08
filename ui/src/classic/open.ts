import { useNavigate } from '@tanstack/react-router';

// Light on purpose: the sidebar needs these at start, while the page drawing (view.tsx) loads only when a page opens.
export const classicPages = new Set(['inbox', 'market', 'tasks', 'task', 'specialist', 'devices', 'monitor', 'worktrees', 'net', 'exp', 'playbooks']);
export const nav: { open: ((type: string, id?: string) => void) | null } = { open: null };

export function useClassicOpen() {
  const go = useNavigate();
  const open = (type: string, id = '') => {
    if (type === 'main') return void go({ to: '/chat' });
    if (type === 'room-new' || type === 'agent-new') return void import('./view').then(view => view.openNew(type));
    if (type === 'run') return void go({ to: '/chat/$runId', params: { runId: id } });
    if (type === 'room' && id) return void go({ to: '/room/$roomId', params: { roomId: id } });
    if (type === 'specialist' && !id) return open('agent-new');
    if (type === 'settings') return void go({ to: '/$section', params: { section: 'settings' }, search: id ? { tab: id } as any : undefined }); // eslint-disable-line @typescript-eslint/no-explicit-any
    if (classicPages.has(type)) return void go({ to: '/$section', params: { section: type }, search: id ? { id } as any : undefined }); // eslint-disable-line @typescript-eslint/no-explicit-any
    location.href = `/?classic=1#/${type}${id ? `/${encodeURIComponent(id)}` : ''}`;
  };
  nav.open ||= open;
  return open;
}

// The page drawing and Settings load on first use; once loaded (or warmed in the background) they draw at once, with no loading pause.
export const loaded: { view?: typeof import('./view'); settings?: typeof import('./settings'); agent?: typeof import('../features/agents/page'); market?: typeof import('../features/market/page') } = {};
export const loadView = () => import('./view').then(module => (loaded.view = module));
export const loadAgent = () => import('../features/agents/page').then(module => (loaded.agent = module));
export const loadMarket = () => import('../features/market/page').then(module => (loaded.market = module));
export const loadSettings = () => import('./settings').then(module => (loaded.settings = module));
