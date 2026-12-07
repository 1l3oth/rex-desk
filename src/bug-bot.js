import { createHash, randomBytes } from 'node:crypto';
import { askTypesafe, severityQuestion, severityLabels } from './typesafe.js';
import { SKIPPED, assertBotFree, botIdOf, botReader, endBotRead, noteBotAnswer, readBot, savedBot } from './bot-use.js';

const API = 'https://api.telegram.org';
const CONNECTOR = 'telegram-bugs';

const clip = (text, size = 3800) => { const value = String(text ?? ''); return value.length > size ? `${value.slice(0, size - 1)}…` : value; };
const norm = text => String(text || '').toLowerCase().replace(/\s+/g, ' ').trim();

export const bugBotLink = store => savedBot(store, CONNECTOR);

export const isAllowedGroup = (groups, chatId) => (groups || []).some(group => String(group.id) === String(chatId));

export function mentionsBot(message, botUsername, botId) {
  const handle = `@${String(botUsername || '').toLowerCase()}`;
  const body = String(message?.text ?? message?.caption ?? '');
  const entities = message?.entities || message?.caption_entities || [];
  for (const entity of entities) {
    if (entity.type === 'mention' && body.slice(entity.offset, entity.offset + entity.length).toLowerCase() === handle) return true;
    if (entity.type === 'text_mention' && botId && String(entity.user?.id) === String(botId)) return true;
  }
  return Boolean(botUsername) && body.toLowerCase().includes(handle);
}

export function parseRef(text) {
  const match = /(?:^|\s)#?(\d{1,6})\b/.exec(String(text || '').trim());
  return match ? Number(match[1]) : null;
}

export function extractMedia(message) {
  if (!message) return { kind: 'none' };
  if (Array.isArray(message.photo) && message.photo.length) { const best = message.photo[message.photo.length - 1]; return { kind: 'photo', fileId: best.file_id, size: best.file_size || 0 }; }
  if (message.video) return { kind: 'video', fileId: message.video.file_id, size: message.video.file_size || 0, mime: message.video.mime_type || '' };
  if (message.animation) return { kind: 'video', fileId: message.animation.file_id, size: message.animation.file_size || 0, mime: message.animation.mime_type || '' };
  if (message.document) return { kind: 'document', fileId: message.document.file_id, size: message.document.file_size || 0, mime: message.document.mime_type || '', fileName: message.document.file_name || '' };
  if (message.audio || message.voice) return { kind: 'document', fileId: (message.audio || message.voice).file_id, size: (message.audio || message.voice).file_size || 0, mime: 'audio' };
  if (message.sticker) return { kind: 'sticker', fileId: message.sticker.file_id, size: message.sticker.file_size || 0 };
  return { kind: 'none' };
}

export const MAX_MEDIA_BYTES = 20 * 1024 * 1024;

export function safetyVerdict(message, { isAdmin = false } = {}) {
  if (isAdmin) return { drop: false };
  const media = extractMedia(message);
  if (media.kind === 'document' || media.kind === 'sticker') return { drop: true, reason: 'file-type', warn: 'I keep pictures and short videos only, so I removed that file. Describe the problem and attach a screenshot or a short clip.' };
  if ((media.kind === 'photo' || media.kind === 'video') && media.size > MAX_MEDIA_BYTES) return { drop: true, reason: 'too-big', warn: 'That file is over 20 MB, so I removed it. Please send a smaller screenshot or a short clip.' };
  const entities = message?.entities || message?.caption_entities || [];
  const hasLink = entities.some(entity => entity.type === 'url' || entity.type === 'text_link') || /\bhttps?:\/\/|\bwww\.[a-z0-9-]+\.[a-z]{2,}/i.test(String(message?.text ?? message?.caption ?? ''));
  if (hasLink) return { drop: true, reason: 'link', warn: 'Links are not allowed here from members, so I removed that. Tell me the problem in words.' };
  return { drop: false };
}

export function redact(text) {
  return String(text || '')
    .replace(/\b[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}\b/gi, '[hidden email]')
    // Keys before phone numbers: a long alphanumeric run can contain a digit span a phone rule would otherwise chew into.
    .replace(/\b[A-Za-z0-9_-]{24,}\b/g, '[hidden key]')
    .replace(/(?:\+?\d[\d\s().-]{7,}\d)/g, match => (match.replace(/\D/g, '').length >= 8 ? '[hidden number]' : match));
}

// Typed questions only: no generated text is parsed.
export const bugBotQuestions = {
  kind: { type: 'choice', instructions: 'A customer wrote this in a product support group. What is it?', criteria: {
    bug: 'Something in the product is broken, wrong, or not working as it should',
    feature: 'A request for something new, or a change to how the product works',
    chat: 'Small talk, thanks, a question already answered, or nothing actionable about the product' } },
  severity: severityQuestion,
};
export function sortReport(answers = {}) {
  const kind = answers.kind?.choice || 'chat';
  const score = answers.severity?.score;
  const severity = Number.isFinite(score) ? Math.round(score) : null;
  return { kind, severity, severityLabel: severity === null ? '' : severityLabels[severity] };
}

export function compareVersions(a, b) {
  const parts = value => String(value || '').replace(/^v/i, '').split(/[.+-]/).slice(0, 3).map(Number);
  const left = parts(a), right = parts(b);
  if (left.length < 3 || right.length < 3 || [...left, ...right].some(Number.isNaN)) return null;
  for (let index = 0; index < 3; index += 1) if (left[index] !== right[index]) return left[index] > right[index] ? 1 : -1;
  return 0;
}
export const atLeastVersion = (a, b) => { const order = compareVersions(a, b); return order !== null && order >= 0; };

export const RATE = { windowMs: 10 * 60 * 1000, max: 5, muteMs: 24 * 60 * 60 * 1000, strikesToMute: 3 };
export function rateCheck(bucket, now = Date.now(), rate = RATE) {
  const state = { times: [], strikes: 0, mutedUntil: 0, ...(bucket || {}) };
  if (state.mutedUntil && state.mutedUntil > now) return { allowed: false, muted: true, justMuted: false, bucket: state };
  const times = state.times.filter(time => now - time < rate.windowMs);
  if (times.length >= rate.max) {
    const strikes = state.strikes + 1;
    if (strikes >= rate.strikesToMute) return { allowed: false, muted: true, justMuted: true, bucket: { times: [], strikes: 0, mutedUntil: now + rate.muteMs } };
    return { allowed: false, muted: false, justMuted: false, overLimit: true, bucket: { ...state, times, strikes } };
  }
  return { allowed: true, muted: false, justMuted: false, bucket: { times: [...times, now], strikes: state.strikes, mutedUntil: 0 } };
}

export function findDuplicate(reports, { groupId, reporterId, text }) {
  const body = norm(redact(text));
  if (!body || body.length < 6) return null;
  return reports.find(report => report.status !== 'done' && report.status !== 'rejected'
    && String(report.groupId) === String(groupId) && String(report.reporterId) === String(reporterId)
    && norm(report.text) === body) || null;
}

export const OPEN_STATUSES = new Set(['new', 'queued', 'approved']);
export const openReportsFor = (reports, groupId, reporterId) => reports
  .filter(report => OPEN_STATUSES.has(report.status) && String(report.groupId) === String(groupId) && String(report.reporterId) === String(reporterId))
  .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));

export function linkTarget(reports, { groupId, reporterId, text, ackReportNum = null }) {
  const byId = num => reports.find(report => report.num === num && String(report.groupId) === String(groupId)) || null;
  if (ackReportNum != null) { const hit = byId(ackReportNum); if (hit) return { report: hit }; }
  const ref = parseRef(text);
  if (ref != null) { const hit = byId(ref); if (hit && String(hit.reporterId) === String(reporterId)) return { report: hit }; }
  const open = openReportsFor(reports, groupId, reporterId);
  if (open.length === 1) return { report: open[0] };
  if (open.length > 1) return { choices: open };
  return {};
}

export class BugBot {
  constructor(desk, { fetcher = fetch } = {}) {
    this.desk = desk; this.store = desk.store; this.fetcher = fetcher;
    this.running = false;
  }

  async call(token, method, params = {}, { timeoutMs = 15000, signal } = {}) {
    const response = await this.fetcher(`${API}/bot${token}/${method}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(params),
      signal: signal || AbortSignal.timeout(timeoutMs),
    });
    const data = await response.json().catch(() => ({}));
    if (!data.ok) throw Object.assign(new Error(data.description || `Telegram ${method} failed`), { code: Number(data.error_code) || 0 });
    return data.result;
  }

  // The offset belongs to one bot: a replaced token restarts from 0 so the new bot's first updates are not skipped.
  botKey(found) { return `${found.link.id}:${createHash('sha256').update(String(found.values.botToken || '')).digest('hex').slice(0, 16)}`; }
  offsetFor(found) { const state = this.store.get('bugbot', 'state'); return state?.bot === this.botKey(found) ? Number(state.offset) || 0 : 0; }
  saveOffset(found, offset) { this.store.put('bugbot', 'state', { id: 'state', bot: this.botKey(found), offset }); }
  reports() { return this.store.list('bugreport'); }
  groups(values) { return (values || bugBotLink(this.store)?.values || {}).groups || []; }
  nextNum() { return Math.max(0, ...this.reports().map(report => Number(report.num) || 0)) + 1; }
  bucket(userId) { return this.store.get('bugrate', String(userId)); }
  saveBucket(userId, bucket) { this.store.put('bugrate', String(userId), { id: String(userId), ...bucket }); }

  async connect(botToken) {
    const token = String(botToken || '').trim();
    if (!token) throw new Error('Paste the bot token from @BotFather.');
    const me = await this.call(token, 'getMe').catch(() => { throw new Error('Telegram does not know that bot token. Copy it again from @BotFather.'); });
    assertBotFree(this.store, me?.id || botIdOf(token), { connectorId: CONNECTOR });
    const existing = bugBotLink(this.store);
    const values = { ...(existing?.values || {}), botToken: token, botUsername: me?.username || '', botId: me?.id || '' };
    // Pinned by id so renaming the agent never hides its controls or loses its tasks.
    values.agentId = existing?.values?.agentId || this.appAgent()?.id || '';
    const id = existing?.link?.id || `${CONNECTOR}-${Date.now().toString(36)}`;
    if (!existing) this.store.put('connector', id, { id, connectorId: CONNECTOR, name: me?.username ? `Bug bot @${me.username}` : 'Bug bot', kind: 'token', at: new Date().toISOString() });
    this.saveValues(id, values);
    // A different bot drops the old offset and cuts off a poll still waiting on the old token, so its batch is never used.
    if (existing?.values?.botToken !== token) { this.store.delete('bugbot', 'state'); this.abort?.abort(); }
    this.kick();
    return { connected: true, botUsername: values.botUsername };
  }
  setReportTime(at) {
    const found = bugBotLink(this.store); if (!found) throw new Error('Connect the bug-report bot token first.');
    const clean = /^([01]\d|2[0-3]):[0-5]\d$/.test(String(at)) ? String(at) : '09:00';
    this.saveValues(found.link.id, { ...found.values, reportAt: clean });
    return { reportAt: clean };
  }
  disconnect() {
    const found = bugBotLink(this.store); if (!found) return { removed: false };
    this.store.delete('connector', found.link.id); this.store.delete('secret', `connector:${found.link.id}`);
    this.store.emit?.('change', { kind: 'connector' });
    // The next use of the same bot waits for the cancelled poll to end before it asks (bot-use.js).
    this.abort?.abort(); void endBotRead(this.store, { connectorId: CONNECTOR }); this.wake?.();
    return { removed: true };
  }

  allowGroup(chatId, title) {
    const found = bugBotLink(this.store); if (!found) throw new Error('Connect the bug-report bot token first.');
    const pending = this.store.get('bugpending', String(chatId));
    const groups = this.groups(found.values).filter(group => String(group.id) !== String(chatId));
    groups.push({ id: String(chatId), title: String(title || pending?.title || '').slice(0, 120), addedAt: new Date().toISOString() });
    this.saveValues(found.link.id, { ...found.values, groups });
    this.store.delete('bugpending', String(chatId));
    return { allowed: true, groups };
  }
  removeGroup(chatId) {
    const found = bugBotLink(this.store); if (!found) return { removed: false };
    const groups = this.groups(found.values).filter(group => String(group.id) !== String(chatId));
    this.saveValues(found.link.id, { ...found.values, groups });
    return { removed: true, groups };
  }
  saveValues(linkId, values) { this.store.put('secret', `connector:${linkId}`, this.store.encrypt(JSON.stringify(values))); this.store.emit?.('change', { kind: 'connector' }); }

  // Pin the owner agent's id before anyone can rename that agent.
  pinAgent() { this.appAgent(); }
  start() { if (this.running) return; this.pinAgent(); this.running = true; this.loopDone = this.loop(); }
  async stop() { this.running = false; this.abort?.abort(); this.wake?.(); await this.loopDone; this.loopDone = null; }
  kick() { this.wake?.(); }
  sleep(ms) { return new Promise(resolve => { const timer = setTimeout(resolve, ms); timer.unref?.(); this.wake = () => { clearTimeout(timer); this.wake = null; resolve(); }; }); }

  async loop() {
    while (this.running) {
      const found = bugBotLink(this.store);
      if (!found?.values?.botToken) { await this.sleep(8000); continue; }
      if (!found.values.botUsername || !found.values.botId) {
        try { const me = await this.call(found.values.botToken, 'getMe'); this.saveValues(found.link.id, { ...found.values, botUsername: me?.username || '', botId: me?.id || '' }); continue; } catch { /* retry next loop */ }
      }
      if (!botReader(this.store, { connectorId: CONNECTOR }).reads) { await this.sleep(this.waitMs ?? 3000); continue; }
      try {
        const offset = this.offsetFor(found);
        const abort = this.abort = new AbortController(), token = found.values.botToken, mine = { connectorId: CONNECTOR };
        const updates = await readBot(this.store, String(found.values.botId), mine, abort, async signal => {
          try { const result = await this.call(token, 'getUpdates', { offset, timeout: 45, allowed_updates: ['message', 'callback_query', 'my_chat_member'] }, { signal: AbortSignal.any([signal, AbortSignal.timeout(55000)]) }); noteBotAnswer(this.store, mine, token); return result; }
          catch (error) { if (!signal.aborted) noteBotAnswer(this.store, mine, token, error); throw error; }
        }, () => { const now = bugBotLink(this.store); return Boolean(now) && this.botKey(now) === this.botKey(found) && botReader(this.store, mine).reads; });
        if (updates === SKIPPED) continue;
        for (const update of updates) {
          if (!this.running) break;
          // The bot changed while this batch was in flight: drop the rest of it.
          const current = bugBotLink(this.store);
          if (!current || this.botKey(current) !== this.botKey(found)) break;
          try { await this.handleUpdate(update, current); } catch (error) { this.store.event?.('', 'bugbot-error', { message: error.message }, true); }
          this.saveOffset(found, Math.max(offset, update.update_id + 1));
        }
      } catch (error) {
        if (!this.running) break;
        // A failing poll is logged once per new reason so a repeat does not flood the log.
        const reason = String(error?.message || error || 'unknown error').slice(0, 300);
        if (reason !== this.lastPollError) { this.lastPollError = reason; this.store.event?.('', 'bugbot-error', { message: `poll: ${reason}` }, true); }
        await this.sleep(5000);
        continue;
      }
      this.lastPollError = '';
    }
  }

  async handleUpdate(update, found) {
    if (update.callback_query) return this.handleCallback(update.callback_query, found);
    if (update.my_chat_member) return this.handleMembership(update.my_chat_member, found);
    const message = update.message; if (!message) return;
    const chat = message.chat || {};
    if (chat.type !== 'group' && chat.type !== 'supergroup') return;
    if (!isAllowedGroup(this.groups(found.values), chat.id)) { this.notePending(chat); await this.leave(found, chat.id); return; }
    this.store.delete('bugpending', String(chat.id));

    const isAdmin = await this.isAdmin(found, chat.id, message.from?.id);
    // A bad file or a member's link is deleted before anything is filed.
    const verdict = safetyVerdict(message, { isAdmin });
    if (verdict.drop) { await this.deleteAndWarn(found, message, verdict.warn); return; }

    const body = String(message.text ?? message.caption ?? '').trim();
    const replyToAck = this.ackReportNum(found, message.reply_to_message);
    const isMention = mentionsBot(message, found.values.botUsername, found.values.botId);
    const ref = parseRef(body);
    const hasContent = extractMedia(message).kind !== 'none' || body.length > 0;
    const addresses = isMention || replyToAck != null || ref != null;
    const openOwn = openReportsFor(this.reports(), chat.id, message.from?.id);
    const bareFollowUp = !addresses && openOwn.length > 0 && hasContent;
    if (!addresses && !bareFollowUp) return;

    const rate = rateCheck(this.bucket(message.from?.id));
    this.saveBucket(message.from?.id, rate.bucket);
    if (rate.justMuted) { await this.reply(found, chat.id, message.message_id, 'You are sending too many messages, so I muted you here for a day.'); return; }
    if (!rate.allowed) return;

    await this.fileOrAdd(found, message, { chat, body, replyToAck, isMention, ref });
  }

  async fileOrAdd(found, message, { chat, body, replyToAck, isMention, ref }) {
    const reporterId = message.from?.id;
    const reporterName = [message.from?.first_name, message.from?.last_name].filter(Boolean).join(' ') || (message.from?.username ? `@${message.from.username}` : String(reporterId));
    const media = extractMedia(message);
    const mediaRef = media.kind === 'photo' || media.kind === 'video' ? [{ kind: media.kind, fileId: media.fileId, albumId: message.media_group_id || '' }] : [];

    if (replyToAck != null || (ref != null && !isMention)) {
      const link = linkTarget(this.reports(), { groupId: chat.id, reporterId, text: body, ackReportNum: replyToAck });
      if (link.report) return this.appendToReport(found, link.report, { text: body, media: mediaRef, message });
    }
    if (!isMention && replyToAck == null && ref == null) {
      const link = linkTarget(this.reports(), { groupId: chat.id, reporterId, text: body });
      if (link.report) return this.appendToReport(found, link.report, { text: body, media: mediaRef, message });
      if (link.choices) return this.askWhich(found, message, { text: body, media: mediaRef, choices: link.choices });
      return;
    }

    const dup = findDuplicate(this.reports(), { groupId: chat.id, reporterId, text: body });
    if (dup) return this.appendToReport(found, dup, { text: body, media: mediaRef, message, duplicate: true });

    // Only the redacted text leaves this computer; no key or an AI failure files an unsorted bug so nothing is lost.
    const sort = await this.sort(body).catch(() => ({ kind: 'bug', severity: null, severityLabel: '' }));
    // A mentioned bot answers small talk in one line so it does not seem broken; unmentioned small talk stays silent.
    if (sort.kind === 'chat') {
      if (isMention) await this.reply(found, chat.id, message.message_id, 'Send me what is broken and I will file it.');
      return;
    }
    if (sort.kind === 'feature') {
      const num = this.saveReport({ chat, reporterId, reporterName, body, media: mediaRef, sort, status: 'feature', approved: false });
      await this.reply(found, chat.id, message.message_id, `Thanks for the idea. I passed it on as request #${num}. Feature requests are reviewed by the team, not fixed right away.`);
      return;
    }
    const num = this.saveReport({ chat, reporterId, reporterName, body, media: mediaRef, sort, status: 'queued', approved: false });
    await this.reply(found, chat.id, message.message_id, `Got it, #${num}. I logged this${sort.severityLabel ? ` as ${sort.severityLabel.toLowerCase()}` : ''} and the team will look. Reply here to add more.`, { ack: num });
  }

  saveReport({ chat, reporterId, reporterName, body, media, sort, status, approved }) {
    const num = this.nextNum();
    const report = { id: `bug-${num}`, num, groupId: String(chat.id), groupTitle: chat.title || '', reporterId: String(reporterId), reporterName,
      text: redact(body), kind: sort.kind, severity: sort.severity, severityLabel: sort.severityLabel, media: media || [],
      status, approved: Boolean(approved), hidden: !approved, taskId: '', fixedVersion: '', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
    this.store.put('bugreport', report.id, report);
    return num;
  }

  async appendToReport(found, report, { text, media, message, duplicate = false }) {
    const entry = { at: new Date().toISOString(), text: redact(text), media: media || [] };
    const updated = { ...report, updatedAt: entry.at, text: report.text, adds: [...(report.adds || []), entry], media: [...(report.media || []), ...(media || [])] };
    this.store.put('bugreport', report.id, updated);
    if (!duplicate) await this.reply(found, message.chat.id, message.message_id, `Added to #${report.num}.`, { ack: report.num });
  }

  // Each picker is a held record bound to bot, group, message, reporter and offered numbers, so a press attaches only there.
  async askWhich(found, message, { text, media, choices }) {
    const offered = choices.slice(0, 6);
    const pickId = randomBytes(6).toString('hex');
    this.store.put('bugpick', pickId, { id: pickId, linkId: found.link.id, botId: String(found.values.botId || ''), groupId: String(message.chat.id),
      messageId: message.message_id, reporterId: String(message.from?.id), nums: offered.map(report => report.num),
      text: redact(text), media: media || [], at: new Date().toISOString() });
    const buttons = offered.map(report => [{ text: clip(`#${report.num} ${report.text || report.kind}`, 60), callback_data: `pick:${pickId}:${report.num}` }]);
    const sent = await this.call(found.values.botToken, 'sendMessage', { chat_id: message.chat.id, reply_to_message_id: message.message_id, text: 'Which report is this about?', reply_markup: { inline_keyboard: buttons } }).catch(() => null);
    // A press only counts from the message that carries the buttons.
    if (sent?.message_id) this.store.put('bugpick', pickId, { ...this.store.get('bugpick', pickId), promptId: sent.message_id });
    else this.store.delete('bugpick', pickId);
  }

  async sort(body) {
    const apiKey = this.desk.openRouterKey?.() || '';
    if (!apiKey || !body) return { kind: 'bug', severity: null, severityLabel: '' };
    const state = { text: clip(redact(body), 4000) }; // redacted before it is sent to OpenRouter
    const result = await askTypesafe({ apiKey, state, questions: bugBotQuestions, fetcher: this.desk.typesafeFetcher });
    return sortReport(result.answers);
  }

  async reply(found, chatId, replyTo, text, { ack = null } = {}) {
    try {
      const message = await this.call(found.values.botToken, 'sendMessage', { chat_id: chatId, reply_to_message_id: replyTo, text: clip(text) });
      if (ack != null && message?.message_id) this.store.put('bugmsg', String(message.message_id), { id: String(message.message_id), groupId: String(chatId), num: ack, linkId: found.link.id });
      return message;
    } catch { return null; }
  }
  ackReportNum(found, replyTo) {
    if (!replyTo) return null;
    const record = this.store.get('bugmsg', String(replyTo.message_id));
    return record && record.linkId === found.link.id ? Number(record.num) : null;
  }
  async deleteAndWarn(found, message, warn) {
    await this.call(found.values.botToken, 'deleteMessage', { chat_id: message.chat.id, message_id: message.message_id }).catch(() => {});
    if (warn) await this.reply(found, message.chat.id, undefined, warn).catch(() => {});
  }
  async leave(found, chatId) { await this.call(found.values.botToken, 'leaveChat', { chat_id: chatId }).catch(() => {}); }
  async isAdmin(found, chatId, userId) {
    if (!userId) return false;
    try { const member = await this.call(found.values.botToken, 'getChatMember', { chat_id: chatId, user_id: userId }); return ['creator', 'administrator'].includes(member?.status); }
    catch { return false; }
  }

  async handleMembership(update, found) {
    const status = update.new_chat_member?.status, chat = update.chat || {};
    if (!['member', 'administrator'].includes(status)) return;
    if (isAllowedGroup(this.groups(found.values), chat.id)) { this.store.delete('bugpending', String(chat.id)); return; }
    this.notePending(chat);
    await this.leave(found, chat.id);
  }
  notePending(chat) { if (chat?.id && (chat.type === 'group' || chat.type === 'supergroup')) this.store.put('bugpending', String(chat.id), { id: String(chat.id), title: chat.title || '', seenAt: new Date().toISOString() }); }
  pending() { return this.store.list('bugpending'); }

  async handleCallback(query, found) {
    const token = found.values.botToken, data = String(query.data || '');
    const ack = (text = '') => this.call(token, 'answerCallbackQuery', { callback_query_id: query.id, ...(text ? { text } : {}) }).catch(() => {});
    const match = /^pick:([0-9a-f]{12}):(\d{1,6})$/.exec(data);
    if (!match) return ack();
    const pickId = match[1], num = Number(match[2]), held = this.store.get('bugpick', pickId);
    const groupId = String(query.message?.chat?.id ?? '');
    // A group removed since then, or a press from any other message, attaches nothing.
    const bound = held && held.linkId === found.link.id && held.botId === String(found.values.botId || '')
      && held.groupId === groupId && isAllowedGroup(this.groups(found.values), groupId)
      && held.promptId != null && String(held.promptId) === String(query.message?.message_id ?? '') && String(held.reporterId) === String(query.from?.id) && (held.nums || []).includes(num);
    if (held && held.reporterId !== String(query.from?.id)) return ack('Only the person who wrote it can choose.');
    if (!bound) return ack('That report is gone.');
    const report = this.reports().find(item => item.num === num && String(item.groupId) === held.groupId && String(item.reporterId) === held.reporterId && OPEN_STATUSES.has(item.status));
    if (!report) return ack('That report is gone.');
    this.store.delete('bugpick', pickId);
    await this.appendToReport(found, report, { text: held.text, media: held.media, message: query.message });
    return ack('Added');
  }

  approve(reportId) {
    const report = this.store.get('bugreport', reportId); if (!report) throw new Error('That report is gone.');
    if (report.approved) return report;
    const taskId = report.taskId;
    try {
      const assignee = this.appAgentName();
      if (this.desk.localTasks) {
        void this.desk.localTasks.create({ title: clip(`Bug #${report.num}: ${report.text || 'from Telegram'}`, 120),
          description: `Reported in Telegram group ${report.groupTitle || report.groupId} by ${report.reporterName}.\n\n${report.text}`,
          status: 'todo', priority: report.severity >= 3 ? 'high' : 'normal', project: 'rex-desk', ...(assignee ? { assignee } : {}),
          tags: ['telegram', 'bug'] }, { by: 'Bug bot' }).then(made => {
            const fresh = this.store.get('bugreport', reportId);
            if (fresh && made?.id) this.store.put('bugreport', reportId, { ...fresh, taskId: made.id });
          }).catch(() => {});
      }
    } catch { /* approval still stands even if the task could not be made */ }
    const updated = { ...report, approved: true, hidden: false, status: 'approved', taskId, updatedAt: new Date().toISOString() };
    this.store.put('bugreport', reportId, updated);
    return updated;
  }
  reject(reportId) {
    const report = this.store.get('bugreport', reportId); if (!report) throw new Error('That report is gone.');
    const updated = { ...report, status: 'rejected', hidden: true, updatedAt: new Date().toISOString() };
    this.store.put('bugreport', reportId, updated);
    return updated;
  }
  appAgent() {
    const found = bugBotLink(this.store), pinned = found?.values?.agentId, kept = pinned ? this.store.get('specialist', pinned) : null;
    if (kept) return kept;
    const byName = this.store.list('specialist').find(item => /app[\s_-]?agent/i.test(String(item.name || ''))) || null;
    if (byName && found?.values?.botToken && !pinned) this.saveValues(found.link.id, { ...found.values, agentId: byName.id });
    return byName;
  }
  appAgentName() { return this.appAgent()?.name || ''; }

  async dailyTick(now = new Date()) {
    const found = bugBotLink(this.store); if (!found?.values?.botToken) return;
    await this.notifyFixed(found).catch(() => {});
    const at = found.values.reportAt || '09:00';
    const [hour, minute] = at.split(':').map(Number);
    const meta = this.store.get('bugbot', 'daily') || {};
    const today = now.toISOString().slice(0, 10);
    if (meta.lastDate === today) return;
    if (now.getHours() < hour || (now.getHours() === hour && now.getMinutes() < minute)) return;
    this.store.put('bugbot', 'daily', { id: 'daily', lastDate: today });
    await this.sendMorningReport().catch(() => {});
  }
  runningVersion() { return String(this.desk.version || process.env.REX_DESK_VERSION || this.store.config().version || ''); }
  // Only the task's own confirmed shippedVersion counts, and only once this desk runs at least that version.
  shippedVersion(report, task) {
    const shipped = String(task.shippedVersion || '');
    return shipped && atLeastVersion(this.runningVersion(), shipped) ? shipped : '';
  }
  async notifyFixed(found) {
    // Counts as announced only once Telegram accepted the message; a failed send is retried next tick.
    for (const report of this.reports().filter(item => item.taskId && !item.fixedAnnounced && item.status !== 'rejected')) {
      const task = this.store.get('task', report.taskId);
      if (task?.status !== 'done') continue;
      const version = this.shippedVersion(report, task);
      if (!version) continue;
      const sent = await this.reply(found, report.groupId, undefined, `Good news: #${report.num} is fixed in version ${version}. Thanks for reporting it.`).catch(() => null);
      if (!sent?.message_id) continue;
      const fresh = this.store.get('bugreport', report.id) || report;
      this.store.put('bugreport', report.id, { ...fresh, fixedAnnounced: true, fixedVersion: version, status: 'done', updatedAt: new Date().toISOString() });
    }
  }
  async sendMorningReport() {
    const queued = this.reports().filter(report => report.status === 'queued');
    const approved = this.reports().filter(report => report.status === 'approved');
    if (!queued.length && !approved.length) return;
    const lines = ['Bug bot morning report:',
      `${queued.length} waiting for your OK, ${approved.length} approved and with the App Agent.`,
      ...queued.slice(0, 10).map(report => `#${report.num} (${report.severityLabel || 'unsorted'}) ${clip(report.text, 80)} — ${report.groupTitle || report.groupId}`)];
    await this.desk.telegram?.sendFromAgent?.('main', 'Bug bot', lines.join('\n')).catch(() => {});
  }

  status() {
    const found = bugBotLink(this.store);
    const reports = this.reports();
    return {
      agentId: this.appAgent()?.id || '', connected: Boolean(found?.values?.botToken), readBy: found ? botReader(this.store, { connectorId: CONNECTOR }).readBy : null, botUsername: found?.values?.botUsername || '',
      reportAt: found?.values?.reportAt || '09:00', groups: this.groups(found?.values), pending: this.pending(),
      queue: reports.filter(report => report.status === 'queued').map(this.publicReport),
      features: reports.filter(report => report.status === 'feature').map(this.publicReport),
      approved: reports.filter(report => report.status === 'approved').map(this.publicReport),
    };
  }
  queueView() { return this.reports().filter(report => report.status === 'queued').map(this.publicReport); }
  publicReport(report) { return { id: report.id, num: report.num, text: report.text, kind: report.kind, severityLabel: report.severityLabel, groupTitle: report.groupTitle, reporterName: report.reporterName, createdAt: report.createdAt, taskId: report.taskId }; }
}
