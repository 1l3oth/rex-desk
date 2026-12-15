import { useRef } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { ChatPage } from '../components/chat/page';
import { SettingsDialog } from '../features/settings/dialog';
import { nav } from './open';

// Settings in the classic look is the classic dialog over the main chat; closing it goes back to where the person was.
export function ClassicSettings({ tab }: { tab?: string }) {
  const go = useNavigate();
  const leaving = useRef(0);
  // Opening a page closes Settings first: a history.back() then would land after the new page and undo it.
  // Going back lands a moment later, with Settings still on screen: a second click or Escape in between must not go back one page more.
  const close = () => {
    if (leaving.current || !location.hash.startsWith('#/settings')) return;
    addEventListener('popstate', () => { leaving.current = 0; }, { once: true });
    leaving.current = window.setTimeout(() => { if (history.length > 1) history.back(); else void go({ to: '/chat' }); }, 0);
  };
  const open = (type: string, id?: string) => { clearTimeout(leaving.current); leaving.current = 0; setTimeout(() => nav.open?.(type, id), 0); };
  return <><ChatPage /><SettingsDialog section={tab || 'general'} onClose={close} open={open} /></>;
}
