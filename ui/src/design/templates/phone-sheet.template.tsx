import { Face, ICONS, PopupButton, Row, Rows, t } from '..';
import { APP, RELEASE, REVIEWER } from '../living/people';

// A SHEET ON THE PHONE: something to pick from a list. It is a PopupButton with rows; on a computer the same thing is a popup at its button.
type Someone = typeof APP;
export function ExampleSheet({ agents, onPick }: { agents: Someone[]; onPick: (id: string) => void }) {
  return (
    <PopupButton word={t('Add agents')} icon={ICONS.plus}>{close => (
      <Rows>{agents.map(agent => <Row key={agent.id} lead={<Face agent={agent} />} title={agent.name} onClick={() => { onPick(agent.id); close(); }} />)}</Rows>
    )}</PopupButton>
  );
}

// What `npm run look` draws. It presses the button itself.
const LONG = { ...APP, name: 'The agent that writes the weekly report for everyone' };
export const place = 'over';
export const examples = { full: <ExampleSheet agents={[APP, REVIEWER, RELEASE]} onPick={() => undefined} />, long: <ExampleSheet agents={[LONG]} onPick={() => undefined} /> };
