import { Link, useRouter } from '@tanstack/react-router';
import { t } from '../lib/i18n';
import type { Agent } from '../lib/types';

// The page shape while data is on its way: never an empty screen.
export function PageSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div aria-busy="true" aria-label={t('Loading')}>
      <div className="skel skel-title" />
      <div className="skel-stack">{Array.from({ length: rows }, (_, index) => <div key={index} className="skel skel-row" />)}</div>
    </div>
  );
}

// Something failed: say what, and always offer a way back.
export function ErrorView({ error, reset }: { error: unknown; reset?: () => void }) {
  const router = useRouter();
  const message = error instanceof Error ? error.message : String(error || '');
  return (
    <div className="notice bad" role="alert">
      <h2>{t('This page did not open')}</h2>
      <p className="muted">{t('Your desk and your chats are safe. Try again, or go back to the desk.')}</p>
      {message ? <code>{message}</code> : null}
      <div className="actions">
        <button type="button" className="btn primary" onClick={() => { reset?.(); void router.invalidate(); }}>{t('Try again')}</button>
        <Link to="/" className="btn">{t('Back to the desk')}</Link>
      </div>
    </div>
  );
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

export function Avatar({ agent, large = false }: { agent: Pick<Agent, 'name' | 'avatar'>; large?: boolean }) {
  const image = agent.avatar && /^data:image\/(png|jpe?g|webp|gif|svg\+xml);/.test(agent.avatar) ? agent.avatar : '';
  return <span className={`avatar${large ? ' lg' : ''}`} aria-hidden="true">{image ? <img src={image} alt="" /> : initials(agent.name)}</span>;
}
