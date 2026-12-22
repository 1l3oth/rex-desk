import { createFileRoute } from '@tanstack/react-router';
import { ChatPage } from '../components/chat/page';
import { ChatSkeleton } from '../components/skeletons';
import { ErrorView } from '../components/views';
import { stateQuery } from '../lib/query';
import { quietError } from '../lib/api';
import { deskOrLast } from '../lib/last-desk';

// The main chat (Rex Agent).
export const Route = createFileRoute('/chat/')({
  // Slow or out of reach, the page opens anyway and waits under a quiet line; only a real failure shows the error page.
  loader: ({ context }) => deskOrLast(context.queryClient, context.queryClient.ensureQueryData(stateQuery)).catch(error => { if (!quietError(error)) throw error; }),
  pendingComponent: ChatSkeleton,
  errorComponent: ({ error, reset }) => <ErrorView error={error} reset={reset} />,
  component: () => <ChatPage />,
});
