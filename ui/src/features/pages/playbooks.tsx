/* eslint-disable @typescript-eslint/no-explicit-any */
import { useQuery } from '@tanstack/react-query';
import { t } from '../../lib/i18n';
import { kindLabel, stepText } from '../../lib/steps';
import { Stage } from '../../classic/stage';
import { useClassicOpen } from '../../classic/open';
import { api } from '../settings/ctx';

export default function Playbooks() {
  const open = useClassicOpen();
  const { data: list } = useQuery({ queryKey: ['playbooks'], queryFn: async () => (await api<any>('/playbooks')).playbooks || [] });
  // A playbook opens on its project page, which is still in the classic look.
  const click = (event: React.MouseEvent) => { const row = (event.target as Element).closest<HTMLElement>('[data-open]'); if (!row) return; event.preventDefault(); open(row.dataset.open!, row.dataset.id); };
  if (!list) return <div className="md-in"><Stage title={t('Playbooks')} top><div className="page"><p className="muted">{t('Loading…')}</p></div></Stage></div>;
  const projects = [...new Set<string>(list.map((item: any) => item.slug))];
  return (
    <div className="md-in" onClick={click}>
      <Stage title={t('Playbooks')} meta={list.length === 1 ? t('1 playbook') : t`${list.length} playbooks`} top>
        <div className="page pbl">{projects.length ? projects.map(slug => <section className="pbl-group" key={slug}><h3>{slug}</h3><ul className="pbl-list">{list.filter((item: any) => item.slug === slug).map((item: any) => (
          <li key={item.kind}><button type="button" className="pbl-row" data-open="project" data-id={item.slug} data-project-tab-open="playbook" data-playbook-kind={item.kind}>
            <span className="pbl-name">{kindLabel(item.kind)}</span>
            <span className="pbl-steps">{item.steps.map((name: string, index: number) => <span key={index}>{index ? <> <span aria-hidden="true">›</span> </> : null}{item.source === 'default' ? stepText(name) : name}</span>)}</span>
            <span className="pbl-src">{item.source === 'default' ? t('Default') : t('Edited')}</span></button></li>
        ))}</ul></section>) : <div className="empty"><h2>{t('No playbooks yet')}</h2><p>{t('Add a project and its playbooks show here.')}</p></div>}</div>
      </Stage>
    </div>
  );
}
