import { createFileRoute, notFound } from '@tanstack/react-router';
import { t } from '../lib/i18n';
import { SECTIONS } from './__root';

const WAITING = new Set(['agents', 'tasks', 'rooms', 'market', 'files', 'settings']);

export const Route = createFileRoute('/$section')({
  beforeLoad: ({ params }) => { if (!WAITING.has(params.section)) throw notFound(); },
  component: NotPortedYet,
});

// A section waiting for its new page: it says so and opens the same page in the classic look.
function NotPortedYet() {
  const { section } = Route.useParams();
  const label = SECTIONS.find(item => item.to === `/${section}`)?.label() || section;
  return (
    <div className="notice">
      <h2>{label}</h2>
      <p className="muted">{t('This page is still being rebuilt for the new look. It works as before in the classic look.')}</p>
      <div className="actions"><a className="btn primary" href="/?classic=1">{t('Open in the classic look')}</a></div>
    </div>
  );
}
