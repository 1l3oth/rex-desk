import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { t } from '../../lib/i18n';
import { VOICE_NOTE, uploadUrl } from '../../lib/chat';
import { useUi } from '../../lib/ui-store';
import { OptionPickers, type ChatOptions, type OptionRun } from './options';
import { MicButton, endDictation, openVoiceSettings, useHoldToTalk, useLiveText, useVoiceHint } from './voice';
import { useNavigate } from '@tanstack/react-router';
import { Raw } from '../../classic/av';

export type Upload = { name: string; path: string; error?: boolean };
// The classic box's own drawings (public/chat-composer.js).
const ICON = {
  plus: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
  up: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5M5 12l7-7 7 7"/></svg>',
  file: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/></svg>',
  help: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M9.2 9a2.8 2.8 0 0 1 5.4 1c0 1.8-2.6 2.2-2.6 4"/><path d="M12 17h.01"/></svg>',
};
export type Command = { name: string; hint: string; run: () => void | Promise<void> };

// Drafts live per chat for the session, so switching chats never loses what was typed.
const drafts = new Map<string, string>();
const IMAGE = /\.(png|jpe?g|gif|webp|bmp)$/i;

async function upload(file: File): Promise<Upload> {
  const response = await fetch(`/api/uploads?name=${encodeURIComponent(file.name || 'pasted-file')}`, { method: 'POST', headers: { 'x-rex-desk': '1' }, body: file });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || !body.path) throw new Error(body.error ? t(body.error) : t('Upload failed.'));
  return { name: body.name || file.name, path: body.path };
}

export function Composer({ chatKey, placeholder, disabled = false, commands, onSend, options, run, ring = null }: {
  chatKey: string; placeholder: string; working?: boolean; disabled?: boolean; commands: Command[];
  onSend: (text: string, files: string[]) => Promise<boolean>; onStop?: () => void;
  options?: ChatOptions; run?: OptionRun | null; ring?: React.ReactNode;
}) {
  const say = useUi(state => state.say);
  const box = useRef<HTMLTextAreaElement>(null), picker = useRef<HTMLInputElement>(null), shell = useRef<HTMLDivElement>(null);
  const [text, setText] = useState(() => drafts.get(chatKey) || '');
  const [files, setFiles] = useState<Upload[]>([]);
  const [busy, setBusy] = useState(false);
  const [pick, setPick] = useState(0);
  const [plusOpen, setPlusOpen] = useState(false);

  useEffect(() => { setText(drafts.get(chatKey) || ''); setFiles([]); }, [chatKey]);
  useLayoutEffect(() => { const area = box.current; if (!area) return; area.style.height = 'auto'; area.style.height = `${Math.min(area.scrollHeight, 240)}px`; }, [text]);

  const slash = /^\/(\w*)$/.exec(text.trim());
  const matches = slash ? commands.filter(command => command.name.startsWith(slash[1].toLowerCase())) : [];
  const change = (value: string) => { setText(value); drafts.set(chatKey, value); setPick(0); if (!value) dictated.current = false; };
  // Dictated words land in the box; a dictated message tells the agent speech-to-text may have misheard.
  const dictated = useRef(false);
  const live = useLiveText(text, change);
  const spoken = (words: string) => { live.onText(words); if (words) dictated.current = true; };
  const hint = useVoiceHint();
  useHoldToTalk({ enabled: !text && !files.length && !disabled && !matches.length, box, anchor: shell, onLive: live.onLive, onText: spoken });

  async function add(list: FileList | File[]) {
    for (const file of Array.from(list)) {
      const entry: Upload = { name: file.name || 'pasted-file', path: '' };
      setFiles(current => [...current, entry]);
      try { const done = await upload(file); setFiles(current => current.map(item => item === entry ? done : item)); }
      catch (error) { setFiles(current => current.filter(item => item !== entry)); say((error as Error).message, true); }
    }
  }

  async function send() {
    if (busy) return;
    const command = slash && matches.length ? matches[Math.min(pick, matches.length - 1)] : null;
    if (command) { change(''); await command.run(); return; }
    const typed = text.trim(), ready = files.filter(file => file.path);
    if (!typed && !ready.length) return;
    if (files.some(file => !file.path)) { say(t('Wait for the upload to finish.'), true); return; }
    endDictation(); live.reset();
    setBusy(true);
    const sent = await onSend(typed + (typed && dictated.current ? VOICE_NOTE : ''), ready.map(file => file.path)).catch(error => { say((error as Error).message, true); return false; });
    setBusy(false);
    if (sent) { change(''); setFiles([]); }
    box.current?.focus();
  }

  // The + menu of the classic box: attach, start a room, create an agent, scan for projects, voice settings.
  const go = useNavigate();
  const plusItems: Command[] = [
    { name: t('Attach a file or image'), hint: '', run: () => picker.current?.click() },
    { name: t('Start a room'), hint: '', run: () => void go({ to: '/$section', params: { section: 'rooms' } }) },
    { name: t('Create an agent'), hint: '', run: () => void go({ to: '/$section', params: { section: 'agents' } }) },
    { name: t('Scan for projects'), hint: '', run: () => void go({ to: '/$section', params: { section: 'agents' } }) },
    { name: t('Voice engine and language'), hint: '', run: () => openVoiceSettings() },
  ];
  const menu = matches.length ? matches : plusOpen ? plusItems : [];
  const pickMenu = (command: Command) => { if (!plusOpen) change(''); setPlusOpen(false); void command.run(); };
  useEffect(() => {
    if (!plusOpen) return;
    const away = (event: PointerEvent) => { if (!(event.target as Element).closest?.('.box2')) setPlusOpen(false); };
    document.addEventListener('pointerdown', away); return () => document.removeEventListener('pointerdown', away);
  }, [plusOpen]);

  return (
    <div className="composer" id="composer" ref={shell}
      onDragOver={event => { if (event.dataTransfer.types.includes('Files')) event.preventDefault(); }}
      onDrop={event => { if (!event.dataTransfer.files.length) return; event.preventDefault(); void add(event.dataTransfer.files); }}>
      <div className="composer-inner"><div id="handoff-hint" />
        <div className="attach-chips" id="attach-chips">
          {files.map((file, index) => (
            <span key={`${file.name}:${index}`} className={`attach ${file.error ? 'bad' : ''}`}>
              {file.path && IMAGE.test(file.path) ? <img className="thumb" src={uploadUrl(file.path)} alt="" /> : <Raw html={ICON.file} />}
              <span className="nm">{file.name}</span>{file.path ? null : <span className="sp" />}
              <button type="button" aria-label={t('Remove')} onClick={() => setFiles(current => current.filter((_, at) => at !== index))}>×</button>
            </span>
          ))}
        </div>
        <div className="box2">
          <div id="menu">{menu.length ? <div className="menu" role="listbox">{menu.map((command, index) => <button key={command.name} type="button" role="option" className={index === pick ? 'on' : ''} onMouseDown={event => event.preventDefault()} onClick={() => pickMenu(command)}><strong>/{command.name}</strong>{command.hint ? <small>{command.hint}</small> : null}</button>)}</div> : null}</div>
          <button type="button" className="icon-btn" data-action="plus" aria-label={t('Add')} title={t('Add')} onClick={() => { setPick(0); setPlusOpen(!plusOpen); }} dangerouslySetInnerHTML={{ __html: ICON.plus }} />
          <textarea ref={box} id="draft" rows={1} value={text} placeholder={hint || placeholder} disabled={disabled}
            onChange={event => change(event.target.value)}
            onPaste={event => { const pasted = Array.from(event.clipboardData.files); if (pasted.length) { event.preventDefault(); void add(pasted); } }}
            onKeyDown={event => {
              if (menu.length && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) { event.preventDefault(); setPick(current => (current + (event.key === 'ArrowDown' ? 1 : menu.length - 1)) % menu.length); return; }
              if (plusOpen && event.key === 'Escape') { event.preventDefault(); setPlusOpen(false); return; }
              if (plusOpen && event.key === 'Enter') { event.preventDefault(); pickMenu(menu[Math.min(pick, menu.length - 1)]); return; }
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void send(); }
            }} />
          <MicButton onLive={live.onLive} onText={spoken} disabled={busy || disabled} />
          <button type="button" className="send-btn" data-action="send" disabled={busy || disabled} onClick={() => void send()} aria-label={t('Send')} title={t('Send')} dangerouslySetInnerHTML={{ __html: ICON.up }} />
          <input ref={picker} type="file" id="file-input" multiple hidden onChange={event => { if (event.target.files) void add(event.target.files); event.target.value = ''; }} />
        </div>
        <div className="foot"><button type="button" className="icon-btn help-btn" onClick={() => { change('/'); box.current?.focus(); }} aria-label={t('Help')} title={t('See everything you can type here')} dangerouslySetInnerHTML={{ __html: ICON.help }} /><span className="hint">{t('Type / for commands · hold Space to talk')}</span><span className="spacer" />
          {options ? <OptionPickers chatKey={chatKey} run={run} options={options} disabled={disabled} /> : null}
          {ring}
        </div>
      </div>
    </div>
  );
}
