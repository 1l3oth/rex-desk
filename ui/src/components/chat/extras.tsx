import { useState } from 'react';
import { t } from '../../lib/i18n';
import { api } from '../../lib/api';
import { queryClient, useSnapshot } from '../../lib/query';
import { useUi } from '../../lib/ui-store';
import type { Agent, Run, Snapshot } from '../../lib/types';
import { nav } from '../../classic/open';
import { showOverlay } from '../overlay';
import { Picker } from '../picker';

// Three parts of a chat: Continue in Claude app, Move to chat for a run no agent owns, and the card that asks which of two
// computers' chats to keep.
type ChatRun = Run & { inApp?: { error?: string; url?: string }; provider?: string; model?: string; remote?: boolean; cloudCopy?: boolean; roomAgent?: unknown; roomOf?: string; repositoryId?: string };
type Taker = Agent & { remote?: boolean; repositoryId?: string };
type Split = { runId: string; agentId: string; sides: { node: string; name: string; here?: boolean; messages: number; lastAt?: string; lastText?: string }[] };
const say = (text: string, bad = false) => useUi.getState().say(text, bad);
const refresh = () => queryClient.refetchQueries({ queryKey: ['state'] });
const run = (job: () => Promise<unknown>) => void job().catch((error: Error) => say(error.message, true));
const APP_ICON = <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="7" y="2.5" width="10" height="19" rx="2.5" /><path d="M11 18h2" /></svg>;

export function AppControl({ run: chat, live }: { run: ChatRun; live: boolean }) {
  const app = (on: boolean) => run(async () => { await api(`/runs/${chat.id}/app`, { method: 'POST', data: { on } }); say(on ? t('Opening this chat in the Claude app. Its link shows here in a few seconds.') : t('Closed in the Claude app. The chat carries on here.')); await refresh(); });
  if (chat.inApp) {
    if (chat.inApp.error) return <><button type="button" className="btn small" onClick={() => app(false)} title={chat.inApp.error}>{t`Could not open in Claude app. Close`}</button>{' '}</>;
    return <>{chat.inApp.url ? <a className="btn small app-link" href={chat.inApp.url} target="_blank" rel="noopener">{APP_ICON}{t('Open in Claude app')}</a> : <span className="btn small app-link" aria-busy="true">{APP_ICON}{t('Connecting…')}</span>}{' '}
      <button type="button" className="btn small" onClick={() => app(false)} title={t`Close it in the Claude app. The chat carries on here.`}>{t`Close in app`}</button>{' '}</>;
  }
  // A chat on a model on this computer runs outside Claude, so the Claude app cannot carry it on.
  if ((chat.provider || 'claude') !== 'claude' || String(chat.model || '').startsWith('local:') || chat.remote || chat.cloudCopy || live || chat.state === 'waiting') return null;
  return <><button type="button" className="btn small app-link" data-action="app-on" onClick={() => app(true)} title={t`Keep this chat open so you can chat with it from claude.ai/code or the Claude app on your phone`}>{APP_ICON}{t('Continue in Claude app')}</button>{' '}</>;
}

export function SplitCard({ run: chat }: { run: Run }) {
  const snap = useSnapshot().data as (Snapshot & { chatSplits?: Split[] }) | undefined;
  const split = (snap?.chatSplits || []).find(item => item.runId === chat.id); if (!split) return null;
  const when = (value?: string) => value ? new Date(value).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
  const keep = (node: string) => run(async () => { await api(`/specialists/${split.agentId}/chat-pick`, { method: 'POST', data: { node } }); say(t('Kept. Every computer now shows this chat.')); await refresh(); });
  return (
    <section className="split-card" role="alert"><h3>{t('This agent has two different chats')}</h3><p className="muted">{t('Your computers each kept their own chat with this agent. Pick the one to keep: every computer then shows that chat, and the other one is put away (not deleted).')}</p>
      <div className="split-sides">{split.sides.map(side => (
        <div key={side.node} className="split-side"><b>{side.name}{side.here ? <> <span className="muted">{t('(this computer)')}</span></> : null}</b>
          <span className="muted">{side.messages === 1 ? t`1 message` : t`${side.messages} messages`}{side.lastAt ? ` · ${t`last ${when(side.lastAt)}`}` : ''}</span>
          {side.lastText ? <q>{side.lastText}</q> : null}<button type="button" className="btn small primary" onClick={() => keep(side.node)}>{t`Keep this chat`}</button></div>
      ))}</div>
      {split.sides.length < 2 ? <p className="muted small">{t('Waiting for the other computer to add its side. It has to be on.')}</p> : null}
    </section>
  );
}

// The agents on the run's project that can take it as their personal chat; its own agent first.
export function chatTakers(snap: Snapshot | undefined, chat: ChatRun | undefined): Taker[] {
  const agents = ((snap?.specialists || []) as Taker[]).filter(agent => !agent.remote), owner = agents.find(agent => agent.id === chat?.specialistId);
  if (!chat || chat.roomAgent || chat.roomOf || agents.some(agent => agent.runId === chat.id)) return [];
  return agents.filter(agent => owner ? agent.projectSlug === owner.projectSlug : Boolean(chat.repositoryId) && agent.repositoryId === chat.repositoryId).sort((left, right) => Number(right.id === owner?.id) - Number(left.id === owner?.id));
}
function MoveDialog({ chat, takers, close }: { chat: ChatRun; takers: Taker[]; close: () => void }) {
  const [agentId, setAgentId] = useState(takers[0]?.id || '');
  const move = (event: React.FormEvent) => { event.preventDefault(); run(async () => { const agent = await api<{ name: string }>(`/specialists/${agentId}/take-run`, { method: 'POST', data: { runId: chat.id } }); close(); await refresh(); say(t`This run is now ${agent.name}'s chat.`); nav.open?.('run', chat.id); }); };
  return (
    <div className="dialog-back" onClick={event => { if (event.target === event.currentTarget) close(); }}>
      <form className="dialog" onSubmit={move}><h2>{t`Move to a personal chat`}</h2><p className="muted small">{t`The agent you pick gets this run as its chat: click it in the sidebar to see this work and keep talking. Its current chat stays under Earlier chats.`}</p>
        <label>{t`Agent`}<Picker id="move-agent" label={t`Agent`} value={agentId} onChange={setAgentId} items={takers.map(agent => ({ value: agent.id, label: agent.name }))} /></label>
        <div className="row"><button className="btn primary">{t`Move`}</button><button className="btn" type="button" onClick={close}>{t`Cancel`}</button></div></form>
    </div>
  );
}
export function MoveToChat({ run: chat }: { run: ChatRun }) {
  const snap = useSnapshot().data, takers = chatTakers(snap, chat);
  if (!takers.length) return null;
  return <><button type="button" className="btn small" onClick={() => showOverlay(close => <MoveDialog chat={chat} takers={takers} close={close} />)} title={t("Make this run an agent's personal chat: click the agent to see this work and keep talking")}>{t('Move to chat')}</button>{' '}</>;
}
