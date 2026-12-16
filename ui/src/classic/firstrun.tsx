/* eslint-disable @typescript-eslint/no-explicit-any */
import { api } from '../lib/api';
import { t } from '../lib/i18n';
import { AiLogo, hasAiLogo } from '../components/ai-logo';
import { Tick, aiReady, loadTourAi, localReady, putConfig, sleep, snapConfig, type TourCtx } from './tour-ai';

// The classic "Connect your AI" step of the first run (public/chat-firstrun.js), same markup and classes.
type Ai = { id: string; logo?: string; label: string; service: string; plan: string; plans: string; key?: boolean; local?: boolean };
const AIS: Ai[] = [
  { id: 'codex', label: t('I use ChatGPT'), service: 'ChatGPT', plan: t('ChatGPT Plus or Pro'), plans: 'https://chatgpt.com/pricing' },
  { id: 'claude', label: t('I use Claude'), service: 'Claude', plan: t('Claude Pro or Max'), plans: 'https://claude.com/pricing' },
  { id: 'gemini', label: t('I use Gemini'), service: 'Gemini', plan: t('A Google account'), plans: 'https://gemini.google/subscriptions/' },
  { id: 'openrouter', label: t('I use OpenRouter'), service: 'OpenRouter', plan: t('An OpenRouter API key'), plans: 'https://openrouter.ai/settings/keys', key: true },
  { id: 'local', logo: 'ollama', label: t('I use Ollama'), service: 'Ollama', plan: t('Free, runs on this computer'), plans: 'https://ollama.com/download', local: true },
];
const CODE_FAILED = 'The code may be wrong or too old. Start again to get a new code.';
const ready = (s: any, ai: Ai) => ai.local ? localReady(s) : aiReady(s, ai.id);
const setupJob = (s: any) => (s.ai?.local?.pulls || []).find((item: any) => item.setup) || null;

function clip(step: string, ai?: Ai) {
  const logo = ai && hasAiLogo(ai.logo || ai.id) ? <AiLogo id={ai.logo || ai.id} size={18} x={51} y={17} /> : <circle cx="60" cy="26" r="7" className="fr-f" />;
  const pictures: Record<string, React.ReactNode> = {
    pick: <><rect x="8" y="22" width="34" height="40" rx="6" className="fr-l" /><rect x="47" y="22" width="34" height="40" rx="6" className="fr-l fr-pickme" /><rect x="86" y="22" width="34" height="40" rx="6" className="fr-l" /> <circle cx="25" cy="36" r="6" className="fr-f" /><circle cx="64" cy="36" r="6" className="fr-f" /><circle cx="103" cy="36" r="6" className="fr-f" /> <path d="M17 50h16M56 50h16M95 50h16" className="fr-l" /><path className="fr-cursor" d="M0 0l0 14 4-4 3 7 3-1-3-7 6 0z" /></>,
    signin: <><rect x="10" y="6" width="108" height="72" rx="6" className="fr-l" /><path d="M10 16h108" className="fr-l" /><circle cx="17" cy="11" r="1.6" className="fr-dot" /><circle cx="23" cy="11" r="1.6" className="fr-dot" /><circle cx="29" cy="11" r="1.6" className="fr-dot" /> <rect x="38" y="8.5" width="62" height="5" rx="2.5" className="fr-bar" />{logo} <rect x="38" y="40" width="52" height="8" rx="3" className="fr-l" /><rect x="38" y="53" width="52" height="9" rx="3" className="fr-btn" /><path className="fr-cursor fr-cursor2" d="M0 0l0 14 4-4 3 7 3-1-3-7 6 0z" /></>,
    done: <><circle cx="64" cy="42" r="26" className="fr-ok" /><path d="M52 42l8 8 16-16" className="fr-tick" /></>,
  };
  return <svg className={`fr-clip fr-clip-${step}`} viewBox="0 0 128 84" aria-hidden="true">{pictures[step]}</svg>;
}

function cancel(fr: any) {
  if (fr.ai && fr.job && !fr.job.checking) void api('/agents/login/cancel', { method: 'POST', data: { provider: fr.ai } }).catch(() => {});
  fr.job = null; fr.token = (fr.token || 0) + 1;
}

async function connected(c: TourCtx) {
  const { s } = c, id = s.fr.ai, local = id === 'local' ? localReady(s) : null, config = snapConfig();
  // Ollama runs through Claude Code's model list as "local:<server>/<model>", so agents get Claude as their AI and that model.
  const next = local ? { ...config, provider: 'claude', models: { ...config.models, claude: `local:${local.server}/${local.model}` } } : { ...config, provider: id };
  if (local ? config.models?.claude !== next.models.claude || config.provider !== 'claude' : config.provider !== id) { try { await putConfig(next); } catch { /* the tour carries on; Settings shows the provider */ } }
  c.draw();
  await sleep(1800);
  if (s.fr.step === 'done' && c.alive()) await c.finish();
}

async function follow(c: TourCtx, hidden: boolean) {
  const { s } = c, fr = s.fr, token = fr.token = (fr.token || 0) + 1, id = fr.ai, still = () => c.alive() && fr.token === token && fr.ai === id && fr.step === 'signin';
  let finishedChecks = 0;
  for (let tries = 0; tries < 400 && still(); tries++) {
    await sleep(3000); if (!still()) return;
    const job: any = hidden ? await api(`/agents/login?provider=${id}`).catch(() => null) : null;
    if (job && job.state !== 'none' && fr.job) fr.job = { ...fr.job, ...job, sendError: job.codeSent || job.state !== 'signing-in' ? '' : fr.job.sendError };
    await loadTourAi(s);
    if (!still()) return;
    if (aiReady(s, id)) { fr.step = 'done'; c.draw(); await connected(c); return; }
    if (job?.state === 'finished' && ++finishedChecks > 2) fr.job = { ...fr.job, state: 'failed', error: t('The sign-in closed, but Rex Desk cannot see you signed in yet. Try again.') };
    c.draw();
    if (fr.job?.state === 'failed') return;
  }
}

// A sign-in left running (the app reloaded mid-way) brings the person back to this step.
export async function firstRunResume(c: TourCtx, show: () => void) {
  for (const item of AIS.filter(ai => !ai.key && !ai.local)) {
    const job: any = await api(`/agents/login?provider=${item.id}`).catch(() => null);
    if (!job || !['installing', 'signing-in'].includes(job.state) || !c.alive() || c.s.fr?.job) continue;
    c.s.fr = { ...(c.s.fr || {}), step: 'signin', ai: item.id, plans: false, job: { ...job, sendError: '' } };
    show(); c.draw();
    void loadTourAi(c.s).catch(() => {});
    await follow(c, true);
    return;
  }
}

function CodeBox({ c, job }: { c: TourCtx; job: any }) {
  if (job.state !== 'signing-in' || !(job.codeAsked || job.url) || (job.codeSent && !job.codeError)) return null;
  const problem = job.sendError || job.codeProblem, fr = c.s.fr;
  const send = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const input = event.currentTarget.elements.namedItem('code') as HTMLInputElement, code = input.value.replace(/[\t\r\n]+/g, '').trim(); input.value = '';
    if (!code || !fr.job) return;
    c.run(async () => {
      try { fr.job = { ...fr.job, ...(await api<any>('/agents/login/code', { method: 'POST', data: { provider: fr.ai, code } })), sendError: '' }; }
      catch (error) { fr.job = { ...fr.job, codeSent: false, sendError: (error as Error).message }; }
      c.draw();
    });
  };
  return <>
    {job.codeError ? <div className="fr-error" role="alert"><b>{t`That code did not work`}</b><span>{t(CODE_FAILED)}</span></div> : problem ? <div className="fr-error" role="alert"><b>{t`Paste the code again`}</b><span>{t(problem)}</span></div> : null}
    <form className="fr-code" onSubmit={send}><label className="fr-code-label" htmlFor="fr-code">{t`Paste the code here`}</label>
      <div className="fr-key"><input id="fr-code" name="code" autoComplete="off" autoCapitalize="off" spellCheck={false} maxLength={2000} required /><button type="submit" className="btn primary">{t`Send`}</button></div>
      <p className="fr-hint">{t`If the browser page shows a code, copy it and paste it here.`}</p></form>
  </>;
}

export function FirstRun({ c }: { c: TourCtx }) {
  const { s } = c, fr = s.fr ||= { step: 'pick', ai: '', job: null, plans: false };
  const ai = AIS.find(item => item.id === fr.ai);
  const steps = [['pick', t('Pick your AI')], ['signin', t('Sign in')], ['done', t('Done')]], at = steps.findIndex(([id]) => id === fr.step);
  const act = (work: () => Promise<unknown>) => c.run(work);
  const pick = (id: string) => act(async () => {
    cancel(fr); const token = fr.token; fr.ai = id; fr.job = { state: 'starting', url: '', checking: true }; fr.step = 'signin'; c.draw();
    await loadTourAi(s).catch(() => {}); if (!c.alive() || fr.token !== token) return;
    fr.job = null; fr.step = ready(s, AIS.find(item => item.id === fr.ai)!) ? 'done' : 'signin'; c.draw();
    if (fr.step === 'done') await connected(c);
  });
  const back = () => { cancel(fr); fr.step = 'pick'; c.draw(); };
  const stop = () => { cancel(fr); c.draw(); };
  const local = () => act(async () => {
    fr.job = { state: 'starting' }; c.draw();
    try { await api('/local-ai/setup', { method: 'POST', data: {} }); fr.job = null; } catch (error) { fr.job = { state: 'failed', error: (error as Error).message }; c.draw(); return; }
    const token = fr.token = (fr.token || 0) + 1, still = () => c.alive() && fr.token === token && fr.ai === 'local' && fr.step === 'signin';
    await loadTourAi(s); c.draw();
    for (let tries = 0; tries < 1800 && still(); tries++) {
      await sleep(2000); if (!still()) return;
      await loadTourAi(s); if (!still()) return;
      if (localReady(s)) { fr.step = 'done'; c.draw(); await connected(c); return; }
      c.draw();
      if (setupJob(s)?.state !== 'downloading') return;
    }
  });
  const windowed = () => act(async () => {
    await api('/agents/login', { method: 'POST', data: { provider: fr.ai, profile: '' } });
    fr.job = { state: 'signing-in', url: '' }; c.draw(); await follow(c, false);
  });
  const login = () => act(async () => {
    fr.job = { state: 'starting', url: '' }; c.draw();
    try {
      const profile = s.accounts?.[fr.ai]?.profiles?.[0]?.profile || '';
      const started: any = await api('/agents/login', { method: 'POST', data: { provider: fr.ai, profile, background: true } });
      fr.job = { state: started.installing ? 'installing' : 'signing-in', url: '', error: started.error || '' };
      if (started.started === false) fr.job.state = 'failed';
    } catch (error) { fr.job = { state: 'failed', error: (error as Error).message }; }
    c.draw();
    if (fr.job.state !== 'failed') await follow(c, true);
  });
  const saveKey = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const input = event.currentTarget.elements.namedItem('key') as HTMLInputElement, key = input.value.trim(); input.value = '';
    if (!key) return;
    act(async () => {
      fr.job = { state: 'starting' }; c.draw();
      try { await api('/agents/openrouter-key', { method: 'POST', data: { key } }); await loadTourAi(s); fr.job = null; fr.step = 'done'; c.draw(); await connected(c); }
      catch (error) { fr.job = { state: 'failed', error: (error as Error).message }; c.draw(); }
    });
  };
  const other = (label: string) => <p className="fr-plans"><button type="button" className="linkish" onClick={back}>{t`Pick another AI`}</button><a href={ai!.plans} target="_blank" rel="noopener">{label}</a></p>;

  let body: React.ReactNode;
  if (fr.step === 'pick') {
    const config = snapConfig();
    const have = s.ai?.loaded && [AIS.find(item => item.id === config.provider), ...AIS].find(item => item && ready(s, item));
    body = <>
      <p>{have ? t`${have.service} is ready on this computer. Carry on with it, or pick another AI.` : t`Your agents think with the AI plan you already pay for. Which one do you use?`}</p>
      {have ? <div className="fr-actions"><button type="button" className="btn primary" data-fr-pick={have.id} onClick={() => pick(have.id)}>{t`Continue with ${have.service}`}</button></div> : null}
      <div className="fr-cards">{AIS.map(item => {
        const on = s.ai?.loaded && ready(s, item);
        return <button key={item.id} type="button" className="fr-card" data-fr-pick={item.id} onClick={() => pick(item.id)}><span className="fr-mark"><AiLogo id={item.logo || item.id} size={26} /></span><b>{item.label}</b><small>{on ? <span className="fr-good"><Tick />{t`Ready on this computer`}</span> : item.plan}</small></button>;
      })}</div>
      <p className="fr-plans"><button type="button" className="linkish" onClick={() => { fr.plans = !fr.plans; c.draw(); }}>{t`Don't have one? See plans`}</button>{fr.plans ? <span>{AIS.map(item => <a key={item.id} href={item.plans} target="_blank" rel="noopener">{item.service}</a>)}</span> : null}</p>
    </>;
  } else if (fr.step === 'signin' && ai?.local) {
    const job = setupJob(s), busy = job?.state === 'downloading' || fr.job?.state === 'starting', failed = job?.state === 'failed' || fr.job?.state === 'failed';
    body = <>
      <p className="fr-lead">{t`Set up Ollama`}</p>
      {busy ? <p className="fr-wait" role="status"><span className="dot working" />{job ? `${job.status}${job.total ? `: ${Math.floor((job.completed / job.total) * 100)}%` : ''}…` : t('Starting…')}</p>
        : failed ? <div className="fr-error" role="alert"><b>{t`That did not work`}</b><span>{fr.job?.error || job?.error || ''}</span></div>
        : <p className="muted">{t`Rex Desk installs Ollama, starts it and downloads a first model that fits this computer. It is free and private, but slower than the paid AIs.`}</p>}
      <div className="fr-actions">{busy ? null : <button type="button" className="btn primary" onClick={local}>{failed ? t('Try again') : t('Set up Ollama')}</button>}</div>
      {other(t`About Ollama`)}
    </>;
  } else if (fr.step === 'signin' && ai?.key) {
    const checking = fr.job?.state === 'starting';
    body = <>
      <p className="fr-lead">{t`Add your OpenRouter key`}</p><p className="muted">{t`Rex Desk checks the key with OpenRouter and keeps it encrypted on this computer. It is never shown in a chat.`}</p>
      <form className="fr-key" onSubmit={saveKey}><input type="password" name="key" autoComplete="off" spellCheck={false} placeholder="sk-or-v1-…" aria-label={t`OpenRouter API key`} required />
        <button type="submit" className="btn primary" disabled={checking}>{checking ? t`Checking…` : t`Check and save`}</button></form>
      {fr.job?.state === 'failed' ? <div className="fr-error" role="alert"><b>{t`That did not work`}</b><span>{fr.job.error || ''}</span></div> : null}
      {other(t`Get a key on OpenRouter`)}
    </>;
  } else if (fr.step === 'signin' && ai) {
    const job = fr.job, busy = job && ['starting', 'installing', 'signing-in', 'finished'].includes(job.state);
    const status = !job ? <p className="muted">{t`Rex Desk sets it up for you. Your browser opens the ${ai.service} sign-in; sign in with the account that has your plan, then come back here.`}</p>
      : job.state === 'failed' ? <div className="fr-error" role="alert"><b>{job.codeSent ? t('That code did not work') : t('That did not work')}</b><span>{job.codeSent ? t(CODE_FAILED) : job.error || t('The sign-in stopped.')}</span></div>
      : <>
        <p className="fr-wait" role="status"><span className="dot working" />{job.state === 'installing' ? t`Getting ${ai.service} ready on this computer. This can take a minute…` : job.checking ? t('Checking this computer…') : job.state === 'starting' ? t('Starting…') : job.codeSent && !job.codeError ? t('Checking the code…') : t`Waiting for you to sign in in your browser…`}</p>
        {job.url ? <p className="fr-hint">{t`Browser did not open?`} <a href={job.url} target="_blank" rel="noopener">{t`Open the sign-in page`}</a></p> : null}
        {ai.id === 'claude' && job.state === 'signing-in' ? <p className="fr-hint">{t`If the page says Too soon, wait a few seconds and press Authorize again.`}</p> : null}
        <CodeBox c={c} job={job} />
      </>;
    const action = job?.state === 'failed' ? <><button type="button" className="btn primary" onClick={login}>{job.codeSent ? t('Start again') : t('Try again')}</button><button type="button" className="btn quiet" onClick={windowed}>{t`Sign in with a window instead`}</button></>
      : busy ? <>{job.codeError ? <button type="button" className="btn primary" onClick={login}>{t`Start again`}</button> : null}<button type="button" className="btn quiet" onClick={stop}>{t`Cancel`}</button></>
      : <button type="button" className="btn primary" onClick={login}>{t`Sign in with ${ai.service}`}</button>;
    body = <><p className="fr-lead">{t`Sign in to ${ai.service}`}</p>{status}<div className="fr-actions">{action}</div>{other(t`See ${ai.service} plans`)}</>;
  } else if (ai) {
    const who = ai.key ? '' : ai.local ? localReady(s)?.model : aiReady(s, ai.id)?.account;
    body = <>
      <p className="fr-lead fr-good"><Tick />{t`${ai.service} is connected`}</p>
      <p className="muted">{who ? (ai.local ? t`Model: ${who}. ` : t`Signed in as ${who}. `) : ''}{t`Opening Rex Agent…`}</p>
      <div className="fr-actions"><button type="button" className="btn primary" onClick={() => act(c.finish)}>{t`Open Rex Agent`}</button></div>
    </>;
  }
  return (
    <div data-feature="first-run" className="fr"><h2>{t`Connect your AI`}</h2>
      <ol className="fr-steps">{steps.map(([id, label], index) => <li key={id} className={index === at ? 'on' : index < at ? 'past' : ''}><span>{index < at ? <Tick /> : index + 1}</span>{label}</li>)}</ol>
      <div className="fr-pane">{clip(fr.step, ai)}<div className="fr-main">{body}</div></div>
    </div>
  );
}
