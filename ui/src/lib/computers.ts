import { useQuery } from '@tanstack/react-query';
import { api } from './api';

export const PICTURES = ['home', 'work', 'laptop', 'rocket', 'cup', 'game', 'cat'];
const own = (picture: string) => `/computers/${PICTURES.includes(picture) ? picture : 'laptop'}.svg`;

// The computer this page came from through the phone relay. The relay's own script (rex-desk-api, EPOCH_SCRIPT) sets it before the
// app loads; on the computer itself, and through a relay from before it, there is none.
type Here = { id: string; name: string; picture: string; photo: number };
export function hereComputer(): (Here & { src: string }) | null {
  const here = (window as unknown as { rexComputer?: Here }).rexComputer;
  if (!here?.id || !here.name) return null;
  return { ...here, src: here.picture === 'photo' ? `/__rd/photo/${encodeURIComponent(here.id)}?v=${here.photo}` : own(here.picture) };
}

type Known = { id: string; name: string; picture: string; photo: string };
// The names and pictures the person gave the computers of the account. Empty when signed out or without internet.
export function useComputers() {
  const { data } = useQuery({ queryKey: ['computers'], queryFn: () => api<{ computers?: Known[] }>('/computers', { timeout: 10_000 }).catch(() => ({ computers: [] })) });
  return new Map((data?.computers || []).map(item => [item.id, { name: item.name, src: item.picture === 'photo' && item.photo ? item.photo : own(item.picture) }]));
}
