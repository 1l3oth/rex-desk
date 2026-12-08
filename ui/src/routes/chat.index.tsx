import { createFileRoute } from '@tanstack/react-router';
import { ChatPage } from '../components/chat/page';
import { ChatSkeleton } from '../components/skeletons';
import { ErrorView } from '../components/views';
import { stateQuery } from '../lib/query';

// The main chat (Rex Agent).
export const Route = createFileRoute('/chat/')({
  loader: ({ context }) => context.queryClient.ensureQueryData(stateQuery),
  pendingComponent: ChatSkeleton,
  errorComponent: ({ error, reset }) => <ErrorView error={error} reset={reset} />,
  component: () => <ChatPage />,
});
