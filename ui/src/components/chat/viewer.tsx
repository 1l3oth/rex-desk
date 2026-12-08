import { useEffect, useMemo, useRef, useState } from 'react';
import { create } from 'zustand';
import { api } from '../../lib/api';
import { t } from '../../lib/i18n';
import { markdown } from '../../lib/rich';
import { useSnapshot } from '../../lib/query';
import { useUi } from '../../lib/ui-store';
import '../../styles/island.css';

// The file viewer: a floating window of file tabs, a picture lightbox and a sandboxed page view.
// Any part of the page opens a file with openFile(path), a picture with openImage(src, list) or a page with openPage(src).

export type FileKind = 'text' | 'markdown' | 'html' | 'csv' | 'image' | 'video' | 'audio' | 'pdf' | 'sheet' | 'doc' | 'binary' | string;
export type FileInfo = { path: string; name: string; kind: FileKind; size: number; mtime: number; text?: string; editable?: boolean; formattable?: boolean; ext?: string; line?: number; endLine?: number };
type Mode = 'code' | 'preview' | 'split';
type Sheet = { name: string; rows: string[][]; more?: boolean };
type Tab = FileInfo & { saved: string; draft: string | null; view: Mode; line: number; endLine: number; page: string; sheet: number; book?: Sheet[]; bookError?: string };
export type Pic = { src: string; alt?: string };
export type Place = 'side' | 'right' | 'left' | 'top' | 'center' | 'corner' | 'big';
export type OpenOptions = { line?: number; endLine?: number; run?: string; room?: string; view?: Mode };

type Store = {
  tabs: Tab[]; active: number; shown: boolean; big: boolean; place: Place | '';
  image: { list: Pic[]; index: number } | null; page: { src: string; title: string } | null;
  set: (patch: Partial<Store>) => void;
};
const SAVED = 'rex-desk-files', GEO = 'rex-desk-files-geo';
export const useFiles = create<Store>(set => ({ tabs: [], active: -1, shown: false, big: false, place: '', image: null, page: null, set: patch => set(patch) }));
const store = () => useFiles.getState();
const say = (text: string, bad = false) => useUi.getState().say(text, bad);

const dirty = (tab: Tab) => Boolean(tab.editable && tab.draft !== null && tab.draft !== tab.saved);
const shortName = (name: string) => name.replace(/^[0-9]{10,}-/, '');
const remember = () => { const { tabs, active, shown } = store(); try { localStorage.setItem(SAVED, JSON.stringify({ paths: tabs.map(tab => tab.page || tab.path), active, shown })); } catch { /* storage blocked */ } };
const asTab = (info: FileInfo, view: Mode | '', page = ''): Tab => ({ ...info, saved: info.text ?? '', draft: null, page, sheet: 0, line: info.line || 0, endLine: info.endLine || 0, view: view || (page || info.kind === 'markdown' ? 'preview' : 'code') });
const replaceTab = (index: number, patch: Partial<Tab>) => useFiles.setState(state => ({ tabs: state.tabs.map((tab, at) => at === index ? { ...tab, ...patch } : tab) }));

// Open a file by path, or by an upload or artifact address, in the file window.
export async function openFile(input: string, { line = 0, endLine = 0, run = '', room = '', view }: OpenOptions = {}) {
  try {
    const info = await api<FileInfo>(`/files/open?path=${encodeURIComponent(input)}${run ? `&run=${encodeURIComponent(run)}` : ''}${room ? `&room=${encodeURIComponent(room)}` : ''}`);
    const page = /^\/artifacts\//.test(input) ? input : '';
    let { tabs } = store(), index = tabs.findIndex(tab => tab.path === info.path);
    if (index < 0) { tabs = [...tabs, asTab(info, view || '', page)]; index = tabs.length - 1; }
    else if (view) tabs = tabs.map((tab, at) => at === index ? { ...tab, view } : tab);
    const here = tabs[index], at = line || info.line || 0;
    tabs[index] = { ...here, line: at, endLine: (line ? endLine : info.endLine) || 0, view: at && here.view === 'preview' && !page ? 'code' : here.view };
    useFiles.setState({ tabs: [...tabs], active: index, shown: true });
    remember();
  } catch (error) { say((error as Error).message, true); }
}
export const openImage = (src: string, list: Pic[] = []) => {
  const all = list.some(item => item.src === src) ? list : [{ src, alt: '' }];
  store().set({ image: { list: all, index: Math.max(0, all.findIndex(item => item.src === src)) } });
};
// A page an agent made opens full screen in a sandbox with no access to Rex Desk. Only addresses of this server open.
export const openPage = (src: string, title = t('Explanation')) => { if (/^\/(?!\/)/.test(src)) store().set({ page: { src, title } }); };
// A hook so a component can hold the three openers.
export const useViewer = () => ({ openFile, openImage, openPage });

function closeTab(index: number, force = false): boolean {
  const { tabs, active } = store(), tab = tabs[index]; if (!tab) return true;
  if (!force && dirty(tab)) return false;
  const next = tabs.filter((_, at) => at !== index);
  useFiles.setState({ tabs: next, active: Math.min(index < active ? active - 1 : active, next.length - 1), shown: next.length ? store().shown : false });
  remember(); return true;
}

async function save(index: number, force = false): Promise<'saved' | 'conflict' | 'failed'> {
  const tab = store().tabs[index]; if (!tab || tab.draft === null) return 'saved';
  try {
    const result = await api<{ mtime: number }>('/files/save', { method: 'POST', data: { path: tab.path, text: tab.draft, mtime: tab.mtime, force } });
    replaceTab(index, { saved: tab.draft, text: tab.draft, mtime: result.mtime, draft: null }); say(t`Saved ${tab.name}.`); return 'saved';
  } catch (error) {
    if (/changed this file after you opened it/.test((error as Error).message)) return 'conflict';
    say((error as Error).message, true); return 'failed';
  }
}
async function format(index: number) {
  const tab = store().tabs[index]; if (!tab) return;
  const text = tab.draft ?? tab.saved;
  try {
    const result = await api<{ text: string }>('/files/format', { method: 'POST', data: { path: tab.path, text } });
    if (result.text === text) { say(t('Already formatted.')); return; }
    replaceTab(index, { draft: result.text }); say(t('Formatted with Prettier. Save to keep it.'));
  } catch (error) { say((error as Error).message.split('\n')[0], true); }
}
async function reload(index: number) {
  const tab = store().tabs[index]; if (!tab) return;
  try { const info = await api<FileInfo>(`/files/open?path=${encodeURIComponent(tab.path)}`); replaceTab(index, { ...info, saved: info.text ?? '', draft: null, book: undefined }); } catch (error) { say((error as Error).message, true); }
}

const raw = (tab: Tab, extra = '') => `/api/files/raw?path=${encodeURIComponent(tab.path)}${extra}`;
const bytes = (size: number) => size >= 1048576 ? `${(size / 1048576).toFixed(1)} MB` : size >= 1024 ? `${Math.round(size / 1024)} KB` : `${size} B`;
const KIND: Record<string, string> = { image: 'IMG', video: 'VID', audio: 'AUD', pdf: 'PDF', sheet: 'XLS', doc: 'DOC', markdown: 'MD', html: 'HTML', csv: 'CSV', binary: 'BIN' };
const PREVIEWS = new Set(['markdown', 'html', 'csv']);
const MAX_LINES = 5000;

const Icon = ({ name }: { name: 'close' | 'prev' | 'next' | 'zoom' | 'fit' | 'file' | 'save' | 'min' | 'big' | 'away' }) => {
  const paths = {
    close: <path d="M6 6l12 12M18 6 6 18" />, prev: <path d="M15 5l-7 7 7 7" />, next: <path d="M9 5l7 7-7 7" />,
    zoom: <><circle cx="11" cy="11" r="7" /><path d="M21 21l-4.5-4.5M11 8v6M8 11h6" /></>, fit: <><circle cx="11" cy="11" r="7" /><path d="M21 21l-4.5-4.5M8 11h6" /></>,
    file: <><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5" /></>, save: <path d="M12 4v11M7 10l5 5 5-5M5 20h14" />,
    min: <path d="M6 18h12" />, big: <path d="M5 9V5h4M19 9V5h-4M5 15v4h4M19 15v4h-4" />, away: <path d="M3 8h13M12 4l4 4-4 4M21 16H8M12 12l-4 4 4 4" />,
  }[name];
  return <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths}</svg>;
};

// Code and text with line numbers; the lines asked for (a link to line 40-52) stay marked and scrolled into view.
function Code({ text, line, endLine }: { text: string; line: number; endLine: number }) {
  const lines = useMemo(() => text.split(/\r?\n/), [text]);
  const hit = useRef<HTMLSpanElement>(null);
  useEffect(() => { hit.current?.scrollIntoView({ block: 'center' }); }, [line, text]);
  const last = Math.max(line, endLine || line), shown = lines.slice(0, MAX_LINES);
  return (
    <div className="fw-code" role="region" aria-label={t('Code')} tabIndex={0}>
      {shown.map((content, index) => {
        const number = index + 1, marked = line > 0 && number >= line && number <= last;
        return <div key={number} className={`fw-line${marked ? ' hit' : ''}`}><span className="fw-no" ref={number === line ? hit : undefined}>{number}</span><code>{content || ' '}</code></div>;
      })}
      {lines.length > MAX_LINES ? <p className="fw-note">{t`Only the first ${MAX_LINES} lines show here. Open it in its program for all of it.`}</p> : null}
    </div>
  );
}

const splitCsv = (text: string, tab: boolean) => text.split(/\r?\n/).filter(Boolean).slice(0, 1000).map(row => row.split(tab ? '\t' : /,(?=(?:[^"]*"[^"]*")*[^"]*$)/).map(cell => cell.replace(/^"|"$/g, '').replaceAll('""', '"')));
const Table = ({ rows }: { rows: string[][] }) => <div className="fw-table-wrap"><table className="fw-table"><tbody>{rows.map((row, index) => <tr key={index}><th>{index + 1}</th>{row.map((cell, at) => <td key={at}>{cell}</td>)}</tr>)}</tbody></table></div>;

function SheetView({ tab, index }: { tab: Tab; index: number }) {
  useEffect(() => {
    if (tab.book || tab.bookError) return;
    api<{ sheets: Sheet[] }>(`/files/sheet?path=${encodeURIComponent(tab.path)}`).then(book => replaceTab(index, { book: book.sheets })).catch(error => replaceTab(index, { bookError: (error as Error).message }));
  }, [tab.book, tab.bookError, tab.path, index]);
  if (tab.bookError) return <div className="fw-empty"><p>{tab.bookError}</p></div>;
  if (!tab.book) return <div className="fw-sheet"><p className="muted">{t('Reading the workbook…')}</p></div>;
  const sheet = tab.book[tab.sheet] || tab.book[0];
  return (
    <div className="fw-sheet">
      {tab.book.length > 1 ? <div className="seg fw-sheets" role="group" aria-label={t('Sheets')}>{tab.book.map((item, at) => <button key={at} type="button" aria-pressed={at === tab.sheet} onClick={() => replaceTab(index, { sheet: at })}>{item.name}</button>)}</div> : null}
      {sheet.rows.length ? <Table rows={sheet.rows} /> : <p className="muted">{t('This sheet is empty.')}</p>}
      {sheet.more ? <p className="fw-note">{t('Only the first 1000 rows and 60 columns show here. Open it in Excel for all of it.')}</p> : null}
      <p className="fw-note">{t('Read only. Open it in its program to change it.')}</p>
    </div>
  );
}

function Body({ tab, index }: { tab: Tab; index: number }) {
  const text = tab.draft ?? tab.saved;
  const [editing, setEditing] = useState(false);
  const src = raw(tab, `&v=${tab.mtime}`);
  const preview = (() => {
    if (tab.kind === 'markdown') return <div className="fw-md md" dangerouslySetInnerHTML={{ __html: markdown(text) }} />;
    if (tab.kind === 'html') return <><iframe className="fw-frame" src={tab.page ? `${tab.page}${tab.page.includes('?') ? '&' : '?'}v=${tab.mtime}` : src} title={t`Preview of ${tab.name}`} sandbox="allow-scripts" />{dirty(tab) ? <p className="fw-note">{t('The preview shows the saved file. Save to see your changes.')}</p> : null}</>;
    if (tab.kind === 'csv') return <Table rows={splitCsv(text, tab.ext === '.tsv')} />;
    return null;
  })();
  if (tab.editable) {
    const code = editing
      ? <textarea className="fw-edit" value={text} spellCheck={false} aria-label={t`Edit ${tab.name}`} onChange={event => replaceTab(index, { draft: event.target.value })} />
      : <Code text={text} line={tab.line} endLine={tab.endLine} />;
    return (
      <div className={`fw-panes ${tab.view}`}>
        {tab.view !== 'preview' ? <div className="fw-pane">{code}<button type="button" className="btn small quiet fw-editbtn" aria-pressed={editing} onClick={() => setEditing(!editing)}>{editing ? t('Reading view') : t('Edit')}</button></div> : null}
        {tab.view !== 'code' && preview ? <div className="fw-pane fw-view">{preview}</div> : null}
      </div>
    );
  }
  // A page too big to edit still shows in the sandboxed preview; only editing has the size limit.
  if (tab.kind === 'html') return <div className="fw-panes preview"><div className="fw-pane fw-view">{preview}</div></div>;
  const media = (() => {
    if (tab.kind === 'image') return <div className="fw-media"><img src={src} alt={tab.name} /></div>;
    if (tab.kind === 'video') return <div className="fw-media"><video src={src} controls preload="metadata" /></div>;
    if (tab.kind === 'audio') return <div className="fw-media"><audio src={src} controls /></div>;
    if (tab.kind === 'pdf') return <iframe className="fw-frame" src={src} title={tab.name} />;
    if (tab.kind === 'doc') return <iframe className="fw-frame" src={`/api/files/doc?path=${encodeURIComponent(tab.path)}&v=${tab.mtime}`} title={tab.name} sandbox="" />;
    if (tab.kind === 'sheet') return <SheetView tab={tab} index={index} />;
    return <div className="fw-empty"><b>{tab.name}</b><p>{tab.kind === 'binary' ? t('This kind of file has no viewer here.') : t('This file is too big to edit here.')} {t('Open it in its program, or download it.')}</p><div className="actions"><button type="button" className="btn primary small" onClick={() => reveal(tab, 'app')}>{t('Open in its program')}</button><a className="btn small" href={raw(tab, '&download=1')} download>{t('Download')}</a></div></div>;
  })();
  return <div className="fw-panes code"><div className="fw-pane fw-view">{media}</div></div>;
}

async function reveal(tab: Tab, how: 'app' | 'folder') { try { await api('/files/reveal', { method: 'POST', data: { path: tab.path, how } }); } catch (error) { say((error as Error).message, true); } }

const geoNow = (): { x: number; y: number; w: number; h: number } | null => { try { return JSON.parse(localStorage.getItem(GEO) || 'null'); } catch { return null; } };
const placeGeo = (where: Place) => {
  const W = innerWidth, H = innerHeight, pad = 8;
  if (where === 'big') return null;
  if (where === 'right') return { x: W / 2, y: pad, w: W / 2 - pad, h: H - 2 * pad };
  if (where === 'left') return { x: pad, y: pad, w: W / 2 - pad, h: H - 2 * pad };
  if (where === 'top') return { x: pad, y: pad, w: W - 2 * pad, h: H * 0.6 - 2 * pad };
  if (where === 'center') { const w = Math.min(980, W - 32), h = Math.min(720, H - 32); return { x: (W - w) / 2, y: (H - h) / 2, w, h }; }
  if (where === 'corner') return { x: W - 568, y: pad, w: 560, h: 400 };
  const x = Math.max(W * 0.55, W - 560); return { x, y: pad, w: W - x - pad, h: H - 2 * pad };
};
const clampGeo = (geo: { x: number; y: number; w: number; h: number }) => {
  const w = Math.min(Math.max(geo.w, 360), innerWidth - 16), h = Math.min(Math.max(geo.h, 240), innerHeight - 16);
  return { w, h, x: Math.min(Math.max(geo.x, 8 - w + 120), innerWidth - 120), y: Math.min(Math.max(geo.y, 0), innerHeight - 40) };
};

function FileWindow() {
  const { tabs, active, shown, big, place } = useFiles();
  const root = useRef<HTMLElement>(null);
  const [ask, setAsk] = useState<{ text: string; yes: () => void } | null>(null);
  const [geo, setGeo] = useState(() => geoNow());
  const tab = tabs[active];
  const wide = typeof matchMedia === 'function' && matchMedia('(min-width: 640px)').matches;

  // A place the agent asked for (side, corner...) replaces the saved spot once.
  useEffect(() => { if (!place) return; setGeo(placeGeo(place)); useFiles.setState({ big: place === 'big', place: '' }); }, [place]);
  useEffect(() => { remember(); }, [shown, active]);
  useEffect(() => {
    const guard = (event: BeforeUnloadEvent) => { if (store().tabs.some(dirty)) { event.preventDefault(); event.returnValue = ''; } };
    addEventListener('beforeunload', guard); return () => removeEventListener('beforeunload', guard);
  }, []);

  if (!tabs.length) return null;
  if (!shown || !tab) {
    return <button type="button" className="fw-pill" onClick={() => useFiles.setState({ shown: true })} title={tabs.map(item => item.name).join(', ')}><span className="fw-pill-ic" aria-hidden="true">&lt;/&gt;</span>{t('Files')}<span className="fw-pill-n">{tabs.length}</span>{tabs.some(dirty) ? <span className="fw-dot" title={t`${tabs.filter(dirty).length} not saved`} /> : null}</button>;
  }

  const confirmThen = (text: string, yes: () => void) => setAsk({ text, yes });
  const close = (index: number) => { if (!closeTab(index)) confirmThen(t`${tabs[index].name} has changes that are not saved. Close it anyway?`, () => closeTab(index, true)); };
  const closeAll = () => {
    const unsaved = tabs.filter(dirty), end = () => { useFiles.setState({ tabs: [], active: -1, shown: false }); remember(); };
    if (unsaved.length) confirmThen(t`${unsaved.map(item => item.name).join(', ')} not saved. Close all anyway?`, end); else end();
  };
  const doSave = async () => {
    const result = await save(active);
    if (result === 'conflict') confirmThen(t`${tab.name} changed on disk after you opened it. Save your version over it?`, () => { void save(active, true); });
  };
  const startMove = (event: React.PointerEvent) => {
    const box = root.current; if (!box || !wide || big || event.button !== 0 || (event.target as HTMLElement).closest('button,a,input,summary')) return;
    event.preventDefault();
    const start = box.getBoundingClientRect(), from = { x: event.clientX, y: event.clientY };
    box.setPointerCapture(event.pointerId); box.classList.add('moving');
    const move = (next: PointerEvent) => setGeo(clampGeo({ x: start.left + next.clientX - from.x, y: start.top + next.clientY - from.y, w: start.width, h: start.height }));
    const stop = () => {
      box.classList.remove('moving'); box.removeEventListener('pointermove', move); box.removeEventListener('pointerup', stop); box.removeEventListener('pointercancel', stop);
      const rect = box.getBoundingClientRect(); try { localStorage.setItem(GEO, JSON.stringify({ x: rect.left, y: rect.top, w: rect.width, h: rect.height })); } catch { /* storage blocked */ }
    };
    box.addEventListener('pointermove', move); box.addEventListener('pointerup', stop); box.addEventListener('pointercancel', stop);
  };
  const saveResize = () => { const rect = root.current?.getBoundingClientRect(); if (rect && wide && !big) { try { localStorage.setItem(GEO, JSON.stringify({ x: rect.left, y: rect.top, w: rect.width, h: rect.height })); } catch { /* storage blocked */ } } };
  const style = wide && !big && geo ? (() => { const at = clampGeo(geo); return { left: at.x, top: at.y, width: at.w, height: at.h, right: 'auto', bottom: 'auto' } as const; })() : undefined;
  const modes: [Mode, string][] = [['code', t('Code')], ['preview', t('Preview')], ...(tab.kind !== 'csv' ? [['split', t('Both')] as [Mode, string]] : [])];

  return (
    <section ref={root} className={`fw${big ? ' big' : ''}`} style={style} aria-label={t('Files')} onPointerUp={saveResize}
      onKeyDown={event => {
        if (event.key === 'Escape' && !ask) { useFiles.setState({ shown: false }); return; }
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's' && tab.editable) { event.preventDefault(); void doSave(); }
        if (event.shiftKey && event.altKey && event.key.toLowerCase() === 'f' && tab.editable && tab.formattable) { event.preventDefault(); void format(active); }
      }}>
      <div className="fw-head" onPointerDown={startMove} onDoubleClick={event => { if (!(event.target as HTMLElement).closest('button')) useFiles.setState({ big: !big }); }}>
        <div className="fw-tabs" role="tablist">
          {tabs.map((item, index) => (
            <div key={item.path} className={`fw-tab${index === active ? ' on' : ''}`} role="tab" aria-selected={index === active}>
              <button type="button" className="fw-tab-name" title={item.path} onClick={() => { useFiles.setState({ active: index }); remember(); }}>
                {KIND[item.kind] ? <span className="fw-k">{KIND[item.kind]}</span> : null}{shortName(item.name)}{dirty(item) ? <span className="fw-dot" aria-label={t('not saved')} /> : null}
              </button>
              <button type="button" className="fw-tab-x" onClick={() => close(index)} aria-label={t`Close ${item.name}`}>&times;</button>
            </div>
          ))}
        </div>
        <div className="fw-wins">
          <button type="button" className="fw-ic" onClick={() => useFiles.setState({ big: !big })} title={t('Bigger or smaller (window)')} aria-label={t('Bigger or smaller')} aria-pressed={big}><Icon name="big" /></button>
          <button type="button" className="fw-ic" onClick={() => useFiles.setState({ shown: false })} title={t('Hide (your tabs stay)')} aria-label={t('Hide the file window')}><Icon name="min" /></button>
          <button type="button" className="fw-ic" onClick={closeAll} title={t('Close all files')} aria-label={t('Close all files')}><Icon name="close" /></button>
        </div>
      </div>
      <div className="fw-bar">
        <button type="button" className="fw-path" title={t('Copy the path')} onClick={() => { void navigator.clipboard?.writeText(tab.path).then(() => say(t('Path copied.'))); }}>{tab.path}</button>
        <span className="muted small">{bytes(tab.size)}</span><span className="spacer" />
        {PREVIEWS.has(tab.kind) && tab.editable ? <div className="seg fw-views" role="group" aria-label={t('View')}>{modes.map(([key, label]) => <button key={key} type="button" aria-pressed={tab.view === key} onClick={() => replaceTab(active, { view: key })}>{label}</button>)}</div> : null}
        {tab.editable && tab.formattable ? <button type="button" className="btn small" title={t('Format with Prettier (Shift+Alt+F)')} onClick={() => void format(active)}>{t('Format')}</button> : null}
        {tab.editable ? <button type="button" className={`btn small${dirty(tab) ? ' primary' : ''}`} title={t('Save (Ctrl+S)')} onClick={() => void doSave()}>{dirty(tab) ? t('Save') : t('Saved')}</button> : null}
        <details className="fw-more">
          <summary className="btn small" aria-label={t('More')}>&#8943;</summary>
          <div className="fw-menu" onClick={event => (event.currentTarget.parentElement as HTMLDetailsElement).removeAttribute('open')}>
            <button type="button" onClick={() => confirmThen(t`Throw away your changes to ${tab.name} and load it from disk?`, () => { void reload(active); })} hidden={!dirty(tab)}>{t('Load again from disk')}</button>
            <button type="button" onClick={() => void reload(active)} hidden={dirty(tab)}>{t('Load again from disk')}</button>
            <button type="button" onClick={() => void reveal(tab, 'app')}>{t('Open in its program')}</button>
            <button type="button" onClick={() => void reveal(tab, 'folder')}>{t('Show in folder')}</button>
            <a href={raw(tab, '&download=1')} download>{t('Download')}</a>
          </div>
        </details>
      </div>
      {ask ? <div className="fw-ask" role="alertdialog" aria-label={ask.text}><span>{ask.text}</span><button type="button" className="btn small" onClick={() => setAsk(null)}>{t('Cancel')}</button><button type="button" className="btn small primary" onClick={() => { const yes = ask.yes; setAsk(null); yes(); }}>{t('Yes')}</button></div> : null}
      <div className="fw-body"><Body key={tab.path} tab={tab} index={active} /></div>
    </section>
  );
}

// The picture lightbox: zoom with the wheel, a double tap or a pinch; drag a zoomed picture; arrows step through the chat's pictures.
const MAX_ZOOM = 8;
function ImageViewer() {
  const open = useFiles(state => state.image);
  const dialog = useRef<HTMLDialogElement>(null), img = useRef<HTMLImageElement>(null), stage = useRef<HTMLDivElement>(null);
  const view = useRef({ k: 1, x: 0, y: 0 }), pointers = useRef(new Map<number, { x: number; y: number }>()), pinch = useRef<null | { d: number; k: number; mx: number; my: number; x: number; y: number }>(null), moved = useRef(false);
  const [index, setIndex] = useState(0), [zoomed, setZoomed] = useState(false);

  useEffect(() => { setIndex(open?.index ?? 0); }, [open]);
  useEffect(() => { const box = dialog.current; if (!box) return; if (open && !box.open) box.showModal(); if (!open && box.open) box.close(); }, [open]);
  const apply = (smooth = true) => {
    const node = img.current; if (!node) return;
    const { k, x, y } = view.current; node.style.transition = smooth ? '' : 'none'; node.style.transform = `translate(${x}px, ${y}px) scale(${k})`; setZoomed(k > 1.01);
  };
  const reset = () => { view.current = { k: 1, x: 0, y: 0 }; apply(); };
  useEffect(() => { reset(); }, [index, open]);

  if (!open) return <dialog ref={dialog} className="iv" aria-label={t('Picture')} />;
  const list = open.list, item = list[index] || list[0], many = list.length > 1;
  const name = item.alt || decodeURIComponent(item.src.split('?')[0].split('/').pop() || '').replace(/^\d{10,}-/, '');
  const actual = () => { const node = img.current; const k = node?.naturalWidth && node.clientWidth ? node.naturalWidth / node.clientWidth : 0; return k > 1.01 ? k : 2; };
  const zoomAt = (k: number, px = 0, py = 0) => {
    const v = view.current, next = Math.min(Math.max(MAX_ZOOM, actual()), Math.max(1, k));
    view.current = next === 1 ? { k: 1, x: 0, y: 0 } : { k: next, x: px - (px - v.x) * next / v.k, y: py - (py - v.y) * next / v.k }; apply();
  };
  const centre = (event: { clientX: number; clientY: number }): [number, number] => { const box = stage.current?.getBoundingClientRect(); return box ? [event.clientX - box.left - box.width / 2, event.clientY - box.top - box.height / 2] : [0, 0]; };
  const step = (by: number) => { if (many) setIndex((index + by + list.length) % list.length); };
  const close = () => useFiles.setState({ image: null });
  const toWindow = () => { close(); void openFile(item.src, { view: 'preview' }); };

  return (
    <dialog ref={dialog} className="iv" aria-label={t('Picture')} onClose={close} onCancel={close}
      onClick={event => { if (event.target === dialog.current) close(); }}
      onKeyDown={event => {
        if (event.key === 'ArrowLeft') { event.preventDefault(); step(-1); } else if (event.key === 'ArrowRight') { event.preventDefault(); step(1); }
        else if (event.key === '+' || event.key === '=') { event.preventDefault(); zoomAt(view.current.k * 1.25); } else if (event.key === '-' || event.key === '_') { event.preventDefault(); zoomAt(view.current.k / 1.25); }
        else if (event.key === '0') { event.preventDefault(); zoomAt(1); }
      }}>
      <div className="iv-head">
        <strong title={name}>{name}</strong>{many ? <span className="iv-count">{index + 1} / {list.length}</span> : null}<span className="iv-sp" />
        <button type="button" className="iv-btn" onClick={() => zoomAt(zoomed ? 1 : actual())} title={zoomed ? t('Fit to the window') : t('Actual size')} aria-label={zoomed ? t('Fit to the window') : t('Actual size')}><Icon name={zoomed ? 'fit' : 'zoom'} /></button>
        <button type="button" className="iv-btn" onClick={toWindow} title={t('Open in the file window')} aria-label={t('Open in the file window')}><Icon name="file" /></button>
        <a className="iv-btn" href={item.src} download title={t('Save')} aria-label={t('Save')}><Icon name="save" /></a>
        <button type="button" className="iv-btn" onClick={close} title={t('Close (Esc)')} aria-label={t('Close')}><Icon name="close" /></button>
      </div>
      <div ref={stage} className="iv-stage"
        onClick={event => { if (moved.current) { moved.current = false; return; } if (event.target === event.currentTarget) close(); }}
        onDoubleClick={event => { const [px, py] = centre(event); zoomAt(view.current.k > 1.01 ? 1 : actual(), px, py); }}
        onWheel={event => { const [px, py] = centre(event); zoomAt(view.current.k * Math.exp(-event.deltaY * 0.0018), px, py); }}
        onPointerDown={event => {
          pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY }); moved.current = false;
          if (pointers.current.size === 2) { const [a, b] = [...pointers.current.values()]; pinch.current = { d: Math.hypot(a.x - b.x, a.y - b.y), k: view.current.k, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, x: view.current.x, y: view.current.y }; }
          event.currentTarget.setPointerCapture?.(event.pointerId);
        }}
        onPointerMove={event => {
          const last = pointers.current.get(event.pointerId); if (!last) return;
          const dx = event.clientX - last.x, dy = event.clientY - last.y; pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
          if (Math.abs(dx) + Math.abs(dy) > 1) moved.current = true;
          if (pointers.current.size >= 2 && pinch.current) {
            const [a, b] = [...pointers.current.values()], p = pinch.current, d = Math.hypot(a.x - b.x, a.y - b.y) || 1, box = stage.current!.getBoundingClientRect();
            const mx = (a.x + b.x) / 2 - box.left - box.width / 2, my = (a.y + b.y) / 2 - box.top - box.height / 2, k = Math.min(MAX_ZOOM, Math.max(1, p.k * d / p.d));
            const ox = p.mx - box.left - box.width / 2, oy = p.my - box.top - box.height / 2;
            view.current = k === 1 ? { k: 1, x: 0, y: 0 } : { k, x: mx - (ox - p.x) * k / p.k, y: my - (oy - p.y) * k / p.k }; apply(false);
          } else if (view.current.k > 1) { view.current = { ...view.current, x: view.current.x + dx, y: view.current.y + dy }; apply(false); }
        }}
        onPointerUp={event => { pointers.current.delete(event.pointerId); if (pointers.current.size < 2) pinch.current = null; }}
        onPointerCancel={event => { pointers.current.delete(event.pointerId); if (pointers.current.size < 2) pinch.current = null; }}>
        <img key={item.src} ref={img} className={zoomed ? 'zoomed' : ''} src={item.src} alt={name} draggable={false} />
      </div>
      {many ? <><button type="button" className="iv-nav prev" onClick={() => step(-1)} aria-label={t('Previous picture')}><Icon name="prev" /></button><button type="button" className="iv-nav next" onClick={() => step(1)} aria-label={t('Next picture')}><Icon name="next" /></button></> : null}
    </dialog>
  );
}

function PageView() {
  const page = useFiles(state => state.page), close = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (page) close.current?.focus(); }, [page]);
  if (!page) return null;
  const done = () => useFiles.setState({ page: null });
  return (
    <div className="pv" role="dialog" aria-label={page.title} onKeyDown={event => { if (event.key === 'Escape') done(); }}>
      <div className="pv-bar"><b>{page.title}</b><span className="spacer" /><a className="btn small" href={page.src} target="_blank" rel="noopener noreferrer">{t('Open in a new window')}</a><button ref={close} type="button" className="btn small" onClick={done}>{t('Close')}</button></div>
      <iframe className="pv-frame" sandbox="allow-scripts" src={page.src} title={page.title} />
    </div>
  );
}

// Mount once on the chat page: the file window, the picture lightbox and the page view, plus the agent's own orders (show a file, move or hide the window).
export function Viewer() {
  const { data } = useSnapshot();
  const snap = data as (typeof data & { shownFile?: { id?: string; path?: string; line?: number; endLine?: number; place?: Place }; fileWindow?: { id?: string; action?: string; place?: Place; file?: string } }) | undefined;
  const lastShown = useRef<string | null>(null), lastOrder = useRef<string | null>(null);

  // The tabs of the last visit come back hidden, behind the Files button.
  useEffect(() => {
    let saved: { paths?: string[]; active?: number } | null = null;
    try { saved = JSON.parse(localStorage.getItem(SAVED) || 'null'); } catch { /* storage blocked */ }
    if (!saved?.paths?.length || store().tabs.length) return;
    void (async () => {
      const tabs: Tab[] = [];
      for (const path of saved!.paths!) { const info = await api<FileInfo>(`/files/open?path=${encodeURIComponent(path)}`).catch(() => null); if (info) tabs.push(asTab(info, '', /^\/artifacts\//.test(path) ? path : '')); }
      if (tabs.length && !store().tabs.length) useFiles.setState({ tabs, active: Math.min(Math.max(saved!.active ?? 0, 0), tabs.length - 1), shown: false });
    })();
  }, []);

  // The first look only notes what was shown before this page opened.
  useEffect(() => {
    const shown = snap?.shownFile;
    if (lastShown.current === null) { lastShown.current = shown?.id || ''; if (data) return; }
    if (!shown?.id || !shown.path || shown.id === lastShown.current) return;
    lastShown.current = shown.id;
    void openFile(shown.path, { line: shown.line, endLine: shown.endLine }).then(() => { if (shown.place) useFiles.setState({ place: shown.place }); });
  }, [snap?.shownFile, data]);
  useEffect(() => {
    const order = snap?.fileWindow;
    if (lastOrder.current === null) { lastOrder.current = order?.id || ''; if (data) return; }
    if (!order?.id || order.id === lastOrder.current) return;
    lastOrder.current = order.id;
    const { tabs, active } = store();
    if (order.action === 'show' && tabs.length) useFiles.setState({ shown: true });
    else if (order.action === 'hide') useFiles.setState({ shown: false });
    else if (order.action === 'close' || order.action === 'close_all') {
      // A file with changes that are not saved stays open: the person decides about their own edits.
      const file = String(order.file || '').toLowerCase();
      for (let at = tabs.length - 1; at >= 0; at--) {
        const tab = tabs[at], hit = order.action === 'close_all' || (file ? tab.path.toLowerCase().replace(/\\/g, '/').endsWith(file.replace(/\\/g, '/')) || tab.name.toLowerCase() === file : at === active);
        if (hit) closeTab(at);
      }
    }
    if (order.place) { useFiles.setState({ place: order.place }); if (order.action === 'move' && tabs.length) useFiles.setState({ shown: true }); }
  }, [snap?.fileWindow, data]);

  return <><FileWindow /><ImageViewer /><PageView /></>;
}
