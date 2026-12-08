// @ts-nocheck
/* eslint-disable */
// The classic AI accounts dialog (public/chat.js accountsDialog), copied as it is: AI usage, sign in and out, switch account, OpenRouter key.
import { esc } from '../../../public/html.js';
import { askConfirm } from '../../../public/confirm.js';
import { signInDone } from '../../../public/chat-card.js';
import { t, locale } from '../lib/i18n';
import { live } from './live';

const ui = live.ui, api = live.api, toast = live.toast, refresh = live.refresh, renderAll = () => {};
const aiKey = value => ['codex', 'gemini', 'openrouter'].includes(value) ? value : 'claude';
async function loadAccounts(refreshStatus = false) { try { ui.accounts = await api(`/agents${refreshStatus ? '?refresh=1' : ''}`); ui.accountsAuto = (await api('/accounts/auto')).on; } catch {} }
export async function accountsDialog() {
  document.querySelector('.dialog-back.accounts')?.remove();
  const back = document.createElement('div'); back.className = 'dialog-back accounts'; document.body.append(back);
  ui.acctMsg = null;
  // What a Sign out or Remove did shows as a line inside the dialog: a toast sits behind the dialog and the phone sheet.
  const say = (text, bad = false) => { ui.acctMsg = { text, bad }; };
  const NAMES = { claude: [t('Claude'), t('Claude Code'), t('Claude')], codex: [t('Codex'), t('Codex'), 'ChatGPT'], gemini: [t('Gemini'), t('Gemini'), t('Google')], openrouter: [t('OpenRouter'), t('OpenRouter'), 'OpenRouter'] };
  const tab = () => NAMES[ui.acctTab] ? ui.acctTab : aiKey(ui.snap?.config?.provider);
  const draw = () => {
    const name = tab(), [short, product, service] = NAMES[name], list = ui.accounts?.[name] || { profiles: [] }, defaultAi = aiKey(ui.snap?.config?.provider);
    const signedIn = list.profiles.filter(item => item.loggedIn), signedOut = list.profiles.filter(item => !item.loggedIn);
    const where = item => { const label = String(item.label || ''), folder = label.match(/\.(?:claude|codex|gemini)(?:-([\w-]+?))?(?:-profile)?$/i); return /^Orca profile/i.test(label) ? t('Orca profile') : folder ? (folder[1] ? t`${folder[1][0].toUpperCase() + folder[1].slice(1)} profile` : t('Main profile')) : label; };
    const plan = item => item.plan && item.plan !== 'none' ? `<span class="acct-plan">${esc(`${item.plan[0].toUpperCase()}${item.plan.slice(1)}`)}</span>` : '';
    const resets = at => { if (!at) return ''; const date = new Date(at), today = new Date(); const time = date.toLocaleTimeString(locale(), { hour: 'numeric', minute: '2-digit' }); return date.toDateString() === today.toDateString() ? t`resets ${time}` : t`resets ${date.toLocaleDateString(locale(), { weekday: 'short', month: 'short', day: 'numeric' })} ${time}`; };
    const LIMITS = [['five_hour', '5 hours'], ['seven_day', t('Week')], ['seven_day_opus', t('Week, Opus')], ['seven_day_sonnet', t('Week, Sonnet')]];
    const savedUsage = (provider, profile) => (ui.snap.usage || []).find(entry => entry.provider === provider && (entry.profile || '') === (profile || '')) || (ui.snap.usage || []).find(entry => entry.provider === provider && entry.id === `${provider}:${profile || 'default'}`);
    const usageHtml = (provider, profile) => {
      const saved = savedUsage(provider, profile);
      const extra = Object.entries(saved?.windows || {}).filter(([key]) => !LIMITS.some(([known]) => known === key)).map(([key, value]) => [key, value.label || key.replace(/^seven_day_/, 'Week, ').replace(/_/g, ' ')]);
      const windows = [...LIMITS, ...extra].filter(([key]) => saved?.windows?.[key] && (saved.windows[key].used !== null || saved.windows[key].resetsAt));
      if (!windows.length) return `<span class="acct-usage none">${t`Usage shows after an agent works on this account.`}</span>`;
      return `<span class="acct-usage">${windows.map(([key, label]) => { const limit = saved.windows[key], used = limit.used ?? 0, passed = limit.resetsAt && limit.resetsAt < Date.now(); return `<span class="acct-limit ${used >= 90 && !passed ? 'hot' : ''}"><span class="acct-lname">${label}</span><meter min="0" max="100" low="70" high="90" optimum="0" value="${passed ? 0 : used}"></meter><span class="acct-lval">${passed ? 'reset' : `${used}%`}</span><span class="acct-lreset">${passed ? '' : esc(resets(limit.resetsAt))}</span></span>`; }).join('')}</span>`;
    };
    const acts = (item, signed) => { const buttons = [signed ? `<button type="button" class="or-link" data-acct-signout="${esc(item.profile)}">${t`Sign out`}</button>` : '', item.removable ? `<button type="button" class="or-link bad" data-acct-remove="${esc(item.profile)}">${t`Remove`}</button>` : ''].filter(Boolean); return buttons.length ? `<span class="acct-acts">${buttons.join('')}</span>` : ''; };
    // A folder signed in to an account another row already shows (the browser was still signed in): offer Sign in again and Remove only.
    const dup = item => { const twin = item.sameAs, site = name === 'codex' ? 'chatgpt.com' : 'claude.ai';
      return `<div class="acct-row acct-dup" title="${esc(item.label)}"><span class="acct-main"><span class="acct-name"><b>${esc(item.label)}</b><span class="acct-same">${t`Same account as ${esc(twin.account || twin.label || '')}`}</span></span><small class="acct-dup-help">${t`To add a different account here, first sign out of ${site} in your browser (or pick the other email when it asks), then press Sign in again.`} ${t`Signing in with another email replaces this folder's sign-in, also for other tools that use this folder.`}</small><span class="acct-dup-act"><button type="button" class="btn small" data-acct-login="${esc(item.profile)}">${t`Sign in again`}</button>${acts(item, false)}</span></span></div>`; };
    const row = item => { if (item.sameAs) return dup(item); const who = item.account || (name === 'gemini' && item.profile ? where(item) : item.label); return `<label class="acct-row${item.profile === list.selected ? ' on' : ''}" title="${esc(item.label)}"><input type="radio" name="profile" value="${esc(item.profile)}" ${item.profile === list.selected ? 'checked' : ''}><span class="acct-main"><span class="acct-name"><b>${esc(who)}</b>${plan(item)}${item.profile === list.selected ? `<span class="acct-badge"><svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>${t`In use`}</span>` : `<span class="acct-use">${t`Use`}</span>`}${acts(item, true)}</span><small>${esc([item.account ? where(item) : '', item.method, savedUsage(name, item.profile)?.at ? t`as of ${new Date(savedUsage(name, item.profile).at).toLocaleTimeString(locale(), { hour: 'numeric', minute: '2-digit' })}` : ''].filter(Boolean).join(' · '))}</small>${usageHtml(name, item.profile)}</span></label>`; };
    const out = item => `<li><span class="acct-main"><b>${esc(item.account || item.label)}</b><small>${esc(item.label !== (item.account || item.label) ? item.label : t('Not signed in'))}</small></span>${acts(item, false)}<button type="button" class="btn small" data-acct-login="${esc(item.profile)}">${t`Sign in`}</button></li>`;
    // OpenRouter has no accounts: one API key (checked, kept encrypted, never shown again) and the model agents use.
    const orBody = () => {
      const key = list.profiles[0] || {}, models = ui.snap.choices?.providers?.openrouter?.models || [], chosen = ui.snap.config?.models?.openrouter || '';
      const status = key.loggedIn ? `<span class="or-val good">${t`Key works`}</span>` : key.hasKey ? `<span class="or-val bad">${esc(key.error || t('OpenRouter did not accept the saved key.'))}</span>` : `<span class="or-val">${t`No key yet.`}</span>`;
      const use = defaultAi === name ? `<span class="or-val good">${t`In use`}</span>` : `<button type="button" class="or-link" data-acct-default="${name}" ${key.loggedIn ? '' : 'disabled'}>${t`Use`}</button>`;
      return `<p class="or-intro">${t`Agents on OpenRouter run through Claude Code with your OpenRouter key. You pay OpenRouter for what they use.`}</p>
      <div class="or-group">
        <div class="or-row"><span>${t`Status`}</span>${status}</div>
        ${key.plan ? `<div class="or-row"><span>${t`Plan`}</span><span class="or-val">${esc(key.plan)}</span></div>` : ''}
        ${key.account ? `<div class="or-row"><span>${t`Key`}</span><span class="or-val mono">${esc(key.account)}</span></div>` : ''}
        <div class="or-row"><span>${t`Use for new agents`}</span>${use}</div>
      </div>
      <div class="or-title or-title-act"><h3>${key.hasKey ? t('Replace key') : t('API key')}</h3><button type="button" class="or-link" data-acct-orsave>${t`Check and save`}</button></div>
      <div class="or-group">
        <div class="or-row or-field"><input type="password" data-acct-orkey autocomplete="off" spellcheck="false" placeholder="${key.hasKey ? t('Paste a new key') : 'sk-or-v1-…'}" aria-label="${t`OpenRouter API key`}"></div>
        ${key.hasKey ? `<div class="or-row"><button type="button" class="or-link bad" data-acct-ordel>${t`Remove key`}</button></div>` : ''}
      </div>
      <p class="or-note">${t`The key stays encrypted on this computer and is never shown in a chat.`} <a href="https://openrouter.ai/settings/keys" target="_blank" rel="noopener">${t`Get a key`}</a></p>
      ${key.loggedIn ? `<h3 class="or-title">${t`Agents`}</h3><div class="or-group"><label class="or-row"><span>${t`Model`}</span><select data-acct-ormodel>${[['', t('Claude Sonnet, latest')], ...models.map(model => [model.id, model.label])].map(([id, label]) => `<option value="${esc(id)}" ${id === chosen ? 'selected' : ''}>${esc(label)}</option>`).join('')}</select></label></div>
      <p class="or-note">${t`Claude models work best. Other models may not handle every tool.`}</p>` : ''}`;
    };
    back.innerHTML = `<form class="dialog acct-dialog"><div class="acct-head"><h2>${t`AI accounts`}</h2><button type="button" class="side-x" data-close aria-label="${t`Close`}" title="${t`Close`}"><svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg></button></div>
      <div class="acct-tabs" role="tablist">${Object.entries(NAMES).map(([key, [, title]]) => `<button type="button" role="tab" aria-selected="${name === key}" class="acct-tab${name === key ? ' on' : ''}" data-acct-tab="${key}"><b>${title}</b>${defaultAi === key ? `<span class="acct-default-badge">${t`Default`}</span>` : ''}</button>`).join('')}</div>
      <div class="acct-body">${name === 'openrouter' ? orBody() : `<div class="acct-intro"><p>${t`Agents on ${product} run on the account marked ${`<b>${t`In use`}</b>`}. Click another account to switch.`}</p>${defaultAi === name ? `<span class="acct-note">${t`New agents and chats use ${product}`}</span>` : `<button type="button" class="btn small" data-acct-default="${name}">${t`Use ${product} for new agents`}</button>`}</div>
      ${ui.acctMsg ? `<p class="acct-msg${ui.acctMsg.bad ? ' bad' : ''}" role="status">${esc(ui.acctMsg.text)}</p>` : ''}
      ${list.savedMissing ? `<p class="acct-note bad" role="status">${t`That account's folder is gone. Using the default account.`}</p>` : ''}
      ${signedIn.length ? `<div class="acct-list">${signedIn.map(row).join('')}</div>` : `<p class="acct-empty">${t`No ${service} account is signed in yet. Press Sign in: a window opens, installs ${name === 'codex' ? 'the Codex CLI' : name === 'gemini' ? 'the Antigravity CLI' : t('Claude Code')} if this computer does not have it yet, and opens the sign-in in your browser.`}</p>`}
      ${signedOut.length ? `<details class="acct-out"${signedIn.length ? '' : ' open'}><summary>${t`Not signed in`} <span>${signedOut.length}</span></summary><ul>${signedOut.map(out).join('')}</ul></details>` : ''}
      <div class="acct-add" data-acct-addbox>${ui.acctAdding ? `<input type="text" data-acct-name maxlength="30" placeholder="${t`Name for the new account, like work or personal`}" aria-label="${t`Name for the new account`}"><button type="button" class="btn small primary" data-acct-create>${t`Create and sign in`}</button><button type="button" class="btn small" data-acct-cancel>${t`Cancel`}</button>` : `<button type="button" class="btn small" data-acct-new>${t`+ Add a ${short} account`}</button>`}</div>
      ${ui.acctWaiting ? `<p class="acct-wait"><span class="dot working"></span> ${t`Finish signing in to ${service} in the window that opened. This list updates by itself.`}</p>` : ''}
      <label class="acct-auto"><input type="checkbox" data-acct-auto ${ui.accountsAuto !== false ? 'checked' : ''}><span>${t`When an account hits its usage limit, switch to another signed-in one and continue`}</span></label>`}</div></div>
      <div class="acct-foot"><button type="button" class="btn quiet" data-acct-refresh>${t`Check again`}</button><button type="button" class="btn primary" data-close>${t`Done`}</button></div></form>`;
  };
  if (!ui.accounts) { back.innerHTML = `<div class="dialog"><p class="muted">${t`Checking your AI accounts…`}</p></div>`; await loadAccounts(true); }
  draw();
  back.addEventListener('click', async event => {
    if (event.target === back || event.target.closest('[data-close]')) { back.remove(); renderAll(); return; }
    const switchTab = event.target.closest('[data-acct-tab]'); if (switchTab) { ui.acctTab = switchTab.dataset.acctTab; ui.acctAdding = false; draw(); return; }
    const pickDefault = event.target.closest('[data-acct-default]');
    if (pickDefault) { try { await api('/config', { method: 'PUT', data: { ...ui.snap.config, provider: pickDefault.dataset.acctDefault } }); await refresh(); ui.acctTab = pickDefault.dataset.acctDefault; toast(t`New agents and chats use ${{ codex: t('Codex'), gemini: t('Gemini') }[pickDefault.dataset.acctDefault] || t('Claude Code')}.`); draw(); } catch (error) { toast(error.message, true); } return; }
    if (event.target.closest('[data-acct-orsave]')) {
      const input = back.querySelector('[data-acct-orkey]'), key = input.value.trim(); input.value = '';
      if (!key) { toast(t('Paste your OpenRouter key first.'), true); return; }
      const button = back.querySelector('[data-acct-orsave]'); button.disabled = true; button.textContent = t('Checking…');
      try { await api('/agents/openrouter-key', { method: 'POST', data: { key } }); toast(t('OpenRouter key saved. It works.')); } catch (error) { toast(error.message, true); }
      await loadAccounts(true); await refresh(); draw(); return;
    }
    if (event.target.closest('[data-acct-ordel]')) {
      if (!await askConfirm(t`Remove the OpenRouter key? Agents on OpenRouter stop working until a new one is added.`)) return;
      try { await api('/agents/openrouter-key', { method: 'DELETE' }); } catch (error) { toast(error.message, true); }
      await loadAccounts(true); draw(); return;
    }
    const signOut = event.target.closest('[data-acct-signout]');
    if (signOut) {
      event.preventDefault(); const name = tab();
      if (!await askConfirm(name === 'gemini' ? t`Sign out of Antigravity? A window opens: type /logout there and press Enter.` : t`Sign out of this account? Agents on it move to another signed-in account, or wait until you sign in again.`)) return;
      try { const done = await api('/agents/signout', { method: 'POST', data: { provider: name, profile: signOut.dataset.acctSignout } }); say(done.window ? t('Type /logout in the window that opened, then press Check again.') : t('Signed out.')); } catch (error) { say(/could not confirm the sign-out/.test(error.message) ? t('Rex Desk could not confirm the sign-out. Press Check again to see if this account is still signed in.') : error.message, true); }
      await loadAccounts(true); draw(); return;
    }
    const remove = event.target.closest('[data-acct-remove]');
    if (remove) {
      event.preventDefault(); const name = tab(), profile = remove.dataset.acctRemove, inUse = profile === ui.accounts?.[name]?.selected;
      // Remove only takes the account off Rex Desk: nothing on the computer is deleted.
      // A row that duplicates another account has no Sign out of its own, so the texts never point at one.
      const rowsNow = ui.accounts?.[name]?.profiles || [], item = rowsNow.find(row => row.profile === profile);
      const twin = Boolean(item?.sameAs) || rowsNow.some(row => row.sameAs?.profile === profile), signed = Boolean(item?.loggedIn) && !item?.sameAs;
      const question = [t`Remove this account from Rex Desk?`, [inUse ? t`It is in use, so agents switch to the main account.` : '', t`Nothing on this computer is deleted: its folder, with its chats and sign-in, stays at ${profile}.`, signed ? t`To sign it out, press Sign out first.` : ''].filter(Boolean).join(' ')].join('\n\n');
      if (!await askConfirm(question)) return;
      try {
        const done = await api('/agents/remove', { method: 'POST', data: { provider: name, profile } });
        say(twin ? t`Removed from Rex Desk only. Nothing was deleted: its folder, with its chats and sign-in, stays at ${done.folder || profile}.` : t`Removed from Rex Desk only. Nothing was deleted: its folder, with its chats and sign-in, stays at ${done.folder || profile}. To sign out now, add this account again, then choose Sign out.`);
      } catch (error) { say(/working on this account right now/.test(error.message) ? t('An agent is working on this account right now. Wait until it finishes, or stop it, then remove the account.') : error.message, true); }
      await loadAccounts(true); await refresh(); draw(); return;
    }
    if (event.target.closest('[data-acct-refresh]')) { back.querySelector('[data-acct-refresh]').textContent = t('Checking…'); await loadAccounts(true); draw(); }
    if (event.target.closest('[data-acct-new]')) { ui.acctAdding = true; draw(); back.querySelector('[data-acct-name]')?.focus(); }
    if (event.target.closest('[data-acct-cancel]')) { ui.acctAdding = false; draw(); }
    const login = event.target.closest('[data-acct-login]'), create = event.target.closest('[data-acct-create]');
    if (login || create) {
      event.preventDefault(); const name = tab(), folder = value => String(value || '').replace(/\\/g, '/').toLowerCase(), rowOf = profile => (ui.accounts?.[name]?.profiles || []).find(item => folder(item.profile) === folder(profile));
      // The sign-in window cannot tell the page when it ends: done is read from the list (account changed, or signed in for Codex and Antigravity).
      const again = login ? rowOf(login.dataset.acctLogin) : null, twinRow = Boolean(again?.sameAs);
      const wasIn = Boolean(again?.loggedIn), was = again?.account || '';
      const sameNote = item => t`This folder shows the same account as another row (${item?.sameAs?.account || item?.account || ''}). To add a different account, sign out of it in your browser (or pick the other email when it asks), then press Sign in again.`;
      try {
        let started;
        if (create) { const label = back.querySelector('[data-acct-name]').value.trim(); if (!label) return toast(t('Give the account a name first.'), true); started = await api('/agents/add', { method: 'POST', data: { name: label, provider: name } }); ui.acctAdding = false; if (started?.restored) { say(t`This account was removed from Rex Desk before. Its earlier folder was found at ${started.profile}, so it is back.`); await loadAccounts(true); draw(); return; } }
        else started = await api('/agents/login', { method: 'POST', data: { profile: login.dataset.acctLogin, provider: name } });
        if (started?.installing) toast(t('A sign-in window opened. It installs the tool first, then opens the browser.'));
        ui.acctWaiting = true; await loadAccounts(true); draw();
        // Sign-in happens in the browser; look again every few seconds for up to three minutes, or ten while the tool installs.
        let done = false;
        for (let tries = 0; tries < (started?.installing ? 200 : 60) && ui.acctWaiting && document.body.contains(back); tries++) {
          await new Promise(resolve => setTimeout(resolve, 3000));
          await loadAccounts(true);
          const now = rowOf(login ? login.dataset.acctLogin : started?.profile);
          if (signInDone({ now, wasIn, was })) {
            ui.acctWaiting = false; done = true;
            if (now.sameAs) say(sameNote(now), true); else toast(t('Signed in. You can pick this account now.'));
          }
          if (document.body.contains(back)) draw();
        }
        // The wait ended with no change: the row still shows what it showed. The window may still be open; it is not stopped.
        if (!done && twinRow && ui.acctWaiting && document.body.contains(back)) say(sameNote(rowOf(again.profile) || again), true);
        ui.acctWaiting = false; if (document.body.contains(back)) draw();
      } catch (error) { ui.acctWaiting = false; toast(error.message, true); draw(); }
    }
  });
  back.addEventListener('keydown', event => { if (event.target.matches('[data-acct-name]') && event.key === 'Enter') { event.preventDefault(); back.querySelector('[data-acct-create]')?.click(); } });
  back.addEventListener('change', async event => {
    try {
      if (event.target.name === 'profile') { const name = tab(); await api('/agents/profile', { method: 'POST', data: { provider: name, profile: event.target.value } }); await loadAccounts(); toast(t`Agents on ${NAMES[name][1]} now use this account from their next reply.`); draw(); }
      if (event.target.matches('[data-acct-ormodel]')) { const config = ui.snap.config; ui.snap.config = await api('/config', { method: 'PUT', data: { ...config, models: { ...config.models, openrouter: event.target.value } } }); toast(t('Model saved. Agents on OpenRouter use it from their next reply.')); }
      if (event.target.matches('[data-acct-auto]')) { ui.accountsAuto = (await api('/accounts/auto', { method: 'POST', data: { on: event.target.checked } })).on; }
    } catch (error) { toast(error.message, true); }
  });
}
