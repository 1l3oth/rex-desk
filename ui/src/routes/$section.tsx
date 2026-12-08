import { lazy, Suspense, type ComponentType, type LazyExoticComponent } from 'react';
import { createFileRoute, notFound } from '@tanstack/react-router';
import { PageSkeleton } from '../components/views';
import { t } from '../lib/i18n';
import { SECTIONS } from './__root';
import { classicPages, loaded, loadAgent, loadMarket, loadSettings } from '../classic/open';

// Settings and the classic pages load only when opened.
const LazyAgent = lazy(() => loadAgent().then(module => ({ default: module.AgentPage })));
const LazyMarket = lazy(() => loadMarket().then(module => ({ default: module.MarketPage })));
const LazySettings = lazy(() => loadSettings().then(module => ({ default: module.ClassicSettings })));
const LazyTasks = lazy(() => import('../components/tasks/pages').then(module => ({ default: module.TaskSection })));
const LazyKnowledge = lazy(() => import('../features/pages/knowledge'));
const LazyProject = lazy(() => import('../features/pages/project'));
const LazySplit = lazy(() => import('../features/pages/split'));
const TASK_PAGES = new Set(['tasks', 'task', 'inbox']);

const WAITING = new Set(['agents', 'rooms', 'files']);
const PAGES: Record<string, LazyExoticComponent<ComponentType>> = {
  devices: lazy(() => import('../features/pages/devices')), monitor: lazy(() => import('../features/pages/monitor')),
  net: lazy(() => import('../features/pages/net')), exp: lazy(() => import('../features/pages/exp')),
  playbooks: lazy(() => import('../features/pages/playbooks')), worktrees: lazy(() => import('../features/pages/worktrees')),
};

export const Route = createFileRoute('/$section')({
  validateSearch: (search: Record<string, unknown>): { id?: string; tab?: string } => ({ id: typeof search.id === 'string' ? search.id : undefined, tab: typeof search.tab === 'string' ? search.tab : undefined }),
  beforeLoad: ({ params }) => { if (!WAITING.has(params.section) && !classicPages.has(params.section) && params.section !== 'settings') throw notFound(); },
  component: Section,
});

function Section() {
  const { section } = Route.useParams();
  const { id, tab } = Route.useSearch();
  const AgentPage = loaded.agent?.AgentPage || LazyAgent, MarketPage = loaded.market?.MarketPage || LazyMarket;
  const ClassicSettings = loaded.settings?.ClassicSettings || LazySettings;
  if (section === 'settings') return <Suspense fallback={<PageSkeleton />}><ClassicSettings tab={tab} /></Suspense>;
  if (section === 'specialist' && id) return <Suspense fallback={<PageSkeleton />}><AgentPage id={id} /></Suspense>;
  if (section === 'market') return <Suspense fallback={<PageSkeleton />}><MarketPage /></Suspense>;
  if (TASK_PAGES.has(section)) return <Suspense fallback={<PageSkeleton />}><LazyTasks section={section} id={id} /></Suspense>;
  if (section === 'split') return <Suspense fallback={<PageSkeleton />}><LazySplit /></Suspense>;
  if (section === 'person') return <Suspense fallback={<PageSkeleton />}><LazyKnowledge /></Suspense>;
  if (section === 'project') return <Suspense fallback={<PageSkeleton />}><LazyProject key={id} id={id || ''} tab={tab} /></Suspense>;
  const Page = PAGES[section];
  if (Page) return <Suspense fallback={<PageSkeleton />}><Page /></Suspense>;
  return <NotPortedYet section={section} />;
}

// A section with no page of its own.
function NotPortedYet({ section }: { section: string }) {
  const label = SECTIONS.find(item => item.to === `/${section}`)?.label() || section;
  return (
    <div className="notice">
      <h2>{label}</h2>
      <p className="muted">{t('This page is not here yet.')}</p>
    </div>
  );
}
