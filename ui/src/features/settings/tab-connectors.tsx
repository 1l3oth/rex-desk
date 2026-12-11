/* eslint-disable @typescript-eslint/no-explicit-any */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { t } from '../../lib/i18n';
import { askConfirm } from '../../../../public/confirm.js';
import { api, put, refresh, toast, useSettings, useSt } from './ctx';
import { Check, Field, Panel, Tip } from './bits';

const TYPE_NAMES: Record<string, () => string> = { tasks: () => t('Task trackers'), work: () => t('Project tools'), chat: () => t('Chat'), code: () => t('Code hosts'), docs: () => t('Docs and files'), tools: () => t('Developer tools') };
const TRACKERS = ['orbit', 'flow', 'morningmate'];
const NAMES: Record<string, string> = { orbit: 'Orbit', flow: 'Flow', morningmate: 'Morningmate' };
const TYPES: Record<string, () => string> = { morningmate: () => t('Morningmate'), flow: () => t('Flow') };
const FILTERS = (): [string, string][] => [['active', t('Request and In progress')], ['unfinished', t('All unfinished (includes review and hold)')], ['all', t('All statuses')]];
const DAYS = () => [t('Sun'), t('Mon'), t('Tue'), t('Wed'), t('Thu'), t('Fri'), t('Sat')];
const FIELD_LABELS = (): Record<string, string> => ({ apiKey: t('API key'), token: t('Token'), botToken: t('Bot token'), webhookUrl: t('Webhook address'), folder: t('Folder'), host: t('Address'), accountId: t('Account id'), team: t('Team (optional)') });
const SECRET = ['apiKey', 'token', 'botToken', 'webhookUrl'];
const accounts = (value: unknown) => [...new Set(String(value || '').split(/[,;\n]/).map(item => item.trim()).filter(Boolean))];
const isTracker = (source: any) => source.type === 'flow' || source.type === 'morningmate';
const draftOf = (cfg: any) => (cfg?.sources || []).filter(isTracker).map((source: any) => ({ ...source, projectIds: [...(source.projectIds || [])], statusMap: { ...(source.statusMap || {}) }, apiKey: source.apiKey || '' }));
const ago = (at: string) => { const minutes = Math.round((Date.now() - new Date(at).getTime()) / 60000); return !at ? t('not synced yet') : minutes < 1 ? t('synced just now') : minutes < 60 ? t`synced ${minutes} min ago` : minutes < 1440 ? t`synced ${Math.round(minutes / 60)} h ago` : t`synced ${Math.round(minutes / 1440)} d ago`; };
const tagOf = (item: any) => item?.id === 'orbit' || /mcp/.test(item?.connect?.kind || '') ? t('MCP') : t('API');
function howLine(item: any, after = false) {
  const { kind, auth } = item.connect || {};
  if (kind === 'remote-mcp' && auth === 'oauth') return after ? t`Agents can use ${item.name} after you sign in.` : t`Sign in with ${item.name}`;
  if (kind === 'remote-mcp' && auth === 'none') return after ? t`Agents can use ${item.name}.` : t('No sign-in');
  if (kind === 'local-mcp') return after ? t`Agents can use ${item.name}. It runs on this computer.` : t('Runs on this computer');
  if (kind === 'webhook') return after ? t('Messages go to one channel.') : t('Paste a webhook address');
  if (kind === 'device') return t('Sign in');
  if (kind === 'remote-mcp') return after ? t`Agents can use ${item.name}.` : t('Paste a key');
  return after ? t('Key saved, locked on this computer.') : t('Paste a key');
}
// Dark brands are drawn in the text colour through a CSS mask (chat.css).
function Logo({ item }: { item: any }) {
  const icon = String(item?.icon || '');
  if (icon.startsWith('letter:')) return <span className="cx-logo cx-letter" aria-hidden="true">{icon.slice(7)}</span>;
  if (icon.startsWith('color/')) return <img className="cx-logo cx-img" src={`/connectors/${icon}`} alt="" aria-hidden="true" loading="lazy" decoding="async" />;
  return <span className="cx-logo" aria-hidden="true" data-icon={icon.replace(/\.svg$/, '')}></span>;
}
const Bad = ({ children, title }: { children: ReactNode; title?: string }) => <span className="tb-status bad" title={title}><i aria-hidden="true"></i>{children}</span>;
const Out = ({ href, children }: { href: string; children: ReactNode }) => <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>;

function signInParts(item: any, note: any) {
  const email = item.accountEmail || '';
  const expired = email ? t`Sign-in expired (${email})` : t('Sign-in expired');
  if (item.elsewhere && item.state !== 'connected') return { sub: <>{item.state === 'expired' ? <Bad title={email}>{expired}</Bad> : null}<span>{t('Finish sign-in on the computer running Rex Desk.')}</span></>, button: null };
  if (item.waiting && item.link) return { sub: <span>{t('Finish signing in in your browser.')} <Out href={item.link}>{t('Open the sign-in page')}</Out></span>, button: <button type="button" className="btn small quiet" data-mcp-cancel={item.name}>{t('Cancel')}</button> };
  if (item.state === 'connected') return {
    sub: <>{item.error ? <Bad>{item.error}</Bad> : null}<span title={email || undefined}>{email ? t`Signed in as ${email}. Rex Desk keeps the sign-in fresh.` : t('Signed in. Rex Desk keeps the sign-in fresh.')}</span></>,
    button: <>{item.elsewhere ? null : <button type="button" className="btn small quiet" data-mcp-start={item.name}>{t('Switch account')}</button>}<button type="button" className="btn small quiet" data-mcp-sign-out={item.name}>{t('Sign out')}</button></>,
  };
  const revoke = note ? <><Bad>{t`Signed out here, but ${note.label} could not revoke access remotely.`}</Bad>{/^https:\/\//.test(note.manageUrl || '') ? <span>{t('Remove access in your account settings:')} <Out href={note.manageUrl}>{note.manageUrl}</Out></span> : <span>{t("Remove Rex Desk in that app's account permissions if needed.")}</span>}</> : null;
  return { sub: item.error ? <Bad>{item.error}</Bad> : revoke || (item.state === 'expired' ? <Bad title={email}>{expired}</Bad> : <span>{t('Not signed in')}</span>), button: <button type="button" className="btn small primary" data-mcp-start={item.name}>{item.state === 'expired' ? t('Sign in again') : t('Sign in')}</button> };
}

function ConnectionRow({ item, kind, tag }: { item: any; kind: any; tag: string }) {
  const { snap } = useSt();
  const extra = useSettings(state => state.extra);
  const sync = (snap.sync || []).find((entry: any) => entry.sourceId === item.id), busy = extra.connectorBusy === item.id;
  const tasks = (snap.tasks || []).filter((task: any) => task.sourceId === item.id).length;
  // A failed sync stays on its own row (a Sync click or a save that synced), never on the add form.
  const failed = extra.syncErrors?.[item.id] ?? sync?.error;
  return <li className="tb-row cx-row"><Logo item={kind} /><div className="tb-text"><span className="mk-name"><b>{item.name}</b><span className="mk-tag">{tag}</span></span>
    {failed ? <Bad>{failed}</Bad> : <span>{kind.name} · {tasks === 1 ? t('1 task') : t`${tasks} tasks`} · {ago(sync?.at)}{item.enabled ? '' : ` · ${t('Off')}`}</span>}
    {kind.gives.includes('report') ? <label className="cx-opt"><input type="checkbox" data-cn-report={item.id} defaultChecked={item.options.sendReport} /> {t('Agents send their final report here')}</label> : null}</div>
    <div className="cx-actions"><button type="button" className="btn small" data-cn-sync={item.id} disabled={busy}>{busy ? t('Syncing…') : t('Sync')}</button>
      <button type="button" className="btn small quiet" data-cn-edit={item.id}>{failed ? t('Paste a new key') : t('Change')}</button>
      <button type="button" className="btn small quiet danger" data-cn-remove={item.id} aria-label={t`Remove ${item.name}`}>{t('Remove')}</button></div></li>;
}

// A part's own heading: the section's title is not repeated, another one becomes a small part heading.
const PartHead = ({ text, label, part, children }: { text: string; label: string; part: string; children?: ReactNode }) => text === label ? null : <h3 className="st-part" {...{ [`data-st-part-${part}`]: '' }}>{children ?? text}</h3>;
// A heading to Panel, so it is not put inside a field box.
Object.assign(PartHead, { settingsHead: true });

function Trackers({ list, cfg, directories }: { list: any[]; cfg: any; directories: Record<string, any> }) {
  const { snap } = useSt();
  const extra = useSettings(state => state.extra);
  const repositories = cfg?.repositories || [];
  return <>{list.map(source => {
    const id = source.id, directory = directories[id] || (snap.directories || []).find((item: any) => item.sourceId === id), chosen = accounts(source.userId), busy = extra.trackerBusy === id;
    const projects = directory?.projects || [], people = directory?.employees || [];
    const person = (account: string) => people.find((item: any) => item.id === account || item.email === account);
    const service = TYPES[source.type]?.() || source.type;
    return <details className="st-repo st-tracker" open={extra.openTracker === id || undefined} data-tr-card={id} key={id} onToggle={event => { if (event.currentTarget.open) put({ openTracker: id }); }}><summary><b>{source.name || TYPES[source.type]?.()}</b><span className="muted">{(source.projectIds.length === 1 ? t`${service} · ${source.projectIds.length} project` : t`${service} · ${source.projectIds.length} projects`) + (source.hasKey ? '' : t` · no key`)}</span></summary>
      <div className="st-row"><label className="st-field"><span>{t('Name')}</span><input name={`tr.${id}.name`} defaultValue={source.name} /></label><label className="st-field"><span>{t('Service')}</span><select name={`tr.${id}.type`} defaultValue={source.type}>{Object.entries(TYPES).map(([value, label]) => <option key={value} value={value}>{label()}</option>)}</select></label></div>
      <label className="st-field"><span>{t('API address')}</span><input name={`tr.${id}.baseUrl`} defaultValue={source.baseUrl} spellCheck={false} type="url" /></label>
      <label className="st-field"><span>{t('API key')}{source.hasKey ? t(' (saved; leave empty to keep it)') : ''}</span><input name={`tr.${id}.apiKey`} type="password" autoComplete="new-password" defaultValue={source.apiKey || ''} placeholder={source.hasKey ? t('Saved') : t('Paste your API key')} /><small>{t("A user API key from the service's developer portal. Kept locked on this computer.")}</small></label>
      {source.hasKey ? <label className="st-check"><input type="checkbox" name={`tr.${id}.clearKey`} defaultChecked={source.clearKey} /><span><b>{t('Delete the saved key')}</b></span></label> : null}
      <div className="st-actions"><button type="button" className="btn small primary" data-tr-connect={id} disabled={busy}>{busy ? t('Loading projects and people…') : directory ? t('Load projects and people again') : t('Connect and load projects')}</button><button type="button" className="btn small quiet" data-tr-agent={id} title={t('An agent looks them up through your installed Flow or Morningmate MCP')}>{t('Find them with an agent')}</button></div>
      <fieldset className="st-tr-set"><legend>{t('Projects to sync')}</legend>{projects.length
        ? <><input type="search" className="st-tr-search" data-tr-search={id} data-tr placeholder={t('Search projects')} aria-label={t('Search projects')} /><div className="st-tr-projects">{projects.map((project: any) => <label className="st-tr-project" key={project.id} data-tr-name={String(project.name).toLowerCase()}><input type="checkbox" data-tr-project={id} value={project.id} defaultChecked={source.projectIds.includes(String(project.id))} /><span>{project.name}<small>{project.id}</small></span></label>)}</div></>
        : <><p className="muted">{directory ? t('No projects came back. Check the key and load again.') : t('Load the projects to pick them by name.')}</p><label className="st-field"><span>{t('Project IDs')}</span><input name={`tr.${id}.projectIds`} defaultValue={source.projectIds.join(', ')} spellCheck={false} placeholder="12345, 67890" /></label></>}</fieldset>
      <fieldset className="st-tr-set"><legend>{t('Whose tasks')}</legend>
        {chosen.length ? <div className="st-chips">{chosen.map(account => <span className="st-chip" key={account}>{person(account)?.name || account}<button type="button" className="ag-x" data-tr-unperson={id} data-account={account} aria-label={t('Remove')}>×</button></span>)}</div> : <p className="muted">{t('Nobody chosen: the account of the API key is used.')}</p>}
        <input type="hidden" name={`tr.${id}.userId`} value={chosen.join(', ')} readOnly />
        {people.length ? <><input data-tr-person={id} data-tr list={`tr-people-${id}`} placeholder={t('Add a person: type a name or email')} aria-label={t('Add a person')} /><datalist id={`tr-people-${id}`}>{people.map((item: any) => <option key={item.id} value={item.id}>{[item.name, item.email, item.department].filter(Boolean).join(' · ')}</option>)}</datalist></> : <input data-tr-person={id} data-tr placeholder={t('Add an account ID or email')} aria-label={t('Add an account')} />}
        <small>{t('A task syncs when it is given to one of these people.')}</small></fieldset>
      <div className="st-row"><label className="st-field"><span>{t('Statuses to sync')}</span><select name={`tr.${id}.statusFilter`} defaultValue={source.statusFilter || 'active'}>{FILTERS().map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        <label className="st-field"><span>{t('Project for its tasks')}</span><select name={`tr.${id}.repositoryId`} defaultValue={source.repositoryId || ''}><option value="">{t('Choose a project…')}</option>{repositories.map((repo: any) => <option key={repo.id} value={repo.id}>{repo.name}</option>)}</select></label></div>
      <details><summary className="muted">{t('Status names in the task app')}</summary><p className="muted">{t('The status to set in the task app when work starts, goes to review and is done. Empty leaves the task app as it is.')}</p><div className="st-row">{['working', 'review', 'done'].map(phase => <label className="st-field" key={phase}><span>{phase[0].toUpperCase()}{phase.slice(1)}</span><input name={`tr.${id}.status.${phase}`} defaultValue={source.statusMap?.[phase] || ''} spellCheck={false} /></label>)}</div></details>
      <button type="button" className="btn small quiet danger" data-tr-remove={id}>{t('Remove this connection')}</button></details>;
  })}</>;
}

export default function Connectors() {
  const { config, back, save, hooks } = useSt();
  const client = useQueryClient();
  const extra = useSettings(state => state.extra);
  const query = useQuery({ queryKey: ['connectors'], queryFn: () => api<any>('/connectors').catch(error => ({ types: [], connectors: [], connections: [], accounts: [], error: error.message })) });
  const data = query.data;
  const cfg = config();
  const [trackers, setTrackers] = useState<any[]>(() => draftOf(cfg));
  const [stamp, setStamp] = useState(0);
  const [directories, setDirectories] = useState<Record<string, any>>({});
  const read = () => {
    const root = back();
    return trackers.map(old => {
      const source = { ...old, statusMap: { ...old.statusMap }, projectIds: [...old.projectIds] };
      const value = (key: string) => root?.querySelector<HTMLInputElement>(`[name="tr.${source.id}.${key}"]`);
      for (const key of ['name', 'type', 'baseUrl', 'apiKey', 'userId', 'repositoryId', 'statusFilter']) if (value(key)) source[key] = value(key)!.value;
      if (value('clearKey')) source.clearKey = value('clearKey')!.checked;
      for (const phase of ['working', 'review', 'done']) if (value(`status.${phase}`)) source.statusMap[phase] = value(`status.${phase}`)!.value;
      const boxes = [...(root?.querySelectorAll<HTMLInputElement>(`[data-tr-project="${source.id}"]`) || [])];
      if (boxes.length) source.projectIds = [...new Set([...source.projectIds.filter((id: string) => !boxes.some(box => box.value === id)), ...boxes.filter(box => box.checked).map(box => box.value)])];
      else if (value('projectIds')) source.projectIds = value('projectIds')!.value.split(/[,\s]+/).filter(Boolean);
      return source;
    });
  };
  const sourcesOf = (list: any[], base: any) => [...(base?.sources || []).filter((source: any) => !isTracker(source)), ...list.map(source => ({ ...source, projectIds: source.projectIds.map(String) }))];
  const latest = useRef({ read, sourcesOf });
  latest.current = { read, sourcesOf };
  useEffect(() => { hooks.sources = (base: any) => latest.current.sourcesOf(latest.current.read(), base); return () => { delete hooks.sources; }; }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const redrawTrackers = (list: any[]) => { setTrackers(list); setStamp(stamp + 1); };
  const reload = async () => { const next = await api<any>('/connectors').catch(() => null); if (next) client.setQueryData(['connectors'], next); await refresh(); };
  const fieldValues = () => Object.fromEntries([...(back()?.querySelectorAll<HTMLInputElement>('[data-cn-field]') || [])].map(input => [input.dataset.cnField, input.value]));

  const orbitSignIn = async () => {
    try {
      const login = await api<any>('/connectors/orbit/account/start', { method: 'POST', data: {} });
      put({ orbitLogin: login }); window.open(login.url, '_blank', 'noopener');
      const until = Date.now() + login.expiresIn * 1000;
      while (Date.now() < until && back()?.isConnected && useSettings.getState().extra.orbitLogin === login) {
        await new Promise(resolve => setTimeout(resolve, login.interval * 1000));
        const result = await api<any>('/connectors/orbit/account/poll', { method: 'POST', data: {} });
        if (result.connected) { toast(t('Orbit connected. Agents can use your goals and notes from their next reply.')); put({ orbitLogin: null, connectorPick: 'orbit' }); await reload(); return; }
      }
      if (useSettings.getState().extra.orbitLogin === login) { put({ orbitLogin: null }); toast(t('The code expired before it was approved.'), true); }
    } catch (error) { put({ orbitLogin: null }); toast((error as Error).message, true); }
  };

  const onClick = async (event: React.MouseEvent) => {
    const target = event.target as HTMLElement, hit = (name: string) => target.closest<HTMLElement>(`[data-${name}]`), x = useSettings.getState().extra;
    try {
      const mcp = hit('mcp-start') || hit('mcp-cancel') || hit('mcp-sign-out');
      if (mcp) {
        const { mcpStart, mcpCancel, mcpSignOut } = mcp.dataset;
        const label = mcpSignOut ? ((data.links || []).find((entry: any) => entry.server === mcpSignOut)?.name || (data.catalog?.items || []).find((entry: any) => entry.id === mcpSignOut)?.name || mcpSignOut) : '';
        if (mcpSignOut && !await askConfirm(t`Sign out of ${label}? Agents cannot use it until you sign in again.`)) return;
        const notes = { ...(x.signOutNotes || {}) };
        try {
          if (mcpStart) { delete notes[mcpStart]; const { url } = await api<any>('/mcp-sign-in/start', { method: 'POST', data: { name: mcpStart } }); window.open(url, '_blank', 'noopener'); }
          else if (mcpCancel) await api('/mcp-sign-in/cancel', { method: 'POST', data: { name: mcpCancel } });
          else {
            const outcome = await api<any>('/mcp-sign-in/sign-out', { method: 'POST', data: { name: mcpSignOut } });
            if (outcome?.revocation === 'kept') { delete notes[mcpSignOut!]; toast(t`Signed out of ${label} here. ${(outcome.keptFor || []).join(', ')} still uses this Google account, so its access at Google stays on.`); }
            else if (outcome?.revocation === 'failed') { notes[mcpSignOut!] = { label, manageUrl: outcome.manageUrl || '' }; toast(outcome.manageUrl ? t`Signed out here, but remote revoke failed. Remove access at ${outcome.manageUrl}.` : t('Signed out here, but remote revoke failed. Remove access in your account permissions.'), true); }
            else delete notes[mcpSignOut!];
          }
        } catch (error) { toast((error as Error).message, true); }
        put({ signOutNotes: notes }); await reload();
        // The browser comes back on its own: the row is looked at again until it does, while this page stays open.
        while (mcpStart && back()?.isConnected && ((client.getQueryData<any>(['connectors'])?.signIns) || []).some((item: any) => item.name === mcpStart && item.waiting && item.link)) {
          await new Promise(resolve => setTimeout(resolve, 2000));
          const next = await api<any>('/connectors').catch(() => null); if (!next) break;
          client.setQueryData(['connectors'], next);
        }
        return;
      }
      if (hit('cn-add')) { put({ connectorPick: 'all', connectorError: '' }); return; }
      if (hit('cn-back')) { const toOrbit = x.connectorPick === 'orbit' && Boolean(x.connectorEdit); put({ cnProbe: null, cnValues: {}, connectorPick: toOrbit ? 'orbit' : '', connectorEdit: '', connectorError: '', orbitLogin: null }); return; }
      const trAdd = hit('tr-add');
      if (trAdd) {
        const type = trAdd.dataset.trAdd!, id = crypto.randomUUID();
        put({ connectorPick: '', openTracker: id });
        redrawTrackers([...read(), { id, name: TYPES[type](), type, baseUrl: (data.connectors || []).find((item: any) => item.id === type)?.baseUrl || '', apiKey: '', projectIds: [], userId: '', repositoryId: '', statusFilter: 'active', statusMap: {} }]);
        return;
      }
      const picked = hit('cn-pick'); if (picked) { put({ connectorPick: picked.dataset.cnPick, connectorEdit: '', connectorError: '', cnProbe: null, cnValues: {} }); return; }
      if (hit('cn-probe') || hit('cn-save')) {
        const id = x.connectorPick, saving = Boolean(hit('cn-save')), values = fieldValues();
        put({ cnValues: values, connectorBusy: 'catalog' });
        try {
          if (saving) { const result = await api<any>(`/connectors/catalog/${encodeURIComponent(id)}`, { method: 'POST', data: values }); toast(t`${result.saved.name} connected.`); put({ connectorPick: '', cnValues: {}, cnProbe: null }); }
          else put({ cnProbe: await api(`/connectors/catalog/${encodeURIComponent(id)}/probe`, { method: 'POST', data: values }) });
        } catch (error) { put({ cnProbe: { ok: false, error: (error as Error).message } }); }
        put({ connectorBusy: '' }); if (saving) await reload(); return;
      }
      const tgLink = hit('cn-tg-link');
      if (tgLink) {
        put({ connectorBusy: 'catalog' });
        try { const result = await api<any>('/connectors/catalog/telegram/link', { method: 'POST', data: { id: tgLink.dataset.cnTgLink } }); if (result.linked) toast(t`Linked to ${result.name}.`); else if (result.code) toast(t`Send ${result.code} to your bot in Telegram, then tap Link.`); else toast(result.hint || t('Tap Link to get a code to send to your bot.'), true); }
        catch (error) { toast((error as Error).message, true); }
        put({ connectorBusy: '' }); await reload(); return;
      }
      const unlink = hit('cn-unlink');
      if (unlink) {
        const link = (data.links || []).find((entry: any) => entry.id === unlink.dataset.cnUnlink); if (!link) return;
        if (!await askConfirm(t`Remove ${link.name}? Agents stop using it; nothing changes in the app itself.`)) return;
        try { await api(`/connectors/links/${encodeURIComponent(link.id)}`, { method: 'DELETE' }); } catch (error) { toast((error as Error).message, true); }
        await reload(); return;
      }
      const edit = hit('cn-edit'); if (edit) { put({ connectorPick: 'orbit', connectorEdit: edit.dataset.cnEdit, connectorError: '' }); return; }
      const sync = hit('cn-sync');
      if (sync) {
        const id = sync.dataset.cnSync!, errors = { ...(x.syncErrors || {}) };
        put({ connectorBusy: id });
        try { const result = await api<any>(`/connectors/${encodeURIComponent(id)}/sync`, { method: 'POST', data: {} }); const failed = (Array.isArray(result) ? result : []).find((item: any) => item.error); if (failed) errors[id] = failed.error; else delete errors[id]; }
        catch (error) { errors[id] = (error as Error).message; }
        put({ connectorBusy: '', syncErrors: errors }); await reload(); return;
      }
      const remove = hit('cn-remove');
      if (remove) {
        const item = (data.connections || []).find((entry: any) => entry.id === remove.dataset.cnRemove); if (!item) return;
        if (!await askConfirm(t`Remove ${item.name}? Its tasks leave the list; nothing changes in ${NAMES[item.connectorId] || item.connectorId}.`)) return;
        try { await api(`/connectors/${encodeURIComponent(item.id)}`, { method: 'DELETE' }); } catch (error) { toast((error as Error).message, true); }
        await reload(); return;
      }
      if (hit('cn-signout')) { try { await api('/connectors/orbit/account', { method: 'DELETE' }); } catch (error) { toast((error as Error).message, true); } await reload(); return; }
      if (hit('cn-signin')) { void orbitSignIn(); return; }
      if (hit('cn-orbit-save')) {
        const field = (name: string) => back()?.querySelector<HTMLInputElement>(`[data-cn-field="${name}"]`);
        const body = { id: x.connectorEdit || '', name: field('name')?.value, apiKey: field('apiKey')?.value, statusFilter: field('statusFilter')?.value, baseUrl: field('baseUrl')?.value, sendReport: Boolean(field('sendReport')?.checked) };
        put({ connectorBusy: 'orbit-form', connectorError: '' });
        try {
          const result = await api<any>('/connectors/orbit', { method: 'POST', data: body }), errors = { ...(x.syncErrors || {}) };
          // Saved: a sync that then fails belongs on the connection's row, not on the form.
          if (result.sync?.error) errors[result.source.id] = result.sync.error; else delete errors[result.source.id];
          toast(result.sync?.error ? t`Connected, but the sync failed: ${result.sync.error}` : t`${result.source.name}: ${result.sync?.count ?? 0} tasks brought in.`, Boolean(result.sync?.error));
          put({ connectorPick: 'orbit', connectorEdit: '', syncErrors: errors });
        } catch (error) { put({ connectorError: { form: body.id || 'new', text: (error as Error).message } }); }
        put({ connectorBusy: '' }); await reload(); return;
      }
      const trRemove = hit('tr-remove');
      if (trRemove) {
        const id = trRemove.dataset.trRemove, source = trackers.find(item => item.id === id);
        if (!await askConfirm(t`Remove ${source?.name || 'this connection'}? Its tasks stop syncing.`)) return;
        const next = read().filter(item => item.id !== id); hooks.sources = (base: any) => sourcesOf(next, base); redrawTrackers(next); await save(true); return;
      }
      const unperson = hit('tr-unperson');
      if (unperson) {
        const next = read(), source = next.find(item => item.id === unperson.dataset.trUnperson);
        source.userId = accounts(source.userId).filter(account => account !== unperson.dataset.account).join(', '); put({ openTracker: source.id });
        hooks.sources = (base: any) => sourcesOf(next, base); redrawTrackers(next); await save(true); return;
      }
      const connect = hit('tr-connect') || hit('tr-agent');
      if (connect) {
        const next = read(), id = connect.dataset.trConnect || connect.dataset.trAgent, source = next.find(item => item.id === id), agent = Boolean(connect.dataset.trAgent);
        put({ trackerBusy: id, openTracker: id }); redrawTrackers(next);
        try {
          const result = await api<any>(agent ? '/sources/setup-agent' : '/sources/connect', { method: 'POST', data: agent ? { source, provider: 'claude' } : source });
          Object.assign(source, { hasKey: result.source.hasKey, apiKey: '', clearKey: false });
          const dirs = { ...directories }; if (result.directory) { dirs[id!] = result.directory; setDirectories(dirs); }
          await refresh();
          const directory = dirs[id!] || (client.getQueryData<any>(['state'])?.directories || []).find((item: any) => item.sourceId === id);
          if (!agent && !source.projectIds.length && directory?.projects?.length === 1) source.projectIds = [String(directory.projects[0].id)];
          toast(agent ? t('An agent is looking them up. Its questions come to you in the chat.') : t('Connected. Pick the projects and people.'));
        } finally { put({ trackerBusy: '' }); redrawTrackers(next.map(item => item.id === id ? source : item)); }
        return;
      }
    } catch (error) { toast((error as Error).message, true); }
  };
  const onInput = (event: React.FormEvent) => {
    const el = event.target as HTMLInputElement, search = el.dataset?.trSearch;
    if (search) { const q = el.value.trim().toLowerCase(); for (const row of back()?.querySelectorAll<HTMLElement>(`[data-tr-card="${search}"] .st-tr-project`) || []) row.hidden = Boolean(q) && !row.dataset.trName!.includes(q) && !row.textContent!.toLowerCase().includes(q); }
  };
  const onChange = async (event: React.ChangeEvent<HTMLElement>) => {
    const el = event.target as HTMLInputElement, x = useSettings.getState().extra;
    const personFor = el.dataset?.trPerson;
    if (personFor && el.value.trim()) {
      const next = read(), source = next.find(item => item.id === personFor);
      source.userId = [...accounts(source.userId), el.value.trim()].join(', '); put({ openTracker: personFor });
      // A change can fire as the box loses focus; redrawing inside that blur breaks the page, so redraw just after.
      setTimeout(() => redrawTrackers(next)); return;
    }
    const typed = el.closest?.('[data-cn-field]') as HTMLInputElement | null;
    if (typed && x.cnProbe && x.connectorPick && x.connectorPick !== 'orbit') { put({ cnValues: { ...(x.cnValues || {}), [typed.dataset.cnField!]: typed.value }, cnProbe: null }); return; }
    const box = el.closest?.('[data-cn-report]') as HTMLInputElement | null; if (!box) return;
    try { await api(`/connectors/${encodeURIComponent(box.dataset.cnReport!)}`, { method: 'PATCH', data: { options: { sendReport: box.checked } } }); await reload(); }
    catch (error) { toast((error as Error).message, true); box.checked = !box.checked; }
  };

  const label = t('Connectors');
  const schedule = useSchedule(Boolean(extra.connectorPick));
  return (
    <div onClick={event => void onClick(event)} onInput={onInput} onChange={event => void onChange(event)}>
      <Panel>
        <h2>{label}</h2>
        {body()}
        {schedule}
      </Panel>
    </div>
  );

  function body() {
    if (!data) return null;
    const byId = new Map<string, any>((data.connectors || []).map((item: any) => [item.id, item]));
    const pick = extra.connectorPick;
    if (pick === 'orbit') return orbitForm(byId.get('orbit'));
    if (pick && pick !== 'all') return catalogForm();
    if (pick) return picker();
    const rows: Record<string, ReactNode[]> = {};
    for (const item of (data.connections || []).filter((entry: any) => byId.get(entry.connectorId)?.id && !['flow', 'morningmate'].includes(entry.connectorId))) {
      const kind = byId.get(item.connectorId);
      (rows[kind.type] ||= []).push(<ConnectionRow key={item.id} item={item} kind={kind} tag={item.connectorId === 'orbit' ? t('MCP') : t('API')} />);
    }
    for (const account of data.accounts || []) {
      const kind = byId.get(account.connectorId); if (!kind) continue;
      (rows[kind.type] ||= []).push(<li className="tb-row cx-row" key={`a-${account.connectorId}`}><Logo item={kind} /><div className="tb-text"><b>{t`${kind.name} account`}</b><span>{t('Every agent can search and read your Orbit goals, notes and knowledge.')}</span></div>
        <button type="button" className="btn small quiet danger" data-cn-signout={account.connectorId}>{t('Disconnect')}</button></li>);
    }
    const items = new Map<string, any>((data.catalog?.items || []).map((item: any) => [item.id, item]));
    for (const link of data.links || []) {
      const kind = items.get(link.connectorId); if (!kind) continue;
      // Telegram needs a second step after the token: the person presses Start in the bot, then links that one chat.
      const tg = link.connectorId === 'telegram';
      const signIn = link.server ? (data.signIns || []).find((item: any) => item.name === link.server) : null, parts = signIn ? signInParts(signIn, extra.signOutNotes?.[signIn.name]) : null;
      const sub = parts ? parts.sub : link.error ? <Bad>{link.error}</Bad>
        : tg ? <span>{link.pairCode ? t`Send ${link.pairCode} to your bot in Telegram, then tap Link.` : link.linked ? t`Linked to ${link.linkedName || t('your chat')}` : t('Tap Link to get a code to send to your bot.')}</span>
          : <span>{howLine(kind, true)}</span>;
      (rows[kind.group] ||= []).push(<li className="tb-row cx-row" key={`l-${link.id}`}><Logo item={kind} /><div className="tb-text"><span className="mk-name"><b>{link.name}</b><span className="mk-tag">{tagOf(kind)}</span></span>{sub}</div>
        <div className="cx-actions">{parts?.button}{tg ? <button type="button" className={`btn small${link.linked ? ' quiet' : ' primary'}`} data-cn-tg-link={link.id}>{link.linked ? t('Relink') : t('Link')}</button> : null}<button type="button" className="btn small quiet danger" data-cn-unlink={link.id} aria-label={t`Remove ${link.name}`}>{t('Remove')}</button></div></li>);
    }
    const listed = new Set((data.links || []).filter((link: any) => items.has(link.connectorId)).map((link: any) => link.server));
    const others = (data.signIns || []).filter((item: any) => !listed.has(item.name)).map((item: any) => { const parts = signInParts(item, extra.signOutNotes?.[item.name]); return <li className="tb-row cx-row" key={`s-${item.name}`}><div className="tb-text"><span className="mk-name"><b>{item.name}</b><span className="mk-tag">{t('MCP')}</span></span>{parts.sub}</div>{parts.button ? <div className="cx-actions">{parts.button}</div> : null}</li>; });
    const hasTrackers = trackers.length > 0;
    const groups = (data.catalog?.groups || data.types || []).map((type: any) => {
      const list = rows[type.id] || [], extraRows = type.id === 'tasks' && hasTrackers ? <Trackers key={`tr${stamp}`} list={trackers} cfg={cfg} directories={directories} /> : null;
      if (!list.length && !extraRows) return null;
      return [<h3 key={`h-${type.id}`}>{TYPE_NAMES[type.id]?.() || type.name}</h3>, list.length ? <ul className="tb-list" key={`u-${type.id}`}>{list}</ul> : null, extraRows];
    }).filter(Boolean).flat();
    const empty = !groups.length && !hasTrackers && !others.length;
    return <>
      <p className="muted">{t('Apps Rex Desk reaches through their API with a key you paste (API), or that agents use as an MCP server (MCP). Skills, commands, hooks and your other MCP servers are in Market.')}</p>
      {empty ? <div className="cx-empty"><p>{t('No apps connected.')}</p></div> : <>
        {(cfg.sources || []).length ? <Field label={t('Check for new tasks every')} help={t('0 checks only when you press Sync.')}><span className="st-unit"><input name="syncMinutes" defaultValue={cfg.syncMinutes} type="number" min="0" max="1440" /><em>{t('minutes')}</em></span></Field> : null}
        {groups}
        {others.length ? <><h3>{t('MCP sign-ins')}</h3><ul className="tb-list">{others}</ul></> : null}
      </>}
      <div className="st-actions"><button type="button" className={`btn small${empty ? ' primary' : ''}`} data-cn-add>{t('Add connector')}</button></div>
    </>;
  }

  function picker() {
    const linked = new Set((data.links || []).map((link: any) => link.connectorId));
    const groups = (data.catalog?.groups || []).map((group: any) => {
      const items = data.catalog.items.filter((item: any) => item.group === group.id);
      if (!items.length) return null;
      return [<h3 key={`h-${group.id}`}>{TYPE_NAMES[group.id]?.() || group.name}</h3>, <ul className="cx-grid" key={`g-${group.id}`}>{items.map((item: any) => {
        const ready = item.phase === 1;
        const attrs = !ready ? { disabled: true } : TRACKERS.includes(item.id) ? (item.id === 'orbit' ? { 'data-cn-pick': 'orbit' } : { 'data-tr-add': item.id, 'data-cn-picked': '' }) : { 'data-cn-pick': item.id };
        const sub = !ready ? t('Later') : linked.has(item.id) && item.tier === 'mcp' ? t('Connected') : howLine(item);
        return <li key={item.id}><button type="button" className="cx-pick" {...attrs}><Logo item={item} /><span className="cx-pname">{item.name} <span className="mk-tag">{tagOf(item)}</span></span><small>{sub}</small></button></li>;
      })}</ul>];
    }).filter(Boolean).flat();
    return <>
      <PartHead text={t('Add connector')} label={label} part="sources" />
      <p className="muted">{t('Pick the app to link. Rex Desk checks that it really connects before anything is saved.')}</p>{groups}
      <div className="st-actions"><button type="button" className="btn small" data-cn-back>{t('Back')}</button></div>
    </>;
  }

  function catalogForm() {
    const item = (data.catalog?.items || []).find((entry: any) => entry.id === extra.connectorPick); if (!item) return null;
    const values = extra.cnValues || {}, probe = extra.cnProbe, busy = extra.connectorBusy === 'catalog', labels = FIELD_LABELS();
    const fields = (item.connect.fields || []).map((raw: string) => {
      const name = raw.replace(/\?$/, ''), optional = raw.endsWith('?') || name === 'host', secret = SECRET.includes(name);
      const hint = name === 'host' ? 'gitlab.com' : name === 'folder' ? 'D:\\work\\docs' : '';
      return <label className="st-field" key={`${name}:${extra.cnProbe ? 1 : 0}`}><span>{labels[name] || name}{optional ? <> <em className="muted">{t('optional')}</em></> : null}</span><input data-cn-field={name} type={secret ? 'password' : 'text'} autoComplete="off" spellCheck={false} defaultValue={values[name] || ''} placeholder={hint} /></label>;
    });
    const okLine = () => probe.needs === 'sign-in' ? t`${item.name} answered. Add it, then press Sign in.` : probe.tools != null ? (probe.tools === 1 ? t('It works: 1 tool for your agents.') : t`It works: ${probe.tools} tools for your agents.`) : probe.label ? t`It works: ${probe.label}.` : t('It works.');
    const line = busy ? <p className="cx-probe muted" role="status">{t('Checking…')}</p> : !probe ? null : probe.ok ? <p className="cx-probe ok" role="status">{okLine()}</p> : <p className="cx-probe error-text" role="alert">{probe.error ? t(probe.error) : t('It did not connect.')}</p>;
    const help = [item.connect.helpUrl && fields.length ? <Out key="h" href={item.connect.helpUrl}>{t('Where to find it')}</Out> : null, item.connect.source && (item.connect.source !== item.connect.helpUrl || !fields.length) ? <Out key="s" href={item.connect.source}>{t`${item.name} docs`}</Out> : null].filter(Boolean);
    return <>
      <PartHead text={t`Connect ${item.name}`} label={label} part="sources" />
      <p className="muted">{howLine(item)}.{item.note ? ` ${item.note}` : ''}</p>
      {fields.length ? <div className="cx-form">{fields}</div> : null}{help.length ? <p className="small">{help.length === 2 ? <>{help[0]} · {help[1]}</> : help[0]}</p> : null}{line}
      <div className="st-actions">{probe?.ok ? <button type="button" className="btn small primary" data-cn-save disabled={busy}>{t('Add')}</button> : <button type="button" className="btn small primary" data-cn-probe disabled={busy}>{probe ? t('Check again') : t('Check')}</button>}<button type="button" className="btn small" data-cn-back>{t('Back')}</button></div>
    </>;
  }

  function orbitForm(kind: any) {
    const editing = extra.connectorEdit ? (cfg.sources || []).find((item: any) => item.id === extra.connectorEdit) : null;
    const signedIn = (data.accounts || []).some((item: any) => item.connectorId === 'orbit'), login = extra.orbitLogin;
    const account = signedIn ? <ul className="tb-list"><li className="tb-row cx-row"><Logo item={kind} /><div className="tb-text"><b>{t('Orbit account')}</b><span>{t('Every agent can search and read your Orbit goals, notes and knowledge.')}</span></div>
      <button type="button" className="btn small quiet danger" data-cn-signout="orbit">{t('Disconnect')}</button></li></ul>
      : login ? <><p>{t('Open Orbit and approve this code:')}</p><p className="orbit-code">{login.userCode}</p><p><a className="btn small primary" href={login.url} target="_blank" rel="noopener noreferrer">{t('Open Orbit to approve')}</a> <span className="muted small">{t('Waiting for you to approve…')}</span></p></>
        : <><p className="muted">{t('Give every agent your Orbit goals, notes and knowledge (search, read, add notes). You approve it once in Orbit; no key to copy.')}</p><div className="st-actions"><button type="button" className="btn small" data-cn-signin="orbit">{t('Sign in to Orbit')}</button></div></>;
    const busy = extra.connectorBusy === 'orbit-form';
    // Only the error of this very form: an add error never shows on a change form, nor the other way round.
    const formError = extra.connectorError?.form === (editing?.id || 'new') ? extra.connectorError.text : '';
    const goals = editing ? [] : (data.connections || []).filter((item: any) => item.connectorId === 'orbit');
    const formTitle = editing ? t`Change ${editing.name}` : t('Connect an Orbit goal');
    return <>
      {editing ? <PartHead text={formTitle} label={label} part="sources" /> : <>
        <PartHead text="Orbit" label={label} part="sources">Orbit <span className="mk-tag">{t('MCP')}</span></PartHead>
        <p className="muted">{t("Orbit connects through its MCP server: agents use your goals, notes and knowledge, and a goal's tasks come into Tasks.")}</p>
        {goals.length ? <><h3>{t('Goals')}</h3><ul className="tb-list">{goals.map((item: any) => <ConnectionRow key={item.id} item={item} kind={kind} tag={t('MCP')} />)}</ul></> : null}
        <h3>{t('Orbit account')}</h3><div className="cx-account">{account}</div>
        <h3>{formTitle}</h3>
      </>}
      <p className="muted">{t("Brings one goal's tasks into Tasks. For your goals, notes and knowledge in every agent, use the Orbit account sign-in instead. One Orbit goal per connection. In Orbit open the goal, then Settings → API → Generate Project Key, and paste the key (it starts with dgm_).")}</p>
      <div className="cx-form" key={editing?.id || 'new'}>
        <label className="st-field"><span>{t('Name')}</span><input data-cn-field="name" type="text" maxLength={80} defaultValue={editing?.name || 'Orbit'} /></label>
        <label className="st-field"><span>{t('Project key')}</span><input data-cn-field="apiKey" type="password" autoComplete="off" spellCheck={false} placeholder={editing?.hasKey ? t('Saved. Paste a new key to replace it.') : 'dgm_…'} /></label>
        <label className="st-field"><span>{t('Bring in')}</span><select data-cn-field="statusFilter" defaultValue={editing?.statusFilter || 'active'}>{[['active', t('Work that is on: To do, In progress, In review, Blocked')], ['unfinished', t('Everything not done, with the backlog')], ['all', t('Everything, done too')]].map(([value, text]) => <option key={value} value={value}>{text}</option>)}</select></label>
        <label className="cx-opt"><input type="checkbox" data-cn-field="sendReport" defaultChecked={Boolean(editing?.sendReport)} /> {t('Agents send their final report here')}</label>
        <details><summary>{t('Orbit address')}</summary><label className="st-field"><span>{t('Address')}</span><input data-cn-field="baseUrl" type="url" defaultValue={editing?.baseUrl || (data.connectors || []).find((item: any) => item.id === 'orbit')?.baseUrl || ''} /></label></details>
      </div>
      {formError ? <p className="error-text" role="alert">{formError}</p> : null}
      <div className="st-actions"><button type="button" className="btn small primary" data-cn-orbit-save disabled={busy}>{busy ? t('Checking the key…') : editing ? t('Save and sync') : t('Connect and sync')}</button><button type="button" className="btn small" data-cn-back>{t('Back')}</button></div>
    </>;
  }
}

function useSchedule(picking: boolean) {
  const { config } = useSt();
  const scheduling = useSettings(state => state.extra.scheduling);
  const cfg = config(), sources = cfg.sources || [];
  const hasTracker = sources.some(isTracker), hasOrbit = sources.some((source: any) => source.type === 'orbit');
  if (picking || (!hasTracker && !hasOrbit)) return null;
  const schedule = cfg.schedule || {}, days: number[] = schedule.days || [1, 2, 3, 4, 5];
  const runNow = async () => {
    put({ scheduling: true });
    try { const result = await api<any>('/schedule/run', { method: 'POST' }); toast(result.state === 'started' ? (result.issues === 1 ? t`Started Rex Agent on ${result.issues} new issue.` : t`Started Rex Agent on ${result.issues} new issues.`) : result.reason, result.state !== 'started'); await refresh(); }
    catch (error) { toast((error as Error).message, true); }
    finally { put({ scheduling: false }); }
  };
  return <>
    <h3 className="st-part" data-st-part-schedule>{t('Schedule')}</h3>
    <p className="muted">{t('At the set time Rex Desk looks for new tasks, Rex Agent sorts them, and agents start work up to your daily limit. Questions wait in Needs you.')}</p>
    <Tip id="schedule" text={t('Set it for when you start your day, with a small limit like 3 runs. You come back to finished work and a short list of questions.')} />
    <Check name="schedule.enabled" on={Boolean(schedule.enabled)} label={t('Start work on its own on a schedule')} />
    <div className="st-row"><Field label={t('Time')}><input name="schedule.time" defaultValue={schedule.time || '09:00'} type="time" /></Field><Field label={t('Most runs a day')} help={t('Runs use the plan of the AI each agent is on.')}><input name="schedule.maxRuns" defaultValue={schedule.maxRuns || 6} type="number" min="1" max="20" /></Field></div>
    <fieldset className="st-days"><legend>{t('Days')}</legend>{DAYS().map((name, index) => <label key={index}><input type="checkbox" name="schedule.days" value={index} defaultChecked={days.includes(index)} /><span>{name}</span></label>)}</fieldset>
    {hasTracker ? <Check name="schedule.fix" on={schedule.fix !== false} label={t('Start runs for new issues')} help={t('New Flow or Morningmate issues start in the order the tracker lists them. Needs a project for them.')} /> : null}
    <div className="st-actions"><button type="button" className="btn small" disabled={scheduling} onClick={() => void runNow()}>{scheduling ? t('Starting…') : t('Run it now')}</button></div>
  </>;
}
