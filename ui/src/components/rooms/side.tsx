import { useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { askConfirm } from '../../../../public/confirm.js';
import { aiId, aiName, aiChoices, confirmAiSwitch } from '../../../../public/ai-names.js';
import { toolLine, changeHtml, terminalHtml } from '../../../../public/chat-activity.js';
import { subagentsFromEvents, subagentsPanel } from '../../../../public/chat-subagents.js';
import { chatWorktrees, worktreeSideHtml } from '../../../../public/chat-worktrees.js';
import { sideTabsHtml, saveSideTab, savedSideTab } from '../../../../public/chat-sidetabs.js';
import { collectShared, sharedTabsHtml, sharedCount } from '../../../../public/chat-media.js';
import { esc } from '../../../../public/html.js';
import { api } from '../../lib/api';
import { hhmm, type ChatEvent } from '../../lib/chat';
import { t } from '../../lib/i18n';
import type { Snapshot } from '../../lib/types';
import { useUi } from '../../lib/ui-store';
import { Av } from '../../classic/av';
import { Picker, type PickItem } from '../picker';
import { PinnedList, chatPinsOf } from '../chat/pins';
import { avatarHtml, ctx, refresh, runIdsOf, startedOn, type AnyRoom } from './classic';

// The group chat's side panel (public/chat-rooms.js roomSideHtml): Chat info, Activity, Team, Worktrees and Terminal.
/* eslint-disable @typescript-eslint/no-explicit-any */
const say = (text: string, bad = false) => useUi.getState().say(text, bad);
const HIDDEN_STEPS = ['desk_ask', 'desk_message', 'desk_elicit', 'desk_room_post'];
const TABS = ['info', 'activity', 'team', 'worktrees', 'terminal'];
const taskNumber = (task: any) => String(task.taskNumber || task.externalId || '');
const Raw = ({ html }: { html: string }) => <div style={{ display: 'contents' }} dangerouslySetInnerHTML={{ __html: html }} />;

type Props = { snap: Snapshot; room: AnyRoom; events: Map<string, ChatEvent[]>; close: () => void; onOpen: (kind: string, id: string) => void; onRemove: (id: string) => void; onAdd: (id: string) => void };

export function RoomSide({ snap, room, events, close, onOpen, onRemove, onAdd }: Props) {
  const [tab, setTab] = useState(() => { const saved = savedSideTab('room'); return TABS.includes(saved) ? saved : saved === 'subagents' ? 'team' : 'info'; });
  const owner = new Map<string, string>(); for (const member of room.members) for (const id of runIdsOf(snap, room, member)) owner.set(id, member.name);
  const subs: any[] = []; for (const [runId, who] of owner) subs.push(...subagentsFromEvents(events.get(runId) || [], { who, runId }));
  const trees = chatWorktrees(ctx.ui, { roomId: room.id });
  const busy = room.members.filter((member: any) => member.state === 'busy' || member.state === 'replying').length;
  const closeButton = `<button type="button" class="side-x" data-action="info-toggle" aria-label="${esc(t('Close the side panel'))}" title="${esc(t('Close'))}"><svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg></button>`;
  const tabs = sideTabsHtml(esc, { action: 'side-tab', current: tab, close: closeButton, tabs: [
    { id: 'info', label: t('Chat info'), group: 'about' },
    { id: 'activity', label: t('Activity'), count: busy, group: 'work' },
    { id: 'team', label: t('Team'), count: subs.length, group: 'work' },
    { id: 'worktrees', label: t('Worktrees'), count: trees.length, group: 'code' },
    { id: 'terminal', label: t('Terminal'), group: 'code' }] });
  const live = (item: any) => room.members.some((member: any) => member.name === item.who && ['busy', 'replying', 'waiting'].includes(member.state));
  const onClick = (event: React.MouseEvent) => {
    const target = event.target as Element;
    const action = target.closest<HTMLElement>('[data-action]');
    if (action?.dataset.action === 'side-tab') { setTab(saveSideTab('room', action.dataset.tab)); return; }
    if (action?.dataset.action === 'info-toggle') { close(); return; }
    const open = target.closest<HTMLElement>('[data-open]');
    if (open) { event.preventDefault(); onOpen(open.dataset.open!, open.dataset.id || ''); }
  };
  return (
    <div style={{ display: 'contents' }} onClick={onClick}>
      <Raw html={tabs} />
      {tab === 'info' ? <RoomInfo snap={snap} room={room} onOpen={onOpen} onRemove={onRemove} onAdd={onAdd} />
        : tab === 'activity' ? <Activity room={room} owner={owner} events={events} />
        : tab === 'team' ? <Raw html={subagentsPanel(subs, ctx, { live })} />
        : tab === 'worktrees' ? <Raw html={worktreeSideHtml(ctx, trees)} />
        : <Raw html={terminal(room, owner, events)} />}
    </div>
  );
}

function terminal(room: AnyRoom, owner: Map<string, string>, events: Map<string, ChatEvent[]>) {
  const entries: any[] = [];
  for (const [runId, who] of owner) {
    const list = events.get(runId) || [], results = new Map(list.filter(event => event.kind === 'agent-tool-result').map(event => [event.id, event]));
    for (const event of list) if (event.kind === 'agent-tool' && (event.tool === 'Bash' || event.tool === 'PowerShell') && event.id) entries.push({ id: event.id, tool: event.tool, input: event.input, output: results.get(event.id), at: event.createdAt, who });
  }
  entries.sort((left, right) => String(left.at).localeCompare(String(right.at)));
  return terminalHtml(entries, { esc, hhmm, who: (item: any) => `<span title="${esc(item.who)}">${avatarHtml(item.who, { size: 'xs' })}</span>` }).replace(/^<div class="side-head">[\s\S]*?<\/div>(?=<div class="tl-bar)/, '');
}

function Activity({ room, owner, events }: { room: AnyRoom; owner: Map<string, string>; events: Map<string, ChatEvent[]> }) {
  const rows: any[] = [];
  for (const [runId, who] of owner) {
    const list = events.get(runId) || [], results = new Map(list.filter(event => event.kind === 'agent-tool-result').map(event => [event.id, event]));
    for (const event of list) {
      if (event.kind === 'agent-tool' && !HIDDEN_STEPS.includes(String(event.tool))) rows.push({ at: event.createdAt, who, event, out: results.get(event.id) });
      else if (event.kind === 'agent-text') rows.push({ at: event.createdAt, who, said: event.text });
      else if (event.kind === 'turn-start') rows.push({ at: event.createdAt, who, note: 'started working' });
    }
  }
  rows.sort((left, right) => String(left.at).localeCompare(String(right.at)));
  const working = room.members.filter((member: any) => ['busy', 'replying', 'waiting'].includes(member.state));
  const row = (item: any, index: number) => {
    const head = <><Av name={item.who} size="xs" /><b>{item.who}</b><span className="atime">{hhmm(item.at)}</span></>;
    if (item.note) return <li key={index} className="arow">{head}<span className="atext muted">{item.note}</span></li>;
    if (item.said) return <li key={index} className="arow">{head}<span className="atext">replied: {String(item.said).replace(/\s+/g, ' ').slice(0, 140)}</span></li>;
    const shell = item.event.tool === 'Bash' || item.event.tool === 'PowerShell';
    const line = <span className="atext">{toolLine({ tool: item.event.tool, input: item.event.input, failed: item.event.failed, text: item.event.text })}</span>;
    if (item.event.change) return <li key={index} className="arow">{head}<Raw html={changeHtml(item.event.change, esc)} /></li>;
    if (!shell) return <li key={index} className={`arow ${item.event.failed ? 'bad' : ''}`}>{head}{line}</li>;
    const state = item.out ? (item.out.failed ? 'failed' : 'done') : 'running…';
    return <li key={index} className="arow">{head}<details className="aterm"><summary>{line}<span className={`tstate ${item.out ? (item.out.failed ? 'bad' : 'ok') : 'run'}`}>{state}</span></summary><pre className="tout">$ {String(item.event.input?.command || '')}{'\n'}{item.out?.text || ''}</pre></details></li>;
  };
  return (
    <div className="side-body ractivity" id="side-body">
      <h3>{t('Now')}</h3>
      {working.length ? <div className="anow">{working.map((member: any) => <div key={member.id} className="anow-row"><span className={`dot ${member.state === 'waiting' ? 'warn' : 'working'}`} /><b>{member.name}</b><span>{member.label}</span></div>)}</div> : <p className="muted small">{t('Nobody is working right now.')}</p>}
      <h3>{t('Recent')}</h3>
      {rows.length ? <ul className="alist">{rows.slice(-80).map(row)}</ul> : <p className="muted small">{t('Nothing yet. Mention an agent and its work shows here.')}</p>}
    </div>
  );
}

function RoomInfo({ snap, room, onOpen, onRemove, onAdd }: { snap: Snapshot; room: AnyRoom; onOpen: Props['onOpen']; onRemove: Props['onRemove']; onAdd: Props['onAdd'] }) {
  const go = useNavigate();
  const [shared, setShared] = useState('media');
  const [telegramDraft, setTelegramDraft] = useState<string | null>(null);
  const messages = ((snap.messages || []) as any[]).filter(message => message.roomId === room.id);
  const specialists = (snap.specialists || []) as any[];
  const link = room.telegramSync || null, linkState = room.telegramSyncState || null, saved = link ? `${link.agentId}|${link.groupId}` : '';
  const telegramValue = telegramDraft ?? saved;
  const choices: PickItem[] = (room.telegramOptions || []).map((item: any) => ({ value: `${item.agentId}|${item.groupId}`, label: `${item.agentName} - ${item.groupTitle}${item.botUsername ? ` (@${item.botUsername})` : ''}`, ...(item.usedBy ? { hint: t`Linked to ${item.usedBy}`, disabled: true } : {}) }));
  if (link && !choices.some(item => item.value === saved)) choices.unshift({ value: saved, label: `${link.groupTitle || link.groupId} (${t('Not available')})` });
  const pauseWhy = (reason: string) => ({
    member_removed: t('Sync paused: the bot agent is no longer in this room.'),
    bot_disconnected: t('Sync paused: the bot is disconnected.'),
    group_removed: t('Sync paused: this group is no longer allowed in the agent Connectors tab.'),
    bot_not_reading: t('Sync paused: this bot is not reading messages. Check its Connectors tab.'),
  } as Record<string, string>)[reason] || t('Sync paused: Telegram link is not available.');
  const mentioned = [...new Set(messages.flatMap(message => message.tasks || []))].map(id => ((snap.tasks || []) as any[]).find(task => task.id === id)).filter(Boolean);
  const free = [{ id: 'main', name: t('Rex Agent'), projectSlug: 'all projects', status: { label: t('Knows every project') } }, ...specialists].filter(agent => !room.members.some((member: any) => member.id === agent.id));
  const runs = new Set(runIdsOf(snap, room));
  const found = collectShared(messages.filter(message => message.from.type !== 'system').map(message => ({ from: message.from.type === 'human' ? t('You') : message.from.label, at: message.at, text: message.text })), (((snap as any).artifacts || []) as any[]).filter(item => runs.has(item.runId)));
  const chat = `room:${room.id}`, count: Record<string, number> = { ...sharedCount(found), pinned: chatPinsOf(snap as any, chat).length };

  const rename = async (name: string) => { if (name === room.name) return; try { await api(`/rooms/${room.id}`, { method: 'PUT', data: { name } }); } catch (error) { say((error as Error).message, true); } await refresh(); };
  const picture = async (file: File) => {
    try {
      const response = await fetch(`/api/rooms/${room.id}/image`, { method: 'POST', headers: { 'x-rex-desk': '1', 'Content-Type': file.type }, body: file }), body = await response.json();
      if (!response.ok) throw new Error(body.error ? t(body.error) : t('Upload failed.'));
      await refresh(); say(t('Room picture changed.'));
    } catch (error) { say((error as Error).message, true); }
  };
  const linkTelegram = async () => {
    const [agentId, groupId] = telegramValue.split('|');
    if (!agentId || !groupId) return say(t('Choose an allowed bot and group.'), true);
    try { await api(`/rooms/${room.id}/telegram`, { method: 'PUT', data: { agentId, groupId } }); setTelegramDraft(null); await refresh(); say(t('Telegram group linked.')); } catch (error) { say((error as Error).message, true); }
  };
  const unlinkTelegram = async () => { try { await api(`/rooms/${room.id}/telegram`, { method: 'DELETE' }); setTelegramDraft(null); await refresh(); say(t('Telegram group unlinked.')); } catch (error) { say((error as Error).message, true); } };
  const remove = async () => { if (!await askConfirm(t`Delete the room "${room.name}" and its messages? The agents and their own chats stay.`)) return; try { await api(`/rooms/${room.id}`, { method: 'DELETE' }); void go({ to: '/chat' }); } catch (error) { say((error as Error).message, true); } };

  return (
    <div className="side-body rinfo">
      <div className="rhero">
        <button type="button" className="ravatar" onClick={() => document.getElementById('room-image-input')?.click()} title={t('Change the picture')}><Av name={room.name} image={room.image} roomId={room.id} members={(room.members || []).map((member: any) => member.id || member)} at={room.imageAt || ''} size="xl" agents={specialists} /><span className="cam">{t('Change')}</span></button>
        <input type="file" id="room-image-input" accept="image/png,image/jpeg,image/webp,image/gif" hidden onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void picture(file); }} />
        <input key={room.name} className="rname" id="room-name" defaultValue={room.name} maxLength={80} aria-label={t('Meeting name')} spellCheck={false} onBlur={event => void rename(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); } }} />
        <p className="rsub">{room.members.length === 1 ? t`${room.members.length} agent · started ${startedOn(room.createdAt)}` : t`${room.members.length} agents · started ${startedOn(room.createdAt)}`}</p>
      </div>
      <h3>{t('Members')} <span>{room.members.length + 1}</span></h3>
      <ul className="rmembers">
        <li className="rperson me"><span className="rperson-main"><Av name={t('You')} size="sm" /><span className="rperson-text"><b>{t('You')}</b><small>{t('The person')}</small></span></span></li>
        {room.members.map((person: any) => (
          <li key={person.id} className="rperson">
            <button type="button" className="rperson-main" onClick={() => onOpen(person.runId ? 'run' : 'specialist', person.runId || person.id)} title={t`Open ${person.name}`}><span title={t`${person.name}'s card`}><Av name={person.name} agent={person.id === 'main' ? null : specialists.find(agent => agent.id === person.id) || null} size="sm" /></span><span className="rperson-text"><b>{person.name}</b><small>{person.project} · <span className={`st ${person.state}`}>{person.label}</span></small></span></button>
            <button type="button" className="btn small x" onClick={() => onRemove(person.id)} title={t('Remove from the room')} aria-label={t`Remove ${person.name}`}>×</button>
          </li>
        ))}
      </ul>
      {free.length ? <Picker id="room-add-pick" label={t('Add people')} value="" placeholder="+ Add people" searchable={free.length > 6} items={free.map(agent => ({ value: agent.id, label: agent.name, hint: `${agent.projectSlug} · ${agent.status?.label || t('Idle')}` }))} onChange={onAdd} /> : null}
      <h3>{t('Telegram room sync')}</h3>
      {!link ? null : linkState?.active === false ? <p className="rtelegram-status warn"><span className="dot warn" /><span>{pauseWhy(linkState.reason)}</span></p> : <p className="rtelegram-status"><span className="dot good" /><span>{t`Synced with ${link.groupTitle || link.groupId}`}</span></p>}
      {choices.length || link ? <ul className="rtelegram-notes">
        <li>{t('Text messages sync both ways with speaker names and reply links.')}</li>
        <li>{t('Photos, files, voice notes, stickers, and other media are not synced.')}</li>
        <li>{t('To receive every group text message (not only @mentions and replies), make the bot an admin or turn off Group Privacy in @BotFather.')}</li>
        <li>{t('Each allowed Telegram group can link to one room at a time.')}</li>
      </ul> : null}
      {choices.length ? <><label className="ra-field rtelegram-field"><span>{t('Allowed bot and group')}</span><Picker id="room-telegram-link" label={t('Allowed bot and group')} value={telegramValue} placeholder={t('Choose an allowed bot and group')} items={[{ value: '', label: t('Not linked') }, ...choices]} onChange={setTelegramDraft} /></label>
        <div className="rtelegram-actions"><button type="button" className="btn small primary" onClick={() => void linkTelegram()}>{t('Link Telegram group')}</button>{link ? <button type="button" className="btn small" onClick={() => void unlinkTelegram()}>{t('Unlink')}</button> : null}</div></>
        : <p className="muted small">{t('Add a Telegram bot to this room and allow its group in the agent Connectors tab first.')}</p>}
      <h3>{t('Media, files and links')}</h3>
      <div className="pshared">
        <div className="pseg">{[['media', t('Media')], ['files', t('Files')], ['links', t('Links')], ['pinned', t('Pinned')]].map(([key, label]) => <button key={key} type="button" className={`tab ${shared === key ? 'on' : ''}`} onClick={() => setShared(key)}>{label}{count[key] ? <span className="tcount quiet">{count[key]}</span> : null}</button>)}</div>
        <div className="shared">{shared === 'pinned' ? <PinnedList chat={chat} /> : <Raw html={sharedTabsHtml(ctx, found, shared, chat)} />}</div>
      </div>
      <h3>{t('Tasks in this chat')} <span>{mentioned.length}</span></h3>
      {mentioned.length ? <ul className="rtasks">{mentioned.map((task: any) => <li key={task.id}><button type="button" className="rtask" onClick={() => onOpen('task', task.id)}><span className="tnum">#{taskNumber(task)}</span><span>{task.titleEn || task.title}</span></button></li>)}</ul> : <p className="muted small">{t('None yet. Type # in the message box to mention a task.')}</p>}
      <div className="rdanger"><button type="button" className="btn danger small" onClick={() => void remove()}>{t('Delete this meeting room')}</button></div>
    </div>
  );
}

// Each member's AI and model, from the composer's "AI · Model" button (public/chat-rooms.js roomAgentsHtml).
const isLocal = (id?: string) => String(id || '').startsWith('local:');
const agentAi = (agent: any) => (aiId(agent.provider) === 'claude' && isLocal(agent.model) ? 'local' : aiId(agent.provider));
export function RoomAgents({ snap, room }: { snap: Snapshot; room: AnyRoom }) {
  const agents = room.members.map((member: any) => member.id === 'main' ? snap.mainAgent : (snap.specialists || []).find(item => item.id === member.id)).filter(Boolean) as any[];
  if (!agents.length) return <p className="muted">{t('No agents in this room yet.')}</p>;
  const ais: PickItem[] = [...aiChoices().map((item: any) => ({ value: item.id, label: item.label, hint: item.hint })), { value: 'local', label: t('Local AI'), hint: t('A model on this computer: free and private, no account needed') }];
  const all = (snap as any).choices || {};
  const save = async (agent: any, field: 'provider' | 'model', value: string) => {
    const local = value === 'local', was = agentAi(agent);
    if (field === 'provider' && was === value) return;
    const firstLocal = (all.providers?.claude || all).models?.find((model: any) => isLocal(model.id) && !model.disabled)?.id;
    if (field === 'provider' && local && !firstLocal) return say(t('Open Settings, Local AI, and press Set up: it installs Ollama and a starter model.'), true);
    if (field === 'provider' && aiId(agent.provider) !== (local ? 'claude' : value) && !await confirmAiSwitch(agent.name, local ? 'claude' : value)) return;
    try {
      await api(`/specialists/${agent.id}`, { method: 'PUT', data: field !== 'provider' ? { model: value } : local ? { provider: 'claude', model: firstLocal } : was === 'local' ? { provider: value, model: '' } : { provider: value } });
      say(field === 'provider' ? t`${agent.name} now runs on ${local ? t('Local AI') : aiName(value)}.` : t`${agent.name}'s model saved.`);
      await refresh();
    } catch (error) { say((error as Error).message, true); }
  };
  return (
    <div className="room-agents">
      {agents.map(agent => {
        const ai = agentAi(agent), choices = all.providers?.[ai === 'local' ? 'claude' : ai] || all;
        const listed = (ai === 'claude' || ai === 'local' ? (choices.models || []).filter((model: any) => isLocal(model.id) === (ai === 'local')) : choices.models || []) as any[];
        const models: PickItem[] = [...(ai === 'local' ? [] : [{ value: '', label: t('Default'), hint: t('The model set in Settings') }]), ...listed.map(model => ({ value: model.id, label: model.label, hint: model.hint, disabled: model.disabled }))];
        const seat = room.members.find((member: any) => member.id === agent.id) || {};
        return (
          <section key={agent.id} className="ag-sec room-agent" data-agent={agent.id}>
            <div className="rperson-main ra-head"><Av name={agent.name} agent={agent.id === 'main' ? null : agent} size="sm" /><span className="rperson-text"><b>{agent.name}</b><small>{seat.project || ''}{seat.label ? <> · <span className={`st ${seat.state}`}>{seat.label}</span></> : null}</small></span></div>
            <label className="room-agent-row"><span>AI</span><Picker id={`ra-provider-${agent.id}`} label="AI" value={ai} items={ais} compact onChange={value => void save(agent, 'provider', value)} /></label>
            <label className="room-agent-row"><span>{t('Model')}</span><Picker id={`ra-model-${agent.id}`} label={t('Model')} value={agent.model || ''} items={models} compact onChange={value => void save(agent, 'model', value)} /></label>
          </section>
        );
      })}
      <p className="muted">{t('Changes save at once and hold for this agent everywhere. A new AI starts fresh with a summary of the chat so far.')}</p>
    </div>
  );
}
