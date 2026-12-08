import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { t } from '../../lib/i18n';
import { api } from '../../lib/api';
import { queryClient } from '../../lib/query';
import { useUi } from '../../lib/ui-store';
import { askConfirm } from '../../../../public/confirm.js';

// An agent's own Telegram bot (the side panel's Connectors tab): connect it, link its owner, allow it in groups.
type Group = { id: string | number; title?: string };
type ReadBy = { kind?: string; name?: string };
type Bot = { connected: boolean; botUsername?: string; owner?: string; ownerLinked?: boolean; pairCode?: string; pending: Group[]; groups: Group[]; readBy?: ReadBy | null; why?: string };
const say = (text: string, bad = false) => useUi.getState().say(text, bad);
const readerName = (readBy: ReadBy) => readBy.kind === 'personal' ? t`your personal Telegram bot` : readBy.name ? t`${readBy.name}'s own bot` : t`another agent's own bot`;
// Saved token missing or unreadable here (broken or foreign seal): pasting the same bot's token fixes it.
// refused: Telegram turned the saved token down (it was revoked or made again in @BotFather).
const tokenWhy = (why?: string) => why === 'missing' ? t`This bot's token is no longer saved on this computer, so its messages don't reach this agent.`
  : why === 'refused' ? t`Telegram turned down this bot's token. It was probably revoked or made again in @BotFather, so its messages don't reach this agent.`
  : t`Rex Desk can't read this bot's saved token on this computer, so its messages don't reach this agent.`;
// A bot saved in two places is read by one only; disconnecting the other is the fix, and it takes over by itself.
const State = ({ readBy }: { readBy?: ReadBy | null }) => readBy ? <span className="cn-state"><span className="dot warn" />{t`Not reading`}</span> : <span className="cn-state"><span className="dot good" />{t`Connected`}</span>;

export function AgentBot({ agent }: { agent: { id: string; name: string } }) {
  const base = `/agents/${encodeURIComponent(agent.id)}/telegram`, key = ['agent-bot', agent.id];
  // Kept fresh while the tab is open: pairing and group requests arrive from Telegram, not from a click.
  const status = useQuery({ queryKey: key, queryFn: () => api<Bot>(base).catch(() => ({ connected: false, pending: [], groups: [] }) as Bot), refetchInterval: () => document.hidden ? false : 4000 });
  const [token, setToken] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const set = (bot: Bot) => queryClient.setQueryData(key, bot);
  const act = (job: () => Promise<void>) => { setBusy(true); void job().catch((failure: Error) => say(failure.message, true)).finally(() => setBusy(false)); };
  const send = (path: string, data: Record<string, unknown> = {}) => api<Bot>(`${base}/${path}`, { method: 'POST', data }).then(bot => { set(bot); });
  const bot = status.data;
  const about = <section className="aps-sec"><h3>{t`What this is`}</h3><p className="cn-note">{t`A connector gives ${agent.name} its own Telegram bot. People message the bot and ${agent.name} answers, like a chat in this app.`}</p>
    <ul className="cn-note cn-steps"><li>{t`Make a bot with @BotFather and paste its token.`}</li><li>{t`Send the pairing code to the bot to make yourself its owner. The owner chats with it privately.`}</li><li>{t`Allow the bot in groups. Members of an allowed group can mention the bot or reply to its messages.`}</li></ul></section>;
  if (!bot) return <div className="side-body aps"><p className="muted">{t`Loading…`}</p></div>;
  const head = <div className="cn-head"><b>Telegram</b>{bot.connected ? <State readBy={bot.readBy || (bot.why ? {} : null)} /> : null}</div>;
  const tokenBox = (extra: Record<string, string> = {}) => <input className="cn-input" type="password" autoComplete="off" spellCheck={false} placeholder="123456:ABC-..." value={token} onChange={event => { setToken(event.target.value); setError(''); }} {...extra} />;
  if (!bot.connected) return (
    <div className="side-body aps cn">{about}
      <section className="aps-sec">{head}<p className="cn-note">{t`Give ${agent.name} its own Telegram bot, so people can talk to it there. Make one with @BotFather and paste its token here.`}</p>
        {tokenBox({ 'aria-label': t`Bot token` })}
        <button type="button" className="btn small primary cn-wide" disabled={busy} aria-label={t`Connect agent bot`} onClick={() => { if (!token.trim()) { say(t('Paste the bot token first.'), true); return; } act(async () => { await send('connect', { botToken: token.trim() }); setToken(''); say(t('Bot connected.')); }); }}>{t`Connect bot`}</button></section></div>
  );
  const saveToken = () => { if (!token.trim()) { say(t('Paste the bot token first.'), true); return; } setBusy(true); void send('token', { botToken: token.trim() }).then(() => { setToken(''); setError(''); say(t('Token saved.')); }, (failure: Error) => setError(failure.message)).finally(() => setBusy(false)); };
  const groupRow = (group: Group, button: React.ReactNode) => <li key={String(group.id)} className="cn-row"><span className="cn-text"><b>{group.title || t('Group')}</b><small>{String(group.id)}</small></span>{button}</li>;
  return (
    <div className="side-body aps cn">{about}
      <section className="aps-sec">{head}
        {bot.why ? <><p className="cn-note">{tokenWhy(bot.why)} {t`Paste the token of @${bot.botUsername} from @BotFather. The owner and groups stay.`}</p>
          <label className="cn-label" htmlFor={`ab-token-${agent.id}`}>{t`Bot token`}</label>
          {tokenBox({ id: `ab-token-${agent.id}`, ...(error ? { 'aria-invalid': 'true', 'aria-describedby': `ab-error-${agent.id}` } : {}) })}
          {error ? <p className="cn-error" id={`ab-error-${agent.id}`} role="alert">{error}</p> : null}
          <button type="button" className="btn small primary cn-wide" disabled={busy} onClick={saveToken}>{t`Save token`}</button></>
          : bot.readBy ? <p className="cn-note">{t`This bot is also saved as ${readerName(bot.readBy)}, which reads its messages. Disconnect one of them; this one takes over by itself.`}</p> : null}
        <div className="aps-row"><span>{t`Bot`}</span><div>@{bot.botUsername}</div></div>
        {bot.ownerLinked ? <><div className="aps-row"><span>{t`Owner`}</span><div>{bot.owner || t('Linked')}</div></div><button type="button" className="btn small quiet cn-wide" onClick={() => act(() => send('code'))}>{t`Link another owner`}</button></>
          : <><p className="cn-note">{bot.pairCode ? t`Open @${bot.botUsername} in Telegram and send it this code to make you its owner:` : t`Make a new code, then send it to the bot in Telegram.`}</p>
            {bot.pairCode ? <p className="cn-code">{bot.pairCode}</p> : <button type="button" className="btn small cn-wide" onClick={() => act(() => send('code'))}>{t`Make a code`}</button>}</>}
        <button type="button" className="btn small quiet danger cn-wide" onClick={() => act(async () => { if (await askConfirm(t`Disconnect this bot?\n\nThe agent stops getting messages from it.`, { ok: t('Disconnect') })) await send('disconnect'); })}>{t`Disconnect`}</button></section>
      <section className="aps-sec"><h3>{t`Allow in groups`}</h3><p className="cn-note">{t`The bot works only in groups you allow. Mention or reply to it there, or link one allowed group in a room's Chat info for two-way text sync.`}</p>
        {bot.pending.length ? <ul className="cn-list">{bot.pending.map(group => groupRow(group, <button type="button" className="btn small" onClick={() => act(() => send('groups', { id: group.id, title: group.title || '' }))}>{t`Allow`}</button>))}</ul> : null}
        {bot.groups.length ? <ul className="cn-list">{bot.groups.map(group => groupRow(group, <button type="button" className="btn small quiet danger" onClick={() => act(() => send('groups/remove', { id: group.id }))}>{t`Remove`}</button>))}</ul> : bot.pending.length ? null : <p className="cn-note">{t`No groups yet.`}</p>}</section>
    </div>
  );
}
