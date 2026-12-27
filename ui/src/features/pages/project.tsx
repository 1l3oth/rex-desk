import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { t } from '../../lib/i18n';
import { api } from '../../lib/api';
import { queryClient, useSnapshot } from '../../lib/query';
import { markdown } from '../../lib/rich';
import { kindLabel, type Playbook } from '../../lib/playbook';
import type { Snapshot } from '../../lib/types';
import { nav } from '../../classic/open';
import { Stage } from '../../classic/stage';
import { PlaybookView, useProjectView } from '../../components/playbook';
import { askMain } from './knowledge';

// A project: its playbook (the steps its tasks move through, with the tasks on each step) and its memory page.
type Snap = Omit<Snapshot, 'tasks'> & { tasks?: { id: string; projectSlug?: string; status?: string; step?: string; stepRound?: number; taskNumber?: string | number; title?: string; playbook?: string; updatedAt?: string }[] };
const Loading = () => <div className="page"><div className="card"><div className="md">{t('Loading…')}</div></div></div>;

export function ProjectPage({ id, tab: asked }: { id: string; tab?: string }) {
  const snap = useSnapshot().data as Snap | undefined;
  const [tab, setTab] = useState<'playbook' | 'memory'>(() => asked === 'memory' || asked === 'playbook' ? asked : useProjectView.getState().tab);
  const [kind, setKind] = useState(() => { const first = useProjectView.getState().kind; useProjectView.setState({ kind: 'task' }); return first; });
  const show = (next: 'playbook' | 'memory') => { useProjectView.setState({ tab: next }); setTab(next); };
  const list = useQuery({ queryKey: ['playbooks'], queryFn: () => api<{ playbooks?: { slug: string; kind: string }[] }>('/playbooks').then(out => out?.playbooks || []) });
  const book = useQuery({ queryKey: ['playbook', id, kind], queryFn: () => api<Playbook>(`/playbook?project=${encodeURIComponent(id)}&kind=${encodeURIComponent(kind)}`), enabled: tab === 'playbook' });
  const rules = useQuery({ queryKey: ['workflow', id], queryFn: () => api<{ text?: string }>(`/workflow?project=${encodeURIComponent(id)}`).then(out => out?.text || '').catch(() => ''), enabled: tab === 'playbook' });
  const page = useQuery({ queryKey: ['memory-page', id], queryFn: () => api<{ text?: string }>(`/memory/page?name=${encodeURIComponent(id)}`).then(out => out.text || '', (error: Error) => error.message), enabled: tab === 'memory' });
  if (!snap) return null;
  const kinds = tab === 'playbook' ? (list.data || []).filter(item => item.slug === id).map(item => item.kind) : [];
  const current = book.data?.kind || kind;
  const owners = (snap.specialists || []).filter(agent => agent.id !== 'main').map(agent => agent.name);
  const actions = <>
    {kinds.length > 1 ? <div className="kg-switch" role="tablist" aria-label={t`Which playbook`}>{kinds.map(item => <button key={item} type="button" role="tab" aria-selected={item === current} className={item === current ? 'on' : ''} onClick={() => setKind(item)}>{kindLabel(item)}</button>)}</div> : null}
    <div className="kg-switch" role="tablist" aria-label={t`Project`}><button type="button" role="tab" aria-selected={tab === 'playbook'} className={tab === 'playbook' ? 'on' : ''} onClick={() => show('playbook')}>{t`Playbook`}</button><button type="button" role="tab" aria-selected={tab === 'memory'} className={tab === 'memory' ? 'on' : ''} onClick={() => show('memory')}>{t`Memory`}</button></div>
  </>;
  return (
    <div className="md-in"><Stage title={id} meta={tab === 'playbook' ? (kinds.length > 1 ? kindLabel(current) : t('Playbook')) : t('Project memory')} top actions={actions}>
      {tab === 'playbook'
        ? (book.data && (book.data.slug || id) === id ? <PlaybookView key={`${id}:${current}`} slug={id} playbook={book.data} rules={rules.data ? markdown(rules.data) : ''} tasks={snap.tasks || []} owners={owners} askMain={askMain}
            saved={saved => { queryClient.setQueryData(['playbook', id, kind], saved); void queryClient.invalidateQueries({ queryKey: ['playbooks'] }); }} /> : <Loading />)
        : <div className="page pjm"><div className="row"><button type="button" className="btn primary small" onClick={() => nav.open?.('agent-new', id)}>{t`Create agent for this project`}</button></div><div className="card"><div className="md" dangerouslySetInnerHTML={{ __html: markdown(page.data ?? t('Loading…')) }} /></div></div>}
    </Stage></div>
  );
}
export default ProjectPage;
