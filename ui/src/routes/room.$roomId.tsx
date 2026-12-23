import { createFileRoute } from '@tanstack/react-router';
import { RoomPage } from '../components/rooms/room';
import { RoomSkeleton } from '../components/skeletons';
import { ErrorView } from '../components/views';
import { stateQuery } from '../lib/query';
import { quietError } from '../lib/api';
import { deskOrLast } from '../lib/last-desk';

// One group chat (meeting room), by its id.
export const Route = createFileRoute('/room/$roomId')({
  // Slow or out of reach, the page opens anyway and waits under a quiet line; only a real failure shows the error page.
  loader: ({ context }) => deskOrLast(context.queryClient, context.queryClient.ensureQueryData(stateQuery)).catch(error => { if (!quietError(error)) throw error; }),
  pendingComponent: RoomSkeleton,
  errorComponent: ({ error, reset }) => <ErrorView error={error} reset={reset} />,
  component: Room,
});

function Room() {
  const { roomId } = Route.useParams();
  return <RoomPage roomId={roomId} />;
}
