import { t } from './i18n';
import type { SkillAsk } from './chat';
import type { Agent, Expired, Interaction, PhoneAsk, Snapshot, Task, TeamTask, TelegramRow, Wake } from './task-types';

export type Who = { name: string; project: string; agent: Agent | null };
export type Entry = {
  id: string;
  kind: 'ask' | 'wake' | 'phone' | 'mcp' | 'telegram';
  who: Who;
  at: string;
  text: string;
  sub: string;
  unread?: boolean;
  item?: Interaction;
  wake?: Wake;
  phone?: PhoneAsk;
  mcp?: Expired;
  tg?: TelegramRow;
};

const plain = (text = '') => String(text).replace(/mcp__[a-z0-9_]+?__/gi, '');
// A skill draft is asked by Rex Desk itself, so its row speaks the person's language; an agent's own question stays as written.
const askText = (item: Interaction) => { const skill = item.request?.skill as SkillAsk | undefined; return skill ? t`${skill.agent} drafted a skill from ${skill.tasks.length} similar tasks. Keep it?` : plain(item.title); };

function asker(snap: Snapshot, runId = ''): Who {
  const run = (snap.runs || []).find(item => item.id === runId);
  const agents = snap.specialists || [];
  // Only an agent's own chat speaks as the agent; any other run of it shows under the run's title, as in the classic page.
  const main = run && !run.roomAgent && run.role === 'coordinator' && run.main ? { ...(snap.mainAgent || { id: 'main', kind: 'main' }), name: t('Rex Agent'), projectSlug: 'all projects' } as Agent : null;
  const own = run && !run.roomAgent && run.specialistId ? agents.find(item => item.id === run.specialistId && item.runId === run.id) || null : null;
  const room = run?.roomAgent ? agents.find(item => item.id === run.roomAgent) || null : null, who = main || own || room;
  const task = run?.taskId ? (snap.tasks || []).find(item => item.id === run.taskId) : null;
  const title = run ? task?.titleEn || run.title || (run as { branch?: string }).branch || t`Run ${String(run.id).slice(0, 8)}` : '';
  return { name: who?.name || title || t('Agent'), project: who?.projectSlug || run?.projectSlug || '', agent: who };
}

// Everything waiting on the person, newest first: questions and approvals, room wake-ups, phones, expired sign-ins, Telegram.
export function inboxEntries(snap: Snapshot): Entry[] {
  const desk: Who = { name: t('Rex Desk'), project: '', agent: null };
  const entries: Entry[] = [
    ...(snap.interactions || []).filter(item => item.state === 'pending' && !item.heldBy).map(item => { const who = asker(snap, item.runId); return { id: item.id, kind: 'ask' as const, item, who, at: item.createdAt || '', text: askText(item), sub: who.project }; }),
    ...(snap.wakes || []).map(wake => {
      const who = asker(snap, wake.runId), room = (snap.rooms || []).find(item => item.id === wake.roomId);
      return { id: `wake:${wake.id}`, kind: 'wake' as const, wake, who: { ...who, name: wake.from || who.name, agent: null }, at: wake.at || wake.createdAt || '', text: wake.text || '', sub: t`mentioned ${who.name} in ${room?.name || 'a room'}` };
    }),
    ...(snap.phones?.pending || []).map(phone => ({ id: `phone:${phone.id}`, kind: 'phone' as const, phone, who: desk, at: phone.createdAt || '', text: t`${phone.name} wants to open your desk`, sub: t('Phone') })),
    ...(snap.mcpExpired || []).map(row => ({ id: `mcp:${row.id}`, kind: 'mcp' as const, mcp: row, who: desk, at: row.at || '', text: t`${row.label || row.name} sign-in expired`, sub: t('Sign-in') })),
    ...(snap.telegramInbox || []).map(row => ({ id: `tg:${row.id}`, kind: 'telegram' as const, tg: row, who: { name: row.chatName || t('Telegram'), project: '', agent: null }, at: row.at || '', text: row.text || '', sub: t('Telegram'), unread: !row.read })),
  ];
  return entries.sort((left, right) => String(right.at).localeCompare(String(left.at)));
}

// A question that is no longer waiting, opened from its notification: it shows what became of it instead of vanishing.
export function settledEntry(snap: Snapshot, id: string): Entry | null {
  const item = id ? (snap.interactions || []).find(entry => entry.id === id && entry.state !== 'pending') : null;
  if (!item) return null;
  const who = asker(snap, item.runId);
  return { id: item.id, kind: 'ask', item, who, at: item.createdAt || '', text: askText(item), sub: who.project };
}
export function askOutcome(item: Interaction) {
  const action = item.answer?.action || '', said = item.request?.skill ? '' : Object.values(item.answer?.content || {}).map(value => Array.isArray(value) ? value.join(', ') : String(value ?? '')).filter(Boolean).join(' · ');
  if (item.state === 'answered' && action === 'accept') return said ? t`You answered: ${said}` : t('You approved it.');
  if (item.state === 'answered' && action === 'always') return t('You allowed it from now on.');
  if (item.state === 'answered') return t('You declined it.');
  return t('The agent stopped waiting for this before it was answered.');
}

export type Grouping = 'time' | 'agent' | 'project';
export function groupEntries(entries: Entry[], by: Grouping) {
  const sections = new Map<string, Entry[]>();
  for (const entry of entries) {
    const label = by === 'agent' ? entry.who.name : by === 'project' ? entry.who.project || t('No project') : '';
    if (!sections.has(label)) sections.set(label, []);
    sections.get(label)!.push(entry);
  }
  return [...sections].map(([label, list]) => ({ label, entries: list }));
}

// One question with a plain text or pick-one answer is answered right in the list; anything bigger opens the full card.
export function answerShape(item: Interaction) {
  if (item.kind === 'file' || item.kind === 'terminal') return 'card';
  const request = item.request || {}, properties = Object.entries(request.requestedSchema?.properties || {});
  if (item.kind === 'review') return 'review';
  if (request.skill || request.questions?.length) return 'card';
  if (item.kind === 'approval') return properties.length ? 'card' : 'approval';
  return properties.length === 1 && [undefined, 'string'].includes(properties[0][1].type) && !properties[0][1].multiSelect ? 'text' : 'card';
}

export function ago(value: string, now = Date.now()) {
  const minutes = Math.max(0, Math.round((now - new Date(value).getTime()) / 60000));
  if (!Number.isFinite(minutes)) return '';
  return minutes < 1 ? t('now') : minutes < 60 ? t`${minutes}m` : minutes < 1440 ? t`${Math.round(minutes / 60)}h` : t`${Math.round(minutes / 1440)}d`;
}

export function timelineEvents(task: Task, teamTasks: TeamTask[] = [], now = Date.now()) {
  const out: { at: string; text: string }[] = [];
  for (const item of teamTasks.filter(entry => entry.deskTaskId && entry.deskTaskId === task.id)) {
    const who = item.workerName || t('An agent'), from = item.managerName ? ` ${t('by')} ${item.managerName}` : '';
    out.push({ at: item.createdAt || '', text: `${t('Handed to')} ${who}${from}` });
    if (item.startedAt) out.push({ at: item.startedAt, text: `${who} ${t('started')}` });
    if (item.limitAt) out.push({ at: item.limitAt, text: `${who} ${t('stopped on a usage limit')}` });
    if (item.limitResumeAt && Date.parse(item.limitResumeAt) <= now && item.state === 'working') out.push({ at: item.limitResumeAt, text: `${who} ${t('carried on after the limit')}` });
    const word = item.endedAt ? ({ done: t('reported done'), failed: t('failed'), canceled: t('was stopped'), stalled: t('stalled'), 'needs-manager': t('has a question') } as Record<string, string>)[item.state || ''] : '';
    if (word) out.push({ at: item.endedAt!, text: `${who} ${word}` });
  }
  return out.filter(event => event.at).sort((a, b) => a.at.localeCompare(b.at));
}
