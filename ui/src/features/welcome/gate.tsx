import { lazy, Suspense, useEffect, useLayoutEffect, useRef } from 'react';
import { detachedHere } from '../../lib/detach';
import { t } from '../../lib/i18n';
import { useSnapshot } from '../../lib/query';
import { useWelcome } from './store';
import { SurveyGate } from './survey';
import { welcomeFor, type Desk } from './who';
import './gate.css';

const Flow = lazy(() => import('./flow'));

// The welcome of a new desk, the tour from the account menu, and two short questions when the server asks for them.
export function WelcomeGate() {
  const snap = useSnapshot().data as Desk | undefined, { stage, set } = useWelcome(), met = useRef(false), config = snap?.config;
  const fresh = Boolean(welcomeFor(snap)) && !detachedHere && !document.documentElement.classList.contains('embed');
  useEffect(() => { if (fresh && !met.current) { met.current = true; set('questions'); } }, [fresh, set]);
  const covered = stage === 'questions' || stage === 'opening';
  // wlc-on hides the desk and goes early (opening.tsx); wlc-here stays until the welcome is gone.
  useLayoutEffect(() => { const { classList } = document.documentElement; for (const name of ['wlc-on', 'wlc-here']) classList.toggle(name, covered); return () => classList.remove('wlc-on', 'wlc-here'); }, [covered]);
  // Answered in another window, or on the phone.
  useEffect(() => { if (stage === 'questions' && config?.tourDismissed) set(''); }, [stage, config?.tourDismissed, set]);
  if (snap?.devSkipSetup) return <div className="dev-skip-note">{t('Setup skipped (dev)')}</div>;
  if (stage) return <Suspense fallback={covered ? <div className="wlc" aria-busy="true" /> : null}><Flow /></Suspense>;
  // Somebody who was just welcomed is asked at the next start.
  return met.current ? null : <SurveyGate />;
}
