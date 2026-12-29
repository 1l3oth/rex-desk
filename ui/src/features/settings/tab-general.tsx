/* eslint-disable @typescript-eslint/no-explicit-any */
import { useQuery } from '@tanstack/react-query';
import { t } from '../../lib/i18n';
import { LanguagePick } from '../../components/language-pick';
import { askConfirm } from '../../../../public/confirm.js';
import { signOutPhone } from '../../lib/webpush';
import { forgetDesk } from '../../lib/last-desk';
import { seeThroughHere, setSolid } from '../../../../public/see-through.js';
import { SolidSlider } from '../../components/solid-slider';
import { api, useSt } from './ctx';
import { Check, Field, Panel, Tip } from './bits';
import { calm } from '../../lib/calm';
import { phone } from '../../lib/keyboard';

const SKINS: [string, () => string, string, string, string][] = [['midnight', () => t('Midnight'), '#5b8def', '#7c5cf0', '#0e1220'], ['cyberpunk', () => t('Cyberpunk'), '#ff2bd6', '#00e5ff', '#06030d'], ['gojo', () => t('Gojo'), '#59b4ff', '#e6f2ff', '#040817'], ['crayon', () => t('Crayon'), '#e4572e', '#ffd166', '#fbf5e6'], ['sakura', () => t('Sakura'), '#ff7ab8', '#c4a8ff', '#fff2f7'], ['forest', () => t('Forest'), '#3ddc84', '#a3d977', '#06100b'], ['sunset', () => t('Sunset'), '#ff7a45', '#ff5a8a', '#120708'], ['angkor', () => t('Angkor'), '#a3402a', '#e7967a', '#f3e2d8'], ['lacquer', () => t('Royal lacquer'), '#d8a94b', '#8e2a1c', '#0f0a09'], ['tonle', () => t('Tonle Sap'), '#f392b5', '#76c2a3', '#08151a'], ['waterfest', () => t('Water Festival'), '#e9b949', '#4aa3c4', '#0a1626'], ['christmas', () => t('Christmas'), '#f25c63', '#3fae6a', '#04110a']];
const SIZES: [string, () => string, () => string][] = [['compact', () => t('Compact'), () => t('More fits on screen')], ['normal', () => t('Normal'), () => t('As before')], ['large', () => t('Large'), () => t('Easier to read')]];
const glassLevel = () => { try { const saved = Number(localStorage.getItem('rex-glass') ?? 72); return Number.isFinite(saved) ? Math.min(100, Math.max(0, saved)) : 72; } catch { return 72; } };

export default function General() {
  const { snap, config } = useSt();
  const autostart = useQuery({ queryKey: ['autostart'], queryFn: () => api<any>('/autostart').catch(() => null) });
  const w = window as any, skin = w.rexSkin?.value || 'midnight', size = w.rexSize?.value || 'compact', glass = glassLevel();
  const account = snap.account;
  const signOut = async () => {
    if (!await askConfirm(t('Sign out of Rex Desk on this computer? Running agents of this account stop.'))) return;
    await signOutPhone(api); await api('/auth/logout', { method: 'POST', data: {} }); await forgetDesk(); location.href = '/signin';
  };
  return (
    <Panel>
      <h2>{t('General')}</h2>
      <Field label={t('Language')} help={t('Rex Desk shows in the language you pick.')}>
        <LanguagePick label={t('Language')} />
      </Field>
      <Tip id="general" text={t('Set your name so agents call you by it, and turn on "Start Rex Desk when I sign in" so schedules and your phone keep working.')} />
      {account?.email ? <div className="st-account"><span className="si-avatar">{account.email[0].toUpperCase()}</span><span><b>{account.email}</b><small>{t`${account.role === 'superadmin' ? t('Superadmin') : t('Member')} · this computer`}</small></span><button type="button" className="btn small" onClick={() => void signOut()}>{t('Sign out')}</button></div> : null}
      <Field label={t('Your name')} help={t('Agents call you by this name.')}><input name="name" defaultValue={config().name ?? ''} maxLength={60} /></Field>
      <Field label={t('Look')}>
        <div className="st-skins" role="radiogroup" aria-label={t('Look')}>{SKINS.map(([key, label, a, b, base]) => <button type="button" role="radio" key={key} className={`st-skin${skin === key ? ' on' : ''}`} aria-checked={skin === key} data-st-skin={key} data-a={a} data-b={b} data-base={base}><span className="st-skin-swatch"><i></i><i></i></span><span>{label()}</span></button>)}</div>
      </Field>
      {/* The phone has its own list, without desks. */}
      {phone() ? null : <Field label={t('Lively or calm')} help={t('Lively: your teams sit at their desks. Calm: plain lists and a still background. What loads or works keeps moving.')}>
        <div className="st-size" role="radiogroup" aria-label={t('Lively or calm')}>{([['off', t('Lively')], ['on', t('Calm')]] as const).map(([key, label]) => <button type="button" role="radio" key={key} className={calm() === (key === 'on') ? 'on' : ''} aria-checked={calm() === (key === 'on')} data-st-calm={key} aria-label={label}><b>{label}</b></button>)}</div>
      </Field>}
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
        <div className="st-solid"><SolidSlider /><button type="button" className="btn small" onClick={() => setSolid(100)}>{t('Make solid')}</button></div>
      </Field> : null}
      <Field label={t('Light or dark')}>
        <select name="theme" defaultValue={w.rexTheme?.preference || 'system'}>{[['system', t('Follow the system')], ['dark', t('Dark')], ['light', t('Light')]].map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
      </Field>
      {autostart.data?.supported ? <Check name="autostart" on={Boolean(autostart.data.enabled)} label={t('Start Rex Desk when I sign in to Windows')} help={t('So schedules, away mode and your phone keep working without opening the app.')} /> : null}
    </Panel>
  );
}
