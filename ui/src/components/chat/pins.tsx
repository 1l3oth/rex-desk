import { useEffect, useRef, useState } from 'react';
import { svgEl } from '../../lib/svg-el';
import { api } from '../../lib/api';
import { still as reduced } from '../../lib/calm';
import { hhmm } from '../../lib/chat';
import { locale, t } from '../../lib/i18n';
import { queryClient, useSnapshot } from '../../lib/query';
import type { Snapshot } from '../../lib/types';
import { useUi } from '../../lib/ui-store';
import { boardNow } from '../../side/arrange';
import { openFile, openImage } from '../files/window';
import { SmallPicture } from '../small-picture';
import '../../styles/chat-extra.css';

// Local extension of the snapshot until the shared types gain "pins" (see the notes).
export type Pin = { id: string; chat: string; kind: 'media' | 'file' | 'link'; url?: string; path?: string; name?: string; from?: string; at?: string; pinnedAt?: string; video?: boolean };
type NewPin = Omit<Pin, 'id' | 'pinnedAt'>;

const IMAGE = /\.(png|jpe?g|gif|webp|bmp|svg)(\?|$)/i, VIDEO = /\.(mp4|webm|mov)(\?|$)/i;
const EASE = 'cubic-bezier(.16,1,.3,1)';
const onScreen = (rect: DOMRect) => rect.bottom > 0 && rect.top < window.innerHeight && rect.width > 0;

export const pinTarget = (item: { url?: string; path?: string }) => item.url || item.path || '';
// The key a chat's pins are stored under: "agent:<id>" for an agent chat, "room:<id>" for a room.
export const pinChatKey = (kind: 'agent' | 'room', id: string) => `${kind}:${id}`;
export const chatPinsOf = (snap: (Snapshot & { pins?: Pin[] }) | undefined, chat: string) =>
  (snap?.pins || []).filter(pin => pin.chat === chat).sort((left, right) => String(right.pinnedAt).localeCompare(String(left.pinnedAt)));
export function useChatPins(chat: string | null | undefined) {
  const snap = useSnapshot().data as (Snapshot & { pins?: Pin[] }) | undefined;
  return chat ? chatPinsOf(snap, chat) : [];
}

// Motion: Web Animations only, and a short fade instead of movement when the person prefers less motion.
function flip(selector: string, keyOf: (element: HTMLElement) => string, change: () => Promise<unknown>) {
  const before = new Map<string, DOMRect>();
  for (const element of document.querySelectorAll<HTMLElement>(selector)) { const key = keyOf(element), rect = element.getBoundingClientRect(); if (key && onScreen(rect)) before.set(key, rect); }
  return change().then(() => requestAnimationFrame(() => {
    for (const element of document.querySelectorAll<HTMLElement>(selector)) {
      const key = keyOf(element), now = element.getBoundingClientRect(); if (!key || !onScreen(now)) continue;
      const was = before.get(key);
      if (reduced()) { if (!was || Math.abs(was.top - now.top) > 2) element.animate([{ opacity: 0.35 }, { opacity: 1 }], { duration: 160, easing: 'linear' }); continue; }
      if (!was) { element.animate([{ opacity: 0, transform: 'translateY(-6px)' }, { opacity: 1, transform: 'none' }], { duration: 240, easing: EASE }); continue; }
      const dx = was.left - now.left, dy = was.top - now.top;
      if (Math.abs(dx) >= 1 || Math.abs(dy) >= 1) element.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: Math.min(320, 200 + Math.abs(dy) / 8), easing: EASE });
    }
  }));
}
function press(button: Element | null) {
  const icon = button?.querySelector('svg') || button; if (!icon?.animate) return;
  if (reduced()) { icon.animate([{ opacity: 0.4 }, { opacity: 1 }], { duration: 140 }); return; }
  icon.animate([
    { transform: 'rotate(0deg) translateY(0) scale(1)' },
    { transform: 'rotate(-24deg) translateY(1.5px) scale(.86)', offset: 0.38 },
    { transform: 'rotate(4deg) translateY(0) scale(1.04)', offset: 0.72 },
    { transform: 'rotate(0deg) translateY(0) scale(1)' },
  ], { duration: 280, easing: EASE });
}
function bump(target: Element | null) {
  if (!target?.animate) return;
  if (reduced()) { target.animate([{ opacity: 0.5 }, { opacity: 1 }], { duration: 180 }); return; }
  target.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.14)', offset: 0.4 }, { transform: 'scale(1)' }], { duration: 260, easing: EASE });
}
// A small pin flies from the button to the Pinned tab (the tab carries data-pin-tab).
function fly(from: DOMRect | null, target: Element | null) {
  if (!from || !target) return Promise.resolve();
  const to = target.getBoundingClientRect(); if (!onScreen(to)) return Promise.resolve();
  if (reduced()) { bump(target); return Promise.resolve(); }
  const dot = document.createElement('span'); dot.className = 'pin-fly'; dot.setAttribute('aria-hidden', 'true');
  dot.append(svgEl('svg', { viewBox: '0 0 24 24', width: 13, height: 13, fill: 'none', stroke: 'currentColor', 'stroke-width': 2.2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, [svgEl('path', { d: 'M9 4h6l-1 5 3 3v2H7v-2l3-3z' }), svgEl('path', { d: 'M12 14v6' })]));
  const size = 24, startX = from.left + from.width / 2 - size / 2, startY = from.top + from.height / 2 - size / 2;
  dot.style.left = `${startX}px`; dot.style.top = `${startY}px`; document.body.append(dot);
  const dx = to.left + to.width / 2 - size / 2 - startX, dy = to.top + to.height / 2 - size / 2 - startY, lift = Math.min(60, Math.abs(dx) / 4 + 18);
  const run = dot.animate([
    { transform: 'translate(0, 0) scale(.6)', opacity: 0 },
    { transform: `translate(${dx * 0.12}px, ${dy * 0.12 - 10}px) scale(1)`, opacity: 1, offset: 0.18 },
    { transform: `translate(${dx * 0.6}px, ${dy * 0.6 - lift}px) scale(.9)`, opacity: 1, offset: 0.6 },
    { transform: `translate(${dx}px, ${dy}px) scale(.45)`, opacity: 0.2 },
  ], { duration: 420, easing: 'cubic-bezier(.3,.7,.2,1)' });
  return run.finished.catch(() => {}).then(() => { dot.remove(); bump(target); });
}
function leave(element?: Element | null) {
  if (!element?.animate) return Promise.resolve();
  const run = reduced() ? element.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 120, fill: 'forwards' })
    : element.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateX(10px)' }], { duration: 160, easing: 'cubic-bezier(.4,0,1,1)', fill: 'forwards' });
  return run.finished.catch(() => {});
}

const refresh = () => queryClient.refetchQueries({ queryKey: ['state'] });
const ROWS = '.pin-list .pin-row', rowKey = (row: HTMLElement) => row.dataset.pinId || '';

/** Also on a board that is scrolled: the tab can be past its edge. */
function inSight(node: Element | null) {
  const at = node?.getBoundingClientRect(), frame = node?.closest('.b-scroll')?.getBoundingClientRect();
  return Boolean(at && onScreen(at) && (!frame || (at.top >= frame.top && at.bottom <= frame.bottom)));
}
/** Where a new pin is, when the person does not see it land. */
function whereItIs(chat: string) {
  const [place, id] = chat.split(':');
  if (place !== 'agent') return t('Pinned. Find it in the Pinned tab.');
  if (boardNow(id).some(block => block.type === 'gallery')) return t('Pinned. Find it in the Gallery on the right side.');
  return t('Pinned. The Gallery is not on your board. You can add it on the right side.');
}
export async function addPin(data: NewPin, from: DOMRect | null = null) {
  const say = useUi.getState().say;
  try {
    await api('/pins', { method: 'POST', data });
    await flip(ROWS, rowKey, refresh);
    const tab = document.querySelector('[data-pin-tab]');
    if (from && inSight(tab)) await fly(from, tab); else say(whereItIs(data.chat));
    bump(document.querySelector('[data-pin-tab] .tcount'));
  } catch (error) { say((error as Error).message, true); }
}
export async function removePin(id: string) {
  const say = useUi.getState().say;
  try {
    const row = [...document.querySelectorAll<HTMLElement>(ROWS)].find(item => rowKey(item) === id);
    await Promise.all([api(`/pins/${encodeURIComponent(id)}`, { method: 'DELETE' }), leave(row)]);
    await flip(ROWS, rowKey, refresh);
    if (!row) say(t('Unpinned.'));
  } catch (error) { say((error as Error).message, true); }
}

const PIN = <path d="M9 4h6l-1 5 3 3v2H7v-2l3-3z" />;
const Svg = ({ children, size = 14 }: { children: React.ReactNode; size?: number }) => <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>;
const PinIcon = () => <Svg>{PIN}<path d="M12 14v6" /></Svg>;
const UnpinIcon = () => <Svg>{PIN}<path d="M12 14v6M4 4l16 16" /></Svg>;
const ShowIcon = () => <Svg><path d="M4 5h16v11H9l-5 4z" /><path d="M9 10.5h6" /></Svg>;

// A pin or unpin button for one file, picture or link (items.tsx puts it beside the thing).
export function PinButton({ chat, kind, item }: { chat: string; kind: Pin['kind']; item: { url?: string; path?: string; name?: string; host?: string; from?: string; at?: string; video?: boolean } }) {
  const pins = useChatPins(chat), target = pinTarget(item), name = item.name || item.host || target;
  if (!chat || !target) return null;
  const pin = pins.find(entry => pinTarget(entry) === target);
  return pin
    ? <button type="button" className="cpin on" title={t('Unpin')} aria-label={t`Unpin ${name}`} onClick={event => { press(event.currentTarget); void removePin(pin.id); }}><PinIcon /></button>
    : <button type="button" className="cpin" title={t('Pin')} aria-label={t`Pin ${name}`}
      onClick={event => { press(event.currentTarget); void addPin({ chat, kind, url: item.url || '', path: item.path || '', name: item.name || item.host || '', from: item.from || '', at: item.at || '', video: Boolean(item.video) }, event.currentTarget.getBoundingClientRect()); }}><PinIcon /></button>;
}

/** Ten links of one site are told apart by their end: "github.com/…/pull/85". */
export function linkName(url: string) {
  try {
    const { host, pathname } = new URL(url), parts = decodeURIComponent(pathname).split('/').filter(Boolean);
    return [host.replace(/^www\./, ''), ...(parts.length > 2 ? ['…', ...parts.slice(-2)] : parts)].join('/');
  } catch { return url; }
}
const pathOfUrl = (url?: string) => { const found = /[?&]path=([^&]+)/.exec(url || ''); return found ? decodeURIComponent(found[1]) : ''; };
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

// Scrolls to the message holding a pin; loadOlder(step) may fetch earlier messages and say whether more arrived.
// The pin buttons drawn as classic markup (data-action="pin-add", "pin-remove", "pin-show"), clicked anywhere in a side panel.
export async function pinClick(action: string, target: HTMLElement, loadOlder?: (step: number) => Promise<boolean>) {
  const data = target.dataset;
  if (action === 'pin-add') { press(target); return addPin({ chat: data.pinChat!, kind: data.pinKind as Pin['kind'], url: data.pinUrl, path: data.pinPath, name: data.pinName, from: data.pinFrom, at: data.pinAt, video: data.pinVideo === '1' }, target.getBoundingClientRect()); }
  if (action === 'pin-remove') { press(target); return removePin(data.pinId!); }
  if (action === 'pin-show') { const pin = (queryClient.getQueryData<Snapshot & { pins?: Pin[] }>(['state'])?.pins || []).find(item => item.id === data.pinId); return showInChat(pin || ({ id: '', chat: '', kind: 'file', url: data.pinTarget } as Pin), loadOlder); }
}
async function showInChat(pin: Pin, loadOlder?: (step: number) => Promise<boolean>) {
  const say = useUi.getState().say;
  // A file attached with + shows as its plain path in the message, so the path is looked for in the text too.
  const wants = [pinTarget(pin), pin.url, pin.path].filter(Boolean) as string[], path = pin.path || pathOfUrl(pin.url);
  const find = () => {
    const found = [...document.querySelectorAll<HTMLElement>('.msg .md [href], .msg .md [src], .msg .md [data-file-open], .msg .md [data-file-path]')]
      .find(node => [node.getAttribute('href'), node.getAttribute('src'), node.dataset.fileOpen, node.dataset.filePath].some(value => value && (wants.includes(value) || (path && value === path))));
    return found?.closest<HTMLElement>('.msg') || (path ? [...document.querySelectorAll<HTMLElement>('.msg .md')].find(node => node.textContent?.includes(path))?.closest<HTMLElement>('.msg') : null) || null;
  };
  let row = find();
  for (let step = 0; !row && loadOlder && step < 5; step += 1) {
    if (!(await loadOlder(step))) break;
    await pause(150); row = find();
  }
  if (!row) { say(t('That message is no longer in this chat.'), true); return; }
  row.scrollIntoView({ block: 'center', behavior: reduced() ? 'auto' : 'smooth' });
  row.classList.add('flash'); setTimeout(() => row?.classList.remove('flash'), 1600);
}

export const when = (at?: string) => at ? `${new Date(at).toLocaleDateString(locale(), { month: 'short', day: 'numeric' })} ${hhmm(at)}` : '';
/** Who shared it and when, in one line: a long name gives way, the time stays whole. */
export const WhoWhen = ({ from, at }: { from?: string; at?: string }) => (
  <small className="who-when">{from ? <span>{from}</span> : null}<span>{from ? ' · ' : ''}{when(at)}</span></small>
);

// The Pinned tab: every pin of one chat, newest first.
export function PinnedList({ chat, loadOlder }: { chat: string; loadOlder?: (step: number) => Promise<boolean> }) {
  const pins = useChatPins(chat), isPicture = (pin: Pin) => pin.kind === 'media' && !pin.video && Boolean(pin.url);
  const open = (pin: Pin) => {
    if (isPicture(pin)) openImage(pin.url || '', pins.filter(isPicture).map(one => ({ src: one.url || '', alt: one.name })));
    else void openFile(pin.path || pathOfUrl(pin.url) || pin.url || '');
  };
  if (!pins.length) return <p className="sh-empty">{t('Nothing pinned yet. Pin a file, picture or link from the chat.')}</p>;
  return (
    <ul data-feature="pins" className="sh-list pin-list">
      {pins.map(pin => {
        const link = pin.kind === 'link', picture = isPicture(pin);
        const title = link ? (pin.name && pin.name !== pin.url ? pin.name : linkName(pin.url || '')) : pin.name || '';
        const thumb = picture ? <SmallPicture className="pin-thumb" src={pin.url || ''} alt="" />
          : pin.kind === 'media' ? <span className="sh-icon pin-video" aria-hidden="true">{'▶'}</span>
          : link ? <span className="sh-icon link" aria-hidden="true"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M7 9a3 3 0 0 0 4.2 0l2-2a3 3 0 0 0-4.2-4.2l-.8.8M9 7a3 3 0 0 0-4.2 0l-2 2A3 3 0 0 0 7 13.2l.8-.8" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg></span>
          : <span className="sh-icon" aria-hidden="true">{(String(pin.name || '').split('.').pop() || 'file').slice(0, 4).toUpperCase()}</span>;
        const body = <>{thumb}<span className="sh-text"><b>{title}</b><WhoWhen from={pin.from} at={pin.at || pin.pinnedAt} /></span></>;
        return (
          <li key={pin.id} className="pin-row" data-pin-id={pin.id}>
            {link ? <a className="pin-open" href={pin.url} target="_blank" rel="noopener noreferrer" title={pin.url}>{body}</a>
              : <button type="button" className="pin-open" title={pin.path || title} onClick={() => open(pin)}>{body}</button>}
            <span className="pin-acts">
              <button type="button" className="cpin" title={t('Show in chat')} aria-label={t('Show in chat')} onClick={event => { press(event.currentTarget); void showInChat(pin, loadOlder); }}><ShowIcon /></button>
              <button type="button" className="cpin on" title={t('Unpin')} aria-label={t`Unpin ${title}`} onClick={event => { press(event.currentTarget); void removePin(pin.id); }}><UnpinIcon /></button>
            </span>
          </li>
        );
      })}
    </ul>
  );
}

type Thing = { element: Element; kind: Pin['kind']; url: string; path: string; name: string; video: boolean };
const nameOf = (url: string) => decodeURIComponent(/[?&]path=([^&]+)/.exec(url)?.[1] || url.split('?')[0]).split(/[\\/]/).pop() || '';
// What in a message can be pinned: a picture or video, an attached file, or a link.
function thingAt(start: Element | null): Thing | null {
  if (!start?.closest?.('.msg .md')) return null;
  const media = start.closest('.md-media, .md-media-link');
  if (media) {
    const node = media.matches('a') ? media.querySelector('img, video') || media : media, url = node.getAttribute('src') || media.getAttribute('href') || '';
    return url ? { element: media, kind: 'media', url, path: '', name: nameOf(url), video: node.tagName === 'VIDEO' || VIDEO.test(url) } : null;
  }
  const file = start.closest<HTMLElement>('[data-file-open]');
  if (file) {
    const value = file.dataset.fileOpen || '', upload = /[\\/]uploads[\\/][0-9a-f-]{36}[\\/]/i.test(value);
    const url = /^\/(api|artifacts)\//.test(value) ? value : upload ? `/api/uploads/file?path=${encodeURIComponent(value)}` : '';
    return { element: file, kind: IMAGE.test(value) || VIDEO.test(value) ? 'media' : 'file', url, path: url && !upload ? '' : value, name: value.split(/[\\/]/).pop() || '', video: VIDEO.test(value) };
  }
  const link = start.closest('a[href]'), href = link?.getAttribute('href') || '';
  const text = link?.textContent?.trim() || '';
  if (link && /^https?:\/\//i.test(href)) return { element: link, kind: 'link', url: href, path: '', name: text !== href ? text : '', video: false };
  if (link && /^\/(api\/uploads|artifacts)\//.test(href)) return { element: link, kind: IMAGE.test(href) || VIDEO.test(href) ? 'media' : 'file', url: href, path: '', name: text, video: VIDEO.test(href) };
  return null;
}
const senderOf = (element: Element) => {
  const message = element.closest('.msg');
  return { from: message?.querySelector('.who strong')?.textContent?.trim() || '', at: message?.querySelector('time')?.getAttribute('datetime') || '' };
};

// A small Pin / Unpin chip that floats over a picture, file or link while the pointer or focus is on it.
export function PinFloat({ chat }: { chat: string | null | undefined }) {
  const pins = useChatPins(chat);
  const [shown, setShown] = useState<{ thing: Thing; top: number; left: number } | null>(null);
  const hide = useRef(0), box = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!chat) return;
    const place = (thing: Thing) => {
      const rect = thing.element.getBoundingClientRect();
      setShown({ thing, top: Math.max(4, rect.top - 30), left: Math.min(window.innerWidth - 90, Math.max(4, rect.right - 70)) });
    };
    const over = (event: MouseEvent) => {
      const target = event.target as Element;
      if (box.current?.contains(target)) { clearTimeout(hide.current); return; }
      const thing = thingAt(target); clearTimeout(hide.current);
      if (thing) place(thing); else hide.current = window.setTimeout(() => setShown(null), 350);
    };
    const focus = (event: FocusEvent) => { const thing = thingAt(event.target as Element); if (thing) place(thing); };
    const away = () => setShown(null);
    document.addEventListener('mouseover', over); document.addEventListener('focusin', focus); document.addEventListener('scroll', away, true);
    return () => { clearTimeout(hide.current); document.removeEventListener('mouseover', over); document.removeEventListener('focusin', focus); document.removeEventListener('scroll', away, true); };
  }, [chat]);
  if (!chat || !shown) return null;
  const { thing } = shown, pin = pins.find(entry => pinTarget(entry) === (thing.url || thing.path));
  const label = thing.name || thing.url || thing.path;
  const click = () => {
    const from = box.current?.getBoundingClientRect() || null; press(box.current); setShown(null);
    if (pin) void removePin(pin.id); else void addPin({ chat, kind: thing.kind, url: thing.url, path: thing.path, name: thing.name, video: thing.video, ...senderOf(thing.element) }, from);
  };
  return (
    <button ref={box} type="button" className="pin-float" style={{ top: shown.top, left: shown.left }} aria-label={pin ? t`Unpin ${label}` : t`Pin ${label}`} onClick={click}>
      {pin ? <UnpinIcon /> : <PinIcon />}<span>{pin ? t('Unpin') : t('Pin')}</span>
    </button>
  );
}
