/* eslint-disable @typescript-eslint/no-explicit-any */
import { useEffect, useRef } from 'react';
import { t, locale } from '../../lib/i18n';
import { useSnapshot } from '../../lib/query';
import { useComputers } from '../../lib/computers';
import { Stage } from '../../classic/stage';
import { useClassicOpen } from '../../classic/open';
import { api, refresh, snapNow, toast } from '../settings/ctx';
import { digits, phoneLine } from '../../lib/phones';
import { useOutside } from '../../lib/outside';
import { useTaskUi } from '../../lib/task-store';
import { letThisPhoneIn } from '../../components/phone-yes';
import { Quoted } from '../../components/quoted';
import { again, money, openClaim, priced, useBilling, useClaim } from '../offer/offer';

const Laptop = () => <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><rect x="4" y="5" width="16" height="11" rx="1.5" /><path d="M2 19h20" /></svg>;
const Phone = () => <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><rect x="7" y="2.5" width="10" height="19" rx="2" /><path d="M11 18.5h2" /></svg>;
const X = () => <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>;
const post = (data: unknown) => api('/peers', { method: 'POST', data });
const phone = (data: unknown) => api('/phone-relay', { method: 'POST', data });

export async function askMain(text: string) {
  const snap = snapNow(), runs = snap.runs || [];
  const run = runs.find((item: any) => item.role === 'coordinator' && item.main && !item.roomAgent && item.computer === snap.computer) || runs.find((item: any) => item.main);
  if (run) await api(`/runs/${run.id}/say`, { method: 'POST', data: { text } }); else await api('/main', { method: 'POST', data: { prompt: text } });
}

let httpsAsked = false;
export function Https({ https = {} }: { https?: any }) {
  const state = https.state || 'unknown';
  useEffect(() => { if (state === 'unknown' && !httpsAsked) { httpsAsked = true; void post({ action: 'https-check' }).then(refresh).catch(() => {}); } }, [state]);
  if (state === 'unknown') return <p className="dv-foot dv-https">{t('Checking Tailscale…')}</p>;
  if (state === 'on') return https.ours ? <div className="dv-https"><span className="dv-foot">{t('Private https address is on, so the phone microphone works.')}</span><button className="btn small" data-action="dev-https-off" disabled={https.busy}>{t('Turn off')}</button></div> : null;
  if (state === 'ready') return <div className="dv-https"><span className="dv-foot">{t('The phone microphone only works over https. Make a private https address that only your own Tailscale devices can open.')}</span><button className="btn small primary" data-action="dev-https-on" disabled={https.busy}>{https.busy ? t('Making…') : t('Make https address')}</button></div>;
  const text = ({
    missing: [t('Tailscale is not installed on this computer. Install it and sign in, then press Check again.'), t('Get Tailscale')],
    'signed-out': [t('Tailscale is not signed in on this computer. Open Tailscale and sign in, then press Check again.'), t('Open Tailscale')],
    'no-dns': [t('MagicDNS is off for your Tailscale network. Turn it on in the DNS settings, then press Check again.'), t('Open DNS settings')],
    'no-https': [t('HTTPS certificates are off for your Tailscale network. In the DNS settings press Enable HTTPS, then press Check again.'), t('Open DNS settings')],
    allow: [t('Tailscale asks you to allow HTTPS once. Open the page, allow it, then press Check again.'), t('Allow HTTPS')],
    taken: [t("The https ports of this computer's Tailscale address are used by another app, so Rex Desk leaves them alone."), t('Learn more')],
    failed: [t`Tailscale could not make the address: ${https.detail || ''}`, t('Learn more')],
  } as Record<string, string[]>)[state] || [t('Tailscale could not be checked.'), ''];
  return <div className="dv-https"><span className="dv-warn">{text[0]}</span>{/^https:\/\/([a-z0-9-]+\.)*tailscale\.com\//i.test(https.link || '') ? <a className="btn small" href={https.link} target="_blank" rel="noopener">{text[1]}</a> : null}<button className="btn small" data-action="dev-https-check" disabled={https.busy}>{t('Check again')}</button></div>;
}

export function PhoneAsk({ item }: { item: any }) {
  return <div className="dv-ask"><div className="dv-ask-text"><b>{t('Let this phone in?')}</b><small>{phoneLine(item)}</small><small>{t('Is it in your hand and shows this same number?')}</small></div><span className="dv-code">{digits(item.code)}</span><div className="dv-ask-act"><button className="btn small" data-action="dev-phone-deny" data-device={item.id}>{t('Not my phone')}</button><button className="btn small primary" data-action="dev-phone-approve" data-device={item.id} data-code={item.code}>{t('Let it in')}</button></div></div>;
}

// In use before phones needed a yes: what that means, and the way to a yes. home: this is that very phone, and it asks there.
function Came({ home }: { home: string }) {
  return <><small>{t('Can read your chats and write to your agents.')}</small><small>{t('Cannot yet answer what other AIs ask, or see their codes.')}</small>{home ? <button type="button" className="ctl main dv-yes" onClick={() => letThisPhoneIn(home)}>{t('Let this phone in')}</button> : <small><Quoted text={t('To change that, press “Let this phone in” on the phone.')} /></small>}</>;
}

function Relay({ relay }: { relay: any }) {
  const state = ({ online: ['good', t('Connected. Open the link below on your phone.')], connecting: ['warn', t('Connecting')], offline: ['warn', relay.problem?.reason === 'unreachable' ? t('Cannot reach the Rex Desk server, trying again') : relay.problem?.detail ? t`Could not connect (${relay.problem.detail}), trying again` : t('Not reachable, trying again')], 'signed-out': ['off', t('Sign in to your Rex Desk account first')], 'not-paid': ['off', t('Your plan does not include this. Upgrade on rexdesk.app.')], replaced: ['off', t('Rex Desk on another computer took over this connection')] } as Record<string, string[]>)[relay.state];
  const told = useOutside(false).data, atDoor = useTaskUi(state => state.atDoor);
  const link = 'https://app.rexdesk.dev', open = useClassicOpen(), billing = useBilling(), offer = priced(billing?.offer), space = billing?.space;
  const free = Boolean(billing?.signedIn && space && !space.paid && relay.state !== 'online'), full = offer?.state === 'full', month = offer?.month ?? space?.offer?.launch.month;
  const asking = useClaim(state => state.busy), still = useClaim(state => state.still);
  const label = offer?.state === 'open' ? t`Unlock full power for ${money(offer.first)}` : month ? t`Get Plus for ${money(month)} a month` : t('Get Rex Desk Plus');
  const buy = !free ? null : full ? <button type="button" className="btn dv-buy" disabled={asking} onClick={() => void again()}>{t('Try again')}</button> : offer?.state === 'open' ? <button type="button" className="btn primary dv-buy" onClick={openClaim}>{label}</button>
    : <button type="button" className="btn primary dv-buy" onClick={() => open('settings', 'plan')}>{label}</button>;
  const when = (value: string) => new Date(value).toLocaleDateString(locale(), { month: 'short', day: 'numeric' });
  return <section className="dv-group dv-relay"><h2>{t('Phone')}</h2><ul className="dv-list">
    <li className="dv-row"><span className="dv-ic"><Phone /></span><div className="dv-who"><b>{t('Use Rex Desk on your phone')}</b><small>{free ? t('Your whole team, in your pocket.') : t('Needs a paid Rex Desk plan.')}</small>{free ? full ? <span className="dv-state" role="status">{still ? t('Still full. Try again tomorrow.') : t('Rex Desk Plus is full right now')}</span> : null : relay.enabled && state ? <span className="dv-state"><span className={`dot ${state[0]}`}></span>{state[1]}</span> : null}</div>{buy}{!free && relay.enabled && relay.state === 'signed-out' ? <button className="btn small primary" data-action="account-open">{t('Sign in')}</button> : null}{free ? null : <label className="dv-switch bare"><input type="checkbox" data-action="dev-phone-relay" defaultChecked={relay.enabled} key={String(relay.enabled)} aria-label={t('Use Rex Desk on your phone')} /><span className="dv-track" aria-hidden="true"></span></label>}</li>
    <li className="dv-row dv-guide"><span className="dv-ic"><Phone /></span><div className="dv-who"><b>{t('How to connect your phone')}</b><ol className="dv-steps"><li>{free ? full ? t('Rex Desk Plus is full right now. Try again tomorrow.') : t`Press "${label}" above.` : t('Turn on the switch above.')}</li><li>{t('On your phone, open this link and sign in with the same account:')} <span className="dv-link"><code>{link}</code><button className="btn small" data-action="dev-copy-link" data-link={link}>{t('Copy')}</button></span></li><li><Quoted text={t('This computer shows the same number as the phone. Press “Let it in” here.')} /></li><li>{t('Keep this computer on and awake while you use the phone.')}</li></ol><small>{t('No paid plan? Use Tailscale under Advanced instead.')}</small></div></li>
    {relay.pending.filter((item: any) => `phone:${item.id}` !== atDoor).map((item: any) => <li className="dv-row" key={item.id}><PhoneAsk item={item} /></li>)}
    {relay.devices.map((item: any) => <li className={`dv-row${item.how === 'came' ? ' dv-came' : ''}`} key={item.id}><span className="dv-ic"><Phone /></span><div className="dv-who"><b>{item.name}</b>{item.how === 'came' ? <Came home={told?.mayAsk === item.id ? told!.home.name : ''} /> : null}</div><span className="dv-state">{item.how === 'came' ? t`Came in ${when(item.at)}` : t`Approved ${when(item.at)}`}</span><button className="ag-x" data-action="dev-phone-forget" data-device={item.id} title={t('Sign this phone out')} aria-label={t`Sign ${item.name} out`}><X /></button></li>)}
  </ul><div className="dv-ask-agent"><button className="btn small" data-action="dev-ask-phone">{t('Ask Rex Agent to set up my phone')}</button><small className="dv-foot">{t('Rex Agent checks what is done, does what it can, and walks you through the rest. No terminal.')}</small></div></section>;
}

export default function Devices() {
  const { data: snap } = useSnapshot();
  const computers = useComputers();
  const open = useClassicOpen();
  const root = useRef<HTMLDivElement>(null);
  if (!snap) return null;
  const devices = (snap as any).devices || { self: {}, peers: [] }, self = devices.self || {}, relay = (snap as any).phones;
  const agentsOn = (node: string) => ((snap as any).specialists || []).filter((agent: any) => (agent.node || self.id) === node).map((agent: any) => agent.name);
  const picture = (id: string) => { const src = computers.get(id)?.src; return <span className="dv-ic">{src ? <img src={src} alt="" width="28" height="28" /> : <Laptop />}</span>; };
  const nameOf = (peer: any) => computers.get(peer.id)?.name || peer.name;
  const address = self.addresses?.[0] || '', on = devices.peers.filter((peer: any) => peer.online).length + 1;
  const chips = (names: string[]) => names.length ? <span className="dv-chips">{names.map(name => <span className="dv-chip" key={name}>{name}</span>)}</span> : null;
  const join = devices.join?.state === 'other-desk' ? t('Your account already holds another desk, so this computer kept its own and is not linked to your other computers. To link it, sign in on this computer to the desk from your account (Settings, Backup and updates).') : devices.join?.state === 'no-plan' ? t('Linking your computers and cloud backup are part of a paid plan. Buy it on rexdesk.app, then sign in again here.') : devices.join?.state === 'failed' ? t`This computer could not join your account's shared space: ${devices.join.error || ''}` : '';
  const value = (id: string) => root.current?.querySelector<HTMLInputElement>(`#${id}`)?.value || '';
  const run = async (target: HTMLElement) => {
    const action = target.dataset.action!;
    if (action === 'account-open') { open('settings', 'backup'); return; }
    if (action === 'dev-ask-phone') { await askMain(t('Help me set up Rex Desk on my phone. Follow the rex-setup-phone skill: check what is already set up, do what you can for me, and walk me through the rest in plain words with no terminal, then test it end to end before telling me it works.')); open('main'); return; }
    if (action === 'dev-remote') await post({ action: 'remote', on: (target as HTMLInputElement).checked });
    else if (action === 'dev-https-on') { (target as HTMLButtonElement).disabled = true; target.textContent = t('Making…'); await post({ action: 'https-on' }); }
    else if (action === 'dev-https-off') await post({ action: 'https-off' });
    else if (action === 'dev-https-check') await post({ action: 'https-check' });
    else if (action === 'dev-show') { const box = root.current?.querySelector<HTMLInputElement>('#dev-key'); if (box) box.type = box.type === 'password' ? 'text' : 'password'; return; }
    else if (action === 'dev-copy') { await navigator.clipboard.writeText(value('dev-key')); toast(t('Key copied.')); return; }
    else if (action === 'dev-copy-link') { await navigator.clipboard.writeText(target.dataset.link!); toast(t('Link copied.')); return; }
    else if (action === 'dev-join') { await post({ action: 'join', key: value('dev-join') }); toast(t('Joined. This computer now uses that key.')); }
    else if (action === 'dev-add') { await post({ action: 'add', url: value('dev-url') }); toast(t('Connected.')); }
    else if (action === 'dev-remove') await post({ action: 'remove', id: target.dataset.id });
    else if (action === 'dev-phone-relay') await phone({ action: 'enable', on: (target as HTMLInputElement).checked });
    else if (action === 'dev-phone-asknow') await phone({ action: 'ask-now' });
    else if (action === 'dev-phone-approve') { await phone({ action: 'approve', device: target.dataset.device, code: target.dataset.code }); toast(t('The phone is in.')); }
    else if (action === 'dev-phone-deny') await phone({ action: 'deny', device: target.dataset.device });
    else if (action === 'dev-phone-forget') await phone({ action: 'forget', device: target.dataset.device });
    else return;
    await refresh();
  };
  const click = (event: React.MouseEvent) => { const target = (event.target as Element).closest<HTMLElement>('[data-action]'); if (!target || target.matches('input')) return; void run(target).catch((error: Error) => toast(error.message, true)); };
  const change = (event: React.ChangeEvent<HTMLInputElement>) => { if (event.target.matches('input[type=checkbox][data-action]')) void run(event.target).catch((error: Error) => toast(error.message, true)); };
  const rename = (event: React.FocusEvent<HTMLInputElement>) => {
    const name = event.target.value.trim();
    if (name && name !== (self.name || '')) void post({ action: 'rename', name }).then(() => { toast(t('Renamed.')); return refresh(); }).catch((error: Error) => toast(error.message, true));
  };
  return (
    <div className="md-in" ref={root} onClick={click} onChange={change}>
      <Stage title={t('Devices')} meta={devices.peers.length ? t`${on} of ${devices.peers.length + 1} computers on` : t`${on} of ${devices.peers.length + 1} computer on`} top>
        <div data-feature="devices" className="page dv">
          {relay ? <Relay relay={relay} /> : null}
          <section className="dv-group"><h2>{t('Computers')}</h2><ul className="dv-list">
            <li className="dv-row">{picture(self.id)}<div className="dv-who"><input id="dev-name" className="dv-name" type="text" defaultValue={self.name || ''} key={self.name || ''} maxLength={40} aria-label={t('Name of this computer')} spellCheck={false} onBlur={rename} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); } }} />{chips(agentsOn(self.id))}</div><span className="dv-state"><span className="dot good"></span>{t('This computer')}</span></li>
            {devices.peers.map((peer: any) => <li className="dv-row" key={peer.id}>{picture(peer.id)}<div className="dv-who"><b>{nameOf(peer) || t('Computer')}</b>{chips(agentsOn(peer.id))}{peer.error && !peer.online ? <span className="dv-warn small">{peer.error}</span> : null}</div><span className="dv-state"><span className={`dot ${peer.online ? 'good' : 'off'}`}></span>{peer.online ? t('On') : peer.lastSeen ? t`Off · seen ${new Date(peer.lastSeen).toLocaleString(locale(), { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}` : t('Off')}</span><button className="ag-x" data-action="dev-remove" data-id={peer.id} title={t('Forget this computer')} aria-label={t`Forget ${nameOf(peer) || 'this computer'}`}><X /></button></li>)}
          </ul>{join ? <p className="dv-warn">{join}</p> : null}<p className="dv-foot">{t('To add another computer, sign in to the same Rex Desk account on it.')}</p></section>
          <details className="dv-group dv-adv" open={devices.remote || undefined}><summary>{t('Advanced')}</summary><div className="dv-list dv-adv-body">
            {relay?.until ? <div className="dv-field"><div className="dv-ask-text"><b>{t`A new phone comes in by itself until ${new Date(relay.until).toLocaleDateString(locale(), { month: 'short', day: 'numeric' })}`}</b><small>{t('Only a phone signed in to your account, so the update locks nobody out. After that, each new phone needs your yes here.')}</small></div><button className="btn small" data-action="dev-phone-asknow">{t('Ask from now on')}</button></div> : null}
            <div className="dv-field"><label className="dv-switch"><input type="checkbox" data-action="dev-remote" defaultChecked={devices.remote} key={String(devices.remote)} /><span className="dv-track" aria-hidden="true"></span><span><b>{t('Connect over Tailscale')}</b><small>{t('Only devices on your own Tailscale network can reach it.')}</small></span></label>
              {devices.remote ? <Https https={devices.https} /> : null}
              {devices.remote && address ? <div className="dv-ts"><img className="dv-qr" src={`/api/devices/qr?v=${encodeURIComponent(address)}`} alt={t('QR code that opens Rex Desk on your phone')} width="150" height="150" /><div className="dv-ts-text"><p className="dv-foot">{t('Scan with your phone camera. The phone needs Tailscale on the same account.')}</p><div className="dv-link"><code title={address}>{address}</code><button className="btn small" data-action="dev-copy-link" data-link={address}>{t`${'\u0000'} Copy link`.split('\u0000').map((part: string, index: number) => index ? <span key={index}><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="9" y="9" width="12" height="12" rx="2" /><path d="M5 15V5a2 2 0 0 1 2-2h10" /></svg>{part}</span> : part)}</button></div></div></div> : null}</div>
            <div className="dv-field"><span className="dv-label">{t('Add a computer by address')}</span><div className="dv-line"><input id="dev-url" type="text" placeholder="100.101.102.103" aria-label={t('Address of another computer')} /><button className="btn small" data-action="dev-add">{t('Add')}</button></div></div>
            <div className="dv-field"><span className="dv-label">{t('Device key')}</span><div className="dv-line"><input id="dev-key" type="password" defaultValue={devices.key || ''} aria-label={t('Device key')} readOnly /><button className="btn small" data-action="dev-show">{t('Show')}</button><button className="btn small" data-action="dev-copy">{t('Copy')}</button></div></div>
            <div className="dv-field"><span className="dv-label">{t('Join with a key')}</span><div className="dv-line"><input id="dev-join" type="text" placeholder={t('Paste the key from your other computer')} aria-label={t('Key from another computer')} /><button className="btn small" data-action="dev-join">{t('Join')}</button></div></div>
          </div></details>
        </div>
      </Stage>
    </div>
  );
}
