import { useEffect, useRef, type CSSProperties, type ReactNode } from 'react';
import { play } from './glide';

// Every choice of the right side: a sunk track, and a drop of glass that slides under what is picked, as on the left side
// (public/side-glass.css). On a phone it is a plain row of buttons.
export type Pick = { id: string; label: ReactNode; /** For the tests and the feature map: data-scope, data-pick... */ mark?: Record<`data-${string}`, string | undefined> };
type ChoiceProps = { list: Pick[]; at: string; pick: (id: string) => void; label?: string; labelledBy?: string; whole?: boolean; className?: string };

const SQUASH = [{ scale: '1 1' }, { scale: '1.16 .86', offset: 0.4 }, { scale: '1 1' }];
export function Choice({ list, at, pick, label, labelledBy, whole = false, className = '' }: ChoiceProps) {
  const drop = useRef<HTMLElement>(null), place = list.findIndex(one => one.id === at), was = useRef(place);
  useEffect(() => {
    if (was.current !== place && was.current >= 0 && place >= 0 && drop.current) play(drop.current, SQUASH, 420);
    was.current = place;
  }, [place]);
  const style = { '--n': list.length, '--at': Math.max(0, place) } as CSSProperties;
  return (
    <div className={`b-choice ${className}${whole ? ' whole' : ''}`} role="group" aria-label={label} aria-labelledby={labelledBy} data-none={place < 0 ? '' : undefined} style={style}>
      <i ref={drop} className="drop" aria-hidden="true" />
      {list.map(one => <button key={one.id} type="button" {...one.mark} aria-pressed={one.id === at} onClick={() => pick(one.id)}>{one.label}</button>)}
    </div>
  );
}
