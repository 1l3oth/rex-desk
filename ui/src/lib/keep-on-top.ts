import { useSyncExternalStore } from 'react';
import { askWindow, chatKey, detachedHere } from './detach';

// "Keep on top": this window stays above other apps. Saved per window on this computer: "window" is the main one, a chat's
// own window goes by the chat it was opened with, so the same chat opened again is pinned again.
const STORE = 'rex-keep-on-top';
export const keepOnTopWorks = () => ['windows', 'macos'].includes((window as unknown as { __REX_SHELL?: string }).__REX_SHELL || '');
const own = typeof location === 'undefined' || location.pathname === '/files' ? '' : detachedHere ? chatKey(location.hash.slice(1).split('?')[0]) : 'window';
const saved = (): string[] => {
  try { const list: unknown = JSON.parse(localStorage.getItem(STORE) || '[]'); return Array.isArray(list) ? list.filter(key => typeof key === 'string') : []; } catch { return []; }
};

let on = Boolean(own) && saved().includes(own);
const listeners = new Set<() => void>();
const watch = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
export const keptOnTop = () => on && keepOnTopWorks();
export const useKeepOnTop = () => useSyncExternalStore(watch, keptOnTop);
// A pinned chat window also shows Needs you (glass.css), so a question is never hidden behind it in the main window.
const mark = () => { if (typeof document !== 'undefined') document.documentElement.classList.toggle('kept-on-top', keptOnTop()); };

export function setKeepOnTop(next: boolean) {
  if (!own || !keepOnTopWorks()) return;
  on = next;
  const others = saved().filter(key => key !== own);
  try { localStorage.setItem(STORE, JSON.stringify(on ? [...others, own] : others)); } catch { /* storage blocked: it holds until the window closes */ }
  askWindow(`ontop?v=${on ? 1 : 0}`);
  mark();
  listeners.forEach(fn => fn());
}
if (typeof window !== 'undefined' && keptOnTop()) { askWindow('ontop?v=1'); mark(); }
