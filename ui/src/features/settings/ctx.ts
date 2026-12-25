/* eslint-disable @typescript-eslint/no-explicit-any */
import { createContext, useContext } from 'react';
import { create } from 'zustand';
import { api } from '../../lib/api';
import { queryClient } from '../../lib/query';
import { useUi } from '../../lib/ui-store';

export const PARTS: Record<string, string[]> = { general: ['general'], notify: ['notify'], voice: ['voice'], ai: ['accounts', 'localai'], agents: ['agents'], projects: ['projects', 'signins'], connectors: ['sources', 'schedule'], backup: ['backup'], storage: ['storage', 'folders'], about: ['about'] };
export const ALIAS: Record<string, string> = { accounts: 'ai', localai: 'ai', signins: 'projects', tasks: 'connectors', sources: 'connectors', schedule: 'connectors', plan: 'backup', devices: 'backup', signing: 'backup', lock: 'backup', folders: 'storage' };
export const SAVE_PARTS = ['general', 'agents', 'accounts', 'projects', 'sources', 'voice', 'schedule', 'signins'];

export const toast = (text: string, bad = false) => useUi.getState().say(text, bad);
export const refresh = async () => { await queryClient.refetchQueries({ queryKey: ['state'] }); };
export const snapNow = () => queryClient.getQueryData<any>(['state']) || {};
export { api };
// Dialogs owned by other screens open from a click on their own action button, as in the classic page.
export const fire = (action: string) => { const button = document.createElement('button'); button.hidden = true; button.dataset.action = action; document.body.append(button); button.click(); button.remove(); };

// What only this open dialog knows: the open section, the phone list view and the small states of its buttons.
type Settings = {
  section: string; list: boolean; drawn: number; extra: Record<string, any>;
  set: (patch: Partial<Omit<Settings, 'set' | 'put' | 'draw'>>) => void;
  put: (patch: Record<string, any>) => void;
  draw: () => void;
};
export const useSettings = create<Settings>(set => ({
  section: 'general', list: false, drawn: 0, extra: {},
  set: patch => set(patch),
  put: patch => set(state => ({ extra: { ...state.extra, ...patch } })),
  draw: () => set(state => ({ drawn: state.drawn + 1 })),
}));
export const extra = () => useSettings.getState().extra;
export const put = (patch: Record<string, any>) => useSettings.getState().put(patch);

export type St = {
  snap: any; config: () => any; local: Record<string, any>; back: () => HTMLElement | null;
  hooks: { sources?: (base: any) => any[]; signins?: () => any[] };
  has: (part: string) => boolean; save: (quiet?: boolean) => Promise<void>; flush: () => void;
  go: (section: string) => void; close: () => void; open: (type: string, id?: string) => void;
};
export const StContext = createContext<St | null>(null);
export const useSt = () => useContext(StContext)!;
