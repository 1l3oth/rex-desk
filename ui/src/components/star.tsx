import { useEffect, useState } from 'react';
import { t } from '../lib/i18n';
import { SOCIAL } from '../../../public/social-icons.js';

// After a month of use, on a day the app was open two hours, a small card asks for a GitHub star once.
const KEY = 'rex-desk-star', REPO = 'https://github.com/1l3oth/rex-desk';
const DAY = 86400000, MONTH = 30 * DAY, OPEN_FOR = 2 * 3600000, TICK = 60000;
type StarState = { firstSeen?: number; day?: string; openMs?: number; snoozeUntil?: number; shownDay?: string; starred?: boolean };
const today = () => new Date().toLocaleDateString('en-CA');
const read = (): StarState => { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { return {}; } };
const write = (value: StarState) => { try { localStorage.setItem(KEY, JSON.stringify(value)); } catch { /* private window */ } };

export function due(state = read(), now = Date.now()) {
  if (state.starred || !state.firstSeen) return false;
  return now - state.firstSeen >= MONTH && state.day === today() && (state.openMs || 0) >= OPEN_FOR && now >= (state.snoozeUntil || 0) && state.shownDay !== today();
}

export function StarCard() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const show = () => { write({ ...read(), shownDay: today() }); setOpen(true); };
    (window as unknown as { rexShowStar?: () => void }).rexShowStar = show;
    const start = read(); if (!start.firstSeen) write({ ...start, firstSeen: Date.now() });
    const tick = () => {
      if (document.visibilityState !== 'visible') return;
      const state = read(), day = today();
      write({ ...state, day, openMs: (state.day === day ? state.openMs || 0 : 0) + TICK });
      if (due()) show();
    };
    const timer = setInterval(tick, TICK);
    if (due()) show();
    return () => clearInterval(timer);
  }, []);
  if (!open) return null;
  const act = (choice: 'star' | 'later' | 'close') => {
    const current = read();
    if (choice === 'star') { window.open(REPO, '_blank', 'noopener'); write({ ...current, starred: true }); }
    else write({ ...current, snoozeUntil: Date.now() + (choice === 'later' ? 7 : 3) * DAY });
    setOpen(false);
  };
  return (
    <aside data-feature="star" id="star-card" role="region" aria-label={t('Support Rex Desk')}>
      <button type="button" className="sc-x" aria-label={t`Not now`} onClick={() => act('close')}>×</button>
      <div className="sc-head"><span className="sc-mark"><svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d={SOCIAL.github.path} fill="currentColor" /></svg></span><b>{t`Like Rex Desk?`}</b></div>
      <p>{t`A star on GitHub helps more people find it, and keeps it free and open source.`}</p>
      <div className="sc-acts">
        <button type="button" className="btn quiet" onClick={() => act('later')}>{t`Later`}</button>
        <button type="button" className="btn primary" onClick={() => act('star')}><svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z" fill="currentColor" /></svg> {t`Star on GitHub`}</button>
      </div>
    </aside>
  );
}
