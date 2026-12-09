/* eslint-disable @typescript-eslint/no-explicit-any */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { t } from '../../lib/i18n';
import { installUpdate } from '../../lib/update';
import { api, put, refresh, toast, useSettings, useSt } from './ctx';

const MARK = <svg viewBox="0 0 64 64" width="72" height="72" aria-hidden="true"><rect x="2" y="2" width="60" height="60" rx="14" fill="#4b5563" /><g fill="#fff"><rect x="16" y="16" width="14" height="14" rx="3" /><rect x="34" y="16" width="14" height="14" rx="3" /><rect x="16" y="34" width="14" height="14" rx="3" /><rect x="34" y="34" width="14" height="14" rx="3" opacity=".47" /></g></svg>;
const countText = (value: unknown) => Number(value || 0).toLocaleString();

export default function About() {
  const { snap } = useSt();
  const client = useQueryClient();
  const checking = useSettings(state => state.extra.checking);
  const about = useQuery({ queryKey: ['about'], queryFn: () => api<any>('/about').catch(error => ({ error: error.message })) });
  const update = snap.update || {};
  const version = update.current || about.data?.version || '';
  const status = !update.supported ? t('Runs from source code and updates with Git.') : update.ready ? t`Version ${update.available?.version} is downloaded and ready.` : update.available ? t`Version ${update.available.version} is on its way.` : update.checkedAt ? t('Up to date.') : t('Not checked yet.');
  const check = async () => {
    put({ checking: true });
    try { const next = await api<any>('/update/check', { method: 'POST' }); toast(next.error || (next.available ? t`Rex Desk ${next.available.version} is ${next.ready ? 'ready to install' : 'downloading'}.` : t('Rex Desk is up to date.')), Boolean(next.error)); await refresh(); }
    catch (error) { toast((error as Error).message, true); }
    finally { put({ checking: false }); }
  };
  const countAgain = async () => { client.setQueryData(['about'], null); client.setQueryData(['about'], await api<any>('/about?fresh=1').catch(error => ({ error: error.message }))); };
  const installing = useSettings(state => state.extra.installing);
  const install = async () => { put({ installing: true }); const problem = await installUpdate(api).catch((error: Error) => error.message); put({ installing: false }); if (problem) toast(problem, true); };
  const data = about.data, c = data?.counts || {};
  return <>
    <div className="ab-hero">{MARK}<div><h2>{t('Rex Desk')}</h2><p className="ab-ver">{version ? t`Version ${version}${update.stage ? ` · ${update.stage}` : ''}` : t('Development copy')}</p><p className={`ab-status${update.ready || update.available ? ' new' : ''}`}>{status}</p>
      <div className="ab-actions">{update.supported ? <button type="button" className="btn small" disabled={checking} onClick={() => void check()}>{checking ? t('Checking…') : t('Check for updates')}</button> : null}{update.ready ? <button type="button" className="btn small primary" disabled={Boolean(installing)} onClick={() => void install()}>{installing ? t('Updating…') : t('Install and restart')}</button> : null}</div></div></div>
    {data?.error ? <p className="error-text">{t(data.error)}</p> : <>
      <h3>{t('What it holds')}</h3>
      {!data ? <div className="ab-tiles ab-loading">{[0, 1, 2, 3, 4].map(index => <div className="ab-tile" key={index}><b>&nbsp;</b><span>&nbsp;</span></div>)}</div>
        : <><div className="ab-tiles">{[[t('Agents'), c.agents], [t('Chats'), c.chats], [t('Group chats'), c.rooms], [t('Tasks'), c.tasks], [t('Files from agents'), c.files]].map(([label, value]) => <div className="ab-tile" key={label}><b>{countText(value)}</b><span>{label}</span></div>)}</div>
          <div className="ab-foot"><button type="button" className="btn small" onClick={() => void countAgain()}>{t('Count again')}</button></div></>}
    </>}
  </>;
}
