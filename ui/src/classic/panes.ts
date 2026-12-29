import { useEffect } from 'react';
import { create } from 'zustand';
import { nav } from './open';
import { detachedHere, sideRoom } from '../lib/detach';

// The two pane toggles of the classic look (public/chat-glass.js): the list on the left (Ctrl+B) and the side panel
// on the right (Ctrl+.). Same saved keys and the same root classes, so the classic styles hide them the same way.
const read = (key: string) => { try { return localStorage.getItem(key) || ''; } catch { return ''; } };
const save = (key: string, value: string) => { try { localStorage.setItem(key, value); } catch { /* private window */ } };
type Pane = 'rail' | 'side';
// Where the side panel lies over the chat (a small window or a phone: side.css, 980px; a chat in its own window), it starts closed and
// its open state is not kept: the message box stays free.
const small = typeof matchMedia === 'function' ? matchMedia('(max-width: 980px)') : null;
const over = () => detachedHere || Boolean(small?.matches);
const beside = () => !over() && read('rex-side-off') !== '1';
const apply = (pane: Pane, off: boolean) => document.documentElement.classList.toggle(`${pane}-off`, off);
// The columns glide only when the list comes or goes; at the edge (edge.tsx) they follow the pointer at once.
let gliding: ReturnType<typeof setTimeout> | undefined;
function glide() { document.documentElement.classList.add('rail-glide'); clearTimeout(gliding); gliding = setTimeout(() => document.documentElement.classList.remove('rail-glide'), 400); }

export const usePanes = create<{ rail: boolean; side: boolean; toggle: (pane: Pane) => void }>(set => ({
  rail: read('rex-rail-off') !== '1',
  side: beside(),
  toggle: pane => set(state => { const on = !state[pane]; if (pane === 'rail') glide(); apply(pane, !on); if (pane === 'side') sideRoom(on); if (!(pane === 'side' && over())) save(`rex-${pane}-off`, on ? '' : '1'); return { [pane]: on } as Pick<typeof state, Pane>; }),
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
    // A window made that small closes it, and with room beside the chat again it is back.
    const fit = () => { const side = beside(); if (detachedHere || side === usePanes.getState().side) return; apply('side', !side); usePanes.setState({ side }); };
    window.addEventListener('keydown', onKey); small?.addEventListener('change', fit);
    return () => { window.removeEventListener('keydown', onKey); small?.removeEventListener('change', fit); };
  }, []);
}
