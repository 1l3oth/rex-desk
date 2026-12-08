import { createFileRoute } from '@tanstack/react-router';
import { RoomPage } from '../components/rooms/room';
import { RoomSkeleton } from '../components/skeletons';
import { ErrorView } from '../components/views';
import { stateQuery } from '../lib/query';

// One group chat (meeting room), by its id.
export const Route = createFileRoute('/room/$roomId')({
  loader: ({ context }) => context.queryClient.ensureQueryData(stateQuery),
  pendingComponent: RoomSkeleton,
  errorComponent: ({ error, reset }) => <ErrorView error={error} reset={reset} />,
  component: Room,
});

function Room() {
  const { roomId } = Route.useParams();
  return <RoomPage roomId={roomId} />;
}
