import { api } from '../../lib/api';
import { t } from '../../lib/i18n';
import { NO_FILTERS, PRIORITIES, priorityWord, statusWord, type ListFilters } from '../../lib/tasks';
import { useTaskUi } from '../../lib/task-store';
import type { Snapshot } from '../../lib/task-types';
import { ICONS, MenuButton, type MenuChoice, type MenuRow } from '../controls';
import { useDesk } from './bits';
import { ViewSwitch } from './lanes';

const ago = (at?: string) => { const minutes = Math.round((Date.now() - new Date(at || 0).getTime()) / 60000); return !at ? t('never synced') : minutes < 1 ? t('synced just now') : minutes < 60 ? t`synced ${minutes} min ago` : minutes < 1440 ? t`synced ${Math.round(minutes / 60)} h ago` : t`synced ${Math.round(minutes / 1440)} d ago`; };
const LANE_STATUSES = ['in_progress', 'todo', 'in_review', 'blocked'];

export function TaskFilter({ snap, projects }: { snap: Snapshot; projects: string[] }) {
  const { view, filters, setFilters, chip, showDone, showBacklog, syncing, set } = useTaskUi();
  const { open, refresh, say } = useDesk();
  const list = view === 'list', sources = snap.config?.sources || [], syncs = new Map((snap.sync || []).map(item => [item.sourceId, item]));
  const sync = async (id: string) => {
    set({ syncing: id });
    try { const [result] = await api<{ name?: string; error?: string }[]>('/sync', { method: 'POST', data: { sourceId: id } }); say(result?.error ? t`Sync failed: ${result.error}` : t`${result?.name || t('Tracker')} synced.`, Boolean(result?.error)); } catch (error) { say((error as Error).message, true); } finally { set({ syncing: '' }); await refresh(); }
  };
  const pick = (key: keyof ListFilters, label: string, items: MenuChoice[]) => ({ kind: 'pick' as const, id: `task-filter-${key}`, key, label, value: filters[key] as string, items, onPick: (value: string) => setFilters({ [key]: value }) });
  const byProject = pick('project', t('Project'), [{ value: '', label: t('All') }, ...projects.map(value => ({ value, label: value }))]);
  const picks = list ? [
    pick('state', t('Status'), [{ value: 'open', label: t('Still open') }, ...['in_progress', 'in_review', 'done'].map(value => ({ value, label: statusWord(value) })), { value: 'all', label: t('All') }]),
    pick('agent', t('Agent'), [{ value: '', label: t('Any') }, { value: 'none', label: t('Nobody yet') }, ...(snap.specialists || []).filter(agent => !agent.shadowOf).map(agent => ({ value: agent.id, label: agent.name }))]),
    pick('priority', t('Priority'), [{ value: '', label: t('Any') }, ...PRIORITIES.map(value => ({ value, label: priorityWord(value) }))]),
    byProject,
    pick('source', t('Source'), [{ value: 'all', label: t('All') }, { value: 'local', label: 'Rex Desk' }, ...sources.map(source => ({ value: source.id, label: source.name }))]),
  ] : [byProject];
  const rows: MenuRow[] = list ? [
    ...picks, { kind: 'line' },
    ...sources.map((source): MenuRow => {
      const state = syncs.get(source.id), busy = syncing === source.id;
      return { kind: 'note', label: state?.error ? t`${source.name}, last sync failed: ${state.error}` : `${source.name}, ${ago(state?.at)}`, action: <button type="button" className="ctl" disabled={busy} aria-label={t`Sync ${source.name}`} onClick={() => void sync(source.id)}>{busy ? t('Syncing…') : t('Sync')}</button> };
    }),
    { kind: 'run', label: sources.length ? t('Manage connectors') : t('Add connector'), run: () => open('settings', 'connectors') },
  ] : [
    { kind: 'pick', id: 'task-filter-chip', label: t('Status'), value: chip, items: [{ value: '', label: t('Any') }, ...LANE_STATUSES.map(value => ({ value, label: statusWord(value) }))], onPick: value => set({ chip: value }) },
    byProject, { kind: 'line' },
    { kind: 'switch', label: t('Show done'), on: showDone, onChange: value => set({ showDone: value }) },
    { kind: 'switch', label: t('Show not planned yet'), on: showBacklog, onChange: value => set({ showBacklog: value }) },
  ];
  const used = picks.filter(item => item.value !== NO_FILTERS[item.key]).map(item => item.items.find(choice => choice.value === item.value)?.label || item.value);
  if (!list && chip) used.unshift(statusWord(chip));
  const clear = () => { setFilters({ ...NO_FILTERS, text: filters.text }); set({ chip: '' }); };
  const failed = sources.some(source => syncs.get(source.id)?.error);
  const words = used.length > 1 ? t`${used[0]} and ${used.length - 1} more` : used[0];
  return (
    <span className={`tsk-filter${used.length ? ' set' : ''}`}>
      <MenuButton label={used.length ? t`Filter: ${used.join(', ')}` : t('Filter')} title={t('Filter')} className={used.length ? 'set' : ''} rows={rows} top={<ViewSwitch />} button={<>{ICONS.filter}<span>{words || t('Filter')}</span>{failed ? <i className="tsk-failed" title={t('A sync failed')} /> : null}</>} />
      {used.length ? <button type="button" className="ctl set tsk-clear" aria-label={t('Clear filters')} title={t('Clear filters')} onClick={clear}>{ICONS.cross}</button> : null}
    </span>
  );
}
