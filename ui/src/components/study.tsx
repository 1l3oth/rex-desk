import { useCallback, useEffect, useRef, useState } from 'react';
import { create } from 'zustand';
import { api, type ApiError } from '../lib/api';
import { language, t } from '../lib/i18n';
import { askWindow, bringBack, detach, detachedHere, isDetached, useDetached } from '../lib/detach';
import { dragOnMove } from '../lib/drag';
import { keepOnTopWorks, setKeepOnTop, useKeepOnTop } from '../lib/keep-on-top';
import { useUi } from '../lib/ui-store';
import { winButtons } from './chat/head';
import { NoteSlot } from './desk-note';

// Learn Rex Desk: the short courses on rexdesk.app, shown inside the app and already signed in. This desk asks the account
// server for a one-time code that lasts 60 seconds, so the address never holds a lasting key and every opening asks for a new one.
// In the desktop app it can also live in a window of its own beside the main one (desktop/src-tauri/src/main.rs, study_spot),
// so a new user reads a step there and does it in the app at the same time.
export const useStudy = create<{ open: boolean }>(() => ({ open: false }));

const KEY = 'study:';
const AT = 'rex-study-at', PLACE = 'rex-study-window', BACK = 'rex-study-back', TIP = 'rex-study-tip-seen', SIGN_IN = 'rex-study-sign-in';
const shell = () => (window as unknown as { __REX_SHELL?: string }).__REX_SHELL || '';
// The Learn window itself: the main page loaded at #/study in a window of its own.
export const studyWindowHere = detachedHere && typeof location !== 'undefined' && location.hash.split('?')[0] === '#/study';
const canPopOut = () => Boolean(shell()) && !detachedHere;
const read = (key: string) => { try { return localStorage.getItem(key) || ''; } catch { return ''; } };
const write = (key: string, value: string) => { try { localStorage.setItem(key, value); } catch { /* storage blocked: it holds until the app closes */ } };

const shut = () => useStudy.setState({ open: false });
// Every way in (account menu, More on phones): while Learn has its own window, that window comes to the front; never a second copy.
export function openStudy() {
  if (canPopOut() && isDetached(KEY)) { popOut(); return; }
  useStudy.setState({ open: true });
}
// Whether the guide has its own window now (the account menu says so beside Learn Rex Desk).
export const useStudyOut = () => useDetached().has(KEY) && canPopOut();
// The window closes and the guide shows inside the app again, on the same course.
export function bringStudyBack() {
  bringBack(KEY);
  useStudy.setState({ open: true });
}
const saidOut = () => useUi.getState().say(t('The guide is open in its own window'), false, { label: t('Bring it back'), run: bringStudyBack });
const settings = () => { location.hash = '#/settings?tab=backup'; };
function popOut() {
  write(TIP, '1');
  let extra = '';
  try {
    const place = JSON.parse(read(PLACE) || 'null') as { x: number; y: number; w: number; h: number } | null;
    if (place && [place.x, place.y, place.w, place.h].every(Number.isFinite)) extra = `&x=${Math.round(place.x)}&y=${Math.round(place.y)}&w=${Math.round(place.w)}&h=${Math.round(place.h)}`;
  } catch { /* a bad saved place: the window opens beside the main one */ }
  if (detach(KEY, extra)) { shut(); saidOut(); }
}

if (typeof window !== 'undefined' && !detachedHere) {
  // "Put back in the app" in the Learn window: it closes itself, and the main window shows Learn again.
  window.addEventListener('storage', event => {
    if (event.key === BACK && event.newValue) { useStudy.setState({ open: true }); window.focus(); }
    // "Sign in" in the Learn window: the sign-in lives in this window's Settings.
    if (event.key === SIGN_IN && event.newValue) { settings(); window.focus(); }
  });
}

export function Study() {
  const open = useStudy(state => state.open);
  return open ? <StudyView /> : null;
}

// The whole Learn window. It follows the app's theme and language when they change in the main window.
export function StudyWindow() {
  useEffect(() => {
    document.documentElement.classList.add('detached', 'study-window', `shell-${shell() || 'web'}`);
    document.title = `${t('Learn Rex Desk')} - ${t('Rex Desk')}`;
    const onStorage = (event: StorageEvent) => {
      if (event.key === 'rex-lang' && event.newValue) location.reload();
      if (event.key === 'rex-desk-theme' && event.newValue && ['light', 'dark', 'system'].includes(event.newValue)) useUi.getState().setTheme(event.newValue as 'light' | 'dark' | 'system');
    };
    window.addEventListener('storage', onStorage);
    // Its size and place, for the next time it opens (also after a restart). Checked each second: a page hears no "moved".
    let last = '';
    const keep = () => {
      if (document.visibilityState === 'hidden' || screenX < -10000) return; // minimized
      const now = JSON.stringify({ x: screenX, y: screenY, w: innerWidth, h: innerHeight });
      if (now !== last) { last = now; write(PLACE, now); }
    };
    const timer = window.setInterval(keep, 1000);
    window.addEventListener('resize', keep);
    return () => { window.removeEventListener('storage', onStorage); window.removeEventListener('resize', keep); clearInterval(timer); };
  }, []);
  return <StudyView own />;
}

function StudyView({ own = false }: { own?: boolean }) {
  const [src, setSrc] = useState(''), [ready, setReady] = useState(false), [error, setError] = useState(''), [signedOut, setSignedOut] = useState(false);
  const [tip, setTip] = useState(() => !own && canPopOut() && !read(TIP));
  const close = useRef<HTMLButtonElement>(null), asked = useRef(0);
  const load = useCallback(() => {
    const turn = ++asked.current;
    setSrc(''); setReady(false); setError(''); setSignedOut(false);
    if (typeof navigator !== 'undefined' && navigator.onLine === false) { setError(t('You are offline. The guide needs the internet; connect and try again.')); return; }
    const theme = document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
    // The course the person was on (the page tells us, below), so a new window or a theme change keeps their place.
    const at = read(AT);
    api<{ url: string }>('/study', { method: 'POST', data: { lang: language(), theme } })
      .then(answer => { if (turn === asked.current) setSrc(/^#[\w-]{1,80}$/.test(at) ? answer.url.split('#')[0] + at : answer.url); }, (problem: ApiError) => {
        if (turn !== asked.current) return;
        if (problem.status === 409) setSignedOut(true); else setError(problem.message || t('The guide did not load.'));
      });
  }, []);
  // The guide counts as loaded once the page says which course it shows (below). A page that never does (no connection,
  // the site down: the frame would hold the browser's own error page) says so, with Retry, instead of a blank or broken window.
  useEffect(() => {
    if (!src || ready) return;
    const late = window.setTimeout(() => setError(t('The guide did not load. Check your internet connection and try again.')), 20000);
    return () => clearTimeout(late);
  }, [src, ready]);
  useEffect(() => {
    load();
    const before = document.activeElement as HTMLElement | null;
    if (!own) close.current?.focus();
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); shut(); } };
    if (!own) document.addEventListener('keydown', onKey, true);
    // A theme change reloads the page in the new theme, with a fresh code.
    let theme = document.documentElement.dataset.theme;
    const look = new MutationObserver(() => { if (document.documentElement.dataset.theme !== theme) { theme = document.documentElement.dataset.theme; load(); } });
    look.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => { asked.current += 1; look.disconnect(); document.removeEventListener('keydown', onKey, true); if (!own) before?.focus?.(); };
  }, [load, own]);
  // The page says which course it shows ({ type: 'rex-study', at: '#slug' }); only the page this desk opened is heard.
  useEffect(() => {
    if (!src) return;
    const from = new URL(src).origin;
    const onMessage = (event: MessageEvent) => {
      const data = event.data as { type?: string; at?: unknown } | null;
      if (event.origin !== from || data?.type !== 'rex-study' || typeof data.at !== 'string') return;
      write(AT, /^#[\w-]{1,80}$/.test(data.at) ? data.at : '');
      setReady(true);
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [src]);
  const noTip = () => { write(TIP, '1'); setTip(false); };
  const signIn = () => { if (own) write(SIGN_IN, String(Date.now())); else { shut(); settings(); } };
  const bar = own ? <OwnBar /> : (<>
    <div data-feature="study" className="pv-bar"><b>{t('Learn Rex Desk')}</b><span className="spacer" />
      {canPopOut() ? <button type="button" className="btn small study-pop" onClick={popOut} title={t('Open the guide in its own window beside the app, so you can read a step and try it at the same time')}>{POP_ICON}<span>{t('Open beside the app')}</span></button> : null}
      <button ref={close} type="button" className="btn small" onClick={shut}>{t('Close')}</button></div>
    {tip ? <div className="study-tip" role="note"><span>{t('Tip: open the guide in its own window and keep it beside the app, so you can try each step as you read.')}</span>
      <button type="button" className="btn small primary" onClick={popOut}>{t('Open beside the app')}</button>
      <button type="button" className="btn small icon" onClick={noTip} aria-label={t('Close tip')} title={t('Close tip')}>&times;</button></div> : null}
  </>);
  return (
    <div className={`page-view pv study-view${own ? ' own' : ''}`} role={own ? 'main' : 'dialog'} aria-modal={own ? undefined : true} aria-label={t('Learn Rex Desk')}>
      {bar}
      <div className="study-body">
        {signedOut ? <div className="study-wait" role="alert"><p>{t('Sign in with your Rex Desk account to see the guide.')}</p><button type="button" className="btn small primary" onClick={signIn}>{t('Sign in')}</button></div>
          : error ? <div className="study-wait" role="alert"><p>{error}</p><button type="button" className="btn small" onClick={load}>{t('Retry')}</button></div>
          : ready ? null : <div className="study-wait" role="status"><span className="spin" aria-hidden="true" />{t('Loading the guide…')}</div>}
        {src && !error ? <iframe className={`study-frame${ready ? ' on' : ''}`} sandbox="allow-scripts allow-same-origin" referrerPolicy="no-referrer" src={src} title={t('Learn Rex Desk')} /> : null}
      </div>
    </div>
  );
}

const POP_ICON = <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="8" y="3" width="13" height="13" rx="2.5" /><path d="M16 16v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2h3" /></svg>;
const BACK_ICON = <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2.5" /><path d="M14 9l-4 4M10 9v4h4" /></svg>;
const PIN_ICON = <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 17v5" /><path d="M9 3h6l-.8 7 3.3 3.4V17h-11v-3.6L9.8 10Z" /></svg>;

// The Learn window's own title bar: it moves the window, and holds Keep on top, the way back into the app and, on Windows, the window buttons.
function OwnBar() {
  const top = useKeepOnTop();
  const putBack = () => { write(BACK, String(Date.now())); askWindow('close'); };
  return (
    <div className="pv-bar study-own-bar" onMouseDown={event => { if (shell() && !(event.target as Element).closest('button, a, input')) dragOnMove(event); }}
      onDoubleClick={event => { if (shell() && !(event.target as Element).closest('button')) askWindow('maximize'); }}>
      <b>{t('Learn Rex Desk')}</b><NoteSlot /><span className="spacer" />
      {keepOnTopWorks() ? <button type="button" className={`btn small icon study-top${top ? ' on' : ''}`} aria-pressed={top} onClick={() => setKeepOnTop(!top)} aria-label={t('Keep on top')} title={top ? t('Kept on top of other windows. Click to stop.') : t('Keep this window on top of other windows')}>{PIN_ICON}</button> : null}
      <button type="button" className="btn small study-back" onClick={putBack} aria-label={t('Put back in the app')} title={t('Close this window and show Learn inside the app again')}>{BACK_ICON}<span>{t('Put back in the app')}</span></button>
      {shell() === 'windows' ? winButtons(t('Close')) : null}
    </div>
  );
}
