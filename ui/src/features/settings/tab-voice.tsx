/* eslint-disable @typescript-eslint/no-explicit-any */
import { useEffect, useRef } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { t } from '../../lib/i18n';
import { queryClient } from '../../lib/query';
import { chosenVoice, setSpeechEngine, voicesFor } from '../../../../public/chat-speak.js';
import { api, fire, put, refresh, toast, useSettings, useSt } from './ctx';
import { Check, Field, Panel } from './bits';

const ASKS: Record<string, () => string> = { quit_app: () => t('Close an app'), hibernate: () => t('Hibernate'), shutdown: () => t('Shut down'), restart: () => t('Restart'), sign_out: () => t('Sign out'), stop_program: () => t('Stop a program'), empty_trash: () => t('Empty the Recycle Bin') };
const LANGS = (): [string, string][] => [['en', t('English')], ['km', t('Khmer')], ['ko', t('Korean')]];
// Two caches with one writer each: the engine settings come only from a voice save or the newest engine answer, the voice lists only from the list answer.
const SPEAK_CACHE = 'rex-desk-speak-cache', VOICE_LIST_CACHE = 'rex-desk-voice-list-cache';
const readCache = (key: string) => { try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch { return null; } };
const keep = (key: string, value: unknown) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private window */ } };
const cachedLists = () => { const lists = readCache(VOICE_LIST_CACHE); if (lists) return lists; const old = readCache(SPEAK_CACHE)?.neural; if (old) keep(VOICE_LIST_CACHE, old); return old || undefined; };

const tts = { saves: 0, open: 0, loads: 0, best: null as null | { n: number; status: any }, shown: 0 };
const show = (status: any) => { keep(SPEAK_CACHE, { tts: status }); setSpeechEngine(status); queryClient.setQueryData(['speak-engine'], status); };
// Once no save is out, the newest save that worked is shown; a failed save never hides an earlier good one.
async function saveTts(request: () => Promise<any>) {
  const mine = ++tts.saves; tts.open++;
  let failed: unknown = null;
  try { const status = await request(); if (mine > (tts.best?.n || 0)) tts.best = { n: mine, status }; } catch (error) { failed = error; } finally { tts.open--; }
  if (!tts.open && tts.best && tts.best.n > tts.shown) { tts.shown = tts.best.n; show(tts.best.status); }
  if (failed) throw failed;
}
// A load counts only when no save was out or started since and it is the newest: an older answer may predate a save.
async function loadTts() {
  const mine = ++tts.loads, savesAtStart = tts.saves, openAtStart = tts.open;
  const status = await api<any>('/speak/engine');
  if (mine !== tts.loads || openAtStart || savesAtStart !== tts.saves || tts.open) return queryClient.getQueryData(['speak-engine']) ?? null;
  keep(SPEAK_CACHE, { tts: status }); setSpeechEngine(status); return status;
}

function useSpeech() {
  const ttsQuery = useQuery({ queryKey: ['speak-engine'], queryFn: loadTts, initialData: () => readCache(SPEAK_CACHE)?.tts, initialDataUpdatedAt: 0, staleTime: 0 });
  const neural = useQuery({ queryKey: ['speak-voices'], queryFn: async () => { const lists = await api<any>('/speak/voices'); keep(VOICE_LIST_CACHE, lists); return lists; }, initialData: cachedLists, initialDataUpdatedAt: 0, staleTime: 0 });
  const local = useQuery({ queryKey: ['browser-voices'], enabled: 'speechSynthesis' in window, queryFn: async () => Object.fromEntries(await Promise.all(['en', 'ko', 'km'].map(async lang => [lang, (await voicesFor(lang)).map((voice: any) => ({ name: voice.name }))]))) });
  const testing = useSettings(state => state.extra.ttsTesting);
  const status = ttsQuery.data || { engine: 'standard' }, fish = status.engine === 'fish';
  const keyRef = useRef<HTMLInputElement>(null);
  const change = (name: string) => (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => { void saveTts(() => api('/speak/engine', { method: 'POST', data: { [name]: event.target.value } })).then(() => toast(t('Saved.')), (error: Error) => toast(error.message, true)); };
  const fishKey = (key: string) => saveTts(() => api('/speak/fish-key', { method: 'POST', data: { key } })).then(() => toast(key ? t('Fish Audio key saved.') : t('Fish Audio key removed.')), (error: Error) => toast(error.message, true));
  const test = async () => {
    put({ ttsTesting: true });
    try {
      const response = await fetch('/api/speak', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-rex-desk': '1' }, body: JSON.stringify({ text: 'Hi, this is how I will sound when we talk in Voice mode.', lang: 'en' }) });
      if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || t('The voice service did not answer.'));
      const audio = new Audio(URL.createObjectURL(await response.blob())); await audio.play().catch(() => {});
      await new Promise(resolve => { audio.onended = resolve; audio.onerror = resolve; setTimeout(resolve, 15000); });
      await queryClient.refetchQueries({ queryKey: ['speak-engine'] });
    } catch (error) { toast((error as Error).message, true); }
    put({ ttsTesting: false });
  };
  const pickVoice = (lang: string) => (event: React.ChangeEvent<HTMLSelectElement>) => { try { if (event.target.value) localStorage.setItem(`rex-desk-voice-${lang}`, event.target.value); else localStorage.removeItem(`rex-desk-voice-${lang}`); } catch { /* private window */ } toast(t('Reading voice saved.')); };
  const select = (name: string, options: [string, string][], current: unknown) => <select data-st-tts={name} defaultValue={String(current)} onChange={change(name)}>{options.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>;
  const money = t`The free model costs nothing (Fish Audio's fair use). The best model costs about ${'$' + (status.paidCostPerMinute || 0.02).toFixed(2)} for each minute of speech.`;
  const keyRow = status.hasKey
    ? <p className="muted">{status.keyFrom === 'rex-desk' ? t('Your Fish Audio key is kept locked on this computer.') : t('Your Fish Audio key comes from the FISH_AUDIO_API_KEY setting this computer started Rex Desk with.')} {status.keyFrom === 'rex-desk' ? <button type="button" className="btn small" onClick={() => void fishKey('')}>{t('Remove key')}</button> : null}</p>
    : <div className="st-field"><span>{t('Add your Fish Audio key')}</span><div className="st-row"><input ref={keyRef} type="password" data-st-fish-key autoComplete="off" spellCheck={false} placeholder={t('Paste your key')} /><button type="button" className="btn small primary" onClick={() => void fishKey(keyRef.current?.value || '')}>{t('Add key')}</button></div><small>{t('Make a key at')} <a href="https://fish.audio/app/api-keys" target="_blank" rel="noopener">fish.audio/app/api-keys</a>. {t('It is kept locked on this computer and sent only to Fish Audio. Without a key, your usual voice stays.')}</small></div>;
  const stamp = JSON.stringify(status);
  return <>
    <h3>{t('Spoken replies')}</h3>
    <Field key={`e${stamp}`} label={t('Voice engine')} help={t('Fish Audio says English only. Korean and Khmer keep the natural voices. If there is no key, or Fish Audio cannot answer, your usual voice says it, so Voice mode never goes silent.')}>{select('engine', [['standard', t('Natural voices (Microsoft, free)')], ['fish', t('Fish Audio (online)')]], status.engine)}</Field>
    {fish ? <>
      {keyRow}
      <Field key={`v${stamp}`} label={t('Voice')}>{select('voice', status.voices || [], status.voice)}</Field>
      <Field key={`s${stamp}`} label={t`Speed ${Number(status.speed || 1).toFixed(2)}x`}><input type="range" data-st-tts="speed" min="0.7" max="1.5" step="0.05" defaultValue={status.speed} onChange={change('speed')} /></Field>
      <Field key={`m${stamp}`} label={t('Model')} help={t("Both are Fish Audio's newest generation.")}>{select('model', [['s2.1-pro-free', t('Free model')], ['s2.1-pro', t('Best model (paid)')]], status.model)}</Field>
      <Field key={`d${stamp}`} label={t('Daily limit (minutes of speech)')} help={t('After this your usual voice says the rest of the day, so the cost stays small.')}><input type="number" data-st-tts="dailyMinutes" min="1" max="600" step="1" defaultValue={status.dailyMinutes} onChange={change('dailyMinutes')} /></Field>
      <p className="muted"><b>{t('Cost')}</b>: {money} {t`Today: ${status.usedMinutesToday} min. This month: ${status.usedMinutesMonth} min.`}</p>
      {status.problem || status.holding ? <p className="error-text" role="alert">{status.holding || status.problem} {t('Your usual voice is used meanwhile.')}</p> : null}
      <div className="st-actions"><button type="button" className="btn small" disabled={!status.hasKey || testing} onClick={() => void test()}>{testing ? t('Playing…') : t('Try this voice')}</button></div>
    </> : null}
    {(['en', 'ko', 'km'] as const).map(lang => (
      <Field key={`${lang}${(neural.data?.[lang] || []).length}:${(local.data?.[lang] || []).length}`} label={t`Reading voice, ${{ en: t('English'), ko: t('Korean'), km: t('Khmer') }[lang]}`} help={lang === 'en' ? t("For the speaker button on agent messages. Natural voices are Microsoft's Edge voices (the same studybook uses): the text is sent to Microsoft to be read. This computer's voices stay on this computer.") : ''}>
        <select data-st-voice={lang} defaultValue={chosenVoice(lang)} onChange={pickVoice(lang)}><option value="">{t('Natural voice (recommended)')}</option><optgroup label={t('Natural voices')}>{(neural.data?.[lang] || []).map(([id, label]: [string, string]) => <option key={id} value={id}>{label}</option>)}</optgroup>{(local.data?.[lang] || []).length ? <optgroup label={t("This computer's voices")}>{local.data![lang].map((voice: any) => <option key={voice.name} value={voice.name}>{voice.name}</option>)}</optgroup> : null}</select>
      </Field>
    ))}
  </>;
}

function VoiceRow() {
  const client = useQueryClient();
  const engines = useQuery({ queryKey: ['voice-engines'], queryFn: () => api<any>('/voice/engines'), refetchInterval: query => (query.state.data as any)?.local?.installing ? 2000 : false });
  const was = useRef(false);
  const info = engines.data, local = info?.local || {}, p = local.progress;
  useEffect(() => { if (was.current && !local.installing && info?.available?.local) toast(t('Voice on this computer is installed.')); was.current = Boolean(local.installing); }, [local.installing, info?.available?.local]);
  const install = async (event: React.MouseEvent<HTMLButtonElement>) => {
    event.currentTarget.disabled = true;
    try { const next = await api('/voice/install', { method: 'POST', data: {} }); client.setQueryData(['voice-engines'], (old: any) => ({ ...(old || {}), local: next })); }
    catch (error) { toast((error as Error).message, true); }
  };
  const value = !info ? <span className="muted">{t('Checking…')}</span>
    : local.supported === false ? <span className="muted">{t('Not available on this computer.')}</span>
      : info.available?.local ? <span>{t('Installed')}</span>
        : local.installing ? <span className="muted">{!p ? t('Downloading… You can keep working.') : p.sizeMB ? t`Downloading ${p.index} of ${p.total}: ${Math.round(p.receivedMB)} of ${Math.round(p.sizeMB)} MB… You can keep working.` : t`Downloading ${p.index} of ${p.total}… You can keep working.`}</span>
          : <button type="button" className="btn small" data-st-voice-install onClick={event => void install(event)}>{t`Install (${local.downloadMB || 1900} MB download)`}</button>;
  const failed = info && !info.available?.local && !local.installing && local.error ? <span className="error-text">{t`Install failed: ${local.error}. `}</span> : null;
  return <div className="st-field st-voice"><span>{t('Voice on this computer')}</span><div className="st-voice-ctl">{value}</div><small>{failed}{t('Free and offline, Khmer included. Turns what you say into words for the mic and Voice mode.')}</small></div>;
}

export default function Voice() {
  const { config, close } = useSt();
  const control = config().control || {};
  const allowOff = async (action: string) => { try { const c = config(), now = c.control || {}; await api('/config', { method: 'PUT', data: { ...c, control: { ...now, allow: (now.allow || []).filter((item: string) => item !== action) } } }); await refresh(); } catch (error) { toast((error as Error).message, true); } };
  const speech = useSpeech();
  return (
    <Panel>
      <h2>{t('Voice and control')}</h2>
      <Check name="control.enabled" on={control.enabled !== false} label={t('Voice and control')} help={control.enabled === false ? t('Off. Voice typing, spoken replies and computer control are off.') : ''} />
      <h3>{t('Controlling this computer')}</h3>
      <Check name="control.confirm" on={control.confirm !== false} label={t('Ask me before shutting down, restarting, signing out, closing apps or emptying the Recycle Bin')} />
      <Check name="control.agents" on={Boolean(control.agents)} label={t('Let agents control this computer too')} />
      {(control.allow || []).length ? <div className="st-field"><span>{t('Done without asking')}</span><div className="st-chips">{control.allow.map((action: string) => <span className="st-chip" key={action}>{ASKS[action]?.() || action.replaceAll('_', ' ')}<button type="button" className="ag-x" aria-label={t('Ask again before this')} onClick={() => void allowOff(action)}>×</button></span>)}</div><small>{t('Press × to be asked again before it.')}</small></div> : null}
      <Field label={t('Voice language')}><select name="control.language" defaultValue={control.language || 'en'}>{LANGS().map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></Field>
      <VoiceRow />
      <details className="st-adv st-adv-top"><summary>{t('Advanced')}</summary><div className="st-adv-body"><Panel>
        {speech}
        <div className="st-actions"><button type="button" className="btn" onClick={() => { close(); fire('st-voice'); }}>{t('Voice engine and compare')}</button></div>
      </Panel></div></details>
    </Panel>
  );
}
