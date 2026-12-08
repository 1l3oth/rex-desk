import { createFileRoute, redirect } from '@tanstack/react-router';
import { ChatList } from '../components/chatlist';

// On a phone the chat list is its own page (the Chats tab); a wide window shows it beside every chat instead.
export const Route = createFileRoute('/chats')({
  beforeLoad: () => { if (typeof matchMedia === 'function' && !matchMedia('(max-width: 760px)').matches) throw redirect({ to: '/chat' }); },
  component: () => <ChatList page />,
});
