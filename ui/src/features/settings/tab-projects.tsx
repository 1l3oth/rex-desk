/* eslint-disable @typescript-eslint/no-explicit-any */
import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { t } from '../../lib/i18n';
import { askConfirm } from '../../../../public/confirm.js';
import { Skeleton as Rows } from '../../components/chat/sidebits';
import { api, refresh, toast, useSettings, useSt } from './ctx';
import { Field, Panel, Tip } from './bits';

export const Skeleton = ({ rows }: { rows: number }) => <Rows rows={rows} />;

function useGithub() {
  const client = useQueryClient();
  const before = useRef<string | undefined>(undefined);
  const github = useQuery({
    queryKey: ['github'],
    queryFn: () => api<any>('/github').catch(error => ({ installed: true, accounts: [], login: { state: 'failed', error: error.message } })),
    refetchInterval: query => ['waiting', 'starting'].includes((query.state.data as any)?.login?.state) ? 2000 : false,
  });
  const data = github.data, now = data?.login?.state;
  useEffect(() => {
    if (now === 'done' && before.current && before.current !== 'done') toast(data.login.account ? t`Signed in to GitHub as ${data.login.account}.` : t('Signed in to GitHub.'));
    before.current = now;
  }, [now]); // eslint-disable-line react-hooks/exhaustive-deps
  const reload = () => client.refetchQueries({ queryKey: ['github'] });
  const act = (work: () => Promise<unknown>) => () => { void work().catch((error: Error) => toast(error.message, true)); };
  const login = act(async () => { const next = await api('/github/login', { method: 'POST' }); client.setQueryData(['github'], (old: any) => ({ ...(old || { installed: true, accounts: [] }), login: next })); await reload(); });
  const head = <><h3>{t('GitHub')}</h3><p className="muted">{t('Pushes, pull requests and clones use the active account. Rex Desk uses the GitHub CLI sign-in and never keeps a GitHub token.')}</p></>;
  if (!data) return <>{head}<Skeleton rows={2} /></>;
  if (!data.installed) return <>{head}<p className="error-text">{t('The GitHub CLI (gh) is not installed on this computer.')}</p></>;
  const state = data.login, waiting = ['waiting', 'starting'].includes(state?.state);
  return <>
    {head}
    <ul className="st-list">{data.accounts.length ? data.accounts.map((account: any) => <li key={account.login}><b>{account.login}</b>{account.active ? <span className="muted">{t('Active')}</span> : account.valid ? <button type="button" className="btn small quiet" onClick={act(async () => { await api('/github/switch', { method: 'POST', data: { user: account.login } }); await reload(); toast(t`${account.login} is now the active GitHub account.`); })}>{t('Use')}</button> : <span className="error-text">{t('Sign in again')}</span>}</li>) : <li className="muted">{t('No GitHub account signed in.')}</li>}</ul>
    {waiting
      ? <div className="st-gh-code"><span>{t('Enter this code on GitHub')}</span><code>{state.code || '…'}</code><button type="button" className="btn small" onClick={act(async () => { await navigator.clipboard.writeText(state.code || ''); toast(t('Copied.')); })}>{t('Copy')}</button><a className="btn small" href={state.url} target="_blank" rel="noopener">{t('Open GitHub')}</a><button type="button" className="btn small quiet" onClick={act(async () => { await api('/github/login', { method: 'DELETE' }); await reload(); })}>{t('Cancel')}</button><small className="muted">{t('This updates by itself once you approve it.')}</small></div>
      : <div className="st-actions"><button type="button" className="btn small" onClick={event => { event.currentTarget.disabled = true; login(); }}>{data.accounts.length ? t('Sign in another GitHub account') : t('Sign in to GitHub')}</button></div>}
    {state?.state === 'failed' ? <p className="error-text">{state.error}</p> : null}
  </>;
}

// What the server knows right after the switch: waits is null while the cloud has not answered.
function outOfCloud(slug: string, { cloud, waits }: { cloud?: boolean; waits?: string[] | null }) {
  if (!cloud) return t`${slug} is kept out of the cloud.`;
  if (!waits) return t`${slug} is kept out of the cloud. The cloud has not answered yet, so a copy may still be there. Rex Desk asks again by itself.`;
  if (waits.length) return t`${slug} is kept out of the cloud. Its chats and files are being deleted there. The rest follows when Rex Desk is updated on ${waits.join(', ')}.`;
  return t`${slug} is kept out of the cloud. Its chats, files, notes and memory are being deleted there.`;
}

// The app's name never breaks over two lines.
const oneLine = (text: string) => text.replaceAll('Rex Desk', 'Rex\u00a0Desk');

function useRules() {
  const { snap } = useSt();
  const rules = snap.projectRules || []; if (!rules.length) return null;
  const change = async (event: React.ChangeEvent<HTMLInputElement>, rule: 'pinned' | 'noCloud', slug: string) => {
    const box = event.target, on = box.checked;
    if (rule === 'noCloud' && on && !await askConfirm(t`Keep ${slug} out of the cloud? Its chats, files, notes and memory are deleted from the cloud database. They stay on your computers.`)) { box.checked = false; return; }
    try { const done: any = await api(`/project-rules/${encodeURIComponent(slug)}`, { method: 'PUT', data: { [rule]: on } }); await refresh(); toast(rule === 'pinned' ? (on ? t`${slug} now runs only on its computer.` : t`${slug}'s agents can be moved again.`) : (on ? outOfCloud(slug, done) : t`${slug} uses the cloud again. Its chats, files, notes and memory are being sent back.`)); }
    catch (error) { box.checked = !on; toast((error as Error).message, true); }
  };
  return <>
    <h3>{t("Where each project's agents work")}</h3><p className="muted">{t('For a project that is only on one computer, like work code. Changes save at once.')}</p>
    {rules.map((item: any) => <div className="st-rule" key={item.slug}><div className="st-rule-head"><b>{item.slug}</b><span className="muted">{(item.agents === 1 ? t`${item.agents} agent · ${item.computers.join(', ')}` : t`${item.agents} agents · ${item.computers.join(', ')}`) + (item.here ? '' : t` · not on this computer`)}</span></div>
      <label className="st-check"><input type="checkbox" data-st-rule="pinned" defaultChecked={item.pinned} onChange={event => void change(event, 'pinned', item.slug)} /><span><b>{t('Runs only on its computer')}</b><small>{t('Its agents never move and never start on another computer. You can still chat with them from anywhere.')}</small></span></label>
      <label className="st-check"><input type="checkbox" data-st-rule="noCloud" defaultChecked={item.noCloud} onChange={event => void change(event, 'noCloud', item.slug)} /><span><b>{t('Keep out of the cloud')}</b><small>{t('Chats, files, notes and memory leave the cloud and go straight between your computers.')} {t('Turn it off and they go back to the cloud.')} {t('Agent names, rules, lessons, tasks and rooms stay in the cloud: your other computers need them.')}</small>{item.unknown ? <small>{oneLine(t('Not known yet if all of it is out: the cloud has not answered. Rex Desk asks again.'))}</small> : item.waits?.length ? <small>{oneLine(t`Notes, memory, notices and handed-over work leave the cloud once the new Rex Desk is on ${item.waits.join(', ')}.`)}</small> : null}</span></label></div>)}
  </>;
}

// Test sign-ins are edited as a working copy: a new empty row has no user name yet, which the server would drop if saved at once.
function useSignins() {
  const { config, back, save, hooks } = useSt();
  const [rows, setRows] = useState<any[]>(() => (config().testAccounts || []).map((account: any) => ({ ...account, password: account.password || '' })));
  const [stamp, setStamp] = useState(0);
  const read = () => rows.map((account, index) => { const next = { ...account }; for (const key of ['site', 'username', 'password']) { const input = back()?.querySelector<HTMLInputElement>(`[name="ta.${index}.${key}"]`); if (input) next[key] = input.value; } return next; });
  useEffect(() => { hooks.signins = read; return () => { delete hooks.signins; }; });
  const focus = useRef(-1);
  useEffect(() => { if (focus.current >= 0) { back()?.querySelector<HTMLInputElement>(`[name="ta.${focus.current}.site"]`)?.focus(); focus.current = -1; } });
  const add = () => { const next = [...read(), { id: crypto.randomUUID(), site: '', username: '', password: '' }]; focus.current = next.length - 1; setRows(next); setStamp(stamp + 1); };
  const remove = (index: number) => { const next = read(); next.splice(index, 1); hooks.signins = () => next; setRows(next); setStamp(stamp + 1); void save(true).catch((error: Error) => toast(error.message, true)); };
  return <details className="st-adv"><summary>{t('Test sign-ins')}</summary><p className="muted">{t('An agent can sign in to a preview it starts with these, without ever seeing the password. Never used on a live production site.')}</p>
    <Tip id="signins" text={t('Add a test account for your app, so agents can sign in to their preview and check their own fix on screen.')} />
    {rows.map((account, index) => <div className="st-signin" key={`${stamp}:${index}`}><input name={`ta.${index}.site`} defaultValue={account.site || ''} placeholder={t('Site, like localhost or staging.example.com')} aria-label={t('Site')} /><input name={`ta.${index}.username`} defaultValue={account.username || ''} placeholder={t('User name or email')} aria-label={t('User name')} /><input type="password" name={`ta.${index}.password`} defaultValue={account.password || ''} placeholder={account.hasPassword ? t('Saved') : t('Password')} aria-label={t('Password')} autoComplete="new-password" /><button type="button" className="ag-x" data-st-signin-remove={index} aria-label={t('Remove this sign-in')} onClick={() => remove(index)}>×</button></div>)}
    <button type="button" className="btn small" onClick={add}>{t('+ Add a sign-in')}</button></details>;
}

export default function Projects() {
  const { config } = useSt();
  const draw = useSettings(state => state.draw);
  const pathRef = useRef<HTMLInputElement>(null);
  const [adding, setAdding] = useState('');
  const github = useGithub(), rules = useRules(), signins = useSignins();
  const c = config(), repositories = c.repositories || [];
  const act = (work: () => Promise<unknown>) => () => { void work().catch((error: Error) => toast(error.message, true)); };
  const remove = (repo: any) => act(async () => {
    if (!await askConfirm(t`Remove ${repo.name} from Rex Desk? The folder on disk stays.`)) return;
    const now = config();
    await api('/config', { method: 'PUT', data: { ...now, repositories: now.repositories.filter((item: any) => (repo.id ? item.id !== repo.id : item.name !== repo.name || item.path !== repo.path)) } });
    await refresh(); draw();
  });
  const pick = act(async () => { const picked = await api<any>('/repositories/pick', { method: 'POST', data: {} }).catch(() => null); if (picked?.path && pathRef.current) pathRef.current.value = picked.path; });
  const add = act(async () => {
    let folder = pathRef.current?.value.trim() || ''; if (!folder) { toast(t('Type or browse to a project folder first.'), true); return; }
    if ((!/[\\:]/.test(folder) && /^[\w.-]+\/[\w.-]+$/.test(folder)) || /^https:\/\/github\.com\//.test(folder)) {
      setAdding(t('Cloning…'));
      try { folder = (await api<any>('/repositories/clone', { method: 'POST', data: { repository: folder } })).path; } finally { setAdding(''); }
    }
    const found = await api<any>('/repositories/inspect', { method: 'POST', data: { path: folder } });
    const now = config();
    await api('/config', { method: 'PUT', data: { ...now, repositories: [...(now.repositories || []), { name: found.name, path: found.path, ...(found.git === false ? { plain: true } : { baseBranch: found.preferredBranch || 'develop', targetBranch: found.preferredBranch || 'develop' }) }] } });
    if (pathRef.current) pathRef.current.value = '';
    await refresh(); toast(t`Added ${found.name}.`); draw();
  });
  const input = (name: string, value: unknown, extra: Record<string, unknown> = {}) => <input name={name} defaultValue={String(value ?? '')} spellCheck={false} {...extra} />;
  const found = t('Found from the project files');
  return (
    <Panel>
      <h2>{t('Projects')}</h2><p className="muted">{t('The code your agents work on. In a Git project each run gets its own copy, so your own copy is never touched; in a folder without Git, agents work straight in the folder, one at a time. Rex Agent can also add a project when you name it in chat.')}</p>
      {repositories.length ? repositories.map((repo: any, index: number) => (
        <details className="st-repo" key={`${repo.id || repo.path}:${index}`}><summary><b>{repo.name}</b><code>{repo.path}</code><span className="muted">{repo.plain ? t('Not a Git folder') : `${repo.baseBranch} → ${repo.targetBranch}`}</span></summary>
          {repo.plain ? <p className="muted small">{t('Not a Git folder: agents work straight in it. There are no branches or pull requests.')}</p> : <div className="st-row"><Field label={t('New work starts from')}>{input(`repo.${index}.baseBranch`, repo.baseBranch)}</Field><Field label={t('Pull requests go to')}>{input(`repo.${index}.targetBranch`, repo.targetBranch)}</Field></div>}
          <details className="st-adv"><summary>{t('Advanced')}</summary>
            <Field label={t('Set up')}>{input(`repo.${index}.setupCommand`, repo.setupCommand, { placeholder: found })}</Field>
            <Field label="Run (needs {port})">{input(`repo.${index}.devCommand`, repo.devCommand, { placeholder: found })}</Field>
            <Field label={t('Test')}>{input(`repo.${index}.testCommand`, repo.testCommand, { placeholder: found })}</Field>
            <Field label={t('Work folder')} help={t('Where agents keep the worktrees of this project (one folder per task), temp files and test data. Empty uses the folder next to the project, on its drive.')}>{input(`repo.${index}.workFolder`, repo.workFolder || '', { placeholder: `${repo.path}-work` })}</Field>
            {repo.plain ? null : <Field label={t('How changes go out')} help={t('Push straight: agents push their commits onto the target branch, with no pull request. Saying "no PR" in a chat does the same for one change.')}><select name={`repo.${index}.push`} defaultValue={repo.push === 'direct' ? 'direct' : 'pr'}><option value="pr">{t('Draft pull request')}</option><option value="direct">{t('Push straight to the branch')}</option></select></Field>}
          </details>
          <button type="button" className="btn small quiet danger" onClick={remove(repo)}>{t('Remove this project')}</button></details>
      )) : rules ? null : <p className="muted">{t('No projects yet.')}</p>}
      {rules}
      <details className="st-adv"><summary>{t('Advanced')}</summary><Field label={t('Branch names start with')} help={t`New branches look like ${String(c.branchPrefix || 'rex-desk').replace(/\/+$/, '')}/fix-login-button. Change it only if your team has a rule for branch names.`}>{input('branchPrefix', c.branchPrefix)}</Field></details>
      <div className="st-add"><input ref={pathRef} data-st-repo-path data-own-save placeholder={t('A folder, like D:\\dev\\my-app, or owner/name on GitHub to clone')} spellCheck={false} aria-label={t('Folder of a project, or a GitHub project to copy here')} /><button type="button" className="btn small" onClick={pick}>{t('Browse…')}</button><button type="button" className="btn small primary" data-st-repo-add disabled={Boolean(adding)} onClick={add}>{adding || t('Add')}</button></div>
      {github}
      {signins}
    </Panel>
  );
}
