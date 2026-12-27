import { create } from 'zustand';
import { api } from '../../lib/api';
import { queryClient, stateQuery } from '../../lib/query';
import type { Snapshot } from '../../lib/types';

// The marks of "Your first week". The server says which are there (src/welcome.js).
export type Mark = 'job' | 'agent' | 'phone' | 'daily';
export interface Welcomed { work: string; own: string; job: string; look: boolean; began: string; started: string; closed: string; free: boolean; noHabit: boolean; failed: string; list: Record<Mark, boolean> }

// What is on screen: the questions, the desk coming out of the logo, or the tour. '' is the desk as always.
export type Stage = '' | 'questions' | 'opening' | 'tour';
export const useWelcome = create<{ stage: Stage; set: (stage: Stage) => void }>(set => ({ stage: '', set: stage => set({ stage }) }));
export const startTour = () => useWelcome.getState().set('tour');

export const deskNow = () => queryClient.getQueryData(stateQuery.queryKey) as Snapshot | undefined;
export async function keepWelcome(patch: Partial<Pick<Welcomed, 'work' | 'own' | 'job' | 'look' | 'free' | 'noHabit'>> & { began?: true; closed?: boolean }) {
  const welcome = await api<Welcomed | null>('/welcome', { method: 'POST', data: patch });
  queryClient.setQueryData(stateQuery.queryKey, old => old ? { ...old, welcome } : old);
  return welcome;
}

// How the questions ended. say: the first job in the person's own words. look: they want to look around first.
export interface Ending { work: string; own: string; say: string; look: boolean }
