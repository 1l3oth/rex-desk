import { Block, Button, Empty, Face, ICONS, Loading, Page, Problem, Row, Rows, t } from '..';
import { APP, REVIEWER } from '../living/people';

// A PAGE. Copy this file to ui/src/features/<name>/, rename it, then change the words and the rows.
type Item = { id: string; name: string; what: string; when: string; agent: typeof APP };
type Props = { /** undefined: still loading. */ items?: Item[]; failed?: boolean; onAgain: () => void; onOpen: (id: string) => void; onAdd: () => void };

export function ExamplePage({ items, failed, onAgain, onOpen, onAdd }: Props) {
  const add = <Button kind="main" icon={ICONS.plus} onClick={onAdd}>{t('Add a task')}</Button>;
  if (items && !items.length) return <Page title={t('Tasks')}><Empty whole title={t('No tasks yet')} action={add}>{t('What an agent should do next stands here.')}</Empty></Page>;
  return (
    <Page title={t('Tasks')} action={add}>
      <Block title={t('In progress')} end={items?.length}>
        {failed ? <Problem title={t('Could not load this.')} onRetry={onAgain} /> : null}
        {!failed && !items ? <Loading /> : null}
        {items ? <Rows>{items.map(item => <Row key={item.id} lead={<Face agent={item.agent} />} title={item.name} sub={item.what} end={item.when} onClick={() => onOpen(item.id)} />)}</Rows> : null}
      </Block>
    </Page>
  );
}

// What `npm run look` draws. Keep all five.
const no = () => undefined, acts = { onAgain: no, onOpen: no, onAdd: no };
const ITEMS: Item[] = [
  { id: '1', name: 'Search finds every note', what: 'App Agent', when: '12:40', agent: APP },
  { id: '2', name: 'Check the new sign-in', what: 'Code Reviewer', when: '09:14', agent: REVIEWER },
];
const LONG = [{ ...ITEMS[0], name: 'Search finds every note, also those with a word that stands only in the title or in the name of a file' }];
export const place = 'page';
export const examples = {
  full: <ExamplePage items={ITEMS} {...acts} />,
  empty: <ExamplePage items={[]} {...acts} />,
  loading: <ExamplePage {...acts} />,
  problem: <ExamplePage failed {...acts} />,
  long: <ExamplePage items={LONG} {...acts} />,
};
