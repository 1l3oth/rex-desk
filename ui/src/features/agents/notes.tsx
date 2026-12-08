/* eslint-disable @typescript-eslint/no-explicit-any */
import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { t, locale } from '../../lib/i18n';
import { queryClient } from '../../lib/query';
import { askConfirm } from '../../components/files/confirm';
import { exportNotes, notesQuery, toast } from './actions';
import { useAgentUi } from './store';

const LIMIT = 8 * 1024;
const when = (at?: string) => at ? new Date(at).toLocaleString(locale(), { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
const size = (bytes: number) => `${Math.round(bytes / 102.4) / 10} KB`;

export function NotesSection({ agent }: { agent: any }) {
  const { data, error } = useQuery(notesQuery(agent.id));
  const { notesTab: tab, setNotesTab } = useAgentUi();
  if (!data) return <section className="ag-sec ag-notes"><h2>{t('Soul and memory')}</h2><p className="ag-help">{error ? (error as Error).message : t('Loading…')}</p></section>;
  const base = `/specialists/${agent.id}/notes`, note = data[tab] || { text: '' }, history: any[] = data.history?.[tab] || [];
  const bytes = new Blob([note.text || '']).size, pending = tab === 'soul' ? data.soul?.pending : null;
  const reload = async () => { queryClient.setQueryData(['agent-notes', agent.id], await api(base)); };
  const run = async (job: () => Promise<unknown>) => { try { await job(); } catch (failure) { toast((failure as Error).message, true); } };
  const save = () => run(async () => { await api(base, { method: 'PUT', data: { kind: tab, text: (document.getElementById('nt-text') as HTMLTextAreaElement | null)?.value ?? '' } }); toast(t('Saved.')); await reload(); });
  const clear = () => run(async () => { if (!await askConfirm(t`Clear ${agent.name}'s memory? The old text stays under Earlier versions.`)) return; await api(base, { method: 'PUT', data: { kind: 'memory', text: '' } }); await reload(); });
  const restore = (id: string) => run(async () => { await api(`${base}/restore`, { method: 'POST', data: { kind: tab, historyId: id } }); toast(t('Put back.')); await reload(); });
  const decide = (accept: boolean) => run(async () => { await api(`${base}/decide`, { method: 'POST', data: { accept } }); toast(accept ? t('Soul updated.') : t('Declined.')); await reload(); });
  const help = tab === 'soul' ? t`Who ${agent.name} is. It reads this every session and can only propose changes; you decide.` : t`${agent.name}'s own notebook: decisions, findings and finished work it wants to keep. It reads this every session and tidies it.`;
  return (
    <section className="ag-sec ag-notes agp-sec">
      <div className="nt-tabs" title={help} role="tablist">
        {([['soul', t('Soul')], ['memory', t('Memory')]] as const).map(([id, label]) => <button key={id} type="button" role="tab" aria-selected={tab === id} className={tab === id ? 'on' : ''} onClick={() => setNotesTab(id)}>{label}{id === 'soul' && data.soulPending ? <i className="nt-dot" aria-hidden="true" /> : null}</button>)}
        <span className="spacer" /><button type="button" className="btn small quiet" onClick={() => exportNotes(agent, data)}>{t('Export')}</button>
      </div>
      {pending ? <div className="nt-proposal"><p><b>{t`${pending.by || agent.name} proposes a change`}</b>{pending.reason ? ` · ${pending.reason}` : ''}</p><pre>{pending.text}</pre><div className="row"><button type="button" className="btn small primary" onClick={() => void decide(true)}>{t('Accept')}</button><button type="button" className="btn small" onClick={() => void decide(false)}>{t('Decline')}</button></div></div> : null}
      <textarea id="nt-text" key={`${agent.id}:${tab}:${note.at || ''}`} rows={14} spellCheck={false} maxLength={9000} defaultValue={note.text || ''} placeholder={tab === 'memory' ? t`Empty. ${agent.name} writes here after decisions, corrections and finished work.` : ''} />
      <div className="nt-foot">
        {tab === 'memory' ? <><progress className="nt-meter" max={LIMIT} value={Math.min(LIMIT, bytes)} aria-label={t`${size(bytes)} of 8 KB`} /><small className="nt-size">{t`${size(bytes)} of 8 KB`}</small></> : null}
        <small className="nt-when">{note.at ? t`Last written ${when(note.at)}${note.by ? t` by ${note.by}` : ''}` : t('Nothing written yet.')}</small>
        <span className="spacer" />
        {tab === 'memory' && note.text ? <button type="button" className="btn small quiet" onClick={() => void clear()}>{t('Clear')}</button> : null}
        <button type="button" className="btn small primary" onClick={() => void save()}>{t('Save')}</button>
      </div>
      {history.length ? <details className="nt-history"><summary>{t('Earlier versions')} <span>{history.length}</span></summary><ul>{history.map(item => <li key={item.id}><span><b>{when(item.at || item.replacedAt)}</b>{item.by ? ` · ${item.by}` : ''}<small>{String(item.text || '').split('\n').find(line => line.trim()) || t('Empty')}</small></span><button type="button" className="btn small quiet" onClick={() => void restore(item.id)}>{t('Restore')}</button></li>)}</ul></details> : null}
    </section>
  );
}
