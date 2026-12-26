/* eslint-disable @typescript-eslint/no-explicit-any */
import { LanguagePick } from '../components/language-pick';
import { useEffect, useReducer, useRef, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { create } from 'zustand';
import { api } from '../lib/api';
import { t } from '../../../public/i18n.js';
import { askConfirm } from '../../../public/confirm.js';
import { SOCIAL } from '../../../public/social-icons.js';
import { useSnapshot } from '../lib/query';
import { useUi } from '../lib/ui-store';
import { takeWord } from '../features/signin/walk-in';
import { FirstRun, firstRunResume } from './firstrun';
import { TourAi, loadTourAi, putConfig, seedTourAi, snapConfig, type TourCtx } from './tour-ai';

// The classic setup tour, survey and folders list (public/chat-tour.js), same markup and classes.
type Open = '' | 'first' | 'connect' | 'tour';
const useTour = create<{ open: Open; finished: boolean; set: (open: Open, finished?: boolean) => void }>(set => ({
  open: '', finished: false, set: (open, finished) => set(state => ({ open, finished: finished ?? state.finished })),
}));
export const startTour = () => useTour.getState().set('tour');

const svg = (body: React.ReactNode, size = 18) => <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{body}</svg>;
const ROWS: [string, string, string, string][] = [
  ['data', t('Rex Desk data'), t('Chats, tasks, settings and saved keys.'), 'restart'],
  ['memory', t('AI memory'), t('What agents know about you and your projects. Every agent and every account on this computer reads it, so it stays in your home folder.'), 'fixed'],
  ['files', t('Files from agents'), t('Screenshots, recordings and files you attach.'), 'now'],
];
const ICONS: Record<string, React.ReactNode> = {
  data: svg(<><ellipse cx="12" cy="5.5" rx="7.5" ry="2.8" /><path d="M4.5 5.5v6.5c0 1.5 3.4 2.8 7.5 2.8s7.5-1.3 7.5-2.8V5.5" /><path d="M4.5 12v6.5c0 1.5 3.4 2.8 7.5 2.8s7.5-1.3 7.5-2.8V12" /></>),
  memory: svg(<><path d="M12 6.5c-1.6-1.3-4-2-7.5-2v13c3.5 0 5.9.7 7.5 2 1.6-1.3 4-2 7.5-2v-13c-3.5 0-5.9.7-7.5 2Z" /><path d="M12 6.5v13" /></>),
  files: svg(<><rect x="3.5" y="4.5" width="17" height="15" rx="2.5" /><circle cx="9" cy="10" r="1.7" /><path d="m20.5 16-4.5-4.5-8.5 8" /></>),
};
const FOLDER = svg(<><path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2.5h7a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2Z" /></>, 14);
const PathText = ({ value }: { value: string }) => <>{String(value || '').split(/(?<=[\\/])/).map((part, index) => <span key={index}>{part}<wbr /></span>)}</>;

const STEPS_TOUR = ['welcome', 'about', 'ai', 'folders', 'project', 'done'];
const STEPS_FIRST = ['welcome', 'about', 'connect'], STEPS_CONNECT = ['connect'];
const AGES = [['Under 18', t('Under 18')], ['18 to 24', t('18 to 24')], ['25 to 34', t('25 to 34')], ['35 to 44', t('35 to 44')], ['45 to 54', t('45 to 54')], ['55 or older', t('55 or older')], ['Prefer not to say', t('Prefer not to say')]];
const HEARD = ['tiktok', 'youtube', 'facebook', 'instagram', 'x', 'linkedin', 'reddit', 'github', 'telegram', 'discord', 'threads', 'friend', 'search', 'other'];
const OTHER_ICON: Record<string, React.ReactNode> = {
  friend: <><path d="M8 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2 20a6 6 0 0 1 12 0M16.5 11a3 3 0 1 0 0-6M18 20a5 5 0 0 0-3-4.6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></>,
  search: <><circle cx="10.5" cy="10.5" r="6.5" fill="none" stroke="currentColor" strokeWidth="2" /><path d="m20 20-4.8-4.8" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></>,
  other: <><circle cx="5" cy="12" r="1.8" fill="currentColor" /><circle cx="12" cy="12" r="1.8" fill="currentColor" /><circle cx="19" cy="12" r="1.8" fill="currentColor" /></>,
};
const HEARD_NAME: Record<string, string> = { friend: t('A friend or colleague'), search: t('A search engine'), other: t('Somewhere else') };
const PICTURES: Record<string, React.ReactNode> = {
  welcome: <><rect x="14" y="14" width="92" height="52" rx="8" className="tp-line" /><circle cx="38" cy="40" r="10" className="tp-fill" /><path d="M58 34h34M58 46h22" className="tp-line" /></>,
  ai: <><circle cx="40" cy="40" r="16" className="tp-fill" /><path d="M62 40h20M74 32l8 8-8 8" className="tp-line" /><rect x="86" y="26" width="22" height="28" rx="5" className="tp-line" /></>,
  folders: <><path d="M14 26a5 5 0 0 1 5-5h18l6 6h40a5 5 0 0 1 5 5v30a5 5 0 0 1-5 5H19a5 5 0 0 1-5-5z" className="tp-line" /><rect x="30" y="38" width="16" height="16" rx="3" className="tp-fill" /><rect x="52" y="38" width="16" height="16" rx="3" className="tp-line" /><rect x="74" y="38" width="16" height="16" rx="3" className="tp-line" /></>,
  project: <><rect x="18" y="16" width="84" height="48" rx="6" className="tp-line" /><path d="M32 32l-8 8 8 8M88 32l8 8-8 8M66 28l-12 24" className="tp-line" /></>,
  done: <><circle cx="60" cy="40" r="24" className="tp-fill" /><path d="M48 40l8 8 16-16" className="tp-check" /></>,
};

type Survey = { age: string; heard: string[]; other: string };
const answered = (survey: Survey) => Boolean(survey.age || survey.heard.length);
const LINKEDIN = <><rect x="1" y="1" width="22" height="22" rx="4" fill="#0A66C2" /><text x="12" y="17" textAnchor="middle" fontFamily="Arial,Helvetica,sans-serif" fontWeight="700" fontSize="13" fill="#fff">in</text></>;
const HeardIcon = ({ id }: { id: string }) => { const brand = (SOCIAL as unknown as Record<string, { path?: string; color: string } | undefined>)[id]; return <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">{id === 'linkedin' ? LINKEDIN : brand?.path ? <path d={brand.path} fill={brand.color} /> : OTHER_ICON[id]}</svg>; };

function About({ survey, change }: { survey: Survey; change: (next: Survey) => void }) {
  const other = useRef<HTMLInputElement>(null);
  const toggle = (id: string, on: boolean) => {
    change({ ...survey, heard: on ? [...survey.heard, id] : survey.heard.filter(item => item !== id) });
    if (id === 'other' && on) setTimeout(() => other.current?.focus());
  };
  return <>
    <h2>{t`A little about you`}</h2><p>{t`Two quick questions so we can make Rex Desk better for people like you. Skip them if you like.`}</p>
    <fieldset className="tour-q"><legend>{t`Your age`}</legend><div className="tour-chips">{AGES.map(([age, shown]) => <label key={age} className="tour-chip"><input type="radio" name="tour-age" value={age} checked={survey.age === age} onChange={() => change({ ...survey, age })} /><span>{shown}</span></label>)}</div></fieldset>
    <fieldset className="tour-q"><legend>{t`Where did you hear about Rex Desk? Pick any that apply.`}</legend>
      <div className="tour-chips tour-heard">{HEARD.map(id => <label key={id} className="tour-chip"><input type="checkbox" name="tour-heard" value={id} checked={survey.heard.includes(id)} onChange={event => toggle(id, event.target.checked)} /><HeardIcon id={id} /><span>{(SOCIAL as any)[id]?.name || HEARD_NAME[id]}</span></label>)}</div>
      <input ref={other} className="tour-other" data-tour-other maxLength={120} placeholder={t`Where? (optional)`} value={survey.other} onChange={event => change({ ...survey, other: event.target.value })} hidden={!survey.heard.includes('other')} aria-label={t`Where you heard about Rex Desk`} />
    </fieldset>
  </>;
}

function Folders({ c }: { c: TourCtx }) {
  const folders = c.s.folders;
  if (!folders) return <p className="muted">{t`Finding your folders…`}</p>;
  if (folders.error) return <p className="error-text">{folders.error}</p>;
  const pending: Record<string, string> = { data: folders.dataPending, memory: folders.memoryPending };
  const open = (kind: string) => c.run(() => api('/folders/open', { method: 'POST', data: { kind } }));
  const move = (kind: string, label: string) => c.run(async () => {
    const picked: any = await api('/folders/pick', { method: 'POST', data: {} }).catch(() => null);
    if (!picked?.path) return;
    if (kind === 'files') { c.s.folders = await api('/folders/files', { method: 'POST', data: { to: picked.path } }); c.say(t`${label} moved to ${c.s.folders.files}.`); c.draw(); return; }
    const note = kind === 'memory' ? ' Agents start their next chat fresh, with a summary of the old one.' : '';
    if (!await askConfirm(t`Move ${label.toLowerCase()} to ${picked.path}?\n\nRex Desk restarts, copies everything there, and opens again in a few seconds. The old folder stays as a backup you can delete later.${note}`)) return;
    await api('/folders/move', { method: 'POST', data: { kind, to: picked.path, restart: true } });
    c.s.moving = true; c.draw();
    await new Promise(resolve => setTimeout(resolve, 3000));
    for (let i = 0; i < 120; i++) { try { if ((await fetch('/api/folders', { cache: 'no-store' })).status < 500) break; } catch { /* still restarting */ } await new Promise(resolve => setTimeout(resolve, 1000)); }
    location.reload();
  });
  return <div className="st-folders">{ROWS.map(([kind, label, help, when]) => (
    <div key={kind} className="st-folder"><span className={`st-folder-icon st-folder-${kind}`}>{ICONS[kind]}</span>
      <div className="st-folder-text"><b>{label}</b><small>{help}</small><span className="st-folder-path" title={folders[kind]}><span>{FOLDER}</span><code><PathText value={folders[kind]} /></code></span>
        {pending[kind] ? <small className="st-folder-note">{t`Moves to ${pending[kind]} when Rex Desk restarts.`}</small> : null}
        {kind === 'data' && folders.dataFailed ? <small className="error-text">{t`The last move did not happen: ${folders.dataFailed}`}</small> : null}
        {kind === 'files' && folders.filesInData ? <small className="st-folder-note">{t`Kept with your Rex Desk data, so they are backed up with it.`}</small> : null}</div>
      <div className="st-folder-actions"><button type="button" className="btn small quiet" onClick={() => open(kind)}>{t`Open`}</button>{when === 'fixed' ? null : <button type="button" className="btn small" onClick={() => move(kind, label)} title={t`Copies everything to a folder you pick, then uses it. The old folder stays as a backup.`}>{t`Move…`}</button>}</div>
    </div>))}</div>;
}

function Tour({ open }: { open: Exclude<Open, ''> }) {
  const firstRun = open !== 'tour', STEPS = open === 'connect' ? STEPS_CONNECT : firstRun ? STEPS_FIRST : STEPS_TOUR;
  const say = useUi(state => state.say);
  const go = useNavigate();
  const [, redraw] = useReducer((count: number) => count + 1, 0);
  const live = useRef(true);
  const s = useRef<any>({ step: 0, survey: { age: '', heard: [], other: '' } }).current;
  const nameBox = useRef<HTMLInputElement>(null), repoBox = useRef<HTMLInputElement>(null), nextButton = useRef<HTMLButtonElement>(null);
  const [adding, setAdding] = useState(false), named = Boolean(useSnapshot().data?.person);
  const step = STEPS[s.step];
  const finish = async () => {
    live.current = false; useTour.getState().set('', true);
    try { await putConfig({ ...snapConfig(), tourDismissed: true }); } catch (error) { say((error as Error).message, true); }
  };
  const c: TourCtx = {
    s, draw: () => { if (live.current) redraw(); }, alive: () => live.current, say,
    run: work => { void work().catch(error => say((error as Error).message, true)); },
    finish: async () => { await finish(); void go({ to: '/chat' }); },
    openSettings: () => { void go({ to: '/$section', params: { section: 'settings' } }); },
  };
  useEffect(() => {
    live.current = true;
    void api('/folders').catch(error => ({ error: (error as Error).message })).then(folders => { s.folders = folders; c.draw(); });
    nextButton.current?.focus();
    if (open === 'connect') { seedTourAi(s); c.draw(); void loadTourAi(s).then(c.draw, () => {}); }
    if (firstRun) void firstRunResume(c, () => { s.step = STEPS.indexOf('connect'); }).catch(() => {});
    return () => { live.current = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const repositories = snapConfig().repositories || [];
  const next = () => c.run(async () => {
    if (step === 'welcome') {
      const name = nameBox.current?.value.trim();
      if (name && name !== snapConfig().name) await putConfig({ ...snapConfig(), name });
    }
    if (step === 'about') void api(...(answered(s.survey) ? ['/survey', { method: 'POST', data: s.survey }] : ['/survey/skip', { method: 'POST', data: {} }]) as [string, any]).catch(() => {});
    if (step === 'done') { await finish(); return; }
    s.step += 1; if (['ai', 'connect'].includes(STEPS[s.step])) seedTourAi(s); c.draw();
    if (['ai', 'connect'].includes(STEPS[s.step])) void loadTourAi(s).then(() => { if (['ai', 'connect'].includes(STEPS[s.step])) c.draw(); });
  });
  const browse = () => c.run(async () => { const picked: any = await api('/repositories/pick', { method: 'POST', data: {} }).catch(() => null); if (picked?.path && repoBox.current) repoBox.current.value = picked.path; });
  const add = () => c.run(async () => {
    let folder = repoBox.current?.value.trim() || '';
    if (!folder) { say(t('Type or browse to a project folder first.'), true); return; }
    setAdding(true);
    try {
      if ((!/[\\:]/.test(folder) && /^[\w.-]+\/[\w.-]+$/.test(folder)) || /^https:\/\/github\.com\//.test(folder)) folder = (await api<any>('/repositories/clone', { method: 'POST', data: { repository: folder } })).path;
      const found: any = await api('/repositories/inspect', { method: 'POST', data: { path: folder } }), config = snapConfig();
      if (!(config.repositories || []).some((repo: any) => repo.path.toLowerCase() === found.path.toLowerCase())) await putConfig({ ...config, repositories: [...(config.repositories || []), { name: found.name, path: found.path, baseBranch: found.preferredBranch || 'develop', targetBranch: found.preferredBranch || 'develop' }] });
      say(t`Added ${found.name}.`);
    } finally { setAdding(false); }
  });

  if (s.moving) return <div className="dialog-back tour-wait"><div className="tour-card"><h2>{t`Moving your folder`}</h2><p>{t`Rex Desk is restarting. This page opens again by itself.`}</p></div></div>;
  const connecting = step === 'connect', locked = connecting && s.fr?.step === 'done';
  const body: Record<string, () => React.ReactNode> = {
    welcome: () => <>
      <h2>{t`Welcome to Rex Desk`}</h2><p>{t`An agent is an AI teammate you hand a project to: it reads your code, does the work, and you chat with it like a colleague. A few short steps get you ready.`}</p>
      <div className="tour-lang"><LanguagePick label={t('Language')} /></div>
      {named ? null : <label className="st-field"><span>{t`What should agents call you?`}</span><input ref={nameBox} data-tour-name defaultValue="" placeholder={snapConfig().name || t('Your name')} maxLength={60} /></label>}
    </>,
    about: () => <About survey={s.survey} change={next => { s.survey = next; c.draw(); }} />,
    ai: () => <TourAi c={c} />,
    connect: () => <FirstRun c={c} />,
    folders: () => <><h2>{t`Where things are kept`}</h2><p>{t`These are good places to start. You can change any of them now, or later in Settings, Folders.`}</p><Folders c={c} /></>,
    project: () => <>
      <h2>{t`Add your first project`}</h2><p>{t`Pick the folder of some code you work on, or type owner/name to bring it from GitHub. Rex Desk never changes your own copy: agents work in their own.`}</p>
      <div className="st-add"><input ref={repoBox} placeholder={t`A folder, or owner/name on GitHub`} spellCheck={false} aria-label={t`Project folder or GitHub project`} onKeyDown={event => { if (event.key === 'Enter') add(); }} /><button type="button" className="btn small" onClick={browse}>{t`Browse…`}</button><button type="button" className="btn small primary" disabled={adding} onClick={add}>{adding ? t('Adding…') : t`Add`}</button></div>
      {repositories.length ? <p className="tour-ok">Added: {repositories.map((repo: any, index: number) => <span key={repo.path}>{index ? ', ' : ''}<b>{repo.name}</b></span>)}</p> : <p className="muted">{t`You can skip this and ask Rex Agent to add one later.`}</p>}
    </>,
    done: () => <><h2>{t`You are ready`}</h2><p>{t`Talk to ${'\u0000'} first. Tell it what you work on, and it sets up an agent for each project.`.split('\u0000').map((part: string, index: number) => index ? <span key={index}><b>{t`Rex Agent`}</b>{part}</span> : part)}</p><p className="muted">{t`Phone and other computers: Settings, Devices and phone. This tour is in Settings, General.`}</p></>,
  };
  const back = () => { s.step = Math.max(0, s.step - 1); c.draw(); };
  const left = s.step && step !== 'done' ? (locked ? null : <button type="button" className="btn quiet" onClick={back}>{t`Back`}</button>) : firstRun ? null : <button type="button" className="btn quiet" onClick={() => c.run(finish)}>{t`Skip the tour`}</button>;
  return (
    <div className="dialog-back tour-back">
      <div className={`tour-card${connecting ? ' tour-connect' : ''}`} role="dialog" aria-modal="true" aria-label={t`Set up Rex Desk`}>
        <div className="tour-dots">{STEPS.map((id, index) => <span key={id} className={index === s.step ? 'on' : index < s.step ? 'done' : ''} />)}</div>
        {connecting ? null : <svg className="tour-pic" viewBox="0 0 120 80" aria-hidden="true">{PICTURES[step] || null}</svg>}
        <div className="tour-body">{body[step]()}</div>
        <div className="tour-foot">{left}<span className="spacer" />{connecting ? null : <button ref={nextButton} type="button" className="btn primary" onClick={next}>{step === 'done' ? t('Start') : step === 'project' && !repositories.length ? t('Skip for now') : t('Next')}</button>}</div>
      </div>
    </div>
  );
}

function SurveyPopup({ round, close }: { round: number; close: () => void }) {
  const say = useUi(state => state.say);
  const [survey, setSurvey] = useState<Survey>({ age: '', heard: [], other: '' });
  const [sending, setSending] = useState(false);
  const reply = async (send: boolean) => {
    try {
      if (send) { setSending(true); await api('/survey', { method: 'POST', data: { ...survey, round } }); say(t`Thank you.`); }
      else await api('/survey/skip', { method: 'POST', data: { round } });
      close();
    } catch (error) { setSending(false); say((error as Error).message, true); }
  };
  return (
    <div className="dialog-back survey-back">
      <div className="tour-card survey-card" role="dialog" aria-modal="true" aria-label={t`A little about you`}>
        <div className="tour-body"><About survey={survey} change={setSurvey} /></div>
        <div className="tour-foot"><span className="spacer" /><button type="button" className="btn quiet" onClick={() => void reply(false)}>{t`Skip`}</button><button type="button" className="btn primary" disabled={sending || !answered(survey)} onClick={() => void reply(true)}>{t`Send`}</button></div>
      </div>
    </div>
  );
}

// Opens the first-run tour for a new desk, the tour from the account menu, and the survey when the server asks for it.
export function TourGate() {
  const { data } = useSnapshot();
  const snap = data as any;
  const { open, finished, set } = useTour();
  const [survey, setSurvey] = useState<number | null>(null);
  const asked = useRef<unknown>(null), looks = useRef(false);
  const embed = document.documentElement.classList.contains('embed');
  const config = snap?.config;
  useEffect(() => {
    if (!config || snap.devSkipSetup || snap.lockFirst || open || finished || config.tourDismissed || (config.repositories || []).length) return;
    // Someone who comes from the first visit gave their name there and said what comes next.
    const word = takeWord(); if (word !== 'look') return set(word === 'connect' ? 'connect' : 'first');
    looks.current = true; set('', true); void putConfig({ ...config, tourDismissed: true }).catch(() => {});
  }, [config, snap?.devSkipSetup, snap?.lockFirst, open, finished, set]);
  useEffect(() => {
    const stamp = snap?.surveyStamp;
    // Someone who wants to look around first is asked at the next start.
    if (stamp === undefined || stamp === asked.current || snap.devSkipSetup || snap.lockFirst || open || embed || looks.current) return;
    asked.current = stamp;
    void api<any>('/survey/status').catch(() => null).then(found => { if (found?.needed && !useTour.getState().open) setSurvey(found.round); });
  }, [snap?.surveyStamp, snap?.devSkipSetup, snap?.lockFirst, open, embed]);
  if (snap?.devSkipSetup) return <div className="dev-skip-note">{t('Setup skipped (dev)')}</div>;
  if (open) return <Tour key={open} open={open} />;
  if (survey !== null) return <SurveyPopup round={survey} close={() => setSurvey(null)} />;
  return null;
}
