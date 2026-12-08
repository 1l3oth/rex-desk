import { useNavigate } from '@tanstack/react-router';
import { ChatPage } from '../components/chat/page';
import { SettingsDialog } from '../features/settings/dialog';
import { nav } from './open';

// Settings in the classic look is the classic dialog over the main chat; closing it goes back to where the person was.
export function ClassicSettings({ tab }: { tab?: string }) {
  const go = useNavigate();
  const close = () => { if (history.length > 1) history.back(); else void go({ to: '/chat' }); };
  const open = (type: string, id?: string) => { setTimeout(() => nav.open?.(type, id), 0); };
  return <><ChatPage /><SettingsDialog section={tab || 'general'} onClose={close} open={open} /></>;
}
