import { useEffect, useRef, useState } from 'react';
import { t } from '../../lib/i18n';
import { useUi } from '../../lib/ui-store';
import { Picker, type PickItem } from '../picker';
import { FloatPop } from './float-pop';
import { EFFORT_HINT, EFFORT_LABEL, LOCAL, MODE_HINT, aiName, effortsOf, sentProvider, useChatPicks, type ChatOptions, type OptionRun } from './options';
import '../../styles/composer-float.css';

const PROVIDERS = [
  { id: 'claude', mark: 'C', label: t('Claude Code'), hint: t('Your Claude plan') },
  { id: 'codex', mark: 'X', label: t('Codex'), hint: t('Your ChatGPT plan') },
  { id: 'gemini', mark: 'G', label: t('Gemini'), hint: t('Your Google account, through Antigravity') },
  { id: 'openrouter', mark: 'O', label: t('OpenRouter'), hint: t('Your OpenRouter key, any model it offers') },
  { id: LOCAL, mark: 'L', label: t('Local AI'), hint: t('A model on this computer: free and private, no account needed') },
];
const SAFE = ['auto', 'acceptEdits'];
const SHIELD = (mode: string) => (
  <svg className={`chip-shield ${mode === 'bypassPermissions' ? 'risky' : SAFE.includes(mode) ? 'safe' : ''}`} viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 3 5 6v6c0 4.5 3 7.8 7 9 4-1.2 7-4.5 7-9V6l-7-3Z" />
    {mode === 'bypassPermissions' ? <path d="M12 8v5M12 16h.01" /> : SAFE.includes(mode) ? <path d="m9.5 12 1.7 1.8 3.6-3.6" /> : null}
  </svg>
);

// One chip for the AI, model, effort and permission of the next message, and one popup to change them.
export function SettingsChip({ chatKey, run, options, disabled = false }: { chatKey: string; run?: OptionRun | null; options: ChatOptions; disabled?: boolean }) {
  const say = useUi(state => state.say);
  const [open, setOpen] = useState(false);
  const [ask, setAsk] = useState<string | null>(null);
  const host = useRef<HTMLSpanElement>(null), chip = useRef<HTMLButtonElement>(null), panel = useRef<HTMLDivElement>(null);
  const { choices, provider, model, effort, permissionMode } = options;
  const { pickProvider, pickField } = useChatPicks.getState();
  useEffect(() => { setAsk(null); setOpen(false); }, [chatKey]);
  useEffect(() => {
    if (!open) return;
    // The model and permission lists open in a layer on the page body: a click there stays inside.
    const away = (event: PointerEvent) => { const target = event.target as Element; if (!host.current?.contains(target) && !panel.current?.contains(target) && !target.closest?.('.pop')) { setOpen(false); setAsk(null); } };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); setOpen(false); setAsk(null); chip.current?.focus(); } };
    document.addEventListener('pointerdown', away); document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', escape); };
  }, [open]);

  const efforts = effortsOf(choices, model);
  const models: PickItem[] = choices.models.map(item => ({ value: item.id, label: item.label, hint: item.hint, disabled: item.disabled }));
  const modes: PickItem[] = choices.modes.map(item => ({ value: item.id, label: t(item.label), hint: item.hint ? t(item.hint) : MODE_HINT[item.id] }));
  const modelName = choices.models.find(item => item.id === model)?.label || aiName(provider);
  const modeName = modes.find(item => item.value === permissionMode)?.label || '';
  const level = efforts.indexOf(effort) + 1;
  const full = [aiName(provider), modelName !== aiName(provider) ? modelName : '', effort ? t`Effort: ${EFFORT_LABEL[effort] || effort}` : '', modeName ? t`Permission: ${modeName}` : ''].filter(Boolean).join(' · ');

  const choose = (value: string) => { pickProvider(chatKey, value); setAsk(null); say(t`Your next message goes to ${aiName(value)}.`); };
  const changeProvider = (value: string) => {
    if (value === provider) return;
    // Another AI cannot reopen the conversation, so a chat with a session asks first.
    if (run?.sessionId && sentProvider(value) !== (run.provider || 'claude')) setAsk(value); else choose(value);
  };
  const changeMode = (value: string) => {
    pickField(chatKey, 'permissionMode', value);
    if (value === 'bypassPermissions') say(provider === 'codex' ? t('Full access: Codex edits and runs anything, online too, without asking.') : provider === 'openrouter' ? t('Full access: the agent edits and runs anything without asking.') : t('Dangerous: the agent runs tools without asking.'), true);
  };

  return (
    <span className="set-chip-host" ref={host}>
      <input type="hidden" id="opt-provider" value={provider} readOnly />
      <input type="hidden" id="opt-model" value={model} readOnly />
      <input type="hidden" id="opt-effort" value={effort} readOnly />
      <input type="hidden" id="opt-mode" value={permissionMode} readOnly />
      <button ref={chip} type="button" className="set-chip" data-action="settings" aria-haspopup="dialog" aria-expanded={open} disabled={disabled} title={full} aria-label={t`Agent settings: ${full}`} onClick={() => { setOpen(!open); setAsk(null); }}>
        <span className="chip-model">{modelName.replace(/ \(.*\)$/, '')}</span>
        {efforts.length ? <><span className="chip-sep" /><span className="chip-bars" data-level={level} aria-hidden="true">{efforts.map((id, index) => <i key={id} className={index < level ? 'on' : ''} style={{ height: `${4 + Math.round((index + 1) * 8 / efforts.length)}px` }} />)}</span></> : null}
        {permissionMode ? <><span className="chip-sep" />{SHIELD(permissionMode)}</> : null}
      </button>
      {open ? (
        <FloatPop ref={panel} anchor={chip} className="set-pop" role="dialog" label={t('Agent settings')}>
          <div className="set-row">
            <div className="set-label">{t('AI')}</div>
            <div className="set-provs" role="radiogroup" aria-label={t('AI')}>
              {PROVIDERS.map(item => (
                <button key={item.id} type="button" role="radio" aria-checked={provider === item.id} className={`set-prov ${provider === item.id ? 'on' : ''}`} data-provider={item.id} title={item.hint} onClick={() => changeProvider(item.id)}>
                  <span className="set-dot" aria-hidden="true">{item.mark}</span><span className="set-prov-name">{item.label}</span><small>{item.hint}</small>
                </button>
              ))}
            </div>
            {ask ? (
              <div className="opt-switch set-switch" role="alertdialog" aria-label={t('Switch')}>
                <span className="opt-switch-text">{t`Switch ${run?.title || t('This chat')} to ${aiName(ask)}?

${aiName(ask)} cannot continue the current session. It starts a new one and first rereads the whole conversation, which takes time and uses tokens on its account.`}</span>
                <span className="opt-switch-acts">
                  <button type="button" className="btn quiet" data-confirm="no" onClick={() => setAsk(null)}>{t('Cancel')}</button>
                  <button type="button" className="btn primary" data-confirm="yes" onClick={() => choose(ask)}>{t('Switch')}</button>
                </span>
              </div>
            ) : null}
          </div>
          {models.length ? <div className="set-row"><div className="set-label">{t('Model')}</div><Picker id="opt-model" field={false} label={t('Model')} value={model} items={models} searchable={models.length > 8} onChange={value => pickField(chatKey, 'model', value)} /></div> : null}
          {efforts.length ? (
            <div className="set-row">
              <div className="set-label">{t('Effort')}</div>
              <div className="set-seg" role="radiogroup" aria-label={t('Effort')}>
                {efforts.map(id => <button key={id} type="button" role="radio" aria-checked={effort === id} className={effort === id ? 'on' : ''} data-effort={id} title={EFFORT_HINT[id]} onClick={() => pickField(chatKey, 'effort', id)}>{EFFORT_LABEL[id] || id}</button>)}
              </div>
            </div>
          ) : null}
          {modes.length ? <div className="set-row"><div className="set-label">{t('Permission')}</div><Picker id="opt-mode" field={false} label={t('Permission')} value={permissionMode} items={modes} onChange={changeMode} /></div> : null}
        </FloatPop>
      ) : null}
    </span>
  );
}
