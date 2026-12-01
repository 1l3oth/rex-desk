import { askConfirm } from './confirm.js';
import { cloneTagHtml } from './chat-shadow.js';
import { t, locale } from './i18n.js';
import { aiId, aiName, aiChoices, confirmAiSwitch } from './ai-names.js';
import { rexCore } from '/rex-core.js';
import { chatWorktrees, worktreeSideHtml } from '/chat-worktrees.js';
import { subagentsFromEvents, subagentsPanel } from '/chat-subagents.js';
import { sideTabsHtml, saveSideTab } from '/chat-sidetabs.js';
import { speakButton } from '/chat-speak.js';
import { pickerHtml } from '/chat-pick.js';
import { collectShared, sharedTabsHtml, sharedCount, attachedFiles } from '/chat-media.js';
import { chatPins } from '/chat-pins.js';
import { toolLine, changeHtml, terminalHtml } from '/chat-activity.js';
import { AVATARS } from '/avatars.js';
import { taskTrack } from '/chat-playbook.js';
import { tasksView, viewSwitch, chipsHtml, lanesHtml, treeHtml, piecesHtml, lineBoxHtml, laneMove } from '/chat-lanes.js';
// Rooms (group chats with agents) and Tasks. Both are their own screens, apart from the main agent.
const WORKING = ['starting', 'running', 'queued', 'verifying'];
// A round picture: the room's own image, or its initials on a colour taken from its name.
const hashOf = text => [...String(text)].reduce((value, char) => (value * 31 + char.charCodeAt(0)) >>> 0, 7) % 8;
// An agent's picture: the one it was given ("a:<number>" from public/avatars.js) or one the person uploaded. An agent with none
// yet (made on another computer) gets one from its id, so it never shows as letters.
const pictures = new Map();
const spread = text => [...String(text)].reduce((value, char) => (value * 31 + char.charCodeAt(0)) >>> 0, 7);
export function agentPicture(agent) {
  const value = String(agent?.avatar || '');
  if (value.startsWith('data:image/')) return value;
  const number = Number(/^a:(\d+)$/.exec(value)?.[1] ?? spread(agent?.id || agent?.name || '') % AVATARS.length) % AVATARS.length;
  if (!pictures.has(number)) pictures.set(number, `data:image/svg+xml;charset=utf-8,${encodeURIComponent(AVATARS[number])}`);
  return pictures.get(number);
}
// Rex Agent's picture is Rex Desk's own mark.
const REX_MARK = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="#3a72e8"/><g fill="#fff"><rect x="16" y="16" width="14" height="14" rx="3"/><rect x="34" y="16" width="14" height="14" rx="3"/><rect x="16" y="34" width="14" height="14" rx="3"/><rect x="34" y="34" width="14" height="14" rx="3" opacity=".47"/></g></svg>');
export function avatarHtml(ctx, { name, image = '', id = '', at = '', size = '', agent = null, members = null, plain = false }) {
  const { esc, initials, ui } = ctx;
  // Whoever this is gets their own picture wherever it shows (group chat messages, cards, lists): an agent its avatar,
  // the person their profile photo, Rex Agent the Rex Desk mark. Letters only for someone with no picture at all.
  if (!plain && !agent && !image && !members) {
    if (name === 'Rex Agent') return rexCore(size, (ui?.snap?.specialists || []).filter(item => item.kind !== 'main').length);
    if ((name === 'You' || (ui?.profile?.name && name === ui.profile.name)) && ui?.profile?.photo) return `<span class="av ${size}"><img src="/api/profile/photo?v=${encodeURIComponent(ui.profile.photo.updatedAt || '')}" alt=""></span>`;
    agent = (ui?.snap?.specialists || []).find(item => item.name === name) || null;
  }
  // A group chat without its own picture shows two of its members together, the way messengers show a group.
  if (members && !image) {
    const faces = members.map(member => member === 'main' ? REX_MARK : (ui?.snap?.specialists || []).find(item => item.id === member)).filter(Boolean).slice(0, 2).map(face => typeof face === 'string' ? face : agentPicture(face));
    if (faces.length === 2) return `<span class="av av-pair ${size}" aria-hidden="true"><img src="${esc(faces[0])}" alt=""><img src="${esc(faces[1])}" alt=""></span>`;
    if (faces.length === 1) return `<span class="av av-agent ${size}"><img src="${esc(faces[0])}" alt=""></span>`;
  }
  if (agent) return `<span class="av av-agent ${size}"><img src="${esc(agentPicture(agent))}" alt=""></span>`;
  return image ? `<span class="av ${size}"><img src="/api/rooms/${esc(id)}/image?v=${encodeURIComponent(at)}" alt=""></span>` : `<span class="av av${hashOf(name)} ${size}">${esc(initials(name))}</span>`;
}
export const nameHash = text => [...String(text)].reduce((value, char) => (value * 31 + char.charCodeAt(0)) >>> 0, 7) % 8;
const taskNumber = task => String(task.taskNumber || task.externalId || '');
export const taskName = task => task.titleEn || task.title;
const dotFor = state => ({ busy: 'working', replying: 'working', waiting: 'warn', idle: 'good', offline: 'off' })[state] || '';

// ---------- rooms ----------
export function roomStage(ctx) {
  const { ui, esc, bubble, note, typing, markdown, hhmm } = ctx, room = ui.snap.rooms.find(item => item.id === ui.view.id);
  // The chat on screen, for the Pin button over pictures, files and links in its messages.
  ui.pinChat = room ? `room:${room.id}` : null;
  if (!room) return { title: t('Meeting room'), meta: '', feed: `<div class="empty"><h2>${t`That meeting room is gone.`}</h2></div>` };
  const handles = room.members.map(member => member.handle).filter(Boolean), tasks = Object.fromEntries((ui.snap.tasks || []).map(task => [taskNumber(task), taskName(task)]));
  // Older messages loaded on demand ("Show in chat" of an old pin) join the newest ones the snapshot carries.
  const messages = [...new Map([...(ui.roomHistory?.[room.id] || []), ...(ui.snap.messages || []).filter(message => message.roomId === room.id)].map(message => [message.id, message])).values()].sort((left, right) => left.seq - right.seq);
  const names = new Map(room.members.map(member => [member.id, member.name]));
  // Like a group chat: an agent's message has its picture and its name in its own colour; messages in a row from the same sender share one header.
  let previous = null;
  const byId = new Map(messages.map(message => [message.id, message]));
  const snippet = text => { const plain = String(text || '').replace(/\s+/g, ' ').trim(); return plain.length > 90 ? `${plain.slice(0, 90)}…` : plain; };
  const quote = message => { const parent = message.replyTo && byId.get(message.replyTo); if (!parent) return ''; const who = parent.from.type === 'human' ? t('You') : parent.from.type === 'telegram' ? `${parent.from.label} (${t('Telegram')})` : parent.from.label; return `<button type="button" class="rquote" data-jump="${esc(parent.id)}" title="${t`Show the message this answers`}"><svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M6 4L2 8l4 4M2 8h8a4 4 0 0 1 4 4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg><b>${esc(who)}</b> ${esc(snippet(parent.text))}</button>`; };
  const render = message => {
    if (message.from.type === 'system') { previous = null; return note(esc(message.text)); }
    const to = message.from.type === 'human' && message.to.some(id => id !== 'you') ? message.to.filter(id => id !== 'you').map(id => names.get(id)).filter(Boolean) : [];
    const shown = message.from.type === 'human' ? String(message.text).replace(/\s*\(Sent by voice: [^)]*\)\s*$/, '') : message.text;
    const attached = attachedFiles(shown, esc), html = attached.top + markdown(attached.text, { mentions: ['you', ...handles], tasks }) + attached.html + (to.length ? `<div class="to">to ${esc(to.join(', '))}</div>` : '') + (message.tokens ? `<div class="tok" title="${t`Tokens this reply used`}">${esc(ctx.tokenText(message.tokens))}</div>` : '');
    const same = previous && previous.from.type === message.from.type && previous.from.id === message.from.id && previous.from.label === message.from.label && Date.parse(message.at) - Date.parse(previous.at) < 5 * 60000; previous = message;
    if (message.from.type === 'human') return bubble({ mine: true, name: t('You'), time: hhmm(message.at), voice: shown !== message.text, html: quote(message) + html }).replace('<div class="msg mine', `<div data-msg="${esc(message.id)}" class="msg mine`);
    const fromTelegram = message.from.type === 'telegram';
    const av = same ? '' : (fromTelegram ? avatarHtml(ctx, { name: message.from.label, size: 'sm', plain: true }) : ctx.avatar({ name: message.from.label, size: 'sm' }));
    return `<div class="msg rmsg ${same ? 'cont' : ''}" data-msg="${esc(message.id)}"><div class="ravcol"${message.from.type === 'agent' ? ` data-agent-card="${esc(message.from.id)}" title="${t`${esc(message.from.label)}'s card`}"` : ''}>${av}</div><div class="bubble"><div class="who rwho"><strong class="nc${nameHash(message.from.label)}"${message.from.type === 'agent' ? ` data-agent-card="${esc(message.from.id)}"` : ''}>${esc(message.from.label)}</strong>${fromTelegram ? `<span class="rtg-tag">${t`Telegram`}</span>` : ''}<span>${esc(hhmm(message.at))}</span>${message.from.type === 'human' ? `<button type="button" class="rreply rdel" data-msg-delete="${esc(message.id)}" title="${t`Unsend`}" aria-label="${t`Unsend this message`}"><svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.7 8.5h5.6l.7-8.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg></button>` : ''}${message.from.type === 'agent' ? speakButton('rreply') : ''}<button type="button" class="rreply" data-reply="${esc(message.id)}" title="${t`Reply to ${esc(message.from.label)}`}" aria-label="${t`Reply to ${esc(message.from.label)}`}"><svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M6 4L2 8l4 4M2 8h8a4 4 0 0 1 4 4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>${t`Reply`}</button></div>${quote(message)}<div class="md">${html}</div></div></div>`;
  };
  const empty = `<div class="empty"><h2>${esc(room.name)}</h2><p>${t`Mention an agent with @ to talk to it, and a task with #. Agents answer only when they are mentioned, and each one reads this room before it answers.`}</p></div>`;
  // One typing line for everyone answering in the room, like a messenger; work on a task shows in the Activity tab instead.
  const replying = room.members.filter(member => member.state === 'replying').map(member => member.name);
  const doing = replying.length ? typing(replying[0], replying.length === 1 ? t`${replying[0]} is replying…` : replying.length === 2 ? t`${replying[0]} and ${replying[1]} are replying…` : t`${replying[0]} and ${replying.length - 1} others are replying…`) : '';
  // Anyone working in the room can be stopped from here; a message sent while they work reaches them between steps.
  const working = room.members.filter(member => ['replying', 'busy'].includes(member.state) && member.runId);
  const stopBar = working.length ? `<div class="rstop">${working.map(member => `<button type="button" class="btn small danger" data-action="room-stop" data-run="${esc(member.runId)}" title="${t`Stop ${esc(member.name)} now`}">${t`Stop ${esc(member.name)}`}</button>`).join('')}<span class="muted small">${t`Or just write: they read new messages between steps.`}</span></div>` : '';
  const free = [{ id: 'main', name: t('Rex Agent'), projectSlug: 'all projects', status: { label: t('Knows every project') } }, ...(ui.snap.specialists || [])].filter(agent => !room.members.some(member => member.id === agent.id));
  const chip = member => `<span class="chip member ${esc(member.state)}"><button class="member-open" data-open="${member.runId ? 'run' : 'specialist'}" data-id="${esc(member.runId || member.id)}" title="${t`Open ${esc(member.name)}`}"><span class="dot ${dotFor(member.state)}"></span><strong>${esc(member.name)}</strong><span class="mlabel">${esc(member.label)}</span></button><button class="btn small x" data-action="room-remove" data-id="${esc(member.id)}" title="${t`Remove from the room`}">×</button></span>`;
  const awayBanner = room.away?.on ? `<div class="away-banner"><span class="dot working"></span><span><b>${t`Away mode`}</b> · ${t`${[room.away.goal ? t`The agents keep working on ${esc(room.away.goal)}` : t('The agents keep working'), room.away.every === 'auto' ? t`next check-in in about ${room.away.nextMinutes || 30} min (auto)` : t`check-in every ${room.away.every} min`, room.away.until ? t`until ${esc(new Date(room.away.until).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' }))}` : t('until you are back')].join(' · ')}. Write here to end it.`}</span></div>` : '';
  const hostName = room.host === 'you' ? t('you') : room.host ? (room.members.find(member => member.id === room.host)?.name || '') : '';
  const tgMeta = room.telegramSync ? (room.telegramSyncState?.active === false ? t('Telegram paused') : t`Telegram: ${room.telegramSync.groupTitle || room.telegramSync.groupId}`) : '';
  const meetMeta = [hostName ? t`Called by ${hostName}` : '', room.topic || '', t`${room.members.length} agents`, tgMeta].filter(Boolean).join(' · ');
  const endedBanner = room.endedAt ? `<div class="away-banner ended"><span class="dot"></span><span><b>${t`Meeting ended`}</b>${room.summary ? ` · ${esc(room.summary)}` : ''} · ${t`Write here to open it again.`}</span></div>` : '';
  const endButton = room.endedAt ? '' : `<button class="btn small" data-action="room-end" title="${t`End the meeting. The room and its history stay.`}">${t`End meeting`}</button> `;
  return { title: room.name, meta: meetMeta, feedClass: 'room', banner: endedBanner + awayBanner,
    composer: { placeholder: t('Message the meeting (Rex Agent answers unless you @mention someone)…'), mentions: handles, noPickers: true, foot: `<span class="agents-pop-host"><button type="button" class="btn small agents-btn" data-action="agents-pop" aria-haspopup="true" title="${t`Each agent's AI and model`}">${t`AI · Model`} <span aria-hidden="true">▴</span></button><div class="agents-pop" id="agents-pop" role="dialog" aria-label="${t`Agents`}" ${ui.agentsPop ? '' : 'hidden'}>${ui.agentsPop ? roomAgentsHtml(ctx, room) : ''}</div></span>` },
    side: ui.infoOpen === false ? '' : roomSideHtml(ctx, room), sideClass: 'info',
    actions: `${endButton}${room.away?.on ? `<button class="btn small away-on" data-action="away-stop">${t`Away mode on · Stop`}</button>` : `<button class="btn small" data-action="away-start" title="${t`Let the agents keep working while you are away`}">${t`Away mode`}</button>`} ${ui.infoOpen === false ? `<button class="btn small" data-action="info-toggle">${t`Info`}</button>` : ''}`,
    members: ui.infoOpen !== false ? '' : `<div class="members">${room.members.map(chip).join('')}${free.length ? pickerHtml(ctx, { id: 'room-add-pick', label: t('Add an agent to this meeting'), placeholder: '+ Add agent', searchable: free.length > 6, action: 'room-add', items: free.map(agent => ({ value: agent.id, label: agent.name, hint: `${agent.projectSlug} · ${agent.status?.label || t('Idle')}` })) }) : ''}</div>`,
    feed: `${messages.length ? messages.map(render).join('') : empty}${asks(ctx, room)}${doing}${stopBar}` };
}

// Questions and approvals from the members' sessions in this room show in the room, from the agent who asked.
function asks(ctx, room) {
  const owner = new Map();
  for (const member of room.members) for (const id of roomRunIds(ctx.ui, { id: room.id, members: [member] })) owner.set(id, member.name);
  return ctx.pending().filter(item => owner.has(item.runId)).map(item => `<div class="msg rmsg"><div class="ravcol">${ctx.avatar({ name: owner.get(item.runId), size: 'sm' })}</div>${ctx.decisionCard(item)}</div>`).join('');
}
// The room's info on the right, like a messenger: picture, name, who is in it and what they are doing, and the tasks talked about.
// The sessions whose work shows in a room's Activity tab: each member's room session, and the task run of a member who is busy on one.
export function roomRunIds(ui, room) {
  const ids = [];
  for (const member of room.members) {
    const agent = member.id === 'main' ? null : (ui.snap.specialists || []).find(item => item.id === member.id);
    const roomRun = member.id === 'main' ? (ui.snap.runs || []).find(run => run.roomAgent === 'main' && run.roomOf === room.id)?.id : agent?.roomRuns?.[room.id];
    if (roomRun) ids.push(roomRun);
    if (member.state === 'busy' && member.runId) ids.push(member.runId);
  }
  return [...new Set(ids)];
}
// The terminal of a group chat: every command any member ran, one line each, starting with the face of who ran it.
function roomTerminalHtml(ctx, room) {
  const { ui, esc, hhmm } = ctx, entries = [];
  for (const member of room.members) for (const runId of roomRunIds(ui, { id: room.id, members: [member] })) {
    const events = ui.events.get(runId) || [], results = new Map(events.filter(event => event.kind === 'agent-tool-result').map(event => [event.id, event]));
    for (const event of events) if (event.kind === 'agent-tool' && (event.tool === 'Bash' || event.tool === 'PowerShell') && event.id) entries.push({ id: event.id, tool: event.tool, input: event.input, output: results.get(event.id), at: event.createdAt, who: member.name });
  }
  entries.sort((left, right) => String(left.at).localeCompare(String(right.at)));
  return terminalHtml(entries, { esc, hhmm, who: item => `<span title="${esc(item.who)}">${avatarHtml(ctx, { name: item.who, size: 'xs' })}</span>` }).replace(/^<div class="side-head">[\s\S]*?<\/div>(?=<div class="tl-bar)/, '');
}
// Every sub-agent the members of this room started, from the events of their runs.
function roomSubagents(ctx, room) {
  const subs = [];
  for (const member of room.members) for (const runId of roomRunIds(ctx.ui, { id: room.id, members: [member] })) subs.push(...subagentsFromEvents(ctx.ui.events.get(runId) || [], { who: member.name, runId }));
  return subs;
}
const HIDDEN_STEPS = ['desk_ask', 'desk_message', 'desk_elicit', 'desk_room_post'];
// What everyone in the room is doing, newest at the bottom: their steps, the commands they ran (with output), and when they replied.
function activityHtml(ctx, room) {
  const { ui, esc, hhmm } = ctx, names = new Map(room.members.map(member => [member.id, member.name])), owner = new Map();
  for (const member of room.members) for (const id of roomRunIds(ui, { id: room.id, members: [member] })) owner.set(id, member.name);
  const rows = [];
  for (const [runId, who] of owner) {
    const events = ui.events.get(runId) || [], results = new Map(events.filter(event => event.kind === 'agent-tool-result').map(event => [event.id, event]));
    for (const event of events) {
      if (event.kind === 'agent-tool' && !HIDDEN_STEPS.includes(event.tool)) rows.push({ at: event.createdAt, who, event, out: results.get(event.id) });
      else if (event.kind === 'agent-text') rows.push({ at: event.createdAt, who, said: event.text });
      else if (event.kind === 'turn-start') rows.push({ at: event.createdAt, who, note: 'started working' });
    }
  }
  rows.sort((left, right) => String(left.at).localeCompare(String(right.at)));
  const working = room.members.filter(member => member.state === 'busy' || member.state === 'replying' || member.state === 'waiting');
  const now = working.length ? `<div class="anow">${working.map(member => `<div class="anow-row"><span class="dot ${member.state === 'waiting' ? 'warn' : 'working'}"></span><b>${esc(member.name)}</b><span>${esc(member.label)}</span></div>`).join('')}</div>` : `<p class="muted small">${t`Nobody is working right now.`}</p>`;
  const row = item => {
    const head = `${ctx.avatar({ name: item.who, size: 'xs' })}<b>${esc(item.who)}</b><span class="atime">${esc(hhmm(item.at))}</span>`;
    if (item.note) return `<li class="arow">${head}<span class="atext muted">${esc(item.note)}</span></li>`;
    if (item.said) return `<li class="arow">${head}<span class="atext">replied: ${esc(String(item.said).replace(/\s+/g, ' ').slice(0, 140))}</span></li>`;
    const shell = item.event.tool === 'Bash' || item.event.tool === 'PowerShell';
    const line = `<span class="atext">${esc(toolLine({ tool: item.event.tool, input: item.event.input, failed: item.event.failed, text: item.event.text }))}</span>`;
    if (item.event.change) return `<li class="arow">${head}${changeHtml(item.event.change, esc)}</li>`;
    if (!shell) return `<li class="arow ${item.event.failed ? 'bad' : ''}">${head}${line}</li>`;
    const state = item.out ? (item.out.failed ? 'failed' : 'done') : 'running…';
    return `<li class="arow">${head}<details class="aterm"><summary>${line}<span class="tstate ${item.out ? (item.out.failed ? 'bad' : 'ok') : 'run'}">${state}</span></summary><pre class="tout">$ ${esc(item.event.input?.command || '')}\n${esc(item.out?.text || '')}</pre></details></li>`;
  };
  return `<div class="side-body ractivity" id="side-body"><h3>${t`Now`}</h3>${now}<h3>${t`Recent`}</h3>${rows.length ? `<ul class="alist">${rows.slice(-80).map(row).join('')}</ul>` : `<p class="muted small">${t`Nothing yet. Mention an agent and its work shows here.`}</p>`}</div>`;
}
// The right side of a room: Activity and Chat info, as tabs.
// Two tabs, like a messenger's chat info: Chat info (members, and the media, files and links shared here) and Activity (what the agents are doing).
function roomSideHtml(ctx, room) {
  const trees = chatWorktrees(ctx.ui, { roomId: room.id }), subs = roomSubagents(ctx, room);
  const tab = ['activity', 'worktrees', 'team', 'terminal'].includes(ctx.ui.sideTab) ? ctx.ui.sideTab : ctx.ui.sideTab === 'subagents' ? 'team' : 'info', busy = room.members.filter(member => member.state === 'busy' || member.state === 'replying').length;
  const close = `<button type="button" class="side-x" data-action="info-toggle" aria-label="${t`Close the side panel`}" title="${t`Close`}"><svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg></button>`;
  const tabs = sideTabsHtml(ctx.esc, { action: 'side-tab', current: tab, close, tabs: [
    { id: 'info', label: t('Chat info'), group: 'about' },
    { id: 'activity', label: t('Activity'), count: busy, group: 'work' },
    { id: 'team', label: t('Team'), count: subs.length, group: 'work' },
    { id: 'worktrees', label: t('Worktrees'), count: trees.length, group: 'code' },
    { id: 'terminal', label: t('Terminal'), group: 'code' }] });
  return `${tabs}${tab === 'info' ? roomInfoHtml(ctx, room) : tab === 'worktrees' ? worktreeSideHtml(ctx, trees) : tab === 'team' ? subagentsPanel(subs, ctx, { live: item => room.members.some(member => member.name === item.who && ['busy', 'replying', 'waiting'].includes(member.state)) }) : tab === 'terminal' ? roomTerminalHtml(ctx, room) : activityHtml(ctx, room)}`;
}
// The Agents tab: each member's AI and model, changed right here. Saved at once on the agent itself, so it holds in every chat.
const AIS = aiChoices().map(item => ({ value: item.id, label: item.label, hint: item.hint }));
function roomAgentsHtml(ctx, room) {
  const { esc, ui } = ctx, agents = room.members.map(member => member.id === 'main' ? ui.snap.mainAgent : (ui.snap.specialists || []).find(item => item.id === member.id)).filter(Boolean);
  if (!agents.length) return `<p class="muted">${t`No agents in this room yet.`}</p>`;
  return `<div class="room-agents">${agents.map(agent => {
    const ai = aiId(agent.provider), choices = ui.snap.choices?.providers?.[ai] || ui.snap.choices || {};
    const models = [{ value: '', label: t('Default'), hint: t('The model set in Settings') }, ...(choices.models || []).map(model => ({ value: model.id, label: model.label, hint: model.hint, disabled: model.disabled }))];
    const seat = room.members.find(member => member.id === agent.id) || {};
    return `<section class="ag-sec room-agent" data-agent="${esc(agent.id)}"><div class="rperson-main ra-head">${avatarHtml(ctx, { name: agent.name, agent: agent.id === 'main' ? null : agent, size: 'sm' })}<span class="rperson-text"><b>${esc(agent.name)}</b><small>${esc(seat.project || '')}${seat.label ? ` · <span class="st ${esc(seat.state)}">${esc(seat.label)}</span>` : ''}</small></span></div>
      <label class="room-agent-row"><span>AI</span>${pickerHtml(ctx, { id: `ra-provider-${agent.id}`, label: 'AI', value: ai, items: AIS, compact: true })}</label>
      <label class="room-agent-row"><span>${t`Model`}</span>${pickerHtml(ctx, { id: `ra-model-${agent.id}`, label: t('Model'), value: agent.model || '', items: models, compact: true })}</label></section>`;
  }).join('')}<p class="muted">${t`Changes save at once and hold for this agent everywhere. A new AI starts fresh with a summary of the chat so far.`}</p></div>`;
}
function roomSharedHtml(ctx, room) {
  const messages = (ctx.ui.snap.messages || []).filter(message => message.roomId === room.id && message.from.type !== 'system'), runs = new Set(roomRunIds(ctx.ui, room));
  const shared = collectShared(messages.map(message => ({ from: message.from.type === 'human' ? t('You') : message.from.label, at: message.at, text: message.text })), (ctx.ui.snap.artifacts || []).filter(item => runs.has(item.runId)));
  const part = ['media', 'files', 'links', 'pinned'].includes(ctx.ui.roomShared) ? ctx.ui.roomShared : 'media', chat = `room:${room.id}`;
  return `<h3>${t`Media, files and links`}</h3><div class="pshared"><div class="pseg">${sharedTabButtons(shared, part, 'room-shared', chatPins(ctx.ui, chat).length)}</div><div class="shared">${sharedTabsHtml(ctx, shared, part, chat)}</div></div>`;
}
function roomInfoHtml(ctx, room) {
  const { ui, esc } = ctx, messages = (ui.snap.messages || []).filter(message => message.roomId === room.id);
  const telegramOptions = room.telegramOptions || [], telegramLink = room.telegramSync || null, telegramState = room.telegramSyncState || null;
  const savedTelegramValue = telegramLink ? `${telegramLink.agentId}|${telegramLink.groupId}` : '';
  const telegramValue = ui.roomTelegramDraft && room.id in ui.roomTelegramDraft ? ui.roomTelegramDraft[room.id] : savedTelegramValue;
  const telegramChoices = telegramOptions.map(item => ({ value: `${item.agentId}|${item.groupId}`, label: `${item.agentName} - ${item.groupTitle}${item.botUsername ? ` (@${item.botUsername})` : ''}`, ...(item.usedBy ? { hint: t`Linked to ${item.usedBy}`, disabled: true } : {}) }));
  if (telegramLink && !telegramChoices.some(item => item.value === savedTelegramValue)) telegramChoices.unshift({ value: savedTelegramValue, label: `${telegramLink.groupTitle || telegramLink.groupId} (${t('Not available')})` });
  const telegramPauseWhy = reason => ({
    member_removed: t('Sync paused: the bot agent is no longer in this room.'),
    bot_disconnected: t('Sync paused: the bot is disconnected.'),
    group_removed: t('Sync paused: this group is no longer allowed in the agent Connectors tab.'),
    bot_not_reading: t('Sync paused: this bot is not reading messages. Check its Connectors tab.'),
  })[reason] || t('Sync paused: Telegram link is not available.');
  const telegramStatus = !telegramLink ? ''
    : telegramState?.active === false ? `<p class="rtelegram-status warn"><span class="dot warn"></span><span>${esc(telegramPauseWhy(telegramState.reason))}</span></p>`
    : `<p class="rtelegram-status"><span class="dot good"></span><span>${esc(t`Synced with ${telegramLink.groupTitle || telegramLink.groupId}`)}</span></p>`;
  const mentioned = [...new Set(messages.flatMap(message => message.tasks || []))].map(id => (ui.snap.tasks || []).find(task => task.id === id)).filter(Boolean);
  const free = [{ id: 'main', name: t('Rex Agent'), projectSlug: 'all projects', status: { label: t('Knows every project') } }, ...(ui.snap.specialists || [])].filter(agent => !room.members.some(member => member.id === agent.id));
  const member = person => `<li class="rperson"><button class="rperson-main" data-open="${person.runId ? 'run' : 'specialist'}" data-id="${esc(person.runId || person.id)}" title="${t`Open ${esc(person.name)}`}"><span data-agent-card="${esc(person.id)}" title="${t`${esc(person.name)}'s card`}">${avatarHtml(ctx, { name: person.name, agent: person.id === 'main' ? null : (ctx.ui.snap.specialists || []).find(agent => agent.id === person.id) || null, size: 'sm' })}</span><span class="rperson-text"><b>${esc(person.name)}</b><small>${esc(person.project)} · <span class="st ${esc(person.state)}">${esc(person.label)}</span></small></span></button><button class="btn small x" data-action="room-remove" data-id="${esc(person.id)}" title="${t`Remove from the room`}" aria-label="${t`Remove ${esc(person.name)}`}">×</button></li>`;
  return `<div class="side-body rinfo">
      <div class="rhero"><button type="button" class="ravatar" data-action="room-image" title="${t`Change the picture`}">${avatarHtml(ctx, { name: room.name, image: room.image, id: room.id, members: (room.members || []).map(member => member.id || member), at: room.imageAt || '', size: 'xl' })}<span class="cam">${t`Change`}</span></button><input type="file" id="room-image-input" accept="image/png,image/jpeg,image/webp,image/gif" hidden>
        <input class="rname" id="room-name" value="${esc(room.name)}" maxlength="80" aria-label="${t`Meeting name`}" spellcheck="false">
        <p class="rsub">${((when) => room.members.length === 1 ? t`${room.members.length} agent · started ${when}` : t`${room.members.length} agents · started ${when}`)(esc(new Date(room.createdAt).toLocaleDateString(locale(), { month: 'short', day: 'numeric', year: 'numeric' })))}</p></div>
      <h3>${t`Members`} <span>${room.members.length + 1}</span></h3>
      <ul class="rmembers"><li class="rperson me"><span class="rperson-main">${avatarHtml(ctx, { name: t('You'), size: 'sm' })}<span class="rperson-text"><b>${t`You`}</b><small>${t`The person`}</small></span></span></li>${room.members.map(member).join('')}</ul>
      ${free.length ? pickerHtml(ctx, { id: 'room-add-pick', label: t('Add people'), placeholder: '+ Add people', searchable: free.length > 6, action: 'room-add', items: free.map(agent => ({ value: agent.id, label: agent.name, hint: `${agent.projectSlug} · ${agent.status?.label || t('Idle')}` })) }) : ''}
      <h3>${t('Telegram room sync')}</h3>
      ${telegramStatus}
      ${telegramChoices.length || telegramLink ? `<ul class="rtelegram-notes">
        <li>${t('Text messages sync both ways with speaker names and reply links.')}</li>
        <li>${t('Photos, files, voice notes, stickers, and other media are not synced.')}</li>
        <li>${t('To receive every group text message (not only @mentions and replies), make the bot an admin or turn off Group Privacy in @BotFather.')}</li>
        <li>${t('Each allowed Telegram group can link to one room at a time.')}</li>
      </ul>` : ''}
      ${telegramChoices.length ? `<label class="ra-field rtelegram-field"><span>${t('Allowed bot and group')}</span>${pickerHtml(ctx, { id: 'room-telegram-link', label: t('Allowed bot and group'), value: telegramValue, placeholder: t('Choose an allowed bot and group'), items: [{ value: '', label: t('Not linked') }, ...telegramChoices], remember: false })}</label><div class="rtelegram-actions"><button class="btn small primary" data-action="room-telegram-save">${t('Link Telegram group')}</button>${telegramLink ? `<button class="btn small" data-action="room-telegram-clear">${t('Unlink')}</button>` : ''}</div>` : `<p class="muted small">${t('Add a Telegram bot to this room and allow its group in the agent Connectors tab first.')}</p>`}
      ${roomSharedHtml(ctx, room)}
      <h3>${t`Tasks in this chat`} <span>${mentioned.length}</span></h3>
      ${mentioned.length ? `<ul class="rtasks">${mentioned.map(task => `<li><button class="rtask" data-open="task" data-id="${esc(task.id)}"><span class="tnum">#${esc(taskNumber(task))}</span><span>${esc(taskName(task))}</span></button></li>`).join('')}</ul>` : `<p class="muted small">${t`None yet. Type # in the message box to mention a task.`}</p>`}
      <div class="rdanger"><button class="btn danger small" data-action="room-delete">${t`Delete this meeting room`}</button></div>
    </div>`;
}

export function newRoomDialog(ctx, from = null) {
  const { ui, esc, toast, api, refresh, open } = ctx;
  // Everyone who can join: Rex Agent first, then the agents, the one this chat is with left out (it comes along).
  const people = [...(from?.id === 'main' ? [] : [{ id: 'main', name: t('Rex Agent'), projectSlug: 'every project', main: true }]), ...(ui.snap.specialists || []).filter(agent => agent.kind !== 'main' && agent.id !== from?.id)];
  const picked = new Set();
  const back = document.createElement('div'); back.className = 'dialog-back';
  const card = person => `<button type="button" class="ra-card" data-pick="${esc(person.id)}" aria-pressed="false" data-find="${esc(`${person.name} ${person.projectSlug || ''}`.toLowerCase())}">
    ${avatarHtml(ctx, { name: person.name, agent: person.main ? null : person, size: 'sm' })}<span class="ra-text"><b>${esc(person.name)}</b><small>${esc(person.projectSlug || '')}</small></span>
    <span class="ra-tick" aria-hidden="true"><svg viewBox="0 0 16 16" width="12" height="12"><path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg></span></button>`;
  back.innerHTML = `<form class="dialog ra-dialog" aria-labelledby="ra-title">
    <header class="ra-head"><div><h2 id="ra-title">${from ? t('Add agents') : t('New meeting room')}</h2><p>${from ? t`${esc(from.name)} comes along with the last 20 messages, so everyone carries on with the same topic.` : t('Pick who joins. You can add more later.')}</p></div><button type="button" class="ra-x" data-close aria-label="${t`Close`}">×</button></header>
    <label class="ra-field"><span>${t`Name`}</span><input type="text" name="name" placeholder="${t`Checkout bug`}" required maxlength="80" value="${from ? esc(t`${from.name} and team`) : ''}"></label>
    <div class="ra-search"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><input type="search" placeholder="${t`Find an agent or a project`}" aria-label="${t`Find an agent or a project`}" data-ra-find></div>
    <div class="ra-chosen" data-ra-chosen>${from ? `<span class="ra-chip fixed">${esc(from.name)}</span>` : ''}<span class="ra-none">${t`Nobody picked yet`}</span></div>
    <div class="ra-grid" role="group" aria-label="${t`Agents`}">${people.length ? people.map(card).join('') : `<p class="muted">${t`No agents yet. Create one with the + next to Agents.`}</p>`}</div>
    <footer class="ra-foot"><span class="ra-count" data-ra-count>${t`0 picked`}</span><button class="btn" type="button" data-close>${t`Cancel`}</button><button class="btn primary" data-ra-go disabled>${from ? t('Start meeting') : t('Create')}</button></footer></form>`;
  document.body.append(back);
  const form = back.querySelector('form'), chosen = back.querySelector('[data-ra-chosen]'), count = back.querySelector('[data-ra-count]'), go = back.querySelector('[data-ra-go]');
  const draw = () => {
    const names = people.filter(person => picked.has(person.id));
    chosen.innerHTML = `${from ? `<span class="ra-chip fixed">${esc(from.name)}</span>` : ''}${names.map(person => `<button type="button" class="ra-chip" data-pick="${esc(person.id)}" title="${t`Remove`}">${esc(person.name)} <span aria-hidden="true">×</span></button>`).join('') || `<span class="ra-none">${t`Nobody picked yet`}</span>`}`;
    count.textContent = t`${picked.size} picked`; go.disabled = !picked.size && !from;
    for (const button of back.querySelectorAll('.ra-card')) { const on = picked.has(button.dataset.pick); button.classList.toggle('on', on); button.setAttribute('aria-pressed', String(on)); }
  };
  back.querySelector('[data-ra-find]').addEventListener('input', event => { const words = event.target.value.trim().toLowerCase(); for (const button of back.querySelectorAll('.ra-card')) button.hidden = Boolean(words) && !button.dataset.find.includes(words); });
  back.addEventListener('click', event => {
    if (event.target === back || event.target.closest('[data-close]')) { back.remove(); return; }
    const pick = event.target.closest('[data-pick]'); if (!pick) return;
    if (picked.has(pick.dataset.pick)) picked.delete(pick.dataset.pick); else picked.add(pick.dataset.pick);
    draw();
  });
  back.addEventListener('keydown', event => { if (event.key === 'Escape') back.remove(); });
  form.addEventListener('submit', async event => {
    event.preventDefault(); const name = new FormData(form).get('name'), members = [...picked];
    try { const room = from ? await api('/rooms/from-chat', { method: 'POST', data: { agentId: from.id, name, members } }) : await api('/rooms', { method: 'POST', data: { name, members } }); back.remove(); await refresh(); open('room', room.id); }
    catch (error) { toast(error.message, true); }
  });
  back.querySelector('[data-ra-find]').focus();
}

// ---------- tasks ----------
const requested = new Set();
// Tasks written in another language get an English name the first time they are shown.
export function ensureNames(ctx, tasks) {
  const missing = tasks.filter(task => !task.titleEn && !requested.has(task.id)).slice(0, 4);
  if (!missing.length) return;
  for (const task of missing) requested.add(task.id);
  void Promise.all(missing.map(task => ctx.api(`/tasks/${task.id}/name`, { method: 'POST', data: {} }).catch(() => null))).then(() => ctx.refresh());
}
const agentOnTask = (ui, task) => { const run = (ui.snap.runs || []).find(item => item.taskId === task.id && item.specialistId && !['finished', 'failed', 'stopped', 'interrupted', 'published', 'ready_for_review', 'needs_evidence'].includes(item.state)); return run ? { run, agent: (ui.snap.specialists || []).find(agent => agent.id === run.specialistId) } : null; };

const STATUS = [['in_progress', t('In progress')], ['in_review', t('In review')], ['todo', t('To do')], ['blocked', t('Blocked')], ['backlog', t('Backlog')], ['done', t('Done')]];
const STATUS_TONE = { in_progress: 'working', in_review: 'warn', blocked: 'bad', done: 'good' };
const PRIORITY = [['urgent', t('Urgent')], ['high', t('High')], ['normal', t('Normal')], ['low', t('Low')]];
// One task as a row of columns: state, number, title, where it comes from, its status, who works on it, and when it is due.
function taskRow(ctx, task) {
  const { ui, esc } = ctx, on = agentOnTask(ui, task), assignee = task.assignee && (ui.snap.specialists || []).find(agent => agent.id === task.assignee);
  const source = task.local ? { type: 'local', name: t('Rex Desk') } : (ui.snap.config?.sources || []).find(item => item.id === task.sourceId) || { type: task.source || '', name: task.sourceName || '' };
  const steps = task.checklist?.length ? `<span class="tk-check" title="${t`Checklist`}">${task.checklist.filter(item => item.done).length}/${task.checklist.length}</span>` : '';
  const tags = (task.tags || []).slice(0, 3).map(tag => `<span class="tk-tag">${esc(tag)}</span>`).join('');
  const clone = cloneTagHtml(ctx, task);
  const who = clone ? `<span class="tk-who clone">${clone}</span>` : on?.agent ? `<span class="tk-who working" title="${t`${esc(on.agent.name)} is working on it`}"><span class="dot working"></span>${esc(on.agent.name)}</span>` : assignee ? `<span class="tk-who">${esc(assignee.name)}</span>` : '<span class="tk-who none"></span>';
  const blocked = task.local && (task.blockedBy || []).length ? `<span class="tk-check" title="${t`Waits for other tasks`}">${t`waits for ${task.blockedBy.length}`}</span>` : '';
  const project = task.local ? task.projectSlug || '' : task.projectName || source.name || '';
  const due = task.dueDate ? `<span class="tk-due${task.dueDate < new Date().toISOString().slice(0, 10) && task.status !== 'done' ? ' late' : ''}">${esc(new Date(`${task.dueDate}T00:00`).toLocaleDateString(locale(), { month: 'short', day: 'numeric' }))}</span>` : '<span class="tk-due none"></span>';
  const prio = task.priority === 'urgent' || task.priority === 'high' ? `<span class="tprio ${task.priority}">${task.priority === 'urgent' ? t('Urgent') : t('High')}</span>` : '';
  return `<button class="tk-row" data-open="task" data-id="${esc(task.id)}"><span class="tstat ${task.local ? STATUS_TONE[task.status] || '' : 'tracker'}" title="${esc(task.statusName || task.status || '')}"></span><span class="tnum">#${esc(taskNumber(task))}</span><span class="tk-title">${prio}<span class="tk-name">${esc(taskName(task))}</span>${steps}${blocked}${task.local ? '' : `<span class="tk-check">${esc(task.statusName || task.status || '')}</span>`}</span><span class="tk-src">${task.local ? '' : `<span class="src-mark mini ${esc(source.type)}" aria-hidden="true">${esc((source.name || '?')[0])}</span>`}${esc(project)}</span>${who}${due}</button>`;
}
export function tasksStage(ctx) {
  const { ui, esc } = ctx, everything = (ui.snap.tasks || []).filter(task => !task.demo && (task.active || task.local)), filter = String(ui.taskFilter || '').toLowerCase();
  const sources = ui.snap.config?.sources || [], syncs = new Map((ui.snap.sync || []).map(item => [item.sourceId, item]));
  const pick = ui.taskSource || 'all', inSource = task => pick === 'all' || (pick === 'local' ? task.local : task.sourceId === pick);
  const state = ui.taskState || 'open', agentPick = ui.taskAgent || '', priorityPick = ui.taskPriority || '';
  const inState = task => state === 'all' || (state === 'done' ? task.status === 'done' : task.status !== 'done');
  const agentOf = task => agentOnTask(ui, task)?.agent?.id || task.assignee || '';
  const inPicks = task => (!agentPick || (agentPick === 'none' ? !agentOf(task) : agentOf(task) === agentPick)) && (!priorityPick || (task.priority || 'normal') === priorityPick);
  const all = everything.filter(inSource).filter(inState).filter(inPicks), filtering = Boolean(filter || agentPick || priorityPick || state !== 'open');
  const needle = filter.replace(/#/g, '');
  const shown = all.filter(task => !needle || `${taskNumber(task)} ${taskName(task)} ${task.title} ${task.statusName || task.status || ''} ${task.projectName || ''} ${(task.tags || []).join(' ')}`.toLowerCase().includes(needle));
  ensureNames(ctx, shown.filter(task => !task.local));
  const count = test => everything.filter(test).filter(inState).filter(inPicks).length;
  // Left: where tasks come from.
  const item = (id, mark, name, number, extra = '') => `<button class="tk-source${pick === id ? ' on' : ''}" data-action="task-source" data-source="${esc(id)}" aria-pressed="${pick === id}"><span class="src-mark mini ${esc(mark)}" aria-hidden="true">${esc(name[0])}</span><span class="tk-sname">${esc(name)}</span>${extra}<span class="tk-count">${number}</span></button>`;
  // Each tracker syncs on its own: the arrows beside it, with when it last synced.
  const ago = at => { const minutes = Math.round((Date.now() - new Date(at).getTime()) / 60000); return !at ? t('never synced') : minutes < 1 ? 'synced just now' : minutes < 60 ? t`synced ${minutes} min ago` : minutes < 1440 ? t`synced ${Math.round(minutes / 60)} h ago` : t`synced ${Math.round(minutes / 1440)} d ago`; };
  const connected = sources.map(source => { const sync = syncs.get(source.id), busy = ui.syncing === source.id; return `<div class="tk-srow">${item(source.id, source.type, source.name, count(task => task.sourceId === source.id), sync?.error ? `<span class="dot bad" title="${esc(sync.error)}"></span>` : '')}<button type="button" class="tk-sync${busy ? ' busy' : ''}" data-action="sync-source" data-source="${esc(source.id)}" title="${t`Sync ${esc(source.name)} now · ${esc(sync?.error ? t`last sync failed: ${sync.error}` : ago(sync?.at))}`}" aria-label="${t`Sync ${esc(source.name)}`}" ${busy ? 'disabled' : ''}><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 0 1-15.5 6.2L3 16"/><path d="M3 21v-5h5"/><path d="M3 12a9 9 0 0 1 15.5-6.2L21 8"/><path d="M21 3v5h-5"/></svg></button></div>`; }).join('');
  const side = `<aside class="tk-side"><h3>${t`Sources`}</h3>${item('all', 'all', t('All tasks'), count(() => true))}${item('local', 'local', t('Rex Desk tasks'), count(task => task.local))}${connected}
    <button class="btn small tk-manage" data-action="task-connect">${sources.length ? t('Manage connectors') : t('Add connector')}</button></aside>`;
  // Right: add, then the tasks, Rex Desk ones by status and tracker ones by source.
  const projects = ui.memory?.projects || [];
  const add = pick === 'all' || pick === 'local' ? `<form class="tadd" data-task-add><input name="title" type="text" maxlength="200" placeholder="${t`Add a task and press Enter`}" autocomplete="off" aria-label="${t`New task title`}">${projects.length ? pickerHtml(ctx, { id: 'task-add-project', label: t('Project'), value: ui.lastTaskProject || '', compact: true, items: [{ value: '', label: t('No project') }, ...projects.map(project => ({ value: project.slug, label: project.slug }))] }) : ''}<button class="btn primary small">${t`Add`}</button></form>` : '';
  const head = `<div class="tk-head" aria-hidden="true"><span></span><span>#</span><span>${t`Task`}</span><span>${t`Project`}</span><span>${t`Agent`}</span><span>${t`Due`}</span></div>`;
  const group = (title, list) => list.length ? `<section class="tk-group"><h3>${esc(title)} <span>${list.length}</span></h3>${list.map(task => taskRow(ctx, task)).join('')}</section>` : '';
  const local = shown.filter(task => task.local), order = (left, right) => PRIORITY.findIndex(([key]) => key === left.priority) - PRIORITY.findIndex(([key]) => key === right.priority);
  const groups = STATUS.map(([status, label]) => group(label, local.filter(task => task.status === status).sort(order))).join('')
    + group(t('Other'), local.filter(task => !STATUS.some(([status]) => status === task.status)))
    + sources.map(source => group(source.name, shown.filter(task => task.sourceId === source.id))).join('');
  const empty = pick === 'local' && !filtering ? `<div class="empty"><h2>${t`No Rex Desk tasks yet`}</h2><p>${t`Add one above, or ask an agent to make tasks for a project.`}</p></div>` : filtering ? `<div class="empty"><h2>${t`Nothing matches`}</h2><p>${t`Try other words or filters.`}</p><button class="btn small" data-action="task-filters-clear">${t`Clear filters`}</button></div>` : `<div class="empty"><h2>${t`No tasks`}</h2><p>${t`Add one above, or connect a task app on the left. Each one syncs with the arrows beside its name.`}</p></div>`;
  const agents = ui.snap.specialists || [];
  const filters = pickerHtml(ctx, { id: 'task-filter-state', label: t('Status'), value: state, compact: true, items: [{ value: 'open', label: t('Open tasks') }, { value: 'done', label: t('Done tasks') }, { value: 'all', label: t('All tasks') }] })
    + pickerHtml(ctx, { id: 'task-filter-agent', label: t('Agent'), value: agentPick, compact: true, searchable: agents.length > 6, items: [{ value: '', label: t('Any agent') }, { value: 'none', label: t('No agent') }, ...agents.map(agent => ({ value: agent.id, label: agent.name, hint: agent.projectSlug }))] })
    + pickerHtml(ctx, { id: 'task-filter-priority', label: t('Priority'), value: priorityPick, compact: true, items: [{ value: '', label: t('Any priority') }, ...PRIORITY.map(([value, label]) => ({ value, label }))] });
  const openEverything = everything.filter(task => task.status !== 'done').length, view = tasksView(ui);
  // Lanes and Tree (L127): Rex Desk tasks only, full width, with their own status chips; the search box still narrows them.
  if (view !== 'list') {
    const every = (ui.snap.tasks || []).filter(task => task.local && !task.demo), slugs = [...new Set(every.map(task => task.projectSlug || '').filter(Boolean))].sort();
    const project = slugs.includes(ui.taskProject) ? ui.taskProject : '', only = !project && slugs.length === 1 && every.every(task => task.projectSlug) ? slugs[0] : '';
    const local = project ? every.filter(task => task.projectSlug === project) : every, found = local.filter(task => !needle || `${task.taskNumber} ${task.title} ${(task.tags || []).join(' ')}`.toLowerCase().includes(needle));
    const projectPick = slugs.length > 1 || (slugs.length && !only) ? pickerHtml(ctx, { id: 'task-filter-project', label: t('Project'), value: project, compact: true, items: [{ value: '', label: t('All projects') }, ...slugs.map(slug => ({ value: slug, label: slug }))] }) : '';
    return { title: t('Tasks'), meta: project || only || t('All projects'), top: true,
      members: `<div class="members tbar tk-bar"><input id="task-filter" type="search" placeholder="${t`Search tasks, numbers, tags…`}" value="${esc(ui.taskFilter || '')}" autocomplete="off" aria-label="${t`Search tasks`}">${projectPick}<span class="tv-grow"></span>${viewSwitch(ctx)}</div>`,
      feed: `<div class="page tk tv tv-${view}">${chipsHtml(ctx, local)}${view === 'lanes' ? lanesHtml(ctx, found) : treeHtml(ctx, found)}</div>` };
  }
  return { title: t('Tasks'), meta: openEverything === 1 ? t('1 task') : t`${openEverything} tasks`, top: true,
    members: `<div class="members tbar tk-bar"><input id="task-filter" type="search" placeholder="${t`Search tasks, numbers, tags…`}" value="${esc(ui.taskFilter || '')}" autocomplete="off" aria-label="${t`Search tasks`}">${filters}<span class="tv-grow"></span>${viewSwitch(ctx)}</div>`,
    feed: `<div class="page tk">${side}<div class="tk-main">${add}${shown.length ? `<div class="tk-list${shown.some(task => task.local ? task.projectSlug : task.projectName || task.sourceId) ? '' : ' no-project'}">${head}${groups}</div>` : empty}</div></div>` };
}

// The test evidence of one task: what agents shared and what their runs on it recorded, newest first.
function evidenceHtml(ctx, task) {
  const { ui, esc } = ctx, runs = new Set((ui.snap.runs || []).filter(run => run.taskId === task.id).map(run => run.id));
  const items = (ui.snap.artifacts || []).filter(item => item.taskId === task.id || runs.has(item.runId)).sort((left, right) => String(right.createdAt).localeCompare(String(left.createdAt)));
  const when = at => at ? new Date(at).toLocaleString(locale(), { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
  const card = item => {
    const url = `/artifacts/${item.runId}/${encodeURIComponent(item.file)}`, type = item.type || '', result = item.result || (/^Passing/.test(item.title || '') ? 'passed' : /^Failing/.test(item.title || '') ? 'failed' : '');
    const look = /^image\//.test(type) ? `<img src="${esc(url)}" alt="${esc(item.title)}" loading="lazy">` : /^video\//.test(type) ? `<video src="${esc(url)}" preload="metadata" muted></video>` : '';
    return `<li><a class="${look ? 'ev-thumb' : 'ev-file'}" href="${esc(url)}" target="_blank" rel="noopener noreferrer"${item.page ? ` data-page-open="${esc(url)}"` : ''}>${look || esc((item.file.split('.').pop() || 'file').toUpperCase())}</a>${result === 'passed' || result === 'failed' ? `<span class="ev-res ${result}">${result === 'passed' ? t('Passed') : t('Failed')}</span>` : ''}<b>${esc(item.title || item.file)}</b>${item.note ? `<small>${esc(item.note)}</small>` : ''}<small>${esc([item.from, when(item.createdAt)].filter(Boolean).join(' · '))}</small></li>`;
  };
  return `<section class="tp-sec lt-sec"><h3>${t('Test evidence')}${items.length ? ` <span>${items.length}</span>` : ''}</h3>${items.length ? `<ul class="tp-ev">${items.slice(0, 60).map(card).join('')}</ul>` : `<p class="muted small">${t`Nothing yet. When an agent tests this task, its screenshots, recordings and test results show here.`}</p>`}</section>`;
}
export function taskStage(ctx) {
  const { ui, esc, markdown } = ctx, task = (ui.snap.tasks || []).find(item => item.id === ui.view.id);
  if (!task) return { title: t('Task'), meta: '', feed: `<div class="empty"><h2>${t`That task is gone.`}</h2></div>` };
  if (task.local) return localTaskStage(ctx, task);
  ensureNames(ctx, [task]);
  const on = agentOnTask(ui, task), agents = ui.snap.specialists || [], rooms = ui.snap.rooms || [], kept = ui.assignPicks?.[task.id] || {};
  const assign = on?.agent
    ? `<p class="assigned"><span class="dot working"></span><strong>${esc(on.agent.name)}</strong> ${t`is working on this.`} <button class="btn small" data-open="run" data-id="${esc(on.run.id)}">${t`Open the work`}</button></p>`
    : agents.length ? `<div class="assign"><label>${t('Assign to')}${pickerHtml(ctx, { id: 'assign-agent', remember: false, label: t('Assign to'), searchable: agents.length > 6, value: (kept.agent && agents.some(agent => agent.id === kept.agent) ? kept.agent : '') || agents.find(agent => agent.status?.state !== 'busy')?.id || '', items: agents.map(agent => ({ value: agent.id, label: agent.name, hint: agent.projectSlug, meta: agent.status?.state === 'busy' ? 'busy' : '', disabled: agent.status?.state === 'busy' })) })}</label>
        <label>${t('Tell this room')}${pickerHtml(ctx, { id: 'assign-room', remember: false, label: t('Tell this room'), value: kept.room && rooms.some(room => room.id === kept.room) ? kept.room : '', items: [{ value: '', label: t('No room') }, ...rooms.map(room => ({ value: room.id, label: room.name, hint: t`${room.members.length} agents` }))] })}</label>
        <button class="btn primary" data-action="task-assign" data-id="${esc(task.id)}" data-assign-task="${esc(task.id)}">${t`Assign`}</button></div>` : `<p class="muted">${t`Create an agent first (the + next to Agents), then assign this task to it.`}</p>`;
  const source = (ui.snap.config?.sources || []).find(item => item.id === task.sourceId) || { type: task.source || '', name: task.sourceName || '' };
  const rank = (ui.snap.priorities || []).findIndex(item => item.taskId === task.id || item.id === task.id), jev = task.jev || task.priority?.jev || null;
  const when = value => value ? new Date(value).toLocaleDateString(locale(), { month: 'short', day: 'numeric', year: 'numeric' }) : '';
  const fact = (label, value) => value ? `<div class="tp-fact"><span>${label}</span><b>${value}</b></div>` : '';
  const comments = (task.comments || []).filter(item => item && (item.text || item.content || item.body));
  const side = `<aside class="tp-side">
    <section class="tp-box"><h3>${t`Work on it`}</h3>${assign}</section>
    <section class="tp-box">
      ${fact(t('Status'), esc(task.statusName || task.status || ''))}
      ${fact(t('Source'), `<span class="src-mark mini ${esc(source.type)}" aria-hidden="true">${esc((source.name || '?')[0])}</span> ${esc(source.name)}`)}
      ${fact(t('Project'), esc(task.projectName || ''))}
      ${fact(t('Reporter'), esc(task.reporter || ''))}
      ${fact(t('Assignees'), esc((task.assignees || []).join(', ')))}
      ${fact(t('Due'), esc(when(task.dueDate)))}
      ${fact(t('Created'), esc(when(task.createdAt)))}
      ${rank >= 0 ? fact(t('Jev rank'), `#${rank + 1} in the queue`) : ''}
      ${task.url ? `<a class="btn small tp-open" href="${esc(task.url)}" target="_blank" rel="noopener noreferrer">${t`Open in ${esc(source.name || 'the task app')}`}</a>` : ''}
    </section></aside>`;
  const main = `<div class="tp-main"><div class="tp-head"><span class="tnum">#${esc(taskNumber(task))}</span><h1>${esc(taskName(task))}</h1>${task.titleEn && task.titleEn !== task.title ? `<p class="orig">${esc(task.title)}</p>` : ''}</div>
    ${jev?.summary || jev?.reason ? `<p class="tp-jev">${esc(jev.summary || jev.reason)}</p>` : ''}
    ${taskTrack(ctx, task)}
    <section class="tp-sec"><h3>${t`Description`}</h3><div class="md tp-desc">${markdown(String(task.description || t('No description.')).slice(0, 12000))}</div></section>
    ${evidenceHtml(ctx, task)}
    ${comments.length ? `<section class="tp-sec"><h3>${t`Comments`} <span>${comments.length}</span></h3><ol class="lt-comments">${comments.slice(-30).map(item => `<li><div><strong>${esc(item.author || item.by || item.name || t('Someone'))}</strong> <time>${esc(when(item.createdAt || item.at || item.date))}</time></div><div class="md">${markdown(String(item.text || item.content || item.body).slice(0, 3000))}</div></li>`).join('')}</ol></section>` : ''}</div>`;
  return { title: `#${taskNumber(task)} ${taskName(task)}`, meta: task.statusName || task.status || '', top: true, feed: `<div class="page tp">${main}${side}</div>` };
}

// ---------- room info: name and picture ----------
export function initRoomInfo(ctx) {
  document.addEventListener('change', async event => {
    const { ui, api, toast, refresh } = ctx;
    if (event.target.id === 'room-name') {
      try { await api(`/rooms/${ui.view.id}`, { method: 'PUT', data: { name: event.target.value } }); await refresh(); } catch (error) { toast(error.message, true); await refresh(); }
    } else if (event.target.id === 'room-telegram-link' && ui.view.type === 'room') {
      ui.roomTelegramDraft = { ...(ui.roomTelegramDraft || {}), [ui.view.id]: event.target.value };
    } else if (event.target.id === 'room-image-input' && event.target.files[0]) {
      const file = event.target.files[0]; event.target.value = '';
      try {
        const response = await fetch(`/api/rooms/${ui.view.id}/image`, { method: 'POST', headers: { 'x-rex-desk': '1', 'Content-Type': file.type }, body: file }), body = await response.json();
        if (!response.ok) throw new Error(body.error ? t(body.error) : t('Upload failed.'));
        await refresh(); toast(t('Room picture changed.'));
      } catch (error) { toast(error.message, true); }
    }
  });
  document.addEventListener('click', event => { if (ctx.ui.agentsPop && !event.target.closest('.agents-pop-host, .pop')) { ctx.ui.agentsPop = false; fillAgentsPop(ctx); } });
  // The agents popup: an AI or model picked for a member is saved on that agent at once.
  document.addEventListener('change', async event => {
    const match = /^ra-(provider|model)-(.+)$/.exec(event.target.id || ''); if (!match) return;
    const [, field, id] = match, agent = id === 'main' ? ctx.ui.snap.mainAgent : (ctx.ui.snap.specialists || []).find(item => item.id === id); if (!agent) return;
    if (field === 'provider' && (agent.provider || 'claude') === event.target.value) return;
    if (field === 'provider' && !await confirmAiSwitch(agent.name, event.target.value)) { delete ctx.ui.picks?.[`ra-provider-${id}`]; fillAgentsPop(ctx); return; }
    try {
      await ctx.api(`/specialists/${id}`, { method: 'PUT', data: field === 'provider' ? { provider: event.target.value } : { model: event.target.value } });
      delete ctx.ui.picks?.[`ra-provider-${id}`]; delete ctx.ui.picks?.[`ra-model-${id}`];
      ctx.toast(field === 'provider' ? t`${agent.name} now runs on ${aiName(event.target.value)}.` : t`${agent.name}'s model saved.`);
      await ctx.refresh({ full: true }); fillAgentsPop(ctx);
    } catch (error) { ctx.toast(error.message, true); }
  });
  document.addEventListener('keydown', event => { if (event.target.id === 'room-name' && event.key === 'Enter') { event.preventDefault(); event.target.blur(); } });
}

// ---------- actions ----------
// The AI and model of each member, in a popup above the message box. Filled when it opens, and again after a change is saved.
function fillAgentsPop(ctx) {
  const pop = document.getElementById('agents-pop'), room = (ctx.ui.snap.rooms || []).find(item => item.id === ctx.ui.view.id); if (!pop || !room) return;
  pop.hidden = !ctx.ui.agentsPop; pop.innerHTML = ctx.ui.agentsPop ? roomAgentsHtml(ctx, room) : '';
}
export async function roomAction(ctx, action, target) {
  const { ui, api, toast, refresh } = ctx;
  if (action === 'agents-pop') { ui.agentsPop = !ui.agentsPop; fillAgentsPop(ctx); return; }
  if (action === 'side-tab') { ui.sideTab = saveSideTab('room', target.dataset.tab); ctx.render(); return; }
  if (action === 'room-shared') { ui.roomShared = target.dataset.tab; ctx.render(); return; }
  if (action === 'info-toggle') { ui.infoOpen = ui.infoOpen === false; ctx.render(); return; }
  if (action === 'room-image') { document.getElementById('room-image-input')?.click(); return; }
  if (action === 'room-delete') {
    const room = ui.snap.rooms.find(item => item.id === ui.view.id);
    if (room && await askConfirm(t`Delete the room "${room.name}" and its messages? The agents and their own chats stay.`)) { await api(`/rooms/${room.id}`, { method: 'DELETE' }); ctx.open('main'); }
    return;
  }
  if (action === 'room-telegram-save') {
    const choice = document.getElementById('room-telegram-link')?.value || '', [agentId, groupId] = choice.split('|');
    if (!agentId || !groupId) return toast(t('Choose an allowed bot and group.'), true);
    try { await api(`/rooms/${ui.view.id}/telegram`, { method: 'PUT', data: { agentId, groupId } }); delete ui.roomTelegramDraft?.[ui.view.id]; await refresh(); toast(t('Telegram group linked.')); }
    catch (error) { toast(error.message, true); }
    return;
  }
  if (action === 'room-telegram-clear') {
    try { await api(`/rooms/${ui.view.id}/telegram`, { method: 'DELETE' }); delete ui.roomTelegramDraft?.[ui.view.id]; await refresh(); toast(t('Telegram group unlinked.')); }
    catch (error) { toast(error.message, true); }
    return;
  }
  if (action === 'room-stop') { await api(`/runs/${target.dataset.run}/stop`, { method: 'POST', data: {} }); toast(t('Stopped.')); await refresh(); return; }
  if (action === 'room-remove') { await api(`/rooms/${ui.view.id}/members/${target.dataset.id}`, { method: 'DELETE' }); await refresh(); }
  else if (action === 'task-assign') {
    const agentId = document.getElementById('assign-agent')?.value, roomId = document.getElementById('assign-room')?.value || '';
    if (!agentId) return toast(t('Pick an agent first.'), true);
    const given = await api(`/specialists/${agentId}/assign`, { method: 'POST', data: { taskId: target.dataset.id, roomId } }); if (given?.queued) ctx.toast(given.message);
    toast(t('Assigned. The agent starts on it now.')); await refresh();
  }
}

// ---------- a Rex Desk task, edited in place ----------
function localTaskStage(ctx, task) {
  const { ui, esc, markdown } = ctx, agents = ui.snap.specialists || [], tasks = (ui.snap.tasks || []).filter(item => item.local);
  const on = agentOnTask(ui, task), parent = task.parentTaskId && tasks.find(item => item.id === task.parentTaskId);
  const blockers = (task.blockedBy || []).map(id => tasks.find(item => item.id === id)).filter(Boolean);
  const projects = ui.memory?.projects || [], when = value => value ? new Date(value).toLocaleString(locale(), { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
  const field = (label, control) => `<label class="lt-field"><span>${label}</span>${control}</label>`;
  const side = `<aside class="lt-side">
    ${field(t('Task title'), `<textarea id="lt-title" class="lt-title-field" rows="2" maxlength="200" aria-label="${t`Task title`}">${esc(task.title)}</textarea>`)}
    ${field(t('Status'), pickerHtml(ctx, { id: 'lt-status', remember: false, label: t('Status'), value: task.status, items: STATUS.map(([value, label]) => ({ value, label })) }))}
    ${field(t('Priority'), pickerHtml(ctx, { id: 'lt-priority', remember: false, label: t('Priority'), value: task.priority || 'normal', items: PRIORITY.map(([value, label]) => ({ value, label })) }))}
    ${field(t('Agent'), pickerHtml(ctx, { id: 'lt-assignee', remember: false, label: t('Agent'), value: task.assignee || '', items: [{ value: '', label: t('Nobody yet') }, ...agents.map(agent => ({ value: agent.id, label: agent.name, hint: agent.projectSlug }))] }))}
    ${field(t('Project'), pickerHtml(ctx, { id: 'lt-project', remember: false, label: t('Project'), value: task.projectSlug || '', items: [{ value: '', label: t('No project') }, ...projects.map(project => ({ value: project.slug, label: project.slug })), ...(task.projectSlug && !projects.some(project => project.slug === task.projectSlug) ? [{ value: task.projectSlug, label: task.projectSlug }] : [])] }))}
    ${field(t('Due'), `<input id="lt-due" type="date" value="${esc(task.dueDate || '')}">`)}
    ${field(t('Tags'), `<input id="lt-tags" type="text" value="${esc((task.tags || []).join(', '))}" placeholder="${t`ui, bug`}" autocomplete="off" title="${t`Separate tags with commas`}">`)}
    <p class="lt-made">${t`Made by ${esc(task.createdBy || 'you')} · ${esc(when(task.createdAt))}`}</p>
  </aside>`;
  // Delete sits on its own, below the fields on desktop and below the description on a phone, away from the everyday controls.
  const del = `<div class="lt-del"><button class="btn small danger" data-action="lt-delete" data-id="${esc(task.id)}">${t`Delete task`}</button></div>`;
  const checklist = `<section class="lt-sec"><h3>${t('Checklist')}${task.checklist?.length ? ` <span>${t`${task.checklist.filter(item => item.done).length} of ${task.checklist.length}`}</span>` : ''}</h3>
    <ul class="lt-check">${(task.checklist || []).map((item, index) => `<li><label><input type="checkbox" data-lt-check="${index}" ${item.done ? 'checked' : ''}><span>${esc(item.text)}</span></label><button class="ag-x" data-action="lt-check-remove" data-index="${index}" aria-label="${t`Remove this item`}" title="${t`Remove`}"><svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg></button></li>`).join('')}</ul>
    <form class="lt-inline" data-lt-check-add><input name="text" type="text" maxlength="300" placeholder="${t`Add a step…`}" autocomplete="off" aria-label="${t`Add a checklist step`}"></form></section>`;
  const x = (action, id, label) => `<button type="button" class="ag-x" data-action="${action}" data-id="${esc(id)}" aria-label="${label}" title="${label}"><svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg></button>`;
  const linkRow = (item, extra) => `<li><span class="tstat ${STATUS_TONE[item.status] || ''}" title="${esc(item.statusName || '')}"></span><a href="#" data-open="task" data-id="${esc(item.id)}"><span class="tnum">#${esc(item.taskNumber)}</span> ${esc(item.title)}</a><span class="lt-lstat">${esc(item.statusName || '')}</span>${extra}</li>`;
  const family = new Set([task.id, ...(task.blockedBy || []), ...tasks.filter(item => item.blockedBy?.includes(task.id)).map(item => item.id)]);
  const canBlock = tasks.filter(item => !family.has(item.id) && item.status !== 'done');
  const linkPart = parent ? `<div class="lt-lgroup"><h4>${t`Part of`}</h4><ul class="lt-links">${linkRow(parent, x('lt-unparent', parent.id, t('Unlink from this task')))}</ul></div>` : '';

  const linkBlocks = `<div class="lt-lgroup"><h4>${t`Waits for`}</h4>${blockers.length ? `<ul class="lt-links">${blockers.map(blocker => linkRow(blocker, x('lt-block-remove', blocker.id, t('Stop waiting for this task')))).join('')}</ul>` : ''}
    ${canBlock.length ? pickerHtml(ctx, { id: 'lt-block-add', remember: false, label: t('Add a task it waits for'), value: '', placeholder: t('Add a task it waits for…'), searchable: canBlock.length > 6, items: canBlock.map(item => ({ value: item.id, label: `#${item.taskNumber} ${item.title}`, hint: item.statusName })) }) : ''}</div>`;
  const links = `<section class="lt-sec"><h3>${t`Linked tasks`}</h3>${linkPart}${linkBlocks}</section>`;
  const comments = `<section class="lt-sec"><h3>${t`Comments`}</h3>${(task.comments || []).length ? `<ol class="lt-comments">${task.comments.map(comment => `<li><div><strong>${esc(comment.by)}</strong> <time>${esc(when(comment.at))}</time></div><div class="md">${markdown(comment.text)}</div></li>`).join('')}</ol>` : `<p class="muted small">${t`No comments yet. Agents write here what they did and found.`}</p>`}
    <form class="lt-inline" data-lt-comment><textarea name="text" rows="2" placeholder="${t`Write a comment…`}" aria-label="${t`Write a comment`}"></textarea><button class="btn small">${t`Comment`}</button></form></section>`;
  const work = on?.agent ? `<p class="assigned"><span class="dot working"></span><strong>${esc(on.agent.name)}</strong> ${t`is working on this.`} <button class="btn small" data-open="run" data-id="${esc(on.run.id)}">${t`Open the work`}</button></p>`
    : task.assignee && agents.some(agent => agent.id === task.assignee) ? `<p class="lt-start"><button class="btn primary small" data-action="lt-start" data-id="${esc(task.id)}">${t`Start ${esc(agents.find(agent => agent.id === task.assignee).name)} on this`}</button></p>` : '';
  const main = `<div class="lt-main">${taskTrack(ctx, task, 'steps')}${work}${lineBoxHtml(ctx, task)}${piecesHtml(ctx, task, tasks)}<section class="lt-sec"><h3>${t`Description`}</h3><textarea id="lt-desc" class="lt-desc" placeholder="${t`What needs doing, and how to tell it is done.`}">${esc(task.description || '')}</textarea></section>${checklist}${evidenceHtml(ctx, task)}${links}${comments}<details class="lt-sec tv-history"${ui.historyOpen?.[task.id] ? ' open' : ''} data-history="${esc(task.id)}"><summary>${t`History`}</summary>${taskTrack(ctx, task, 'events')}</details></div>`;
  return { title: task.title, meta: task.projectSlug || t('Rex Desk task'), back: 'tasks', top: true, feed: `<div class="page lt" data-lt="${esc(task.id)}">${main}${side}${del}</div>` };
}
// After an add box is redrawn, the new box gets the cursor and anything typed while the page was saving.
const keepTyping = (old, selector) => { const box = document.querySelector(selector); if (!box) return; if (box !== old && old.value) box.value = old.value; box.focus(); };
// Every change saves at once: pickers when chosen, text when you leave the field.
export function initLocalTasks(ctx) {
  const { api, toast, refresh, ui } = ctx;
  const current = () => (ui.snap.tasks || []).find(item => item.id === ui.view.id && item.local);
  const save = async data => {
    const task = current(); if (!task) return;
    try { await api(`/local-tasks/${encodeURIComponent(task.id)}`, { method: 'PUT', data }); await refresh(); }
    catch (error) {
      if (data.status === 'done' && /^Still open:/.test(error.message) && await askConfirm(t`${error.message.replace(/ Finish those first, or pass force\.$/, '')} Mark it done anyway?`)) return save({ ...data, force: true });
      if (!(data.status === 'done' && /^Still open:/.test(error.message))) toast(error.message, true);
      delete ui.picks?.['lt-status']; await refresh({ full: true });
    }
  };
  const filterPick = { 'task-filter-project': 'taskProject', 'task-filter-state': 'taskState', 'task-filter-agent': 'taskAgent', 'task-filter-priority': 'taskPriority' };
  document.addEventListener('change', event => {
    const id = event.target.id, value = event.target.value;
    if (id === 'lt-status') void save({ status: value });
    else if (id === 'lt-priority') void save({ priority: value });
    else if (id === 'lt-assignee') { const task = current(); if (task && value && !['done', 'backlog'].includes(task.status) && value !== task.assignee) void laneMove(ctx, task.id, { action: 'move', agent: value }); else void save({ assignee: value }); }
    else if (id === 'lt-project') void save({ project: value });
    else if (id === 'lt-due') void save({ dueDate: value });
    else if (id === 'task-add-project') ui.lastTaskProject = value;
    else if (id === 'assign-agent' || id === 'assign-room') { const task = document.querySelector('[data-assign-task]')?.dataset.assignTask; if (task) { ui.assignPicks ||= {}; ui.assignPicks[task] = { ...ui.assignPicks[task], [id === 'assign-agent' ? 'agent' : 'room']: value }; } }
    else if (filterPick[id]) { ui[filterPick[id]] = value; ctx.render(); }
    else if (id === 'lt-block-add' && value) { const task = current(); if (task) void save({ blockedBy: [...(task.blockedBy || []), value] }); }
    else if (event.target.dataset.ltCheck !== undefined) { const task = current(); if (task) void save({ checklist: task.checklist.map((item, index) => index === Number(event.target.dataset.ltCheck) ? { ...item, done: event.target.checked } : item) }); }
  });
  document.addEventListener('focusout', event => {
    const task = current(); if (!task) return;
    if (event.target.id === 'lt-title' && event.target.value.trim() && event.target.value.trim() !== task.title) void save({ title: event.target.value });
    if (event.target.id === 'lt-desc' && event.target.value !== (task.description || '')) void save({ description: event.target.value });
    if (event.target.id === 'lt-tags' && event.target.value !== (task.tags || []).join(', ')) void save({ tags: event.target.value });
  });
  document.addEventListener('keydown', event => {
    if ((event.target.id === 'lt-title' || event.target.id === 'lt-tags') && event.key === 'Enter') { event.preventDefault(); event.target.blur(); }
    if (event.target.closest?.('[data-lt-comment]') && event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); event.target.form.requestSubmit(); }
  });
  document.addEventListener('submit', async event => {
    const form = event.target;
    if (form.matches('[data-task-add]')) {
      event.preventDefault(); const title = form.title.value.trim(); if (!title) { toast(t('Type a task title first.'), true); form.title.focus(); return; }
      try { await api('/local-tasks', { method: 'POST', data: { title, project: ui.lastTaskProject || '' } }); form.title.value = ''; ui.taskSource = ui.taskSource === 'all' || !ui.taskSource ? ui.taskSource : 'local'; await refresh({ full: true }); keepTyping(form.title, '[data-task-add] input'); } catch (error) { toast(error.message, true); }
    } else if (form.matches('[data-lt-check-add]')) {
      event.preventDefault(); const task = current(), text = form.text.value.trim(); if (!task || !text) return;
      form.text.value = ''; await api(`/local-tasks/${encodeURIComponent(task.id)}`, { method: 'PUT', data: { checklist: [...(task.checklist || []), { text, done: false }] } }).catch(error => toast(error.message, true));
      await refresh({ full: true }); keepTyping(form.text, '[data-lt-check-add] input');
    } else if (form.matches('[data-lt-sub-add]')) {
      event.preventDefault(); const task = current(), title = form.title.value.trim(); if (!task || !title) return;
      try { await api('/local-tasks', { method: 'POST', data: { title, parentTaskId: task.id, project: task.projectSlug || '' } }); form.title.value = ''; await refresh({ full: true }); keepTyping(form.title, '[data-lt-sub-add] input'); } catch (error) { toast(error.message, true); }
    } else if (form.matches('[data-lt-comment]')) {
      event.preventDefault(); const task = current(), text = form.text.value.trim(); if (!task || !text) return;
      try { await api(`/local-tasks/${encodeURIComponent(task.id)}/comments`, { method: 'POST', data: { text } }); form.text.value = ''; document.activeElement?.blur(); await refresh({ full: true }); } catch (error) { toast(error.message, true); }
    }
  }, true);
  document.addEventListener('click', async event => {
    const target = event.target.closest?.('[data-action]'); if (!target) return;
    const action = target.dataset.action;
    if (action === 'task-source') { event.stopPropagation(); ui.taskSource = target.dataset.source; ctx.render(); return; }
    if (action === 'task-filters-clear') { event.stopPropagation(); ui.taskFilter = ''; ui.taskState = 'open'; ui.taskAgent = ''; ui.taskPriority = ''; for (const key of Object.keys(filterPick)) delete ui.picks?.[key]; ctx.render(); return; }
    const task = current(); if (!task) return;
    if (action === 'lt-check-remove') { event.stopPropagation(); void save({ checklist: task.checklist.filter((_, index) => index !== Number(target.dataset.index)) }); }
    else if (action === 'lt-block-remove') { event.stopPropagation(); void save({ blockedBy: (task.blockedBy || []).filter(id => id !== target.dataset.id) }); }
    else if (action === 'lt-unparent') { event.stopPropagation(); void save({ parentTaskId: '' }); }
    else if (action === 'lt-sub-remove') { event.stopPropagation(); try { await api(`/local-tasks/${encodeURIComponent(target.dataset.id)}`, { method: 'PUT', data: { parentTaskId: '' } }); await refresh({ full: true }); } catch (error) { toast(error.message, true); } }
    else if (action === 'lt-delete') {
      event.stopPropagation(); if (!await askConfirm(t`Delete #${task.taskNumber}?\n\nIts comments go with it.`, { ok: t('Delete') })) return;
      try { await api(`/local-tasks/${encodeURIComponent(task.id)}`, { method: 'DELETE' }); ctx.open('tasks'); } catch (error) { toast(error.message, true); }
    } else if (action === 'lt-start') {
      event.stopPropagation();
      try { await api(`/specialists/${task.assignee}/assign`, { method: 'POST', data: { taskId: task.id, roomId: '' } }); toast(t('Started.')); await refresh(); } catch (error) { toast(error.message, true); }
    }
  }, true);
}

// ---------- where tasks come from: Rex Desk (built in), and the connected apps (Settings, Connectors) ----------
const SERVICE = { orbit: 'Orbit', flow: 'Flow', morningmate: 'Morningmate' };
document.addEventListener('click', event => { const button = event.target.closest?.('[data-action="task-connect"]'); if (!button) return; event.stopPropagation(); const ctx = window.__rexCtx; if (ctx) ctx.openSettings('connectors'); }, true);

// Media, Files and Links tabs, each with how many there are.
export function sharedTabButtons(shared, tab, action = 'side-tab', pinned = 0) {
  const count = { ...sharedCount(shared), pinned };
  return [['media', t('Media')], ['files', t('Files')], ['links', t('Links')], ['pinned', t('Pinned')]].map(([key, label]) => `<button type="button" class="tab ${tab === key ? 'on' : ''}" data-action="${action}" data-tab="${key}">${label}${count[key] ? `<span class="tcount quiet">${count[key]}</span>` : ''}</button>`).join('');
}

// The task connectors, as cards at the top of Tasks: Rex Desk (built in), Flow, Morningmate and Orbit.
// A connected one shows how many tasks it brought in and filters the list when clicked; the others offer to connect.
function connectorsHtml(ctx, tasks) {
  const { ui, esc } = ctx, sources = ui.snap.config?.sources || [], syncs = new Map((ui.snap.sync || []).map(item => [item.sourceId, item])), pick = ui.taskSource || 'all';
  const count = id => tasks.filter(task => id === 'local' ? task.local : task.sourceId === id).length, many = id => count(id) === 1 ? t`${count(id)} task` : t`${count(id)} tasks`;
  const card = ({ id, mark, name, kind, detail, bad = false, action }) => `<div class="cn-card${pick === id ? ' on' : ''}${id ? '' : ' off'}">${id ? `<button type="button" class="cn-main" data-action="task-source" data-source="${esc(id)}" aria-pressed="${pick === id}">` : '<div class="cn-main">'}<span class="src-mark ${esc(mark)}" aria-hidden="true">${esc(kind[0])}</span><span class="cn-text"><b>${esc(name)}</b><small class="${bad ? 'bad' : ''}">${esc(detail)}</small></span>${id ? '</button>' : '</div>'}${action || ''}</div>`;
  const cards = [card({ id: 'local', mark: 'local', name: t('Rex Desk tasks'), kind: t('Rex'), detail: t`Built in · ${many('local')}` })];
  for (const source of sources) {
    const sync = syncs.get(source.id);
    cards.push(card({ id: source.id, mark: source.type, name: source.name, kind: SERVICE[source.type] || source.type,
      detail: sync?.error ? t(sync.error) : `${SERVICE[source.type] || source.type} · ${many(source.id)}${sync?.at ? '' : ' · not synced yet'}`, bad: Boolean(sync?.error),
      action: `<button type="button" class="btn small quiet" data-action="task-connect">${t`Manage`}</button>` }));
  }
  return `<section class="cn"><div class="cn-head"><h2>${t`Connectors`}</h2><button type="button" class="btn small" data-action="task-connect">${sources.length ? t('Manage connectors') : t('Add connector')}</button></div><div class="cn-grid">${cards.join('')}</div></section>`;
}

// ---------- away mode: the agents keep going while you are away ----------
function awayDialog(ctx, room) {
  const { esc, api, toast, refresh } = ctx;
  const back = document.createElement('div'); back.className = 'dialog-back';
  back.innerHTML = `<form class="dialog away-dialog"><h2>${t`Away mode`}</h2>
    <p class="muted">${t`The agents in ${esc(room.name)} find unfinished tasks, try to finish them, and work together with each other while you are away. ${esc(room.members.some(member => member.id === 'main') ? t('Rex Agent') : room.members[0]?.name || t('The first agent'))} leads: it checks in on a schedule and hands out the next step. Risky things (push, merge, deleting data, production, messages to other people) wait for you. Writing in the room ends it, and you get a "While you were away" summary.`}</p>
    <label>${t`What should they work on? (optional)`}<textarea name="goal" rows="2" maxlength="600" placeholder="${t`Leave empty to let them find unfinished tasks. Or: finish the database move, then test the login`}"></textarea></label>
    <div class="away-row"><label>${t`For`}<select name="hours"><option value="0">${t`Until I am back`}</option><option value="1">${t`1 hour`}</option><option value="3">${t`3 hours`}</option><option value="8" selected>${t`8 hours`}</option><option value="24">${t`24 hours`}</option></select></label>
    <label>${t`Check in every`}<select name="every"><option value="auto" selected>${t`Auto: the lead decides`}</option><option value="10">${t`10 minutes`}</option><option value="30">${t`30 minutes`}</option><option value="60">${t`1 hour`}</option><option value="120">${t`2 hours`}</option></select></label></div>
    <div class="row"><button class="btn primary">${t`Start away mode`}</button><button type="button" class="btn" data-close>${t`Cancel`}</button></div></form>`;
  document.body.append(back); back.querySelector('textarea').focus();
  back.addEventListener('click', event => { if (event.target === back || event.target.closest('[data-close]')) back.remove(); });
  back.querySelector('form').addEventListener('submit', async event => {
    event.preventDefault(); const data = Object.fromEntries(new FormData(event.target));
    try { await api(`/rooms/${room.id}/away`, { method: 'PUT', data: { on: true, goal: data.goal, hours: Number(data.hours), every: data.every === 'auto' ? 'auto' : Number(data.every) } }); back.remove(); toast(t('Away mode is on. See you later.')); await refresh(); }
    catch (error) { toast(error.message, true); }
  });
}
document.addEventListener('click', async event => {
  const button = event.target.closest?.('[data-action="away-start"],[data-action="away-stop"],[data-action="room-end"]'); if (!button) return;
  event.stopPropagation(); const ctx = window.__rexCtx; if (!ctx) return;
  const room = (ctx.ui.snap.rooms || []).find(item => item.id === ctx.ui.view.id); if (!room) return;
  if (button.dataset.action === 'room-end') { try { await ctx.api(`/rooms/${room.id}/end`, { method: 'POST', data: {} }); ctx.toast(t('Meeting ended. The room stays.')); await ctx.refresh(); } catch (error) { ctx.toast(error.message, true); } return; }
  if (button.dataset.action === 'away-start') return awayDialog(ctx, room);
  try { await ctx.api(`/rooms/${room.id}/away`, { method: 'PUT', data: { on: false } }); await ctx.refresh(); } catch (error) { ctx.toast(error.message, true); }
}, true);



