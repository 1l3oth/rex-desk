import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { nativeProgram, runNative } from './native.js';
import { knockWords } from './share-words.js';
import { savesLater } from './store.js';

const clip = (value, size) => { const text = String(value ?? '').replace(/\s+/g, ' ').trim(); return text.length > size ? `${text.slice(0, size - 1)}…` : text; };
const working = new Set(['queued', 'starting', 'running', 'verifying', 'waiting']);
const settled = new Set(['finished', 'needs_evidence', 'failed']);
const KEEP = 300;
// HTTP headers carry ASCII only; anything else (Korean, emoji) goes in as RFC 2047, which ntfy reads.
const header = text => /^[ -~]*$/.test(text) ? text : `=?UTF-8?B?${Buffer.from(text, 'utf8').toString('base64')}?=`;
export const TONES = ['chime', 'soft', 'pop', 'bell'];
// Only these reach the phone and count on the bell: routine replies and room messages stay in their chats, so a push always means something.
const PHONE_KINDS = new Set(['ask', 'mention', 'failed', 'important', 'result']);
// Several things that wait for the person are one call. After an hour a new one may call again.
const CALL_MS = 60 * 60000;
// A push, a release, money, deleting, a key or a sign-in: only the person can say yes, so it always calls by itself.
export const needsOk = item => ['approval', 'file', 'terminal'].includes(item?.kind);
const DEFAULTS = { windows: true, inapp: true, sound: true, volume: 0.6, tone: 'chime', preview: true, roomGap: 60, dndUntil: 0, push: { on: false, server: 'https://ntfy.sh', topic: '', always: false, replies: false },
  kinds: { ask: true, reply: true, room: 'all', failed: true }, report: { desktop: true, phone: false, telegram: false }, quiet: { on: false, from: '22:00', to: '08:00' } };

// Only where there is no program of our own: a source checkout. A hidden PowerShell is what antivirus programs look for.
const SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  '[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null',
  '[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null',
  '$xml = New-Object Windows.Data.Xml.Dom.XmlDocument', '$xml.LoadXml($env:REX_TOAST)',
  "[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe').Show([Windows.UI.Notifications.ToastNotification]::new($xml))",
].join('; ');
// Without REX_DESK_LINKS (a source checkout, an older app) the toast carries no link: Windows would have nothing to open it.
export function toastLink(target, scheme = process.env.REX_DESK_LINKS || '') {
  if (!/^[a-z][a-z0-9.-]{1,30}$/.test(scheme)) return '';
  const type = /^(task|tasks|inbox|main|run|room|notices)$/.test(target?.type || '') ? target.type : '';
  const id = ['task', 'run', 'room', 'inbox'].includes(type) && target.id ? encodeURIComponent(target.id).replace(/[!'()*]/g, char => `%${char.charCodeAt(0).toString(16).toUpperCase()}`) : '';
  return `${scheme}://open${type ? `/${type}` : ''}${id ? `/${id}` : ''}`;
}
const MARKS = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' };
// XML has no way to write most control characters, and Windows shows nothing when one is in it.
const inXml = text => text.replace(/[^\P{Cc}\s]/gu, '').replace(/[&<>"']/g, mark => MARKS[mark]);
/** The notification as Windows reads it: what somebody wrote stays text, and a click opens the link. */
export function toastXml(title, body, { sound = 'Default', link = '' } = {}) {
  const open = link ? ` activationType='protocol' launch='${inXml(link)}'` : '';
  const audio = /^(Default|IM|Mail|Reminder|SMS)$/.test(sound) ? `<audio src='ms-winsoundevent:Notification.${sound}'/>` : "<audio silent='true'/>";
  return `<toast${open}><visual><binding template='ToastGeneric'><text>${inXml(clip(title, 100))}</text><text>${inXml(clip(body, 220))}</text></binding></visual>${audio}</toast>`;
}
function computerNotice(title, body, { sound = 'Default', target = null } = {}) {
  if (process.platform === 'darwin') { macNotice(title, body, sound); return; }
  if (process.platform !== 'win32') return;
  const xml = toastXml(title, body, { sound, link: toastLink(target) }), program = nativeProgram();
  if (program) { runNative(program, ['--rex-toast'], Buffer.from(xml), { timeout: 15000 }).catch(error => console.error(`Notification: ${error.message}`)); return; }
  execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', SCRIPT], { windowsHide: true, timeout: 15000, env: { ...process.env, REX_TOAST: xml } }, () => {});
}

function macNotice(title, body, sound) {
  execFile('osascript', ['-e', 'on run argv', '-e', 'if item 3 of argv is "" then', '-e', 'display notification (item 2 of argv) with title (item 1 of argv)', '-e', 'else', '-e', 'display notification (item 2 of argv) with title (item 1 of argv) sound name "Glass"', '-e', 'end if', '-e', 'end run', clip(title, 100), clip(body, 220), sound ? 'on' : ''], { timeout: 15000 }, () => {});
}

export class Notifier {
  constructor(store, { show = computerNotice, focused = () => false, viewing = () => '', enabled = () => true, minGapMs = 2500, copyWins = null } = {}) {
    Object.assign(this, { store, show, focused, viewing, enabled, minGapMs, copyWins }); this.states = new Map(); this.seen = new Set(); this.lastAt = 0; this.roomToast = new Map(); this.importantAt = new Map(); this.asked = new Map(); this.started = false;
  }
  start() {
    if (this.started) return this; this.started = true;
    for (const run of this.store.list('run')) this.states.set(run.id, run.state);
    for (const item of this.store.list('interaction')) this.seen.add(item.id);
    for (const item of this.store.list('roommsg')) this.seen.add(`msg:${item.id}`);
    // Only the ids of the questions in each chat copy. Reading the whole copies here (their last 400 messages each) took about
    // half a second on the server's own thread right after the window opened, and the window's next answer waited for it.
    for (const { chat, id } of this.store.rowsOf('chatcopy', "SELECT records.id AS chat, json_extract(ask.value, '$.id') AS id FROM records, json_each(records.value, '$.asks') AS ask WHERE records.kind='chatcopy'")) if (id) { this.seen.add(id); this.asked.set(chat, [...(this.asked.get(chat) || []), id]); }
    // Questions that ended while the desk was closed, or under an earlier version that let their notices count on for good.
    const waits = id => { const item = this.store.get('interaction', id); return item ? item.state === 'pending' : this.seen.has(id); };
    const over = this.store.list('notice').filter(item => !item.read && item.target?.type === 'inbox' && item.target.id && !waits(item.target.id));
    if (over.length) this.store.putMany(over.map(item => ({ kind: 'notice', id: item.id, value: { ...item, read: true } })));
    this.store.on('change', event => { try { this.onChange(event); } catch {} });
    return this;
  }
  prefs() {
    const saved = this.store.get('prefs', 'notify') || {};
    const prefs = { ...DEFAULTS, ...saved, kinds: { ...DEFAULTS.kinds, ...(saved.kinds || {}) }, quiet: { ...DEFAULTS.quiet, ...(saved.quiet || {}) }, report: { ...DEFAULTS.report, ...(saved.report || {}) }, push: { ...DEFAULTS.push, ...(saved.push || {}) }, mutes: saved.mutes || [] };
    if (!prefs.push.topic) {
      prefs.push.topic = this.newTopic ||= `rexdesk-${randomUUID().replaceAll('-', '').slice(0, 24)}`;
      try { this.store.put('prefs', 'notify', { ...saved, id: 'notify', push: prefs.push }); } catch (error) { if (!savesLater(error)) throw error; }
    }
    return prefs;
  }
  rememberWebPhones(on) { const saved = this.store.get('prefs', 'notify') || {}; if (Boolean(saved.webPushSeen) !== on) this.store.put('prefs', 'notify', { ...saved, id: 'notify', webPushSeen: on }); }
  setPrefs(input = {}) {
    const prefs = this.prefs(), next = { ...prefs, id: 'notify' }, time = value => /^\d{2}:\d{2}$/.test(String(value)) ? String(value) : null;
    for (const key of ['windows', 'inapp', 'sound', 'preview']) if (input[key] !== undefined) next[key] = Boolean(input[key]);
    if (input.volume !== undefined) next.volume = Math.max(0, Math.min(1, Number(input.volume) || 0));
    if (input.tone !== undefined && TONES.includes(input.tone)) next.tone = input.tone;
    if (input.roomGap !== undefined) next.roomGap = [0, 60, 300, 900].includes(Number(input.roomGap)) ? Number(input.roomGap) : 60;
    if (input.kinds) for (const [kind, value] of Object.entries(input.kinds)) if (kind in DEFAULTS.kinds) next.kinds[kind] = kind === 'room' ? (['all', 'mentions', 'off'].includes(value) ? value : 'all') : Boolean(value);
    if (input.report) next.report = Object.fromEntries(Object.keys(DEFAULTS.report).map(key => [key, input.report[key] !== undefined ? Boolean(input.report[key]) : prefs.report[key]]));
    if (input.quiet) next.quiet = { on: input.quiet.on !== undefined ? Boolean(input.quiet.on) : prefs.quiet.on, from: time(input.quiet.from) || prefs.quiet.from, to: time(input.quiet.to) || prefs.quiet.to };
    if (input.push) {
      const push = { ...prefs.push };
      if (input.push.on !== undefined) push.on = Boolean(input.push.on);
      if (input.push.always !== undefined) push.always = Boolean(input.push.always);
      if (input.push.replies !== undefined) push.replies = Boolean(input.push.replies);
      if (input.push.server !== undefined) { const url = String(input.push.server).trim().replace(/\/+$/, ''); if (!/^https?:\/\/[^\s/]+(\/[^\s]*)?$/.test(url)) throw new Error('Type the ntfy server address, like https://ntfy.sh.'); push.server = url; }
      if (input.push.newTopic) push.topic = `rexdesk-${randomUUID().replaceAll('-', '').slice(0, 24)}`;
      next.push = push;
    }
    if (input.dndMinutes !== undefined) next.dndUntil = Number(input.dndMinutes) > 0 ? Date.now() + Number(input.dndMinutes) * 60000 : 0;
    this.store.put('prefs', 'notify', next); return next;
  }
  quietNow(at = new Date()) {
    const prefs = this.prefs(); if (prefs.dndUntil && Date.now() < prefs.dndUntil) return true;
    if (!prefs.quiet.on) return false;
    const minutes = at.getHours() * 60 + at.getMinutes(), [fh, fm] = prefs.quiet.from.split(':').map(Number), [th, tm] = prefs.quiet.to.split(':').map(Number), from = fh * 60 + fm, to = th * 60 + tm;
    return from <= to ? minutes >= from && minutes < to : minutes >= from || minutes < to;
  }
  muted(key) { return this.prefs().mutes.includes(key); }
  mute(key, on) { const prefs = this.prefs(), mutes = new Set(prefs.mutes); if (on) mutes.add(key); else mutes.delete(key); this.store.put('prefs', 'notify', { ...prefs, mutes: [...mutes] }); return { muted: on }; }
  runTitle(run) {
    const agentId = run?.roomAgent || run?.specialistId;
    if (run?.main || agentId === 'main') return 'Rex Agent';
    return (agentId && this.store.get('specialist', agentId)?.name) || run?.title || 'An agent';
  }
  agentOfRun(run) { return run?.main ? 'main' : run?.roomAgent || run?.specialistId || ''; }
  // Who a notice is from, so the list draws that agent's own picture and project, even with several agents of one name.
  // about: the other agents whose words are in it. One of them out of the cloud keeps the notice out too.
  sender(agentId, about = []) { const agent = agentId ? this.store.get('specialist', agentId) : null; const others = [...new Set(about)].filter(id => id && id !== agentId); return { ...(agentId ? { agentId, ...(agent?.projectSlug ? { project: agent.projectSlug } : {}) } : {}), ...(others.length ? { about: others } : {}) }; }
  targetOfRun(run) { return run?.main ? { type: 'main', id: '' } : { type: 'run', id: run?.id || '' }; }
  onChange({ kind, id }) {
    if (kind === 'interaction') {
      const item = this.store.get('interaction', id);
      // Answered, run out or taken back, here or on a phone: its notice is read, and the one that said its agent waits on the person.
      if (item && item.state !== 'pending') return void this.read({ key: `inbox:${id}`, agentId: this.agentOfRun(this.store.get('run', item.runId || '')) });
      if (!item || this.seen.has(id)) return;
      this.seen.add(id);
      // It has no run and its texts stay on this computer's screen.
      if (item.kind === 'outside') return void this.notify({ kind: 'ask', title: 'Needs your OK', body: `${item.title} in Rex Desk.`, target: { type: 'inbox', id }, source: `ask:${id}`, safety: true, alone: Date.parse(item.until) - Date.now() < CALL_MS });
      if (this.held?.(item)) return;
      const about = this.reports?.taskTitle(item.runId);
      this.notify({ kind: 'ask', title: `${['approval', 'review'].includes(item.kind) ? 'Needs your OK' : 'Needs your answer'} · ${this.runTitle(this.store.get('run', item.runId))}`, body: about ? `${about}: ${item.title}` : item.title, target: { type: 'inbox', id: item.id }, agentId: this.agentOfRun(this.store.get('run', item.runId)), about: [item.babysit?.agent], source: `ask:${item.id}`, alone: needsOk(item) });
    } else if (kind === 'chatcopy') {
      const copy = this.store.get('chatcopy', id), asks = (copy?.asks || []).filter(ask => ask?.id && (ask.state || 'pending') === 'pending');
      // A question that left the copy was answered over there.
      for (const gone of this.asked.get(id) || []) if (!asks.some(ask => ask.id === gone)) this.read({ key: `inbox:${gone}` });
      this.asked.set(id, asks.map(ask => ask.id));
      if (!copy || !(this.copyWins ? this.copyWins(copy) : !this.store.get('run', id))) return;
      for (const ask of asks) {
        if (this.seen.has(ask.id) || this.store.get('interaction', ask.id)) continue;
        this.seen.add(ask.id);
        const agent = (copy.agentId && this.store.get('specialist', copy.agentId)?.name) || copy.run?.title || 'An agent';
        this.notify({ kind: 'ask', title: `${['approval', 'review'].includes(ask.kind) ? 'Needs your OK' : 'Needs your answer'} · ${agent}`, body: ask.title || 'An agent is waiting for you.', target: { type: 'inbox', id: ask.id }, from: agent, agentId: copy.agentId || '', source: `ask:${ask.id}`, alone: needsOk(ask) });
      }
    } else if (kind === 'run') {
      const run = this.store.get('run', id); if (!run) return;
      const before = this.states.get(id); this.states.set(id, run.state);
      if (!before || !working.has(before) || !settled.has(run.state)) return;
      if (this.reports?.covers(run)) return;
      if (run.reportTurn) return;
      if (run.teamTurn) return;
      if (run.roomAgent) return;
      if (run.state === 'failed' && this.held?.({ runId: run.id })) return;
      if (run.state === 'failed') return this.notify({ kind: 'failed', title: `${this.runTitle(run)} stopped`, body: run.error || 'The run failed.', target: this.targetOfRun(run), agentId: this.agentOfRun(run), source: `run:${run.id}:failed:${run.updatedAt || ''}` });
      const last = this.store.events(id, { visible: true, limit: 20 }).filter(event => ['agent-text', 'message'].includes(event.kind)).at(-1);
      this.notify({ kind: 'reply', title: `${this.runTitle(run)} replied`, body: last?.text || last?.message || 'It finished its turn.', target: this.targetOfRun(run), agentId: this.agentOfRun(run), source: `run:${run.id}:${last?.id || run.updatedAt || ''}` });
    } else if (kind === 'roommsg') {
      const message = this.store.get('roommsg', id);
      if (!message || this.seen.has(`msg:${id}`)) return; this.seen.add(`msg:${id}`);
      if (!['agent', 'telegram'].includes(message.from?.type)) return;
      const room = this.store.get('room', message.roomId), toYou = /(^|[^\w@])@you\b/i.test(String(message.text || ''));
      const who = message.from.type === 'telegram' ? `${message.from.label} (Telegram)` : message.from.label;
      const gap = this.prefs().roomGap * 1000, quiet = !toYou && gap > 0 && Date.now() - (this.roomToast.get(message.roomId) || 0) < gap;
      if (!quiet) this.roomToast.set(message.roomId, Date.now());
      this.notify({ kind: toYou ? 'mention' : 'room', title: toYou ? `${who} asked you in ${room?.name || 'a room'}` : `${who} in ${room?.name || 'a room'}`, body: message.text, target: { type: 'room', id: message.roomId }, toast: !quiet, from: who, agentId: message.from.type === 'agent' ? message.from.id || '' : '', source: `msg:${message.id}` });
    }
  }
  keyOf(target) { return `${target.type}:${target.id || ''}`; }
  wanted(kind) { const kinds = this.prefs().kinds; if (kind === 'room') return kinds.room === 'all'; if (kind === 'mention') return kinds.room !== 'off'; return kinds[kind] !== false; }
  notify({ kind = 'reply', title, body, target = { type: 'inbox', id: '' }, toast = true, from = '', agentId = '', about = [], source = '',
    save = true, alone = false, safety = false, visitor = null }) {
    const prefs = this.prefs(), key = this.keyOf(target), looking = this.focused() && this.viewing() === key, muted = this.muted(key), wanted = this.wanted(kind), quiet = this.quietNow();
    const once = ['ask', 'result'].includes(kind), joins = once && !alone && this.called(kind, safety);
    const alert = toast && wanted && !muted && !quiet && !looking && !joins, away = alert && this.enabled() && (prefs.push.always || !this.focused());
    const notice = { id: randomUUID(), at: new Date().toISOString(), kind, title: clip(title, 120), body: clip(body, 400), target, key, from, ...this.sender(agentId, about), read: looking || muted || !wanted, alert, away, ...(alone ? { alone } : {}), ...(safety ? { safety } : {}), ...(source ? { source } : {}) };
    if (visitor) notice.visitor = visitor;
    if (visitor) body = `${knockWords(visitor).who} · ${body}`;
    // Not saved (the database takes nothing now): then it is not in the app's list, so it shows on the screen also with the window in front.
    if (save) { this.store.put('notice', notice.id, notice); this.prune(); }
    const phone = away && (PHONE_KINDS.has(kind) || (prefs.push.replies && ['reply', 'room'].includes(kind)));
    if (phone && prefs.push.on) void this.push({ kind, title, body: prefs.preview ? body : 'Open Rex Desk to read it.' });
    if (phone && this.webPush) void this.webPush.send({ source, kind, title, body, target, preview: prefs.preview }).catch(() => {});
    if (!alert || !prefs.windows || !this.enabled() || (save && this.focused())) return notice;
    // What calls only once is never lost to another toast just before it.
    const now = Date.now(); if (save && !once && now - this.lastAt < this.minGapMs) return notice; this.lastAt = now;
    this.show(title, prefs.preview ? body : 'Open Rex Desk to read it.', { target, sound: prefs.sound ? (kind === 'ask' || kind === 'mention' ? 'Reminder' : kind === 'failed' ? 'Default' : 'IM') : '' }); return notice;
  }
  // While a question that called is unread and less than an hour old, the next ones only join the list. A result never keeps a question quiet,
  // and an ordinary question never keeps one about safety quiet.
  // In front of the window a pop-up there was the call; away from it only one that went past the window.
  called(kind, safety = false) {
    const how = this.focused() ? 'alert' : 'away';
    return this.store.list('notice').some(each => ['ask', kind].includes(each.kind) && each[how] && !each.alone && (!safety || each.safety) && !each.read && Date.now() - Date.parse(each.at) < CALL_MS);
  }
  // An agent marks one message as worth a phone push; at most one per chat every 5 minutes.
  important(run, text) {
    const key = run?.id || '', last = this.importantAt.get(key) || 0;
    if (Date.now() - last < 5 * 60000) return { pushed: false, why: 'This chat sent a phone push less than 5 minutes ago; the message is in the app.' };
    this.importantAt.set(key, Date.now());
    const notice = this.notify({ kind: 'important', title: `${this.runTitle(run)}: important`, body: text, target: this.targetOfRun(run), agentId: this.agentOfRun(run), source: `important:${key}:${Date.now()}` });
    return { pushed: Boolean(notice?.alert), ...(notice?.alert ? {} : { why: 'The person is looking at this chat or has it muted, so no push was needed.' }) };
  }
  report({ kind = 'work', title, body, target = { type: 'tasks', id: '' }, agentId = '', about = [], agentName = '', source = '', quiet: still = false }) {
    const prefs = this.prefs(), key = this.keyOf(target), focused = this.focused(), looking = focused && this.viewing() === key, quiet = this.quietNow(), muted = this.muted(key);
    const alert = !muted && !quiet && !looking && !still, text = prefs.preview ? body : 'Open Rex Desk to read it.';
    const notice = { id: randomUUID(), at: new Date().toISOString(), kind, label: clip(String(title).split(' · ')[0], 60), title: clip(title, 120), body: clip(body, 400), target, key, from: agentName, ...this.sender(agentId, about), read: looking || muted || still, alert };
    this.store.put('notice', notice.id, notice); this.prune();
    if (!alert || !this.enabled()) return notice;
    if (prefs.report.phone && (prefs.push.always || !focused)) {
      if (prefs.push.on) void this.push({ kind, title, body: text });
      if (this.webPush) void this.webPush.send({ source, kind, title, body, target, preview: prefs.preview }).catch(() => {});
    }
    if (prefs.report.telegram) void Promise.resolve(this.telegram?.(agentId, agentName || 'Rex Desk', `${title}\n${text}`)).catch(() => {});
    if (prefs.report.desktop && !focused) this.show(title, text, { target, sound: prefs.sound ? (kind === 'failed' ? 'Default' : 'IM') : '' });
    return notice;
  }
  async push({ kind = 'reply', title, body, test = false }) {
    const { push } = this.prefs();
    try {
      const response = await (this.fetch || fetch)(`${push.server}/${push.topic}`, { method: 'POST', body: clip(body, 1000), signal: AbortSignal.timeout(10000),
        headers: { Title: header(clip(title, 120)), Priority: PHONE_KINDS.has(kind) ? '4' : '3', Tags: kind === 'failed' ? 'warning' : kind === 'ask' || kind === 'mention' ? 'raising_hand' : 'speech_balloon', ...(this.pushClick?.() ? { Click: this.pushClick() } : {}) } });
      this.pushError = response.ok ? '' : `ntfy answered ${response.status}.`;
    } catch (error) { this.pushError = error.message; }
    if (test && this.pushError) throw new Error(`The phone push did not go out: ${this.pushError}`);
    return { sent: !this.pushError };
  }
  testPush() { return this.push({ kind: 'reply', title: 'Rex Desk', body: 'Phone notifications work. You will get one when an agent replies, asks or stops.', test: true }); }
  testWebPush(phone) { return this.webPush ? this.webPush.send({ source: `test:${phone}:${Date.now()}`, kind: 'reply', title: 'Rex Desk', body: 'Phone notifications work. You will get one when an agent replies or needs you.', target: { type: 'main', id: '' }, only: phone }) : Promise.resolve({ sent: 0, reason: 'off' }); }
  test() { return this.notify({ kind: 'reply', title: 'Rex Desk', body: 'This is how a notification looks and sounds.', target: { type: 'notices', id: '' } }); }
  prune() { const all = this.store.list('notice').sort((a, b) => String(b.at).localeCompare(String(a.at))); for (const old of all.slice(KEEP)) this.store.delete('notice', old.id); }
  read({ key = '', all = false, source = '', agentId = '' } = {}) {
    let count = 0; const over = notice => all || notice.key === key || (source && notice.source === source) || (agentId && notice.key === 'inbox:' && notice.agentId === agentId);
    for (const notice of this.store.list('notice')) if (!notice.read && over(notice)) { this.store.put('notice', notice.id, { ...notice, read: true }); count++; }
    return { read: count };
  }
  summary() {
    const all = this.store.list('notice').sort((a, b) => String(b.at).localeCompare(String(a.at))), unread = all.filter(item => !item.read);
    const byKey = {}; for (const item of unread) byKey[item.key] = (byKey[item.key] || 0) + 1;
    const prefs = this.prefs(); return { unread: unread.filter(item => PHONE_KINDS.has(item.kind)).length, byKey, recent: all.slice(0, 60), mutes: prefs.mutes, prefs: { ...prefs, quietNow: this.quietNow(), pushError: this.pushError || '', webPushError: this.webPush?.status || '' } };
  }
}
