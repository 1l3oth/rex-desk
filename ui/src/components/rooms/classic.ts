import { clean } from '../../lib/rich';
import { esc } from '../../../../public/html.js';
import { markdown as classicMarkdown } from '../../lib/markdown';
import { createElement } from 'react';
import { pickAgentsDialog } from '../pick-agents';
import { Av } from '../../classic/av';
import { api } from '../../lib/api';
import { WORKING, hhmm, tokenText, type ChatEvent } from '../../lib/chat';
import { t, locale } from '../../lib/i18n';
import { queryClient } from '../../lib/query';
import { useUi } from '../../lib/ui-store';
import { agentPicture, initials } from '../../classic/av';
import type { Agent, Run, Snapshot } from '../../lib/types';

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

// A room redraws on every desk change, so each message is sanitized once per text and set of names, not on every draw.
const roomCache = new WeakMap<object, Map<string, string>>();
export function roomMarkdown(text: string, options: { mentions: string[]; tasks: Record<string, string> }) {
  let cache = roomCache.get(options.tasks); if (!cache) roomCache.set(options.tasks, cache = new Map());
  const key = `${options.mentions.join(' ')}
${text}`;
  const hit = cache.get(key); if (hit !== undefined) return hit;
  const html = clean(classicMarkdown(String(text || ''), options as any));
  if (cache.size > 600) cache.delete(cache.keys().next().value as string);
  cache.set(key, html);
  return html;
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

type RoomRun = Run & { roomOf?: string; roomTurn?: { roomId?: string } | null; turnStartedAt?: string; activity?: { verb?: string; tool?: string } };
/** The session a member answers this room with. It can be busy in its own chat too, and that is not for the room. */
export function roomTurnOf(snap: Snapshot, room: AnyRoom, member: AnyMessage) {
  const ids = runIdsOf(snap, room, member);
  return (snap.runs as RoomRun[] | undefined)?.find(run => ids.includes(run.id) && WORKING.includes(run.state) && (run.roomTurn?.roomId || run.roomOf) === room.id);
}

export async function newRoomDialog(snap: Snapshot, opened: (id: string) => void) {
  await loadFaces();
  const people: (Partial<Agent> & { id: string; name: string; main?: boolean })[] = [{ id: 'main', name: t('Rex Agent'), projectSlug: 'every project', main: true }, ...(snap.specialists || []).filter(agent => agent.kind !== 'main')];
  pickAgentsDialog({ key: 'ra', people, focus: 'find', chips: { fixed: '' }, goNeedsPick: true,
    title: t('New meeting room'), intro: t('Pick who joins. You can add more later.'),
    name: { value: '', placeholder: t`Checkout bug`, maxlength: 80 },
    avatar: person => createElement(Av, { name: person.name, agent: person.main ? null : person, size: 'sm' }), sub: person => person.projectSlug || '',
    countText: (size: number) => t`${size} picked`, goText: t('Create'),
    submit: async ({ name, members, close }) => {
      try { const room = await api<{ id: string }>('/rooms', { method: 'POST', data: { name, members } }); close(); await refresh(); opened(room.id); }
      catch (error) { say((error as Error).message, true); }
    } });
}

export const awayDialog = (room: AnyRoom) => void import('./away').then(module => module.openAway(room));

export const startedOn = (at: string) => new Date(at).toLocaleDateString(locale(), { month: 'short', day: 'numeric', year: 'numeric' });
export const awayUntil = (at: string) => new Date(at).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' });
