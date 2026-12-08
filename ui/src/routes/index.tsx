import { createFileRoute, Link } from '@tanstack/react-router';
import { Avatar, ErrorView, PageSkeleton } from '../components/views';
import { t } from '../lib/i18n';
import { stateQuery, useSnapshot } from '../lib/query';
import type { Agent } from '../lib/types';
import { presence } from './__root';

export const Route = createFileRoute('/')({
  loader: ({ context }) => context.queryClient.ensureQueryData(stateQuery),
  pendingComponent: () => <PageSkeleton />,
  errorComponent: ({ error, reset }) => <ErrorView error={error} reset={reset} />,
  component: Desk,
});

// The desk at a glance: what needs you, who is working, how many are free. The full list of agents lives in the sidebar.
function Desk() {
  const { data } = useSnapshot();
  const agents = (data?.specialists || []).filter(agent => !agent.shadowOf);
  const waiting = agents.filter(agent => agent.status?.state === 'waiting');
  const working = agents.filter(agent => ['replying', 'busy'].includes(agent.status?.state || ''));
  const free = agents.length - waiting.length - working.length;
  const card = (agent: Agent) => (
    <Link key={agent.id} to="/$section" params={{ section: 'agents' }} className="desk-card">
      <Avatar agent={agent} size="lg" state={presence(agent.status?.state)} />
      <span className="desk-card-text">
        <span className="row-title">{agent.name}</span>
        <span className="row-sub">{agent.status?.label ? t(agent.status.label) : agent.purpose || ''}</span>
      </span>
    </Link>
  );
  return (
    <section className="desk">
      <div className="desk-hero">
        <h2>{t('Your desk')}</h2>
        <p className="lead">{waiting.length ? t`${waiting.length} waiting for you` : working.length ? t`${working.length} working now` : t('Everyone is free')}</p>
        <div className="tiles">
          <div className={`tile${waiting.length ? ' warn' : ''}`}><b>{waiting.length}</b><span>{t('Needs you')}</span></div>
          <div className={`tile${working.length ? ' busy' : ''}`}><b>{working.length}</b><span>{t('Working')}</span></div>
          <div className="tile"><b>{Math.max(0, free)}</b><span>{t('Free')}</span></div>
        </div>
      </div>
      {!agents.length ? (
        <div className="notice"><h2>{t('No agents yet')}</h2><p className="muted">{t('Make your first agent in the classic look for now.')}</p><div className="actions"><a className="btn primary" href="/?classic=1" title={t('Opens in the classic look')}>{t('Classic look')} ↗</a></div></div>
      ) : (
        <>
          {waiting.length ? <div className="desk-group"><h3>{t('Needs you')}</h3><div className="desk-cards">{waiting.map(card)}</div></div> : null}
          {working.length ? <div className="desk-group"><h3>{t('Working now')}</h3><div className="desk-cards">{working.map(card)}</div></div> : null}
          {!waiting.length && !working.length ? <div className="desk-quiet"><p>{t('All quiet. Message an agent to start something.')}</p></div> : null}
          <div className="desk-group phone-only"><h3>{t('Your agents')}</h3><div className="desk-strip">{agents.map(agent => <Link key={agent.id} to="/$section" params={{ section: 'agents' }} className="strip-face"><Avatar agent={agent} size="lg" state={presence(agent.status?.state)} /><span>{agent.name}</span></Link>)}</div></div>
        </>
      )}
    </section>
  );
}
