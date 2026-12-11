import { create } from 'zustand';

type AgentUi = { tab: string; notesTab: 'soul' | 'memory'; setTab: (tab: string) => void; setNotesTab: (tab: 'soul' | 'memory') => void };

export const useAgentUi = create<AgentUi>(set => ({
  tab: 'about', notesTab: 'soul',
  setTab: tab => set({ tab }),
  setNotesTab: notesTab => set({ notesTab }),
}));

// The agent profile as a popup over the current screen (L658): which agent is open, if any.
export const useProfilePop = create<{ id: string; open: (id: string) => void; close: () => void }>(set => ({
  id: '', open: id => set({ id }), close: () => set({ id: '' }),
}));
export const openProfile = (id: string) => { if (id) useProfilePop.getState().open(id); };
