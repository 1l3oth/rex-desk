import { useEffect } from 'react';
import { create } from 'zustand';
import { detach, detachedHere, isDetached } from './detach';

// The desk from the keyboard alone, like Slack and Discord: one key listener for the whole app.
//   Ctrl+Alt+Space      the cursor in the message box, from anywhere (Cmd+Shift+Space on a Mac, where macOS keeps Cmd+Option+Space for Finder search)
//   Ctrl+Shift+Up/Down  previous / next chat in the list (Cmd+Shift on a Mac); Alt+Up/Down does the same
//   Ctrl+/              the list of every shortcut (also in the account menu)
//   Ctrl+1 .. Ctrl+9    the first nine chats in the list (Cmd on a Mac)
//   Ctrl+[              back to the chat you were in before (Cmd+[ on a Mac)
// Opening a chat puts the cursor in its message box, a click on the messages or coming back to the window puts it back, a letter typed outside any box goes there,
// Up and Down move between rows in the chat list, Needs you, Tasks and menus, and Escape puts the focus back where it was.
export const isMac = () => typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
export const modKey = () => (isMac() ? '⌘' : 'Ctrl+');
// The keyboard help list (Ctrl+/ or the account menu).
export const useKeysHelp = create<{ open: boolean }>(() => ({ open: false }));

const CHAT_PATH = /^\/(chat(\/[^/]+)?|room\/[^/]+)$/;
const OVERLAY = '[role=dialog],[role=menu],[role=listbox],[aria-modal=true],.st-nav,.cp-back';
// Rows that Up and Down walk through, each list on its own.
const LISTS = ['#rail :is(.item, .place, .seat, .plate, .meet-now, .past-fold)', '.yd-all button', '.tk-row'];
const shown = (element: Element) => (element as HTMLElement).offsetParent !== null || (element as HTMLElement).getClientRects().length > 0;
const typing = (element: Element | null) => Boolean(element && (element.closest('input,textarea,select,[contenteditable=""],[contenteditable=true]')));
const composer = () => [...document.querySelectorAll<HTMLTextAreaElement>('#composer textarea')].find(shown) || null;
// A chat of the list: a row, a face at its desk, or the meeting at the big table.
const chats = () => [...document.querySelectorAll<HTMLElement>('#rail :is(.item, .seat[data-drag-id], .meet-now)')].filter(shown);
export const phone = () => typeof matchMedia === 'function' && matchMedia('(pointer: coarse) and (max-width: 760px)').matches;

const state = { now: '', nowKey: '', before: '', spots: [] as HTMLElement[] };

// A chat in its own window: the main window has no message box for it, so the shortcut brings that window to the front
// and tells it, over this channel, to put the cursor in its box.
const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('rex-desk-keys') : null;
if (channel && detachedHere) channel.onmessage = event => { if (!event.data?.focus || event.data.focus !== state.nowKey) return; (document.activeElement as HTMLElement | null)?.blur?.(); focusComposer(); };

// The message box shows a moment after the chat opens, and it is shut for a moment while the chat loads (which drops the focus):
// it waits for the box however long the chat takes, then keeps the cursor there for a short while, unless the focus has gone somewhere else.
// Each new open starts a fresh try; a key or a click by the person, or leaving for a page, ends the one before, so it never takes the focus from them.
let turn = 0;
const stopFocusing = () => { turn++; };
const HOLD_MS = 3000;
function focusComposer(began = performance.now(), placed = 0, mine = ++turn) {
  if (mine !== turn) return;
  const now = document.activeElement, box = composer();
  // The Ctrl+K box is closing after it opened this chat: wait for it to go.
  const waiting = Boolean(now?.isConnected && now.closest('.cp-back'));
  // The chat row just clicked may hand over; after the cursor is placed, only an emptied focus or a swapped box is taken back.
  const free = !waiting && (!now || now === document.body || !now.isConnected || Boolean(now.closest(placed ? '#composer' : '#rail, #composer')));
  const at = performance.now(), next = () => focusComposer(began, placed, mine);
  if (box && now === box) placed ||= at;
  else if (box && !box.disabled && free) { box.focus({ preventScroll: true }); placed ||= at; }
  if (!(free || waiting) || (placed && at - placed > HOLD_MS)) return;
  // A slow chat is looked for four times a second, not at every frame.
  if (!placed && at - began > HOLD_MS) setTimeout(next, 250); else requestAnimationFrame(next);
}

function pickChat(index: number) {
  const list = chats();
  const row = list[Math.max(0, Math.min(list.length - 1, index))];
  if (row) { row.click(); focusComposer(); }
}

function onKey(event: KeyboardEvent) {
  // Escape: once the menu or dialog has closed, the focus goes back where it was, or to the message box.
  if (event.key === 'Escape') {
    setTimeout(() => {
      const now = document.activeElement;
      if (now && now !== document.body && now.isConnected) return;
      const spot = [...state.spots].reverse().find(element => element.isConnected && shown(element) && !element.closest(OVERLAY));
      if (spot) spot.focus(); else composer()?.focus({ preventScroll: true });
    }, 0);
  }
  if (event.defaultPrevented || event.isComposing) return;
  const target = event.target instanceof Element ? event.target : null;
  const mod = isMac() ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  const arrow = event.key === 'ArrowUp' || event.key === 'ArrowDown';
  if (mod && !event.shiftKey && (event.key === '/' || event.code === 'Slash')) { event.preventDefault(); useKeysHelp.setState(help => ({ open: !help.open })); return; }
  // The cursor in the message box from anywhere; a page with no box (Tasks, Settings) goes back to the last chat first.
  if (mod && event.code === 'Space' && (isMac() ? event.shiftKey && !event.altKey : event.altKey && !event.shiftKey)) {
    event.preventDefault();
    const box = composer();
    if (box) { box.focus({ preventScroll: true }); return; }
    // No chat opened yet (the app started on Tasks): Rex Agent's chat.
    const to = state.now || '/chat', key = state.now ? state.nowKey : 'main:';
    if (!detachedHere && key && isDetached(key)) { detach(key); channel?.postMessage({ focus: key }); return; }
    if (location.hash.replace(/^#/, '').split('?')[0] !== to) location.hash = `#${to}`;
    focusComposer();
    return;
  }
  // Chat switching works from anywhere, as in Slack: Alt+Up/Down, and Ctrl+Shift+Up/Down, which in a box with text keeps selecting the text.
  const shiftArrow = mod && event.shiftKey && !event.altKey && arrow && !(typing(target) && (target as HTMLInputElement).value);
  if (arrow && (shiftArrow || (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey))) {
    const list = chats(); if (!list.length) return;
    event.preventDefault();
    const at = list.findIndex(row => row.classList.contains('active'));
    pickChat(at < 0 ? 0 : (at + (event.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length);
    return;
  }
  if (mod && !event.altKey && !event.shiftKey && /^Digit[1-9]$/.test(event.code)) { event.preventDefault(); pickChat(Number(event.code.slice(5)) - 1); return; }
  if (mod && !event.altKey && !event.shiftKey && (event.key === '[' || event.code === 'BracketLeft')) {
    event.preventDefault();
    // From a chat, the one before it; from a page (Tasks, Settings), the chat you left.
    const here = location.hash.replace(/^#/, '').split('?')[0], to = CHAT_PATH.test(here) ? state.before : state.now;
    if (to && to !== here) location.hash = `#${to}`;
    return;
  }
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  // Up and Down walk the rows of the list the focus is in; Home and End jump to its ends.
  if (!typing(target) && target && ['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) {
    const kind = LISTS.find(selector => target.matches(selector));
    if (kind) {
      const rows = [...document.querySelectorAll<HTMLElement>(kind)].filter(shown);
      const at = rows.indexOf(target as HTMLElement);
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? rows.length - 1 : Math.max(0, Math.min(rows.length - 1, at + (event.key === 'ArrowDown' ? 1 : -1)));
      event.preventDefault(); rows[next]?.focus();
      return;
    }
  }
  // A letter typed outside any box goes to the message box (an emoji is two code units, still one character).
  if ([...event.key].length !== 1 || typing(target) || (target && target.closest(OVERLAY))) return;
  if (event.key === ' ' && target && target !== document.body) return;
  const box = composer();
  if (box && !box.disabled) box.focus({ preventScroll: true });
}

// A chat keeps its message box as the keyboard's home, as in Slack and Discord: a click that leaves the focus on nothing (the messages,
// the empty space) hands it back to the box, unless text was selected to copy, and so does coming back to the window.
// Typing then goes straight in, and an input method (Korean, Japanese) is already on for the first key: with nothing editable
// focused the browser turns it off, so the first key of a Korean word would land as a plain Latin letter and break the word.
// A button in the messages or the chat head clicked with the mouse (copy, read aloud, open a file) keeps the focus too, which
// turns the input method off just the same; it hands the focus back as well, unless it opened something (a menu, a dialog).
const CHAT_PARTS = '#feed, .chat-head, .float-top, #head';
function homeFocus(clicked: Element | null = null) {
  if (phone()) return;
  const now = document.activeElement;
  const nothing = !now || now === document.body || !now.isConnected;
  const button = !nothing && clicked && now!.matches('button, a[href], [role=button]') && now!.contains(clicked) && now!.closest(CHAT_PARTS) && now!.getAttribute('aria-expanded') !== 'true';
  if (!nothing && !button) return;
  const selection = window.getSelection();
  if (selection && !selection.isCollapsed) return;
  if ([...document.querySelectorAll(OVERLAY)].some(shown)) return;
  const box = composer();
  if (box && !box.disabled) box.focus({ preventScroll: true });
}
/** The cursor back in the message box, as after a click on nothing. */
export const focusHome = () => homeFocus();
// A click by the mouse (detail is 0 for Enter or Space on a button, which keeps the keyboard where it is).
const homeSoon = (event: Event) => { const clicked = event.type === 'click' && (event as MouseEvent).detail > 0 && event.target instanceof Element ? event.target : null; setTimeout(() => homeFocus(clicked), 0); };

function onFocus(event: FocusEvent) {
  const element = event.target;
  if (!(element instanceof HTMLElement) || element.closest(OVERLAY)) return;
  state.spots = [...state.spots.filter(spot => spot !== element && spot.isConnected), element].slice(-8);
}

export function useKeyboard(path: string, chat = '') {
  useEffect(() => {
    window.addEventListener('keydown', onKey);
    // Caught first, before any other key or click handler opens a chat and starts a new try.
    window.addEventListener('keydown', stopFocusing, true);
    window.addEventListener('pointerdown', stopFocusing, true);
    document.addEventListener('focusin', onFocus);
    window.addEventListener('click', homeSoon);
    window.addEventListener('focus', homeSoon);
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('keydown', stopFocusing, true); window.removeEventListener('pointerdown', stopFocusing, true); document.removeEventListener('focusin', onFocus); window.removeEventListener('click', homeSoon); window.removeEventListener('focus', homeSoon); };
  }, []);
  // Every chat that opens, by a click, a shortcut or Ctrl+K, gets the cursor in its message box (not on a phone, where it would pop the keyboard).
  useEffect(() => {
    if (!CHAT_PATH.test(path)) { stopFocusing(); return; }
    if (path !== state.now) { if (state.now) state.before = state.now; state.now = path; }
    if (!phone()) focusComposer();
  }, [path]);
  // The chat's key (run:..., room:..., main:) comes a moment later than its path, once the desk has loaded.
  useEffect(() => { if (CHAT_PATH.test(path)) state.nowKey = chat; }, [path, chat]);
}
