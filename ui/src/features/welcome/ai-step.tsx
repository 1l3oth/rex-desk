/* eslint-disable @typescript-eslint/no-explicit-any */
import { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { Tick, aiReady, loadTourAi, localReady, putConfig, sleep, snapConfig } from '../../classic/tour-ai';
import { AiLogo } from '../../components/ai-logo';
import { api } from '../../lib/api';
import { t } from '../../lib/i18n';
import { startAi, terminalsHere } from '../../lib/terminals';
import { RISE, SPRING } from './motion';

// The third question with the sign-in itself. ollama is the free AI on this computer.
export type AiId = 'codex' | 'claude' | 'gemini' | 'openrouter' | 'ollama';
const AIS: { id: AiId; name: string; label: string; plan: string }[] = [
  { id: 'codex', name: 'ChatGPT', label: 'ChatGPT', plan: t('Plus or Pro') },
  { id: 'claude', name: 'Claude', label: 'Claude', plan: t('Pro or Max') },
  { id: 'gemini', name: 'Gemini', label: 'Gemini', plan: t('A Google account') },
  { id: 'openrouter', name: 'OpenRouter', label: 'OpenRouter', plan: t('With a key') },
  { id: 'ollama', name: 'Ollama', label: t('I have none yet'), plan: t('A free one on this computer') },
];
const SIGN_INS: AiId[] = ['codex', 'claude', 'gemini'];
const CODE_FAILED = 'The code may be wrong or too old. Start again to get a new code.';

type State = 'checking' | 'starting' | 'installing' | 'signing-in' | 'finished' | 'downloading' | 'saving' | 'ok' | 'failed';
interface Job {
  state: State; error?: string; url?: string; windowed?: boolean; codeAsked?: boolean; codeSent?: boolean; codeError?: boolean; codeProblem?: string; sendError?: string;
  status?: string; model?: string; percent?: number; unsaved?: boolean;
}
const setupOf = (s: any) => (s.ai?.local?.pulls || []).find((item: any) => item.setup) || null;

/** The picked AI and how far it is. finish is called once it can be used. */
export function useAi(active: boolean, finish: () => void) {
  const s = useRef<any>({}), turn = useRef(0), alive = useRef(true), now = useRef<{ ai: AiId | ''; job: Job | null }>({ ai: '', job: null });
  const [shown, setShown] = useState(now.current), [, setSeen] = useState(0);
  const end = useRef(finish); end.current = finish;
  const put = (ai: AiId | '', job: Job | null) => { now.current = { ai, job }; setShown(now.current); };
  const merge = (more: Partial<Job>) => put(now.current.ai, { ...now.current.job!, ...more });
  const still = (mine: number) => alive.current && turn.current === mine;
  const load = async (refresh = true) => { await loadTourAi(s.current, refresh).catch(() => {}); if (alive.current) setSeen(count => count + 1); };
  const ready = (id: AiId) => Boolean(id === 'ollama' ? localReady(s.current) : aiReady(s.current, id));
  const stopSignIn = (id: AiId) => void api('/agents/login/cancel', { method: 'POST', data: { provider: id } }).catch(() => {});

  const cancel = () => {
    const { ai, job } = now.current;
    if (ai && SIGN_INS.includes(ai) && job && !['checking', 'saving', 'ok', 'failed'].includes(job.state)) stopSignIn(ai);
    turn.current++; put('', null);
  };

  const connect = async (id: AiId, mine: number, local = id === 'ollama' ? localReady(s.current) : null) => {
    const config = snapConfig();
    // Ollama runs through Claude Code's model list as "local:<server>/<model>", so agents get Claude as their AI and that model.
    const next = local ? { ...config, provider: 'claude', models: { ...config.models, claude: `local:${local.server}/${local.model}` } } : { ...config, provider: id };
    put(id, { state: 'saving' });
    try { await putConfig(next); } catch (error) { if (still(mine)) put(id, { state: 'failed', unsaved: true, error: (error as Error).message }); return; }
    if (!still(mine)) return;
    put(id, { state: 'ok' });
    await sleep(900);
    if (still(mine)) end.current();
  };

  const follow = async (id: AiId, mine: number, hidden: boolean) => {
    let finished = 0, gone = 0;
    for (let tries = 0; tries < 400; tries++) {
      await sleep(3000); if (!still(mine)) return;
      const job: any = hidden ? await api(`/agents/login?provider=${id}`).catch(() => null) : null;
      if (!still(mine)) return;
      if (job && job.state !== 'none') merge({ ...job, sendError: job.codeSent || job.state !== 'signing-in' ? '' : now.current.job?.sendError });
      await load(); if (!still(mine)) return;
      if (ready(id)) { await connect(id, mine); return; }
      if (job?.state === 'finished' && ++finished > 2) merge({ state: 'failed', error: t('The sign-in closed, but Rex Desk cannot see you signed in yet. Try again.') });
      if (['none', 'canceled'].includes(job?.state) && ++gone > 2) merge({ state: 'failed', error: t('The sign-in stopped.') });
      if (now.current.job?.state === 'failed') return;
    }
    merge({ state: 'failed', error: t('The sign-in waited too long. Try again when you are ready.') });
  };

  const login = async (id: AiId, mine: number) => {
    put(id, { state: 'starting' });
    try {
      const profile = s.current.accounts?.[id]?.profiles?.[0]?.profile || '';
      const started: any = await api('/agents/login', { method: 'POST', data: { provider: id, profile, background: true } });
      if (!still(mine)) { if (now.current.ai !== id) stopSignIn(id); return; }
      put(id, { state: started.started === false ? 'failed' : started.installing ? 'installing' : 'signing-in', error: started.error || '' });
    } catch (error) { if (still(mine)) put(id, { state: 'failed', error: (error as Error).message }); }
    if (still(mine) && now.current.job?.state !== 'failed') await follow(id, mine, true);
  };

  const followLocal = async (mine: number) => {
    let lost = 0;
    while (still(mine)) {
      await load(false); if (!still(mine)) return;
      if (ready('ollama')) { await connect('ollama', mine); return; }
      const pull = setupOf(s.current);
      if (pull?.state === 'failed') { put('ollama', { state: 'failed', error: pull.error }); return; }
      if (pull?.state === 'downloading') { lost = 0; put('ollama', { state: 'downloading', status: pull.status, model: pull.model, percent: pull.total ? Math.floor((pull.completed / pull.total) * 100) : undefined }); }
      else if (++lost > 15) { put('ollama', { state: 'failed', error: t('Ollama is here, but it has no model yet.') }); return; }
      await sleep(2000);
    }
  };

  const setup = async (mine: number) => {
    put('ollama', { state: 'starting' });
    try { await api('/local-ai/setup', { method: 'POST', data: {} }); } catch (error) { if (still(mine)) put('ollama', { state: 'failed', error: (error as Error).message }); return; }
    if (still(mine)) await followLocal(mine);
  };

  const pick = async (id: AiId) => {
    const { ai, job } = now.current;
    if (job?.state === 'ok' || job?.state === 'saving' || (ai === id && job?.state !== 'failed')) return;
    if (ai !== id) cancel();
    const mine = ++turn.current;
    put(id, { state: 'checking' });
    await load(); if (!still(mine)) return;
    if (ready(id)) await connect(id, mine);
    else if (id === 'openrouter') put(id, null);
    else if (id === 'ollama') await setup(mine);
    else await login(id, mine);
  };

  // A hidden sign-in that did not work can be done in a terminal, where everything it says can be read.
  const windowed = async () => {
    const id = now.current.ai as AiId, mine = ++turn.current;
    put(id, { state: 'starting' });
    const open = await startAi(id, ''); if (!still(mine)) return;
    if (!open) { put(id, { state: 'failed', error: t('The sign-in stopped.') }); return; }
    put(id, { state: 'signing-in', windowed: true });
    await follow(id, mine, false);
  };

  const sendCode = async (code: string) => {
    const mine = turn.current;
    try { const job = await api<Job>('/agents/login/code', { method: 'POST', data: { provider: now.current.ai, code } }); if (still(mine)) merge({ ...job, sendError: '' }); }
    catch (error) { if (still(mine)) merge({ codeSent: false, sendError: (error as Error).message }); }
  };

  const saveKey = async (key: string) => {
    const mine = ++turn.current;
    put('openrouter', { state: 'starting' });
    try { await api('/agents/openrouter-key', { method: 'POST', data: { key } }); } catch (error) { if (still(mine)) put('openrouter', { state: 'failed', error: (error as Error).message }); return; }
    await load();
    if (still(mine)) await connect('openrouter', mine);
  };

  // The model is chosen and coming: the desk is set to it now, and the first job waits until it is there.
  const comingModel = () => now.current.job?.state === 'downloading' && now.current.job.percent !== undefined && now.current.job.model ? { server: 'ollama', model: now.current.job.model } : null;
  const goOn = async () => { const model = comingModel(); if (model) await connect('ollama', ++turn.current, model); };

  // Leaving without a connected AI. A free one that is already downloading stays the person's choice.
  const leave = async () => {
    const model = comingModel();
    cancel();
    if (model) await putConfig({ ...snapConfig(), provider: 'claude', models: { ...snapConfig().models, claude: `local:${model.server}/${model.model}` } });
  };

  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  // A sign-in or a download left running (the page was loaded again) comes back with its row open. Nothing is started.
  useEffect(() => {
    if (!active) return;
    const mine = turn.current, free = () => still(mine) && !now.current.ai;
    void (async () => {
      const jobs: any[] = await Promise.all(SIGN_INS.map(id => api(`/agents/login?provider=${id}`).catch(() => null)));
      const at = jobs.findIndex(job => job && ['installing', 'signing-in'].includes(job.state));
      if (at >= 0 && free()) { put(SIGN_INS[at]!, jobs[at]); void follow(SIGN_INS[at]!, mine, true); }
      await load(false);
      if (at < 0 && setupOf(s.current)?.state === 'downloading' && free()) { put('ollama', { state: 'starting' }); void followLocal(mine); }
      await load();
    })();
  // Once for each visit of the step.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  return { ...shown, connected: shown.job?.state === 'ok' || shown.job?.state === 'saving', ready: (id: AiId) => Boolean(s.current.ai?.loaded) && ready(id), pick, cancel, leave, windowed, sendCode, saveKey, goOn };
}

type Ai = ReturnType<typeof useAi>;

function CodeBox({ ai, job }: { ai: Ai; job: Job }) {
  if (job.state !== 'signing-in' || !(job.codeAsked || job.url) || (job.codeSent && !job.codeError)) return null;
  const problem = job.sendError || job.codeProblem;
  const send = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const input = event.currentTarget.elements.namedItem('code') as HTMLInputElement, code = input.value.replace(/[\t\r\n]+/g, '').trim(); input.value = '';
    if (code) void ai.sendCode(code);
  };
  return <>
    {job.codeError ? <div className="wlq-error" role="alert"><b>{t('That code did not work')}</b><span>{t(CODE_FAILED)}</span></div> : problem ? <div className="wlq-error" role="alert"><b>{t('Paste the code again')}</b><span>{t(problem)}</span></div> : null}
    <form onSubmit={send}>
      <label className="wlq-label" htmlFor="wlq-code">{t('Paste the code here')}</label>
      <div className="wlq-field"><input id="wlq-code" name="code" autoComplete="off" autoCapitalize="off" spellCheck={false} maxLength={2000} required /><button type="submit" className="btn primary">{t('Send')}</button></div>
      <p className="wlq-hint">{t('If the browser page shows a code, copy it and paste it here.')}</p>
    </form>
  </>;
}

// The desk says in English how far the free AI is (src/local-ai.js).
function setupLine(status = '', model = '') {
  if (status === 'Checking this computer') return t('Checking this computer…');
  if (status === 'Installing Ollama (a few minutes)') return t('Installing Ollama (a few minutes)');
  if (status === 'Choosing a model for this computer') return t('Choosing a model for this computer');
  return model && status === `Downloading ${model}` ? t`Downloading ${model}` : t('Starting…');
}

function statusLine(job: Job | null, name: string) {
  if (!job || job.state === 'failed') return '';
  if (job.state === 'checking') return t('Checking this computer…');
  if (job.state === 'installing') return t`Getting ${name} ready on this computer. This can take a minute…`;
  if (job.state === 'downloading') return setupLine(job.status, job.model);
  if (job.state === 'saving') return t('Saving…');
  if (job.state === 'ok') return t('Ready to start');
  if (job.state === 'starting') return name === 'OpenRouter' ? t('Checking…') : t('Starting…');
  if (job.codeSent && !job.codeError) return t('Checking the code…');
  return job.windowed ? t('Finish in the terminal') : t('Waiting for you to sign in in your browser…');
}

function More({ ai, id, name }: { ai: Ai; id: AiId; name: string }) {
  const job = ai.job, failed = job?.state === 'failed';
  const saveKey = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const input = event.currentTarget.elements.namedItem('key') as HTMLInputElement, key = input.value.trim(); input.value = '';
    if (key) void ai.saveKey(key);
  };
  const again = () => void ai.pick(id);
  return (
    <div className="wlq-more">
      <p className="wlq-state">{statusLine(job, name)}</p>
      {failed ? <div className="wlq-error" role="alert"><b>{job.codeSent ? t('That code did not work') : t('That did not work')}</b><span>{job.codeSent ? t(CODE_FAILED) : t(job.error || 'The sign-in stopped.')}</span></div> : null}
      {id === 'openrouter' && !(job && ['checking', 'saving', 'ok'].includes(job.state)) ? <>
        <p className="wlq-hint">{t('Rex Desk checks the key with OpenRouter and keeps it encrypted on this computer. It is never shown in a chat.')}</p>
        <form onSubmit={saveKey}>
          <label className="wlq-label" htmlFor="wlq-key">{t('OpenRouter API key')}</label>
          <div className="wlq-field"><input id="wlq-key" type="password" name="key" autoComplete="off" spellCheck={false} required autoFocus /><button type="submit" className="btn primary" disabled={job?.state === 'starting'}>{t('Check and save')}</button></div>
        </form>
        <a href="https://openrouter.ai/settings/keys" target="_blank" rel="noopener">{t('Get a key on OpenRouter')}</a>
      </> : null}
      {job?.url && job.state === 'signing-in' ? <p className="wlq-hint">{t('Browser did not open?')} <a href={job.url} target="_blank" rel="noopener">{t('Open the sign-in page')}</a></p> : null}
      {id === 'claude' && job?.state === 'signing-in' ? <p className="wlq-hint">{t('If the page says Too soon, wait a few seconds and press Authorize again.')}</p> : null}
      {job ? <CodeBox ai={ai} job={job} /> : null}
      {job?.codeError && job.state === 'signing-in' ? <div className="wlq-actions"><button type="button" className="btn primary" onClick={() => { ai.cancel(); again(); }}>{t('Start again')}</button></div> : null}
      {id === 'ollama' && job && !failed && !['ok', 'saving'].includes(job.state) ? <>
        {job.percent === undefined ? null : <div className="wlq-progress"><span role="progressbar" aria-label={t('Download')} aria-valuemin={0} aria-valuemax={100} aria-valuenow={job.percent}><i style={{ transform: `scaleX(${job.percent / 100})` }} /></span><em>{job.percent}%</em></div>}
        <p className="wlq-hint">{t('Rex Desk installs Ollama, starts it and downloads a first model that fits this computer. It is free and private, but slower than the paid AIs.')}</p>
        {job.state === 'downloading' && job.percent !== undefined && job.model ? <div className="wlq-actions"><button type="button" className="btn primary" onClick={() => void ai.goOn()}>{t('Go to my desk, I start as soon as it is ready')}</button></div> : null}
      </> : null}
      {failed && id !== 'openrouter' ? <>
        <div className="wlq-actions">
          <button type="button" className="btn primary" onClick={again}>{job.codeSent ? t('Start again') : t('Try again')}</button>
          {SIGN_INS.includes(id) && !job.unsaved && terminalsHere() ? <button type="button" className="btn quiet" onClick={() => void ai.windowed()}>{t('Use a terminal instead')}</button> : null}
          {id === 'ollama' ? <a href="https://ollama.com/download" target="_blank" rel="noopener">{t('About Ollama')}</a> : null}
        </div>
        <p className="wlq-hint">{t('You can also pick another AI.')}</p>
      </> : null}
    </div>
  );
}

export function AiStep({ ai }: { ai: Ai }) {
  const list = useRef<HTMLDivElement>(null), state = ai.job?.state, picked = AIS.find(item => item.id === ai.ai);
  // A row that grows below the edge of a small window comes into view.
  useEffect(() => { if (ai.ai) list.current?.querySelector(`[data-ai="${ai.ai}"]`)?.scrollIntoView({ block: 'nearest' }); }, [ai.ai, state]);
  return (
    <div className="wlq-list" ref={list}>
      {/* One region that is always there, so a screen reader hears each change. */}
      <p className="wlq-sr" role="status">{picked && ai.job ? `${picked.name}: ${statusLine(ai.job, picked.name)}` : ''}</p>
      {AIS.map((item, index) => {
        const on = ai.ai === item.id;
        return (
          <motion.div key={item.id} data-ai={item.id} className={`wlq-ai${on ? ' on' : ''}${ai.ai && !on ? ' wlq-rest' : ''}`} custom={index} variants={RISE} initial="hidden" animate="shown">
            <button type="button" className="wlq-row" aria-expanded={on} disabled={ai.connected && !on} onClick={() => void ai.pick(item.id)}>
              <span className="wlq-mark"><AiLogo id={item.id} size={26} /></span>
              <b>{item.label}<small>{ai.ready(item.id) ? t('Ready on this computer') : item.plan}</small></b>
              {on && state === 'ok' ? <motion.span className="wlq-okay" initial={{ scale: 0 }} animate={{ scale: 1 }} transition={SPRING}><Tick /></motion.span>
                : on && state && state !== 'failed' ? <span className="wlq-spin" aria-hidden="true" /> : <Chevron />}
            </button>
            {on ? <More ai={ai} id={item.id} name={item.name} /> : null}
          </motion.div>
        );
      })}
    </div>
  );
}

export const Chevron = () => <svg className="wlq-chev" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6" /></svg>;
