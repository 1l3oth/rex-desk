import { useSyncExternalStore } from 'react';
import { api, ApiError } from '../lib/api';
import { calm } from '../lib/calm';
import { language, t } from '../lib/i18n';
import { useUi } from '../lib/ui-store';
import { starts } from './made-run';
import { controls } from './made-words';
import { sayNo } from './tell-agent';
import type { Made, Size } from './types';

// The line between Rex Desk and the locked frame of a widget (public/widget/frame.js is the other end). What comes in is only a
// wish: an order counts right after a real press, and what it may do the desk decides (src/widgets.js).
type Said = {
  rex?: number; kind?: string; n?: number; what?: string; value?: unknown; text?: string; height?: number;
  at?: number; tone?: string; going?: boolean; cap?: boolean;
};
/** The pane of the widget fills up like a battery: how far (0 to 1), in which colour, whether it comes in, and with the knob of a battery. */
export type Fill = { at: number; tone: 'good' | 'warn' | 'bad' | 'accent'; going: boolean; cap: boolean };
const TONES = ['good', 'warn', 'bad', 'accent'] as const;
const fillOf = ({ at = -1, tone, going, cap }: Said): Fill | null => {
  if (!(at >= 0)) return null;
  return { at: Math.min(1, at), tone: TONES.find(one => one === tone) || 'accent', going: going === true, cap: cap === true };
};
export type Order = { what: string; value: unknown; real: boolean; answer: (ok: boolean, why?: string) => void };
export type Hears = {
  here: () => void; ready: () => void; height: (height: number) => void; order: (order: Order) => void;
  write: (text: string) => void; broke: (text: string) => void; fill: (fill: Fill | null) => void;
};
const TROUBLES = 5, WRITES = 300;

/** Whether the person pressed something in the frame just now. Chrome says so with the message, other browsers for the whole window. */
function pressed(event: MessageEvent, frame: HTMLIFrameElement) {
  const told = (event as MessageEvent & { userActivation?: { isActive: boolean } | null }).userActivation;
  return told ? told.isActive : navigator.userActivation?.isActive === true && document.activeElement === frame;
}
/** What went wrong in it; its agent reads that and repairs it. */
export function trouble(id: string, text: string) {
  api(`/widgets/${id}/trouble`, { method: 'POST', data: { text } }).catch(() => { /* only the agent's own notes: the widget runs on without them */ });
}

/** Listens to one frame until end(). The widget stands in a second frame, inside the empty page of ours. */
export function wire(frame: HTMLIFrameElement, widget: Made, hears: () => Hears) {
  // Asking for a frame that is not there yet is an error between two pages, so its number is asked first.
  const inside = () => (frame.contentWindow?.length ? frame.contentWindow[0] : undefined);
  const post = (message: object) => inside()?.postMessage({ rex: 1, ...message }, '*');
  // The empty page around it goes light or dark with it: where the two differ, the browser puts a white or black sheet behind the widget.
  const dress = (dark: boolean) => frame.contentWindow?.postMessage({ rex: 1, dark }, '*');
  const run = starts(widget.id, widget.changedAt, () => post({ kind: 'ping' }));
  let told = 0;
  const on: Record<string, (said: Said, event: MessageEvent) => void> = {
    here: () => hears().here(),
    ready: () => { run.ready(); hears().ready(); },
    height: said => { if (Number.isFinite(said.height)) hears().height(Number(said.height)); },
    do: (said, event) => hears().order({ what: String(said.what), value: said.value, real: pressed(event, frame), answer: (ok, why = '') => post({ kind: 'done', n: said.n, ok, why }) }),
    fill: said => hears().fill(fillOf(said)),
    // One short line: the person sees all of it in the box before it goes out as their own words.
    write: (said, event) => { const text = String(said.text || '').replace(/\s+/g, ' ').trim().slice(0, WRITES); if (text && pressed(event, frame)) hears().write(text); },
    trouble: said => { told += 1; if (told <= TROUBLES) { hears().broke(String(said.text).slice(0, 300)); trouble(widget.id, String(said.text)); } },
  };
  const hear = (event: MessageEvent<Said | null>) => {
    const said = event.data;
    if (!event.source || event.source !== inside() || said?.rex !== 1 || !run.heard()) return;
    if (said.kind && Object.hasOwn(on, said.kind)) on[said.kind](said, event);
  };
  addEventListener('message', hear);
  return { post, dress, end: () => { removeEventListener('message', hear); run.ended(); } };
}

export type Answer = { ok: boolean; why?: string; ask?: string[]; text?: string };
export async function send(id: string, what: string, value: unknown): Promise<Answer> {
  try { return await api<Answer>(`/widgets/${id}/do`, { method: 'POST', data: { what, value } }); }
  catch (error) { return error instanceof ApiError && error.told.code === 'here_only' ? { ok: false, why: 'here' } : { ok: false, why: 'failed', text: error instanceof Error ? error.message : '' }; }
}
/** The person's yes for these switches on this computer, or taking it back. */
export async function allow(id: string, yes: boolean, does: string[] = []) {
  try { await api(`/widgets/${id}/allow`, { method: 'POST', data: { yes, does } }); return true; }
  catch (error) { sayNo(error); return false; }
}
/** What kept a switch from working, in our words: the widget cannot be trusted to say it. */
export function tellWhy({ why = '', text }: Answer, what: string) {
  const words: Record<string, () => string> = {
    here: () => t`${controls([what])} can only be switched at the computer itself.`, off: () => t('Turn on Voice and control in Settings first.'),
    failed: () => text || t('That did not work. Try again.'),
  };
  if (Object.hasOwn(words, why)) useUi.getState().say(words[why](), true);
}

// The look of the page changes without React: theme, look, Calm and language stand on its first element.
const root = document.documentElement, listening = new Set<() => void>();
// The Christmas colours come with a class of their own, a moment after the name of the look.
const wears = () => [root.dataset.theme, root.dataset.calm, root.dataset.skin, root.lang, root.classList.contains('xmas')].join();
let looks = 0, worn = '';
const watch = new MutationObserver(() => { const now = wears(); if (now === worn) return; worn = now; looks += 1; for (const each of listening) each(); });
function listen(each: () => void) {
  if (!listening.size) { worn = wears(); watch.observe(root, { attributes: true, attributeFilter: ['data-theme', 'data-calm', 'data-skin', 'lang', 'class'] }); }
  listening.add(each);
  return () => { listening.delete(each); if (!listening.size) watch.disconnect(); };
}
/** Another number each time the look of the page changed. */
export const useLooks = () => useSyncExternalStore(listen, () => looks);
export const isDark = () => root.dataset.theme !== 'light';

const COLOURS = { ink: '--ink', muted: '--muted', accent: '--accent', good: '--good', warn: '--warn', bad: '--bad', line: '--hair', fill: '--lift', ground: '--solid', on: '--accent-ink' };
/** The colours where it stands, worked out: the frame cannot see ours. A block with a colour of its own hands that on. */
export function coloursAt(box: HTMLElement) {
  const drop = box.appendChild(document.createElement('i')), own = box.closest('.b:not(.c-grey)');
  const list = Object.entries(COLOURS).map(([name, from]) => { drop.style.color = `var(${own && name === 'accent' ? '--wc' : from})`; return [name, getComputedStyle(drop).color]; });
  drop.remove(); return Object.fromEntries(list) as Record<string, string>;
}
/** All that a widget or a page hears about the look where it stands. */
export const lookAt = (box: HTMLElement, size: Size) => ({ look: coloursAt(box), dark: isDark(), calm: calm(), size, lang: language() });
