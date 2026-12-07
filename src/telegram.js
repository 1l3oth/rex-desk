// The bot token stays server-side (encrypted connector secret); agents never see it and it never appears in logs or chat.
import { randomInt, randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { SKIPPED, botIdOf, botReader, endBotRead, noteBotAnswer, readBot, savedBot } from './bot-use.js';

const API = 'https://api.telegram.org';
// Only the chat that sends the code can be linked, so a stranger pressing Start is never linked; no look-alike letters, 10 minutes.
const LINK_PAGES = 20;
const INBOX_MAX = 50;
const PAIR_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', PAIR_LENGTH = 6, PAIR_TTL_MS = 10 * 60 * 1000;
const newPairCode = () => Array.from({ length: PAIR_LENGTH }, () => PAIR_ALPHABET[randomInt(PAIR_ALPHABET.length)]).join('');
const codeIn = text => String(text || '').trim().replace(/^\/start(@\w+)?\s*/i, '').trim().toUpperCase();
export const pendingPairCode = values => (values?.pairCode && Number(values.pairUntil) > Date.now() ? values.pairCode : '');
const chatNameOf = chat => [chat.first_name, chat.last_name].filter(Boolean).join(' ') || (chat.username ? `@${chat.username}` : String(chat.id));
const clip = (text, size = 3800) => { const value = String(text ?? ''); return value.length > size ? `${value.slice(0, size - 1)}…` : value; };
export function splitReply(text, size = 3800, maxParts = 4) {
  const parts = []; let rest = String(text ?? '').trim();
  while (rest && parts.length < maxParts) {
    if (rest.length <= size) { parts.push(rest); break; }
    if (parts.length === maxParts - 1) { parts.push(clip(rest, size)); break; }
    const window = rest.slice(0, size);
    const cut = [window.lastIndexOf('\n\n'), window.lastIndexOf('\n'), window.lastIndexOf(' ')].find(at => at > size / 2) ?? size;
    parts.push(rest.slice(0, cut).trim()); rest = rest.slice(cut).trim();
  }
  return parts.filter(Boolean);
}
export const OWN_BOT = "Nothing was sent: this is a chat of an agent's own Telegram bot, and desk_telegram only uses the personal bot. If you are answering a message from your bot, just reply: your final answer is sent back to that chat by itself. To send your bot's owner another message, use desk_text_person.";
// What Telegram gets when an answer sent from there cannot be used. Why stays in the app.
export const ANSWER_FAILED = 'I could not use that answer. Please answer it in Rex Desk.';
// What Telegram gets when a turn fails. The error itself stays in the app: it can hold account, request or file details.
export const TURN_FAILED = "I couldn't answer just now. Please send your message again in a little while.";
// The tag (tg:N) lets an agent text exactly that chat via desk_telegram; the app chat hides that line (hideTelegramTag).
export const fromTelegram = (text, key, source = '') => source ? `[Telegram #${key}] ${source}\n${text}` : `[Telegram #${key}] ${text}`;
export const hideTelegramTag = text => String(text ?? '').replace(/^(\[Telegram #[0-9a-f]{12}\]) Telegram, [^\n]*\(tg:\d+\)\n/gm, '$1 ');
export const telegramKey = entry => String(entry ?? '').match(/^\[Telegram #([0-9a-f]{12})\]/)?.[1] || '';
// Telegram lets a bot download files up to 20 MB.
const MAX_DOWNLOAD = 20 * 1024 * 1024;
// A turn started from Telegram sends its final reply back for this long; a turn that never ends does not hold the mark forever.
const TURN_TTL_MS = 2 * 60 * 60 * 1000;
const attachedBlock = files => (files.length ? `\n\nAttached files (read them from these paths):\n${files.map(file => `- ${file}`).join('\n')}` : '');
export const BOT_COMMANDS = [
  { command: 'agents', description: 'Pick which agent you talk to' },
  { command: 'status', description: 'See what the team is doing' },
  { command: 'help', description: 'How this chat works' },
];
const HELP_TEXT = ['Rex Desk on Telegram', '',
  'Just send a message: it goes to the agent you last talked with (Rex Agent at first), and its answer comes back here.',
  'Reply to an agent message to answer that agent. Voice notes, photos and files are passed on too.', '',
  '/agents  pick which agent you talk to', '/status  see what the team is doing', '/help  this message'].join('\n');
const OPEN_TEAM_STATES = new Set(['queued', 'working', 'needs-manager']);
const safeName = name => path.basename(String(name || 'file')).replace(/[^\p{L}\p{N}._ -]+/gu, '_').slice(0, 120) || 'file';

export const telegramLink = store => savedBot(store, 'telegram');

function saveValues(store, linkId, values) {
  store.put('secret', `connector:${linkId}`, store.encrypt(JSON.stringify(values)));
}

// The getUpdates offset belongs to one bot: a removed or replaced connection's offset is never reused.
const offsetFor = (store, linkId) => { const state = store.get('telegram', 'state'); return state?.linkId === linkId ? Number(state.offset) || 0 : 0; };
const saveOffset = (store, linkId, offset) => store.put('telegram', 'state', { id: 'state', linkId, offset });
const PERSONAL = { connectorId: 'telegram' };
const botOf = values => String(values.botId || botIdOf(values.botToken));
// Telegram's own error code goes with the error, so a turned-down token (401, 404) is told apart from a network error.
const failure = (data, method) => Object.assign(new Error(data.description || `Telegram ${method} failed`), { code: Number(data.error_code) || 0 });

export class TelegramBridge {
  constructor(desk, { fetcher = fetch, transcribe = null } = {}) {
    this.desk = desk; this.store = desk.store; this.fetcher = fetcher; this.transcribe = transcribe;
    this.running = false; this.polling = false; this.retryMs = 1000;
  }

  async call(token, method, params = {}, { timeoutMs = 15000 } = {}) {
    const response = await this.fetcher(`${API}/bot${token}/${method}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(params),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const data = await response.json().catch(() => ({}));
    if (!data.ok) throw failure(data, method);
    return data.result;
  }

  // A one-shot getUpdates looks for the code while no chat is linked (the poll idles, so no 409); on Relink the poll loop sees it.
  async link(linkId = '') {
    const found = telegramLink(this.store);
    if (!found) throw new Error('Connect the bot token first.');
    const { link } = found; let { values } = found;
    if (linkId && link.id !== linkId) throw new Error('That Telegram connection is gone.');
    // The bot is read by another saved use (bot-use.js): its poll would take the code, so pairing waits for that one to go.
    const { readBy } = botReader(this.store, PERSONAL);
    if (readBy) throw new Error(`This bot is also saved as ${readBy.kind === 'bugs' ? 'the bug report bot' : readBy.name ? `${readBy.name}'s own bot` : "another agent's own bot"}, which reads its messages. Disconnect it there, or make a separate bot in @BotFather.`);
    let code = pendingPairCode(values);
    const waiting = current => ({ linked: false, code: current, hint: `Send ${current} to your bot in Telegram, then tap Link again.` });
    if (!code) {
      code = newPairCode(); values = { ...values, pairCode: code, pairUntil: Date.now() + PAIR_TTL_MS };
      saveValues(this.store, link.id, values); this.store.emit?.('change', { kind: 'connector' });
      return waiting(code);
    }
    if (values.chatId) return waiting(code);
    // Read batch by batch until the code or the queue end (capped pages); skipped messages go nowhere as nothing is linked.
    // Each read waits for other reads of this bot (readBot), and the connection must still be waiting to pair.
    const still = () => { const now = telegramLink(this.store); return now?.link?.id === link.id && now.values.botToken === values.botToken && !now.values.chatId && !botReader(this.store, PERSONAL).readBy; };
    const once = (offset, bot) => readBot(this.store, bot, PERSONAL, new AbortController(), async signal => {
      try { const result = await this.callAbortable(values.botToken, 'getUpdates', { offset, timeout: 0, limit: 100 }, 10000, AbortSignal.any([signal, AbortSignal.timeout(10000)])); noteBotAnswer(this.store, PERSONAL, values.botToken); return result; }
      catch (error) { noteBotAnswer(this.store, PERSONAL, values.botToken, error); throw error; }
    }, still);
    let offset = offsetFor(this.store, link.id);
    for (let page = 0; page < LINK_PAGES; page++) {
      const updates = await once(offset, botOf(values));
      if (updates === SKIPPED) throw new Error('The Telegram connection changed while it was pairing. Tap Link again.');
      if (!updates.length) break;
      const hit = updates.find(update => { const item = update.message || update.edited_message; return item?.chat?.type === 'private' && codeIn(item.text) === code; });
      // Only up to the code is used up: what the person sent after it stays for the poll loop.
      offset = (hit || updates[updates.length - 1]).update_id + 1;
      saveOffset(this.store, link.id, offset);
      if (hit) {
        const message = hit.message || hit.edited_message;
        const name = this.pair(link.id, values, message.chat);
        this.kick();
        return { linked: true, name };
      }
    }
    return waiting(code);
  }

  pair(linkId, values, chat) {
    const name = chatNameOf(chat), { pairCode, pairUntil, ...rest } = values;
    saveValues(this.store, linkId, { ...rest, chatId: chat.id, chatName: name });
    this.store.emit?.('change', { kind: 'connector' });
    return name;
  }

  linkedName() { return telegramLink(this.store)?.values?.chatName || ''; }

  // The Telegram turn is marked answered only after Telegram took the message, so a failed send still gets the end-of-turn reply.
  async sendFromAgent(agentId, name, text, { runId = '', tag = '' } = {}) {
    const found = telegramLink(this.store);
    const wanted = String(tag || '').trim().toLowerCase(), chat = wanted ? this.store.list('tgchat').find(item => item.tag === wanted) : null;
    // A chat with an agent's own bot (src/agent-bots.js), or a turn it started, never goes over to the personal bot.
    const turnNow = runId ? this.store.get('tgturn', runId) : null;
    if ([chat?.linkId, turnNow?.linkId].some(link => String(link || '').startsWith('agentbot:'))) throw new Error(OWN_BOT);
    if (tag) {
      if (!chat) throw new Error(`There is no Telegram chat tagged ${tag}.`);
      if (!found?.values?.chatId || found.link.id !== chat.linkId || String(found.values.chatId) !== chat.chatId) throw new Error(`The Telegram chat ${chat.tag} is no longer linked, so nothing was sent.`);
    }
    if (!found) throw new Error('Telegram is not connected. Add it in Settings -> Connectors.');
    if (!found.values.chatId) throw new Error('Telegram is connected but not linked yet. Open the bot, press Start, and tap Link in Settings.');
    await this.sendParts(found, agentId, name, text);
    const turn = runId ? this.store.get('tgturn', runId) : null;
    if (turn && !turn.sent) this.store.put('tgturn', runId, { ...turn, sent: true });
    return { sent: true };
  }
  async sendParts(found, agentId, name, text) {
    const parts = splitReply(String(text || '').trim(), 3800 - String(name).length - 1);
    for (const [index, part] of parts.entries()) {
      const message = await this.call(found.values.botToken, 'sendMessage', { chat_id: found.values.chatId, text: clip(index ? part : `${name}\n${part}`) });
      if (message?.message_id) this.store.put('tgmsg', String(message.message_id), { id: String(message.message_id), kind: 'agent', agentId, linkId: found.link.id, at: new Date().toISOString() });
    }
    this.noteLastAgent(found, agentId);
  }
  noteLastAgent(found, agentId) { if (agentId && found) this.store.put('telegram', 'last', { id: 'last', agentId, linkId: found.link.id, at: new Date().toISOString() }); }
  lastAgent(found) {
    const last = this.store.get('telegram', 'last');
    if (!last?.agentId || last.linkId !== found.link.id) return 'main';
    return last.agentId === 'main' || this.store.get('specialist', last.agentId) ? last.agentId : 'main';
  }

  async onTurnResult(runId, text) {
    const turn = this.store.get('tgturn', runId); if (!turn) return;
    this.store.delete('tgturn', runId);
    if (turn.sent || Date.now() - Date.parse(turn.at) > TURN_TTL_MS || !String(text || '').trim()) return;
    if (String(turn.linkId).startsWith('agentbot:')) { try { await this.desk.agentBots?.reply(turn, text); } catch (error) { this.store.event?.('', 'telegram-error', { message: `agent bot reply: ${error.message}` }, true); } return; }
    const found = telegramLink(this.store);
    // Only to the chat the message came from: a Relink keeps the connection but may link another chat, which never gets it.
    if (!found?.values?.chatId || found.link.id !== turn.linkId || String(found.values.chatId) !== String(turn.chatId ?? '')) return;
    const name = turn.agentId === 'main' ? 'Rex Agent' : this.store.get('specialist', turn.agentId)?.name || 'Agent';
    try { await this.sendParts(found, turn.agentId, name, text); }
    catch (error) { this.store.event?.('', 'telegram-error', { message: `reply: ${error.message}` }, true); }
  }

  // Best-effort: a failure never blocks the ask in the app.
  async onAsk(interaction) {
    try {
      const found = telegramLink(this.store);
      if (!found?.values?.chatId) return;
      if (interaction.method !== 'desk' || !['question', 'approval'].includes(interaction.kind)) return;
      const who = this.agentForRun(interaction.runId);
      const schema = interaction.request?.requestedSchema || {};
      const buttons = this.askButtons(interaction.id, interaction.kind, schema);
      const needsText = !buttons.length;
      const head = `${who.name} ${interaction.kind === 'approval' ? 'needs your OK' : 'asks'}:`;
      const foot = needsText ? '\n\nReply to this message with your answer.' : '';
      const message = await this.call(found.values.botToken, 'sendMessage', {
        chat_id: found.values.chatId, text: clip(`${head}\n${interaction.title}${foot}`),
        ...(buttons.length ? { reply_markup: { inline_keyboard: buttons } } : {}),
      });
      if (message?.message_id) this.store.put('tgmsg', String(message.message_id), { id: String(message.message_id), kind: 'ask', interactionId: interaction.id, agentId: who.id, field: this.answerField(schema), linkId: found.link.id, at: new Date().toISOString() });
      this.noteLastAgent(found, who.id);
    } catch { /* the app's Needs you still has the question; Telegram is a bonus channel */ }
  }

  askButtons(interactionId, kind, schema) {
    const props = schema.properties || {};
    for (const property of Object.values(props)) {
      const choices = property.enum ? property.enum.map(value => ({ value, label: value })) : (property.options || []).map(option => ({ value: option.label, label: option.label }));
      if (choices.length) return choices.slice(0, 8).map((choice, index) => [{ text: clip(choice.label, 60), callback_data: `${interactionId}:o:${index}` }]);
    }
    if (kind === 'approval') return [[{ text: 'Approve', callback_data: `${interactionId}:accept` }, { text: 'No', callback_data: `${interactionId}:decline` }]];
    return [];
  }

  answerField(schema) { const keys = Object.keys(schema.properties || {}); return keys[0] || 'answer'; }

  start() { if (this.running) return; this.running = true; this.loopDone = this.loop(); }
  async stop() { this.running = false; this.abort?.abort(); this.wake?.(); await this.loopDone; this.loopDone = null; }
  kick() { /* wake an idling loop promptly after a link */ this.wake?.(); }
  // A poll still out on the old token is cancelled, so a use that reads the same bot next never asks beside it.
  async interrupt() { await endBotRead(this.store, PERSONAL); this.wake?.(); }

  async loop() {
    while (this.running) {
      const found = telegramLink(this.store);
      // Idle (no getUpdates) until a chat is linked, so the Link button's one-shot getUpdates never hits a 409 conflict.
      if (!found?.values?.chatId) { await this.sleep(8000); continue; }
      // Another use of the same bot reads it (bot-use.js botReader): wait, and read it once that one is disconnected.
      if (!botReader(this.store, PERSONAL).reads) { await this.sleep(this.waitMs ?? 3000); continue; }
      await this.ensureCommands(found);
      try {
        const offset = offsetFor(this.store, found.link.id);
        const abort = this.abort = new AbortController(), token = found.values.botToken;
        // Once it holds the bot: still the same paired connection, and still this use's bot to read.
        const still = () => { const now = telegramLink(this.store); return now?.link?.id === found.link.id && now.values.botToken === token && Boolean(now.values.chatId) && botReader(this.store, PERSONAL).reads; };
        const updates = await readBot(this.store, botOf(found.values), PERSONAL, abort, async signal => {
          try { const result = await this.callAbortable(token, 'getUpdates', { offset, timeout: 45, allowed_updates: ['message', 'callback_query'] }, 55000, AbortSignal.any([signal, AbortSignal.timeout(55000)])); noteBotAnswer(this.store, PERSONAL, token); return result; }
          catch (error) { if (!signal.aborted) noteBotAnswer(this.store, PERSONAL, token, error); throw error; }
        }, still);
        if (updates === SKIPPED) continue;
        for (const update of updates) {
          if (!this.running) break;
          // The link is read fresh per update (a Relink may land mid-poll); after a removal the rest of the batch is from the old bot: dropped.
          const current = telegramLink(this.store);
          if (current?.link?.id !== found.link.id) break;
          try { await this.handleUpdate(update, current); } catch (error) { this.store.event?.('', 'telegram-error', { message: error.message }, true); }
          saveOffset(this.store, found.link.id, Math.max(offset, update.update_id + 1));
        }
      } catch (error) {
        if (!this.running) break;
        // 409 (another getUpdates in flight) or a network blip: back off and retry.
        await this.sleep(5000);
      }
    }
    this.polling = false;
  }

  // Set once per linked bot at start or link; a failure is retried next start, chatting works without it.
  async ensureCommands(found) {
    if (this.commandsFor === found.link.id) return;
    this.commandsFor = found.link.id;
    try { await this.call(found.values.botToken, 'setMyCommands', { commands: BOT_COMMANDS }); }
    catch (error) { this.store.event?.('', 'telegram-error', { message: `command menu: ${error.message}` }, true); }
  }

  sleep(ms) { return new Promise(resolve => { const timer = setTimeout(resolve, ms); timer.unref?.(); this.wake = () => { clearTimeout(timer); this.wake = null; resolve(); }; }); }
  async callAbortable(token, method, params, timeoutMs, signal) {
    const response = await this.fetcher(`${API}/bot${token}/${method}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(params), signal: signal || AbortSignal.timeout(timeoutMs) });
    const data = await response.json().catch(() => ({}));
    if (!data.ok) throw failure(data, method);
    return data.result;
  }

  // Records from a removed or replaced connection never match: another bot reuses the same message numbers.
  sentMessage(found, messageId) {
    const record = messageId == null ? null : this.store.get('tgmsg', String(messageId));
    return record && record.linkId === found.link.id ? record : null;
  }

  async handleUpdate(update, found) {
    if (update.callback_query) return this.handleCallback(update.callback_query, found);
    const message = update.message || update.edited_message;
    if (!message) return;
    const code = pendingPairCode(found.values);
    if (code && message.chat?.type === 'private' && codeIn(message.text) === code) {
      const name = this.pair(found.link.id, found.values, message.chat);
      return this.call(found.values.botToken, 'sendMessage', { chat_id: message.chat.id, text: clip(`Linked to Rex Desk as ${name}.`) }).catch(() => {});
    }
    if (String(message.chat?.id) !== String(found.values.chatId)) return;
    if (message.voice || message.audio) return this.handleVoice(message, found);
    if (message.photo || message.document || message.video || message.animation) return this.handleFile(message, found);
    const text = String(message.text || '').trim();
    if (!text) return;
    const context = this.sentMessage(found, message.reply_to_message?.message_id);
    if (context?.kind === 'ask') return this.answerAsk(context.interactionId, context.field, text, found, message.message_id);
    if (text.startsWith('/')) return this.handleCommand(text, found); // commands are answered here, never routed to an agent
    return this.routeToAgent(this.targetFor(message, found), text, found);
  }

  targetFor(message, found) {
    const context = this.sentMessage(found, message.reply_to_message?.message_id);
    if (context?.agentId) return context.agentId;
    return this.lastAgent(found);
  }

  async handleCommand(text, found) {
    const command = text.slice(1).split(/[\s@]/)[0].toLowerCase();
    const say = (body, extra = {}) => this.call(found.values.botToken, 'sendMessage', { chat_id: found.values.chatId, text: clip(body), ...extra });
    if (command === 'help' || command === 'start') return say(HELP_TEXT).catch(() => {});
    if (command === 'status') return say(this.statusText()).catch(() => {});
    if (command === 'agents') {
      const agents = this.agentChoices(), current = this.lastAgent(found);
      const buttons = agents.map(agent => [{ text: `${agent.id === current ? '* ' : ''}${agent.name}`.slice(0, 60), callback_data: `agent=${agent.id}`.slice(0, 64) }]);
      const message = await say(`You are talking with ${this.agentName(current)}. Pick who gets your next messages:`, { reply_markup: { inline_keyboard: buttons } }).catch(() => null);
      if (message?.message_id) this.store.put('tgmsg', String(message.message_id), { id: String(message.message_id), kind: 'agents', linkId: found.link.id, at: new Date().toISOString() });
      return;
    }
    return say('I do not know that command. Send /help to see what I can do.').catch(() => {});
  }
  agentChoices() {
    const others = this.store.list('specialist').filter(agent => agent.id !== 'main' && agent.kind !== 'main' && agent.name)
      .sort((left, right) => String(left.name).localeCompare(String(right.name)));
    return [{ id: 'main', name: 'Rex Agent' }, ...others.map(agent => ({ id: agent.id, name: agent.name }))];
  }
  agentName(agentId) { return agentId === 'main' ? 'Rex Agent' : this.store.get('specialist', agentId)?.name || 'Rex Agent'; }
  statusText() {
    const live = this.desk.live, teamTasks = this.store.list('team-task').filter(item => OPEN_TEAM_STATES.has(item.state));
    const lines = this.agentChoices().map(agent => {
      const record = agent.id === 'main' ? this.store.get('specialist', 'main') : this.store.get('specialist', agent.id);
      const busy = Boolean(record?.runId && live?.has?.(record.runId));
      const open = teamTasks.filter(item => item.workerId === agent.id).length;
      return `${agent.name}: ${busy ? 'working' : 'free'}${open ? `, ${open} open ${open === 1 ? 'task' : 'tasks'}` : ''}`;
    });
    const waiting = this.store.list('interaction').filter(item => item.state === 'pending').length;
    return ['Team status', ...lines, waiting ? `${waiting} ${waiting === 1 ? 'question waits' : 'questions wait'} for you in Needs you.` : 'Nothing waits for you.'].join('\n');
  }
  async pickAgent(query, found, agentId, ack) {
    const origin = query.message;
    if (!origin || String(origin.chat?.id) !== String(found.values.chatId)) return ack();
    if (this.sentMessage(found, origin.message_id)?.kind !== 'agents') return ack();
    if (agentId !== 'main' && !this.store.get('specialist', agentId)) return ack('That agent is gone');
    this.noteLastAgent(found, agentId);
    await ack(`Now talking with ${this.agentName(agentId)}`);
    await this.call(found.values.botToken, 'editMessageText', { chat_id: origin.chat.id, message_id: origin.message_id, text: `You are talking with ${this.agentName(agentId)}. Your next messages go there.`, reply_markup: { inline_keyboard: [] } }).catch(() => {});
  }

  async handleCallback(query, found) {
    const data = String(query.data || ''), token = found.values.botToken;
    const ack = (text = '') => this.call(token, 'answerCallbackQuery', { callback_query_id: query.id, ...(text ? { text } : {}) }).catch(() => {});
    if (data.startsWith('agent=')) return this.pickAgent(query, found, data.slice(6), ack);
    const colon = data.indexOf(':'); if (colon < 0) return ack();
    const interactionId = data.slice(0, colon), rest = data.slice(colon + 1);
    // The press must come from the linked chat, on the message that carried this question.
    const origin = query.message;
    if (!origin || String(origin.chat?.id) !== String(found.values.chatId)) return ack();
    const sentAsk = this.sentMessage(found, origin.message_id);
    if (sentAsk?.kind !== 'ask' || sentAsk.interactionId !== interactionId) return ack();
    const interaction = this.store.get('interaction', interactionId);
    if (!interaction || interaction.state !== 'pending') { await ack('Already answered'); return this.clearButtons(query, token); }
    let answer;
    if (rest === 'accept') answer = { action: 'accept', content: {} };
    else if (rest === 'decline') answer = { action: 'decline' };
    else if (rest.startsWith('o:')) {
      const schema = interaction.request?.requestedSchema || {}, field = this.answerField(schema), property = schema.properties?.[field] || {};
      const choices = property.enum ? property.enum.slice() : (property.options || []).map(option => option.label);
      const value = choices[Number(rest.slice(2))];
      if (value === undefined) return ack();
      answer = { action: 'accept', content: { [field]: value } };
    } else return ack();
    try { this.desk.answer(interactionId, answer); await ack('Sent'); } catch (error) { this.answerError(error); await ack(ANSWER_FAILED); }
    return this.clearButtons(query, token);
  }

  clearButtons(query, token) {
    const message = query.message; if (!message) return;
    return this.call(token, 'editMessageReplyMarkup', { chat_id: message.chat.id, message_id: message.message_id, reply_markup: { inline_keyboard: [] } }).catch(() => {});
  }

  answerAsk(interactionId, field, text, found, replyToId) {
    const interaction = this.store.get('interaction', interactionId);
    if (!interaction || interaction.state !== 'pending') return this.call(found.values.botToken, 'sendMessage', { chat_id: found.values.chatId, text: 'That question was already answered.', reply_to_message_id: replyToId }).catch(() => {});
    try { this.desk.answer(interactionId, { action: 'accept', content: { [field || 'answer']: text } }); }
    catch (error) { this.answerError(error); return this.call(found.values.botToken, 'sendMessage', { chat_id: found.values.chatId, text: ANSWER_FAILED, reply_to_message_id: replyToId }).catch(() => {}); }
  }
  answerError(error) { this.store.event?.('', 'telegram-error', { message: `answer: ${error.message}` }, true); }

  // Each message gets its own id in its mark ([Telegram #id]) and a tgqueued record before the turn is asked, so identical words from two chats never mix.
  async routeToAgent(agentId, text, found = telegramLink(this.store), preview = text) {
    if (agentId === 'main') this.desk.specialists.ensureMain();
    const tag = found?.values?.chatId ? this.chatTag(found.link.id, found.values.chatId) : '';
    const key = randomUUID().replaceAll('-', '').slice(0, 12), prompt = fromTelegram(text, key, tag ? `Telegram, ${String(found.values.chatName || 'the person').replace(/\s+/g, ' ').slice(0, 40)} (${tag})` : '');
    const replyTo = found?.values?.chatId ? { agentId, linkId: found.link.id, chatId: String(found.values.chatId), at: new Date().toISOString(), keys: [key] } : null;
    if (replyTo) this.store.put('tgqueued', key, { id: key, ...replyTo, keys: undefined });
    try { await this.desk.specialistTurn(agentId, { prompt, ...(replyTo ? { telegram: replyTo } : {}) }); }
    catch (error) { this.store.delete('tgqueued', key); throw error; }
    this.noteLastAgent(found, agentId);
    if (found?.values?.chatId) this.noteInbox(agentId, found, tag, preview);
  }

  noteInbox(agentId, found, tag, text, { roomId = '' } = {}) {
    const id = randomUUID().replaceAll('-', '').slice(0, 12);
    const chatName = String(found.values.chatName || 'Telegram').replace(/\s+/g, ' ').slice(0, 60);
    const words = String(text ?? '').replace(/\s+/g, ' ').trim();
    this.store.put('tginbox', id, { id, agentId, ...(roomId ? { roomId } : {}), chatName, tag: tag || '', text: clip(words, 180), at: new Date().toISOString(), read: false });
    const rows = this.store.list('tginbox').sort((a, b) => String(a.at).localeCompare(String(b.at)));
    for (const row of rows.slice(0, Math.max(0, rows.length - INBOX_MAX))) this.store.delete('tginbox', row.id);
  }
  inboxView() {
    const mainRun = this.store.list('run').find(run => run.main);
    const runFor = agentId => agentId === 'main' ? (mainRun?.id || '') : (this.store.get('specialist', agentId)?.runId || '');
    return this.store.list('tginbox').sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, INBOX_MAX)
      .map(row => ({ id: row.id, agentId: row.agentId, runId: runFor(row.agentId), roomId: row.roomId || '', chatName: row.chatName, tag: row.tag || '', text: row.text, at: row.at, read: Boolean(row.read) }));
  }
  markInboxRead(id, read = true) {
    if (id === 'all') { for (const row of this.store.list('tginbox')) if (Boolean(row.read) !== Boolean(read)) this.store.put('tginbox', row.id, { ...row, read: Boolean(read) }); return { ok: true }; }
    const row = this.store.get('tginbox', id); if (!row) return { ok: false };
    this.store.put('tginbox', id, { ...row, read: Boolean(read) }); return { ok: true };
  }
  chatTag(linkId, chatId) {
    const id = `${linkId}:${chatId}`, saved = this.store.get('tgchat', id); if (saved?.tag) return saved.tag;
    const next = Number(this.store.get('telegram', 'tags')?.next) || 1;
    this.store.put('telegram', 'tags', { id: 'tags', next: next + 1 });
    this.store.put('tgchat', id, { id, tag: `tg:${next}`, linkId, chatId: String(chatId) });
    return `tg:${next}`;
  }
  // Matched by the id in its mark, never by its words.
  queuedChat(runId, entry) {
    const key = telegramKey(entry), item = key ? this.store.get('tgqueued', key) : null;
    return item ? `${item.linkId}:${item.chatId}` : '';
  }
  // The chat the run's current turn answers ('' for an app turn): a Telegram turn takes nothing in mid-turn.
  turnChat(runId) { const turn = this.store.get('tgturn', runId); return turn ? `${turn.linkId}:${turn.chatId}` : ''; }
  batchReplyTo(runId, entries = []) {
    const items = entries.map(telegramKey).filter(Boolean).map(key => this.store.get('tgqueued', key)).filter(Boolean);
    if (!items.length) return null;
    const { agentId, linkId, chatId, at } = items[0];
    return { agentId, linkId, chatId, at, keys: items.map(item => item.id) };
  }
  // The destination belongs to one turn: a turn without one (app message, resume) clears any left by a failed or stopped turn; attach keeps it.
  onTurnStart(runId, turnId, replyTo, { attach = false } = {}) {
    const old = this.store.get('tgturn', runId);
    if (attach) { if (old) this.store.put('tgturn', runId, { ...old, turnId }); return; }
    if (!replyTo?.chatId) { if (old) this.store.delete('tgturn', runId); return; }
    for (const key of replyTo.keys || []) this.store.delete('tgqueued', key);
    this.store.put('tgturn', runId, { id: runId, turnId, agentId: replyTo.agentId, linkId: replyTo.linkId, chatId: String(replyTo.chatId), at: new Date().toISOString(), sent: false });
  }
  onTurnEnd(runId, turnId) {
    const turn = this.store.get('tgturn', runId); if (!turn || turn.turnId !== turnId) return null;
    this.store.delete('tgturn', runId);
    return { agentId: turn.agentId, linkId: turn.linkId, chatId: turn.chatId, at: turn.at, keys: [] };
  }

  // Tried three times so one network blip no longer loses a voice note.
  async download(found, fileId, name, size = 0) {
    if (size > MAX_DOWNLOAD) return { error: 'it is over 20 MB, which Telegram does not let a bot download' };
    let last = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const file = await this.call(found.values.botToken, 'getFile', { file_id: fileId });
        const response = await this.fetcher(`${API}/file/bot${found.values.botToken}/${file.file_path}`, { signal: AbortSignal.timeout(60000) });
        if (response.ok === false) throw new Error(`HTTP ${response.status}`);
        const buffer = Buffer.from(await response.arrayBuffer());
        const ext = path.extname(String(file.file_path || '')), base = safeName(name);
        return { path: this.saveFile(buffer, path.extname(base) ? base : `${base}${ext}`), buffer };
      } catch (error) { last = error; if (attempt < 2) await new Promise(resolve => setTimeout(resolve, this.retryMs * (attempt + 1))); }
    }
    // The cause (like ECONNRESET) is kept; the token never is: it only sits in the URL, which is not part of the message.
    const reason = [last?.message, last?.cause?.code || last?.cause?.message].filter(Boolean).join(': ') || 'unknown error';
    this.store.event?.('', 'telegram-error', { message: `file download: ${reason}` }, true);
    return { error: `the download from Telegram failed (${reason})` };
  }
  saveFile(buffer, name) {
    const root = this.store.media ? this.store.media('uploads') : path.join(this.store.directory, 'uploads');
    const dir = path.join(root, randomUUID()); mkdirSync(dir, { recursive: true });
    const out = path.join(dir, safeName(name)); writeFileSync(out, buffer); return out;
  }

  async handleFile(message, found) {
    const agentId = this.targetFor(message, found);
    const photo = Array.isArray(message.photo) && message.photo.length ? message.photo[message.photo.length - 1] : null;
    const item = photo || message.document || message.video || message.animation;
    const kind = photo ? 'a photo' : message.document ? 'a file' : 'a video';
    const name = photo ? `photo-${message.message_id || Date.now()}.jpg` : item.file_name || `${message.document ? 'file' : 'video'}-${message.message_id || Date.now()}`;
    const saved = await this.download(found, item.file_id, name, item.file_size || 0);
    const caption = String(message.caption || '').trim();
    const said = `The person sent ${kind}${caption ? ` with this caption: ${caption}` : ' (no caption)'}.`;
    const prompt = saved.path ? `${said}${attachedBlock([saved.path])}` : `${said} It could not be saved: ${saved.error}.`;
    const label = photo ? 'Photo' : message.document ? 'File' : 'Video';
    return this.routeToAgent(agentId, prompt, found, caption ? `${label}: ${caption}` : label);
  }

  // The agent always gets the file path; transcribed when a transcriber is ready, else told plainly why.
  async handleVoice(message, found) {
    const agentId = this.targetFor(message, found);
    const audio = message.voice || message.audio;
    const saved = await this.download(found, audio.file_id, audio.file_name || `voice-${message.message_id || Date.now()}`, audio.file_size || 0);
    let text = '', why = saved.error ? `the audio could not be saved, ${saved.error}` : '';
    if (saved.buffer && !this.transcribe) why = 'no transcriber is set up';
    if (saved.buffer && this.transcribe) {
      try {
        const result = await this.transcribe(saved.buffer, this.store.config().control?.language || 'en');
        text = String(result?.text || '').trim();
        if (!text) why = result?.error || 'the transcriber returned no words';
      } catch (error) { why = error.message; }
    }
    const files = attachedBlock(saved.path ? [saved.path] : []);
    const prompt = text ? `Voice note from the person (transcribed): ${text}${files}` : `The person sent a voice note. It was not transcribed: ${why}.${files}`;
    return this.routeToAgent(agentId, prompt, found, text ? `Voice note: ${text}` : 'Voice note');
  }

  agentForRun(runId) {
    const run = runId && this.store.get('run', runId);
    const id = run?.roomAgent || run?.specialistId || (run?.main ? 'main' : '');
    if (!id || id === 'main') return { id: 'main', name: 'Rex Agent' };
    const agent = this.store.get('specialist', id);
    return { id, name: agent?.name || 'agent' };
  }
}
