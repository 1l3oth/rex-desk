import { createFileRoute, redirect } from '@tanstack/react-router';
import { lastChat } from '../lib/last-chat';
import { deskOrLast } from '../lib/last-desk';
import { stateQuery } from '../lib/query';

// The desk address with no page in it opens the chat that was open last, or the main chat (Rex Agent).
export const Route = createFileRoute('/')({
  beforeLoad: async ({ context }) => {
    const snap = await deskOrLast(context.queryClient, context.queryClient.ensureQueryData(stateQuery)).catch(() => null), last = lastChat(snap);
    if (last?.runId) throw redirect({ to: '/chat/$runId', params: { runId: last.runId }, replace: true });
    if (last?.roomId) throw redirect({ to: '/room/$roomId', params: { roomId: last.roomId }, replace: true });
    throw redirect({ to: '/chat', replace: true });
  },
});
