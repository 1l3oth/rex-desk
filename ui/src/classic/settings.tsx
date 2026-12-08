import { useEffect } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { openSettings } from '../../../public/chat-settings.js';
import { useSnapshot } from '../lib/query';
import { ChatPage } from '../components/chat/page';
import { classicUi, ctx } from './view';

// Settings in the classic look is the classic dialog over the main chat (public/chat-settings.js), opened by the classic
// module itself; closing it goes back to where the person was.
export function ClassicSettings({ tab }: { tab?: string }) {
  const { data } = useSnapshot();
  const go = useNavigate();
  useEffect(() => {
    if (!data) return;
    classicUi.snap = data;
    if (!document.querySelector('.dialog-back.settings')) openSettings(ctx, tab || 'general');
    const watch = new MutationObserver(() => { if (!document.querySelector('.dialog-back.settings')) { watch.disconnect(); if (history.length > 1) history.back(); else void go({ to: '/chat' }); } });
    watch.observe(document.body, { childList: true });
    return () => { watch.disconnect(); document.querySelector('.dialog-back.settings')?.remove(); };
  }, [Boolean(data), tab]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { classicUi.snap = data; }, [data]);
  return <ChatPage />;
}
