import { useQuery, useQueryClient } from '@tanstack/react-query';
import { t, locale } from '../../lib/i18n';
import { askConfirm } from '../../../../public/confirm.js';
import { onPhone } from '../../lib/webpush';
import { api, toast } from './ctx';

type Copies = { state: string; running: boolean; backup: string; removed: number; restored: number; total: number; problem: string; kept: { changed: number; linked: number } | null; left: number | null };
// The folder opens on the computer Rex Desk runs on, so its link is only on a page opened there.
const here = () => ['127.0.0.1', 'localhost'].includes(location.hostname) && !onPhone();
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
  const show = async () => { try { await api('/memory/vault-copies', { method: 'POST', data: { action: 'show' } }); } catch (error) { toast((error as Error).message, true); } };
  const partly = !data.running && Boolean(data.left && data.removed), takeOut = partly ? t('Take out the rest') : t('Take the copies out');
  const remove = async () => {
    if (await askConfirm(t`Take ${count(data.left || 0)} copied notes out of memory? A backup is made first, so you can put them back. Your notes folder and everything else agents remember stay as they are.`, { ok: takeOut })) await act('remove');
  };
  const restore = async () => {
    if (await askConfirm(t('Put the copied notes back into memory? Notes written since then stay as they are.'), { ok: t('Put the copies back') })) await act('restore');
  };
  const { changed = 0, linked = 0 } = data.kept || {};
  const stays = [changed === 1 ? t('1 note stays, because it was changed after it was copied.') : changed ? t`${count(changed)} notes stay, because they were changed after they were copied.` : '',
    linked === 1 ? t('1 note stays, because another note links to it.') : linked ? t`${count(linked)} notes stay, because other notes link to them.` : ''].filter(Boolean);
  const line = data.running
    ? data.state === 'backup' ? t('Making a backup and checking it…') : data.state === 'restoring' ? t`Putting them back: ${count(data.restored)} so far.` : t`Taking them out: ${count(data.removed)} of ${count(data.total)}.`
    : partly ? t`${count(data.removed)} of ${count(data.removed + (data.left || 0))} taken out. ${count(data.left || 0)} left.`
    : data.left ? t`${count(data.left)} notes were copied from your notes folder. Agents read that folder directly now, so the copies only take up space.` : data.removed ? t`${count(data.removed)} copied notes were taken out.` : '';
  return (
    <section className="sg-card" aria-labelledby="sg-copies"><div className="sg-head"><h3 id="sg-copies">{t('Copied notes in memory')}</h3></div>
      <div className="sg-copy"><div className="sg-copy-text" role="status">
        <span>{line}</span>{stays.map(words => <small key={words}>{words}</small>)}
        {data.problem ? <small className="error-text">{t(data.problem)}</small> : null}{data.backup ? <small>{t('A backup was kept.')}{here() ? <> <button type="button" className="linkish" onClick={() => void show()}>{t('Show in folder')}</button></> : null}</small> : null}</div>
        {data.running ? <button type="button" className="btn small" onClick={() => void act('stop')}>{t('Stop')}</button> : <>
          {data.backup && data.state !== 'restored' ? <button type="button" className="btn small" onClick={() => void restore()}>{t('Put the copies back')}</button> : null}
          {data.left ? <button type="button" className="btn small primary" onClick={() => void remove()}>{takeOut}</button> : null}</>}
      </div></section>
  );
}
