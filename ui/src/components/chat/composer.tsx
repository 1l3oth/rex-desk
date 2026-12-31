import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import { t } from '../../lib/i18n';
import { VOICE_NOTE, uploadUrl } from '../../lib/chat';
import { useUi } from '../../lib/ui-store';
import type { ChatOptions, OptionRun } from './options';
import { SettingsChip } from './settings-chip';
import { MicButton, endDictation, openVoiceSettings, useHoldToTalk, useLiveText, useVoiceHint } from './voice';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { nav } from '../../classic/open';
import { phone } from '../../lib/keyboard';
import { openFile, saveFile, showList, unsavedFile, useFiles } from '../files/window';
import { FolderIcon, openFolder, useProject, useSnap } from '../files/list';
import { addRef, dropRef, holdRefs, refPath, refsOf, refTag, setRefs, useRefs, useRefsOf, type Ref } from '../../lib/refs';
import { SmallPicture } from '../small-picture';

// A hint, not a card: it never hands off by itself (public/chat-composer.js handoffHintHtml).
function HandoffHint({ run }: { run?: { id: string; handoffHint?: string } | null }) {
  const client = useQueryClient(), say = useUi(state => state.say);
  const [busy, setBusy] = useState(false);
  useEffect(() => setBusy(false), [run?.id, run?.handoffHint]);
  const shown = Boolean(run && ['show', 'late'].includes(run.handoffHint || ''));
  // The line makes the box taller: a chat read to its end stays at its end.
  useLayoutEffect(() => {
    const feed = document.getElementById('feed'), line = document.querySelector<HTMLElement>('.handoff-hint'); if (!feed) return;
    if (feed.scrollHeight - feed.scrollTop - feed.clientHeight < 40 + (line?.offsetHeight || 0)) feed.scrollTop = feed.scrollHeight;
  }, [shown]);
  if (!run || !['show', 'late'].includes(run.handoffHint || '')) return <div id="handoff-hint" />;
  const act = async (fresh: boolean) => {
    setBusy(true);
    try {
      if (fresh) { await api(`/runs/${run.id}/fresh`, { method: 'POST', data: {} }); say(t('Handed off. Your next message starts a fresh chat.')); }
      else await api(`/runs/${run.id}/handoff-hint`, { method: 'POST', data: {} });
    } catch (error) { say((error as Error).message, true); }
    await client.invalidateQueries({ queryKey: ['state'] });
  };
  return <div id="handoff-hint" data-run={run.id}><div className="handoff-hint" role="status"><span className="hh-text">{t('This chat is getting long.')}</span>
    <button type="button" className="hh-btn" data-hint="fresh" disabled={busy} title={t('Start a fresh chat with a handoff')} onClick={() => void act(true)}>{t('Start fresh')}</button>
    <button type="button" className="hh-btn quiet" data-hint="later" disabled={busy} onClick={() => void act(false)}>{t('Not now')}</button></div></div>;
}

export type Upload = { name: string; path: string; error?: boolean };
// The classic box's own drawings (public/chat-composer.js).
const ICON = {
  plus: <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M12 5v14M5 12h14" /></svg>,
  up: <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M12 19V5M5 12l7-7 7 7" /></svg>,
  file: <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5" /></svg>,
};
export type Command = { name: string; hint: string; run: () => void | Promise<void>; mark?: string; /** Puts this text in the box instead of running. */ fill?: string };
export type Tag = { name: string; hint?: string };

// Drafts live per chat for the session, so switching chats never loses what was typed.
// Kept in the tab's session too: the page reloads by itself after the desk restarts or the network comes back.
const DRAFTS = 'rex-drafts';
const drafts = new Map<string, string>((() => { try { return Object.entries(JSON.parse(sessionStorage.getItem(DRAFTS) || '{}')).filter(([, text]) => typeof text === 'string') as [string, string][]; } catch { return []; } })());
let draftsTimer = 0;
// Words that left the box and are not sent yet: a page that loads again right then finds them in the box.
const onTheWay = new Map<string, string>();
const joined = (first: string, then: string) => !then.trim() ? first : first.trim() ? `${first.trimEnd()}\n${then}` : then;
// The box on the screen for each chat, so what comes back shows there.
const boxes = new Map<string, (text: string, files: Upload[], spoken: boolean) => void>();
const saveDrafts = () => { clearTimeout(draftsTimer); try { sessionStorage.setItem(DRAFTS, JSON.stringify(Object.fromEntries([...new Set([...drafts.keys(), ...onTheWay.keys()])].map(chat => [chat, joined(onTheWay.get(chat) || '', drafts.get(chat) || '')]).filter(([, text]) => text)))); } catch { /* storage full or blocked */ } };
const keepDrafts = () => { clearTimeout(draftsTimer); draftsTimer = window.setTimeout(saveDrafts, 300); };
addEventListener('pagehide', saveDrafts);
export const setDraft = (chatKey: string, text: string) => { drafts.set(chatKey, text); keepDrafts(); };
// Words and files of an answer that was taken back or refused: they are in the box again when its question is.
const names = new Map<string, string>(), returned = new Map<string, Upload[]>();
const uploadsOf = (paths: string[]): Upload[] => paths.map(path => ({ name: names.get(path) || path.split(/[\\/]/).pop() || path, path }));
export const putBack = (chatKey: string, text: string, paths: string[] = []) => { setDraft(chatKey, text); returned.set(chatKey, uploadsOf(paths)); };
// Files saved with an unfinished answer show in its box again, unless the box already knows better.
export const seedFiles = (chatKey: string, paths: string[]) => { if (paths.length && !returned.has(chatKey)) returned.set(chatKey, uploadsOf(paths)); };
/** Words a button elsewhere in the window puts into the box, behind what stands there. The person sends them. */
export function addWords(chatKey: string, text: string) {
  const whole = joined(drafts.get(chatKey) || '', text), show = boxes.get(chatKey);
  if (show) show(whole, [], false); else setDraft(chatKey, whole);
}
// What was left in a box that is not on the screen now.
export const leftIn = (chatKey: string) => ({ text: (drafts.get(chatKey) || '').trim(), files: (returned.get(chatKey) || []).filter(file => file.path).map(file => file.path) });
// For a page whose own buttons answer too: what is still in the box, and emptying it once it went along.
export type BoxHandle = { read: () => { text: string; files: string[]; uploading: boolean }; clear: () => void };
// A slow line must not hold a message back: without an answer in this time it goes as it is.
const THERE_MS = 4000;
const IMAGE = /\.(png|jpe?g|gif|webp|bmp)$/i;

async function upload(file: File): Promise<Upload> {
  const response = await fetch(`/api/uploads?name=${encodeURIComponent(file.name || 'pasted-file')}`, { method: 'POST', headers: { 'x-rex-desk': '1' }, body: file });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || !body.path) throw new Error(body.error ? t(body.error) : t('Upload failed.'));
  names.set(body.path, body.name || file.name);
  return { name: body.name || file.name, path: body.path };
}

export function Composer({ chatKey, placeholder, disabled = false, commands, onSend, options, run, ring = null, mentions, tasks, top = null, foot = null, onKey, embedded = false, handle, onRemove, onBox, noSend = false }: {
  chatKey: string; placeholder: string; working?: boolean; disabled?: boolean; commands: Command[];
  onSend: (text: string, files: string[]) => Promise<boolean>; onStop?: () => void;
  options?: ChatOptions; run?: OptionRun | null; ring?: React.ReactNode;
  mentions?: Tag[]; tasks?: Tag[]; top?: React.ReactNode; foot?: React.ReactNode; onKey?: (event: React.KeyboardEvent<HTMLTextAreaElement>) => void;
  /** A second box on the screen (a Needs you card): no page-wide ids, no hold-to-talk, only Attach in its + menu. */ embedded?: boolean; handle?: React.Ref<BoxHandle>;
  /** A file was taken out: whoever keeps the files of this box forgets it too. */ onRemove?: (path: string) => void; /** The words or the files in the box changed. */ onBox?: () => void; /** The page's own button sends what is in the box. */ noSend?: boolean;
}) {
  const say = useUi(state => state.say);
  const box = useRef<HTMLTextAreaElement>(null), picker = useRef<HTMLInputElement>(null), shell = useRef<HTMLDivElement>(null);
  const [text, setText] = useState(() => drafts.get(chatKey) || '');
  const [files, setFiles] = useState<Upload[]>([]);
  // A second box on the screen (a question, a task) takes copies only: the list adds to the chat's own box.
  const refs = useRefsOf(embedded ? '' : chatKey), { own, away } = useProject(refs.length > 0), snap = useSnap();
  useFiles(state => refs.length ? state.rev : 0);
  const [busy, setBusy] = useState(false);
  const [pick, setPick] = useState(0);
  const [plusOpen, setPlusOpen] = useState(false);

  const inside = useRef({ text, files }); inside.current = { text, files };
  useEffect(() => {
    setText(drafts.get(chatKey) || ''); setFiles(returned.get(chatKey) || []);
    // A Needs you question that has to wait keeps its files, as it keeps its words.
    return () => { const ready = inside.current.files.filter(file => file.path); if (embedded && (ready.length || returned.has(chatKey))) returned.set(chatKey, ready); };
  }, [chatKey, embedded]);
  useLayoutEffect(() => {
    const area = box.current; if (!area) return;
    const was = area.style.height; area.style.transition = 'none'; area.style.height = 'auto';
    // A box on a hidden pane (the phone shows the list first) measures 0: leave it its natural one-line height, not 0 px.
    if (!area.scrollHeight) { area.style.height = ''; area.style.transition = ''; return; }
    const next = `${Math.min(area.scrollHeight, 240)}px`;
    // Put the old height back before the new one, so the box grows smoothly instead of jumping.
    area.style.height = was || next; void area.offsetHeight; area.style.transition = ''; area.style.height = next;
  }, [text]);

  const boxed = useRef(false), tellBox = useRef(onBox);
  tellBox.current = onBox;
  useEffect(() => { if (boxed.current) tellBox.current?.(); boxed.current = true; }, [text, files.length]);

  const slash = /^\/(\w*)$/.exec(text.trim());
  const change = (value: string) => { setText(value); setDraft(chatKey, value); setPick(0); if (!value) dictated.current = false; };
  // @ names a member and # a task (group chats), as in public/chat-composer.js menuItems.
  const [caret, setCaret] = useState(0);
  const before = text.slice(0, caret);
  const at = mentions ? /(^|\s)@([\p{L}\p{N}_.-]*)$/u.exec(before) : null, hash = tasks ? /(^|\s)#(\d*)$/.exec(before) : null;
  const insert = (mark: string, name: string, typed: number) => {
    const from = caret - typed - 1, value = `${text.slice(0, from)}${mark}${name} ${text.slice(caret)}`, next = from + mark.length + name.length + 1;
    change(value); setCaret(next);
    requestAnimationFrame(() => { const area = box.current; if (area) { area.focus(); area.selectionStart = area.selectionEnd = next; } });
  };
  const tagged: Command[] = at ? mentions!.filter(item => item.name.toLowerCase().startsWith(at[2].toLowerCase())).map(item => ({ name: item.name, hint: item.hint || '', mark: '@', run: () => insert('@', item.name, at[2].length) }))
    : hash ? tasks!.filter(item => item.name.startsWith(hash[2])).slice(0, 8).map(item => ({ name: item.name, hint: item.hint || '', mark: '#', run: () => insert('#', item.name, hash[2].length) })) : [];
  const matches = slash ? commands.filter(command => command.name.startsWith(slash[1].toLowerCase())) : [];
  // Dictated words land in the box; a dictated message tells the agent speech-to-text may have misheard.
  const dictated = useRef(false), openChat = useRef(chatKey);
  openChat.current = chatKey;
  const live = useLiveText(text, change, chatKey, drafts);
  // Each typed change tells the dictation exactly where it happened, as the classic page's beforeinput/input watch did.
  useEffect(() => {
    const area = box.current; if (!area) return;
    let was: { value: string; from: number; to: number } | null = null;
    const before = () => { was = { value: area.value, from: area.selectionStart, to: area.selectionEnd }; };
    const input = () => { if (was) live.edit(was.value, was.from, was.to, area.value, area.selectionEnd); was = null; };
    area.addEventListener('beforeinput', before); area.addEventListener('input', input);
    return () => { area.removeEventListener('beforeinput', before); area.removeEventListener('input', input); };
  }, [live]);
  const spoken = (words: string) => { live.onText(words); if (words) dictated.current = true; };
  const hint = useVoiceHint();
  useHoldToTalk({ enabled: !embedded && !text && !files.length && !refs.length && !disabled && !matches.length, box, anchor: shell, onStart: live.onStart, onLive: live.onLive, onText: spoken });

  async function add(list: FileList | File[]) {
    let all = true;
    for (const file of Array.from(list)) {
      const entry: Upload = { name: file.name || 'pasted-file', path: '' };
      setFiles(current => [...current, entry]);
      try { const done = await upload(file); setFiles(current => current.map(item => item === entry ? done : item)); }
      catch (error) { setFiles(current => current.filter(item => item !== entry)); say((error as Error).message, true); all = false; }
    }
    return all;
  }

  const show = useRef((_text: string, _files: Upload[], _spoken: boolean) => {});
  show.current = (value, more, spokenIn) => { change(value); setFiles(current => [...more, ...current]); if (spokenIn) dictated.current = true; };
  useEffect(() => {
    if (embedded) return;
    const mine = (...what: Parameters<typeof show.current>) => show.current(...what); boxes.set(chatKey, mine);
    return () => { if (boxes.get(chatKey) === mine) boxes.delete(chatKey); };
  }, [chatKey, embedded]);

  const take = useRef(add); take.current = add;
  useEffect(() => {
    if (embedded) return;
    const mine = { chat: chatKey, add: (list: File[]) => take.current(list) }; useRefs.setState({ box: mine });
    return () => { if (useRefs.getState().box === mine) useRefs.setState({ box: null }); };
  }, [chatKey, embedded]);

  const empty = () => { endDictation(); live.reset(); change(''); setFiles([]); if (!embedded) setRefs(chatKey, []); returned.delete(chatKey); inside.current = { text: '', files: [] }; };
  useImperativeHandle(handle, () => ({
    read: () => { const words = inside.current.text.trim(), all = inside.current.files; return { text: words + (words && dictated.current ? VOICE_NOTE : ''), files: all.filter(file => file.path).map(file => file.path), uploading: all.some(file => !file.path) }; },
    clear: empty,
  }));

  async function send() {
    if (busy) return;
    const command = slash && matches.length ? matches[Math.min(pick, matches.length - 1)] : null;
    if (command) { change(command.fill || ''); if (!command.fill) await command.run(); return; }
    const typed = text.trim(), ready = files.filter(file => file.path);
    if (!typed && !ready.length && !refs.length) return;
    if (files.some(file => !file.path)) { say(t('Wait for the upload to finish.'), true); return; }
    setBusy(true);
    const spokenIn = dictated.current, words = typed + (typed && spokenIn ? VOICE_NOTE : '');
    // Emptied before anything is asked, so keys typed meanwhile start a new message instead of joining this one or getting lost.
    const ours = refs.filter(ref => ref.project);
    if (ours.length) { onTheWay.set(chatKey, text); holdRefs(chatKey, refs); }
    empty();
    // All of it comes back, in front of what was typed or added meanwhile, also when another box shows this chat by now.
    const bring = (list: Ref[]) => {
      const whole = joined(text, drafts.get(chatKey) || ''), show = boxes.get(chatKey);
      if (show) show(whole, ready, spokenIn); else { setDraft(chatKey, whole); if (ready.length) returned.set(chatKey, [...ready, ...(returned.get(chatKey) || [])]); }
      setRefs(chatKey, [...list, ...refsOf(chatKey).filter(ref => !list.some(old => old.path === ref.path))]);
    };
    if (ours.length) {
      saveDrafts();
      // The desk tells nothing about folders outside the projects, so those are not asked. The agent would look for a file that is gone. Without an answer the message goes as it is. A page that loads again breaks the question off just before it goes: the pause keeps the words stored until then.
      const { there } = await api<{ there: Record<string, boolean> }>('/files/there', { method: 'POST', timeout: THERE_MS, data: { paths: ours.map(ref => ref.path) } }).catch(async () => { await new Promise(done => setTimeout(done, 300)); return { there: {} as Record<string, boolean> }; }), gone = ours.filter(ref => there[ref.path] === false);
      if (gone.length) {
        bring(refs.map(ref => ({ ...ref, gone: there[ref.path] === false }))); onTheWay.delete(chatKey); holdRefs(chatKey, []); saveDrafts();
        setBusy(false); return;
      }
      onTheWay.delete(chatKey); holdRefs(chatKey, []); saveDrafts();
    }
    const sent = await onSend(words, [...refs.map(refPath), ...ready.map(file => file.path)]).catch(error => { say((error as Error).message, true); return false; });
    setBusy(false);
    if (!sent && !embedded) bring(refs);
    // The page of a question puts its own words back.
    else if (!sent && !(drafts.get(chatKey) || '')) { if (openChat.current === chatKey) { change(text); setFiles(ready); } else setDraft(chatKey, text); }
    box.current?.focus();
  }

  // The + menu of the classic box: attach, start a room, create an agent, scan for projects, voice settings.
  // Each opens what it names: the new room box, the new agent steps, or Settings > Projects (the old pages are gone).
  // nav.open, not the router hook: the box also draws in the island, outside the router.
  const open = (type: string, id = '') => nav.open?.(type, id);
  const attach: Command = { name: t('Attach a file or image'), hint: '', run: () => picker.current?.click() };
  // For a folder outside the projects: the computer's own folder window opens, and the agent gets the path, never a copy.
  const attachFolder = async () => {
    const { path } = await api<{ path: string }>('/files/pick-folder', { method: 'POST', data: { title: t('Attach a folder') } }).catch(error => { say((error as Error).message, true); return { path: '' }; });
    if (path) addRef(chatKey, { path, name: path.split(/[\\/]/).filter(Boolean).at(-1) || path, dir: true, project: '', projectName: '' });
    box.current?.focus();
  };
  const plusItems: Command[] = embedded ? [attach] : [
    attach,
    ...(snap && !snap.elsewhere && !away && !phone() ? [{ name: t('Attach a folder'), hint: '', run: attachFolder }] : []),
    { name: t('Attach from the project'), hint: '', run: () => showList() },
    { name: t('Start a room'), hint: '', run: () => open('room-new') },
    { name: t('Create an agent'), hint: '', run: () => open('agent-new') },
    { name: t('Scan for projects'), hint: '', run: () => open('settings', 'projects') },
    { name: t('Voice engine and language'), hint: '', run: () => openVoiceSettings() },
  ];
  const menu = matches.length ? matches : tagged.length ? tagged : plusOpen ? plusItems : [];
  const pickMenu = (command: Command) => { if (command.fill) { change(command.fill); setPlusOpen(false); return; } if (!plusOpen && !command.mark) change(''); setPlusOpen(false); void command.run(); };
  useEffect(() => {
    if (!plusOpen) return;
    const away = (event: PointerEvent) => { if (!(event.target as Element).closest?.('.box2')) setPlusOpen(false); };
    // Escape closes the menu wherever the focus is (the + button too, not only the message box).
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); setPlusOpen(false); } };
    document.addEventListener('pointerdown', away); document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', escape); };
  }, [plusOpen]);

  // The file window lies over the chat, so while a file is open the list goes to the browser's top layer, at the same place above the box.
  // On a phone the file is away while the person types.
  const list = useRef<HTMLDivElement>(null), fileOpen = useFiles(state => state.shown), menuOpen = menu.length > 0;
  useLayoutEffect(() => {
    const pop = list.current, host = pop?.closest('.box2'); if (!pop || !host || !fileOpen || phone() || !pop.showPopover) return;
    const place = () => {
      // The app frame is zoomed by the text size, and so is the list: screen pixels are turned into its own.
      const rect = host.getBoundingClientRect(), zoom = rect.width / (host as HTMLElement).offsetWidth || 1, px = (value: number) => `${value / zoom}px`;
      Object.assign(pop.style, { left: px(rect.left), bottom: px(innerHeight - rect.top), maxWidth: px(rect.width), maxHeight: `min(420px, 60vh, ${px(Math.max(120, rect.top - 16))})` });
    };
    pop.popover = 'manual'; pop.showPopover(); place();
    const watch = new ResizeObserver(place); watch.observe(host); watch.observe(document.body);
    return () => { watch.disconnect(); pop.removeAttribute('popover'); pop.removeAttribute('style'); };
  }, [menuOpen, fileOpen]);
  const menuHost = <div id={embedded ? undefined : 'menu'} className={embedded ? 'menu-host' : undefined}>{menu.length ? <div ref={list} className="menu" role="listbox">{menu.map((command, index) => <button key={command.name} type="button" role="option" className={index === pick ? 'on' : ''} onMouseDown={event => event.preventDefault()} onClick={() => pickMenu(command)}><strong>{command.mark ?? '/'}{command.name}</strong>{command.hint ? <small>{command.hint}</small> : null}</button>)}</div> : null}</div>;
  const plusButton = <button type="button" className="icon-btn" data-action="plus" aria-label={t('Add')} title={t('Add')} onClick={() => { setPick(0); setPlusOpen(!plusOpen); }}>{ICON.plus}</button>;
  const field = <textarea ref={box} id={embedded ? undefined : 'draft'} rows={1} value={text} placeholder={hint || placeholder} disabled={disabled}
    onChange={event => { change(event.target.value); setCaret(event.target.selectionStart); }}
    onSelect={event => setCaret(event.currentTarget.selectionStart)}
    onPaste={event => { const pasted = Array.from(event.clipboardData.files); if (pasted.length) { event.preventDefault(); void add(pasted); } }}
    onKeyDown={event => {
      onKey?.(event); if (event.defaultPrevented) return;
      if (tagged.length && (event.key === 'Enter' || event.key === 'Tab') && !event.nativeEvent.isComposing) { event.preventDefault(); pickMenu(menu[Math.min(pick, menu.length - 1)]); return; }
      if (tagged.length && event.key === 'Escape') { event.preventDefault(); setCaret(0); return; }
      if (menu.length && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) { event.preventDefault(); setPick(current => (current + (event.key === 'ArrowDown' ? 1 : menu.length - 1)) % menu.length); return; }
      if (plusOpen && event.key === 'Escape') { event.preventDefault(); setPlusOpen(false); return; }
      if (plusOpen && event.key === 'Enter') { event.preventDefault(); pickMenu(menu[Math.min(pick, menu.length - 1)]); return; }
      if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void send(); }
    }} />;
  const voiceAndSend = <><MicButton onStart={live.onStart} onLive={live.onLive} onText={spoken} disabled={busy || disabled} />
    {noSend ? null : <button type="button" className="send-btn" data-action="send" disabled={busy || disabled} onClick={() => void send()} aria-label={t('Send')} title={t('Send')}>{ICON.up}</button>}</>;
  const filePicker = <input ref={picker} type="file" id={embedded ? undefined : 'file-input'} multiple hidden onChange={event => { if (event.target.files) void add(event.target.files); event.target.value = ''; }} />;

  const gone = refs.filter(ref => ref.gone).map(ref => ref.name).join(', ');
  const chips = <><div className="attach-chips" id={embedded ? undefined : 'attach-chips'}>
    {refs.map(ref => {
      const tag = refTag(ref, refs, own?.path || ''), unsaved = !ref.dir && unsavedFile(ref.path);
      return (
        <span key={ref.path} className={`attach ref ${ref.gone ? 'bad' : ''}`} title={ref.path}>
          {IMAGE.test(ref.path) && !ref.dir ? <SmallPicture className="thumb" src={`/api/files/raw?path=${encodeURIComponent(ref.path)}`} alt="" /> : <span>{ref.dir ? <FolderIcon size={14} /> : ICON.file}</span>}
          {ref.project ? <button type="button" className="nm" onClick={() => void (ref.dir ? openFolder(ref.path) : openFile(ref.path))}>{ref.name}{tag ? <small className="ref-tag">{tag}</small> : null}</button> : <span className="nm">{ref.name}{tag ? <small className="ref-tag">{tag}</small> : null}</span>}
          {ref.gone ? <span className="ref-warn">{t('Not found')}</span> : unsaved ? <><span className="ref-warn">{t('Not saved')}</span><button type="button" className="ref-save" title={t('Your agent reads the saved file. Save it first.')} onClick={() => void saveFile(ref.path)}>{t('Save')}</button></> : null}
          <button type="button" aria-label={t`Remove ${ref.name}`} title={t('Remove')} onClick={() => dropRef(chatKey, ref.path)}>×</button>
        </span>
      );
    })}
    {files.map((file, index) => (
      <span key={`${file.name}:${index}`} className={`attach ${file.error ? 'bad' : ''}`}>
        {file.path && IMAGE.test(file.path) ? <SmallPicture className="thumb" src={uploadUrl(file.path)} alt="" /> : <span>{ICON.file}</span>}
        <span className="nm">{file.name}</span>{file.path ? null : <span className="sp" />}
        <button type="button" aria-label={t('Remove')} onClick={() => { returned.delete(chatKey); setFiles(current => current.filter((_, at) => at !== index)); if (file.path) onRemove?.(file.path); }}>×</button>
      </span>
    ))}
  </div>{gone ? <p className="ref-gone" role="alert">{t`${gone} is not there any more. Take it out, then send.`}</p> : null}</>;

  return (
    <div data-feature="composer" data-spot={embedded ? undefined : 'say'} className={`composer${embedded ? ' composer-embedded' : ''}`} id={embedded ? undefined : 'composer'} ref={shell}
      onDragOver={event => { if (event.dataTransfer.types.includes('Files')) event.preventDefault(); }}
      onDrop={event => { if (!event.dataTransfer.files.length) return; event.preventDefault(); void add(event.dataTransfer.files); }}>
      <div className="composer-inner">{top}{embedded ? null : <HandoffHint run={run as any} />}
        {embedded ? chips : null}
        {embedded ? <div className="box2">{menuHost}{plusButton}{field}{voiceAndSend}{filePicker}</div> : (
          <div className="box2 float-box">{menuHost}{chips}{field}
            <div className="ref-drop" aria-hidden="true"><span>{t('Drop it here to add it to your message')}</span></div>
            <div className="float-bar">
              <span className="float-left">{plusButton}{options ? <SettingsChip chatKey={chatKey} run={run} options={options} disabled={disabled} /> : null}{ring}{foot}</span>
              <span className="float-right">{voiceAndSend}</span>
            </div>{filePicker}
          </div>
        )}
        {embedded ? foot : null}
      </div>
    </div>
  );
}
