import { t, locale } from './i18n';
import type { Run, Snapshot } from './types';

// One saved line of a run, as /api/runs/:id/messages returns it.
export type ChatEvent = {
  kind: string;
  id?: string;
  uid?: string;
  parent?: string;
  text?: string;
  message?: string;
  createdAt?: string;
  sequence?: number;
  tool?: string;
  server?: string;
  input?: Record<string, unknown>;
  change?: FileChange;
  failed?: boolean;
  usage?: Tokens | number | null;
  tokens?: Tokens | number | null;
  why?: string;
  account?: string;
  minutes?: number;
  keep?: boolean;
  subtype?: string;
  provider?: string;
  resumed?: boolean;
  visible?: boolean;
  resumeAt?: string;
  title?: string;
  cost?: number;
  paidByApi?: boolean;
  from?: number;
  to?: number;
  count?: number;
  missing?: number;
  read?: number;
  more?: boolean;
  before?: number;
  greeting?: boolean;
  /** On a message: the task another agent gave, by its short id. */
  team?: string;
};

export type Tokens = { input?: number; output?: number; cacheRead?: number; cacheWrite?: number };

export type FileChange = { file: string; added: number; removed: number; created?: boolean; hidden?: boolean; diff: string[]; more?: number };
// behind: steps of this row that are not read yet, only their number.
export type Step = { role: 'tool'; behind?: { from: number; to: number; missing: number; read?: number }; id?: string; tool?: string; server?: string; input?: Record<string, unknown>; change?: FileChange; failed?: boolean; text?: string; output?: ChatEvent; at: string };
export type Sub = { role: 'subagent'; id: string; input: Record<string, unknown>; steps: Partial<Step>[]; more?: number; text: string; done: boolean; failed: boolean; result?: string; at: string; endedAt?: string };
export type Item =
  | { role: 'human'; text: string; voice: boolean; at: string; sequence?: number }
  | { role: 'agent'; text: string; at: string; uid: string; tokens?: Tokens }
  | { role: 'status'; text: string; at: string; limit?: boolean; why?: string; account?: string; tokens?: Tokens | number | null }
  | { role: 'cleared'; text: string; why?: string; minutes?: number; keep?: boolean; at: string; earlier: boolean; tokens?: Tokens | number | null }
  | { role: 'stuck'; at: string }
  | { role: 'error'; text: string; why?: string; account?: string; at: string }
  | { role: 'report'; report: ChatEvent; at: string }
  | Step
  | Sub;

export const WORKING = ['starting', 'running', 'queued', 'waiting', 'verifying'];
export const FINISHED = ['ready_for_review', 'published', 'failed', 'stopped', 'interrupted', 'finished', 'qa_passed', 'qa_failed', 'qa_blocked'];
export const FIRST_PAGE = 40;

export const mainRun = (snap?: Snapshot) => snap?.runs?.find(run => run.role === 'coordinator' && run.main && !run.roomAgent && run.computer === snap.computer);
export const personalAgent = (snap: Snapshot | undefined, run?: Run) => run ? snap?.specialists?.find(agent => agent.runId === run.id) : undefined;

export const provider = (name?: string) => name === 'codex' ? t('Codex') : name === 'gemini' ? t('Gemini') : name === 'openrouter' ? t('OpenRouter') : name === 'claude' ? t('Claude Code') : t('Agent');

export const kilo = (number: number) => number >= 1000000 ? `${(number / 1000000).toFixed(1)}M` : number >= 1000 ? `${(number / 1000).toFixed(number >= 10000 ? 0 : 1)}k` : String(number);
export const tokenText = (tokens?: Tokens | null) => tokens ? [`${kilo((tokens.input || 0) + (tokens.cacheWrite || 0))} in`, t`${kilo(tokens.output || 0)} out`, tokens.cacheRead ? t`${kilo(tokens.cacheRead)} from cache` : ''].filter(Boolean).join(' · ') + ' ' + t('tokens') : '';
export const anyTokens = (value?: Tokens | number | null) => !value ? '' : typeof value === 'number' ? `${kilo(value)} ${t('tokens')}` : tokenText(value);

const clock = new Map<string, Intl.DateTimeFormat>();
export const hhmm = (value?: string | number | Date) => {
  const date = new Date(value ?? ''); if (Number.isNaN(+date)) return '';
  const lang = locale(); if (!clock.has(lang)) clock.set(lang, new Intl.DateTimeFormat(lang, { hour: '2-digit', minute: '2-digit' }));
  return clock.get(lang)!.format(date);
};

export const VOICE_NOTE = '\n\n(Sent by voice: speech-to-text may have misheard some words, names or Khmer and Korean terms. Read it against our conversation and the topic we are on, and work out what I meant. If a word could change what you do and you are not sure, ask.)';
export function spokenText(text?: string) { const mark = /\s*\(Sent by voice: [^)]*\)\s*$/; const value = String(text || ''); return mark.test(value) ? { text: value.replace(mark, ''), voice: true } : { text: value, voice: false }; }

// The "Attached files" list the composer adds under a message, split off so it shows as pictures and file cards.
const IMAGE = /\.(png|jpe?g|gif|webp|bmp|svg)$/i, VIDEO = /\.(webm|mp4|mov)$/i;
const isUpload = (file: string) => /[\\/]uploads[\\/]/.test(file);
export const uploadUrl = (file: string) => `/api/uploads/file?path=${encodeURIComponent(file)}`;
export type Attached = { path: string; name: string; picture: boolean; video: boolean; url: string; dir: boolean };
export function attachedFiles(text: string): { text: string; files: Attached[] } {
  const source = String(text || ''), lined = /\n*Attached files \(read them from these paths\):\n((?:- .+\n?)+)/.exec(source);
  const flat = lined ? null : /\s*Attached files \(read them from these paths\):\s*-\s+(.+)$/s.exec(source), found = lined || flat;
  if (!found) return { text: source, files: [] };
  const paths = (lined ? found[1].split('\n').map(line => line.replace(/^- /, '')) : found[1].split(/\s+-\s+(?=[A-Za-z]:[\\/]|\/)/)).map(line => line.trim()).filter(Boolean);
  const files = paths.map(path => { const upload = isUpload(path), dir = /[\\/]$/.test(path); return { path, dir, name: path.split(/[\\/]/).filter(Boolean).pop() || path, picture: upload && IMAGE.test(path), video: upload && VIDEO.test(path), url: upload ? uploadUrl(path) : '' }; });
  return { text: source.slice(0, found.index) + source.slice(found.index + found[0].length), files };
}
export const attachmentText = (paths: string[]) => paths.length ? `\n\nAttached files (read them from these paths):\n${paths.map(path => `- ${path}`).join('\n')}` : '';

export function clearedText(event: { role?: string; why?: string; minutes?: number; text?: string; account?: string }) {
  if (event.why === 'codex-account') return t('This chat moved to another Codex account, which keeps its own history. It carries on in a fresh session that first reads a handoff of this chat.');
  if (event.why === 'codex-missing') return t('Codex could not find the earlier conversation on this account. It carries on in a fresh session that first reads a handoff of this chat.');
  if (event.why === 'signin-ended') return event.role === 'error' ? (event.account ? t`The sign-in of ${event.account} has ended. Sign in again and the work goes on by itself.` : t('The sign-in of this Claude account has ended. Sign in again and the work goes on by itself.')) : t`The sign-in of this Claude account has ended. Switched to ${event.account || ''} and continuing.`;
  if (event.why === 'idle' && event.minutes) return t`After ${event.minutes} minutes away it carries on in a fresh session that reads a short handoff of this chat, which costs far less than reopening the whole chat.`;
  if (event.why === 'codex-unchecked') return t("Rex Desk could not read this Codex account's history folder to check the earlier conversation, so nothing was sent yet. Your message is kept: press Resume or send again to retry.");
  return event.text || '';
}

function limitWaitText(event: ChatEvent) {
  const date = new Date(event.resumeAt || ''), title = event.title || 'Claude';
  const time = Number.isNaN(+date) ? '' : date.toDateString() === new Date().toDateString() ? hhmm(date) : `${date.toLocaleDateString(locale(), { weekday: 'short' })} ${hhmm(date)}`;
  const head = event.why === 'one' ? t`This ${title} account hit its usage limit. Switch accounts at the bottom left, or wait.` : event.why === 'gemini' ? t`${title} hit its usage limit.` : t`Every signed-in ${title} account has hit its usage limit.`;
  return `${head} ${t`It tries again by itself at ${time}, or send a message to try sooner.`}`;
}

const at = (event: ChatEvent) => String(event.createdAt || '');
const sameReplyThisTurn = (items: Item[], text: string) => {
  const said = text.trim(); if (!said) return -1;
  for (let index = items.length - 1; index >= 0; index--) {
    const item = items[index];
    if (item.role === 'human') return -1;
    if (item.role === 'agent' && item.text.trim() === said) return index;
  }
  return -1;
};
const lastReply = (items: Item[]) => [...items].reverse().find(item => item.role === 'agent') as Extract<Item, { role: 'agent' }> | undefined;

// A usage limit that is still there after another try: its older line goes, and so does what the failed tries left behind.
// Only the notice itself, from its first word on: an answer that talks about limits stays.
const RAW_LIMIT = /^(?:api error: |error: )?(?:you(?:['’]ve| have) (?:hit|reached) your .{0,30}limit|you['’]re out of (?:extra )?usage|(?:your )?(?:claude )?(?:ai )?(?:usage|session|5-hour|weekly) limit reached)/i;
const dropOldLimit = (items: Item[]) => {
  const raw = (item: Item) => item.role === 'agent' && item.text.length <= 240 && RAW_LIMIT.test(item.text.trim());
  let from = items.length; while (from > 0 && (items[from - 1].role === 'status' || raw(items[from - 1]))) from--;
  const tail = items.splice(from), old = tail.findIndex(item => item.role === 'status' && item.limit);
  items.push(...(old < 0 ? tail : tail.slice(0, old)).filter(item => !raw(item)));
};

// The same reading of a run's events as the classic chat: messages, steps, helpers, notes, in time order.
export function transcript(all: ChatEvent[], showEarlier = false): { items: Item[]; hasEarlier: boolean } {
  const clearedAt = all.reduce((latest, event) => event.kind === 'chat-cleared' && !event.keep && at(event) > latest ? at(event) : latest, '');
  const hideEarlier = Boolean(clearedAt) && !showEarlier;
  const hasEarlier = hideEarlier && all.some(event => at(event) < clearedAt);
  const events = hideEarlier ? all.filter(event => at(event) >= clearedAt) : all;
  const items: Item[] = [], results = new Map(events.filter(event => event.kind === 'agent-tool-result').map(event => [event.id, event])), subs = new Map<string, Sub>();
  let lastSwitch: { tokens?: Tokens | number | null } | null = null;
  for (const event of events) {
    const when = at(event);
    if (event.kind === 'page') continue;
    // What agents write to each other is read in Messages on the right side.
    if (event.kind === 'message' && event.team) continue;
    if (event.kind === 'steps' && event.parent) { const sub = subs.get(event.parent); if (sub) sub.more = (sub.more || 0) + event.missing!; continue; }
    if (event.kind === 'steps') { items.push({ role: 'tool', at: when, behind: { from: event.from!, to: event.to!, missing: event.missing!, read: event.read } }); continue; }
    if (event.kind === 'chat-cleared') { const item = { role: 'cleared' as const, text: event.text || '', why: event.why, minutes: event.minutes, keep: event.keep, at: when, earlier: hasEarlier, tokens: event.usage || event.tokens || null }; items.push(item); lastSwitch = item; continue; }
    if (event.kind === 'agent-tool' && event.tool === 'Agent') {
      const sub: Sub = { role: 'subagent', id: event.id || '', input: event.input || {}, steps: [], text: '', done: false, failed: false, at: when };
      subs.set(sub.id, sub);
      if (!event.parent || !subs.has(event.parent)) items.push(sub); else subs.get(event.parent)!.steps.push({ tool: 'Agent', input: { description: sub.input.description } });
      continue;
    }
    if (event.parent && subs.has(event.parent)) { const sub = subs.get(event.parent)!; if (event.kind === 'agent-tool') sub.steps.push({ ...event, at: when, role: 'tool' } as Step); else if (event.kind === 'subagent-text') sub.text = event.text || ''; continue; }
    if (event.kind === 'subagent-text') continue;
    if (event.kind === 'stuck-stopped') { items.push({ role: 'stuck', at: when }); continue; }
    if (event.kind === 'helpers-stopped') { items.push({ role: 'status', text: t('The helpers did not report back for 30 minutes, so I stopped them. The next handoff lists them.'), at: when }); continue; }
    if (event.kind === 'subagent-done') { const sub = subs.get(event.id || ''); if (sub) Object.assign(sub, { done: true, failed: Boolean(event.failed), result: event.text, endedAt: when }); continue; }
    if (['command-output', 'dev-output'].includes(event.kind)) continue;
    const usage = typeof event.usage === 'object' && event.usage ? event.usage : null;
    // Asked by the desk when a new chat opens, not by the person: only the agent's answer shows.
    if (event.kind === 'human-message' && event.greeting) continue;
    if (event.kind === 'human-message') { const said = spokenText(event.text); items.push({ role: 'human', text: said.text, voice: said.voice, at: when, sequence: event.sequence }); }
    else if (event.kind === 'app-message') items.push({ role: 'human', text: event.text || '', voice: false, at: when, sequence: event.sequence });
    else if (event.kind === 'turn-start') items.push({ role: 'status', text: t`${event.resumed ? t('Resumed') : t('Started')} with ${provider(event.provider)}`, at: when });
    else if (event.kind === 'loop-check') items.push({ role: 'status', text: event.text || t('Loop check'), at: when });
    else if (event.kind === 'agent-result' && usage && tokenText(usage) && lastReply(items)) {
      lastReply(items)!.tokens = usage;
      if (lastSwitch && !lastSwitch.tokens && usage.input) { lastSwitch.tokens = usage; lastSwitch = null; }
    }
    else if (event.kind === 'agent-result') {
      items.push({ role: 'status', text: t`Turn ended${event.subtype && event.subtype !== 'success' ? ` · ${event.subtype}` : ''}${usage && tokenText(usage) ? ` · ${tokenText(usage)}` : ''}${event.cost && event.paidByApi === true ? ` · $${Number(event.cost).toFixed(2)}` : ''}`, at: when });
      if (lastSwitch && !lastSwitch.tokens && usage?.input) { lastSwitch.tokens = usage; lastSwitch = null; }
    }
    else if (event.kind === 'message' || event.kind === 'agent-text') {
      // The same reply landing again later in the turn (after a step) shows once, at its last place, so the step stays folded above it.
      const text = event.text || event.message || '', same = sameReplyThisTurn(items, text);
      if (same >= 0) items.splice(same, 1);
      items.push({ role: 'agent', text, at: when, uid: event.uid || '' });
    }
    else if (event.kind === 'agent-tool' && ['desk_ask', 'desk_message', 'desk_elicit'].includes(event.tool || '')) continue;
    else if (event.kind === 'agent-tool-result') continue;
    else if (event.kind === 'agent-tool') items.push({ role: 'tool', id: event.id, output: results.get(event.id), tool: event.tool, server: event.server, input: event.input, change: event.change, failed: event.failed, text: event.text, at: when });
    else if (event.kind === 'error') items.push({ role: 'error', text: event.text || event.message || t('The run needs attention.'), why: event.why, account: event.account, at: when });
    else if (event.kind === 'signin-resumed') items.push({ role: 'status', text: t('A Claude account is ready again. The work goes on.'), at: when });
    else if (event.kind === 'task-report') items.push({ role: 'report', report: event, at: when });
    else if (event.kind === 'account-limit' && event.resumeAt) { dropOldLimit(items); items.push({ role: 'status', text: limitWaitText(event), limit: true, at: when }); }
    else if (event.kind === 'limit-resumed') items.push({ role: 'status', text: t('The usage limit reset. Carrying on where it stopped.'), at: when });
    else if (['provider-switch', 'account-switched', 'compacted'].includes(event.kind)) { const item = { role: 'status' as const, text: event.text || event.message || event.kind.replaceAll('-', ' '), why: event.why, account: event.account, at: when, tokens: event.usage || event.tokens || null }; items.push(item); lastSwitch = item; }
    else if (event.visible) items.push({ role: 'status', text: event.text || event.message || event.kind.replaceAll('-', ' '), at: when });
  }
  return { items, hasEarlier };
}

// Answered questions sit in the chat as the question and the answer, at the time each was made.
export type Interaction = {
  id: string; runId?: string; state?: string; kind?: string; title?: string; createdAt?: string; answeredAt?: string;
  request?: { requestedSchema?: { properties?: Record<string, Field>; required?: string[] }; questions?: { id?: string; question: string; options?: Option[]; multiSelect?: boolean }[]; command?: string; purpose?: string; input?: unknown; allowAlways?: boolean };
  answer?: { action?: string; content?: Record<string, unknown> };
  memoryCheck?: { items: MemoryCheckItem[] };
  babysit?: { learn?: string };
};
export type Option = { label: string; description?: string };
export type MemoryCheckItem = { field: string; key: string; noteId: string; kind: string; question?: string; text?: string; full?: string; name?: string; who?: string; check?: string; choices?: string[]; differ?: string[][] | null; /** The computer each side was saved on. */ from?: string[] };
export type Field = { type?: string; title?: string; enum?: string[]; options?: Option[]; multiSelect?: boolean };
export type Answered = { role: 'qa-ask'; at: string; title: string; labels: string[] } | { role: 'qa-answer'; at: string; approval: boolean; ran?: { command: string; signIn: boolean; ended: boolean }; action: string; rows: { label: string; value: unknown }[]; feedback?: string; files?: string[] };
export function answeredItems(item: Interaction): Answered[] {
  const properties = item.request?.requestedSchema?.properties || {}, content = item.answer?.content || {}, action = item.answer?.action || (item.state === 'expired' ? 'expired' : 'cancel');
  const rows = Object.entries(properties).map(([key, property]) => ({ label: property.title || key, value: content[key] }));
  return [{ role: 'qa-ask', at: item.createdAt || '', title: item.title || '', labels: rows.map(row => row.label) },
    { role: 'qa-answer', at: item.answeredAt || item.createdAt || '', approval: item.kind === 'approval', ...(item.kind === 'terminal' ? { ran: { command: item.request?.command || '', signIn: item.request?.purpose !== 'run', ended: Boolean(content.ended) } } : {}), action, rows: rows.filter(row => row.value !== undefined && row.value !== ''), feedback: String(content.feedback || ''), files: Array.isArray(content.files) ? content.files.map(String) : [] }];
}
