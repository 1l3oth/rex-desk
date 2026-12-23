/* eslint-disable @typescript-eslint/no-explicit-any */
import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { t, locale } from '../../lib/i18n';
import { askConfirm } from '../../../../public/confirm.js';
import { api, refresh, toast, useSt } from './ctx';
import { Panel, Pick, Svg, Tip } from './bits';
import { Skeleton } from './tab-projects';
import { VaultCopies } from './vault-copies';

const size = (value: number) => { const units = ['B', 'KB', 'MB', 'GB', 'TB']; let amount = Number(value) || 0, at = 0; while (amount >= 1024 && at < units.length - 1) { amount /= 1024; at += 1; } return `${amount.toFixed(amount >= 100 || at === 0 ? 0 : 1)} ${units[at]}`; };
const day = (iso: string) => iso ? new Date(iso).toLocaleDateString(locale(), { year: 'numeric', month: 'short', day: 'numeric' }) : '';
const IMAGE = /\.(png|jpe?g|gif|webp|bmp|svg)$/i, VIDEO = /\.(mp4|webm|mov)$/i;
const KIND_COLORS: Record<string, string> = { chat: '#3b6cf6', raw: '#e0663f', records: '#8b8fa3', files: '#1f9d63', backups: '#c98a12', models: '#9b5de5' };
const KIND_LABELS = (): Record<string, string> => ({ chat: t('Chat history'), raw: t('Raw agent output'), records: t('Other records'), files: t('Files'), backups: t('Backups and app copies'), models: t('Voice models') });
const PLACE_LABELS = (): Record<string, string> => ({ uploads: t('Files you attached'), artifacts: t('Agent files and evidence'), 'room-images': t('Group chat pictures'), 'old-artifacts': t('Older agent files'), backups: t('Database backups'), handoffs: t('Chat handoffs'), runtime: t('Agent copies of the app') });
const CLEAN_LABELS = (): Record<string, [string, string]> => ({
  'raw-output': [t('Raw agent output older than 30 days'), t('What agents printed while working (tool results, logs). Messages and the agent\'s memory of the chat stay; old runs show fewer details in Activity.')],
  'old-media': [t('Screenshots and recordings older than 60 days'), t('Agents\' evidence pictures and videos. The chat shows "file removed" where they were.')],
  duplicates: [t('Duplicate files'), t('The same file kept more than once. The oldest copy stays.')],
  'old-backups': [t('Database backups older than 30 days'), t('Copies Rex Desk made before big changes. The newest stays.')],
  'old-copies': [t('Old copies of the app for agents'), t('Agents run from a copy of the current version; older ones are left over from updates.')],
});
const I = {
  folder: <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /></svg>,
  file: <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true"><path d="M6 3h8l4 4v14H6z" /><path d="M14 3v4h4" /></svg>,
  reveal: <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /><path d="M12 10.5v5M9.8 13.2 12 15.5l2.2-2.3" /></svg>,
  up: <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6" /></svg>,
};
const HISTORY = () => [{ value: '0', label: t('Forever') }, { value: '365', label: t('1 year') }, { value: '180', label: t('6 months') }, { value: '90', label: t('3 months') }, { value: '30', label: t('1 month') }];
const FOLDER_ROWS = (): [string, string, string, string][] => [
  ['data', t('Rex Desk data'), t('Chats, tasks, settings and saved keys.'), 'restart'],
  // Home folder on purpose: every account and agent on this computer reads the same AI memory.
  ['memory', t('AI memory'), t('What agents know about you and your projects. Every agent and every account on this computer reads it, so it stays in your home folder.'), 'fixed'],
  ['files', t('Files from agents'), t('Screenshots, recordings and files you attach.'), 'now'],
];
const FOLDER_ICONS: Record<string, string> = {
  data: '<ellipse cx="12" cy="5.5" rx="7.5" ry="2.8"/><path d="M4.5 5.5v6.5c0 1.5 3.4 2.8 7.5 2.8s7.5-1.3 7.5-2.8V5.5"/><path d="M4.5 12v6.5c0 1.5 3.4 2.8 7.5 2.8s7.5-1.3 7.5-2.8V12"/>',
  memory: '<path d="M12 6.5c-1.6-1.3-4-2-7.5-2v13c3.5 0 5.9.7 7.5 2 1.6-1.3 4-2 7.5-2v-13c-3.5 0-5.9.7-7.5 2Z"/><path d="M12 6.5v13"/>',
  files: '<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><circle cx="9" cy="10" r="1.7"/><path d="m20.5 16-4.5-4.5-8.5 8"/>',
};
const pathParts = (value: string) => String(value || '').split(/(?<=[\\/])/).flatMap((part, index) => index ? [<wbr key={index} />, part] : [part]);

function useHistory() {
  const { config } = useSt();
  const value = String(Number(config().keepHistory) || 0);
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const input = ref.current?.querySelector<HTMLInputElement>('#sg-history'); if (!input) return;
    const change = async () => {
      const days = Number(input.value) || 0, now = Number(config().keepHistory) || 0;
      if (days === now) return;
      const label = HISTORY().find(item => item.value === String(days))?.label || '';
      if (days && (!now || days < now) && !await askConfirm(t`Keep chat history for ${label}? Messages older than that are deleted now and from then on, here and in the cloud. Agent memory, tasks and pinned items stay.`)) { input.value = String(now); return; }
      try {
        const result = await api<any>('/storage/history', { method: 'PUT', data: { days } });
        toast(result.removed ? (result.removed === 1 ? t('Saved. 1 old message deleted.') : t`Saved. ${result.removed} old messages deleted.`) : t('Saved.'));
        await refresh();
      } catch (error) { toast((error as Error).message, true); }
    };
    input.addEventListener('change', change);
    return () => input.removeEventListener('change', change);
  });
  return <section className="sg-card sg-keep" aria-labelledby="sg-keep" ref={ref} key={value}><div className="sg-head"><h3 id="sg-keep">{t('Keep chat history')}</h3><Pick id="sg-history" label={t('Keep chat history')} value={value} items={HISTORY()} compact /></div>
    <p className="muted small">{value === '0' ? t('Messages are kept until you delete them.') : t('Older messages are deleted on their own, here and in the cloud. Agent memory, tasks and pinned items stay.')}</p></section>;
}

function useStorage() {
  const { open } = useSt();
  const client = useQueryClient();
  const [box, setBox] = useState({ place: '', folder: '', sort: 'size', query: '', selected: new Set<string>(), busy: '', done: {} as Record<string, any> });
  const set = (patch: Partial<typeof box>) => setBox(old => ({ ...old, ...patch }));
  const storage = useQuery({ queryKey: ['storage'], queryFn: () => api<any>('/storage'), refetchInterval: query => ((query.state.data as any)?.counting || (query.state.data as any)?.clearing || (query.state.data as any)?.waiting) ? 3000 : false });
  const billing = useQuery({ queryKey: ['billing', 'storage'], queryFn: () => api<any>('/billing', { timeout: 8000 }).catch(() => null) });
  const data = storage.data;
  const place = box.place && data?.places.some((item: any) => item.id === box.place) ? box.place : data?.places[0]?.id || '';
  const list = useQuery({
    queryKey: ['storage-list', box.query, place, box.folder], enabled: Boolean(data),
    queryFn: async () => box.query ? { items: (await api<any>(`/storage/search?q=${encodeURIComponent(box.query)}`)).items, search: true } : place ? api<any>(`/storage/list?place=${encodeURIComponent(place)}&folder=${encodeURIComponent(box.folder)}`) : { items: [] },
    placeholderData: old => old,
  });
  const searchTimer = useRef(0);
  const reload = () => Promise.all([client.refetchQueries({ queryKey: ['storage'] }), client.refetchQueries({ queryKey: ['storage-list'] })]);
  if (!data) return { ready: false as const, error: storage.error ? (storage.error as Error).message : '' };
  const labels = PLACE_LABELS(), files = list.data || { items: [] };
  const go = (patch: Partial<typeof box>) => set({ ...patch, selected: new Set() });
  const onClick = async (event: React.MouseEvent) => {
    const target = event.target as HTMLElement;
    const pick = target.closest<HTMLInputElement>('[data-sg-pick]');
    if (pick) { const selected = new Set(box.selected); if (pick.checked) selected.add(pick.dataset.sgPick!); else selected.delete(pick.dataset.sgPick!); set({ selected }); return; }
    const button = target.closest<HTMLElement>('[data-sg]'); if (!button) return;
    const action = button.dataset.sg;
    try {
      if (action === 'place') go({ place: button.dataset.id, folder: '', query: '' });
      else if (action === 'open' || action === 'crumb') go({ folder: button.dataset.path });
      else if (action === 'up') go({ folder: box.folder.split(/[\\/]/).slice(0, -1).join('/') });
      else if (action === 'sort') set({ sort: button.dataset.id });
      else if (action === 'clear') set({ selected: new Set() });
      else if (action === 'reveal') await api('/storage/reveal', { method: 'POST', data: { place: button.dataset.place, path: button.dataset.path } });
      else if (action === 'chat') open('specialist', button.dataset.agent);
      else if (action === 'delete') {
        const items = [...box.selected].map(key => { const [where, path] = key.split('\n'); return { place: where, path }; });
        const bytes = (files.items || []).filter((item: any) => box.selected.has(`${item.place || place}\n${item.path}`)).reduce((sum: number, item: any) => sum + item.size, 0);
        if (!await askConfirm(t`Delete ${items.length} items? ${size(bytes)} of space comes back. They are also deleted from the cloud backup, and chats show "file removed" where they were.`)) return;
        try { const result = await api<any>('/storage/delete', { method: 'POST', data: { items } }); toast(t`Deleted. ${size(result.freed)} freed.`); } catch (error) { toast((error as Error).message, true); }
        set({ selected: new Set() }); await reload();
      } else if (action === 'twins') {
        // Duplicates are looked for only on request: it reads every file of the same size, which takes a while on a big desk.
        set({ busy: 'twins' });
        try { const more = await api<any>('/storage/duplicates', { method: 'POST', data: {}, timeout: 600000 }); client.setQueryData(['storage'], (old: any) => ({ ...old, ...more })); } catch (error) { toast((error as Error).message, true); }
        set({ busy: '' });
      } else if (action === 'unwait') { set({ busy: 'unwait' }); try { await api('/storage/clean', { method: 'POST', data: { id: button.dataset.id, stop: true } }); } finally { await reload(); set({ busy: '' }); }
      } else if (action === 'clean') {
        const id = button.dataset.id!, [label] = CLEAN_LABELS()[id] || [id];
        if (id === 'raw-output' && !await askConfirm(t`Delete raw agent output older than 30 days? Messages and the agents' memory of their chats stay. Agents working now finish first, then it starts. You can keep working.`, { ok: t('Delete') })) return;
        set({ busy: id });
        // Shows "Clearing now" while this request is still open.
        if (id === 'raw-output') window.setTimeout(() => void client.refetchQueries({ queryKey: ['storage'] }), 500);
        try { const result = await api<any>('/storage/clean', { method: 'POST', data: { id }, timeout: 600000 }); setBox(old => ({ ...old, done: { ...old.done, [id]: result } })); if (!result.waiting) toast(result.running ? t`${label}: still being cleared. It goes on by itself, and you can close Settings.` : result.kept > result.freed ? t`${label}: cleared.` : t`${label}: ${size(result.freed)} freed.`); } catch (error) { toast((error as Error).message, true); }
        await reload(); set({ busy: '' });
      }
    } catch (error) { toast((error as Error).message, true); }
  };
  const onInput = (event: React.FormEvent) => {
    const input = event.target as HTMLInputElement; if (input.name !== 'sg-search') return;
    clearTimeout(searchTimer.current);
    searchTimer.current = window.setTimeout(() => go({ query: input.value.trim() }), 300);
  };

  const usage = data.usage, kinds = KIND_LABELS(), total = usage?.total || 1;
  let x = 0;
  const bar = (usage?.kinds || []).filter((kind: any) => kind.bytes > 0).map((kind: any) => { const width = Math.max(kind.bytes / total * 1000, 4), rect = <rect key={kind.id} x={x.toFixed(1)} y="0" width={Math.max(width - 3, 1).toFixed(1)} height="14" fill={KIND_COLORS[kind.id]}><title>{`${kinds[kind.id]} · ${size(kind.bytes)}`}</title></rect>; x += width; return rect; });
  const space = billing.data?.space, db = space?.database, cloudFiles = space?.files;
  const cloudRow = (label: string, used: number, limit: number) => used == null ? null : <div className="sg-cloud-row" key={label}><span>{label}</span><svg className="sg-meter" viewBox="0 0 100 8" preserveAspectRatio="none" role="img" aria-label={`${label}: ${size(used)}${limit ? ` / ${size(limit)}` : ''}`}><rect width="100" height="8" rx="4" className="sg-meter-back" /><rect width={limit ? Math.max(1, Math.min(100, used / limit * 100)).toFixed(1) : 0} height="8" rx="4" className="sg-meter-fill" /></svg><b>{size(used)}{limit ? <> <small>/ {size(limit)}</small></> : null}</b></div>;
  const cloud = !billing.isFetched ? <Skeleton rows={2} /> : !billing.data ? null : !billing.data.signedIn ? <p className="muted small">{t('Sign in with your Rex Desk account to see your cloud space.')}</p>
    : (db || cloudFiles) ? <>{cloudRow(t('Cloud database'), db?.used, db?.limit)}{cloudRow(t('Cloud files'), cloudFiles?.used, cloudFiles?.limit)}<p className="muted small">{t('Cleaning up here also deletes the cloud copy. The cloud number updates within a few minutes.')}</p></>
      : <p className="muted small">{t('Cloud backup is off, so nothing is kept in the cloud.')}</p>;
  const usageCard = <section className="sg-card" aria-labelledby="sg-use"><div className="sg-head"><h3 id="sg-use">{t('On this computer')}</h3>{data.counting && usage ? <small className="muted">{t('Updating…')}</small> : null}<b className="sg-total">{usage ? size(usage.total) : ''}</b></div>
    {!usage ? <Skeleton rows={3} /> : <><svg className="sg-bar" viewBox={`0 0 ${Math.max(x, 1).toFixed(1)} 14`} preserveAspectRatio="none" role="img" aria-label={t('What takes the space')}>{bar}</svg><ul className="sg-legend">{(usage?.kinds || []).map((kind: any) => <li key={kind.id}><svg width="10" height="10" aria-hidden="true"><rect width="10" height="10" rx="3" fill={KIND_COLORS[kind.id]} /></svg><span>{kinds[kind.id]}</span><b>{size(kind.bytes)}</b></li>)}</ul></>}
    <div className="sg-head sg-cloudhead"><h3>{t('In the cloud')}</h3></div>{cloud}</section>;

  const cleanLabels = CLEAN_LABELS();
  const cleanCard = <section className="sg-card" aria-labelledby="sg-clean"><div className="sg-head"><h3 id="sg-clean">{t('Clean up')}</h3></div>{data.suggestions.length ? <ul className="sg-cleans">{data.suggestions.map((item: any) => {
    const [label, note] = cleanLabels[item.id] || [item.label, item.note], mine = box.done[item.id], raw = item.id === 'raw-output', clearing = raw && Boolean(data.clearing);
    // Raw output can wait for agents and take minutes: how it stands and how it ended come with the sizes, so every page shows the same.
    const waiting = raw ? Number(data.waiting) || 0 : 0, done = !raw ? mine : box.busy === item.id && !clearing ? null : data.cleared;
    const line = waiting ? (waiting === 1 ? t('Waiting for 1 agent to finish. It starts by itself.') : t`Waiting for ${waiting} agents to finish. It starts by itself.`) : clearing ? t('Clearing now…')
      : done ? (done.stuck || done.kept > done.freed ? t`Cleared. Rex Desk keeps this ${size(done.kept)} of your disk and fills it before its chats and tasks take more.` : t`Freed ${size(done.freed)}: ${size(done.before)} before, ${size(done.after)} now.`) : '';
    const failed = raw && !waiting && !clearing && box.busy !== item.id && item.bytes > 0 && data.clearFailed;
    const state = failed ? <span className="sg-done bad" role="status">{t('Not all of it was cleared. Try again.')}</span> : line ? <span className="sg-done" role="status">{line}</span> : null;
    const button = item.bytes == null ? <button type="button" className="btn" data-sg="twins" disabled={Boolean(box.busy)}>{box.busy === 'twins' ? t('Looking…') : t('Find duplicates')}</button>
      : waiting ? <button type="button" className="btn" data-sg="unwait" data-id={item.id} disabled={Boolean(box.busy)}>{t('Cancel')}</button>
        : <button type="button" className={`btn${item.bytes && box.busy !== item.id && !clearing ? ' primary' : ''}`} data-sg="clean" data-id={item.id} disabled={!item.bytes || Boolean(box.busy) || clearing}>{box.busy === item.id || clearing ? t('Cleaning…') : failed ? t('Try again') : t('Clean up')}</button>;
    return <li className={`sg-clean${item.bytes === 0 && !waiting ? ' nothing' : ''}`} key={item.id}><b>{label}</b><span className={`sg-clean-size${item.bytes ? '' : ' muted'}`}>{item.bytes == null ? t('Not checked') : item.bytes ? size(item.bytes) : t('Nothing')}</span>{button}<small>{note}</small>{state}</li>;
  })}</ul> : <p className="muted">{t('Counting what Rex Desk keeps…')}</p>}</section>;

  const used = Object.fromEntries((usage?.places || []).map((item: any) => [item.id, item.bytes]));
  const items = [...(files.items || [])].sort((left: any, right: any) => box.sort === 'name' ? left.name.localeCompare(right.name) : box.sort === 'date' ? String(right.modified).localeCompare(String(left.modified)) : right.size - left.size || Number(right.folder) - Number(left.folder));
  const selected = items.filter(item => box.selected.has(`${item.place || place}\n${item.path}`)), freed = selected.reduce((sum, item) => sum + item.size, 0);
  const sortButton = (id: string, label: string) => <button type="button" className={`sg-sort${box.sort === id ? ' on' : ''}`} data-sg="sort" data-id={id} aria-pressed={box.sort === id}>{label}</button>;
  const browser = <section className="sg-card sg-browser" aria-labelledby="sg-files"><div className="sg-head"><h3 id="sg-files">{t('Files')}</h3><input type="search" className="sg-search" name="sg-search" defaultValue={box.query} placeholder={t('Search file names')} aria-label={t('Search file names')} autoComplete="off" /></div>
    <div className="sg-split"><nav className="sg-tree" aria-label={t('Rex Desk folders')}>{data.places.map((item: any) => <button type="button" key={item.id} className={`sg-place${item.id === place && !box.query ? ' on' : ''}`} data-sg="place" data-id={item.id} title={item.directory}>{I.folder}<span>{labels[item.id] || item.label}</span><small>{item.id in used ? size(used[item.id]) : ''}</small></button>)}</nav>
      <div className="sg-pane"><div className="sg-bar2">{box.folder && !box.query ? <button type="button" className="btn small quiet" data-sg="up" aria-label={t('Up one folder')}>{I.up}</button> : null}
        <div className="sg-crumbs">{box.query ? <span>{t`Search: ${box.query}`}</span> : <><button type="button" className="sg-crumb" data-sg="crumb" data-path="">{labels[place] || ''}</button>{box.folder.split(/[\\/]/).filter(Boolean).map((part, index, parts) => [<span aria-hidden="true" key={`s${index}`}>›</span>, <button type="button" className="sg-crumb" data-sg="crumb" data-path={parts.slice(0, index + 1).join('/')} key={`b${index}`}>{part}</button>])}</>}</div>
        <span className="spacer"></span><span className="sg-sortby">{t('Sort')}</span>{sortButton('size', t('Size'))}{sortButton('date', t('Date'))}{sortButton('name', t('Name'))}</div>
        {selected.length ? <div className="sg-selbar" role="status"><span>{t`${selected.length} selected · ${size(freed)}`}</span><button type="button" className="btn small" data-sg="clear">{t('Clear')}</button><button type="button" className="btn small danger" data-sg="delete">{t('Delete')}</button></div> : null}
        {items.length ? <div className="sg-tablewrap"><table className="sg-table"><thead><tr><th className="sg-check"><span className="sg-sr">{t('Select')}</span></th><th>{t('Name')}</th><th className="sg-num">{t('Size')}</th><th>{t('Date')}</th><th><span className="sg-sr">{t('Actions')}</span></th></tr></thead><tbody>{items.map(item => {
          const where = item.place || place, key = `${where}\n${item.path}`, url = `/api/storage/file?place=${encodeURIComponent(where)}&path=${encodeURIComponent(item.path)}`;
          const owner = item.owner?.name ? (item.owner.agentId ? <button type="button" className="sg-owner" data-sg="chat" data-agent={item.owner.agentId} title={t('Open its chat')}>{item.owner.name}</button> : <span className="sg-owner">{item.owner.name}</span>) : null;
          const sub = item.folder ? (item.files === 1 ? t('1 file') : t`${item.files} files`) : '';
          return <tr className={box.selected.has(key) ? 'on' : ''} key={key}><td className="sg-check">{item.locked ? <span className="sg-lock" title={t('Agents run from this now, so it stays')}>●</span> : <input type="checkbox" data-sg-pick={key} aria-label={t`Select ${item.name}`} checked={box.selected.has(key)} onChange={() => {}} />}</td>
            <td><div className="sg-file">{item.folder ? <span className="sg-ic">{I.folder}</span> : IMAGE.test(item.name) ? <img className="sg-thumb" src={url} alt="" loading="lazy" /> : <span className="sg-ic">{I.file}</span>}<div className="sg-fname">{item.folder ? <button type="button" className="sg-name" data-sg="open" data-path={item.path}>{item.name}</button> : <a className="sg-name" href={url} target="_blank" rel="noopener" data-sg-preview={IMAGE.test(item.name) || VIDEO.test(item.name) ? '1' : ''}>{item.name}</a>}<small>{sub ? `${sub}${item.owner?.name ? ' · ' : ''}` : ''}{owner}</small></div></div></td><td className="sg-num">{size(item.size)}</td><td className="sg-date">{day(item.modified)}</td>
            <td className="sg-acts">{item.folder ? null : <button type="button" className="sg-icon-btn" data-sg="reveal" data-place={where} data-path={item.path} title={t('Show in folder')} aria-label={t`Show ${item.name} in its folder`}>{I.reveal}</button>}</td></tr>;
        })}</tbody></table></div> : <p className="sh-empty">{box.query ? t('No file with that name.') : t('This folder is empty.')}</p>}
      </div></div></section>;
  return { ready: true as const, onClick, onInput, usageCard, cleanCard, browser };
}

function useFolders() {
  const client = useQueryClient();
  const query = useQuery({ queryKey: ['folders'], queryFn: () => api<any>('/folders').catch(error => ({ error: error.message })) });
  const folders = query.data, rows = FOLDER_ROWS();
  const openFolder = (kind: string) => void api('/folders/open', { method: 'POST', data: { kind } }).catch((error: Error) => toast(error.message, true));
  const move = async (kind: string) => {
    try {
      const label = rows.find(([id]) => id === kind)![1];
      const picked = await api<any>('/folders/pick', { method: 'POST', data: {} }).catch(() => null);
      if (!picked?.path) return;
      if (kind === 'files') { const next = await api<any>('/folders/files', { method: 'POST', data: { to: picked.path } }); client.setQueryData(['folders'], next); toast(t`${label} moved to ${next.files}.`); return; }
      const note = kind === 'memory' ? ' Agents start their next chat fresh, with a summary of the old one.' : '';
      if (!await askConfirm(t`Move ${label.toLowerCase()} to ${picked.path}?\n\nRex Desk restarts, copies everything there, and opens again in a few seconds. The old folder stays as a backup you can delete later.${note}`)) return;
      await api('/folders/move', { method: 'POST', data: { kind, to: picked.path, restart: true } });
      const wait = document.createElement('div'); wait.className = 'dialog-back tour-wait';
      const card = document.createElement('div'); card.className = 'tour-card';
      const head = document.createElement('h2'); head.textContent = t('Moving your folder');
      const line = document.createElement('p'); line.textContent = t('Rex Desk is restarting. This page opens again by itself.');
      card.append(head, line); wait.append(card); document.body.append(wait);
      await new Promise(resolve => setTimeout(resolve, 3000));
      for (let i = 0; i < 120; i++) { try { if ((await fetch('/api/folders', { cache: 'no-store' })).status < 500) break; } catch { /* still restarting */ } await new Promise(resolve => setTimeout(resolve, 1000)); }
      location.reload();
    } catch (error) { toast((error as Error).message, true); }
  };
  const body = !folders ? <p className="muted">{t('Finding your folders…')}</p> : folders.error ? <p className="error-text">{folders.error}</p> : (() => {
    const pending: Record<string, string> = { data: folders.dataPending, memory: folders.memoryPending };
    return <div className="st-folders">{rows.map(([kind, label, help, when]) => <div className="st-folder" key={kind}><span className={`st-folder-icon st-folder-${kind}`}><Svg inner={FOLDER_ICONS[kind]} width={1.8} /></span><div className="st-folder-text"><b>{label}</b><small>{help}</small><span className="st-folder-path" title={folders[kind]}><Svg size={14} width={1.8} inner={'<path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2.5h7a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2Z"/>'} /><code>{pathParts(folders[kind])}</code></span>
      {pending[kind] ? <small className="st-folder-note">{t`Moves to ${pending[kind]} when Rex Desk restarts.`}</small> : null}
      {kind === 'data' && folders.dataFailed ? <small className="error-text">{t`The last move did not happen: ${folders.dataFailed}`}</small> : null}
      {kind === 'files' && folders.filesInData ? <small className="st-folder-note">{t('Kept with your Rex Desk data, so they are backed up with it.')}</small> : null}</div>
      <div className="st-folder-actions"><button type="button" className="btn small quiet" onClick={() => openFolder(kind)}>{t('Open')}</button>{when === 'fixed' ? null : <button type="button" className="btn small" title={t('Copies everything to a folder you pick, then uses it. The old folder stays as a backup.')} onClick={() => void move(kind)}>{t('Move…')}</button>}</div></div>)}</div>;
  })();
  return <>
    <h3 className="st-part" data-st-part-folders>{t('Folders')}</h3><p className="muted">{t('Where Rex Desk keeps things on this computer. Move copies everything to the folder you pick and keeps the old folder as a backup. Moving the data restarts Rex Desk.')}</p>
    <Tip id="folders" text={t('Leave Rex Desk data where it is. Move "Files from agents" to a big drive if screenshots and recordings fill your C: drive.')} />
    {body}
  </>;
}

export default function Storage() {
  const history = useHistory(), storage = useStorage(), folders = useFolders();
  return (
    <div onClick={storage.ready ? event => void storage.onClick(event) : undefined} onInput={storage.ready ? storage.onInput : undefined}>
      <Panel>
        <h2>{t('Storage')}</h2>
        {storage.ready ? <>
          <p className="muted">{t("Only Rex Desk's own data is here. Your project folders and notes are never touched.")}</p>
          {history}{storage.usageCard}{storage.cleanCard}<VaultCopies />{storage.browser}
        </> : <>{history}<p className="muted">{storage.error || t('Counting what Rex Desk keeps…')}</p></>}
        {folders}
      </Panel>
    </div>
  );
}
