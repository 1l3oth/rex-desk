import { useEffect } from 'react';
import { create } from 'zustand';
import { nav } from './open';
import { detachedHere, sideRoom } from '../lib/detach';

// The two pane toggles of the classic look (public/chat-glass.js): the list on the left (Ctrl+B) and the side panel
// on the right (Ctrl+.). Same saved keys and the same root classes, so the classic styles hide them the same way.
const read = (key: string) => { try { return localStorage.getItem(key) || ''; } catch { return ''; } };
const save = (key: string, value: string) => { try { localStorage.setItem(key, value); } catch { /* private window */ } };
type Pane = 'rail' | 'side';
// A chat in its own window treats the side panel the same way: it slides over the chat and is not kept.
const phone = () => detachedHere || (typeof matchMedia === 'function' && matchMedia('(max-width: 760px)').matches);
const apply = (pane: Pane, off: boolean) => document.documentElement.classList.toggle(`${pane}-off`, off);

export const usePanes = create<{ rail: boolean; side: boolean; toggle: (pane: Pane) => void }>(set => ({
  rail: read('rex-rail-off') !== '1',
  // The side panel starts closed and opens on click; '0' is a saved open. On a phone (or in a chat's own window) it is a sheet over the chat and is not kept.
  side: !phone() && read('rex-side-off') === '0',
  toggle: pane => set(state => { const on = !state[pane]; apply(pane, !on); if (pane === 'side') sideRoom(on); if (!(pane === 'side' && phone())) save(`rex-${pane}-off`, on ? (pane === 'side' ? '0' : '') : '1'); return { [pane]: on } as Pick<typeof state, Pane>; }),
}));

// The glass level the classic look keeps (Settings, Transparency); 72 when never set.
function glass() {
  const saved = Number(read('rex-glass') || 72);
  document.documentElement.style.setProperty('--g', ((Number.isFinite(saved) ? Math.min(100, Math.max(0, saved)) : 72) / 100).toFixed(2));
}

export function usePaneKeys() {
  useEffect(() => {
    glass();
    apply('rail', !usePanes.getState().rail); apply('side', !usePanes.getState().side);
    const onKey = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
      if (event.key.toLowerCase() === 'b') { event.preventDefault(); usePanes.getState().toggle('rail'); }
      else if (event.key === '.') { event.preventDefault(); usePanes.getState().toggle('side'); }
      // Ctrl+, (Cmd+, on a Mac) opens Settings, as in other desktop apps.
      else if (event.key === ',' && !document.querySelector('.st-nav')) { event.preventDefault(); nav.open?.('settings'); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}
