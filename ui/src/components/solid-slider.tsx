import { useEffect, useSyncExternalStore } from 'react';
import { t } from '../lib/i18n';
import { LEAST, seeThroughHere, setSolid, solidNow, startSeeThrough, watchSolid } from '../../../public/see-through.js';

// The see-through window (Windows only): the window bar and Settings share one value, so either slider, Ctrl+Shift+0 and the tray stay in step.
export function SolidSlider({ compact = false }: { compact?: boolean }) {
  const solid = useSyncExternalStore(watchSolid, solidNow);
  useEffect(() => { startSeeThrough(); }, []);
  if (!seeThroughHere()) return null;
  return (
    <span className={`solid-box${compact ? ' compact' : ''}`} data-solid-box style={{ '--solid': `${solid}%` } as React.CSSProperties}>
      <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><circle cx="8" cy="8" r="5.5" fill="none" stroke="currentColor" strokeWidth="1.3" /><path d="M8 2.5a5.5 5.5 0 0 1 0 11z" fill="currentColor" /></svg>
      <input type="range" min={LEAST} max="100" step="1" value={solid} aria-label={t('How solid the window is')} title={t('See-through window: left shows more of what is behind it')}
        onChange={event => setSolid(event.target.value, { keep: false })} onPointerUp={event => setSolid((event.target as HTMLInputElement).value)} onKeyUp={event => setSolid((event.target as HTMLInputElement).value)} />
      {compact ? null : <output>{solid >= 100 ? t('Solid') : `${solid}%`}</output>}
    </span>
  );
}
