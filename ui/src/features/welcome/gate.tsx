import { lazy, Suspense, useEffect, useLayoutEffect, useRef } from 'react';
import { detachedHere } from '../../lib/detach';
import { t } from '../../lib/i18n';
import { useSnapshot } from '../../lib/query';
import type { Snapshot } from '../../lib/types';
import { useWelcome } from './store';
import { SurveyGate } from './survey';
import './gate.css';

const Flow = lazy(() => import('./flow'));
type Fresh = Snapshot & { devSkipSetup?: boolean; config?: { tourDismissed?: boolean; repositories?: unknown[] } };

// The welcome of a new desk, the tour from the account menu, and two short questions when the server asks for them.
export function WelcomeGate() {
  const snap = useSnapshot().data as Fresh | undefined, { stage, set } = useWelcome(), met = useRef(false), config = snap?.config;
  const fresh = Boolean(config && !config.tourDismissed && !config.repositories?.length && !snap?.devSkipSetup && !snap?.lockFirst) && !detachedHere && !document.documentElement.classList.contains('embed');
  useEffect(() => { if (fresh && !met.current) { met.current = true; set('questions'); } }, [fresh, set]);
  const covered = stage === 'questions' || stage === 'opening';
  useLayoutEffect(() => { document.documentElement.classList.toggle('wlc-on', covered); return () => document.documentElement.classList.remove('wlc-on'); }, [covered]);
  // Answered in another window, or on the phone.
  useEffect(() => { if (stage === 'questions' && config?.tourDismissed) set(''); }, [stage, config?.tourDismissed, set]);
  if (snap?.devSkipSetup) return <div className="dev-skip-note">{t('Setup skipped (dev)')}</div>;
  if (stage) return <Suspense fallback={covered ? <div className="wlc" aria-busy="true" /> : null}><Flow /></Suspense>;
  // Somebody who was just welcomed is asked at the next start.
  return met.current ? null : <SurveyGate />;
}
