import { create } from 'zustand';
import { saveSideTab } from '../components/chat/sidebits';

// Which tab of the right side is open, and which part of "Shared here" in About; both are kept.
const read = (key: string, first: string) => { try { return localStorage.getItem(key) || first; } catch { return first; } };
export const useSideTab = create<{ tab: string; part: string; set: (tab: string) => void; setPart: (part: string) => void }>(set => ({
  tab: read('rex-side-tab-chat', ''), part: read('rex-side-shared-chat', 'media'),
  set: tab => set({ tab: saveSideTab('chat', tab) }),
  setPart: part => { try { localStorage.setItem('rex-side-shared-chat', part); } catch { /* private window */ } set({ part }); },
}));
