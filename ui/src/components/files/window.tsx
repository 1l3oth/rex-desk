import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { create } from 'zustand';
import { api } from '../../lib/api';
import { askWindow, detachedHere, homePath } from '../../lib/detach';
import { t } from '../../lib/i18n';
import { phone } from '../../lib/keyboard';
import { markdown } from '../../lib/rich';
import { useUi } from '../../lib/ui-store';
import { askConfirm } from './confirm';
import { usePhone } from '../controls';
import { codeMirror, extOf } from './codemirror';
import { queryClient } from '../../lib/query';
import { homeOf, useRefs, useRefsOf, type Ref } from '../../lib/refs';
import type { Snapshot } from '../../lib/types';
import { PanelIcon, ProjectList, setList, toggleRef, useList, useProject, within } from './list';

export type FileKind = 'text' | 'markdown' | 'html' | 'csv' | 'image' | 'video' | 'audio' | 'pdf' | 'sheet' | 'doc' | 'binary' | string;
export type FileInfo = { path: string; name: string; kind: FileKind; size: number; mtime: number; text?: string; editable?: boolean; formattable?: boolean; ext?: string; line?: number; endLine?: number };
export type Mode = 'code' | 'preview' | 'split';
type Book = { sheets: { name: string; rows: string[][]; more?: boolean }[] };
type Tab = FileInfo & { saved: string; view: Mode; line: number; endLine: number; page: string; sheet: number; book?: Book; bookError?: string };
export type Pic = { src: string; alt?: string };
export type Place = 'side' | 'right' | 'left' | 'top' | 'center' | 'corner' | 'big';
export type OpenOptions = { line?: number; endLine?: number; run?: string; room?: string; view?: Mode | ''; front?: boolean };

// second: the tab in the other pane when split (-1: one pane); focusRight: the active tab is in the right pane; rev: bumps on every edit.
type Store = {
  tabs: Tab[]; active: number; second: number; focusRight: boolean; shown: boolean; big: boolean; rev: number;
  image: { list: Pic[]; index: number } | null; page: { src: string; title: string } | null;
};
export const useFiles = create<Store>(() => ({ tabs: [], active: -1, second: -1, focusRight: false, shown: false, big: false, rev: 0, image: null, page: null }));
const st = () => useFiles.getState();
const put = (patch: Partial<Store>) => useFiles.setState(patch);
const redraw = () => put({ tabs: [...st().tabs], rev: st().rev + 1 });
const toast = (text: string, bad = false) => useUi.getState().say(text, bad);

type CM = {
  getValue(): string; setValue(text: string): void; getCursor(): unknown; setCursor(at: unknown): void; getScrollInfo(): { top: number }; scrollTo(x: null, y: number): void;
  operation(run: () => void): void; refresh(): void; focus(): void; on(name: string, run: () => void): void; getWrapperElement(): HTMLElement; lineCount(): number;
  addLineClass(line: number, where: string, name: string): void; removeLineClass(line: number, where: string, name: string): void; scrollIntoView(range: unknown, margin: number): void;
};
type Editor = { cm: CM | null; ready: Promise<CM | null>; marked: number[] };
const editors = new Map<string, Editor>();
// Key and sign-in files (src/project-files.js) never go in a message.
const KEYS = /^((?!\.env\.(example|sample|template)$)(.*\.env|\.env\..*)|\.envrc|\.ssh|\.aws|\.git-credentials|\.?credentials\.json|auth\.json|\.npmrc|\.netrc|\.pgpass|id_(rsa|dsa|ed25519|ecdsa)(\..*)?|.*\.(pem|key|p12|pfx|ppk|keystore))$/i;
const PREVIEW = new Set(['markdown', 'html', 'csv']);
// Every window of the app shares this storage, so a chat in a window of its own keeps its own list of files, and its own place for them.
const SAVED = detachedHere ? `rex-desk-files:${homePath}` : 'rex-desk-files', GEO = detachedHere ? 'rex-desk-files-geo-chat' : 'rex-desk-files-geo', DODGE = 'rex-desk-files-dodge';

const dirty = (tab: Tab) => { const cm = editors.get(tab.path)?.cm; return Boolean(cm && tab.editable && cm.getValue() !== tab.saved); };
// The desktop app asks each of its windows before it loads the desk anew (LOOK in desktop/src-tauri/src/door.rs): "+" and the name of a file with text nobody saved.
if (typeof window !== 'undefined') (window as unknown as { rexUnsaved?: () => string }).rexUnsaved = () => { const tab = st().tabs.find(dirty); return tab ? `+${encodeURIComponent(shortName(tab.name)).replaceAll("'", '%27')}` : ''; };
const textOf = (tab: Tab) => editors.get(tab.path)?.cm?.getValue() ?? tab.text ?? '';
const shortName = (name: string) => name.replace(/^[0-9]{10,}-/, '');
// The popped-out window (/files) keeps its own tabs: it never writes the main window's saved list.
let alone = false;
// Whether the project list is on the screen: beside the file, or in its place in a small window.
let narrow = innerWidth < 640;
const listed = () => { const { open, cover } = useList.getState(); return narrow ? cover : open; };
const remember = () => { if (alone) return; const { tabs, active, shown } = st(); try { if (detachedHere && !tabs.length) localStorage.removeItem(SAVED); else localStorage.setItem(SAVED, JSON.stringify({ paths: tabs.map(tab => tab.path), active, shown })); } catch { /* private window */ } };
// The editor speaks in \n only. A file with Windows line ends would else count as changed the moment it is opened.
const inLines = (text = '') => text.replace(/\r\n?/g, '\n');
const asTab = (info: FileInfo, view: Mode | '', page = ''): Tab => ({ ...info, saved: inLines(info.text), page, sheet: 0, line: 0, endLine: 0, view: view || (page || info.kind === 'markdown' ? 'preview' : 'code') });
const refreshActive = () => editors.get(st().tabs[st().active]?.path)?.cm?.refresh();

// Once popped out, new files go to that one window; it pings every 2 s, and 5 s of silence means closed.
const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('rex-files') : null;
let poppedAt = 0, popWindow: Window | null = null;
const popped = () => !alone && Date.now() - poppedAt < 5000;
channel?.addEventListener('message', event => {
  const data = event.data || {};
  if (data.type === 'here') poppedAt = data.open ? Date.now() : 0;
  else if (data.type === 'open' && alone) { if (data.options?.front !== false) window.focus(); void openFile(data.path, data.options || {}); }
  else if (data.type === 'ref' && !alone && !detachedHere && data.ref?.path) void takeRef(data.ref);
  else if (data.type === 'say' && alone) useUi.getState().say(data.text, data.bad);
  else if (data.type === 'ask' && alone) channel!.postMessage({ type: 'here', open: true });
});
channel?.postMessage({ type: 'ask' });
// The same way in as from the list here, and the answer is told in the window where the person pressed.
async function takeRef(ref: Ref) {
  const say = (text: string, bad = false) => channel?.postMessage({ type: 'say', text, bad }), away = homeOf(queryClient.getQueryData<Snapshot>(['state']), useRefs.getState().box?.chat || '').away;
  try { if (await toggleRef({ path: ref.project, name: ref.projectName }, ref, away, true, say)) say(t`${ref.name} is in your message.`); }
  catch (error) { say((error as Error).message, true); }
}
// The file window in a window of its own has no message box: the main window puts it in its chat.
export function sendRef(ref: Ref) { if (!alone || !channel) return false; channel.postMessage({ type: 'ref', ref }); return true; }
// Only the desktop app can raise another of its windows; a browser lets the page that opened it do so.
function popFront() {
  if ((window as unknown as { __REX_SHELL?: string }).__REX_SHELL) { askWindow('files'); return; }
  try { if (popWindow && !popWindow.closed) popWindow.focus(); } catch { /* another app's window */ }
}

// A file the person clicked also brings the popped-out window to the front (front); one an agent opens never takes the keyboard from them.
export async function openFile(input: string, { line = 0, endLine = 0, run = '', room = '', view = '', front = true }: OpenOptions = {}) {
  if (popped()) { channel!.postMessage({ type: 'open', path: input, options: { line, endLine, run, room, view, front } }); if (front) popFront(); return; }
  try {
    const info = await api<FileInfo>(`/files/open?path=${encodeURIComponent(input)}${run ? `&run=${encodeURIComponent(run)}` : ''}${room ? `&room=${encodeURIComponent(room)}` : ''}`);
    const { tabs } = st(), page = /^\/artifacts\//.test(input) ? input : '';
    let index = tabs.findIndex(tab => tab.path === info.path);
    if (index < 0) { tabs.push(asTab(info, view, page)); index = tabs.length - 1; }
    else if (view) tabs[index].view = view;
    const tab = tabs[index]; tab.line = line || info.line || 0; tab.endLine = (line ? endLine : info.endLine) || 0;
    if (tab.line && tab.view === 'preview' && !page) tab.view = 'code';
    show(index); put({ shown: true }); useList.setState({ cover: false }); remember(); redraw();
  } catch (error) { toast((error as Error).message, true); }
}
export const openImage = (src: string, list: Pic[] = []) => {
  const all = list.some(item => item.src === src) ? list : [{ src, alt: '' }];
  put({ image: { list: all, index: Math.max(0, all.findIndex(item => item.src === src)) } });
};
// The same address with ?download=1: the server sends it as a file to save, on this computer, another of the person's computers or the phone.
export const downloadUrl = (src: string) => `${src}${src.includes('?') ? '&' : '?'}download=1`;
// A page an agent made opens full screen in a sandbox with no access to Rex Desk. Only addresses of this server open.
export const openPage = (src: string, title = t('Explanation')) => { if (/^\/(?!\/)/.test(src)) put({ page: { src, title } }); };

function show(index: number) {
  const { second, active, focusRight } = st();
  if (index === second) put({ second: active, focusRight: !focusRight });
  put({ active: index });
}
async function closeTab(index: number) {
  const first = st().tabs[index]; if (!first) return;
  if (dirty(first) && !await askConfirm(t`${first.name} has changes that are not saved. Close it anyway?`)) return;
  // Other tabs may have opened or closed while the box was up, so find this tab again.
  const tabs = st().tabs; index = tabs.indexOf(first); if (index < 0) return;
  editors.delete(first.path);
  let { active, second, focusRight, shown } = st();
  tabs.splice(index, 1);
  if (index === active && second >= 0) { active = second; second = -1; focusRight = false; }
  else if (index === second) { second = -1; focusRight = false; }
  if (second > index) second -= 1;
  if (active > index) active -= 1;
  if (active >= tabs.length) active = tabs.length - 1;
  if (!tabs.length && !listed()) { shown = false; if (alone) { window.close(); return; } }
  put({ active, second, focusRight, shown }); remember(); redraw();
}
function clearAll() { editors.clear(); useList.setState({ cover: false }); put({ tabs: [], active: -1, second: -1, focusRight: false, shown: false }); remember(); }

export const unsavedFile = (path: string) => st().tabs.some(tab => tab.path === path && dirty(tab));
export async function saveFile(path: string) { const tab = st().tabs.find(item => item.path === path); if (tab) await save(tab); }
async function save(tab: Tab, force = false): Promise<void> {
  const cm = editors.get(tab.path)?.cm; if (!cm) return;
  const text = cm.getValue();
  try {
    const result = await api<{ mtime: number }>('/files/save', { method: 'POST', data: { path: tab.path, text, mtime: tab.mtime, force } });
    tab.saved = text; tab.text = text; tab.mtime = result.mtime; toast(t`Saved ${tab.name}.`); redraw();
  } catch (error) {
    if (/changed this file after you opened it/.test((error as Error).message)) { if (await askConfirm(t`${tab.name} changed on disk after you opened it. Save your version over it?`)) return save(tab, true); return; }
    toast((error as Error).message, true);
  }
}
async function format(tab: Tab) {
  const cm = editors.get(tab.path)?.cm; if (!cm) return;
  try {
    const done = await api<{ text: string }>('/files/format', { method: 'POST', data: { path: tab.path, text: cm.getValue() } }), text = inLines(done.text);
    if (text === cm.getValue()) { toast(t('Already formatted.')); return; }
    const cursor = cm.getCursor(), top = cm.getScrollInfo().top;
    cm.operation(() => { cm.setValue(text); cm.setCursor(cursor); cm.scrollTo(null, top); });
    toast(t('Formatted with Prettier. Save to keep it.')); redraw();
  } catch (error) { toast((error as Error).message.split('\n')[0], true); }
}
async function reload(tab: Tab) {
  if (dirty(tab) && !await askConfirm(t`Throw away your changes to ${tab.name} and load it from disk?`)) return;
  const info = await api<FileInfo>(`/files/open?path=${encodeURIComponent(tab.path)}`);
  Object.assign(tab, info, { saved: inLines(info.text), book: undefined, bookError: undefined }); editors.get(tab.path)?.cm?.setValue(info.text ?? '');
  redraw();
}
function split(index?: number) {
  const { tabs, active, second } = st();
  if (index === undefined) index = tabs.findIndex((_, at) => at !== active);
  if (index < 0 || index === active) { toast(t('Open another file first, then split.')); return; }
  if (index === second) return;
  put({ second: active, active: index, focusRight: true }); remember(); redraw();
}

function editorOf(tab: Tab): Editor {
  let item = editors.get(tab.path); if (item) return item;
  const made: Editor = { cm: null, marked: [], ready: Promise.resolve(null) };
  made.ready = codeMirror(extOf(tab.name)).catch(() => null).then(mode => {
    const make = (window as unknown as { CodeMirror?: (host: HTMLElement, options: object) => CM }).CodeMirror; if (!make) return null;
    const cm = make(document.createElement('div'), { value: tab.text ?? '', mode, lineNumbers: true, matchBrackets: true, autoCloseBrackets: true, styleActiveLine: true, indentUnit: 2, tabSize: 2, lineWrapping: tab.kind === 'markdown',
      extraKeys: { 'Ctrl-S': () => void save(tab), 'Cmd-S': () => void save(tab), 'Shift-Alt-F': () => void format(tab), 'Alt-G': 'jumpToLine' } });
    cm.on('change', () => put({ rev: st().rev + 1 }));
    made.cm = cm; return cm;
  });
  editors.set(tab.path, made); item = made; return item;
}
function mark(tab: Tab, item: Editor) {
  const cm = item.cm; if (!cm) return;
  if (tab.line) {
    const first = tab.line - 1, last = Math.max(first, (tab.endLine || tab.line) - 1);
    for (const marked of item.marked) cm.removeLineClass(marked, 'background', 'fw-hit'); item.marked = [];
    for (let at = first; at <= last && at < cm.lineCount(); at++) { cm.addLineClass(at, 'background', 'fw-hit'); item.marked.push(at); }
    cm.setCursor({ line: first, ch: 0 }); cm.scrollIntoView({ from: { line: first, ch: 0 }, to: { line: Math.min(last, first + 30), ch: 0 } }, 120);
    if (last === first) setTimeout(() => cm.removeLineClass(first, 'background', 'fw-hit'), 2400);
    tab.line = 0; tab.endLine = 0;
  }
  // Only when the person is already in the file window: after a click in the chat the next words are for the chat, never typed into the file.
  // Someone walking through the project list stays in it: the next key would else be typed into the file.
  if ((alone || box()?.contains(document.activeElement)) && !document.activeElement?.closest('.fl')) cm.focus();
}

// The editor keeps its undo history while its tab is out of sight: only its element moves between panes.
function EditorHost({ tab, hidden }: { tab: Tab; hidden: boolean }) {
  const host = useRef<HTMLDivElement>(null), [failed, setFailed] = useState(false), line = tab.line;
  useEffect(() => {
    const box = host.current!, item = editorOf(tab); let alive = true;
    void item.ready.then(cm => {
      if (!alive) return; if (!cm) { setFailed(true); return; }
      const element = cm.getWrapperElement(); if (element.parentElement !== box) box.append(element);
      if (!box.classList.contains('hidden')) { cm.refresh(); mark(tab, item); }
    });
    return () => { alive = false; const element = editors.get(tab.path)?.cm?.getWrapperElement(); if (element?.parentElement === box) element.remove(); };
  }, [tab]);
  useEffect(() => { const item = editors.get(tab.path); if (!hidden && item?.cm) { item.cm.refresh(); mark(tab, item); } }, [hidden, line, tab]);
  return <div ref={host} className={`fw-editor${hidden ? ' hidden' : ''}`}>{failed ? <p className="fw-note">{t('The editor did not load.')}</p> : null}</div>;
}

const raw = (tab: Tab, extra = '') => `/api/files/raw?path=${encodeURIComponent(tab.path)}${extra}`;
const size = (bytes: number) => bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : bytes >= 1024 ? `${Math.round(bytes / 1024)} KB` : `${bytes} B`;
const ICON: Record<string, string> = { image: 'IMG', video: 'VID', audio: 'AUD', pdf: 'PDF', sheet: 'XLS', doc: 'DOC', markdown: 'MD', html: 'HTML', csv: 'CSV', binary: 'BIN' };
const Table = ({ rows }: { rows: string[][] }) => <div className="fw-table-wrap"><table className="fw-table"><tbody>{rows.map((row, index) => <tr key={index}><th>{index + 1}</th>{row.map((cell, at) => <td key={at}>{cell}</td>)}</tr>)}</tbody></table></div>;

function Preview({ tab }: { tab: Tab }) {
  const text = textOf(tab);
  if (tab.kind === 'markdown') return <div className="fw-md md" dangerouslySetInnerHTML={{ __html: markdown(text) }} />;
  if (tab.kind === 'html') return <><iframe className="fw-frame" src={tab.page ? `${tab.page}${tab.page.includes('?') ? '&' : '?'}v=${tab.mtime}` : raw(tab, `&v=${tab.mtime}`)} title={t`Preview of ${tab.name}`} sandbox="allow-scripts" />{dirty(tab) ? <p className="fw-note">{t('The preview shows the saved file. Save to see your changes.')}</p> : null}</>;
  if (tab.kind === 'csv') return <Table rows={text.split(/\r?\n/).filter(Boolean).slice(0, 1000).map(line => line.split(tab.ext === '.tsv' ? '\t' : /,(?=(?:[^"]*"[^"]*")*[^"]*$)/).map(cell => cell.replace(/^"|"$/g, '').replaceAll('""', '"')))} />;
  return null;
}
function Sheet({ tab }: { tab: Tab }) {
  useEffect(() => {
    if (tab.book || tab.bookError) return;
    api<Book>(`/files/sheet?path=${encodeURIComponent(tab.path)}`).then(book => { tab.book = book; redraw(); }, (error: Error) => { tab.bookError = error.message; redraw(); });
  }, [tab, tab.book, tab.bookError]);
  if (tab.bookError) return <div className="fw-empty"><p>{tab.bookError}</p></div>;
  if (!tab.book) return <div className="fw-sheet"><p className="muted">{t('Reading the workbook…')}</p></div>;
  const sheet = tab.book.sheets[tab.sheet] || tab.book.sheets[0];
  return (
    <div className="fw-sheet">
      {tab.book.sheets.length > 1 ? <div className="fw-sheets">{tab.book.sheets.map((item, index) => <button key={index} type="button" className={`tab ${index === tab.sheet ? 'on' : ''}`} onClick={() => { tab.sheet = index; redraw(); }}>{item.name}</button>)}</div> : null}
      {sheet?.rows.length ? <Table rows={sheet.rows} /> : <p className="muted">{t('This sheet is empty.')}</p>}
      {sheet?.more ? <p className="fw-note">{t('Only the first 1000 rows and 60 columns show here. Open it in Excel for all of it.')}</p> : null}
      <p className="fw-note">{t('Read only. Open it in its program to change it.')}</p>
    </div>
  );
}
async function reveal(tab: Tab, how: 'app' | 'folder') { try { await api('/files/reveal', { method: 'POST', data: { path: tab.path, how } }); } catch (error) { toast((error as Error).message, true); } }
function Viewer({ tab }: { tab: Tab }) {
  const src = raw(tab, `&v=${tab.mtime}`);
  if (tab.kind === 'image') return <div className="fw-media"><img src={src} alt={tab.name} /></div>;
  if (tab.kind === 'video') return <div className="fw-media"><video src={src} controls preload="metadata" /></div>;
  if (tab.kind === 'audio') return <div className="fw-media"><audio src={src} controls /></div>;
  if (tab.kind === 'pdf') return <iframe className="fw-frame" src={src} title={tab.name} />;
  if (tab.kind === 'doc') return <iframe className="fw-frame" src={`/api/files/doc?path=${encodeURIComponent(tab.path)}&v=${tab.mtime}`} title={tab.name} sandbox="" />;
  if (tab.kind === 'sheet') return <Sheet tab={tab} />;
  return <div className="fw-empty"><b>{tab.name}</b><p>{t`${tab.kind === 'binary' ? t('This kind of file has no viewer here.') : t('This file is too big to edit here.')} Open it in its program, or download it.`}</p><div className="row"><button type="button" className="btn primary small" onClick={() => void reveal(tab, 'app')}>{t('Open in its program')}</button><a className="btn small" href={raw(tab, '&download=1')} download>{t('Download')}</a></div></div>;
}
function Pane({ tab, at, on }: { tab: Tab; at: 0 | 1; on: boolean }) {
  const className = `fw-pane${on ? ' on' : ''}${tab.view === 'split' ? ' split' : ''}`;
  if (tab.editable) return <div className={className} data-pane={at} data-path={tab.path}><EditorHost tab={tab} hidden={tab.view === 'preview'} />{tab.view !== 'code' ? <div className="fw-view"><Preview tab={tab} /></div> : null}</div>;
  // A page too big to edit still shows in the sandboxed preview; only editing has the size limit.
  return <div className={className} data-pane={at} data-path={tab.path}><div className="fw-view">{tab.kind === 'html' ? <Preview tab={tab} /> : <Viewer tab={tab} />}</div></div>;
}

const MIN_W = 420, MIN_H = 260;
export type Geo = { x: number; y: number; w: number; h: number };
let dodged: { big: boolean; at: Geo; hid: boolean; over?: boolean } | null = null; // over: it sits above the message box and keeps its bottom there
// The terminal window (terminal/window.tsx) wears the same frame.
const box = () => document.querySelector<HTMLElement>('section.fw:not(.tw)');
const loadGeo = (): Geo | null => { try { return JSON.parse(localStorage.getItem(GEO) || 'null'); } catch { return null; } };
const saveGeo = (geo: Geo) => { try { localStorage.setItem(GEO, JSON.stringify(geo)); } catch { /* private window */ } };
export const topEdge = () => !alone && document.documentElement.classList.contains('has-win-bar') ? 44 : 0;
export const setStyle = (node: HTMLElement, at: Geo) => Object.assign(node.style, { left: `${at.x}px`, top: `${at.y}px`, width: `${at.w}px`, height: `${at.h}px`, right: 'auto', bottom: 'auto' });
function fit(geo: Geo, minW = MIN_W): Geo {
  const top = topEdge(), w = Math.min(Math.max(geo.w, minW), innerWidth - 16), h = Math.min(Math.max(geo.h, MIN_H), innerHeight - 16 - top);
  return { w, h, x: Math.min(Math.max(geo.x, 8 - w + 120), innerWidth - 120), y: Math.min(Math.max(geo.y, top), innerHeight - 40) };
}
// A small window (a chat of its own) has no room beside the chat: the file sits above the message box. A phone gives it the whole screen.
const small = () => innerWidth < 640;
// All the room above the message box, or null when there is too little to read anything.
function above(): Geo | null {
  // A chat's own window has its name and its close button at the top: the file starts under them.
  const head = detachedHere ? document.querySelector('.float-top')?.getBoundingClientRect().bottom ?? 0 : 0;
  const { main, side, composer, W, H } = layout(), y = Math.max(8, topEdge(), head), x = (main?.left ?? 0) + 8, h = (composer?.top ?? H) - 8 - y;
  return h < 160 ? null : { x, y, w: Math.min(main?.right ?? W, side && side.left > x + 280 ? side.left : W) - 8 - x, h };
}
function place() {
  const node = box(); if (!node || alone) return;
  const geo = st().big || small() ? null : loadGeo();
  for (const key of ['left', 'top', 'width', 'height', 'right', 'bottom'] as const) node.style[key] = '';
  const over = !st().big && small() && !phone() ? above() : null; if (over) setStyle(node, over);
  // A saved place comes back whole on screen, at its own width, so the buttons at its top right stay reachable.
  if (geo) { const at = fit(geo, 280); setStyle(node, { ...at, x: Math.min(Math.max(at.x, 0), innerWidth - at.w) }); }
}
function setBox(geo: Geo, { keep = true, minW = MIN_W } = {}) {
  const node = box(); if (!node) return;
  put({ big: false }); node.classList.remove('big');
  const top = topEdge(), w = Math.min(Math.max(geo.w, minW), innerWidth - 16), h = Math.min(Math.max(geo.h, MIN_H), innerHeight - 16 - top);
  const at = { w, h, x: Math.min(Math.max(geo.x, 0), innerWidth - w), y: Math.max(top, Math.min(Math.max(geo.y, top), innerHeight - h)) };
  setStyle(node, at); if (keep) saveGeo(at);
  refreshActive();
}
export function layout() {
  const main = document.querySelector('.stage-main')?.getBoundingClientRect(), panel = document.querySelector('#side.on')?.getBoundingClientRect();
  // A closed side panel keeps its place just outside the window: it counts only when it is really on screen.
  const side = panel && panel.width > 0 && panel.right <= innerWidth + 1 ? panel : undefined;
  return { main, side, composer: document.getElementById('composer')?.getBoundingClientRect(), W: innerWidth, H: innerHeight };
}
export function placeWindow(where: Place) {
  dodged = null; if (alone) return;
  if (small()) { put({ big: false }); place(); return; }
  if (where === 'big') { put({ big: true }); place(); return; }
  const { side, W, H } = layout(), pad = 8;
  const geo = {
    side: () => { const x = side ? side.left : Math.max(W * 0.55, W - 560); return { x, y: pad, w: W - x - pad, h: H - 2 * pad }; },
    right: () => ({ x: W / 2, y: pad, w: W / 2 - pad, h: H - 2 * pad }),
    left: () => ({ x: pad, y: pad, w: W / 2 - pad, h: H - 2 * pad }),
    top: () => above() || { x: pad, y: pad, w: W - 2 * pad, h: H * 0.6 },
    center: () => { const w = Math.min(980, W - 32), h = Math.min(720, H - 32); return { x: (W - w) / 2, y: (H - h) / 2, w, h }; },
    corner: () => ({ x: W - 560 - pad, y: pad, w: 560, h: 400 }),
  }[where]?.();
  if (geo) setBox(geo, { minW: where === 'side' ? 280 : MIN_W });
}
const dodgeOn = () => { try { return localStorage.getItem(DODGE) !== 'off'; } catch { return true; } };
const overlap = (a: DOMRect, b: { left: number; right: number; top: number; bottom: number }) => Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
function dodge() {
  if (alone || !st().shown || dodged || !dodgeOn()) return;
  const node = box(); if (!node || node.classList.contains('hidden')) return;
  const rect = node.getBoundingClientRect(), { main, side, composer } = layout(); if (!main) return;
  const chat = { left: main.left, right: side ? side.left : main.right, top: main.top, bottom: main.bottom };
  if (!(overlap(rect, chat) > 0.12 * rect.width * rect.height || (composer && overlap(rect, composer) > 0))) return;
  // With the project list open the person works in both: it moves only off the message box itself, and to a place where both fit.
  const covers = Boolean(composer && overlap(rect, composer) > 0), both = listed() && !phone(); if (both && !covers) return;
  dodged = { big: st().big, at: { x: rect.left, y: rect.top, w: rect.width, h: rect.height }, hid: false };
  // Beside the chat when the side panel is open, else above the message box, so the file can be read while typing. A phone hides it: its keyboard takes that room.
  const room = phone() ? null : above();
  if (side && side.width >= 280 && !small() && !both) setBox({ x: side.left, y: 8, w: side.width - 8, h: innerHeight - 16 }, { keep: false, minW: 280 });
  else if (room) { dodged.over = true; put({ big: false }); node.classList.remove('big'); setStyle(node, room); refreshActive(); }
  else { dodged.hid = true; put({ shown: false }); remember(); }
}
let boxTop = 0;
// The message box grew or shrank (a long message, a picture, a sent message): a file above it ends where the box begins.
function follow() {
  if (alone || !st().shown || st().big || phone()) return;
  const node = box(), room = small() || dodged?.over ? above() : null; if (node && room) { setStyle(node, room); refreshActive(); }
  // Files put in the message make its box taller: a window that stood clear of it stays clear.
  const rect = node?.getBoundingClientRect(), top = layout().composer?.top ?? 0, was = boxTop; boxTop = top;
  if (!room && rect && was && top < was && rect.bottom <= was + 1 && rect.bottom > top - 8 && top - 8 - rect.top >= MIN_H) { setStyle(node!, { x: rect.left, y: rect.top, w: rect.width, h: top - 8 - rect.top }); refreshActive(); }
}
function undodge() {
  const before = dodged; if (!before) return; dodged = null;
  if (before.hid) { put({ shown: true }); remember(); }
  if (before.big) { put({ big: true }); place(); } else setBox(before.at, { keep: false, minW: 1 });
}
function startMove(event: PointerEvent) {
  const node = event.currentTarget as HTMLElement, target = event.target as HTMLElement;
  if (event.button !== 0 || st().big || innerWidth < 640) return;
  const edge = target.closest<HTMLElement>('.fw-rs')?.dataset.edge || '';
  const grab = !edge && target.closest('.fw-head,.fl-top') && !target.closest('button,a,input,summary');
  if (!edge && !grab) return;
  event.preventDefault();
  const start = node.getBoundingClientRect(), from = { x: event.clientX, y: event.clientY };
  node.classList.add('moving'); node.setPointerCapture(event.pointerId);
  const move = (next: PointerEvent) => {
    const dx = next.clientX - from.x, dy = next.clientY - from.y;
    let { left: x, top: y, width: w, height: h } = start;
    if (grab) { x += dx; y += dy; }
    if (edge.includes('e')) w += dx;
    if (edge.includes('s')) h += dy;
    if (edge.includes('w')) { const width = Math.max(w - dx, MIN_W); x += w - width; w = width; }
    if (edge.includes('n')) { const height = Math.max(h - dy, MIN_H); y += h - height; h = height; }
    setStyle(node, fit({ x, y, w, h })); refreshActive();
  };
  const stop = () => {
    node.classList.remove('moving'); node.removeEventListener('pointermove', move); node.removeEventListener('pointerup', stop); node.removeEventListener('pointercancel', stop);
    const rect = node.getBoundingClientRect(); saveGeo({ x: rect.left, y: rect.top, w: rect.width, h: rect.height });
  };
  node.addEventListener('pointermove', move); node.addEventListener('pointerup', stop); node.addEventListener('pointercancel', stop);
}
function focusPane(event: PointerEvent) {
  const pane = (event.target as HTMLElement).closest<HTMLElement>('.fw-pane'), { second, active, focusRight } = st(); if (!pane || second < 0) return;
  const right = pane.dataset.pane === '1'; if (right === focusRight) return;
  put({ active: second, second: active, focusRight: right });
}
// Scrolling over the window scrolls the window: when the part under the mouse cannot scroll further, the page behind stays still.
export function holdWheel(event: WheelEvent) {
  const node = event.currentTarget as HTMLElement;
  for (let at = event.target as HTMLElement | null; at && at !== node; at = at.parentElement) {
    const style = getComputedStyle(at), down = event.deltaY > 0, right = event.deltaX > 0;
    const canY = /(auto|scroll)/.test(style.overflowY) && at.scrollHeight > at.clientHeight + 1 && (down ? at.scrollTop + at.clientHeight < at.scrollHeight - 1 : at.scrollTop > 0);
    const canX = /(auto|scroll)/.test(style.overflowX) && at.scrollWidth > at.clientWidth + 1 && (right ? at.scrollLeft + at.clientWidth < at.scrollWidth - 1 : at.scrollLeft > 0);
    if ((event.deltaY && canY) || (event.deltaX && canX)) return;
  }
  event.preventDefault();
}

async function popout() {
  const { tabs, active } = st(), unsaved = tabs.filter(dirty);
  if (unsaved.length) { toast(t`Save ${unsaved.map(item => item.name).join(', ')} first, then open in its own window.`, true); return; }
  const paths = tabs.map(item => item.page || item.path), current = tabs[active]?.page || tabs[active]?.path || '';
  if (popped()) for (const path of paths) channel!.postMessage({ type: 'open', path, options: /^\/artifacts\//.test(path) ? { view: 'preview' } : {} });
  const page = `/files#${encodeURIComponent(JSON.stringify({ paths, active: current }))}`;
  const opened = popped() ? true : window.open(page, 'rexfiles', 'popup,width=1200,height=820');
  if (opened && opened !== true) { popWindow = opened; poppedAt = Date.now(); }
  // Where windows are blocked (an older desktop app, a strict browser), the page opens in the normal browser instead.
  if (!opened) { try { await api('/open-page', { method: 'POST', data: { path: page } }); toast(t('Opened in your browser.')); } catch (error) { toast((error as Error).message, true); return; } }
  clearAll();
}
async function closeAll() {
  const unsaved = st().tabs.filter(dirty);
  if (unsaved.length && !await askConfirm(t`${unsaved.map(item => item.name).join(', ')} not saved. Close all anyway?`)) return;
  if (alone) { window.close(); return; }
  clearAll();
}
/** Shows the project list; the first time the window opens above the message box, so both can be seen. */
export function showList() {
  undodge(); const fresh = !loadGeo() && !st().shown; useList.setState({ cover: true }); if (!narrow) setList({ open: true }); put({ shown: true });
  if (fresh && !small()) requestAnimationFrame(() => placeWindow('top'));
  requestAnimationFrame(() => box()?.querySelector<HTMLElement>('.fl-row[tabindex="0"], .fl-project')?.focus({ preventScroll: true }));
}
export const makeRoom = () => dodge();
const toggleBig = () => { dodged = null; put({ big: !st().big }); place(); refreshActive(); };

function Body() {
  const { tabs, active, second, focusRight } = useFiles(), tab = tabs[active], [dropping, setDropping] = useState(false);
  const other = second >= 0 ? tabs[second] : undefined;
  if (!tab) return <div className="fw-body"><div className="fw-empty"><b>{t('No file is open')}</b><p>{alone ? t('Press a file in the list to read it here.') : t('Press a file in the list to read it here, or drag it into your message.')}</p></div></div>;
  const left = other && focusRight ? other : tab, right = other ? (focusRight ? tab : other) : null;
  return (
    <div className={`fw-body${other ? ' two' : ''}${dropping ? ' dropping' : ''}`}
      onDragOver={event => { if (!event.dataTransfer.types.includes('text/x-fw-tab')) return; event.preventDefault(); setDropping(true); }}
      onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node)) setDropping(false); }}
      onDrop={event => {
        setDropping(false); if (!event.dataTransfer.types.includes('text/x-fw-tab')) return;
        const index = Number(event.dataTransfer.getData('text/x-fw-tab')); if (Number.isNaN(index)) return;
        event.preventDefault(); if (index === st().active && st().second < 0) split(); else split(index);
      }}>
      <Pane key={`0:${left.path}`} tab={left} at={0} on={Boolean(other) && !focusRight} />
      {right ? <Pane key={`1:${right.path}`} tab={right} at={1} on={focusRight} /> : <div className="fw-pane hidden" data-pane="1" />}
      <div className="fw-drop" aria-hidden="true">{t('Drop to open on the right')}</div>
    </div>
  );
}

export const showFiles = () => { undodge(); put({ shown: true }); remember(); };
export const useHiddenFiles = () => useFiles(state => (state.shown ? 0 : state.tabs.length));
// The way back to hidden files. A phone and a chat's own window have no room for it in a bar: there it is in "..." (chat/head.tsx).
export function useFilesInBar() { const narrow = usePhone(), page = document.documentElement.classList; return page.contains('has-win-bar') || (!page.contains('embed') && !narrow); }
export function FilesButton() {
  const { tabs, shown } = useFiles();
  if (shown || !tabs.length) return null;
  const unsaved = tabs.filter(dirty).length;
  return <button type="button" className="fw-pill" title={tabs.map(item => item.name).join(', ')} onClick={showFiles}><span className="fw-pill-w">{t('Files')}</span> <span className="fw-pill-n">{tabs.length}</span>{unsaved ? <span className="fw-dot" role="img" aria-label={t`${unsaved} not saved`} title={t`${unsaved} not saved`} /> : null}</button>;
}

export function FileWindow() {
  const { tabs, active, second, shown, big } = useFiles(), tab = tabs[active], node = useRef<HTMLElement>(null), [, setAway] = useState(0);
  const list = useList(), [small, setSmall] = useState(narrow), [tight, setTight] = useState(narrow), onList = small ? list.cover : list.open, any = tabs.length > 0 || (shown && (list.open || list.cover));
  const { chat, away: far, own, shown: project, projects } = useProject(any && shown), refs = useRefsOf(chat), onPhone = usePhone();
  const home = tab ? projects?.filter(item => item.here && within(item.path, tab.path) !== null).sort((left, right) => right.path.length - left.path.length)[0] : undefined;
  const tabPath = tab?.path;
  useLayoutEffect(() => {
    // The open file's tab stays in sight, whole, however small the window is.
    const open = node.current?.querySelector<HTMLElement>('.fw-tab.on'), bar = open?.parentElement; if (!open || !bar || !shown) return;
    const left = open.offsetLeft - bar.offsetLeft; if (left < bar.scrollLeft || left + open.offsetWidth > bar.scrollLeft + bar.clientWidth) bar.scrollLeft = left;
  }, [tabPath, shown, small, onList]);
  const inMessage = Boolean(tab && refs.some(ref => ref.path === tab.path)), ownPath = tab && project && home === project && (own || onList) ? within(project.path, tab.path) : null;
  useLayoutEffect(() => {
    const section = node.current; if (!section) return;
    const look = () => { if (!section.offsetWidth) return; narrow = section.offsetWidth < 560; setSmall(narrow); const { open, width } = useList.getState(); setTight(narrow || (open && section.offsetWidth - width < 600)); };
    look(); const size = new ResizeObserver(look); size.observe(section); return () => size.disconnect();
  }, [any, list.open, list.width]);
  // Follows the message box while the file is open. Opening another chat brings another box, so it is looked up again when the page changes.
  useLayoutEffect(() => {
    if (!shown || !any) return;
    let seen: Element | null = null;
    const size = new ResizeObserver(follow), look = () => { const now = document.getElementById('composer'); if (now === seen) return; size.disconnect(); seen = now; if (now) size.observe(now); };
    look(); addEventListener('hashchange', look); document.addEventListener('input', look);
    return () => { size.disconnect(); removeEventListener('hashchange', look); document.removeEventListener('input', look); };
  }, [shown, any]);
  useLayoutEffect(() => {
    const section = node.current; if (!section) return;
    place();
    // A press on one of its buttons is for that button: moving the window back first would take the button away from under the pointer.
    const undo = (event: PointerEvent) => { if (!(event.target as Element).closest('.fw-head button,.fw-bar button,.fw-bar a,.fw-bar summary,.fl,.fl-back')) undodge(); };
    section.addEventListener('pointerdown', undo, true); section.addEventListener('pointerdown', startMove); section.addEventListener('pointerdown', focusPane);
    section.addEventListener('wheel', holdWheel, { passive: false });
    return () => { section.removeEventListener('pointerdown', undo, true); section.removeEventListener('pointerdown', startMove); section.removeEventListener('pointerdown', focusPane); section.removeEventListener('wheel', holdWheel); };
  }, [any]);
  if (!any) return null;
  const away = dodgeOn(), act = (run: () => unknown) => () => { void Promise.resolve(run()).catch((error: Error) => toast(error.message, true)); };
  const closeMenu = (event: React.MouseEvent) => (event.currentTarget as HTMLElement).closest('details')?.removeAttribute('open');
  // On the page body, not in the app frame: the frame is zoomed by the text size, and the window is placed in screen pixels.
  return createPortal(
    <>
      <section ref={node} data-feature="files-window" className={`fw${big ? ' big' : ''}${onList ? ' listed' : ''}${tight ? ' tight' : ''}${small ? ' narrow' : ''}${shown && any ? '' : ' hidden'}`} style={{ '--list-w': `${list.width}px` } as React.CSSProperties} aria-label={t('Files')} onDoubleClick={event => { if ((event.target as HTMLElement).closest('.fw-head') && !(event.target as HTMLElement).closest('button')) toggleBig(); }}>
        {onList && shown ? <ProjectList narrow={small} alone={alone} /> : null}
        <div className="fw-head">
          {onList && !small ? null : <button type="button" className="fl-toggle" aria-pressed={onList} title={onList ? t('Hide the list') : t('Show the files of the project')} onClick={() => { if (small) useList.setState({ cover: !list.cover }); else setList({ open: true }); }}><PanelIcon /><span>{small ? t('Files') : t('Project files')}</span></button>}
          <div className="fw-tabs" role="tablist">
            {tabs.map((item, index) => (
              <div key={item.path} className={`fw-tab ${index === active ? 'on' : ''} ${index === second ? 'twin' : ''}`} role="tab" aria-selected={index === active}>
                <button type="button" className="fw-tab-name" draggable title={item.path} onDragStart={event => { event.dataTransfer.setData('text/x-fw-tab', String(index)); event.dataTransfer.effectAllowed = 'move'; }} onClick={() => { show(index); useList.setState({ cover: false }); remember(); redraw(); }}>
                  {ICON[item.kind] ? <span className="fw-k">{ICON[item.kind]}</span> : null}<span className="fw-tab-text">{shortName(item.name)}</span>{dirty(item) ? <span className="fw-dot" aria-label={t('not saved')} /> : null}
                </button>
                <button type="button" className="fw-tab-x" onClick={() => void closeTab(index)} aria-label={t`Close ${item.name}`}>&#215;</button>
              </div>
            ))}
          </div>
          <div className="fw-wins">
            <button type="button" className={`fw-ic fw-away${away ? ' on' : ''}`} aria-pressed={away} title={t('Move out of the way while I type in the chat (on or off)')} aria-label={t('Move out of the way while I type')}
              onClick={() => { try { localStorage.setItem(DODGE, away ? 'off' : 'on'); } catch { /* private window */ } setAway(value => value + 1); toast(!away ? t('The window moves out of the way while you type.') : t('The window stays where it is while you type.')); }}>
              <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M2 5h9M8 2l3 3-3 3M14 11H5M8 8l-3 3 3 3" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
            </button>
            <button type="button" className="fw-ic" data-fw="popout" title={t('Open in its own window')} aria-label={t('Open in its own window')} onClick={act(popout)}>&#10697;</button>
            <button type="button" className="fw-ic" data-fw="big" title={t('Bigger or smaller (window)')} aria-label={t('Bigger or smaller')} onClick={toggleBig}>{big ? '⧉' : '▢'}</button>
            <button type="button" className="fw-ic" data-fw="hide" title={t('Hide (your tabs stay)')} aria-label={t('Hide the file window')} onClick={() => { put({ shown: false }); remember(); }}>&#8211;</button>
            <button type="button" className="fw-ic" title={t('Close all files')} aria-label={t('Close all files')} onClick={act(closeAll)}>&#215;</button>
          </div>
        </div>
        {tab ? <>
          <div className="fw-bar">
            <button type="button" className="fw-path" title={t('Copy the path')} onClick={act(async () => { await navigator.clipboard.writeText(tab.path); toast(t('Path copied.')); })}>{ownPath ?? tab.path}</button>
            <span className="muted small">{size(tab.size)}</span><span className="spacer" />
            {home && (chat || alone) && !(within(home.path, tab.path) || '').split('/').some(part => KEYS.test(part)) ? <button type="button" className="btn small fl-put" title={inMessage ? t('Take it out of your message') : t('Add to message')} aria-pressed={inMessage} onClick={act(() => toggleRef(home, { path: tab.path, name: tab.name, dir: false }, far))}>{inMessage ? tight ? t('Added') : t('In your message') : tight ? t('Add') : t('Add to message')}</button> : null}
            {PREVIEW.has(tab.kind) && tab.editable ? <div className="pseg fw-views">
              {(['code', 'preview', ...(tab.kind !== 'csv' ? ['split'] : [])] as Mode[]).map(view => <button key={view} type="button" className={`tab ${tab.view === view ? 'on' : ''}`} onClick={() => { tab.view = view; redraw(); }}>{view === 'code' ? t('Code') : view === 'preview' ? t('Preview') : t('Both')}</button>)}
            </div> : null}
            {tabs.length > 1 ? <button type="button" className="btn small quiet" title={second >= 0 ? t('Back to one file') : t('Two files side by side (or drag a tab to the right)')} onClick={() => { if (second >= 0) { put({ second: -1, focusRight: false }); remember(); } else split(); }}>{second >= 0 ? t('One pane') : t('Split')}</button> : null}
            {tab.editable && tab.formattable && !(tight && onList) ? <button type="button" className="btn small" title={t('Format with Prettier (Shift+Alt+F)')} onClick={act(() => format(tab))}>{t('Format')}</button> : null}
            {tab.editable ? <button type="button" className={`btn small ${dirty(tab) ? 'primary' : ''}`} title={t('Save (Ctrl+S)')} onClick={act(() => save(tab))}>{dirty(tab) ? t('Save') : t('Saved')}</button> : null}
            <details className="fw-more"><summary className="btn small" aria-label={t('More')}>&#8943;</summary><div className="fw-menu">
              {tight && onList ? <button type="button" onClick={event => { closeMenu(event); act(async () => { await navigator.clipboard.writeText(tab.path); toast(t('Path copied.')); })(); }}>{t('Copy the path')}</button> : null}
              {tight && onList && tab.editable && tab.formattable ? <button type="button" title={t('Format with Prettier (Shift+Alt+F)')} onClick={event => { closeMenu(event); act(() => format(tab))(); }}>{t('Format')}</button> : null}
              <button type="button" onClick={event => { closeMenu(event); act(() => reload(tab))(); }}>{t('Load again from disk')}</button>
              <button type="button" onClick={event => { closeMenu(event); void reveal(tab, 'app'); }}>{t('Open in its program')}</button>
              <button type="button" onClick={event => { closeMenu(event); void reveal(tab, 'folder'); }}>{t('Show in folder')}</button>
              <a href={raw(tab, '&download=1')} download>{t('Download')}</a>
            </div></details>
          </div>
          <Body />
        </> : <Body />}
        {onPhone && refs.length && !alone ? <div className="fl-back" role="status"><span>{t`${refs.length} in your message`}</span><button type="button" className="btn primary" onClick={() => { put({ shown: false }); remember(); }}>{t('Back to chat')}</button></div> : null}
        {['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'].map(edge => <div key={edge} className={`fw-rs fw-rs-${edge}`} data-edge={edge} aria-hidden="true" />)}
      </section>
    </>,
    document.body,
  );
}

// Page-wide wiring, once: Escape hides the window, typing in the chat moves it out of the way, unsaved edits guard the page, last visit's tabs come back hidden.
export function useFileWindow() {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape' && st().shown && box()?.contains(document.activeElement) && !document.querySelector('.CodeMirror-dialog')) { put({ shown: false }); remember(); } };
    // Only the person's own click or typing moves the file. The cursor alone does not: the app puts it back in the message box after every click
    // (homeFocus), so the Files button or a file link would open a file and hide it in the same moment. A phone has no such return: there a tap on the box counts.
    const inBox = (event: Event) => Boolean((event.target as Element | null)?.closest?.('#composer'));
    const onUse = (event: Event) => { if (inBox(event)) dodge(); };
    const onFocus = (event: FocusEvent) => { if (phone() && inBox(event)) dodge(); };
    const guard = (event: BeforeUnloadEvent) => { if (st().tabs.some(dirty)) { event.preventDefault(); event.returnValue = ''; } };
    const onResize = () => { if (dodged && !dodged.hid) dodged = null; place(); };
    document.addEventListener('keydown', onKey); document.addEventListener('focusin', onFocus); document.addEventListener('pointerdown', onUse); document.addEventListener('input', onUse); addEventListener('beforeunload', guard); addEventListener('resize', onResize);
    let saved: { paths?: string[]; active?: number } | null = null;
    try { saved = JSON.parse(localStorage.getItem(SAVED) || 'null'); } catch { /* private window */ }
    if (saved?.paths?.length && !st().tabs.length) void (async () => {
      const tabs: Tab[] = [];
      for (const path of saved!.paths!) { const info = await api<FileInfo>(`/files/open?path=${encodeURIComponent(path)}`).catch(() => null); if (info) tabs.push(asTab(info, '', /^\/artifacts\//.test(path) ? path : '')); }
      if (tabs.length && !st().tabs.length) put({ tabs, active: Math.min(Math.max(saved!.active ?? 0, 0), tabs.length - 1), shown: false });
    })();
    return () => { document.removeEventListener('keydown', onKey); document.removeEventListener('focusin', onFocus); document.removeEventListener('pointerdown', onUse); document.removeEventListener('input', onUse); removeEventListener('beforeunload', guard); removeEventListener('resize', onResize); };
  }, []);
}

// An agent's desk_file_window order: show, hide, close one or all, or move to a place.
export function fileWindowOrder({ action, place: where, file }: { action?: string; place?: Place; file?: string }) {
  const { tabs, active } = st();
  if (action === 'show' && tabs.length) { dodged = null; put({ shown: true }); remember(); }
  else if (action === 'hide') { dodged = null; put({ shown: false }); remember(); }
  else if (action === 'close' || action === 'close_all') {
    // A file with changes that are not saved stays open: the person decides about their own edits.
    const name = String(file || ''), match = (tab: Tab) => action === 'close_all' || (name ? tab.path.toLowerCase().endsWith(name.replace(/\//g, '\\').toLowerCase()) || tab.path.toLowerCase().endsWith(name.toLowerCase()) || tab.name === name : tabs.indexOf(tab) === active);
    for (let index = tabs.length - 1; index >= 0; index--) if (match(tabs[index]) && !dirty(tabs[index])) void closeTab(index);
  }
  if (where) { placeWindow(where); if (action === 'move' && !st().shown && st().tabs.length) { put({ shown: true }); remember(); } }
}

// The file window in a window of its own (/files): the files it was given arrive in the address (#{"paths":[...],"active":...}).
// It tells the main window every 2 s that it is open, so new files come here instead.
export function FilesAlone() {
  const { tabs, active } = useFiles(), note = useUi(state => state.toast);
  useEffect(() => {
    alone = true; document.body.classList.add('fw-alone'); put({ big: true, shown: true });
    let wanted: { paths?: string[]; active?: string } = {};
    try { wanted = JSON.parse(decodeURIComponent(location.hash.slice(1)) || '{}'); } catch { wanted = {}; }
    const here = (open: boolean) => channel?.postMessage({ type: 'here', open });
    here(true); const timer = setInterval(() => here(true), 2000);
    const gone = () => here(false);
    const guard = (event: BeforeUnloadEvent) => { if (st().tabs.some(dirty)) { event.preventDefault(); event.returnValue = ''; } };
    addEventListener('pagehide', gone); addEventListener('beforeunload', guard);
    void (async () => {
      for (const path of wanted.paths || []) await openFile(path, /^\/artifacts\//.test(path) ? { view: 'preview' } : {});
      const index = st().tabs.findIndex(tab => (tab.page || tab.path) === wanted.active); if (index >= 0) { show(index); redraw(); }
    })();
    return () => { clearInterval(timer); removeEventListener('pagehide', gone); removeEventListener('beforeunload', guard); };
  }, []);
  useEffect(() => { const tab = tabs[active]; document.title = tab ? t`${shortName(tab.name)} · Rex Desk` : t('Files · Rex Desk'); }, [tabs, active]);
  return <><FileWindow /><div id="toast" role="status" aria-live="polite" className={note ? `on${note.bad ? ' bad' : ''}` : ''}><span>{note?.text || ''}</span></div></>;
}
