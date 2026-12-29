/* eslint-disable @typescript-eslint/no-explicit-any */
import { api } from '../lib/api';
import { t, locale } from '../lib/i18n';
import { queryClient, stateQuery, useSnapshot } from '../lib/query';
import { startAi, stillOpen, terminalsHere } from '../lib/terminals';
import { AiLogo, hasAiLogo } from '../components/ai-logo';
import '../styles/model-pick.css';
import { Skeleton } from '../components/chat/sidebits';

// The classic "Choose your AI" step (public/chat-tour-ai.js), same markup and classes.
export type TourCtx = {
  s: any; draw: () => void; alive: () => boolean; say: (text: string, bad?: boolean) => void;
  run: (work: () => Promise<unknown>) => void; finish: () => Promise<void>; openSettings: (section: string) => void;
};

export const Tick = () => <svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m3 8.5 3.2 3L13 4.5" /></svg>;
const CHIP = <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2" /><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4" /></svg>;
export const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

export const snapConfig = () => (queryClient.getQueryData(stateQuery.queryKey) as any)?.config || {};
export async function putConfig(next: any) {
  const config = await api('/config', { method: 'PUT', data: next });
  queryClient.setQueryData(stateQuery.queryKey, (old: any) => old ? { ...old, config } : old);
  void queryClient.invalidateQueries({ queryKey: stateQuery.queryKey });
  return config;
}

// One cache entry for Local AI, shared with the Local AI part of Settings, so one opening asks the desk once.
export const localAiQuery = { queryKey: ['local-ai'], queryFn: () => api<any>('/local-ai').catch((error: Error) => ({ error: error.message })) };
const localOf = (data: any) => data && !data.error ? data : null;
// Draws the list at once from what the desk already loaded; loadTourAi then checks every sign-in behind it.
export function seedTourAi(s: any) {
  const accounts = queryClient.getQueryData(['agents-accounts']); if (!accounts || s.ai?.loaded) return false;
  const local = queryClient.getQueryData(localAiQuery.queryKey);
  s.accounts = accounts; s.ai = { loaded: true, local: localOf(local), localKnown: local !== undefined };
  return true;
}
export async function loadTourAi(s: any, refreshStatus = true) {
  const [accounts, local] = await Promise.all([api(`/agents${refreshStatus ? '?refresh=1' : ''}`).catch(() => null), queryClient.fetchQuery({ ...localAiQuery, staleTime: 0 }).catch(() => null)]);
  if (accounts) { s.accounts = accounts; queryClient.setQueryData(['agents-accounts'], accounts); }
  s.ai = { loaded: true, local: localOf(local), localKnown: true };
}
export function aiReady(s: any, id: string) {
  const list = s.accounts?.[id];
  return list?.profiles?.find((item: any) => item.profile === list.selected && item.loggedIn) || list?.profiles?.find((item: any) => item.loggedIn) || null;
}
export function localReady(s: any) {
  for (const server of s.ai?.local?.servers || []) { const model = server.running && (server.models || []).find((item: any) => item.tools); if (model) return { server: server.id, model: model.name }; }
  return null;
}

const AIS = [
  { id: 'claude', name: t('Claude Code'), needs: t('Needs a Claude plan (Pro or Max).'), best: t('Best for most people'), service: t('Claude') },
  { id: 'codex', name: t('Codex'), needs: t('Needs a ChatGPT plan (Plus or Pro).'), service: 'ChatGPT' },
  { id: 'gemini', name: t('Gemini'), needs: t('Needs a Google account.'), service: t('Google') },
  { id: 'local', name: t('Local AI'), needs: t('Free and private. Runs on this computer with Ollama, slower than the others.') },
] as { id: string; name: string; needs: string; best?: string; service?: string }[];

type Status = { ready: boolean; text: string; busy?: boolean; failed?: boolean; missing?: boolean; checking?: boolean };
function statusOf(s: any, ai: { id: string }): Status {
  if (ai.id === 'local') {
    if (s.ai?.localKnown === false) return { ready: false, checking: true, text: t('Checking…') };
    const servers = s.ai?.local?.servers || [], ollama = servers.find((item: any) => item.id === 'ollama');
    const models = servers.filter((item: any) => item.running).flatMap((item: any) => item.models || []).filter((model: any) => model.tools).length;
    if (models) return { ready: true, text: models === 1 ? t`${models} model ready` : t`${models} models ready` };
    const job = (s.ai?.local?.pulls || []).find((item: any) => item.setup);
    if (job?.state === 'downloading') return { ready: false, busy: true, text: `${job.status}${job.total ? `: ${Math.floor((job.completed / job.total) * 100)}%` : ''}…` };
    if (job?.state === 'failed') return { ready: false, failed: true, text: job.error };
    return { ready: false, text: ollama?.running ? t('Ollama is here, but it has no model yet.') : t('Not on this computer yet. Set up installs it for you.') };
  }
  const list = s.accounts?.[ai.id], current = aiReady(s, ai.id);
  if (current) return { ready: true, text: current.account ? t`Signed in as ${current.account}` : t('Signed in') };
  const installed = (list?.profiles || []).some((item: any) => item.installed !== false) && Boolean(list?.profiles?.length);
  return installed ? { ready: false, text: t('On this computer, not signed in yet') } : { ready: false, missing: true, text: t('Not on this computer yet. Set up installs it, then you sign in.') };
}

export function TourAi({ c }: { c: TourCtx }) {
  if (!c.s.ai?.loaded) return <><h2>{t`Choose your AI`}</h2><p>{t`Checking which AI is ready on this computer…`}</p></>;
  return <><h2>{t`Choose your AI`}</h2><p>{t`Your agents need an AI to think with. Pick one you already pay for, or the free one. You can add more later in Settings.`}</p><AiList c={c} /></>;
}

type Cli = { version?: string; previous?: string; updatedAt?: string; state?: string; error?: string };
// The version of the AI's program on this computer, which Rex Desk keeps up to date by itself.
function CliVersion({ id, say }: { id: string; say: TourCtx['say'] }) {
  const cli = ((useSnapshot().data as any)?.cli || {})[id] as Cli | undefined;
  if (!cli?.version) return null;
  const when = cli.updatedAt ? new Date(cli.updatedAt) : null, today = when?.toDateString() === new Date().toDateString();
  const news = cli.state === 'updating' ? t('Checking for an update…') : cli.state === 'waiting' ? t('Updates when its agents finish') : cli.state === 'off' ? t('Its updates are turned off in Claude Code') : cli.state === 'failed' ? t`Update failed: ${cli.error || ''}`
    : !when ? t('Up to date') : today ? t`Updated today from ${cli.previous || ''}` : t`Updated ${when.toLocaleDateString(locale(), { month: 'short', day: 'numeric' })}`;
  const again = () => { void api('/cli/update', { method: 'POST', data: { provider: id } }).catch((error: Error) => say(error.message, true)); };
  return <small className="tai-version">{t`Version ${cli.version}`} · {news}{cli.state === 'failed' ? <> <button type="button" className="model-again" onClick={again}>{t('Try again')}</button></> : null}</small>;
}

export function AiList({ c, versions = false }: { c: TourCtx; versions?: boolean }) {
  const { s } = c;
  if (!s.ai?.loaded) return <Skeleton rows={3} />;
  const chosen = snapConfig().provider || 'claude', anyReady = AIS.some(ai => statusOf(s, ai).ready);
  const use = (id: string) => c.run(async () => {
    await putConfig({ ...snapConfig(), provider: id });
    c.say(t`Your agents will use ${AIS.find(ai => ai.id === id)!.name}.`); c.draw();
  });
  const setupLocal = () => c.run(async () => {
    await api('/local-ai/setup', { method: 'POST', data: {} });
    await loadTourAi(s, false); c.draw();
    while (c.alive()) {
      await sleep(2000);
      await loadTourAi(s, false);
      const job = (s.ai?.local?.pulls || []).find((item: any) => item.setup);
      c.draw();
      if (!job || job.state !== 'downloading') { if (job?.state === 'done') c.say(t('Local AI is ready. Pick its model in the model list of an agent.')); break; }
    }
  });
  const login = (id: string) => c.run(async () => {
    const ai = AIS.find(item => item.id === id)!, ready = () => statusOf(s, ai).ready;
    const profile = s.accounts?.[id]?.profiles?.[0]?.profile || '';
    const terminal = terminalsHere() ? await startAi(id, profile) : '';
    if (terminalsHere() && !terminal) return;
    const started: any = terminal ? null : await api('/agents/login', { method: 'POST', data: { provider: id, profile } });
    if (started) c.say(started.installing ? t`${ai.name} is installed first. Then the browser opens.` : t`Your browser opens for the ${ai.service} sign-in.`);
    s.aiWaiting = id; c.draw();
    for (let left = terminal || started?.installing ? 200 : 60; left > 0 && s.aiWaiting === id && c.alive(); left--) {
      await sleep(3000);
      await loadTourAi(s);
      if (terminal && !stillOpen(terminal)) left = Math.min(left, 2);
      if (ready()) {
        s.aiWaiting = '';
        const others = AIS.filter(item => item.id !== id && item.id !== 'local').some(item => statusOf(s, item).ready);
        if (!others && snapConfig().provider !== id) await putConfig({ ...snapConfig(), provider: id });
        c.say(t`Signed in. ${ai.name} is ready.`);
      }
      c.draw();
    }
    if (s.aiWaiting === id) { s.aiWaiting = ''; c.draw(); }
  });
  const row = (ai: typeof AIS[number]) => {
    const status = statusOf(s, ai), picked = ai.id === chosen && status.ready, waiting = s.aiWaiting === ai.id;
    const action = waiting ? <span className="tai-wait"><span className="dot working" />{t`Finish signing in`}</span>
      : ai.id === 'local' ? (status.checking ? null : status.busy ? <span className="tai-wait"><span className="dot working" />{t`Setting up`}</span> : status.ready ? <button type="button" className="btn small" onClick={() => c.openSettings('localai')}>{t`Manage`}</button> : <button type="button" className="btn small primary" onClick={setupLocal}>{status.failed ? t('Try again') : t('Set up')}</button>)
      : status.ready ? (picked ? null : <button type="button" className="btn small" onClick={() => use(ai.id)}>{t`Use this`}</button>)
      : <button type="button" className="btn small primary" onClick={() => login(ai.id)}>{status.missing ? t('Set up') : t('Sign in')}</button>;
    return (
      <li key={ai.id} className={`tai-row${picked ? ' on' : ''}`}>
        <span className="tai-mark">{hasAiLogo(ai.id === 'local' ? 'ollama' : ai.id) ? <AiLogo id={ai.id === 'local' ? 'ollama' : ai.id} size={24} /> : CHIP}</span>
        <span className="tai-text"><b>{ai.name}{ai.best ? <span className="tai-best">{ai.best}</span> : null}</b><small>{ai.needs}</small>
          <small className={`tai-status${status.ready ? ' good' : status.failed ? ' bad' : ''}`}>{status.ready ? <Tick /> : null}{status.text}{picked ? ` · ${t('In use')}` : ''}</small>{versions && ai.id !== 'local' ? <CliVersion id={ai.id} say={c.say} /> : null}</span>
        <span className="tai-action">{action}</span>
      </li>
    );
  };
  return <><ul className="tai-list">{AIS.map(row)}</ul>
    {anyReady ? null : <p className="muted">{t`Nothing to install yourself. Press Set up or Sign in on one: Rex Desk installs what is missing, then opens the sign-in in your browser.`}</p>}</>;
}
