import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { t } from '../../lib/i18n';
import { lineDiff, signs } from '../../lib/line-diff';
import { outside, type Look, type LookFile, type OutsideAsk } from '../../lib/outside';
import { ICONS } from '../controls';
import { Warn } from '../../features/net/ai-bits';

/** What the agent did, read again when the person comes back to the window: the project may have changed meanwhile. */
export const useLook = (ask: OutsideAsk, on: boolean) => useQuery({
  queryKey: ['outside-look', ask.id], enabled: on, staleTime: 0, retry: 1, refetchOnWindowFocus: true,
  queryFn: async () => { const { look } = await outside('look', { id: ask.from?.cn, number: ask.number }); if (!look) throw new Error('nothing to look at'); return look; },
});

const FEW = 5, KIND: Record<string, string> = { '+': 'add', '-': 'del', '…': 'gap' };
const some = (names: string[]) => { const shown = signs(names.slice(0, FEW).join(', ')); return names.length > FEW ? t`${shown} and ${names.length - FEW} more` : shown; };

function File({ file, open }: { file: LookFile; open: boolean }) {
  const { added, removed, lines } = useMemo(() => lineDiff(file.before, file.after), [file.before, file.after]);
  const shown = !file.moved && (file.what === 'added' || file.before !== null) && (file.what === 'deleted' || file.after !== null);
  const count = file.what === 'deleted' ? t('deleted') : file.what === 'added' ? (shown ? t`new, +${added}` : t('new')) : shown ? `+${added} −${removed}` : '';
  return (
    <details className="oai-file" open={open}><summary><span>{file.name}</span>{file.hidden ? <em>{t('Hidden characters')}</em> : null}{file.runs ? <em>{t('Can run')}</em> : null}{file.moved ? <em>{t('Changed by both')}</em> : null}<small>{count}</small>{ICONS.down}</summary>
      {!shown ? <p>{file.moved ? t('Someone saved this file in your project while the agent was working.') : t('Not shown: it is not text, or it is too long.')}</p>
        : lines.length ? <pre>{lines.map((line, index) => <span key={index} className={KIND[line[0]]}>{line}</span>)}</pre> : <p>{t('Only the ends of its lines changed.')}</p>}</details>
  );
}

export function Changes({ look }: { look: Look }) {
  // A file that keeps the work out comes first.
  const moved = look.files.filter(file => file.moved), files = [...moved, ...look.files.filter(file => !file.moved)], hidden = files.some(file => file.hidden);
  return <>
    {look.limit ? <Warn>{t('It stopped at its limit: the work may be half done.')}</Warn> : null}
    <h3>{t`What ${look.agent} changed`}</h3>
    {hidden ? <Warn>{t('There are hidden characters in these files. Take them in only if you know why.')}</Warn> : null}
    {!moved.length && !hidden && files.some(file => file.runs) ? <p className="oai-soft">{t('Files that can run, or give orders to an agent, are on top.')}</p> : null}
    <div className="oai-files">{files.map((file, index) => <File key={file.name} file={file} open={!index} />)}</div>
    {look.leftOut.length ? <p className="oai-soft">{t`Left out, not touched: ${some(look.leftOut)}`}</p> : null}
    {look.notTaken.length ? <p className="oai-soft">{t`Never taken in: ${some(look.notTaken)}`}</p> : null}
  </>;
}
