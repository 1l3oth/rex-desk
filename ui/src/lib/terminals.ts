import { create } from 'zustand';
import { askWindow, detachedHere } from './detach';
import { nameList, t } from './i18n';
import { useUi } from './ui-store';

// The page's side of the person's own terminals. Everything goes through the door of the server (src/terminal-door.js) with a key that
// only the desktop app hands to its main window. The key stays in this file: never on window, in storage or in an address.
export type Running = '' | 'preview' | 'tests' | 'command';
// One program instead of a shell: the command of a card (ask: its question), or the sign-in of an AI. end: how it ended; told: that answered the card.
export type About = { kind: 'sign-in' | 'run' | 'ai-in' | 'ai-out'; what: string; ask?: string; agent?: string; agentId?: string; installs?: boolean; end?: 'told' | 'good' | 'bad' };
export type Term = { id: string; about?: About; folder: string; name: string; branch: string; path: string; shell: string; running: Running; state: 'open' | 'ended'; code: number | null; trouble: string };
export type Folder = { id: string; name: string; branch?: string; path: string };
// A question in the window's bar: closing what still runs, pasting several lines, opening an address the text hides.
export type Ask = { kind: 'close'; ids: string[] } | { kind: 'paste'; id: string; text: string } | { kind: 'link'; url: string } | null;
// turn: counts what the person did to a terminal, so the cursor goes into it; one that only came back with the page never takes the cursor.
// begun: those that have printed something, so the others can say that they are starting.
// closing: those whose ✕ was pressed, until the server has looked what runs in them. shut: why none can open now, in words.
type Store = { terms: Term[]; active: string; shown: boolean; ask: Ask; shut: string; turn: number; begun: string[]; closing: string[] };
export const useTerminals = create<Store>(() => ({ terms: [], active: '', shown: false, ask: null, shut: '', turn: 0, begun: [], closing: [] }));
const st = () => useTerminals.getState();
const put = (patch: Partial<Store>) => useTerminals.setState(patch);
const say = (text: string, bad = false) => useUi.getState().say(text, bad);

const inApp = () => typeof window !== 'undefined' && Boolean((window as unknown as { __REX_SHELL?: string }).__REX_SHELL);
/** Only the desktop app on this computer has terminals: no phone, no browser, no other computer. */
export const terminalsHere = inApp;

// Whether terminals were open, so a page that loads anew looks for them, and one without them never asks.
const SAVED = 'rex-desk-terminals';
const saved = () => { try { return localStorage.getItem(SAVED) || ''; } catch { return ''; } };
const remember = () => { const { terms, shown, active } = st(); try { if (terms.length) localStorage.setItem(SAVED, `${shown ? 'shown' : 'hidden'} ${active}`); else localStorage.removeItem(SAVED); } catch { /* private window */ } };

let key = '', why = '', asking: Promise<string> | null = null;
const ANSWERS_MS = 10_000;
function saveFirst(file: string) {
  let name = ''; try { name = decodeURIComponent(file); } catch { /* cut short */ }
  return name ? t`Save or close ${name} first. Then open a terminal.` : t('Save or close your open files first. Then open a terminal.');
}
function pull() {
  return asking ||= new Promise<string>(done => {
    const finish = (value: string) => { clearTimeout(late); removeEventListener('rex-door', heard); asking = null; key = value; done(value); };
    const heard = (event: Event) => {
      const told = (event as CustomEvent<{ key?: string | null; again?: boolean; unsaved?: string | null }>).detail || {};
      // Another server answers than the one this page came from: the app opens the desk anew, and this page goes.
      if (told.again) { askWindow('door-again'); return; }
      // That would take away text in a file nobody saved, here or in another window.
      why = typeof told.unsaved === 'string' ? saveFirst(told.unsaved) : '';
      finish(typeof told.key === 'string' ? told.key : '');
    };
    const late = setTimeout(() => { why = ''; finish(''); }, ANSWERS_MS);
    addEventListener('rex-door', heard); askWindow('door');
  });
}

class Refused extends Error { code: string; constructor(message: string, code = '') { super(message); this.code = code; } }
async function send(name: string, data: unknown, { stop, again = true }: { stop?: AbortSignal; again?: boolean } = {}): Promise<Response> {
  if (!key && !await pull()) { const shut = why || t('A terminal cannot open right now. Restart Rex Desk and try again.'); put({ shut }); throw new Refused(shut, 'door'); }
  const response = await fetch(`/api/door/${name}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-rex-desk': '1', 'x-rex-door': key }, credentials: 'same-origin', body: JSON.stringify(data), signal: stop });
  if (response.ok) { put({ shut: '' }); return response; }
  const told = await response.json().catch(() => ({})) as { error?: string; code?: string };
  // The key of a server that has restarted since: asked for once more.
  if (response.status === 403 && again) { key = ''; return send(name, data, { stop, again: false }); }
  throw new Refused(told.error ? t(told.error) : t`Request failed (${response.status})`, told.code);
}
const call = async <T = Record<string, unknown>>(name: string, data: unknown = {}) => (await send(name, data)).json() as Promise<T>;
const tried = async (run: () => Promise<unknown>) => { try { await run(); } catch (error) { say((error as Error).message, true); } };

// What draws the text loads with the first terminal, not with the page.
type Screens = typeof import('./terminal-screens');
let loaded: Screens | null = null;
/** Loaded whenever there are terminals. */
export const drawing = () => loaded!;
const screens = async () => loaded ||= await import('./terminal-screens');

// One stream carries all of them. It is open only while there are terminals: a browser allows six connections to one address.
let stream: AbortController | null = null, listed: Promise<void> | null = null;
export function look(): Promise<void> {
  if (listed) return listed;
  const stop = stream = new AbortController();
  let first!: () => void, not!: (error: unknown) => void;
  const begun = listed = new Promise<void>((done, fail) => { first = done; not = fail; }); begun.catch(() => {});
  void (async () => {
    let went = false;
    try {
      const [draw, response] = await Promise.all([screens(), send('look', {}, { stop: stop.signal })]);
      const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader(); let rest = '';
      for (;;) {
        const { value, done } = await reader.read(); if (done) break;
        const lines = (rest + value).split('\n'); rest = lines.pop()!;
        for (const line of lines) {
          const told = JSON.parse(line) as { terminals?: Term[]; stopped?: boolean; drawn?: boolean; id?: string; text?: string; old?: boolean };
          if (told.terminals) { list(told.terminals, draw, went); if (told.stopped) say(t('The terminals stopped. You can open a new one.'), true); went = true; first(); }
          else if (told.drawn) draw.drawn();
          else if (told.id) { if (told.text && !st().begun.includes(told.id)) put({ begun: [...st().begun, told.id] }); await draw.write(told.id, told.text || '', Boolean(told.old)); }
        }
      }
    } catch (error) { if (!stop.signal.aborted) not(error); if ((error as Refused).code === 'door') { forget(); return; } }
    finally { if (stream === stop) { stream = null; listed = null; } }
    // Cut off while terminals are open (the computer was busy, or slept): it looks again, and the kept text is drawn anew.
    if (!stop.signal.aborted && st().terms.length) setTimeout(() => { if (st().terms.length) void look().catch(() => {}); }, 1000);
  })();
  return begun;
}
function list(terms: Term[], draw: Screens, went: boolean) {
  const { active, ask, shown, terms: before } = st(), here = (id: string) => terms.some(item => item.id === id), at = before.findIndex(item => item.id === active);
  draw.keep(terms.map(item => item.id));
  // Just asked for: it shows at once, before its shell has started.
  const fresh = opening && went ? terms.find(item => !before.some(other => other.id === item.id)) : undefined;
  const [was, last = ''] = went ? [] : saved().split(' ');
  const next = fresh ? fresh.id : here(active) ? active : here(last) ? last : terms[Math.min(Math.max(at, 0), terms.length - 1)]?.id || '';
  const stays = !ask || ask.kind === 'link' ? ask : ask.kind === 'paste' ? (here(ask.id) ? ask : null) : ask.ids.some(id => terms.find(item => item.id === id)?.running) ? ask : null;
  put({ terms, begun: st().begun.filter(here), active: next, ask: stays, shown: terms.length > 0 && (shown || Boolean(fresh) || was === 'shown') });
  remember();
  if (!terms.length && !opening) stream?.abort();
}
/** Signed out, or no way in any more: nothing of them stays on the page. */
export function forget() {
  stream?.abort(); typed.length = 0; put({ terms: [], begun: [], active: '', shown: false, ask: null }); remember();
  loaded?.keep([]);
}

let opening = 0;
async function begin(name: string, input: Record<string, string>) {
  // A chat in its own window has none: the main window comes to the front and opens it.
  if (detachedHere) { channel?.postMessage({ name, input }); askWindow('main'); return ''; }
  opening += 1; let id = '';
  try {
    await look();
    ({ id } = await call<{ id: string }>(name, { ...input, ...(await screens()).room() }));
    show(id);
  } catch (error) { say((error as Error).message, true); if (opening === 1 && !st().terms.length) stream?.abort(); }
  opening -= 1; return id;
}
export const openTerminal = (folder: string) => begin('open', { folder });
/** The command of a card. Which one is all the page says: what runs comes from the server. */
export const startCard = (id: string) => begin('card', { id });
/** The sign-in or sign-out of an AI account. Gives the terminal, or '' when none could open. */
export const startAi = (provider: string, profile: string, act: 'in' | 'out' = 'in') => begin('ai', { provider, profile, act });
export const stillOpen = (id: string) => st().terms.some(item => item.id === id && item.state === 'open');
export const foldersHere = (trees: string[] = []) => call<{ folders: Folder[] }>('folders', { trees }).then(told => told.folders);

// Typing goes out in order, one request at a time, and what comes in meanwhile goes together.
const typed: { id: string; text: string }[] = [], MOST_TYPED = 30_000;
let sending = false;
// What still waits is not typed any more once the person stops the program.
const untype = (id: string) => { for (let at = typed.length - 1; at >= 0; at -= 1) if (typed[at].id === id) typed.splice(at, 1); };
export async function type(id: string, text: string) {
  if (text === '\x03') untype(id);
  const last = typed.at(-1); if (last?.id === id && last.text.length + text.length < MOST_TYPED) last.text += text;
  else for (let at = 0; at < text.length;) { let end = Math.min(at + MOST_TYPED, text.length); if (end < text.length && /[\uD800-\uDBFF]/.test(text[end - 1])) end -= 1; typed.push({ id, text: text.slice(at, end) }); at = end; }
  if (sending) return;
  sending = true;
  try { for (let next = typed.shift(); next; next = typed.shift()) await call('type', next); }
  catch (error) { typed.length = 0; say((error as Error).message, true); }
  finally { sending = false; }
}
export const resize = (id: string, cols: number, rows: number) => void call('size', { id, cols, rows }).catch(() => { /* closed meanwhile */ });
export const stopCommand = (id: string) => { untype(id); return tried(() => call('stop', { id })); };

export const show = (id = st().active) => { put({ active: id, shown: true, ask: null, turn: st().turn + 1 }); remember(); };
export const hide = () => { put({ shown: false, ask: null }); remember(); };
export const answer = (ask: Ask) => put(ask ? { ask } : { ask, turn: st().turn + 1 });
/** Without an id: all of them. The server looks what runs at this moment; when something does, the window asks first. */
export async function closeTerminal(id?: string, sure = false) {
  const ids = id ? [id] : st().terms.map(item => item.id); if (ids.every(one => st().closing.includes(one))) return;
  put({ closing: [...st().closing, ...ids] });
  await tried(async () => {
    const told = await call<{ asks?: boolean }>('close', { ...(id ? { id } : {}), ...(sure ? { sure } : {}) });
    if (told.asks) put({ ask: { kind: 'close', ids }, ...(id ? { active: id } : {}) }); else answer(null);
  });
  put({ closing: st().closing.filter(one => !ids.includes(one)) });
}

/** Shows or hides the window, wherever the cursor is; the one key the app keeps from the programs in a terminal. */
export const isToggle = (event: KeyboardEvent) => event.ctrlKey && !event.shiftKey && !event.altKey && !event.metaKey && event.code === 'Backquote';

export const placeName = (item: { name: string }) => item.name || t('Home folder');
const purpose = ({ kind, what, agent = '' }: About) => kind === 'run' ? t`Command for ${agent}` : kind === 'ai-out' ? t`${what} sign-out` : t`${what} sign-in`;
/** "Notes App", then "Notes App 2"; one that was opened for something says what for. */
export function label(item: Term, terms = st().terms) { if (item.about) return purpose(item.about); const at = terms.filter(other => !other.about && other.name === item.name).findIndex(other => other.id === item.id); return at > 0 ? `${placeName(item)} ${at + 1}` : placeName(item); }
// What runs, in the words of every question: "Your Notes App preview is still running."
const plain = (item: Term) => item.about ? item.about.kind === 'run' ? t`command for ${item.about.agent || ''}` : purpose(item.about) : item.running === 'preview' ? t`${placeName(item)} preview` : item.running === 'tests' ? t`${placeName(item)} tests` : t`command in ${placeName(item)}`;
export const running = (terms = st().terms) => terms.filter(item => item.running);
export const stillRuns = (terms: Term[]) => terms.length === 1 && terms[0].running !== 'tests' ? t`Your ${plain(terms[0])} is still running.` : t`Your ${nameList(terms.map(plain))} are still running.`;
/** For the question before signing out; empty when nothing runs. */
export const stopsToo = (terms = running()) => !terms.length ? '' : terms.length === 1 && terms[0].running !== 'tests' ? t`Your ${plain(terms[0])} stops too.` : t`Your ${nameList(terms.map(plain))} stop too.`;

const channel = inApp() && typeof BroadcastChannel === 'function' ? new BroadcastChannel('rex-desk-terminals') : null;
if (channel && !detachedHere) channel.onmessage = ({ data }) => { if (['open', 'card'].includes(data?.name)) void begin(data.name, data.input); };
/** Once, when the main window starts: terminals that were open are still there. */
export const wakeTerminals = () => { if (inApp() && !detachedHere && saved()) void look().catch(() => {}); };
