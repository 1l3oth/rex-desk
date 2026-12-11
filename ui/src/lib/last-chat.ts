import type { Snapshot } from './types';

// The chat that was open and how far up it was scrolled, so a load with no chat in the address
// (desktop app start, the desk back after a restart, the phone app) and a reload both put the person back there.
const KEY = 'rex-last-chat-v1';
const CHAT = /^\/(?:chat(?:\/[^/?#]+)?|room\/[^/?#]+)$/;
type Last = { path: string; fromEnd: number };

const embedded = () => document.documentElement.classList.contains('embed');
const read = (): Last | null => {
  try { const value = JSON.parse(localStorage.getItem(KEY) || 'null'); return value && CHAT.test(String(value.path)) ? { path: String(value.path), fromEnd: Math.max(0, Number(value.fromEnd) || 0) } : null; } catch { return null; }
};
const write = () => { try { localStorage.setItem(KEY, JSON.stringify(last)); } catch { /* private window */ } };

let last = read(), timer = 0;
const atLoad = last;
let placed = false;

export const chatPath = () => location.hash.replace(/^#/, '').split('?')[0] || '/';

export function rememberChat(path: string) {
  if (!CHAT.test(path) || embedded() || last?.path === path) return;
  last = { path, fromEnd: 0 }; clearTimeout(timer); write();
}

export function rememberPlace(path: string, fromEnd: number) {
  if (last?.path !== path || embedded()) return;
  last.fromEnd = Math.max(0, Math.round(fromEnd));
  clearTimeout(timer); timer = window.setTimeout(write, 300);
}

// The place the first chat drawn after a load will go back to, without taking it (0: it opens at its newest message).
export const placeAhead = (path: string) => !placed && atLoad?.path === path ? atLoad.fromEnd : 0;

// Only the first chat drawn after the page loads goes back to its place; a chat opened later starts at its newest message.
export function placeAtLoad(path: string) {
  if (placed) return 0;
  placed = true;
  return atLoad?.path === path ? atLoad.fromEnd : 0;
}

// The address to open when the page loads with none; a chat or room that is gone falls back to Rex Agent.
export function lastChat(snap: Snapshot | null | undefined): { runId?: string; roomId?: string } | null {
  const path = last?.path || '', [, kind, id = ''] = path.split('/');
  const key = decodeURIComponent(id);
  if (kind === 'chat' && key && snap?.runs?.some(run => run.id === key)) return { runId: key };
  if (kind === 'room' && key && snap?.rooms?.some(room => room.id === key)) return { roomId: key };
  return null;
}
