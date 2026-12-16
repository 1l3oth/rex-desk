/* eslint-disable @typescript-eslint/no-explicit-any */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { t, locale } from '../../lib/i18n';
import { useSnapshot } from '../../lib/query';
import { askConfirm } from '../../../../public/confirm.js';
import { Stage } from '../../classic/stage';
import { api, refresh, toast } from '../settings/ctx';

const gb = (mb: number) => mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${mb} MB`;
const ago = (at: string) => { if (!at) return ''; const minutes = Math.round((Date.now() - Date.parse(at)) / 60000); return minutes < 60 ? t`${Math.max(1, minutes)} min` : minutes < 2880 ? `${Math.round(minutes / 60)} h` : t`${Math.round(minutes / 1440)} days`; };
const time = (at: string, seconds = false) => new Date(at).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit', ...(seconds ? { second: '2-digit' } : {}) });
const SECTIONS = (): { side: string; title: string; help: string; groups: [string, string, string, string][] }[] => [
  { side: 'desk', title: t('In Rex Desk'), help: t('Started by Rex Desk for your agents. Idle agents use no memory: an agent\'s process ends when its reply is done.'), groups: [
    ['agents', t('Agents working now'), t('Stop'), t('No agent is working right now.')],
    ['previews', t('Previews'), t('End'), ''], ['browsers', t('Test browsers'), t('End'), '']] },
  { side: 'left', title: t('Left behind'), help: t('Nothing uses these any more. Free memory now ends them all.'), groups: [
    ['leftovers', t('Tools whose app closed'), t('End'), ''], ['servers', t('Other servers (another project or another Rex Desk)'), t('End'), '']] },
  { side: 'outside', title: t('Outside Rex Desk'), help: t('Claude Code you opened yourself, in Orca, a terminal or an editor. Rex Desk never ends these by itself. Ending one closes that conversation; anything it was doing stops.'), groups: [
    ['terminals', t('Claude Code windows'), t('End'), t('None open.')]] },
];

export default function Monitor() {
  const snap = useSnapshot().data as any;
  const client = useQueryClient();
  const { data } = useQuery({ queryKey: ['monitor'], queryFn: () => api<any>('/monitor') });
  const after = async () => { client.setQueryData(['monitor'], await api('/monitor?fresh=1')); await refresh(); };
  const act = (work: () => Promise<unknown>) => () => { void work().then(after).catch((error: Error) => toast(error.message, true)); };
  const clean = act(async () => { const result = await api<any>('/monitor/clean', { method: 'POST', data: {} }); toast(result.cleaned.length ? result.cleaned.length === 1 ? t`Freed ${result.cleaned.length} item.` : t`Freed ${result.cleaned.length} items.` : t('Nothing to free: everything running is in use.')); });
  const end = (item: any, side: string) => act(async () => {
    const outside = side === 'outside', label = item.label || 'this process';
    if (!await askConfirm(outside ? t`End "${label}"? It was opened outside Rex Desk. Its conversation closes and anything it was doing stops.` : t`End "${label}"?`)) return;
    const result = await api<any>('/monitor/end', { method: 'POST', data: { pid: Number(item.pid), outside } }); toast(t`Ended ${result.what || 'it'}.`);
  });
  const stop = (runId: string) => act(async () => { await api(`/runs/${runId}/stop`, { method: 'POST', data: {} }); toast(t('Stopped.')); });
  const auto = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const on = event.target.checked;
    try { await api('/config', { method: 'PUT', data: { ...snap?.config, autoFree: on } }); toast(on ? t('Rex Desk frees memory by itself when it runs low.') : t('Automatic freeing is off.')); await refresh(); } catch (error) { toast((error as Error).message, true); }
  };
  if (!snap) return null;
  if (!data) return <div className="md-in"><Stage title={t('Monitor')} meta={t('Reading this computer…')}><div className="empty"><p>{t('Reading what uses memory…')}</p></div></Stage></div>;
  const used = data.totalMb - data.freeMb, share = Math.round((used / data.totalMb) * 100), low = data.freeMb / data.totalMb < 0.15;
  const total = (keys: string[]) => keys.reduce((sum, key) => sum + (data.groups[key] || []).reduce((inner: number, item: any) => inner + item.mb, 0), 0);
  const row = (key: string, item: any, verb: string, side: string) => {
    const state = item.busy === true ? <span className="mo-state busy">{t('busy')}</span> : item.busy === false ? <span className="mo-state idle">{t('idle')}</span> : null;
    return <li className={`mo-row ${side}`} key={`${item.pid}:${item.runId || ''}`}><span className={`mo-badge ${side}`}>{side === 'outside' ? t('Outside') : side === 'left' ? t('Left behind') : t('Rex Desk')}</span>
      <span className="mo-what"><b>{item.label}</b><small title={item.cmd}>{[item.detail, `pid ${item.pid}`].filter(Boolean).join(' · ')}</small></span>
      <span className="mo-num">{gb(item.mb)}<small>{ago(item.started)}{state ? ' · ' : ''}{state}</small></span>
      <button type="button" className={`btn small${key === 'agents' ? ' danger' : side === 'outside' ? ' quiet danger' : ''}`} onClick={key === 'agents' && item.runId ? stop(item.runId) : end(item, side)}>{verb}</button></li>;
  };
  const cleaned = (data.cleaned || []).slice(-5).reverse();
  return (
    <div className="md-in"><Stage title={t('Monitor')} meta={data.liveRuns.length === 1 ? t`${gb(data.freeMb)} free · ${data.liveRuns.length} agent working` : t`${gb(data.freeMb)} free · ${data.liveRuns.length} agents working`} top>
      <div data-feature="monitor" className="page monitor">
        <section className="card mo-top">
          <div className="mo-head"><div><p className="mo-free"><b>{gb(data.freeMb)}</b> {t`free of ${gb(data.totalMb)}`}{low ? <> <span className="mo-low">{t('Low')}</span></> : null}</p><p className="muted small">{t`Rex Desk itself uses ${gb(data.deskMb)} · checked ${time(data.at, true)}`}</p></div>
            <div className="mo-actions"><button type="button" className="btn primary" onClick={clean}>{t('Free memory now')}</button><button type="button" className="btn" onClick={act(async () => {})}>{t('Check again')}</button></div></div>
          <meter className="mo-bar" min={0} max={100} low={70} high={85} optimum={20} value={share} aria-label={t`${share}% of memory in use`}>{share}%</meter>
          <label className="mo-auto"><input type="checkbox" data-mo-auto defaultChecked={snap.config?.autoFree !== false} onChange={event => void auto(event)} /><span>{t('Free memory by itself when it runs low, and hold agent loops until it is back')}</span></label>
          <p className="muted small">{t('You can also ask Rex Agent: "what is using my memory?" or "free some memory". It asks you before ending anything opened outside Rex Desk.')}</p></section>
        <div className="mo-grid">{SECTIONS().map(({ side, title, help, groups }) => {
          const keys = groups.map(([key]) => key), count = keys.reduce((sum, key) => sum + (data.groups[key] || []).length, 0);
          if (!count && side === 'left') return null;
          return <section className={`card mo-sec ${side}`} key={side}><header><h3>{title}</h3><span className="mo-mb">{count ? `${gb(total(keys))} · ${count}` : 'none'}</span></header><p className="muted small">{help}</p>
            {groups.map(([key, label, verb, empty]) => { const items = data.groups[key] || []; if (!items.length) return empty ? <p className="muted small mo-empty" key={key}>{empty}</p> : null;
              return [<h4 key={`h${key}`}>{label} <span>{items.length}</span></h4>, <ul className="mo-list" key={`u${key}`}>{items.map((item: any) => row(key, item, verb, side))}</ul>]; })}</section>;
        })}</div>
        {data.others?.length ? <section className="card mo-sec"><header><h3>{t('Other programs')}</h3></header><p className="muted small">{t('Not Claude Code and not Rex Desk. Close them in their own window if you need memory.')}</p><ul className="mo-plain">{data.others.map((item: any, index: number) => <li key={index}><span>{item.name}</span><span>{gb(item.mb)}</span></li>)}</ul></section> : null}
        {cleaned.length ? <section className="card mo-sec"><header><h3>{t('Freed lately')}</h3></header><ul className="mo-log">{cleaned.map((entry: any, index: number) => <li key={index}><b>{time(entry.at)}</b> {entry.reason}: {entry.what.join(', ')}</li>)}</ul></section> : null}
      </div>
    </Stage></div>
  );
}
