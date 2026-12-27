import { AIS, type AiId, type Level } from '../lib/ai-levels';

// The Rex Desk logo in small: four squares, each as full as that AI still is. An AI without a known level is a pale square.
export function AiMini({ levels, size = 18, on, pick, name }: { levels: Record<AiId, Level | null>; size?: number; on?: string; pick?: (ai: AiId) => void; name?: (ai: AiId) => string }) {
  const look = (ai: AiId) => ({ className: `${levels[ai] ? '' : 'none'}${on === ai ? ' on' : ''}`.trim(), style: { '--c': `var(--ai-${ai})`, '--l': `${levels[ai]?.left ?? 0}%` } as React.CSSProperties });
  return <span className="ai-mini" style={{ width: size, height: size }}>{AIS.map(ai => pick ? <button key={ai} type="button" {...look(ai)} onClick={() => pick(ai)} aria-label={name?.(ai)} aria-pressed={on === ai} /> : <i key={ai} {...look(ai)} />)}</span>;
}
