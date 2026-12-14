import { useCallback, useEffect, useRef, useState } from 'react';
import { create } from 'zustand';
import { api } from '../lib/api';
import { language, t } from '../lib/i18n';

// Learn Rex Desk: the short courses on rexdesk.app, shown inside the app and already signed in. This desk asks the account
// server for a one-time code that lasts 60 seconds, so the address never holds a lasting key and every opening asks for a new one.
export const useStudy = create<{ open: boolean }>(() => ({ open: false }));

export function Study() {
  const open = useStudy(state => state.open);
  return open ? <StudyView /> : null;
}

const shut = () => useStudy.setState({ open: false });

function StudyView() {
  const [src, setSrc] = useState(''), [ready, setReady] = useState(false), [error, setError] = useState('');
  const close = useRef<HTMLButtonElement>(null), asked = useRef(0);
  const load = useCallback(() => {
    const turn = ++asked.current;
    setSrc(''); setReady(false); setError('');
    const theme = document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
    api<{ url: string }>('/study', { method: 'POST', data: { lang: language(), theme } })
      .then(answer => { if (turn === asked.current) setSrc(answer.url); }, (problem: Error) => { if (turn === asked.current) setError(problem.message); });
  }, []);
  useEffect(() => {
    load();
    const before = document.activeElement as HTMLElement | null;
    close.current?.focus();
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); shut(); } };
    document.addEventListener('keydown', onKey, true);
    return () => { asked.current += 1; document.removeEventListener('keydown', onKey, true); before?.focus?.(); };
  }, [load]);
  return (
    <div className="page-view pv study-view" role="dialog" aria-modal="true" aria-label={t('Learn Rex Desk')}>
      <div className="pv-bar"><b>{t('Learn Rex Desk')}</b><span className="spacer" /><button ref={close} type="button" className="btn small" onClick={shut}>{t('Close')}</button></div>
      <div className="study-body">
        {error ? <div className="study-wait" role="alert"><p>{error}</p><button type="button" className="btn small" onClick={load}>{t('Try again')}</button></div>
          : ready ? null : <div className="study-wait" role="status">{t('Loading…')}</div>}
        {src ? <iframe className={`study-frame${ready ? ' on' : ''}`} sandbox="allow-scripts allow-same-origin" referrerPolicy="no-referrer" src={src} title={t('Learn Rex Desk')} onLoad={() => setReady(true)} /> : null}
      </div>
    </div>
  );
}
