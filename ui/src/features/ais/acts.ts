import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { t } from '../../lib/i18n';
import { api } from '../../lib/api';
import { queryClient, useSnapshot } from '../../lib/query';
import { useUi } from '../../lib/ui-store';
import { signInDone } from '../../lib/sign-in';
import { AIS, levelsNow, type AiId } from '../../lib/ai-levels';
import { startAi, stillOpen, terminalsHere } from '../../lib/terminals';
import { askConfirm } from '../../../../public/confirm.js';
import { ACCOUNTS, AUTO, aiOf, folderOf, nameOf, reportQuery, seatsOf, type Accounts, type Profile, type Seat, type Snap } from './data';

const toast = (text: string, bad = false) => useUi.getState().say(text, bad);
const refresh = () => queryClient.refetchQueries({ queryKey: ['state'] });
const snapNow = () => queryClient.getQueryData<Snap>(['state']);
const listNow = () => queryClient.getQueryData<Accounts>(ACCOUNTS);
const run = (job: () => Promise<unknown>) => void job().catch((error: Error) => toast(error.message, true));
export const setCounting = (on: boolean) => run(async () => {
  const show = (now: boolean) => queryClient.setQueryData(reportQuery.queryKey, old => old && { ...old, state: { ...old.state, on: now } });
  show(on);
  try { await api('/ai-usage', { method: 'POST', data: { on } }); await queryClient.invalidateQueries(reportQuery); }
  catch (error) { show(!on); throw error; }
});
const pause = () => new Promise(resolve => setTimeout(resolve, 3000));
export const serviceOf = (ai: AiId) => ({ claude: t('Claude'), codex: 'ChatGPT', gemini: t('Google'), openrouter: 'OpenRouter' })[ai];
export const toolOf = (ai: AiId) => ai === 'codex' ? 'the Codex CLI' : ai === 'gemini' ? 'the Antigravity CLI' : t('Claude Code');

// A sign-in without the desktop app runs unseen: the browser opens by itself, and these help when it does not.
export type HiddenSignIn = { state: string; url?: string; error?: string; codeAsked?: boolean; codeSent?: boolean; codeProblem?: string };

// Everything the page knows and can do. The calls and their words are those of the box it took the place of.
export function useDesk() {
  const snap = useSnapshot().data as Snap | undefined;
  const accounts = useQuery<Accounts>({ queryKey: ACCOUNTS, queryFn: () => api('/agents?quick=1'), enabled: false }).data;
  const auto = useQuery({ queryKey: AUTO, queryFn: () => api<{ on: boolean }>('/accounts/auto') }).data?.on ?? true;
  const [note, setNote] = useState<{ text: string; bad: boolean; again?: boolean } | null>(null), [waiting, setWaiting] = useState<AiId | ''>(''), [hidden, setHidden] = useState<HiddenSignIn | null>(null), [checking, setChecking] = useState(false), [failed, setFailed] = useState(false), [keyBusy, setKeyBusy] = useState(false);
  const open = useRef(true);
  const read = async (how: 'quick' | 'refresh') => {
    try {
      const found = await api<Accounts>(`/agents?${how}=1`, { timeout: 15000 }); queryClient.setQueryData(ACCOUNTS, found);
      if (open.current) setFailed(false);
      return found;
    } catch { if (open.current) setFailed(true); return null; }
  };
  // The list shows at once from a quick read; the sign-in check of every account (one command line run each, up to a minute) follows behind.
  // It can outlast the phone relay's 30 s: the desk answers within 12 s, and rows still checking (or a cut-off read) are read again.
  const check = async () => {
    setChecking(true);
    let found = await read('refresh') || await read('quick');
    for (let tries = 0; tries < 20 && open.current && found && Object.values(found).some(list => list?.profiles.some(item => item.checking)); tries++) { await pause(); found = await read('quick'); }
    if (open.current) setChecking(false);
  };
  useEffect(() => { open.current = true; void read('quick').then(() => { if (open.current) void check(); }); return () => { open.current = false; }; }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // again: the words ask for "Check again", so that button stands beside them.
  const say = (text: string, bad = false, again = false) => setNote({ text, bad, again });
  const first = aiOf(snap?.config?.provider);
  const startOn = (ai: AiId) => run(async () => { await api('/config', { method: 'PUT', data: { ...snapNow()?.config, provider: ai } }); await refresh(); toast(t`New agents and chats use ${nameOf(ai)}.`); });
  const take = (seat: Seat) => run(async () => { await api('/agents/profile', { method: 'POST', data: { provider: seat.ai, profile: seat.item.profile } }); await read('quick'); toast(t`Agents on ${nameOf(seat.ai)} now use this account from their next reply.`); void refresh(); });
  const signOut = ({ ai, item }: Seat) => run(async () => {
    if (!await askConfirm(ai === 'gemini' ? terminalsHere() ? t`Sign out of Antigravity? Its terminal opens: type /logout there and press Enter.` : t`Sign out of Antigravity?` : t`Sign out of this account? Agents on it move to another signed-in account, or wait until you sign in again.`, { ok: t('Sign out') })) return;
    if (ai === 'gemini' && terminalsHere()) { if (await startAi(ai, item.profile, 'out')) say(t('Type /logout in the terminal, then press Check again.'), false, true); return; }
    try { const done = await api<{ byHand?: string }>('/agents/signout', { method: 'POST', data: { provider: ai, profile: item.profile } }); say(done.byHand ? t`Antigravity signs out only by hand: start ${done.byHand} in a terminal, type /logout, then press Check again.` : t('Signed out.'), false, Boolean(done.byHand)); }
    catch (error) { const message = (error as Error).message, unsure = /could not confirm the sign-out/.test(message); say(unsure ? t('Rex Desk could not confirm the sign-out. Press Check again to see if this account is still signed in.') : message, true, unsure); }
    await read('refresh');
  });
  // Remove only takes the account off Rex Desk: nothing on the computer is deleted.
  const remove = ({ ai, item }: Seat) => run(async () => {
    const list = listNow()?.[ai], profile = item.profile;
    // A row that duplicates another account has no Sign out of its own, so the texts never point at one.
    const twin = Boolean(item.sameAs) || Boolean(list?.profiles.some(row => row.sameAs?.profile === profile)), signed = Boolean(item.loggedIn) && !item.sameAs;
    const question = [t`Remove this account from Rex Desk?`, [profile === list?.selected ? t`It is in use, so agents switch to the main account.` : '', t`Nothing on this computer is deleted: its folder, with its chats and sign-in, stays at ${profile}.`, signed ? t`To sign it out, press Sign out first.` : ''].filter(Boolean).join(' ')].join('\n\n');
    if (!await askConfirm(question, { ok: t('Remove') })) return;
    try {
      const done = await api<{ folder?: string }>('/agents/remove', { method: 'POST', data: { provider: ai, profile } });
      say(twin ? t`Removed from Rex Desk only. Nothing was deleted: its folder, with its chats and sign-in, stays at ${done.folder || profile}.` : t`Removed from Rex Desk only. Nothing was deleted: its folder, with its chats and sign-in, stays at ${done.folder || profile}. To sign out now, add this account again, then choose Sign out.`);
    } catch (error) { const message = (error as Error).message; say(/working on this account right now/.test(message) ? t('An agent is working on this account right now. Wait until it finishes, or stop it, then remove the account.') : message, true); }
    await read('refresh'); await refresh();
  });
  // Sign in (again), or make a new account with a name: done is read from the list, because only the AI's own tool knows who is signed in.
  const signIn = (ai: AiId, folder: string | null, newName = '') => run(async () => {
    const rowOf = (found: Accounts | null | undefined, profile?: string) => (found?.[ai]?.profiles || []).find(item => folderOf(item.profile) === folderOf(profile));
    const before = folder === null ? undefined : rowOf(listNow(), folder), twin = Boolean(before?.sameAs), wasIn = Boolean(before?.loggedIn), was = before?.account || '';
    const same = (item?: Profile) => t`This folder shows the same account as another row (${item?.sameAs?.account || item?.account || ''}). To add a different account, sign out of it in your browser (or pick the other email when it asks), then press Sign in again.`;
    setNote(null);
    try {
      const started = folder === null ? await api<{ installing?: boolean; restored?: boolean; profile?: string } | null>('/agents/add', { method: 'POST', data: { name: newName, provider: ai, terminal: terminalsHere() } }) : terminalsHere() ? null : await api<{ installing?: boolean; restored?: boolean; profile?: string } | null>('/agents/login', { method: 'POST', data: { profile: folder, provider: ai } });
      if (started?.restored) { say(t`This account was removed from Rex Desk before. Its earlier folder was found at ${started.profile}, so it is back.`); await read('refresh'); return; }
      const terminal = terminalsHere() ? await startAi(ai, folder ?? started?.profile ?? '') : '';
      if (terminalsHere() && !terminal) { await read('refresh'); return; }
      if (started?.installing) toast(t`${toolOf(ai)} is installed first. Then the browser opens.`);
      setWaiting(ai); await read('refresh');
      // Sign-in happens in the browser; look again every few seconds for up to three minutes, or ten while the tool installs or its terminal is open.
      let done = false, last: Accounts | null = null;
      for (let left = terminal || started?.installing ? 200 : 60; left > 0 && open.current && !done; left--) {
        await pause(); last = await read('refresh');
        // Its terminal has ended: one more look, and no more.
        if (terminal && !stillOpen(terminal)) left = Math.min(left, 2);
        const job = terminal ? null : await api<HiddenSignIn>(`/agents/login?provider=${ai}`).catch(() => null); if (open.current) setHidden(job);
        if (job?.state === 'failed') { say(t(job.error || 'The sign-in stopped.'), true); break; }
        const now = rowOf(last, folder ?? started?.profile);
        if (!now?.checking && signInDone({ now, wasIn, was })) { done = true; if (now?.sameAs) say(same(now), true); else toast(t('Signed in. You can pick this account now.')); }
      }
      // The wait ended with no change: the row still shows what it showed. The window may still be open; it is not stopped.
      if (!done && twin && open.current) say(same(rowOf(last, before?.profile) || before), true);
    } finally { if (open.current) { setWaiting(''); setHidden(null); } }
  });
  const sendCode = (code: string) => run(async () => { if (!waiting || !code) return; setHidden(await api<HiddenSignIn>('/agents/login/code', { method: 'POST', data: { provider: waiting, code } })); });
  const saveKey = async (value: string) => {
    if (!value) { toast(t('Paste your OpenRouter key first.'), true); return false; }
    setKeyBusy(true);
    try { await api('/agents/openrouter-key', { method: 'POST', data: { key: value } }); toast(t('OpenRouter key saved. It works.')); await read('refresh'); await refresh(); return true; }
    catch (error) { toast((error as Error).message, true); await read('refresh'); return false; }
    finally { if (open.current) setKeyBusy(false); }
  };
  const dropKey = () => run(async () => { if (!await askConfirm(t`Remove the OpenRouter key? Agents on OpenRouter stop working until a new one is added.`, { ok: t('Remove key') })) return; try { await api('/agents/openrouter-key', { method: 'DELETE' }); } catch (error) { toast((error as Error).message, true); } await read('refresh'); });
  const routerModel = (value: string) => run(async () => { const config = snapNow()?.config || {}; await api('/config', { method: 'PUT', data: { ...config, models: { ...config.models, openrouter: value } } }); await refresh(); toast(t('Model saved. Agents on OpenRouter use it from their next reply.')); });
  const setAuto = (on: boolean) => run(async () => { queryClient.setQueryData(AUTO, { on }); try { queryClient.setQueryData(AUTO, await api('/accounts/auto', { method: 'POST', data: { on } })); } catch (error) { queryClient.setQueryData(AUTO, { on: !on }); throw error; } });

  const seats = useMemo(() => seatsOf(accounts, snap), [accounts, snap]), levels = useMemo(() => levelsNow(snap, accounts), [accounts, snap]);
  const lost = AIS.find(ai => accounts?.[ai]?.savedMissing);
  return { snap, ready: Boolean(accounts), seats, levels, first, auto, note, setNote, waiting, hidden, sendCode, checking, failed, lost, keyBusy, check: () => { setFailed(false); void check(); }, startOn, take, signOut, remove, signIn, saveKey, dropKey, routerModel, setAuto };
}
export type Desk = ReturnType<typeof useDesk>;
