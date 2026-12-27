import { useEffect, useRef, useState } from 'react';
import { animate, useReducedMotion } from 'motion/react';
import { t } from '../../lib/i18n';
import { AiLogo } from '../../components/ai-logo';
import { Av } from '../../classic/av';
import type { Any, Rider } from './data';

export const SPRING = { type: 'spring', stiffness: 210, damping: 27 } as const;
export const SOFT = { type: 'spring', stiffness: 70, damping: 18 } as const;
export const EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

// The mark of an AI in the colour of the words beside it.
export const Mark = ({ ai, size = 20 }: { ai: Any; size?: number }) => <span className="ais-mark"><AiLogo id={ai === 'local' ? 'ollama' : ai} size={size} /></span>;

export const Face = ({ rider, size }: { rider: Pick<Rider, 'id' | 'name' | 'agent'>; size: number }) => <span className="ais-face" style={{ width: size, height: size }}><Av name={rider.name} {...(rider.id === 'main' ? { members: ['main'] } : { agent: rider.agent })} /></span>;

// A number that runs to its new value.
export function Num({ value, as }: { value: number; as: (value: number) => string }) {
  const still = useReducedMotion(), [shown, setShown] = useState(still ? value : 0), last = useRef(shown);
  useEffect(() => {
    if (still) { last.current = value; setShown(value); return undefined; }
    const run = animate(last.current, value, { duration: 0.7, ease: EASE, onUpdate: now => { last.current = now; setShown(now); } });
    return () => run.stop();
  }, [value, still]);
  return <>{as(shown)}</>;
}

export function Switch({ on, set, disabled = false, children }: { on: boolean; set: (on: boolean) => void; disabled?: boolean; children: React.ReactNode }) {
  return <button type="button" role="switch" aria-checked={on} className="ais-switch" disabled={disabled} onClick={() => set(!on)}><span>{children}</span><i aria-hidden="true" /></button>;
}

export const crewText = (crew: Rider[]) => !crew.length ? t('No agent on it now') : crew.length === 1 ? crew[0].name : t`${crew.length} agents`;
