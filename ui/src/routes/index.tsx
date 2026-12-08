import { createFileRoute, Link } from '@tanstack/react-router';
import { Avatar, ErrorView, PageSkeleton } from '../components/views';
import { t } from '../lib/i18n';
import { stateQuery, useSnapshot } from '../lib/query';

export const Route = createFileRoute('/')({
  loader: ({ context }) => context.queryClient.ensureQueryData(stateQuery),
  pendingComponent: () => <PageSkeleton />,
  errorComponent: ({ error, reset }) => <ErrorView error={error} reset={reset} />,
  component: Desk,
});

// The desk at a glance: who is working, who waits for you, who is free.
function Desk() {
  const { data } = useSnapshot();
  const agents = data?.specialists || [];
  const waiting = agents.filter(agent => agent.status?.state === 'waiting');
  const working = agents.filter(agent => agent.status?.state === 'replying');
  return (
    <section>
      <div className="page-head">
        <div>
          <h2>{t('Your desk')}</h2>
          <p className="lead">{waiting.length ? t`${waiting.length} waiting for you` : working.length ? t`${working.length} working now` : t('Everyone is free')}</p>
        </div>
      </div>
      {agents.length ? (
        <div className="rows">
          {agents.map(agent => (
            <Link key={agent.id} to="/$section" params={{ section: 'agents' }} className="row">
              <Avatar agent={agent} large />
              <span>
                <span className="row-title">{agent.name}</span>
                <span className="row-sub">{agent.purpose || agent.model || ''}</span>
              </span>
              <span className={`state${agent.status?.state === 'replying' ? ' busy' : agent.status?.state === 'waiting' ? ' bad' : ''}`}>{agent.status?.label ? t(agent.status.label) : ''}</span>
            </Link>
          ))}
        </div>
      ) : (
        <div className="notice"><h2>{t('No agents yet')}</h2><p className="muted">{t('Make your first agent in the classic look for now.')}</p><div className="actions"><a className="btn primary" href="/?classic=1">{t('Classic look')}</a></div></div>
      )}
    </section>
  );
}
