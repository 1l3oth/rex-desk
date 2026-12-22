import { useEffect, useRef, useState } from 'react';
import { t, locale } from '../lib/i18n';
import { api } from '../lib/api';
import { queryClient } from '../lib/query';
import { useUi } from '../lib/ui-store';
import { signInDone } from '../lib/sign-in';
import type { Snapshot } from '../lib/types';
import { askConfirm } from '../../../public/confirm.js';
import { showOverlay } from './overlay';
import { ModelPick, type ModelChoice } from './model-pick';

// AI accounts: usage, sign in and out, switch account, add one, and the OpenRouter key.
type Limit = { used: number | null; resetsAt?: number; label?: string };
type Profile = { profile: string; label: string; account?: string; loggedIn?: boolean; plan?: string; method?: string; removable?: boolean; hasKey?: boolean; error?: string; checking?: boolean; sameAs?: { profile?: string; account?: string; label?: string } };
type List = { profiles: Profile[]; selected?: string; savedMissing?: boolean };
type Accounts = Record<string, List | undefined>;
type Usage = { provider: string; profile?: string; id?: string; at?: number; windows?: Record<string, Limit> };
type Snap = Snapshot & { usage?: Usage[]; config?: { provider?: string; models?: Record<string, string> }; choices?: { providers?: Record<string, { models?: ModelChoice[]; modelsError?: string }> } };
const toast = (text: string, bad = false) => useUi.getState().say(text, bad);
const refresh = () => queryClient.refetchQueries({ queryKey: ['state'] });
const snap = () => queryClient.getQueryData<Snap>(['state']);
export const ACCOUNTS = ['agents-accounts'];
const aiKey = (value?: string) => ['codex', 'gemini', 'openrouter'].includes(value || '') ? value! : 'claude';
const NAMES = (): Record<string, [string, string, string]> => ({ claude: [t('Claude'), t('Claude Code'), t('Claude')], codex: [t('Codex'), t('Codex'), 'ChatGPT'], gemini: [t('Gemini'), t('Gemini'), t('Google')], openrouter: [t('OpenRouter'), t('OpenRouter'), 'OpenRouter'] });
const LIMITS = (): [string, string][] => [['five_hour', '5 hours'], ['seven_day', t('Week')], ['seven_day_opus', t('Week, Opus')], ['seven_day_sonnet', t('Week, Sonnet')]];
const TICK = <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>;
const where = (item: Profile) => { const label = String(item.label || ''), folder = label.match(/\.(?:claude|codex|gemini)(?:-([\w-]+?))?(?:-profile)?$/i); return /^Orca profile/i.test(label) ? t('Orca profile') : folder ? (folder[1] ? t`${folder[1][0].toUpperCase() + folder[1].slice(1)} profile` : t('Main profile')) : label; };
const resets = (at?: number) => { if (!at) return ''; const date = new Date(at), today = new Date(); const time = date.toLocaleTimeString(locale(), { hour: 'numeric', minute: '2-digit' }); return date.toDateString() === today.toDateString() ? t`resets ${time}` : t`resets ${date.toLocaleDateString(locale(), { weekday: 'short', month: 'short', day: 'numeric' })} ${time}`; };
const savedUsage = (provider: string, profile?: string) => (snap()?.usage || []).find(entry => entry.provider === provider && (entry.profile || '') === (profile || '')) || (snap()?.usage || []).find(entry => entry.provider === provider && entry.id === `${provider}:${profile || 'default'}`);
const folderOf = (value?: string) => String(value || '').replace(/\\/g, '/').toLowerCase();

function UsageBars({ provider, profile }: { provider: string; profile?: string }) {
  const saved = savedUsage(provider, profile);
  const extra = Object.entries(saved?.windows || {}).filter(([key]) => !LIMITS().some(([known]) => known === key)).map(([key, value]): [string, string] => [key, value.label || key.replace(/^seven_day_/, 'Week, ').replace(/_/g, ' ')]);
  const windows = [...LIMITS(), ...extra].filter(([key]) => saved?.windows?.[key] && (saved.windows[key].used !== null || saved.windows[key].resetsAt));
  if (!windows.length) return <span className="acct-usage none">{t`Usage shows after an agent works on this account.`}</span>;
  return <span className="acct-usage">{windows.map(([key, label]) => { const limit = saved!.windows![key], used = limit.used ?? 0, passed = Boolean(limit.resetsAt && limit.resetsAt < Date.now()); return (
    <span key={key} className={`acct-limit ${used >= 90 && !passed ? 'hot' : ''}`}><span className="acct-lname">{label}</span><meter min={0} max={100} low={70} high={90} optimum={0} value={passed ? 0 : used} /><span className="acct-lval">{passed ? 'reset' : `${used}%`}</span><span className="acct-lreset">{passed ? '' : resets(limit.resetsAt)}</span></span>
  ); })}</span>;
}

function Dialog({ close }: { close: () => void }) {
  // The list shows at once from a quick read; the sign-in check of every account (one command line run each, up to a minute) follows behind.
  const [accounts, setAccounts] = useState<Accounts | null>(() => queryClient.getQueryData<Accounts>(ACCOUNTS) || null), [auto, setAuto] = useState(true), [, redraw] = useState(0);
  const [picked, setPicked] = useState(''), [msg, setMsg] = useState<{ text: string; bad: boolean } | null>(null), [adding, setAdding] = useState(false), [waiting, setWaiting] = useState(false);
  const [checking, setChecking] = useState(false), [failed, setFailed] = useState(false), [orKey, setOrKey] = useState(''), [orBusy, setOrBusy] = useState(false), [newName, setNewName] = useState('');
  const open = useRef(true);
  const read = async (how: 'quick' | 'refresh' | '') => {
    try {
      const found = await api<Accounts>(`/agents${how ? `?${how}=1` : ''}`, { timeout: 15000 }); queryClient.setQueryData(ACCOUNTS, found);
      if (open.current) { setAccounts(found); setFailed(false); }
      void api<{ on: boolean }>('/accounts/auto').then(answer => { if (open.current) setAuto(answer.on); }, () => {});
      return found;
    } catch { if (open.current) setFailed(true); return null; }
  };
  const load = (fresh = false) => read(fresh ? 'refresh' : '');
  // A full check can outlast the phone relay's 30 s: the desk answers within 12 s, and rows still checking (or a cut-off read) are read again.
  const check = async () => {
    setChecking(true);
    let found = await read('refresh') || await read('quick');
    for (let tries = 0; tries < 20 && open.current && found && Object.values(found).some(list => list?.profiles.some(item => item.checking)); tries++) { await new Promise(resolve => setTimeout(resolve, 3000)); found = await read('quick'); }
    if (open.current) { setChecking(false); redraw(n => n + 1); }
  };
  useEffect(() => { void read('quick').then(check); return () => { open.current = false; }; }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape' && !document.querySelector('.pop, .confirm-back, dialog[open]')) { event.stopPropagation(); close(); } };
    document.addEventListener('keydown', key, true);
    return () => document.removeEventListener('keydown', key, true);
  }, [close]);
  // What a Sign out or Remove did shows as a line inside the dialog: a toast sits behind the dialog and the phone sheet.
  const say = (text: string, bad = false) => setMsg({ text, bad });
  const names = NAMES(), defaultAi = aiKey(snap()?.config?.provider), name = names[picked] ? picked : defaultAi;
  const failedLine = failed ? <p className="acct-msg bad" role="alert">{t`Rex Desk could not read your AI accounts from your computer. Press Check again.`}</p> : null;
  if (!accounts) return (
    <div className="dialog-back accounts" onClick={event => { if (event.target === event.currentTarget) close(); }}>
      <div className="dialog acct-loading" role="dialog" aria-label={t`AI accounts`}>
        {failedLine || <p className="muted">{t`Checking your AI accounts…`}</p>}
        <div className="acct-foot">{failed ? <button type="button" className="btn quiet" disabled={checking} onClick={() => { setFailed(false); void read('quick').then(check); }}>{t`Check again`}</button> : null}<button type="button" className="btn primary" onClick={close}>{t`Close`}</button></div>
      </div>
    </div>
  );
  const [short, product, service] = names[name], list = accounts[name] || { profiles: [] };
  const signedIn = list.profiles.filter(item => item.loggedIn), signedOut = list.profiles.filter(item => !item.loggedIn && !item.checking), pending = list.profiles.some(item => item.checking);
  const run = (job: () => Promise<void>) => void job().catch((error: Error) => toast(error.message, true));
  const useDefault = (key: string) => run(async () => { await api('/config', { method: 'PUT', data: { ...snap()?.config, provider: key } }); await refresh(); setPicked(key); toast(t`New agents and chats use ${({ codex: t('Codex'), gemini: t('Gemini') } as Record<string, string>)[key] || t('Claude Code')}.`); });
  const signOut = (profile: string) => run(async () => {
    if (!await askConfirm(name === 'gemini' ? t`Sign out of Antigravity? A window opens: type /logout there and press Enter.` : t`Sign out of this account? Agents on it move to another signed-in account, or wait until you sign in again.`)) return;
    try { const done = await api<{ window?: boolean }>('/agents/signout', { method: 'POST', data: { provider: name, profile } }); say(done.window ? t('Type /logout in the window that opened, then press Check again.') : t('Signed out.')); } catch (error) { const message = (error as Error).message; say(/could not confirm the sign-out/.test(message) ? t('Rex Desk could not confirm the sign-out. Press Check again to see if this account is still signed in.') : message, true); }
    await load(true);
  });
  const remove = (profile: string) => run(async () => {
    const inUse = profile === list.selected, rowsNow = list.profiles, item = rowsNow.find(row => row.profile === profile);
    // Remove only takes the account off Rex Desk: nothing on the computer is deleted.
    // A row that duplicates another account has no Sign out of its own, so the texts never point at one.
    const twin = Boolean(item?.sameAs) || rowsNow.some(row => row.sameAs?.profile === profile), signed = Boolean(item?.loggedIn) && !item?.sameAs;
    const question = [t`Remove this account from Rex Desk?`, [inUse ? t`It is in use, so agents switch to the main account.` : '', t`Nothing on this computer is deleted: its folder, with its chats and sign-in, stays at ${profile}.`, signed ? t`To sign it out, press Sign out first.` : ''].filter(Boolean).join(' ')].join('\n\n');
    if (!await askConfirm(question)) return;
    try {
      const done = await api<{ folder?: string }>('/agents/remove', { method: 'POST', data: { provider: name, profile } });
      say(twin ? t`Removed from Rex Desk only. Nothing was deleted: its folder, with its chats and sign-in, stays at ${done.folder || profile}.` : t`Removed from Rex Desk only. Nothing was deleted: its folder, with its chats and sign-in, stays at ${done.folder || profile}. To sign out now, add this account again, then choose Sign out.`);
    } catch (error) { const message = (error as Error).message; say(/working on this account right now/.test(message) ? t('An agent is working on this account right now. Wait until it finishes, or stop it, then remove the account.') : message, true); }
    await load(true); await refresh();
  });
  // Sign in (again) or create: the sign-in window cannot tell the page when it ends, so done is read from the list.
  const signIn = (loginProfile: string | null) => run(async () => {
    const rowOf = (found: Accounts | null, profile?: string) => (found?.[name]?.profiles || []).find(item => folderOf(item.profile) === folderOf(profile));
    const again = loginProfile ? rowOf(accounts, loginProfile) : null, twinRow = Boolean(again?.sameAs);
    const wasIn = Boolean(again?.loggedIn), was = again?.account || '';
    const sameNote = (item?: Profile) => t`This folder shows the same account as another row (${item?.sameAs?.account || item?.account || ''}). To add a different account, sign out of it in your browser (or pick the other email when it asks), then press Sign in again.`;
    try {
      let started: { installing?: boolean; restored?: boolean; profile?: string } | null;
      if (!loginProfile) { const label = newName.trim(); if (!label) { toast(t('Give the account a name first.'), true); return; } started = await api('/agents/add', { method: 'POST', data: { name: label, provider: name } }); setAdding(false); setNewName(''); if (started?.restored) { say(t`This account was removed from Rex Desk before. Its earlier folder was found at ${started.profile}, so it is back.`); await load(true); return; } }
      else started = await api('/agents/login', { method: 'POST', data: { profile: loginProfile, provider: name } });
      if (started?.installing) toast(t('A sign-in window opened. It installs the tool first, then opens the browser.'));
      setWaiting(true); await load(true);
      // Sign-in happens in the browser; look again every few seconds for up to three minutes, or ten while the tool installs.
      let done = false, last: Accounts | null = null;
      for (let tries = 0; tries < (started?.installing ? 200 : 60) && open.current && !done; tries++) {
        await new Promise(resolve => setTimeout(resolve, 3000));
        last = await load(true);
        const now = rowOf(last, loginProfile || started?.profile);
        if (!now?.checking && signInDone({ now, wasIn, was })) { done = true; if (now?.sameAs) say(sameNote(now), true); else toast(t('Signed in. You can pick this account now.')); }
      }
      // The wait ended with no change: the row still shows what it showed. The window may still be open; it is not stopped.
      if (!done && twinRow && open.current) say(sameNote(rowOf(last, again?.profile) || again || undefined), true);
    } finally { if (open.current) setWaiting(false); }
  });
  const pickProfile = (profile: string) => run(async () => { await api('/agents/profile', { method: 'POST', data: { provider: name, profile } }); await load(); toast(t`Agents on ${names[name][1]} now use this account from their next reply.`); });
  const acts = (item: Profile, signed: boolean) => (signed || item.removable) ? <span className="acct-acts">{signed ? <button type="button" className="or-link" onClick={event => { event.preventDefault(); signOut(item.profile); }}>{t`Sign out`}</button> : null}{item.removable ? <button type="button" className="or-link bad" onClick={event => { event.preventDefault(); remove(item.profile); }}>{t`Remove`}</button> : null}</span> : null;
  const plan = (item: Profile) => item.plan && item.plan !== 'none' ? <span className="acct-plan">{`${item.plan[0].toUpperCase()}${item.plan.slice(1)}`}</span> : null;
  // A folder signed in to an account another row already shows (the browser was still signed in): offer Sign in again and Remove only.
  const dup = (item: Profile) => { const twin = item.sameAs!, site = name === 'codex' ? 'chatgpt.com' : 'claude.ai'; return (
    <div key={item.profile} className="acct-row acct-dup" title={item.label}><span className="acct-main"><span className="acct-name"><b>{item.label}</b><span className="acct-same">{t`Same account as ${twin.account || twin.label || ''}`}</span></span>
      <small className="acct-dup-help">{t`To add a different account here, first sign out of ${site} in your browser (or pick the other email when it asks), then press Sign in again.`} {t`Signing in with another email replaces this folder's sign-in, also for other tools that use this folder.`}</small>
      <span className="acct-dup-act"><button type="button" className="btn small" onClick={() => signIn(item.profile)}>{t`Sign in again`}</button>{acts(item, false)}</span></span></div>
  ); };
  const row = (item: Profile) => { if (item.sameAs) return dup(item); const who = item.account || (name === 'gemini' && item.profile ? where(item) : item.label), on = item.profile === list.selected, usage = savedUsage(name, item.profile); return (
    <label key={item.profile} className={`acct-row${on ? ' on' : ''}`} title={item.label}><input type="radio" name="profile" value={item.profile} checked={on} onChange={() => pickProfile(item.profile)} />
      <span className="acct-main"><span className="acct-name"><b>{who}</b>{plan(item)}{on ? <span className="acct-badge">{TICK}{t`In use`}</span> : <span className="acct-use">{t`Use`}</span>}{acts(item, true)}</span>
        <small>{[item.checking ? t('Checking…') : '', item.account ? where(item) : '', item.method, usage?.at ? t`as of ${new Date(usage.at).toLocaleTimeString(locale(), { hour: 'numeric', minute: '2-digit' })}` : ''].filter(Boolean).join(' · ')}</small><UsageBars provider={name} profile={item.profile} /></span></label>
  ); };
  // OpenRouter has no accounts: one API key (checked, kept encrypted, never shown again) and the model agents use.
  const openRouter = () => {
    const key = list.profiles[0] || ({} as Profile), models = snap()?.choices?.providers?.openrouter?.models || [], chosen = snap()?.config?.models?.openrouter || '';
    const saveKey = () => { const value = orKey.trim(); setOrKey(''); if (!value) { toast(t('Paste your OpenRouter key first.'), true); return; } setOrBusy(true); run(async () => { try { await api('/agents/openrouter-key', { method: 'POST', data: { key: value } }); toast(t('OpenRouter key saved. It works.')); } catch (error) { toast((error as Error).message, true); } await load(true); await refresh(); setOrBusy(false); }); };
    const dropKey = () => run(async () => { if (!await askConfirm(t`Remove the OpenRouter key? Agents on OpenRouter stop working until a new one is added.`)) return; try { await api('/agents/openrouter-key', { method: 'DELETE' }); } catch (error) { toast((error as Error).message, true); } await load(true); });
    const model = (value: string) => run(async () => { const config = snap()?.config || {}; await api('/config', { method: 'PUT', data: { ...config, models: { ...config.models, openrouter: value } } }); await refresh(); toast(t('Model saved. Agents on OpenRouter use it from their next reply.')); });
    return <>
      <p className="or-intro">{t`Agents on OpenRouter run through Claude Code with your OpenRouter key. You pay OpenRouter for what they use.`}</p>
      <div className="or-group">
        <div className="or-row"><span>{t`Status`}</span>{key.loggedIn ? <span className="or-val good">{t`Key works`}</span> : key.hasKey ? <span className="or-val bad">{key.error || t('OpenRouter did not accept the saved key.')}</span> : <span className="or-val">{t`No key yet.`}</span>}</div>
        {key.plan ? <div className="or-row"><span>{t`Plan`}</span><span className="or-val">{key.plan}</span></div> : null}
        {key.account ? <div className="or-row"><span>{t`Key`}</span><span className="or-val mono">{key.account}</span></div> : null}
        <div className="or-row"><span>{t`Use for new agents`}</span>{defaultAi === name ? <span className="or-val good">{t`In use`}</span> : <button type="button" className="or-link" disabled={!key.loggedIn} onClick={() => useDefault(name)}>{t`Use`}</button>}</div>
      </div>
      <div className="or-title or-title-act"><h3>{key.hasKey ? t('Replace key') : t('API key')}</h3><button type="button" className="or-link" disabled={orBusy} onClick={saveKey}>{orBusy ? t('Checking…') : t`Check and save`}</button></div>
      <div className="or-group">
        <div className="or-row or-field"><input type="password" autoComplete="off" spellCheck={false} value={orKey} onChange={event => setOrKey(event.target.value)} placeholder={key.hasKey ? t('Paste a new key') : 'sk-or-v1-…'} aria-label={t`OpenRouter API key`} /></div>
        {key.hasKey ? <div className="or-row"><button type="button" className="or-link bad" onClick={dropKey}>{t`Remove key`}</button></div> : null}
      </div>
      <p className="or-note">{t`The key stays encrypted on this computer and is never shown in a chat.`} <a href="https://openrouter.ai/settings/keys" target="_blank" rel="noopener">{t`Get a key`}</a></p>
      {key.loggedIn ? <><h3 className="or-title">{t`Agents`}</h3><div className="or-group"><label className="or-row"><span>{t`Model`}</span><ModelPick id="acct-ormodel" compact ai="openrouter" aiLabel={t('OpenRouter')} value={chosen} models={models} error={snap()?.choices?.providers?.openrouter?.modelsError} lead={[{ value: '', label: t('Claude Sonnet, latest') }]} onChange={model} /></label></div>
        <p className="or-note">{t`Claude models work best. Other models may not handle every tool.`}</p></> : null}
    </>;
  };
  const tool = name === 'codex' ? 'the Codex CLI' : name === 'gemini' ? 'the Antigravity CLI' : t('Claude Code');
  return (
    <div className="dialog-back accounts" onClick={event => { if (event.target === event.currentTarget) close(); }}>
      <form className="dialog acct-dialog" onSubmit={event => event.preventDefault()}>
        <div className="acct-head"><h2>{t`AI accounts`}</h2><button type="button" className="side-x" onClick={close} aria-label={t`Close`} title={t`Close`}><svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg></button></div>
        <div className="acct-tabs" role="tablist">{Object.entries(names).map(([key, [, title]]) => <button key={key} type="button" role="tab" aria-selected={name === key} className={`acct-tab${name === key ? ' on' : ''}`} onClick={() => { setPicked(key); setAdding(false); }}><b>{title}</b>{defaultAi === key ? <span className="acct-default-badge">{t`Default`}</span> : null}</button>)}</div>
        <div className="acct-body">{name === 'openrouter' ? openRouter() : <>
          <div className="acct-intro"><p>{t`Agents on ${product} run on the account marked ${'\u0000'}. Click another account to switch.`.split('\u0000').map((part: string, index: number) => index ? <span key={index}><b>{t`In use`}</b>{part}</span> : part)}</p>{defaultAi === name ? <span className="acct-note">{t`New agents and chats use ${product}`}</span> : <button type="button" className="btn small" onClick={() => useDefault(name)}>{t`Use ${product} for new agents`}</button>}</div>
          {msg ? <p className={`acct-msg${msg.bad ? ' bad' : ''}`} role="status">{msg.text}</p> : null}
          {failedLine}
          {list.savedMissing ? <p className="acct-note bad" role="status">{t`That account's folder is gone. Using the default account.`}</p> : null}
          {signedIn.length ? <div className="acct-list">{signedIn.map(row)}</div> : pending ? <p className="acct-empty">{t`Checking your AI accounts…`}</p> : <p className="acct-empty">{t`No ${service} account is signed in yet. Press Sign in: a window opens, installs ${tool} if this computer does not have it yet, and opens the sign-in in your browser.`}</p>}
          {signedOut.length ? <details className="acct-out" open={!signedIn.length || undefined}><summary>{t`Not signed in`} <span>{signedOut.length}</span></summary><ul>{signedOut.map(item => <li key={item.profile}><span className="acct-main"><b>{item.account || item.label}</b><small>{item.label !== (item.account || item.label) ? item.label : t('Not signed in')}</small></span>{acts(item, false)}<button type="button" className="btn small" onClick={() => signIn(item.profile)}>{t`Sign in`}</button></li>)}</ul></details> : null}
          <div className="acct-add">{adding ? <><input type="text" maxLength={30} autoFocus value={newName} onChange={event => setNewName(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); signIn(null); } }} placeholder={t`Name for the new account, like work or personal`} aria-label={t`Name for the new account`} /><button type="button" className="btn small primary" onClick={() => signIn(null)}>{t`Create and sign in`}</button><button type="button" className="btn small" onClick={() => setAdding(false)}>{t`Cancel`}</button></>
            : <button type="button" className="btn small" onClick={() => setAdding(true)}>{t`+ Add a ${short} account`}</button>}</div>
          {waiting ? <p className="acct-wait"><span className="dot working" /> {t`Finish signing in to ${service} in the window that opened. This list updates by itself.`}</p> : null}
          <label className="acct-auto"><input type="checkbox" checked={auto} onChange={event => { const on = event.target.checked; run(async () => { setAuto((await api<{ on: boolean }>('/accounts/auto', { method: 'POST', data: { on } })).on); }); }} /><span>{t`When an account hits its usage limit, switch to another signed-in one and continue`}</span></label>
        </>}</div>
        <div className="acct-foot"><button type="button" className="btn quiet" disabled={checking} onClick={() => void check()}>{checking ? t('Checking…') : t`Check again`}</button><button type="button" className="btn primary" onClick={close}>{t`Done`}</button></div>
      </form>
    </div>
  );
}
export const accountsDialog = () => showOverlay(close => <Dialog close={close} />);
