import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { t } from '../../lib/i18n';
import { VOICE_NOTE, uploadUrl } from '../../lib/chat';
import { useUi } from '../../lib/ui-store';
import { OptionPickers, type ChatOptions, type OptionRun } from './options';
import { MicButton, endDictation, useHoldToTalk, useLiveText, useVoiceHint } from './voice';

export type Upload = { name: string; path: string; error?: boolean };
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

export function Composer({ chatKey, placeholder, working, disabled = false, commands, onSend, onStop, options, run }: {
  chatKey: string; placeholder: string; working: boolean; disabled?: boolean; commands: Command[];
  onSend: (text: string, files: string[]) => Promise<boolean>; onStop: () => void;
  options?: ChatOptions; run?: OptionRun | null;
}) {
  const say = useUi(state => state.say);
  const box = useRef<HTMLTextAreaElement>(null), picker = useRef<HTMLInputElement>(null), shell = useRef<HTMLDivElement>(null);
  const [text, setText] = useState(() => drafts.get(chatKey) || '');
  const [files, setFiles] = useState<Upload[]>([]);
  const [busy, setBusy] = useState(false);
  const [pick, setPick] = useState(0);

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

  return (
    <div className="composer" ref={shell}
      onDragOver={event => { if (event.dataTransfer.types.includes('Files')) event.preventDefault(); }}
      onDrop={event => { if (!event.dataTransfer.files.length) return; event.preventDefault(); void add(event.dataTransfer.files); }}>
      {matches.length ? (
        <ul className="commands" role="listbox" aria-label={t('Commands')}>
          {matches.map((command, index) => (
            <li key={command.name} role="option" aria-selected={index === pick}>
              <button type="button" onMouseDown={event => event.preventDefault()} onClick={() => { change(''); void command.run(); }}><b>/{command.name}</b><span>{command.hint}</span></button>
            </li>
          ))}
        </ul>
      ) : null}
      {files.length ? (
        <div className="chips">
          {files.map((file, index) => (
            <span key={`${file.name}:${index}`} className="chip">
              {file.path && IMAGE.test(file.path) ? <img src={uploadUrl(file.path)} alt="" /> : null}
              <span className="chip-name">{file.name}</span>
              {file.path ? null : <span className="spin" aria-label={t('Uploading')} />}
              <button type="button" aria-label={t('Remove')} onClick={() => setFiles(current => current.filter((_, at) => at !== index))}>×</button>
            </span>
          ))}
        </div>
      ) : null}
      <div className="composer-box">
        <input ref={picker} type="file" multiple hidden onChange={event => { if (event.target.files) void add(event.target.files); event.target.value = ''; }} />
        <textarea ref={box} id="draft" rows={1} value={text} placeholder={hint || placeholder} disabled={disabled} aria-label={t('Message')}
          onChange={event => change(event.target.value)}
          onPaste={event => { const pasted = Array.from(event.clipboardData.files); if (pasted.length) { event.preventDefault(); void add(pasted); } }}
          onKeyDown={event => {
            if (matches.length && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) { event.preventDefault(); setPick(current => (current + (event.key === 'ArrowDown' ? 1 : matches.length - 1)) % matches.length); return; }
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void send(); }
          }} />
        <div className="composer-tools">
          <button type="button" className="btn quiet icon" aria-label={t('Attach files')} title={t('Attach files')} onClick={() => picker.current?.click()}>
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m21 11-8.5 8.5a5 5 0 0 1-7-7L14 4a3.3 3.3 0 0 1 4.7 4.7L10.2 17.2a1.7 1.7 0 0 1-2.4-2.4L15.5 7" /></svg>
          </button>
          {options ? <OptionPickers chatKey={chatKey} run={run} options={options} disabled={disabled} /> : null}
          <span className="grow" />
          <MicButton onLive={live.onLive} onText={spoken} disabled={busy || disabled} />
          {working && !text.trim() && !files.length
            ? <button type="button" className="round-btn stop" onClick={onStop} aria-label={t('Stop')} title={t('Stop')}><svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" /></svg></button>
            : <button type="button" className="round-btn send" disabled={busy || disabled || (!text.trim() && !files.length)} onClick={() => void send()} aria-label={t('Send')} title={t('Send')}><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 19V5M6 11l6-6 6 6" /></svg></button>}
        </div>
      </div>
      <p className="composer-hint">{t('Type / for commands · hold Space to talk')}</p>
    </div>
  );
}
