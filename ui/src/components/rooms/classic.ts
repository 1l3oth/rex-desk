import DOMPurify from 'dompurify';
import { esc } from '../../../../public/html.js';
import { markdown as classicMarkdown } from '../../../../public/chat-markdown.js';
import { pickAgentsDialog } from '../../../../public/chat-pick-agents.js';
import { wireWorktrees } from '../../../../public/chat-worktrees.js';
import { api } from '../../lib/api';
import { hhmm, tokenText, type ChatEvent } from '../../lib/chat';
import { t, locale } from '../../lib/i18n';
import { queryClient } from '../../lib/query';
import { useUi } from '../../lib/ui-store';
import { agentPicture, initials } from '../../classic/av';
import type { Snapshot } from '../../lib/types';

// The classic group chat's helpers (public/chat-rooms.js), for the parts drawn by the classic HTML builders.
/* eslint-disable @typescript-eslint/no-explicit-any */
export type AnyRoom = any;
export type AnyMessage = any;

const hashOf = (text: string) => [...String(text)].reduce((value, char) => (value * 31 + char.charCodeAt(0)) >>> 0, 7);
export const nameHash = (text: string) => hashOf(text) % 8;
let faces: string[] = [];
export const loadFaces = async () => { if (!faces.length) faces = (await import('../../../../public/avatars.js') as { AVATARS: string[] }).AVATARS; return faces; };
void loadFaces();

export function avatarHtml(name: string, { agent = null as any, size = 'sm' } = {}) {
  const src = agent ? agentPicture(agent, faces) : '';
  return src ? `<span class="av av-agent ${size}"><img src="${esc(src)}" alt=""></span>` : `<span class="av av${nameHash(name)} ${size}">${esc(initials(name))}</span>`;
}

export function roomMarkdown(text: string, options: { mentions: string[]; tasks: Record<string, string> }) {
  return DOMPurify.sanitize(classicMarkdown(String(text || ''), options as any), { ADD_ATTR: ['target'], FORBID_TAGS: ['style', 'form', 'input'] });
}

export const refresh = () => queryClient.invalidateQueries({ queryKey: ['state'] });
const say = (text: string, bad = false) => useUi.getState().say(text, bad);

// The ctx the classic builders read; its fields follow the latest render.
export const ctx: any = {
  ui: { snap: {}, events: new Map<string, ChatEvent[]>(), openSubs: new Set(), picks: {} },
  esc, hhmm, api, toast: say, refresh, tokenText, initials,
  markdown: (text: string) => roomMarkdown(text, { mentions: [], tasks: {} }),
  render: () => {},
};
wireWorktrees(ctx);

export function runIdsOf(snap: Snapshot, room: AnyRoom, only?: AnyMessage) {
  const ids: string[] = [];
  for (const member of only ? [only] : room.members) {
    const agent = member.id === 'main' ? null : (snap.specialists || []).find(item => item.id === member.id) as any;
    const roomRun = member.id === 'main' ? (snap.runs || []).find((run: any) => run.roomAgent === 'main' && run.roomOf === room.id)?.id : agent?.roomRuns?.[room.id];
    if (roomRun) ids.push(roomRun);
    if (member.state === 'busy' && member.runId) ids.push(member.runId);
  }
  return [...new Set(ids)];
}

export async function newRoomDialog(snap: Snapshot, opened: (id: string) => void) {
  await loadFaces();
  const people = [{ id: 'main', name: t('Rex Agent'), projectSlug: 'every project', main: true }, ...(snap.specialists || []).filter(agent => agent.kind !== 'main')];
  pickAgentsDialog({ key: 'ra', esc, people, focus: 'find', chips: { fixed: '' }, goNeedsPick: true,
    title: t('New meeting room'), intro: t('Pick who joins. You can add more later.'),
    name: { value: '', placeholder: t`Checkout bug`, maxlength: 80 },
    avatar: (person: any) => avatarHtml(person.name, { agent: person.main ? null : person }), sub: (person: any) => person.projectSlug || '',
    countText: (size: number) => t`${size} picked`, goText: t('Create'),
    submit: async ({ name, members, close }: { name: string; members: string[]; close: () => void }) => {
      try { const room = await api<{ id: string }>('/rooms', { method: 'POST', data: { name, members } }); close(); await refresh(); opened(room.id); }
      catch (error) { say((error as Error).message, true); }
    } });
}

export function awayDialog(room: AnyRoom) {
  const back = document.createElement('div'); back.className = 'dialog-back';
  back.innerHTML = `<form class="dialog away-dialog"><h2>${t`Away mode`}</h2>
    <p class="muted">${t`The agents in ${esc(room.name)} find unfinished tasks, try to finish them, and work together with each other while you are away. ${esc(room.members.some((member: any) => member.id === 'main') ? t('Rex Agent') : room.members[0]?.name || t('The first agent'))} leads: it checks in on a schedule and hands out the next step. Risky things (push, merge, deleting data, production, messages to other people) wait for you. Writing in the room ends it, and you get a "While you were away" summary.`}</p>
    <label>${t`What should they work on? (optional)`}<textarea name="goal" rows="2" maxlength="600" placeholder="${t`Leave empty to let them find unfinished tasks. Or: finish the database move, then test the login`}"></textarea></label>
    <div class="away-row"><label>${t`For`}<select name="hours"><option value="0">${t`Until I am back`}</option><option value="1">${t`1 hour`}</option><option value="3">${t`3 hours`}</option><option value="8" selected>${t`8 hours`}</option><option value="24">${t`24 hours`}</option></select></label>
    <label>${t`Check in every`}<select name="every"><option value="auto" selected>${t`Auto: the lead decides`}</option><option value="10">${t`10 minutes`}</option><option value="30">${t`30 minutes`}</option><option value="60">${t`1 hour`}</option><option value="120">${t`2 hours`}</option></select></label></div>
    <div class="row"><button class="btn primary">${t`Start away mode`}</button><button type="button" class="btn" data-close>${t`Cancel`}</button></div></form>`;
  document.body.append(back); back.querySelector('textarea')!.focus();
  back.addEventListener('click', event => { if (event.target === back || (event.target as Element).closest('[data-close]')) back.remove(); });
  back.querySelector('form')!.addEventListener('submit', async event => {
    event.preventDefault(); const data = Object.fromEntries(new FormData(event.target as HTMLFormElement)) as Record<string, string>;
    try { await api(`/rooms/${room.id}/away`, { method: 'PUT', data: { on: true, goal: data.goal, hours: Number(data.hours), every: data.every === 'auto' ? 'auto' : Number(data.every) } }); back.remove(); say(t('Away mode is on. See you later.')); await refresh(); }
    catch (error) { say((error as Error).message, true); }
  });
}

export const startedOn = (at: string) => new Date(at).toLocaleDateString(locale(), { month: 'short', day: 'numeric', year: 'numeric' });
export const awayUntil = (at: string) => new Date(at).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' });
