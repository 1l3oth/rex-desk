import { create } from 'zustand';

type AgentUi = { tab: string; notesTab: 'soul' | 'memory'; setTab: (tab: string) => void; setNotesTab: (tab: 'soul' | 'memory') => void };

export const useAgentUi = create<AgentUi>(set => ({
  tab: 'about', notesTab: 'soul',
  setTab: tab => set({ tab }),
  setNotesTab: notesTab => set({ notesTab }),
}));
