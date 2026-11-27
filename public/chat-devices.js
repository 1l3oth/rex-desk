import { t, locale } from './i18n.js';
// Devices: the person's computers, each the workspace of its own agents, and their phone. They share the chats over Tailscale
// (and over Turso when every computer uses the same database). A computer that is off only takes its own agents offline.
// The page is a short settings list: Phone (one switch), Computers, and everything else folded under Advanced.
export const ICON = {
  laptop: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="5" width="16" height="11" rx="1.5"/><path d="M2 19h20"/></svg>',
  phone: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="7" y="2.5" width="10" height="19" rx="2"/><path d="M11 18.5h2"/></svg>',
  copy: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg>',
};
const X = '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';
export function devicesStage(ctx) {
  const { ui, esc } = ctx, devices = ui.snap.devices || { self: {}, peers: [] }, self = devices.self || {};
  const agentsOn = node => (ui.snap.specialists || []).filter(agent => (agent.node || self.id) === node).map(agent => agent.name);
  const address = self.addresses?.[0] || '', on = devices.peers.filter(peer => peer.online).length + 1;
  const chips = names => names.length ? `<span class="dv-chips">${names.map(name => `<span class="dv-chip">${esc(name)}</span>`).join('')}</span>` : '';
  const here = `<li class="dv-row"><span class="dv-ic">${ICON.laptop}</span><div class="dv-who"><input id="dev-name" class="dv-name" type="text" value="${esc(self.name || '')}" maxlength="40" aria-label="${t`Name of this computer`}" spellcheck="false">${chips(agentsOn(self.id))}</div><span class="dv-state"><span class="dot good"></span>${t`This computer`}</span></li>`;
  const row = peer => `<li class="dv-row"><span class="dv-ic">${ICON.laptop}</span><div class="dv-who"><b>${esc(peer.name || t('Computer'))}</b>${chips(agentsOn(peer.id))}${peer.error && !peer.online ? `<span class="dv-warn small">${esc(peer.error)}</span>` : ''}</div><span class="dv-state"><span class="dot ${peer.online ? 'good' : 'off'}"></span>${peer.online ? t('On') : peer.lastSeen ? t`Off · seen ${esc(new Date(peer.lastSeen).toLocaleString(locale(), { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }))}` : t('Off')}</span><button class="ag-x" data-action="dev-remove" data-id="${esc(peer.id)}" title="${t`Forget this computer`}" aria-label="${t`Forget ${esc(peer.name || 'this computer')}`}">${X}</button></li>`;
  const join = devices.join?.state === 'other-desk' ? t`Your account already holds another desk, so this computer kept its own and is not linked to your other computers. To link it, sign in on this computer to the desk from your account (Settings, Backup and updates).` : devices.join?.state === 'no-plan' ? t`Linking your computers and cloud backup are part of a paid plan. Buy it on rexdesk.app, then sign in again here.` : devices.join?.state === 'failed' ? t`This computer could not join your account's shared space: ${esc(devices.join.error || '')}` : '';
  const computers = `<section class="dv-group"><h2>${t`Computers`}</h2><ul class="dv-list">${here}${devices.peers.map(row).join('')}</ul>${join ? `<p class="dv-warn">${join}</p>` : ''}<p class="dv-foot">${t`To add another computer, sign in to the same Rex Desk account on it.`}</p></section>`;
  const tailscale = `<div class="dv-field"><label class="dv-switch"><input type="checkbox" data-action="dev-remote" ${devices.remote ? 'checked' : ''}><span class="dv-track" aria-hidden="true"></span><span><b>${t`Connect over Tailscale`}</b><small>${t`Only devices on your own Tailscale network can reach it.`}</small></span></label>
      ${devices.remote ? httpsHtml(ctx, devices.https) : ''}
      ${devices.remote && address ? `<div class="dv-ts"><img class="dv-qr" src="/api/devices/qr?v=${encodeURIComponent(address)}" alt="${t`QR code that opens Rex Desk on your phone`}" width="150" height="150"><div class="dv-ts-text"><p class="dv-foot">${t`Scan with your phone camera. The phone needs Tailscale on the same account.`}</p><div class="dv-link"><code title="${esc(address)}">${esc(address)}</code><button class="btn small" data-action="dev-copy-link" data-link="${esc(address)}">${t`${ICON.copy} Copy link`}</button></div></div></div>` : ''}</div>`;
  const askCode = ui.snap.phones ? `<div class="dv-field"><label class="dv-switch"><input type="checkbox" data-action="dev-phone-askcode" ${ui.snap.phones.askCode ? 'checked' : ''}><span class="dv-track" aria-hidden="true"></span><span><b>${t`Ask for a code on new phones`}</b><small>${t`Even a phone signed in to your own account must show a code you approve here.`}</small></span></label></div>` : '';
  const advanced = `<details class="dv-group dv-adv"${devices.remote ? ' open' : ''}><summary>${t`Advanced`}</summary><div class="dv-list dv-adv-body">
      ${askCode}
      ${tailscale}
      <div class="dv-field"><span class="dv-label">${t`Add a computer by address`}</span><div class="dv-line"><input id="dev-url" type="text" placeholder="100.101.102.103" aria-label="${t`Address of another computer`}"><button class="btn small" data-action="dev-add">${t`Add`}</button></div></div>
      <div class="dv-field"><span class="dv-label">${t`Device key`}</span><div class="dv-line"><input id="dev-key" type="password" value="${esc(devices.key || '')}" aria-label="${t`Device key`}" readonly><button class="btn small" data-action="dev-show">${t`Show`}</button><button class="btn small" data-action="dev-copy">${t`Copy`}</button></div></div>
      <div class="dv-field"><span class="dv-label">${t`Join with a key`}</span><div class="dv-line"><input id="dev-join" type="text" placeholder="${t`Paste the key from your other computer`}" aria-label="${t`Key from another computer`}"><button class="btn small" data-action="dev-join">${t`Join`}</button></div></div></div></details>`;
  return { title: t('Devices'), meta: devices.peers.length ? t`${on} of ${devices.peers.length + 1} computers on` : t`${on} of ${devices.peers.length + 1} computer on`, top: true,
    feed: `<div class="page dv">${phoneRelayCard(ctx)}${computers}${advanced}</div>` };
}
// The private https address for the phone (the phone's microphone only works over https): one button makes it with Tailscale,
// and each thing still missing gets one sentence, the Tailscale page that fixes it, and Check again.
let httpsAsked = false;
export function httpsHtml(ctx, https = {}) {
  const { esc } = ctx, state = https.state || 'unknown';
  if (state === 'unknown') { if (!httpsAsked && ctx.api) { httpsAsked = true; void ctx.api('/peers', { method: 'POST', data: { action: 'https-check' } }).then(() => ctx.refresh?.()).catch(() => {}); } return `<p class="dv-foot dv-https">${t`Checking Tailscale…`}</p>`; }
  if (state === 'on') return https.ours ? `<div class="dv-https"><span class="dv-foot">${t`Private https address is on, so the phone microphone works.`}</span><button class="btn small" data-action="dev-https-off"${https.busy ? ' disabled' : ''}>${t`Turn off`}</button></div>` : '';
  if (state === 'ready') return `<div class="dv-https"><span class="dv-foot">${t`The phone microphone only works over https. Make a private https address that only your own Tailscale devices can open.`}</span><button class="btn small primary" data-action="dev-https-on"${https.busy ? ' disabled' : ''}>${https.busy ? t`Making…` : t`Make https address`}</button></div>`;
  const text = {
    missing: [t`Tailscale is not installed on this computer. Install it and sign in, then press Check again.`, t`Get Tailscale`],
    'signed-out': [t`Tailscale is not signed in on this computer. Open Tailscale and sign in, then press Check again.`, t`Open Tailscale`],
    'no-dns': [t`MagicDNS is off for your Tailscale network. Turn it on in the DNS settings, then press Check again.`, t`Open DNS settings`],
    'no-https': [t`HTTPS certificates are off for your Tailscale network. In the DNS settings press Enable HTTPS, then press Check again.`, t`Open DNS settings`],
    allow: [t`Tailscale asks you to allow HTTPS once. Open the page, allow it, then press Check again.`, t`Allow HTTPS`],
    taken: [t`The https ports of this computer's Tailscale address are used by another app, so Rex Desk leaves them alone.`, t`Learn more`],
    failed: [t`Tailscale could not make the address: ${esc(https.detail || '')}`, t`Learn more`],
  }[state] || [t`Tailscale could not be checked.`, ''];
  const link = /^https:\/\/([a-z0-9-]+\.)*tailscale\.com\//i.test(https.link || '') ? `<a class="btn small" href="${esc(https.link)}" target="_blank" rel="noopener">${text[1]}</a>` : '';
  return `<div class="dv-https"><span class="dv-warn">${text[0]}</span>${link}<button class="btn small" data-action="dev-https-check"${https.busy ? ' disabled' : ''}>${t`Check again`}</button></div>`;
}
// A phone that asks to come in through the relay: its code, to check against the one the phone shows, with Deny and Approve.
// Used here and in Needs you.
export function phoneAskHtml(ctx, item) {
  const { esc } = ctx, code = String(item.code || '');
  return `<div class="dv-ask"><div class="dv-ask-text"><b>${t`${esc(item.name)} wants to open your desk`}</b><small>${t`Approve only if the phone shows this same code.`}</small></div><span class="dv-code" aria-label="${t`Code`}">${esc(code.slice(0, 3))} ${esc(code.slice(3))}</span><div class="dv-ask-act"><button class="btn small" data-action="dev-phone-deny" data-device="${esc(item.id)}">${t`Deny`}</button><button class="btn small primary" data-action="dev-phone-approve" data-device="${esc(item.id)}" data-code="${esc(code)}">${t`Approve`}</button></div></div>`;
}
// Your phone, through your Rex Desk account: it opens the desk from anywhere, with no Tailscale. One switch; a new phone needs your OK here.
function phoneRelayCard(ctx) {
  const { esc, ui } = ctx, relay = ui.snap.phones; if (!relay) return '';
  const state = { online: ['good', t('Connected. Open the link below on your phone.')], connecting: ['warn', t('Connecting')], offline: ['warn', relay.problem?.reason === 'unreachable' ? t('Cannot reach the Rex Desk server, trying again') : relay.problem?.detail ? t`Could not connect (${relay.problem.detail}), trying again` : t('Not reachable, trying again')], 'signed-out': ['off', t('Sign in to your Rex Desk account first')], 'not-paid': ['off', t('Your plan does not include this. Upgrade on rexdesk.app.')], replaced: ['off', t('Rex Desk on another computer took over this connection')] }[relay.state];
  const status = relay.enabled && state ? `<span class="dv-state"><span class="dot ${state[0]}"></span>${esc(state[1])}</span>` : '';
  const signIn = relay.enabled && relay.state === 'signed-out' ? `<button class="btn small primary" data-action="account-open">${t`Sign in`}</button>` : '';
  const toggle = `<li class="dv-row"><span class="dv-ic">${ICON.phone}</span><div class="dv-who"><b>${t`Use Rex Desk on your phone`}</b><small>${t`Needs a paid Rex Desk plan.`}</small>${status}</div>${signIn}<label class="dv-switch bare"><input type="checkbox" data-action="dev-phone-relay" ${relay.enabled ? 'checked' : ''} aria-label="${t`Use Rex Desk on your phone`}"><span class="dv-track" aria-hidden="true"></span></label></li>`;
  const link = 'https://web.rexdesk.app';
  const guide = `<li class="dv-row dv-guide"><span class="dv-ic">${ICON.phone}</span><div class="dv-who"><b>${t`How to connect your phone`}</b><ol class="dv-steps"><li>${t`Turn on the switch above.`}</li><li>${t`On your phone, open this link and sign in with the same account:`} <span class="dv-link"><code>${esc(link)}</code><button class="btn small" data-action="dev-copy-link" data-link="${esc(link)}">${t`Copy`}</button></span></li><li>${t`Keep this computer on and awake while you use the phone.`}</li></ol><small>${t`No paid plan? Use Tailscale under Advanced instead.`}</small></div></li>`;
  const asks = relay.pending.map(item => `<li class="dv-row">${phoneAskHtml(ctx, item)}</li>`).join('');
  const when = value => new Date(value).toLocaleDateString(locale(), { month: 'short', day: 'numeric' });
  const phones = relay.devices.map(item => `<li class="dv-row"><span class="dv-ic">${ICON.phone}</span><div class="dv-who"><b>${esc(item.name)}</b></div><span class="dv-state">${t`Approved ${esc(when(item.at))}`}</span><button class="ag-x" data-action="dev-phone-forget" data-device="${esc(item.id)}" title="${t`Remove this phone`}" aria-label="${t`Remove ${esc(item.name)}`}">${X}</button></li>`).join('');
  const askAgent = `<div class="dv-ask-agent"><button class="btn small" data-action="dev-ask-phone">${t`Ask Rex Agent to set up my phone`}</button><small class="dv-foot">${t`Rex Agent checks what is done, does what it can, and walks you through the rest. No terminal.`}</small></div>`;
  return `<section class="dv-group dv-relay"><h2>${t`Phone`}</h2><ul class="dv-list">${toggle}${guide}${asks}${phones}</ul>${askAgent}</section>`;
}
export async function devicesAction(ctx, action, target) {
  const { api, toast, refresh } = ctx, value = id => document.getElementById(id)?.value || '';
  const post = data => api('/peers', { method: 'POST', data });
  // One click hands phone setup to Rex Agent, who follows the rex-setup-phone skill (checks, does what it can, guides the rest).
  if (action === 'dev-ask-phone') { await ctx.askMain(t('Help me set up Rex Desk on my phone. Follow the rex-setup-phone skill: check what is already set up, do what you can for me, and walk me through the rest in plain words with no terminal, then test it end to end before telling me it works.')); return; }
  if (action === 'dev-rename') { await post({ action: 'rename', name: value('dev-name') }); toast(t('Renamed.')); }
  else if (action === 'dev-remote') await post({ action: 'remote', on: target.checked });
  else if (action === 'dev-https-on') { target.disabled = true; target.textContent = t('Making…'); await post({ action: 'https-on' }); }
  else if (action === 'dev-https-off') await post({ action: 'https-off' });
  else if (action === 'dev-https-check') await post({ action: 'https-check' });
  else if (action === 'dev-show') { const box = document.getElementById('dev-key'); if (box) box.type = box.type === 'password' ? 'text' : 'password'; return; }
  else if (action === 'dev-copy') { await navigator.clipboard.writeText(value('dev-key')); toast(t('Key copied.')); return; }
  else if (action === 'dev-copy-link') { await navigator.clipboard.writeText(target.dataset.link); toast(t('Link copied.')); return; }
  else if (action === 'dev-join') { await post({ action: 'join', key: value('dev-join') }); toast(t('Joined. This computer now uses that key.')); }
  else if (action === 'dev-add') { await post({ action: 'add', url: value('dev-url') }); toast(t('Connected.')); }
  else if (action === 'dev-remove') await post({ action: 'remove', id: target.dataset.id });
  else if (action.startsWith('dev-phone-')) {
    const phone = data => api('/phone-relay', { method: 'POST', data });
    if (action === 'dev-phone-relay') await phone({ action: 'enable', on: target.checked });
    else if (action === 'dev-phone-askcode') await phone({ action: 'ask-code', on: target.checked });
    else if (action === 'dev-phone-approve') { await phone({ action: 'approve', device: target.dataset.device, code: target.dataset.code }); toast(t('Phone approved.')); }
    else if (action === 'dev-phone-deny') await phone({ action: 'deny', device: target.dataset.device });
    else if (action === 'dev-phone-forget') await phone({ action: 'forget', device: target.dataset.device });
  }
  await refresh();
}
// The small naming dialog: the question, a name field filled with the computer's own name, then Not now and Save.
export function nameComputer(ctx) {
  return new Promise(resolve => {
    const back = document.createElement('div'), self = ctx.ui.snap?.devices?.self || {};
    back.className = 'dialog-back newpc-back';
    back.innerHTML = `<form class="dialog newpc-dialog" role="dialog" aria-modal="true" aria-labelledby="newpc-title">
      <h2 id="newpc-title">${t`Name this computer`}</h2><p class="muted">${t`So you can tell your computers apart, like Home or Work.`}</p>
      <input name="name" maxlength="40" value="${ctx.esc(self.name || '')}" aria-label="${t`Name of this computer`}" autocomplete="off">
      <div class="confirm-foot"><button type="button" class="btn" data-newpc-skip>${t`Not now`}</button><button class="btn primary">${t`Save`}</button></div></form>`;
    const done = () => { back.remove(); document.removeEventListener('keydown', key, true); resolve(); };
    const key = event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); done(); } };
    back.addEventListener('click', event => { if (event.target === back || event.target.closest('[data-newpc-skip]')) done(); });
    back.querySelector('form').addEventListener('submit', async event => {
      event.preventDefault();
      const name = event.target.elements.name.value.trim(); if (!name) return;
      try { await ctx.api('/peers', { method: 'POST', data: { action: 'rename', name } }); ctx.toast(t`This computer is now ${name}.`); await ctx.refresh(); done(); } catch (error) { ctx.toast(error.message, true); }
    });
    document.addEventListener('keydown', key, true);
    document.body.append(back); const box = back.querySelector('input'); box.focus(); box.select();
  });
}
// The name saves when you leave the field or press Enter.
export function initDevices(ctx) {
  // A computer with no name yet (L122): Devices asks for one in a small dialog first, then opens as usual.
  document.addEventListener('click', event => {
    const button = event.target.closest?.('[data-open="devices"]'); if (!button || ctx.ui.snap?.devices?.self?.named !== false || document.querySelector('.newpc-back')) return;
    event.preventDefault(); event.stopPropagation();
    void nameComputer(ctx).then(() => ctx.open('devices', ''));
  }, true);
  document.addEventListener('keydown', event => { if (event.target.id === 'dev-name' && event.key === 'Enter') { event.preventDefault(); event.target.blur(); } });
  document.addEventListener('focusout', event => {
    if (event.target.id !== 'dev-name') return;
    const now = ctx.ui.snap?.devices?.self?.name || '';
    if (event.target.value.trim() && event.target.value.trim() !== now) void devicesAction(ctx, 'dev-rename', event.target).catch(error => ctx.toast(error.message, true));
  });
}
