/* eslint-disable @typescript-eslint/no-explicit-any */
import { useEffect, useReducer, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { t, locale } from '../../lib/i18n';
import { queryClient } from '../../lib/query';
import { noticesAction, playTone } from '../../../../public/chat-notices.js';
import { checkWebPush, loadPhones, webPushList, webPushState } from '../../../../public/chat-webpush.js';
import { Av } from '../../classic/av';
import { api, refresh, toast, useSt } from './ctx';
import { Panel, Tip } from './bits';

const TONES = (): [string, string][] => [['chime', t('Chime')], ['soft', t('Soft')], ['pop', t('Pop')], ['bell', t('Bell')]];
const onPhone = () => Boolean(window.matchMedia?.('(max-width:760px)').matches);
const ios = () => { const ua = navigator.userAgent; return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1); };
const thisPhone = () => { try { return localStorage.getItem('rex-webpush-phone') || ''; } catch { return ''; } };
const added = (iso: string) => { const at = new Date(iso); if (!iso || Number.isNaN(at.getTime())) return ''; try { return new Intl.DateTimeFormat(locale(), { day: 'numeric', month: 'short', year: 'numeric' }).format(at); } catch { return at.toISOString().slice(0, 10); } };

async function savePref(name: string, value: unknown) {
  const [group, key] = name.split('.'), data = key ? { [group]: { [key]: value } } : { [group]: value };
  try { await api('/notices/prefs', { method: 'POST', data }); await refresh(); } catch (error) { toast((error as Error).message, true); }
}

function Toggle({ name, on, label, help }: { name: string; on: boolean; label: string; help?: string }) {
  return <label className="nt-switch"><input type="checkbox" data-nt-pref={name} defaultChecked={on} /><span className="nt-track" aria-hidden="true"></span><span className="nt-lbl"><b>{label}</b>{help ? <small>{help}</small> : null}</span></label>;
}
const Sel = ({ name, value, options }: { name: string; value: unknown; options: [string | number, string][] }) => <select data-nt-pref={name} defaultValue={String(value)}>{options.map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select>;

function WebPush({ deskError, seen }: { deskError: string; seen: boolean }) {
  const s = webPushState.name || 'off', busy = webPushState.busy;
  const lines: [string, string] = ({
    computer: [t('Turn on from your phone'), t('Open Rex Desk on your phone, then Settings, Notifications, and press Turn on.')],
    'signed-out': [t('Sign in to Rex Desk to get phone notifications.'), t('The ntfy app under Other ways still works without signing in.')],
    'ios-home': [t('Add Rex Desk to your Home Screen first'), t('On iPhone, notifications work only in the Rex Desk app on the Home Screen.')],
    insecure: [t('Needs a secure address'), t('Open Rex Desk on this phone through your Rex Desk link (https), then turn this on.')],
    'ios-old': [t('Needs iOS 16.4 or later'), t('Update the iPhone, or use the ntfy app under Other ways.')],
    unsupported: [t('This browser cannot show Rex Desk notifications'), t('Use the ntfy app under Other ways.')],
    blocked: [t('Notifications are blocked for Rex Desk'), ios() ? t('Open iPhone Settings, Notifications, Rex Desk, and turn on Allow Notifications. Then press Check again.') : t('Tap the lock next to the address, then Permissions, Notifications, Allow. In the installed app: hold its icon, App info, Notifications. Then press Check again.')],
    off: [t('Notifications on this phone'), t('Get a notice when an agent replies or needs you. Tap it to open the chat.')],
    on: [t('On for this phone'), t('You get a notice when an agent replies or needs you. Tap it to open the chat.')],
    error: [t('Not turned on'), ''],
  } as Record<string, [string, string]>)[s] || ['', ''];
  const button = (action: string, label: string) => <button type="button" className={`btn small${action === 'nt-wp-on' ? ' primary' : ''}`} data-action={action} disabled={Boolean(busy)}>{label}</button>;
  const busyLabel = ({ allow: t('Waiting for Allow…'), save: t('Turning on…'), test: t('Sending a test…') } as Record<string, string>)[busy];
  const action = busy ? <button type="button" className="btn small" disabled>{busyLabel}</button>
    : s === 'off' ? button('nt-wp-on', t('Turn on')) : s === 'on' ? button('nt-wp-test', t('Send a test')) : s === 'error' ? button('nt-wp-on', t('Try again')) : s === 'blocked' ? button('nt-wp-check', t('Check again')) : null;
  return (
    <div className="nt-wp" data-wp-state={s}>
      <div className="nt-wp-row"><span className="nt-lbl"><b>{lines[0]}</b>{lines[1] ? <small>{lines[1]}</small> : null}</span>{action}</div>
      {s === 'ios-home' ? <ol className="nt-steps nt-wp-steps"><li>{t('Tap the Share button in Safari.')}</li><li>{t('Tap Add to Home Screen, then Add.')}</li><li>{t('Open Rex Desk from the Home Screen and come back here.')}</li></ol> : null}
      {webPushState.note ? <p className={`small ${s === 'error' ? 'warn-text' : 'muted'} nt-wp-note`} role="status">{t(webPushState.note)}</p> : null}
      {deskError && s !== 'signed-out' && (s !== 'computer' || seen) ? <p className="small warn-text nt-wp-note">{t(deskError)}</p> : null}
    </div>
  );
}

function Phones() {
  if (webPushState.name === 'signed-out') return null;
  const list = webPushList as any;
  if (!list.signedIn) return <div className="nt-wp-list"><p className="small muted nt-wp-empty">{t('Sign in to Rex Desk to see the phones that get notices.')}</p></div>;
  const head = <p className="nt-wp-head">{t('Phones that get notices')}</p>;
  const note = list.note ? <p className={`small ${list.noteBad ? 'warn-text' : 'muted'} nt-wp-note`} role="status">{t(list.note)}</p> : null;
  if (!list.phones) return <div className="nt-wp-list">{head}{list.error && !list.loading
    ? <div className="nt-wp-row"><span className="nt-lbl"><small className="warn-text">{t`Could not load your phones: ${t(list.error)}`}</small></span><button type="button" className="btn small" data-action="nt-wp-list">{t('Try again')}</button></div>
    : <p className="small muted nt-wp-empty" role="status">{t('Looking up your phones…')}</p>}{note}</div>;
  if (!list.phones.length) return <div className="nt-wp-list">{head}<p className="small muted nt-wp-empty">{t('No phone gets notices yet. Turn them on from Rex Desk on the phone.')}</p>{note}</div>;
  const mine = thisPhone();
  return <div className="nt-wp-list">{head}<ul className="nt-wp-phones">{list.phones.map((phone: any) => { const when = added(phone.created); return (
    <li className="nt-wp-phone" data-phone={phone.id} key={phone.id}><span className="nt-lbl"><b>{phone.name}{phone.id === mine ? <> <span className="nt-wp-me">{t('This phone')}</span></> : null}</b>{when ? <small>{t`Added ${when}`}</small> : null}</span><button type="button" className="btn small quiet danger" data-action="nt-wp-remove" data-id={phone.id} data-name={phone.name} disabled={Boolean(list.removing)}>{list.removing === phone.id ? t('Removing…') : t('Remove')}</button></li>); })}</ul>{note}</div>;
}

const Card = ({ title, children, className = '' }: { title: string; children: ReactNode; className?: string }) => <section className={`card nt-card${className}`}><h3>{title}</h3>{children}</section>;

export default function Notify() {
  const { snap } = useSt();
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const data = snap.notices || { recent: [], unread: 0, mutes: [], prefs: {} }, prefs = data.prefs || {}, mutes = new Set<string>(data.mutes || []);
  const push = prefs.push || {}, kinds = prefs.kinds || {}, quiet = prefs.quiet || {}, dnd = prefs.dndUntil && prefs.dndUntil > Date.now();
  const qr = useQuery({ queryKey: ['push-qr', push.topic], enabled: Boolean(push.topic), queryFn: () => api<any>('/notices/push-qr') });
  useEffect(() => {
    (window as any).__rexNoticeSettingsRedraw = redraw;
    const wp = { api, redraw };
    if (!webPushState.checked) void checkWebPush(wp);
    if (!webPushList.asked) void loadPhones(wp);
    return () => { delete (window as any).__rexNoticeSettingsRedraw; };
  }, []);
  const chats = [{ key: 'main:', name: t('Rex Agent') }, ...(snap.rooms || []).map((room: any) => ({ key: `room:${room.id}`, name: room.name, sub: t('Group chat') })),
    ...(snap.specialists || []).filter((agent: any) => agent.runId).map((agent: any) => ({ key: `run:${agent.runId}`, name: agent.name, sub: agent.projectSlug }))];
  const ctx = { api, refresh, toast, ui: { snap }, renderAll: redraw, open: () => {}, openSettings: () => {} };
  const onClick = (event: React.MouseEvent) => {
    const target = (event.target as Element).closest<HTMLElement>('[data-action^="nt-"]'); if (!target) return;
    const action = target.dataset.action!;
    void Promise.resolve(noticesAction(ctx, action, target)).then(() => { if (action === 'nt-new-topic') void queryClient.invalidateQueries({ queryKey: ['push-qr'] }); redraw(); }).catch((error: Error) => toast(error.message, true));
  };
  const onChange = (event: React.ChangeEvent<HTMLElement>) => {
    const el = event.target as HTMLInputElement, name = el.dataset?.ntPref; if (!name) return;
    const value = el.type === 'checkbox' ? el.checked : el.type === 'range' ? Number(el.value) : el.value;
    void savePref(name, value);
    if (name === 'tone' || name === 'volume') playTone(name === 'tone' ? value : prefs.tone, 'reply', name === 'volume' ? value : prefs.volume ?? 0.6);
  };
  return <Panel>
    <h2>{t('Notifications')}</h2><p className="muted">{t('Changes save as you make them.')}</p>
    <Tip id="notify" text={t('Keep pop-ups for questions only, and set quiet hours for the night. Agents that need you then wait in Needs you.')} />
    <div className="nt-settings" onClick={onClick} onChange={onChange}>
      <Card title={t('Phone')} className=" nt-phone">
        <WebPush deskError={prefs.webPushError || ''} seen={Boolean(prefs.webPushSeen)} />
        <Phones />
        {['', 'off', 'on', 'error', 'computer'].includes(webPushState.name) ? <Toggle name="push.always" on={Boolean(push.always)} label={t('Also while I am at this computer')} help={t('Off: the phone gets it only when Rex Desk is not the window in front.')} /> : null}
        <details className="nt-adv nt-other"><summary>{t('Other ways: the ntfy app')}</summary>
          <Toggle name="push.on" on={Boolean(push.on)} label={t('Push to my phone')} help={t('Through the free ntfy app. Arrives even when Rex Desk is closed on the phone.')} />
          <ol className="nt-steps"><li dangerouslySetInnerHTML={{ __html: t`Install ${'<b>ntfy</b>'} from the App Store or Google Play.` }} /><li dangerouslySetInnerHTML={{ __html: t`In ntfy press ${'<b>+</b>'}, then scan this code or paste the topic.` }} /><li dangerouslySetInnerHTML={{ __html: t`Press ${`<b>${t('Send a test push')}</b>`}.` }} /></ol>
          <div className="nt-qr">{qr.data?.svg ? <span dangerouslySetInnerHTML={{ __html: qr.data.svg }} /> : <span className="muted small">{t('Making the code…')}</span>}</div>
          <div className="nt-topic"><code>{push.topic || ''}</code><button type="button" className="btn small" data-action="nt-copy-topic">{t('Copy')}</button></div>
          <div className="nt-chips"><button type="button" className="btn small primary" data-action="nt-push-test">{t('Send a test push')}</button><button type="button" className="btn small quiet" data-action="nt-new-topic" title={t('Use if someone else got this topic')}>{t('New private topic')}</button></div>
          {prefs.pushError ? <p className="small warn-text">{t`Last push failed: ${prefs.pushError}`}</p> : null}
          <details className="nt-adv"><summary>{t('Own ntfy server')}</summary><input type="url" data-nt-pref="push.server" defaultValue={push.server || 'https://ntfy.sh'} aria-label={t('ntfy server address')} /><small className="muted">{t('Anyone with the topic name can read the pushes on ntfy.sh. Turn off "Show the message in pop-ups" to send only who wrote.')}</small></details>
        </details>
      </Card>
      <Card title={t('Do not disturb')}>
        {dnd ? <><p className="nt-dnd on">{t`Quiet until ${new Date(prefs.dndUntil).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' })}`}</p><button type="button" className="btn small" data-action="nt-dnd" data-minutes="0">{t('Turn off')}</button></>
          : <div className="nt-chips">{([[30, '30 min'], [60, '1 hour'], [180, '3 hours'], [720, t('Until tomorrow')]] as [number, string][]).map(([minutes, label]) => <button type="button" key={minutes} className="btn small" data-action="nt-dnd" data-minutes={minutes}>{label}</button>)}</div>}
        <Toggle name="quiet.on" on={Boolean(quiet.on)} label={t('Quiet hours every day')} help={t('Kept in the list, but no pop-ups and no sound.')} />
        <div className="nt-row2"><label>{t('From')}<input type="time" data-nt-pref="quiet.from" defaultValue={quiet.from || '22:00'} /></label><label>To<input type="time" data-nt-pref="quiet.to" defaultValue={quiet.to || '08:00'} /></label></div>
        {prefs.quietNow && !dnd ? <p className="muted small">{t('Quiet hours are on now.')}</p> : null}
      </Card>
      <Card title={t('What to tell you')}>
        <Toggle name="kinds.ask" on={kinds.ask !== false} label={t('Questions and approvals')} help={t('An agent waits for your answer or OK.')} />
        <Toggle name="kinds.reply" on={kinds.reply !== false} label={t('Replies in personal chats')} help={t('An agent finished answering you.')} />
        <Toggle name="kinds.failed" on={kinds.failed !== false} label={t('Stopped or failed work')} />
        <label className="nt-field"><span><b>{t('Group chats')}</b><small>{t('Messages that @mention you always count, unless this is Off.')}</small></span><Sel name="kinds.room" value={kinds.room || 'all'} options={[['all', t('Every message')], ['mentions', t('Only messages to me')], ['off', t('Off')]]} /></label>
        <label className="nt-field"><span><b>{t('Busy group chats')}</b><small>{t('How often one room may pop up.')}</small></span><Sel name="roomGap" value={prefs.roomGap ?? 60} options={[[0, t('Every message')], [60, t('At most once a minute')], [300, t('Every 5 minutes')], [900, t('Every 15 minutes')]]} /></label>
      </Card>
      <section className="card nt-card"><h3>{t('When work finishes')}</h3><p className="muted small">{t("One short note when an agent's task is done, fails or stops on a usage limit.")}</p>
        <Toggle name="report.desktop" on={prefs.report?.desktop !== false} label={t('Desktop notification')} help={t('When Rex Desk is not the window in front.')} />
        <Toggle name="report.phone" on={Boolean(prefs.report?.phone)} label={t('Phone')} help={t('To the phones set up above.')} />
        <Toggle name="report.telegram" on={Boolean(prefs.report?.telegram)} label={t('Telegram')} help={t('To the Telegram chat you linked in Connectors.')} />
      </section>
      <Card title={t('How it reaches you')}>
        <Toggle name="inapp" on={prefs.inapp !== false} label={t('Pop-up inside Rex Desk')} help={onPhone() ? t('At the top of the screen, for chats you are not looking at.') : t('Bottom right, for chats you are not looking at.')} />
        {onPhone() ? null : <Toggle name="windows" on={prefs.windows !== false} label={t('Windows pop-ups')} help={t('When Rex Desk is not the window in front.')} />}
        <Toggle name="preview" on={prefs.preview !== false} label={t('Show the message in pop-ups')} help={t('Off: pop-ups only say who wrote.')} />
        <Toggle name="sound" on={prefs.sound !== false} label={t('Sound')} />
        <div className="nt-row2"><label>{t('Tone')}<Sel name="tone" value={prefs.tone || 'chime'} options={TONES()} /></label><label>{t('Volume')}<input type="range" min="0" max="1" step="0.05" data-nt-pref="volume" defaultValue={prefs.volume ?? 0.6} /></label></div>
        <div className="nt-chips"><button type="button" className="btn small" data-action="nt-hear">{t('Play')}</button><button type="button" className="btn small primary" data-action="nt-test">{t('Send a test notification')}</button></div>
        <p className="muted small">{t('Questions use a rising three-note sound, stops a falling one, so you can tell them apart without looking.')}</p>
      </Card>
      <section className="card nt-card"><h3>{t('Mute a chat')}</h3><p className="muted small">{t('No pop-ups, no sound and no unread count. Its messages stay in the list.')}</p>
        <ul className="nt-mutes">{chats.map(chat => <li key={chat.key}><Av name={chat.name} size="sm" /><span className="nt-mname"><b>{chat.name}</b>{chat.sub ? <small>{chat.sub}</small> : null}</span><button type="button" className={`btn small${mutes.has(chat.key) ? ' on' : ' quiet'}`} data-action="nt-mute" data-key={chat.key} data-on={mutes.has(chat.key) ? '0' : '1'}>{mutes.has(chat.key) ? t('Muted') : t('Mute')}</button></li>)}</ul></section>
    </div>
  </Panel>;
}
