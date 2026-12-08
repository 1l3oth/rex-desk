import { createFileRoute } from '@tanstack/react-router';
import { ChatPage } from '../components/chat/page';
import { ChatSkeleton } from '../components/skeletons';
import { ErrorView } from '../components/views';
import { stateQuery } from '../lib/query';

// One agent's chat, by its run.
export const Route = createFileRoute('/chat/$runId')({
  loader: ({ context }) => context.queryClient.ensureQueryData(stateQuery),
  pendingComponent: ChatSkeleton,
  errorComponent: ({ error, reset }) => <ErrorView error={error} reset={reset} />,
  component: Chat,
});

function Chat() {
  const { runId } = Route.useParams();
  return <ChatPage runId={runId} />;
}
