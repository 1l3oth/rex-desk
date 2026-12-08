import { lazy, Suspense, type ComponentType, type LazyExoticComponent } from 'react';
import { createFileRoute, notFound } from '@tanstack/react-router';
import { PageSkeleton } from '../components/views';
import { t } from '../lib/i18n';
import { SECTIONS } from './__root';
import { classicPages, loaded, loadSettings, loadView } from '../classic/open';

// Settings and the classic pages load only when opened.
const LazyView = lazy(() => loadView().then(module => ({ default: module.ClassicView })));
const LazySettings = lazy(() => loadSettings().then(module => ({ default: module.ClassicSettings })));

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
  const ClassicView = loaded.view?.ClassicView || LazyView, ClassicSettings = loaded.settings?.ClassicSettings || LazySettings;
  if (section === 'settings') return <Suspense fallback={<PageSkeleton />}><ClassicSettings tab={tab} /></Suspense>;
  const Page = PAGES[section];
  if (Page) return <Suspense fallback={<PageSkeleton />}><Page /></Suspense>;
  if (classicPages.has(section)) return <Suspense fallback={<PageSkeleton />}><ClassicView type={section} id={id} /></Suspense>;
  return <NotPortedYet section={section} />;
}

// A section waiting for its page: it says so and opens the same page in the classic look.
function NotPortedYet({ section }: { section: string }) {
  const label = SECTIONS.find(item => item.to === `/${section}`)?.label() || section;
  return (
    <div className="notice">
      <h2>{label}</h2>
      <p className="muted">{t('This page is still being rebuilt for the new look. It works as before in the classic look.')}</p>
      <div className="actions"><a className="btn primary" href="/?classic=1">{t('Open in the classic look')}</a></div>
    </div>
  );
}
