import { createFileRoute, redirect } from '@tanstack/react-router';

// The classic app opens on the main chat (Rex Agent); there is no separate desk page.
export const Route = createFileRoute('/')({
  beforeLoad: () => { throw redirect({ to: '/chat' }); },
});
