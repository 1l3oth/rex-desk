import { Terminal, type ILink } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import { t } from './i18n';
import { isMac } from './keyboard';
import { answer, isToggle, resize, type, useTerminals } from './terminals';
import { useUi } from './ui-store';

// The drawn terminals. They live outside React: a tab that is hidden, or a page that changes, keeps its text and its place.
type Screen = { terminal: Terminal; fit: FitAddon; element: HTMLElement; quiet: boolean; told: string; tell: number };
const all = new Map<string, Screen>();
// The colours are tokens in public/chat.css: dark in both looks, as the text of programs expects it.
const NAMES = ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white', 'brightBlack', 'brightRed', 'brightGreen', 'brightYellow', 'brightBlue', 'brightMagenta', 'brightCyan', 'brightWhite'];
const token = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const theme = () => ({ background: token('--term-bg'), foreground: token('--term-ink'), cursor: token('--term-cursor'), cursorAccent: token('--term-bg'), selectionBackground: token('--term-picked'), ...Object.fromEntries(NAMES.map((name, at) => [name, token(`--term-${at}`)])) });
const ROOM = { cols: 100, rows: 16 };
let last = ROOM;
/** The size the next terminal starts with: that of the one drawn last. */
export const room = () => last;

// Pasted text can hold signs that would act on the terminal itself. Tabs and line ends stay.
// eslint-disable-next-line no-control-regex
const harmless = (text: string) => text.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, '');
export const linesOf = (text: string) => text.replace(/\n+$/, '').split('\n').length;
// A shell that knows about pasting (bash, zsh) keeps several lines in its line until Enter; the others run each one as it comes.
export const runsEach = (id: string) => !all.get(id)?.terminal.modes.bracketedPasteMode;
export const paste = (id: string, text: string) => { const screen = all.get(id); screen?.terminal.paste(linesOf(text) > 1 && runsEach(id) ? `${text.replace(/\n+$/, '')}\n` : text); screen?.terminal.focus(); };
const copy = (text: string) => navigator.clipboard.writeText(text).then(() => useUi.getState().say(t('Copied.')), () => useUi.getState().say(t('This could not be copied.'), true));
export function copyAll(id: string) {
  const buffer = all.get(id)?.terminal.buffer.active; if (!buffer) return;
  const lines: string[] = [];
  for (let at = 0; at < buffer.length; at += 1) { const line = buffer.getLine(at)!, text = line.translateToString(!buffer.getLine(at + 1)?.isWrapped); if (line.isWrapped && lines.length) lines[lines.length - 1] += text; else lines.push(text); }
  void copy(lines.join('\n').trimEnd());
}

// Copy, paste and stop as each system has them. False: the terminal does nothing with this key.
function keys(terminal: Terminal, event: KeyboardEvent) {
  if (isToggle(event)) return false;
  if (event.type !== 'keydown' || isMac() || !event.ctrlKey || event.altKey || event.metaKey) return true;
  if (!event.shiftKey && !/win/i.test(navigator.platform)) return true;
  if (event.code === 'KeyC' && (event.shiftKey || terminal.hasSelection())) {
    event.preventDefault();
    if (terminal.hasSelection()) { void copy(terminal.getSelection()); terminal.clearSelection(); }
    return false;
  }
  // The browser pastes, and the paste is looked at below.
  return event.code !== 'KeyV';
}

// An address in the text opens with a click, in the browser. Only http and https.
const ADDRESS = /https?:\/\/[^\s"'<>`{}|\\^\u0000-\u001f]+[^\s"'<>`{}|\\^.,;:!?)\]\u0000-\u001f]/g;
export const openAddress = (url: string) => { if (/^https?:\/\//i.test(url)) window.open(url, '_blank', 'noopener,noreferrer'); };
function links(terminal: Terminal) {
  terminal.registerLinkProvider({ provideLinks(row, tell) {
    const line = terminal.buffer.active.getLine(row - 1), text = line?.translateToString(true) || '', found: ILink[] = [];
    // Wide letters take two places, so each letter's place is counted.
    const place: number[] = []; if (line) for (let x = 0; x < line.length; x += 1) { const cell = line.getCell(x); if (cell?.getWidth()) for (let at = 0; at < (cell.getChars().length || 1); at += 1) place.push(x + 1); }
    for (const match of text.matchAll(ADDRESS)) found.push({ text: match[0], range: { start: { x: place[match.index], y: row }, end: { x: place[match.index + match[0].length - 1], y: row } }, activate: () => openAddress(match[0]) });
    tell(found.length ? found : undefined);
  } });
}

function make(id: string): Screen {
  const element = document.createElement('div'); element.className = 'tw-screen';
  const terminal = new Terminal({
    theme: theme(), fontFamily: token('--mono') || 'monospace', fontSize: 13, lineHeight: 1.25, scrollback: 10_000, cursorBlink: false, macOptionIsMeta: false,
    // An address behind other words is shown first.
    linkHandler: { activate: (_event, url) => { if (/^https?:\/\//i.test(url)) answer({ kind: 'link', url }); }, allowNonHttpProtocols: false },
  });
  const fit = new FitAddon(); terminal.loadAddon(fit); links(terminal);
  const screen: Screen = { terminal, fit, element, quiet: false, told: '', tell: 0 };
  terminal.attachCustomKeyEventHandler(event => keys(terminal, event));
  terminal.onData(text => { if (!screen.quiet && useTerminals.getState().terms.find(item => item.id === id)?.state === 'open') void type(id, text); });
  element.addEventListener('paste', event => {
    event.preventDefault(); event.stopPropagation();
    const text = harmless(event.clipboardData?.getData('text/plain') || ''); if (!text) return;
    if (linesOf(text) > 1) answer({ kind: 'paste', id, text }); else paste(id, text.replace(/\n+$/, ''));
  }, true);
  // The terminal's keys are its own: Ctrl+K or Ctrl+B there is for the program, not for Rex Desk.
  element.addEventListener('keydown', event => { if (!isToggle(event)) event.stopPropagation(); });
  all.set(id, screen);
  return screen;
}

// Text comes faster than it is drawn: the stream waits then, and the program with it.
let waiting = 0;
const MOST_WAITING = 512 * 1024;
/** old: kept text of before, drawn anew from its start. Until the end of it nothing is sent, or old questions in it would be answered again. */
export async function write(id: string, text: string, old: boolean) {
  const screen = all.get(id) || make(id);
  if (old) { screen.quiet = true; screen.terminal.reset(); }
  waiting += text.length;
  const drawn = new Promise<void>(done => screen.terminal.write(text, () => { waiting -= text.length; done(); }));
  if (waiting > MOST_WAITING) await drawn;
}
/** That was all of the kept text. */
export const drawn = () => { for (const screen of all.values()) screen.terminal.write('', () => { screen.quiet = false; }); };
export function keep(ids: string[]) {
  for (const id of ids) if (!all.has(id)) make(id);
  for (const [id, screen] of all) if (!ids.includes(id)) { clearTimeout(screen.tell); screen.terminal.dispose(); screen.element.remove(); all.delete(id); }
}

/** Puts a terminal into the window; gives back what takes it out again. */
export function attach(id: string, host: HTMLElement) {
  const screen = all.get(id); if (!screen) return () => {};
  host.append(screen.element);
  if (!screen.terminal.element) screen.terminal.open(screen.element);
  refit(id);
  const seen = new ResizeObserver(() => refit(id)); seen.observe(host);
  return () => { seen.disconnect(); screen.element.remove(); };
}
export function refit(id: string) {
  const screen = all.get(id); if (!screen?.element.offsetParent) return;
  screen.fit.fit();
  const { cols, rows } = screen.terminal, size = `${cols}x${rows}`; last = { cols, rows };
  if (screen.told === size) return;
  // While the window is being pulled, only the size it ends with counts.
  screen.told = size; clearTimeout(screen.tell); screen.tell = window.setTimeout(() => resize(id, cols, rows), 80);
}
export const focus = (id: string) => all.get(id)?.terminal.focus();
export const name = (id: string, text: string) => all.get(id)?.terminal.textarea?.setAttribute('aria-label', text);
