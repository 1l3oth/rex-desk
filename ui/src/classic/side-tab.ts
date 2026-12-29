import { create } from 'zustand';

// Which page of the right side is open (the board, or a block over the whole panel), and which part of "Shared here" in About.
// Both are kept. The tabs of an older Rex Desk are kept under another name, so the first thing a person sees is the board.
const PAGE = 'rex-side-page', PART = 'rex-side-shared-chat';
const read = (key: string, first: string) => { try { return localStorage.getItem(key) || first; } catch { return first; } };
const keep = (key: string, value: string) => { try { localStorage.setItem(key, value); } catch { /* private window */ } };
type SideTab = { tab: string; part: string; set: (tab: string) => void; setPart: (part: string) => void };
export const useSideTab = create<SideTab>(set => ({
  tab: read(PAGE, ''), part: read(PART, 'media'),
  set: tab => { keep(PAGE, tab); set({ tab }); },
  setPart: part => { keep(PART, part); set({ part }); },
}));
/** Opens a page of the right side, or the board without a name; the keyboard goes along. */
export function openSide(page: string) {
  useSideTab.getState().set(page); requestAnimationFrame(() => document.getElementById('side-page')?.focus({ preventScroll: true }));
}
