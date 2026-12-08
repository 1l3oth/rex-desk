import { create } from 'zustand';

export type Result = { ok: boolean; name: string; error?: string };
type MarketUi = {
  query: string; kind: string; pack: string; addOpen: boolean; addTab: string; addTeam: string; hookEvent: string;
  draft: Record<string, string>; line: string; busy: boolean; result: Result[] | null; getting: string;
  set: (change: Partial<Omit<MarketUi, 'set'>>) => void;
};

// What the person typed and picked on the Market stays while they move around the app.
export const useMarketUi = create<MarketUi>(set => ({
  query: '', kind: '', pack: '', addOpen: false, addTab: 'line', addTeam: '', hookEvent: 'PostToolUse',
  draft: {}, line: '', busy: false, result: null, getting: '',
  set: change => set(change),
}));
