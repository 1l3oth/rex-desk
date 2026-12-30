import type { BlockKind, BodyProps } from '../types';
import { useDoings } from '../../classic/side-activity';
import { t } from '../../lib/i18n';
import { lineText } from '../../lib/tool-line';
import { wayOf } from '../../lib/way';
import { useFlash, useWide } from '../alive';
import { Rolling } from '../rolling';
import { filesOf, markOf, type ChangedFile } from '../work';

// Files: what the agent changed for the work it is on, or for the last one it finished. "Open" shows its copies of the project.
type Data = { runId: string; mark: string; busy: boolean };
const ROOM = { s: 3, m: 4, l: 12 };

function Row({ file, small, counts }: { file: ChangedFile; small: boolean; counts: boolean }) {
  if (counts) return <li><code>{file.name}</code><em className="b-counts"><i className="add">+{file.added}</i>{file.removed ? <i className="del">−{file.removed}</i> : null}</em></li>;
  if (small) return <li><code>{file.name}</code></li>;
  return <li><span>{lineText(file.what) || file.name}</span><em><code>{file.name}</code></em></li>;
}
const Counted = ({ file }: { file: ChangedFile }) => (
  <em className="b-counts"><i className="add"><Rolling text={`+${file.added}`} /></i>{file.removed ? <i className="del"><Rolling text={`−${file.removed}`} /></i> : null}</em>
);
/** On a computer: a file that was just changed comes to the top, lights up, and its numbers roll. */
function LiveFiles({ files, small, counts }: { files: ChangedFile[]; small: boolean; counts: boolean }) {
  const box = useFlash(files.map(file => ({ id: file.name, words: `${file.added} ${file.removed}` })));
  return (
    <ul className="fi" ref={box}>{files.map(file => (
      <li key={file.name} data-row={file.name}><i className="flash" aria-hidden="true" />
        {counts || small ? <code>{file.name}</code> : <span>{lineText(file.what) || file.name}</span>}
        {counts ? <Counted file={file} /> : null}{counts || small ? null : <em><code>{file.name}</code></em>}
      </li>
    ))}</ul>
  );
}
function Body({ data, block }: BodyProps<Data>) {
  const { data: doings, isPending } = useDoings(data.runId, data.mark), way = wayOf({ rows: doings?.rows || [], plan: doings?.plan, busy: data.busy }), wide = useWide();
  const changed = filesOf(way.stops.flatMap(stop => stop.lead ? [stop.lead, ...stop.rows] : stop.rows)), shown = changed.slice(0, ROOM[block.size]), left = changed.length - shown.length;
  if (!changed.length) return <p className="b-none">{isPending ? t('Loading…') : t('No files changed yet.')}</p>;
  return (
    <>
      {wide ? <LiveFiles files={shown} small={block.size === 's'} counts={block.view === 'changes'} />
        : <ul className="b-list">{shown.map(file => <Row key={file.name} file={file} small={block.size === 's'} counts={block.view === 'changes'} />)}</ul>}
      {left > 0 ? <p className="b-more">{t`${left} more`}</p> : null}
    </>
  );
}

export const files: BlockKind<Data> = {
  type: 'files', page: 'files', name: () => t('Files'),
  views: [{ id: 'names', name: () => t('Names') }, { id: 'changes', name: () => t('With changes') }],
  data: info => ({ runId: info.run.id, mark: markOf(info), busy: info.working || info.run.state === 'waiting' }),
  Body,
};
