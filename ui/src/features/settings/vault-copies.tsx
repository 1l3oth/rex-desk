import { useQuery, useQueryClient } from '@tanstack/react-query';
import { t, locale } from '../../lib/i18n';
import { askConfirm } from '../../../../public/confirm.js';
import { api, toast } from './ctx';

type Copies = { state: string; running: boolean; backup: string; removed: number; restored: number; total: number; problem: string; kept: { changed: number; linked: number } | null; left: number | null };
const count = (value: number) => value.toLocaleString(locale());

// Notes an earlier version copied from the person's notes folder into memory: take them out, with a backup first, or put them back.
// Shown only while there is something to take out or put back. Nothing here runs by itself.
export function VaultCopies() {
  const client = useQueryClient();
  const query = useQuery({ queryKey: ['vault-copies'], queryFn: () => api<Copies>('/memory/vault-copies'), refetchInterval: found => (found.state.data?.running ? 1000 : false) });
  const data = query.data;
  if (!data || (!data.running && !data.left && !data.backup)) return null;
  const act = async (action: string) => {
    try { client.setQueryData(['vault-copies'], await api<Copies>('/memory/vault-copies', { method: 'POST', data: { action } })); await query.refetch(); } catch (error) { toast((error as Error).message, true); }
  };
  const remove = async () => {
    if (await askConfirm(t`Take ${count(data.left || 0)} copied notes out of memory? A backup is made first, so you can put them back. Your notes folder and everything else agents remember stay as they are.`, { ok: t('Take them out') })) await act('remove');
  };
  const restore = async () => {
    if (await askConfirm(t('Put the copied notes back into memory? Notes written since then stay as they are.'), { ok: t('Put them back') })) await act('restore');
  };
  const kept = data.kept && data.kept.changed + data.kept.linked ? t`Kept: ${count(data.kept.changed + data.kept.linked)} (${count(data.kept.changed)} changed after the copy, ${count(data.kept.linked)} linked from other notes).` : '';
  const line = data.running
    ? data.state === 'backup' ? t('Making a backup and checking it…') : data.state === 'restoring' ? t`Putting them back: ${count(data.restored)} so far.` : t`Taking them out: ${count(data.removed)} of ${count(data.total)}.`
    : data.left ? t`${count(data.left)} notes were copied from your notes folder. Agents read that folder directly now, so the copies only take up space.` : data.state === 'done' ? t`${count(data.removed)} copied notes were taken out.` : '';
  return (
    <section className="sg-card" aria-labelledby="sg-copies"><div className="sg-head"><h3 id="sg-copies">{t('Copied notes in memory')}</h3></div>
      <div className="sg-clean"><div className="sg-clean-text" role="status">
        <span>{line}</span>{!data.running && data.state === 'stopped' && data.removed ? <small>{t`Stopped. ${count(data.removed)} are out so far.`}</small> : null}{kept ? <small>{kept}</small> : null}
        {data.problem ? <small className="error-text">{t(data.problem)}</small> : null}{data.backup ? <small className="st-folder-path">{t`Backup: ${data.backup}`}</small> : null}</div>
        {data.running ? <button type="button" className="btn small" onClick={() => void act('stop')}>{t('Stop')}</button> : <>
          {data.backup && data.state !== 'restored' ? <button type="button" className="btn small" onClick={() => void restore()}>{t('Put them back')}</button> : null}
          {data.left ? <button type="button" className="btn small primary" onClick={() => void remove()}>{data.state === 'stopped' && data.removed ? t('Go on') : t('Take them out')}</button> : null}</>}
      </div></section>
  );
}
