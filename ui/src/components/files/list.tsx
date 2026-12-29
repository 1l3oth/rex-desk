import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useQueries, useQuery } from '@tanstack/react-query';
import { create } from 'zustand';
import { api } from '../../lib/api';
import { t } from '../../lib/i18n';
import { phone } from '../../lib/keyboard';
import { addRef, dropRef, homeOf, useRefs, useRefsOf, type Ref } from '../../lib/refs';
import type { Agent, Snapshot } from '../../lib/types';
import { useUi } from '../../lib/ui-store';
import { makeRoom, openFile, sendRef, showList, useFiles } from './window';
import './list.css';

export type Project = { id: string; name: string; path: string; here: boolean; device?: string };
type Entry = { name: string; dir: boolean };
type Folder = { path: string; entries: Entry[]; more: number; keys: number };
type Row = { path: string; rel: string; name: string; dir: boolean; depth: number };

const SAVED = 'rex-desk-file-list', MIN = 180, MAX = 480;
type State = {
  /** The list stands beside the file. */ open: boolean; /** In a small window it takes the place of the file. */ cover: boolean; width: number;
  /** The project picked by hand in each chat; "" is the last one used anywhere. */ picked: Record<string, string>; unfolded: Record<string, string[]>; focus: string;
};
const saved = (): Partial<State> => { try { return JSON.parse(localStorage.getItem(SAVED) || '{}') || {}; } catch { return {}; } };
const first = saved();
export const useList = create<State>(() => ({ open: first.open === true, cover: false, width: Math.min(MAX, Math.max(MIN, Number(first.width) || 260)), picked: first.picked && typeof first.picked === 'object' ? first.picked : {}, unfolded: {}, focus: '' }));
export function setList(patch: Partial<State>) {
  useList.setState(patch); const { open, width, picked } = useList.getState();
  try { localStorage.setItem(SAVED, JSON.stringify({ open, width, picked: Object.fromEntries(Object.entries(picked).slice(-50)) })); } catch { /* private window */ }
}

const svg = (body: React.ReactNode, size = 16) => <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{body}</svg>;
export const FolderIcon = ({ size = 16 }: { size?: number }) => svg(<path d="M3 7a2 2 0 0 1 2-2h4l2 2.5h8a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />, size);
export const FileIcon = ({ size = 16 }: { size?: number }) => svg(<><path d="M6 3h8l4 4v14H6z" /><path d="M14 3v4h4" /></>, size);
export const PanelIcon = () => svg(<><rect x="3" y="4" width="18" height="16" rx="2.5" /><path d="M9.5 4v16" /></>);
const Chevron = ({ down = false }: { down?: boolean }) => <svg className="fl-chev" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={down ? 'M5 9l7 7 7-7' : 'M9 5l7 7-7 7'} /></svg>;
const CHECK = svg(<path d="m5 12.5 5 5 9-10.5" />, 14), PLUS = svg(<path d="M12 5v14M5 12h14" />, 14);

const windows = (path: string) => /^[A-Za-z]:|^\\\\/.test(path);
const same = (left: string, right: string) => windows(left) ? left.replace(/\//g, '\\').toLowerCase() === right.replace(/\//g, '\\').toLowerCase() : left === right;
const join = (root: string, rel: string) => `${root.replace(/[\\/]+$/, '')}${windows(root) ? '\\' : '/'}${windows(root) ? rel.replace(/\//g, '\\') : rel}`;
/** The path of a file inside a project, or null when it is not in it. */
export function within(root: string, path: string) {
  const base = root.replace(/[\\/]+$/, ''), start = path.slice(0, base.length + 1);
  return same(start.slice(0, -1), base) && /[\\/]$/.test(start) ? path.slice(base.length + 1).replace(/\\/g, '/') : null;
}

export const useSnap = () => useQuery<Snapshot>({ queryKey: ['state'], enabled: false }).data;
export function useProjects(on: boolean) {
  const snap = useSnap(), { data, isError, refetch } = useQuery({ queryKey: ['project-list'], queryFn: () => api<{ projects: Project[] }>('/files/projects'), enabled: on, staleTime: 60000 });
  return useMemo(() => {
    if (!data) return { projects: null, failed: isError, retry: refetch };
    const agents = (snap?.specialists || []) as (Agent & { projectSlug?: string; repositoryId?: string })[];
    const projects = data.projects.map(item => item.here ? item : { ...item, device: agents.find(agent => agent.remote && (agent.projectSlug === item.name || (item.id && agent.repositoryId === item.id)))?.device });
    for (const agent of agents) if (agent.remote && agent.projectSlug && !projects.some(item => item.name.toLowerCase() === agent.projectSlug!.toLowerCase())) projects.push({ id: agent.repositoryId || '', name: agent.projectSlug, path: `away:${agent.projectSlug}`, here: false, device: agent.device });
    return { projects, failed: false, retry: refetch };
  }, [data, isError, refetch, snap]);
}
/** The project of the chat on the screen, and the one the list shows. */
export function useProject(on: boolean) {
  const { projects, failed, retry } = useProjects(on), snap = useSnap(), chat = useRefs(state => state.box?.chat || ''), picked = useList(state => state.picked);
  const home = useMemo(() => homeOf(snap, chat), [snap, chat]);
  const own = projects?.find(item => home.repositoryId && item.id === home.repositoryId) || projects?.find(item => home.slug && item.name.toLowerCase() === home.slug.toLowerCase());
  const shown = projects?.find(item => item.path === picked[chat]) || own || projects?.find(item => item.path === picked['']) || projects?.[0];
  return { projects, failed, retry, chat, away: home.away, own, shown };
}

/** Puts a file or folder of a project in the message, or takes it out again. */
/** Puts a file or folder in the message, or takes it out. True when it went in. */
export async function toggleRef(project: Pick<Project, 'path' | 'name'>, item: { path: string; name: string; dir: boolean }, away: string, only = false, say: (text: string, bad?: boolean) => void = useUi.getState().say) {
  const box = useRefs.getState().box;
  const ref: Ref = { path: item.path, name: item.name, dir: item.dir, project: project.path, projectName: project.name };
  if (!box) { if (!sendRef(ref)) say(t('Open a chat first.'), true); return false; }
  if (useRefs.getState().all[box.chat]?.some(other => other.path === item.path)) { if (!only) dropRef(box.chat, item.path); return only; }
  if (away) {
    // The path means nothing on another computer, so a file goes along as a copy, as with Attach.
    if (item.dir) { say(t('The agent works on another computer, so a folder cannot be added. Add its files instead.'), true); return false; }
    const answer = await fetch(`/api/files/raw?path=${encodeURIComponent(item.path)}`); if (!answer.ok) { say(t`${item.name} could not be read.`, true); return false; }
    if (!await box.add([new File([await answer.blob()], item.name)])) return false;
    if (phone()) say(t`${item.name} is in your message.`);
  } else addRef(box.chat, ref);
  return true;
}

/** Shows a folder in the list: its parents unfold and it gets the focus. */
export async function openFolder(path: string) {
  const { projects } = await api<{ projects: Project[] }>('/files/projects').catch(() => ({ projects: [] as Project[] })), clean = path.replace(/[\\/]+$/, '');
  const home = projects.filter(item => same(item.path, clean) || within(item.path, clean) !== null).sort((left, right) => right.path.length - left.path.length)[0];
  if (!home) { useUi.getState().say(t('That folder is not in one of your projects.'), true); return; }
  const rel = within(home.path, clean) || '', steps = rel.split('/').filter(Boolean), { picked, unfolded } = useList.getState(), chat = useRefs.getState().box?.chat || '';
  setList({ picked: { ...picked, [chat]: home.path, '': home.path }, unfolded: { ...unfolded, [home.path]: [...new Set([...(unfolded[home.path] || []), ...steps.map((_, at) => steps.slice(0, at + 1).join('/'))])] }, focus: rel });
  showList();
}

/** A long name goes on to a second line, first after a dash, dot or underscore. */
const Name = ({ text }: { text: string }) => <span className="fl-name">{text.split(/(?<=[-_.])(?=.)/).map((part, at) => <Fragment key={at}>{at ? <wbr /> : null}{part}</Fragment>)}</span>;

function Picker({ projects, shown, own, chat }: { projects: Project[]; shown?: Project; own?: Project; chat: string }) {
  const [open, setOpen] = useState(false), host = useRef<HTMLDivElement>(null), button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    host.current?.querySelector<HTMLElement>('[aria-selected=true], [role=option]')?.focus();
    const out = (event: PointerEvent) => { if (!host.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', out, true); return () => document.removeEventListener('pointerdown', out, true);
  }, [open]);
  const pick = (path: string) => { const { picked } = useList.getState(); setList({ picked: { ...picked, [chat]: path, '': path }, focus: '' }); setOpen(false); button.current?.focus(); };
  const onKey = (event: React.KeyboardEvent) => {
    if (!open) return;
    if (event.key === 'Escape') { event.stopPropagation(); event.nativeEvent.stopImmediatePropagation(); setOpen(false); button.current?.focus(); return; }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault(); const list = [...host.current!.querySelectorAll<HTMLElement>('[role=option]')], at = list.indexOf(document.activeElement as HTMLElement);
    list[(at + (event.key === 'ArrowDown' ? 1 : list.length - 1)) % list.length]?.focus();
  };
  return (
    <div className="fl-pick" ref={host} onKeyDown={onKey}>
      <button ref={button} type="button" className="fl-project" aria-haspopup="listbox" aria-expanded={open} title={shown?.path.startsWith('away:') ? shown.name : shown?.path} onClick={() => setOpen(!open)}><FolderIcon /><span>{shown?.name || t('Projects')}</span><Chevron down /></button>
      {open ? <div className="fw-menu fl-menu" role="listbox" aria-label={t('Projects')}>{projects.map(item => <button key={item.path} type="button" role="option" aria-selected={item === shown} onClick={() => pick(item.path)}><span>{item.name}</span>{item === own ? <small>{t('this chat')}</small> : item.here ? null : <small>{item.device || t('not here')}</small>}</button>)}</div> : null}
    </div>
  );
}

const readFolder = (project: string, rel: string) => ({ queryKey: ['project-folder', project, rel], queryFn: () => api<Folder>(`/files/folder?project=${encodeURIComponent(project)}&path=${encodeURIComponent(rel)}`), refetchInterval: 15000, staleTime: 2000, retry: false });

export function ProjectList({ narrow, alone }: { narrow: boolean; alone: boolean }) {
  const { projects, failed, retry, chat, away, own, shown } = useProject(true), refs = useRefsOf(chat), { unfolded, focus, width } = useList();
  const current = useFiles(state => state.tabs[state.active]?.path || ''), rowsBox = useRef<HTMLDivElement>(null), dragged = useRef(0);
  const root = shown?.here ? shown.path : '', open = useMemo(() => unfolded[root] || [], [unfolded, root]);
  const folders = useMemo(() => root ? ['', ...open.filter(rel => rel.split('/').every((_, at, all) => at === all.length - 1 || open.includes(all.slice(0, at + 1).join('/'))))] : [], [root, open]);
  const loaded = useQueries({ queries: folders.map(rel => readFolder(root, rel)) });
  const at = new Map(folders.map((rel, index) => [rel, loaded[index]]));

  const rows: Row[] = [], lines: (Row | { note: React.ReactNode })[] = [];
  const note = (key: string, depth: number, text: string, again?: () => void) => <p key={key} className="fl-note" style={{ '--d': depth } as React.CSSProperties}>{text}{again ? <> <button type="button" className="btn small quiet" onClick={again}>{t('Try again')}</button></> : null}</p>;
  const walk = (rel: string, depth: number) => {
    const folder = at.get(rel); if (!folder) return;
    if (!folder.data) { lines.push({ note: folder.isError ? note(`${rel}!`, depth, t('This folder cannot be read.'), () => void folder.refetch()) : note(`${rel}…`, depth, t('Loading…')) }); return; }
    if (!folder.data.entries.length) lines.push({ note: note(`${rel}-`, depth, folder.data.keys ? t('Only key and sign-in files, which are not shown.') : t('This folder is empty.')) });
    for (const entry of folder.data.entries) {
      const row: Row = { rel: rel ? `${rel}/${entry.name}` : entry.name, name: entry.name, dir: entry.dir, depth, path: '' }; row.path = join(root, row.rel);
      rows.push(row); lines.push(row); if (entry.dir && open.includes(row.rel)) walk(row.rel, depth + 1);
    }
    if (folder.data.more) lines.push({ note: note(`${rel}+`, depth, t`Only the first 400 are shown (${folder.data.more} more).`) });
  };
  if (root) walk('', 0);
  const focused = rows.some(row => row.rel === focus) ? focus : rows[0]?.rel || '';
  // A folder opened from the chat scrolls into sight once its row is there.
  const wanted = useRef(''); if (focus && focus !== wanted.current && rows.some(row => row.rel === focus)) wanted.current = focus;
  const ready = wanted.current;
  useEffect(() => { if (ready) rowsBox.current?.querySelector(`[data-rel="${CSS.escape(ready)}"]`)?.scrollIntoView({ block: 'nearest' }); }, [ready]);

  const fold = (rel: string) => { const { unfolded: all } = useList.getState(), list = all[root] || []; useList.setState({ focus: rel, unfolded: { ...all, [root]: list.includes(rel) ? list.filter(item => item !== rel) : [...list, rel] } }); };
  const press = (row: Row) => { useList.setState({ focus: row.rel }); if (row.dir) fold(row.rel); else void openFile(row.path); };
  const put = (row: Row, only = false) => { if (shown) void toggleRef(shown, row, away, only).catch((error: Error) => useUi.getState().say(error.message, true)); };
  const onKey = (event: React.KeyboardEvent, row: Row) => {
    if (event.target !== event.currentTarget || event.ctrlKey || event.metaKey || event.altKey) return;
    const index = rows.indexOf(row), go = (next?: Row) => { if (!next) return; useList.setState({ focus: next.rel }); requestAnimationFrame(() => rowsBox.current?.querySelector<HTMLElement>(`[data-rel="${CSS.escape(next.rel)}"]`)?.focus()); };
    const isOpen = open.includes(row.rel);
    if (event.key === 'ArrowDown') go(rows[index + 1]);
    else if (event.key === 'ArrowUp') go(rows[index - 1]);
    else if (event.key === 'Home') go(rows[0]);
    else if (event.key === 'End') go(rows.at(-1));
    else if (event.key === 'ArrowRight' && row.dir) { if (isOpen) go(rows[index + 1]); else fold(row.rel); }
    else if (event.key === 'ArrowLeft') { if (row.dir && isOpen) fold(row.rel); else go(rows.find(item => item.rel === row.rel.split('/').slice(0, -1).join('/'))); }
    else if (event.key === 'Enter' || event.key === ' ') press(row);
    else if (event.key === '+') put(row);
    else return;
    event.preventDefault();
  };

  const [ghost, setGhost] = useState<Row | null>(null), ghostBox = useRef<HTMLSpanElement>(null), point = useRef({ x: 0, y: 0 });
  useLayoutEffect(() => { if (ghost && ghostBox.current) ghostBox.current.style.transform = `translate(${point.current.x + 12}px, ${point.current.y + 8}px)`; }, [ghost]);
  // Touch scrolls the list, so there the + does this. A window of its own has no message box to drop on.
  const lift = (event: React.PointerEvent, row: Row) => {
    if (event.button !== 0 || event.pointerType === 'touch' || alone || (event.target as Element).closest('button')) return;
    const from = { x: event.clientX, y: event.clientY }, page = document.documentElement; let on = false;
    const over = (next: PointerEvent) => { const box = document.querySelector('#composer .box2')?.getBoundingClientRect(); return Boolean(box && next.clientX >= box.left && next.clientX <= box.right && next.clientY >= box.top && next.clientY <= box.bottom); };
    const move = (next: PointerEvent) => {
      if (!on) { if (Math.hypot(next.clientX - from.x, next.clientY - from.y) < 5) return; on = true; page.classList.add('fl-dragging'); makeRoom(); setGhost(row); }
      next.preventDefault(); point.current = { x: next.clientX, y: next.clientY }; page.classList.toggle('fl-over', over(next));
      if (ghostBox.current) ghostBox.current.style.transform = `translate(${next.clientX + 12}px, ${next.clientY + 8}px)`;
    };
    const end = (drop: boolean) => {
      removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', cancel); removeEventListener('keydown', escape, true);
      page.classList.remove('fl-dragging', 'fl-over'); setGhost(null); if (!on) return;
      dragged.current = Date.now(); if (drop) { put(row, true); document.getElementById('draft')?.focus(); }
    };
    const up = (next: PointerEvent) => end(on && over(next)), cancel = () => end(false);
    const escape = (next: KeyboardEvent) => { if (next.key === 'Escape') { next.preventDefault(); next.stopPropagation(); end(false); } };
    addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', cancel); addEventListener('keydown', escape, true);
  };

  const widen = (event: React.PointerEvent) => {
    if (event.button !== 0) return; event.preventDefault(); event.stopPropagation();
    const grip = event.currentTarget as HTMLElement, from = event.clientX, was = useList.getState().width; grip.setPointerCapture(event.pointerId);
    const move = (next: PointerEvent) => useList.setState({ width: Math.min(MAX, Math.max(MIN, was + next.clientX - from)) });
    const stop = () => { grip.removeEventListener('pointermove', move); grip.removeEventListener('pointerup', stop); grip.removeEventListener('pointercancel', stop); setList({}); };
    grip.addEventListener('pointermove', move); grip.addEventListener('pointerup', stop); grip.addEventListener('pointercancel', stop);
  };

  return (
    <aside className="fl" data-feature="project-files" aria-label={t('Project files')}>
      <div className="fl-top">
        <Picker projects={projects || []} shown={shown} own={own} chat={chat} />
        {narrow ? null : <button type="button" className="fw-ic fl-hide" title={t('Hide the list')} aria-label={t('Hide the list')} onClick={() => setList({ open: false })}><PanelIcon /></button>}
      </div>
      <div className="fl-rows" ref={rowsBox} role="tree" aria-label={shown?.name || t('Project files')}>
        {!projects ? failed ? note('failed', 0, t('Your projects could not be loaded.'), () => void retry()) : note('loading', 0, t('Loading…'))
          : !shown ? note('none', 0, t('No project yet. Add one in Settings, Projects.'))
            : !shown.here ? <div className="fl-away"><b>{shown.device ? t`This project is on ${shown.device}` : t('This project is not on this computer')}</b>{t('Open Rex Desk on that computer to see its files.')}</div>
              : lines.map(row => {
                if ('note' in row) return row.note;
                const inside = refs.some(ref => ref.path === row.path), unfoldedNow = row.dir && open.includes(row.rel);
                return (
                  <div key={row.rel} className={`fl-row${same(row.path, current) ? ' on' : ''}${ghost?.rel === row.rel ? ' lifted' : ''}`} role="treeitem" aria-level={row.depth + 1} aria-expanded={row.dir ? unfoldedNow : undefined} aria-selected={same(row.path, current)}
                    data-rel={row.rel} data-dir={row.dir || undefined} tabIndex={row.rel === focused ? 0 : -1} title={row.rel} style={{ '--d': row.depth } as React.CSSProperties}
                    onPointerDown={event => lift(event, row)} onClick={() => { if (Date.now() - dragged.current < 400) return; press(row); }} onKeyDown={event => onKey(event, row)}>
                    {row.dir ? <Chevron /> : <span className="fl-gap" />}{row.dir ? <FolderIcon /> : <FileIcon />}<Name text={row.name} />
                    <button type="button" tabIndex={-1} className={`fl-add${inside ? ' done' : ''}`} aria-pressed={inside} aria-label={inside ? t`Take ${row.name} out of your message` : t`Add ${row.name} to your message`} title={inside ? t('Take it out of your message') : t('Add to message')} onClick={event => { event.stopPropagation(); put(row); }}>{inside ? CHECK : PLUS}</button>
                  </div>
                );
              })}
      </div>
      {narrow ? null : <div className="fl-grip" role="separator" aria-orientation="vertical" aria-label={t('Width of the list')} aria-valuenow={Math.round(width)} aria-valuemin={MIN} aria-valuemax={MAX} tabIndex={0} onPointerDown={widen}
        onKeyDown={event => { const step = event.key === 'ArrowRight' ? 16 : event.key === 'ArrowLeft' ? -16 : 0; if (step) { event.preventDefault(); setList({ width: Math.min(MAX, Math.max(MIN, width + step)) }); } }} />}
      {/* On the page itself: the window clips what is in it, and the chip is dragged out of it. */}
      {ghost ? createPortal(<span ref={ghostBox} className="attach fl-ghost" aria-hidden="true">{ghost.dir ? <FolderIcon size={14} /> : <FileIcon size={14} />}<span className="nm">{ghost.name}</span></span>, document.body) : null}
    </aside>
  );
}
