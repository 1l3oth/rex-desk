import { lazy, Suspense, type ComponentType, type LazyExoticComponent } from 'react';
import { createFileRoute, notFound, redirect } from '@tanstack/react-router';
import { PageSkeleton } from '../components/views';
import { useKept } from '../lib/query';
import { classicPages, loaded, loadAgent, loadMarket, loadSettings } from '../classic/open';

// Settings and the classic pages load only when opened.
const LazyAgent = lazy(() => loadAgent().then(module => ({ default: module.AgentPage })));
const LazyMarket = lazy(() => loadMarket().then(module => ({ default: module.MarketPage })));
const LazySettings = lazy(() => loadSettings().then(module => ({ default: module.ClassicSettings })));
const LazyTasks = lazy(() => import('../components/tasks/pages').then(module => ({ default: module.TaskSection })));
const LazyKnowledge = lazy(() => import('../features/pages/knowledge'));
const LazyProject = lazy(() => import('../features/pages/project'));
const TASK_PAGES = new Set(['tasks', 'task', 'inbox']);

// Agents, group chats and files live in the chat list; their old addresses open it.
const WAITING = new Set(['agents', 'rooms', 'files']);
const PAGES: Record<string, LazyExoticComponent<ComponentType>> = {
  devices: lazy(() => import('../features/pages/devices')), monitor: lazy(() => import('../features/pages/monitor')),
  net: lazy(() => import('../features/pages/net')), exp: lazy(() => import('../features/pages/exp')),
  playbooks: lazy(() => import('../features/pages/playbooks')), babysit: lazy(() => import('../features/pages/babysit')), worktrees: lazy(() => import('../features/pages/worktrees')),
  ais: lazy(() => import('../features/ais/page').then(module => ({ default: module.AisPage }))),
};

export const Route = createFileRoute('/$section')({
  validateSearch: (search: Record<string, unknown>): { id?: string; tab?: string } => ({ id: typeof search.id === 'string' || typeof search.id === 'number' ? String(search.id) : undefined, tab: typeof search.tab === 'string' ? search.tab : undefined }),
  beforeLoad: ({ params }) => { if (WAITING.has(params.section)) throw redirect({ to: '/chats' }); if (!WAITING.has(params.section) && !classicPages.has(params.section) && params.section !== 'settings') throw notFound(); },
  component: Section,
});

function Section() {
  const { section } = Route.useParams();
  const { id, tab } = Route.useSearch();
  const kept = useKept();
  const AgentPage = loaded.agent?.AgentPage || LazyAgent, MarketPage = loaded.market?.MarketPage || LazyMarket;
  const ClassicSettings = loaded.settings?.ClassicSettings || LazySettings;
  // The last desk is only for reading chats: a form filled from it would save cut texts, so these pages wait for the real one.
  if (kept) return <PageSkeleton />;
  if (section === 'settings') return <Suspense fallback={<PageSkeleton />}><ClassicSettings tab={tab} /></Suspense>;
  if (section === 'specialist' && id) return <Suspense fallback={<PageSkeleton />}><AgentPage id={id} /></Suspense>;
  if (section === 'market') return <Suspense fallback={<PageSkeleton />}><MarketPage /></Suspense>;
  if (TASK_PAGES.has(section)) return <Suspense fallback={<PageSkeleton />}><LazyTasks section={section} id={id} /></Suspense>;
  if (section === 'person') return <Suspense fallback={<PageSkeleton />}><LazyKnowledge /></Suspense>;
  if (section === 'project') return <Suspense fallback={<PageSkeleton />}><LazyProject key={id} id={id || ''} tab={tab} /></Suspense>;
  const Page = PAGES[section];
  if (Page) return <Suspense fallback={<PageSkeleton />}><Page /></Suspense>;
  return null;
}
