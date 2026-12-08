import { createFileRoute, notFound } from '@tanstack/react-router';
import { t } from '../lib/i18n';
import { SECTIONS } from './__root';
import { ClassicView, classicPages } from '../classic/view';
import { ClassicSettings } from '../classic/settings';

const WAITING = new Set(['agents', 'rooms', 'files']);

export const Route = createFileRoute('/$section')({
  validateSearch: (search: Record<string, unknown>): { id?: string; tab?: string } => ({ id: typeof search.id === 'string' ? search.id : undefined, tab: typeof search.tab === 'string' ? search.tab : undefined }),
  beforeLoad: ({ params }) => { if (!WAITING.has(params.section) && !classicPages.has(params.section) && params.section !== 'settings') throw notFound(); },
  component: Section,
});

function Section() {
  const { section } = Route.useParams();
  const { id, tab } = Route.useSearch();
  if (section === 'settings') return <ClassicSettings tab={tab} />;
  if (classicPages.has(section)) return <ClassicView type={section} id={id} />;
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
