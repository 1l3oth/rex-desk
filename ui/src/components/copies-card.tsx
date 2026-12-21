import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { t, locale } from '../lib/i18n';
import { api } from '../lib/api';
import { useUi } from '../lib/ui-store';

// An earlier version (0.0.206 to 0.0.209) copied the person's notes folder into memory, thousands of notes on some desks, which
// slowed the app. This card says so once, in the corner the update card uses, and takes them out only when the person presses
// the button: the same keep rules, backup and put-back as Settings > Storage (src/vault-copies.js). "Ask me in a week" puts it off.
type Copies = { state: string; running: boolean; backup: string; removed: number; total: number; problem: string; left: number | null };
const LATER = 'rex-copies-later', WEEK = 7 * 24 * 3600 * 1000;
const putOff = () => { try { return Date.now() - Number(localStorage.getItem(LATER) || 0) < WEEK; } catch { return false; } };
const count = (value: number) => value.toLocaleString(locale());
const ICON = <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M8 4h8l4 4v12H8z" /><path d="M4 8v12h4" /><path d="M12 13h5M12 17h5" /></svg>;
const CLOSE = <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>;

export function CopiesCard() {
  const client = useQueryClient(), [later, setLater] = useState(putOff), [pressed, setPressed] = useState(false), embed = document.documentElement.classList.contains('embed');
  // Asked once per open, a little after start, and every second only while it works.
  const query = useQuery({ queryKey: ['vault-copies'], queryFn: () => api<Copies>('/memory/vault-copies'), enabled: !later && !embed, staleTime: Infinity, refetchInterval: found => (found.state.data?.running ? 1000 : false) });
  const data = query.data;
  if (later || embed || !data) return null;
  const working = data.running, done = pressed && !working && data.state === 'done';
  if (!working && !done && !data.left) return null;
  const close = () => { try { localStorage.setItem(LATER, String(Date.now())); } catch { /* private mode: it asks again next time */ } setLater(true); };
  // While it works the card only steps aside for this open; the work goes on and Settings > Storage shows it.
  const hide = () => setLater(true);
  const act = async (action: string) => {
    try { setPressed(true); client.setQueryData(['vault-copies'], await api<Copies>('/memory/vault-copies', { method: 'POST', data: { action } })); await query.refetch(); } catch (error) { useUi.getState().say((error as Error).message, true); }
  };
  const title = done ? t`${count(data.removed)} copied notes taken out` : working ? t('Removing copied notes') : t('Remove copied notes?');
  const meta = working ? (data.state === 'backup' ? t('Making a backup and checking it…') : t`Taking them out: ${count(data.removed)} of ${count(data.total)}`) : done ? t('Agents read your notes folder directly.') : t`${count(data.left || 0)} copies in memory`;
  const share = data.state !== 'backup' && data.total ? Math.round(data.removed / data.total * 100) : 0;
  return (
    <aside data-feature="copies-card" id="copies-card" role="region" aria-labelledby="copies-card-title">
      <header className="uc-head"><span className="uc-mark">{ICON}</span><div className="uc-title"><h2 id="copies-card-title">{title}</h2><p className="uc-meta" role="status">{meta}</p></div>
        {working ? <button type="button" className="uc-close" onClick={hide} aria-label={t('Hide')}>{CLOSE}</button> : null}</header>
      {done ? <><p className="uc-lead">{t('A backup was made first. Settings > Storage can put them back.')}</p><p className="uc-path">{data.backup}</p></> : working ? <div className={`uc-bar${share ? '' : ' uc-bar-unknown'}`} role="progressbar" aria-label={title} aria-valuemin={0} aria-valuemax={100} aria-valuenow={share || undefined}><i style={{ width: `${share || 30}%` }} /></div> : <>
        <p className="uc-lead">{t('An earlier version copied your notes folder into memory, which slows Rex Desk down. Agents read the folder itself now, so the copies are not needed.')}</p>
        <ul className="uc-notes">
          <li>{t('Your own files stay where they are.')}</li>
          <li>{t('A backup is made first, and you can put them back in Settings > Storage.')}</li>
          <li>{t('Copies that were changed, or that other notes link to, stay.')}</li>
        </ul></>}
      <p className="uc-error" role="alert" hidden={!data.problem}>{data.problem ? t(data.problem) : ''}</p>
      <footer className="uc-foot"><div className="uc-actions">
        {working ? <button type="button" className="btn quiet" onClick={() => void act('stop')}>{t('Stop')}</button>
          : done ? <button type="button" className="btn primary" onClick={close}>{t('OK')}</button>
          : <><button type="button" className="btn quiet" onClick={close}>{t('Ask me in a week')}</button><button type="button" className="btn primary" onClick={() => void act('remove')}>{data.state === 'stopped' && data.removed ? t('Go on') : t('Remove copies')}</button></>}
      </div></footer>
    </aside>
  );
}
