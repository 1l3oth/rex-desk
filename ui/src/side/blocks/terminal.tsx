import { Fragment } from 'react';
import type { BlockKind, BodyProps } from '../types';
import { Since, clock } from '../../classic/side-activity';
import { linesOf, saidOf, stateOf, type TermEntry } from '../../components/chat/activity';
import { hhmm } from '../../lib/chat';
import { t } from '../../lib/i18n';
import { useWide } from '../alive';
import { hideSecrets } from '../../../../src/hide-secrets.js';

// Terminal: the command that runs now, or the last one, and what came back. "Open" shows them all, with search.
type Data = { shells: TermEntry[]; /** The agent is at work, so a command without an answer still runs. */ busy: boolean };
const LINES = { s: 3, m: 4, l: 12 }, ROWS = { s: 3, m: 4, l: 10 }, WELL = { s: 3, m: 4, l: 10 };

function State({ entry }: { entry: TermEntry }) {
  const state = stateOf(entry);
  if (state === 'run') return <em>{t('Running')}</em>;
  return state === 'bad' ? <em className="bad">{t('Failed')}</em> : <time>{hhmm(entry.at)}</time>;
}
const commandOf = (entry: TermEntry) => typeof entry.input?.command === 'string' ? hideSecrets(entry.input.command) : saidOf(entry);

const GOOD = /^\s*(?:ok|✓|✔)\b|\b\d+ (?:tests? )?passed\b/i, WRONG = /\b[1-9]\d* failed\b|^\s*(?:✖|not ok|error)\b/i;
function toneOf(line: string) { if (WRONG.test(line)) return 'no'; return GOOD.test(line) ? 'ok' : undefined; }
/** Each line with a name of its own, so one that moves up is not written again. */
function named(lines: string[]): [key: string, line: string][] {
  const seen = new Map<string, number>();
  return lines.map(line => { const count = (seen.get(line) || 0) + 1; seen.set(line, count); return [`${count} ${line}`, line]; });
}
/** The last command as it stands in a terminal: what was typed, what came back, and the cursor while it runs. */
function Well({ entry, rows, runs }: { entry: TermEntry; rows: number; runs: boolean }) {
  const said = linesOf(entry).map(line => hideSecrets(line)), typed = `$ ${commandOf(entry).split('\n')[0]}`, last = said.length ? said : [entry.output ? t('No output.') : t('Still running…')];
  const lines = [typed, ...last].slice(last.length >= rows ? -rows : 0);
  return (
    <pre className="b-out">{named(lines).map(([key, line], index) => (
      <Fragment key={key}>{index ? '\n' : ''}<span className={`typed ${toneOf(line) || ''}`} style={{ animationDelay: `${index * 90}ms` }}>{line}</span></Fragment>
    ))}{runs ? <i className="cursor" /> : null}</pre>
  );
}
function Live({ entry, rows, small, busy }: { entry: TermEntry; rows: number; small: boolean; busy: boolean }) {
  const runs = busy && !entry.output;
  return (
    <div className="tm">
      <p className="run">{runs ? <i className="spin" /> : null}<b>{saidOf(entry)}</b>{runs ? <Since at={entry.at} ahead={0} show={clock} /> : null}{small || runs ? null : <State entry={entry} />}</p>
      <Well key={entry.id || entry.at} entry={entry} rows={rows} runs={runs} />
    </div>
  );
}
function Body({ data, block }: BodyProps<Data>) {
  const { shells, busy } = data, entry = shells.findLast(one => !one.output) || shells.at(-1), small = block.size === 's', wide = useWide();
  if (!entry) return <p className="b-none">{t('No commands yet.')}</p>;
  if (block.view === 'commands') return (
    <ul className="b-list">{shells.slice(-ROWS[block.size]).reverse().map(one => (
      <li key={one.id || one.at}><code>{commandOf(one)}</code>{small ? null : <State entry={one} />}</li>
    ))}</ul>
  );
  if (wide) return <Live entry={entry} rows={WELL[block.size]} small={small} busy={busy} />;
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
  data: ({ shells, working }) => ({ shells, busy: working }),
  Body,
};
