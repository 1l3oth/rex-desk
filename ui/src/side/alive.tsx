import { useLayoutEffect, useRef, useSyncExternalStore, type ReactNode, type RefObject } from 'react';
import { Av, RexCore, WithDot } from '../classic/av';
import type { Mood } from '../lib/desks';
import { plainMood, useMoods } from '../lib/moods';
import { play } from './glide';
import type { BoardAgent } from './types';

// Small parts that several widgets are made of: a face that is awake or asleep, words that roll in, a light that runs over the words.
const WIDE = typeof matchMedia === 'function' ? matchMedia('(min-width: 761px)') : null;
const onWide = (run: () => void) => { WIDE?.addEventListener('change', run); return () => WIDE?.removeEventListener('change', run); };
/** The desk and the glass are for a computer; a phone keeps its plain blocks. */
export const useWide = () => useSyncExternalStore(onWide, () => WIDE?.matches ?? true);

export type Person = { id: string; name: string; agent: BoardAgent | null };
/** As the left side shows it. */
export function useMood({ id, agent }: Person): Mood {
  return useMoods(state => state.of[id]) || plainMood(agent?.status?.state);
}
export const Head = ({ person: { name, agent } }: { person: Person }) => agent?.main ? <RexCore size="sm" /> : <Av name={name} agent={agent} size="sm" />;
/** A face in a list, with the ring or the moon it has on the left side. */
export function MiniFace({ person, waits }: { person: Person; waits: boolean }) {
  const mood = useMood(person);
  return <span className={`seat mini is-${waits ? 'waiting' : mood}`} data-face={person.id}><WithDot><Head person={person} /></WithDot></span>;
}

const ROLL = [{ transform: 'translateY(14px)', opacity: 0 }, { transform: 'none', opacity: 1 }];
/** Rolls in when the words are other ones. */
export function useRoll(words: string): RefObject<HTMLElement | null> {
  const node = useRef<HTMLElement>(null), was = useRef(words);
  useLayoutEffect(() => { if (was.current !== words && node.current) play(node.current, ROLL, 320); was.current = words; }, [words]);
  return node;
}
/** One line of words with a light that runs over it. The light is the same line once more, seen through a window that slides. */
export function Lit({ words, children }: { words: string; children?: ReactNode }) {
  const node = useRoll(words);
  return <span className="lit" ref={node}>{children || words}<i aria-hidden="true"><b>{children || words}</b></i></span>;
}

type RowWords = { id: string; words: string };
type News = (row: HTMLElement) => void;
const swept: News = row => {
  const light = row.querySelector('.sweep'), text = row.querySelector('small');
  if (light) play(light, [{ transform: 'translateX(-100%)', opacity: 1 }, { transform: 'translateX(100%)', opacity: 1 }], 900);
  if (text) play(text, [{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], 300);
};
const flashed: News = row => { const light = row.querySelector('.flash'); if (light) play(light, [{ opacity: 1 }, { opacity: 0 }], 1500); };
/** Rows that change their place glide there, and one with something new gets a light that runs through it. */
export const useRows = (list: RowWords[]) => useChanges(list, swept);
/** The same, and one with something new lights up. */
export const useFlash = (list: RowWords[]) => useChanges(list, flashed);
function useChanges(list: RowWords[], news: News) {
  const box = useRef<HTMLUListElement>(null), was = useRef<Map<string, { top: number; words: string }> | null>(null), key = list.map(one => `${one.id} ${one.words}`).join('|');
  useLayoutEffect(() => {
    const rows = new Map([...box.current?.children || []].flatMap(row => row instanceof HTMLElement && row.dataset.row ? [[row.dataset.row, row] as const] : []));
    for (const { id, words } of list) {
      const row = rows.get(id), before = was.current?.get(id); if (!row || !was.current) continue;
      if (before && Math.abs(before.top - row.offsetTop) > 4) play(row, [{ transform: `translateY(${before.top - row.offsetTop}px)` }, { transform: 'none' }], 380);
      if (before?.words !== words) news(row);
    }
    was.current = new Map(list.flatMap(({ id, words }) => { const row = rows.get(id); return row ? [[id, { top: row.offsetTop, words }] as const] : []; }));
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps -- the key says all of the list that counts
  return box;
}
