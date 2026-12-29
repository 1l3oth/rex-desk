import { useSyncExternalStore } from 'react';
import { t } from './i18n';
import type { Snapshot } from './types';

// A chat in a window of its own. Keys match the notices: "main:", "run:<id>", "room:<id>".
// The desktop app opens a real window (desktop/src-tauri/src/main.rs, detach); a plain browser opens a pop-up window.
export const detachedHere = typeof location !== 'undefined' && new URLSearchParams(location.search).has('detached');
const shell = () => (window as unknown as { __REX_SHELL?: string }).__REX_SHELL || '';
const ask = (action: string) => { window.open(`https://rexdesk.window/${action}`, '_blank'); };
/** One of these, so no address to open. */
export const isOrder = (url: string) => { try { return /(?:^|\.)rexdesk\.window\.?$/.test(new URL(url, location.href).hostname); } catch { return false; } };
if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') for (const press of ['click', 'auxclick']) document.addEventListener(press, event => {
  const link = (event.target as Element | null)?.closest?.('a[href]'); if (link && isOrder(link.getAttribute('href') || '')) event.preventDefault();
}, true);

let keys = new Set<string>();
const listeners = new Set<() => void>();
const put = (next: Iterable<string>) => { keys = new Set(next); listeners.forEach(fn => fn()); };
export const detachedNow = () => keys;
const watch = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
export const useDetached = () => useSyncExternalStore(watch, detachedNow);
export const isDetached = (key: string) => keys.has(key);

export function chatKey(path: string, mainRun = '') {
  if (path === '/chat' || path === '/chat/') return 'main:';
  if (path === '/study') return 'study:';
  const run = /^\/chat\/([^/]+)$/.exec(path)?.[1];
  if (run) return run === mainRun ? 'main:' : `run:${decodeURIComponent(run)}`;
  const room = /^\/room\/([^/]+)$/.exec(path)?.[1];
  return room ? `room:${decodeURIComponent(room)}` : '';
}
export const mainRunOf = (snap?: Snapshot) => (snap?.runs || []).find(run => run.role === 'coordinator' && run.main)?.id || '';
export function chatName(snap: Snapshot | undefined, key: string) {
  const id = key.slice(key.indexOf(':') + 1);
  if (key === 'main:') return t('Rex Agent');
  if (key === 'study:') return t('Learn Rex Desk');
  if (key.startsWith('room:')) return (snap?.rooms || []).find(room => room.id === id)?.name || t('Meeting room');
  return (snap?.specialists || []).find(agent => agent.runId === id)?.name || (snap?.runs || []).find(run => run.id === id)?.title || t('Chat');
}
const pageOf = (key: string) => { const [type, id] = [key.slice(0, key.indexOf(':')), key.slice(key.indexOf(':') + 1)]; return type === 'main' ? '/chat' : type === 'study' ? '/study' : type === 'room' ? `/room/${encodeURIComponent(id)}` : `/chat/${encodeURIComponent(id)}`; };

const popups = new Map<string, Window>();
let polling = 0;
function pollPopups() {
  if (polling) return;
  polling = window.setInterval(() => {
    for (const [key, popup] of popups) if (popup.closed) popups.delete(key);
    if (popups.size !== keys.size || [...popups.keys()].some(key => !keys.has(key))) put(popups.keys());
    if (!popups.size) { clearInterval(polling); polling = 0; }
  }, 700);
}

// Opens the chat in its own window, or brings that window to the front when it is already open.
// extra: more of the query for the window, like the Learn window's saved size and place ("&x=..&y=..&w=..&h=..").
export function detach(key: string, extra = '') {
  if (!key || detachedHere) return false;
  if (shell()) { ask(`detach?key=${encodeURIComponent(key)}${extra}`); put([...keys, key]); return true; }
  const open = popups.get(key);
  if (open && !open.closed) { open.focus(); return true; }
  const popup = window.open(`/?embed=1&detached=1#${pageOf(key)}`, `rex-chat-${key.replace(/[^\w-]/g, '-')}`, 'popup,width=430,height=780');
  if (!popup) return false;
  popups.set(key, popup); put([...keys, key]); pollPopups();
  return true;
}
export function bringBack(key: string) {
  if (shell()) { ask(`undetach?key=${encodeURIComponent(key)}`); return; }
  popups.get(key)?.close();
}

// A chat in its own window has no list to go back with, so anything that would leave the chat (Needs you, another chat,
// settings, a task) opens in the main window instead, which comes to the front.
export const homePath = detachedHere ? decodeURIComponent(String(location.hash || '').replace(/^#/, '').split('?')[0]) || '/chat' : '';
export const leavesChat = (path: string) => detachedHere && path !== homePath && !(homePath === '/chat' && path === '/chat/');
const goChannel = () => (typeof BroadcastChannel === 'function' ? new BroadcastChannel('rex-desk-go') : null);
export function openInMain(path: string) {
  const opener = window.opener as Window | null;
  try { if (opener && !opener.closed) { opener.location.hash = `#${path}`; opener.focus(); return; } } catch { /* another origin: use the channel */ }
  const channel = goChannel(); channel?.postMessage({ go: path }); channel?.close();
  if (shell()) ask('main');
}
if (detachedHere && typeof document !== 'undefined' && typeof document.addEventListener === 'function') document.addEventListener('click', event => {
  const link = (event.target as Element | null)?.closest?.('a[href^="#/"]'); if (!link) return;
  const target = (link.getAttribute('href') || '').slice(1), path = decodeURIComponent(target.split('?')[0]);
  if (!leavesChat(path)) return;
  event.preventDefault(); event.stopPropagation(); openInMain(target);
}, true);
if (typeof window !== 'undefined' && !detachedHere && shell()) {
  const listen = goChannel();
  if (listen) listen.onmessage = event => { const path = event.data?.go; if (typeof path === 'string' && path.startsWith('/')) location.hash = `#${path}`; };
  (listen as unknown as { unref?: () => void } | null)?.unref?.();
}

if (typeof window !== 'undefined' && !detachedHere) {
  (window as unknown as { __rexDetached?: (list: string[]) => void }).__rexDetached = list => put(list);
  if (shell()) ask('detached');
}

// The detached window's own see-through level: only the focused window changes, never the others.
export const LEVELS = [100, 80, 60, 40, 20];
let solid = 100, lastSeeThrough = 60, frame = 0;
const solidListeners = new Set<() => void>();
const watchSolid = (fn: () => void) => { solidListeners.add(fn); return () => { solidListeners.delete(fn); }; };
export const useWindowSolid = () => useSyncExternalStore(watchSolid, () => solid);
export const seeThroughWorks = () => ['windows', 'macos'].includes(shell());
export function setWindowSolid(value: number) {
  solid = Math.max(20, Math.min(100, Math.round(Number(value) || 100)));
  if (solid < 100) lastSeeThrough = solid;
  solidListeners.forEach(fn => fn());
  if (frame || !seeThroughWorks()) return;
  frame = requestAnimationFrame(() => { frame = 0; ask(`solid?v=${solid}`); });
}
// Alt+1 to Alt+5 (Control on a Mac): 100, 80, 60, 40, 20 percent. Alt+` swaps fully solid and the last see-through level.
export function solidKey(event: KeyboardEvent, mac: boolean) {
  const held = mac ? event.ctrlKey && !event.metaKey && !event.altKey : event.altKey && !event.ctrlKey && !event.metaKey;
  if (!held || event.shiftKey) return false;
  const digit = /^Digit([1-5])$/.exec(event.code)?.[1];
  if (digit) { setWindowSolid(LEVELS[Number(digit) - 1]); return true; }
  if (event.code === 'Backquote') { setWindowSolid(solid < 100 ? 100 : lastSeeThrough); return true; }
  return false;
}
export const askWindow = ask;

// The side panel of a chat in its own window sits beside the chat: the window grows to the right by the panel's width
// and shrinks back on close. Only a window that really is wide enough shows them side by side; any other one slides the
// panel over the chat as a sheet with a dimmed edge, so the chat is never squeezed.
const SIDE_W = 360;
const CHAT_W = 375;
let sideOpen = false, widthBefore = 0, settle = 0, watching = false;
const resizeBy = (by: number) => { if (shell()) ask(`grow?w=${by}`); else window.resizeBy(by, 0); };
function placeSide() {
  clearTimeout(settle); settle = 0;
  const root = document.documentElement, beside = sideOpen && window.innerWidth >= CHAT_W + SIDE_W;
  root.classList.toggle('side-beside', beside); root.classList.toggle('side-sheet', sideOpen && !beside);
}
export function sideRoom(open: boolean) {
  if (!detachedHere) return;
  sideOpen = open;
  if (!watching) { watching = true; window.addEventListener('resize', () => { if (sideOpen) placeSide(); }); }
  if (!open) {
    const grown = Math.round(window.innerWidth - widthBefore);
    if (widthBefore && grown > 0) resizeBy(-Math.min(SIDE_W, grown));
    widthBefore = 0; placeSide(); return;
  }
  const left = (screen as Screen & { availLeft?: number }).availLeft || 0;
  if (left + screen.availWidth - (window.screenX + window.outerWidth) < SIDE_W) { placeSide(); return; }
  widthBefore = window.innerWidth;
  resizeBy(SIDE_W);
  // The resize places it; this is for a window that could not grow.
  settle = window.setTimeout(placeSide, 250);
}
