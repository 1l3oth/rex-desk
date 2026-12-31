import { useEffect, useState, useSyncExternalStore } from 'react';
import type { ChatEvent } from '../../lib/chat';
import { onPartial, type LivePart } from '../../lib/query';
import { markdown } from '../../lib/rich';
import { Bubble } from './items';

// The reply as it is written. Its words come up to eight times a second, so they stay out of the chat page: a new word draws this one
// bubble again, not the message box, the head and the right side with it. The page only hears when a reply begins and when it is gone.
type Reply = { text: string; doneAt: number; eventId: string };
const NONE: Reply = { text: '', doneAt: 0, eventId: '' };
const saysIt = (event: ChatEvent, text: string) => (event.kind === 'agent-text' || event.kind === 'message') && String(event.text || event.message || '').trim() === text;

/** Its words, or nothing once the saved message is in the chat. */
function shown(reply: Reply, events: ChatEvent[]) {
  const text = reply.text.trim();
  if (!text || (reply.eventId && events.some(event => event.uid === reply.eventId)) || events.some(event => saysIt(event, text))) return '';
  return reply.text;
}

function replyOf(runId: string) {
  let now = NONE, timer = 0;
  const listeners = new Set<() => void>();
  const set = (next: Reply) => { now = next; for (const listener of listeners) listener(); };
  const take = (data: LivePart) => {
    if (data.tool || data.voiceOnly || data.runId !== runId || (data.done && !now.text)) return;
    clearTimeout(timer);
    set({ text: String(data.text || (data.done ? now.text : '')), doneAt: data.done ? Date.now() : 0, eventId: data.done ? String(data.eventId || '') : '' });
    // It leaves when the saved message lands, or 4 s after it ends.
    if (data.done) timer = window.setTimeout(() => set(NONE), 4000);
  };
  return {
    now: () => now,
    listen: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    follow: () => { const off = onPartial(take); return () => { off(); clearTimeout(timer); }; },
  };
}
export type LiveWords = ReturnType<typeof replyOf>;

/** The live reply of this chat, and whether it is on the screen. */
export function useLiveReply(runId: string, events: ChatEvent[]) {
  const [reply] = useState(() => replyOf(runId));
  useEffect(() => reply.follow(), [reply]);
  return { reply, writes: useSyncExternalStore(reply.listen, () => shown(reply.now(), events) !== '') };
}

export function LiveReply({ reply, name }: { reply: LiveWords; name: string }) {
  const { text } = useSyncExternalStore(reply.listen, reply.now);
  return text ? <Bubble name={name} html={markdown(text)} /> : null;
}
