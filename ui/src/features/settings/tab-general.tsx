/* eslint-disable @typescript-eslint/no-explicit-any */
import { useQuery } from '@tanstack/react-query';
import { t, LANGUAGES, language } from '../../lib/i18n';
import { askConfirm } from '../../../../public/confirm.js';
import { signOutPhone } from '../../../../public/chat-webpush.js';
import { LEAST, savedSolid, seeThroughHere } from '../../../../public/see-through.js';
import { api, useSt } from './ctx';
import { Check, Field, Panel, Tip } from './bits';

const SKINS: [string, () => string, string, string, string][] = [['midnight', () => t('Midnight'), '#5b8def', '#7c5cf0', '#0e1220'], ['cyberpunk', () => t('Cyberpunk'), '#ff2bd6', '#00e5ff', '#06030d'], ['gojo', () => t('Gojo'), '#59b4ff', '#e6f2ff', '#040817'], ['crayon', () => t('Crayon'), '#e4572e', '#ffd166', '#fbf5e6'], ['sakura', () => t('Sakura'), '#ff7ab8', '#c4a8ff', '#fff2f7'], ['forest', () => t('Forest'), '#3ddc84', '#a3d977', '#06100b'], ['sunset', () => t('Sunset'), '#ff7a45', '#ff5a8a', '#120708'], ['angkor', () => t('Angkor'), '#a3402a', '#e7967a', '#f3e2d8'], ['lacquer', () => t('Royal lacquer'), '#d8a94b', '#8e2a1c', '#0f0a09'], ['tonle', () => t('Tonle Sap'), '#f392b5', '#76c2a3', '#08151a'], ['waterfest', () => t('Water Festival'), '#e9b949', '#4aa3c4', '#0a1626']];
const SIZES: [string, () => string, () => string][] = [['compact', () => t('Compact'), () => t('More fits on screen')], ['normal', () => t('Normal'), () => t('As before')], ['large', () => t('Large'), () => t('Easier to read')]];
const glassLevel = () => { try { const saved = Number(localStorage.getItem('rex-glass') ?? 72); return Number.isFinite(saved) ? Math.min(100, Math.max(0, saved)) : 72; } catch { return 72; } };

export default function General() {
  const { snap, config } = useSt();
  const autostart = useQuery({ queryKey: ['autostart'], queryFn: () => api<any>('/autostart').catch(() => null) });
  const w = window as any, skin = w.rexSkin?.value || 'midnight', size = w.rexSize?.value || 'compact', glass = glassLevel(), solid = savedSolid();
  const account = snap.account;
  const signOut = async () => {
    if (!await askConfirm(t('Sign out of Rex Desk on this computer? Running agents of this account stop.'))) return;
    await signOutPhone(api); await api('/auth/logout', { method: 'POST', data: {} }); location.href = '/signin';
  };
  return (
    <Panel>
      <h2>{t('General')}</h2>
      <Field label={t('Language')} help={t('Rex Desk shows in the language you pick.')}>
        <div className="lang-pick" role="radiogroup" aria-label={t('Language')}>{LANGUAGES.map((item: any) => <button type="button" role="radio" key={item.code} className={item.code === language() ? 'on' : ''} aria-checked={item.code === language()} data-lang={item.code} lang={item.code}>{item.native}</button>)}</div>
      </Field>
      <Check name="newLook" on={config().newLook === true} label={t('Try the new look')} help={t('Opens the rebuilt Rex Desk. It is a preview: a page not rebuilt yet opens in the classic look. Turn it off any time.')} />
      <Tip id="general" text={t('Set your name so agents call you by it, and turn on "Start Rex Desk when I sign in" so schedules and your phone keep working.')} />
      {account?.email ? <div className="st-account"><span className="si-avatar">{account.email[0].toUpperCase()}</span><span><b>{account.email}</b><small>{t`${account.role === 'superadmin' ? t('Superadmin') : t('Member')} · this computer`}</small></span><button type="button" className="btn small" onClick={() => void signOut()}>{t('Sign out')}</button></div> : null}
      <Field label={t('Your name')} help={t('Agents call you by this name.')}><input name="name" defaultValue={config().name ?? ''} maxLength={60} /></Field>
      <Field label={t('Look')}>
        <div className="st-skins" role="radiogroup" aria-label={t('Look')}>{SKINS.map(([key, label, a, b, base]) => <button type="button" role="radio" key={key} className={`st-skin${skin === key ? ' on' : ''}`} aria-checked={skin === key} data-st-skin={key} data-a={a} data-b={b} data-base={base}><span className="st-skin-swatch"><i></i><i></i></span><span>{label()}</span></button>)}</div>
      </Field>
      <Field label={t('Glass')} help={t('How see-through Rex Desk is.')}>
        <div className="st-glass" data-glass-box>
          <span className="glass-track"><input type="range" min="0" max="100" step="1" defaultValue={glass} data-glass-set aria-label={t('Transparency')} /><output data-glass-value>{glass}%</output></span>
          <div className="glass-row"><button type="button" data-glass="0">{t('Solid')}</button><button type="button" data-glass="72">{t('Default')}</button><button type="button" data-glass="100">{t('Clear')}</button></div>
        </div>
      </Field>
      <Field label={t('Text size')}>
        <div className="st-size" role="radiogroup" aria-label={t('Text size')}>{SIZES.map(([key, label, hint]) => <button type="button" role="radio" key={key} className={size === key ? 'on' : ''} aria-checked={size === key} data-st-size={key}><b>{label()}</b><small>{hint()}</small></button>)}</div>
      </Field>
      {seeThroughHere() ? <Field label={t('See-through window')} help={t('Drag left to see what is behind Rex Desk, right for solid. It never goes below 20%. Ctrl+Shift+0 or the tray icon makes it solid again.')}>
        <div className="st-solid"><span className="solid-box" data-solid-box><svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><circle cx="8" cy="8" r="5.5" fill="none" stroke="currentColor" strokeWidth="1.3" /><path d="M8 2.5a5.5 5.5 0 0 1 0 11z" fill="currentColor" /></svg><input type="range" min={LEAST} max="100" step="1" defaultValue={solid} data-solid aria-label={t('How solid the window is')} title={t('See-through window: left shows more of what is behind it')} /><output data-solid-value>{solid >= 100 ? t('Solid') : `${solid}%`}</output></span><button type="button" className="btn small" data-solid-reset>{t('Make solid')}</button></div>
      </Field> : null}
      <Field label={t('Light or dark')}>
        <select name="theme" defaultValue={w.rexTheme?.preference || 'system'}>{[['system', t('Follow Windows')], ['dark', t('Dark')], ['light', t('Light')]].map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
      </Field>
      {autostart.isFetched ? <Check name="autostart" on={Boolean(autostart.data?.enabled)} label={t('Start Rex Desk when I sign in to Windows')} help={t('So schedules, away mode and your phone keep working without opening the app.')} /> : null}
    </Panel>
  );
}
