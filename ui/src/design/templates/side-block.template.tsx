import { Block, Empty, Face, Loading, Problem, Row, Rows, t } from '..';
import { APP, RELEASE, REVIEWER } from '../living/people';

// A BLOCK ON THE RIGHT SIDE of a chat, about 350 px wide. A few short rows; the rest stands behind "Open".
type Item = { id: string; name: string; last: string; when: string; agent: typeof APP };
type Props = { /** undefined: still loading. */ items?: Item[]; failed?: boolean; onAgain: () => void; onOpen: () => void; onPick: (id: string) => void };

export function ExampleBlock({ items, failed, onAgain, onOpen, onPick }: Props) {
  return (
    <Block title={t('Messages')} onOpen={onOpen}>
      {failed ? <Problem title={t('Could not load this.')} onRetry={onAgain} /> : null}
      {!failed && !items ? <Loading /> : null}
      {items && !items.length ? <Empty title={t('Nothing said yet.')} /> : null}
      {items?.length ? <Rows>{items.slice(0, 3).map(item => (
        <Row key={item.id} lead={<Face agent={item.agent} />} title={item.name} sub={item.last} end={item.when} onClick={() => onPick(item.id)} />
      ))}</Rows> : null}
    </Block>
  );
}

// What `npm run look` draws. Keep all five.
const no = () => undefined, acts = { onAgain: no, onOpen: no, onPick: no };
const ITEMS: Item[] = [
  { id: '1', name: 'Code Reviewer', last: 'May I merge the change?', when: '09:14', agent: REVIEWER },
  { id: '2', name: 'App Agent', last: 'The search is ready.', when: '09:12', agent: APP },
  { id: '3', name: 'Release Agent', last: 'Good night.', when: '08:30', agent: RELEASE },
];
const LONG = { ...ITEMS[0], name: 'The agent that writes the weekly report for everyone', last: 'It is long, and I would like to know whether that is all right with you.' };
export const place = 'side';
export const examples = {
  full: <ExampleBlock items={ITEMS} {...acts} />,
  empty: <ExampleBlock items={[]} {...acts} />,
  loading: <ExampleBlock {...acts} />,
  problem: <ExampleBlock failed {...acts} />,
  long: <ExampleBlock items={[LONG]} {...acts} />,
};
