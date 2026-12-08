import { useEffect } from 'react';
import { create } from 'zustand';

// The list on the left can be hidden, like the classic (Ctrl+B). The choice is kept for next time.
const KEY = 'rex-rail';
const saved = () => { try { return localStorage.getItem(KEY) !== 'off'; } catch { return true; } };
const useRailStore = create<{ on: boolean; toggle: () => void }>(set => ({
  on: saved(),
  toggle: () => set(state => { try { localStorage.setItem(KEY, state.on ? 'off' : 'on'); } catch { /* storage blocked */ } return { on: !state.on }; }),
}));

export function useRail(): [boolean, () => void] {
  const on = useRailStore(state => state.on), toggle = useRailStore(state => state.toggle);
  useEffect(() => { document.documentElement.classList.toggle('rail-off', !on); }, [on]);
  return [on, toggle];
}
