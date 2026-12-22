import { createFileRoute } from '@tanstack/react-router';
import { ChatPage } from '../components/chat/page';
import { ChatSkeleton } from '../components/skeletons';
import { ErrorView } from '../components/views';
import { stateQuery } from '../lib/query';
import { quietError } from '../lib/api';
import { deskOrLast } from '../lib/last-desk';

// One agent's chat, by its run.
export const Route = createFileRoute('/chat/$runId')({
  // Slow or out of reach, the page opens anyway and waits under a quiet line; only a real failure shows the error page.
  loader: ({ context }) => deskOrLast(context.queryClient, context.queryClient.ensureQueryData(stateQuery)).catch(error => { if (!quietError(error)) throw error; }),
  pendingComponent: ChatSkeleton,
  errorComponent: ({ error, reset }) => <ErrorView error={error} reset={reset} />,
  component: Chat,
});

function Chat() {
  const { runId } = Route.useParams();
  return <ChatPage runId={runId} />;
}
