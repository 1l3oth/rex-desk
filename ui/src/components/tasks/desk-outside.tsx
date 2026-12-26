import { useState } from 'react';
import { t } from '../../lib/i18n';
import type { Entry } from '../../lib/inbox';
import { outside, useOutside, type OutsideAsk } from '../../lib/outside';
import { askWords } from '../../lib/outside-words';
import { ICONS } from '../controls';
import { again, clock, press, tell } from '../../features/net/ai-bits';
import { nav } from '../../classic/open';
import { Sheet, useDeskLine } from './desk-sheet';

// What another AI, or an agent that read outside words, wants a yes for. Only a press here counts, so it goes out at once: there is no Undo to wait for.
export function OutsideQuestion({ entry, ask }: { entry: Entry; ask: OutsideAsk }) {
  const desk = useDeskLine(), { data } = useOutside(false), [open, setOpen] = useState(false), [whole, setWhole] = useState<OutsideAsk | null>(null), [reading, setReading] = useState(false);
  const words = askWords(whole || ask), cut = Boolean(ask.long && !whole), ai = data?.mine.find(item => item.id === ask.from?.cn);
  if (!ask.once) return <Sheet entry={entry} text={data ? t`Something waits for you on ${data.home.name}` : entry.text} more={t('Answer it there, or on a phone that computer let in. For your safety it cannot be answered here.')} />;
  const read = async () => { if (reading) return; setReading(true); try { const answer = await outside('read', { id: ask.id }); if (answer.ask) setWhole(answer.ask); else tell(answer); } finally { setReading(false); } };
  const send = (choice: 'yes' | 'no') => async () => {
    const answer = await press(whole || ask, choice).catch(() => ({ why: 'failed' })), ok = tell(answer);
    await again();
    if (ok && choice === 'yes' && ask.action === 'connection.let-in') nav.open?.('net');
    return ok;
  };
  // The lines of a question whose words are its own already stand in the title.
  const details = words.details.length > 0, own = ask.action.startsWith('marked.') || ask.action === 'tool.allow';
  const paper = (
    <div className="yd-paper oai-paper" tabIndex={0}>
      {words.said ? <blockquote>{words.said}</blockquote> : null}{own && details ? <pre>{words.details.join('\n')}</pre> : null}
      <ul className="oai-ticks">{words.lines.map(line => <li key={line}>{ICONS.tick}<span>{line}</span></li>)}</ul>
      {open ? <dl className="oai-facts">{ai ? <><div><dt>{t('Who')}</dt><dd>{ai.back ? t`${ai.name}, from ${ai.back}` : ai.name}</dd></div>{data?.limit ? <div><dt>{t('Today')}</dt><dd>{t`${data.limit.tasks[0]} of ${data.limit.tasks[1]} tasks, ${data.limit.questions[0]} of ${data.limit.questions[1]} questions`}</dd></div> : null}</> : null}
        {!own ? words.details.map((line, index) => <div key={line}><dt>{index ? '' : t('Details')}</dt><dd>{line}</dd></div>) : null}</dl> : null}
    </div>
  );
  const who = entry.who.name, about = !ask.from?.cn ? null : ai?.back ? t`The words in quotes are from ${who}. It came in from ${ai.back}, with your sign-in.` : t`The words in quotes are from ${who}.`;
  return (
    <Sheet entry={entry} text={words.title} more={words.said ? about : null} paper={paper}
      tiles={[cut ? { key: 'read', yes: true, label: reading ? t('Opening…') : t('Read all of it'), note: t('Then you can say yes'), press: () => void read() } : { key: 'yes', yes: true, label: words.yes, note: words.yesNote, press: from => desk.answer({ from, now: true, said: words.yes, about: words.title, send: send('yes') }) },
        { key: 'no', label: words.no, note: words.noNote, press: from => desk.answer({ from, now: true, said: words.no, about: words.title, send: send('no') }) }]}
      write={<span className="oai-until">{t`No answer until ${clock(ask.until)} counts as No.`}</span>}
      row={ai || (details && !own) ? <button type="button" className="yd-quiet" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? t('Hide details') : t('Details')}</button> : null} />
  );
}
