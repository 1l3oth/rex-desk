import type { BlockKind, BodyProps } from '../types';
import { linesOf, saidOf, stateOf, type TermEntry } from '../../components/chat/activity';
import { hhmm } from '../../lib/chat';
import { t } from '../../lib/i18n';
import { hideSecrets } from '../../../../src/hide-secrets.js';

// Terminal: the command that runs now, or the last one, and what came back. "Open" shows them all, with search.
type Data = { shells: TermEntry[] };
const LINES = { s: 3, m: 4, l: 12 }, ROWS = { s: 3, m: 4, l: 10 };

function State({ entry }: { entry: TermEntry }) {
  const state = stateOf(entry);
  if (state === 'run') return <em>{t('Running')}</em>;
  return state === 'bad' ? <em className="bad">{t('Failed')}</em> : <time>{hhmm(entry.at)}</time>;
}
const commandOf = (entry: TermEntry) => typeof entry.input?.command === 'string' ? hideSecrets(entry.input.command) : saidOf(entry);
function Body({ data, block }: BodyProps<Data>) {
  const { shells } = data, entry = shells.findLast(one => !one.output) || shells.at(-1), small = block.size === 's';
  if (!entry) return <p className="b-none">{t('No commands yet.')}</p>;
  if (block.view === 'commands') return (
    <ul className="b-list">{shells.slice(-ROWS[block.size]).reverse().map(one => (
      <li key={one.id || one.at}><code>{commandOf(one)}</code>{small ? null : <State entry={one} />}</li>
    ))}</ul>
  );
  const lines = linesOf(entry).slice(-LINES[block.size]).map(line => hideSecrets(line));
  return (
    <>
      <p className="b-ran"><span>{saidOf(entry)}</span>{small ? null : <State entry={entry} />}</p>
      <pre className="b-out">{lines.join('\n') || (entry.output ? t('No output.') : t('Still running…'))}</pre>
    </>
  );
}

export const terminal: BlockKind<Data> = {
  type: 'terminal', page: 'terminal', name: () => t('Terminal'), busy: info => info.working && info.shells.some(one => !one.output),
  views: [{ id: 'last', name: () => t('Last lines') }, { id: 'commands', name: () => t('Only commands') }],
  data: ({ shells }) => ({ shells }),
  Body,
};
