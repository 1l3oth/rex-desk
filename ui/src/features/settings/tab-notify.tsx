/* eslint-disable @typescript-eslint/no-explicit-any */
import { useReducer, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { t, locale } from '../../lib/i18n';
import { queryClient } from '../../lib/query';
import { playTone } from '../../lib/notices';
import { noticeAction } from '../../components/notices';
import { Phones, WebPushRow, useWebPush } from '../../components/webpush';
import { webPushState } from '../../lib/webpush';
import { Av } from '../../classic/av';
import { TimeField } from '../../design/time';
import { OffersSwitch } from '../news/offers';
import { api, refresh, toast, useSt } from './ctx';
import { Panel, Tip } from './bits';

const TONES = (): [string, string][] => [['chime', t('Chime')], ['soft', t('Soft')], ['pop', t('Pop')], ['bell', t('Bell')]];
const onPhone = () => Boolean(window.matchMedia?.('(max-width:760px)').matches);
async function savePref(name: string, value: unknown) {
  const [group, key] = name.split('.'), data = key ? { [group]: { [key]: value } } : { [group]: value };
  try { await api('/notices/prefs', { method: 'POST', data }); await refresh(); } catch (error) { toast((error as Error).message, true); }
}

function Toggle({ name, on, label, help }: { name: string; on: boolean; label: string; help?: string }) {
  return <label className="nt-switch"><input type="checkbox" data-nt-pref={name} defaultChecked={on} /><span className="nt-track" aria-hidden="true"></span><span className="nt-lbl"><b>{label}</b>{help ? <small>{help}</small> : null}</span></label>;
}
const Sel = ({ name, value, options }: { name: string; value: unknown; options: [string | number, string][] }) => <select data-nt-pref={name} defaultValue={String(value)}>{options.map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select>;

// A sentence with one word in bold where the mark sits (the words come translated; the bold word is a name).
const MARK = '\u0000';
const withBold = (text: string, bold: string) => text.split(MARK).map((part, index) => index ? <span key={index}><b>{bold}</b>{part}</span> : part);
const Card = ({ title, children, className = '' }: { title: string; children: ReactNode; className?: string }) => <section className={`card nt-card${className}`}><h3>{title}</h3>{children}</section>;

export default function Notify() {
  const { snap } = useSt();
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const data = snap.notices || { recent: [], unread: 0, mutes: [], prefs: {} }, prefs = data.prefs || {}, mutes = new Set<string>(data.mutes || []);
  const push = prefs.push || {}, kinds = prefs.kinds || {}, quiet = prefs.quiet || {}, dnd = prefs.dndUntil && prefs.dndUntil > Date.now();
  const qr = useQuery({ queryKey: ['push-qr', push.topic], enabled: Boolean(push.topic), queryFn: () => api<any>('/notices/push-qr') });
  useWebPush();
  const chats = [{ key: 'main:', name: t('Rex Agent') }, ...(snap.rooms || []).map((room: any) => ({ key: `room:${room.id}`, name: room.name, sub: t('Group chat') })),
    ...(snap.specialists || []).filter((agent: any) => agent.runId).map((agent: any) => ({ key: `run:${agent.runId}`, name: agent.name, sub: agent.projectSlug }))];
  const onClick = (event: React.MouseEvent) => {
    const target = (event.target as Element).closest<HTMLElement>('[data-action^="nt-"]'); if (!target) return;
    const action = target.dataset.action!;
    void Promise.resolve(noticeAction(action, target.dataset)).then(() => { if (action === 'nt-new-topic') void queryClient.invalidateQueries({ queryKey: ['push-qr'] }); redraw(); }).catch((error: Error) => toast(error.message, true));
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
        <WebPushRow deskError={prefs.webPushError || ''} seen={Boolean(prefs.webPushSeen)} />
        <Phones />
        {['', 'off', 'on', 'error', 'computer'].includes(webPushState.name) ? <Toggle name="push.always" on={Boolean(push.always)} label={t('Also while I am at this computer')} help={t('Off: the phone gets it only when Rex Desk is not the window in front.')} /> : null}
        <details className="nt-adv nt-other"><summary>{t('Other ways: the ntfy app')}</summary>
          <Toggle name="push.on" on={Boolean(push.on)} label={t('Push to my phone')} help={t('Through the free ntfy app. Arrives even when Rex Desk is closed on the phone.')} />
          <ol className="nt-steps"><li>{withBold(t`Install ${MARK} from the App Store or Google Play.`, 'ntfy')}</li><li>{withBold(t`In ntfy press ${MARK}, then scan this code or paste the topic.`, '+')}</li><li>{withBold(t`Press ${MARK}.`, t('Send a test push'))}</li></ol>
          <div className="nt-qr">{qr.data?.svg ? <img src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(qr.data.svg)}`} alt={t('QR code for the ntfy topic')} width={160} height={160} /> : <span className="muted small">{t('Making the code…')}</span>}</div>
          <div className="nt-topic"><code>{push.topic || ''}</code><button type="button" className="btn small" data-action="nt-copy-topic">{t('Copy')}</button></div>
          <div className="nt-chips"><button type="button" className="btn small primary" data-action="nt-push-test">{t('Send a test push')}</button><button type="button" className="btn small quiet" data-action="nt-new-topic" title={t('Use if someone else got this topic')}>{t('New private topic')}</button></div>
          {prefs.pushError ? <p className="small warn-text">{t`Last push failed: ${prefs.pushError}`}</p> : null}
          <details className="nt-adv"><summary>{t('Own ntfy server')}</summary><input type="url" data-nt-pref="push.server" defaultValue={push.server || 'https://ntfy.sh'} aria-label={t('ntfy server address')} /><small className="muted">{t('Anyone with the topic name can read the pushes on ntfy.sh. Turn off "Show the message in pop-ups" to send only who wrote.')}</small></details>
        </details>
      </Card>
      <Card title={t('Do not disturb')}>
        {dnd ? <><p className="nt-dnd on">{t`Quiet until ${new Date(prefs.dndUntil).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' })}`}</p><button type="button" className="btn small" data-action="nt-dnd" data-minutes="0">{t('Turn off')}</button></>
          : <div className="nt-chips">{([[30, t('30 minutes')], [60, t('1 hour')], [180, t('3 hours')], [720, t('Until tomorrow')]] as [number, string][]).map(([minutes, label]) => <button type="button" key={minutes} className="btn small" data-action="nt-dnd" data-minutes={minutes}>{label}</button>)}</div>}
        <Toggle name="quiet.on" on={Boolean(quiet.on)} label={t('Quiet hours every day')} help={t('Kept in the list, but no pop-ups and no sound.')} />
        <div className="nt-row2">
          <label>{t('Starts at')}<TimeField label={t('Starts at')} value={quiet.from || '22:00'} onChange={at => void savePref('quiet.from', at)} /></label>
          <label>{t('Ends at')}<TimeField label={t('Ends at')} value={quiet.to || '08:00'} onChange={at => void savePref('quiet.to', at)} /></label>
        </div>
        {prefs.quietNow && !dnd ? <p className="muted small">{t('Quiet hours are on now.')}</p> : null}
      </Card>
      <Card title={t('What to tell you')}>
        <Toggle name="kinds.ask" on={kinds.ask !== false} label={t('Questions and approvals')} help={t('An agent waits for your answer or OK.')} />
        <Toggle name="kinds.reply" on={kinds.reply !== false} label={t('Replies in personal chats')} help={t('An agent finished answering you.')} />
        <Toggle name="kinds.failed" on={kinds.failed !== false} label={t('Stopped or failed work')} />
        <Toggle name="push.replies" on={Boolean(push.replies)} label={t('Every reply on my phone too')} help={t('Off: your phone only gets questions, approvals, messages to you and stopped work. Everything still shows here.')} />
        <label className="nt-field"><span><b>{t('Group chats')}</b><small>{t('Messages that @mention you always count, unless this is Off.')}</small></span><Sel name="kinds.room" value={kinds.room || 'all'} options={[['all', t('Every message')], ['mentions', t('Only messages to me')], ['off', t('Off')]]} /></label>
        <label className="nt-field"><span><b>{t('Busy group chats')}</b><small>{t('How often one room may pop up.')}</small></span><Sel name="roomGap" value={prefs.roomGap ?? 60} options={[[0, t('Every message')], [60, t('At most once a minute')], [300, t('Every 5 minutes')], [900, t('Every 15 minutes')]]} /></label>
      </Card>
      <section className="card nt-card"><h3>{t('When work finishes')}</h3><p className="muted small">{t("One short note when an agent's task is done, fails or stops on a usage limit.")}</p>
        <Toggle name="report.desktop" on={prefs.report?.desktop !== false} label={t('Desktop notification')} help={t('When Rex Desk is not the window in front.')} />
        <Toggle name="report.phone" on={Boolean(prefs.report?.phone)} label={t('Phone')} help={t('To the phones set up above.')} />
        <Toggle name="report.telegram" on={Boolean(prefs.report?.telegram)} label={t('Telegram')} help={t('To the Telegram chat you linked in Connectors.')} />
      </section>
      <Card title={t('Rex Desk itself')}><OffersSwitch /></Card>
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
