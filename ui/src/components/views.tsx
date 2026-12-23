import { Component, useEffect, useRef } from 'react';
import { Link, useRouter } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { t } from '../lib/i18n';
import type { Agent } from '../lib/types';
import { useSnapshot } from '../lib/query';
import { AwayWords, InNoteSlot, noteTab } from './desk-note';

// The page shape while data is on its way: never an empty screen.
export function PageSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div aria-busy="true" aria-label={t('Loading')}>
      <div className="skel skel-title" />
      <div className="skel-stack">{Array.from({ length: rows }, (_, index) => <div key={index} className="skel skel-row" />)}</div>
    </div>
  );
}

// The computer is slow or out of reach (Rex 12-22, a desk that took 6 minutes to open: "it should load the chat, not the
// error"): the page keeps what it has, says so in one quiet line, and asks again every 3 s until it answers. The callers
// ask with cancelRefetch false: a read still waiting on a slow desk is left to finish, not cut off and started over.
export function Waiting({ error, retry }: { error: unknown; retry: () => void }) {
  const again = useRef(retry); again.current = retry;
  useEffect(() => { const timer = setInterval(() => again.current(), 3000); return () => clearInterval(timer); }, []);
  const message = error instanceof Error && error.message ? error.message : t('Cannot reach your computer. Trying again.');
  // The desk-wide line already says it (Offline in __root): one line, not two.
  const desk = useSnapshot();
  if (desk.data && (desk.isError || desk.data.kept)) return null;
  return <InNoteSlot><div data-feature="chat-waiting" className="offline" role="status" tabIndex={noteTab()} title={message}><AwayWords full={message} /></div></InNoteSlot>;
}

// Something failed: say what in plain words, and always offer a way back.
export function ErrorView({ error, reset }: { error: unknown; reset?: () => void }) {
  const router = useRouter();
  const message = error instanceof Error ? error.message : String(error || '');
  return (
    <div className="notice bad" role="alert">
      <h2>{t('This page did not open')}</h2>
      <p className="muted">{t('Your desk and your chats are safe. Try again, or go back to the desk.')}</p>
      {message ? <p className="muted notice-why">{message}</p> : null}
      <div className="actions">
        <button type="button" className="btn primary" onClick={() => { reset?.(); void router.invalidate(); }}>{t('Try again')}</button>
        <Link to="/" className="btn">{t('Back to the desk')}</Link>
      </div>
    </div>
  );
}

// The last net under the whole app: if the shell itself fails, a plain page with a reload, never a blank window.
export class AppErrorBoundary extends Component<{ children: React.ReactNode }, { error: unknown }> {
  state = { error: null as unknown };
  static getDerivedStateFromError(error: unknown) { return { error }; }
  render() {
    if (!this.state.error) return this.props.children;
    const message = this.state.error instanceof Error ? this.state.error.message : String(this.state.error || '');
    return (
      <div className="notice bad app-crash" role="alert">
        <h2>{t('Rex Desk hit a problem')}</h2>
        <p className="muted">{t('Your desk and your chats are safe. Reload to open it again.')}</p>
        {message ? <p className="muted notice-why">{message}</p> : null}
        <div className="actions">
          <button type="button" className="btn primary" onClick={() => location.reload()}>{t('Reload')}</button>
        </div>
      </div>
    );
  }
}

export function NotFound() {
  return (
    <div className="notice">
      <h2>{t('There is no page here')}</h2>
      <div className="actions"><Link to="/" className="btn primary">{t('Back to the desk')}</Link></div>
    </div>
  );
}

const initials = (name: string) => name.split(/\s+|_/).filter(Boolean).slice(0, 2).map(part => part[0]?.toUpperCase()).join('') || '?';
const spread = (text: string) => [...String(text)].reduce((value, char) => (value * 31 + char.charCodeAt(0)) >>> 0, 7);
// The 128 agent pictures of the classic look, loaded once in their own file after the page shows.
const useAvatars = () => useQuery({ queryKey: ['avatars'], queryFn: () => import('../../../public/avatars.js'), staleTime: Infinity, gcTime: Infinity });
const pictures = new Map<number, string>();

// An agent's face: its own picture, else its picture from the set (as in the classic look), else initials while the set loads.
export function Avatar({ agent, large = false, size, state }: { agent: Pick<Agent, 'name' | 'avatar'> & { id?: string }; large?: boolean; size?: 'sm' | 'md' | 'lg' | 'xl'; state?: string }) {
  const { data } = useAvatars();
  const value = String(agent.avatar || '');
  let image = /^data:image\/(png|jpe?g|webp|gif|svg\+xml)[;,]/.test(value) ? value : '';
  if (!image && data && (agent.id || /^a:\d+$/.test(value))) {
    const list = data.AVATARS as string[], number = Number(/^a:(\d+)$/.exec(value)?.[1] ?? spread(agent.id || agent.name) % list.length) % list.length;
    if (!pictures.has(number)) pictures.set(number, `data:image/svg+xml;charset=utf-8,${encodeURIComponent(list[number])}`);
    image = pictures.get(number)!;
  }
  const sized = size || (large ? 'lg' : 'md');
  return (
    <span className={`avatar ${sized}${large ? ' lg' : ''}${image ? ' pic' : ''}`} aria-hidden="true">
      {image ? <img src={image} alt="" /> : initials(agent.name)}
      {state ? <i className={`presence ${state}`} /> : null}
    </span>
  );
}
