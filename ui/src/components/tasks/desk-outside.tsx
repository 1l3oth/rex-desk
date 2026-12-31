import { useEffect, useRef, useState, type ReactNode } from 'react';
import { t } from '../../lib/i18n';
import type { Entry } from '../../lib/inbox';
import { later, outside, useOutside, type OutsideAsk } from '../../lib/outside';
import { queryClient } from '../../lib/query';
import type { WaitsThere } from '../../lib/waits-there';
import { letThisPhoneIn } from '../phone-yes';
import { askWords, type AskWords } from '../../lib/outside-words';
import { ICONS } from '../controls';
import { again, dayClock, Lines, press, tell, Warn } from '../../features/net/ai-bits';
import { Sheet, useDeskLine, type Tile } from './desk-sheet';
import { Changes, useLook } from './outside-changes';

const CUT = 300;

// A device without the computer's yes gets no words of what waits there. All of it is one card, and "Later" puts it away here.
export function WaitsThereCard({ entry, there }: { entry: Entry; there: WaitsThere }) {
  const desk = useDeskLine(), { name, ids, mayAsk } = there;
  const wait: Tile = { key: 'later', label: t('Later'), note: t('Gone here until something new comes'), press: () => { desk.pause(); later(queryClient, ids); } };
  const come: Tile = { key: 'in', yes: true, hand: true, label: t('Let this phone in'), note: t`Once, with a press on ${name}`, press: () => letThisPhoneIn(name) };
  return <Sheet entry={entry} text={entry.text} tiles={mayAsk ? [come, wait] : [wait]} more={!mayAsk ? t('Open Rex Desk there, or on a phone it let in.') : ids.length === 1 ? t`${name} has not said yes to this phone yet, so it cannot show here.` : t`${name} has not said yes to this phone yet, so they cannot show here.`} />;
}

// A line cut in half looks like a mistake, and what stands below it can be missed: while there is more to read, the lower edge says so.
function Paper({ work, children }: { work: boolean; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null), [more, setMore] = useState(false);
  useEffect(() => {
    const paper = box.current!, look = () => setMore(paper.scrollHeight - paper.clientHeight - paper.scrollTop > 8), watch = new ResizeObserver(look);
    watch.observe(paper); watch.observe(paper.firstElementChild!); paper.addEventListener('scroll', look, { passive: true });
    return () => { watch.disconnect(); paper.removeEventListener('scroll', look); };
  }, []);
  const on = () => { const paper = box.current!; paper.focus({ preventScroll: true }); paper.scrollBy({ top: paper.clientHeight * .7 }); };
  return <div ref={box} className={`yd-paper oai-paper${work ? ' work' : ''}`} tabIndex={0}><div className="oai-text">{children}</div>{more ? <button type="button" className="oai-below" onClick={on}>{t('More below')}{ICONS.down}</button> : null}</div>;
}

// What an agent wants to do: one line in everyday words, and what exactly it is once opened.
function Step({ words, open, turn }: { words: AskWords; open: boolean; turn: () => void }) {
  return <><button type="button" className="oai-step" aria-expanded={open} onClick={turn}><span>{words.step}</span>{ICONS.down}</button>
    {open ? <>{words.said ? <blockquote>{words.said}</blockquote> : null}{words.details.length ? <pre>{words.details.join('\n')}</pre> : null}</> : null}</>;
}

// What another AI, or an agent that read outside words, wants a yes for. Only a press here counts, so it goes out at once: there is no Undo to wait for.
export function OutsideQuestion({ entry, ask, profile = '' }: { entry: Entry; ask: OutsideAsk; /** Of an own agent that asks. */ profile?: string }) {
  const desk = useDeskLine(), { data } = useOutside(false), [open, setOpen] = useState(false), [whole, setWhole] = useState<OutsideAsk | null>(null), [reading, setReading] = useState(false);
  const words = askWords(whole || ask), cut = Boolean(ask.long && !whole), ai = data?.mine.find(item => item.id === ask.from?.cn);
  const work = Boolean(words.work && ask.once), looked = useLook(ask, work), look = looked.data, moved = Boolean(look?.files.some(file => file.moved));
  if (!ask.once) return <Sheet entry={entry} text={entry.text} />;
  const read = async () => { if (reading) return; setReading(true); try { const answer = await outside('read', { id: ask.id }); if (answer.ask) { setWhole(answer.ask); if (words.step) setOpen(true); } else tell(answer); } finally { setReading(false); } };
  const send = (choice: 'yes' | 'no') => async () => {
    const answer = await press(whole || ask, choice).catch(() => ({ why: 'failed' }));
    // With nobody else in line the card itself says which files are in the way: a message would lie over them.
    const shown = answer?.why === 'changed' && desk.count < 2 && (await looked.refetch()).data?.files.some(file => file.moved), ok = !shown && tell(answer);
    await again();
    return ok;
  };
  // The lines of a question whose words are its own already stand in the title.
  const details = words.details.length > 0, own = Boolean(words.step) || ask.action === 'tool.allow';
  const paper = (
    <Paper work={work}>
      {words.step ? <Step words={words} open={open} turn={() => setOpen(!open)} /> : null}
      {words.said && !words.step ? <blockquote>{words.said}</blockquote> : null}
      {words.again?.length ? <Warn><b>{t('Look at it again before you send it.')}</b>{words.again.map(what => <small key={what}>{what}</small>)}</Warn> : null}
      {words.links?.length ? <p className="oai-soft">{t('Web addresses in it:')} {words.links.map(link => <b key={link}>{link}</b>)}</p> : null}
      {!work ? null : look ? <Changes look={look} /> : looked.isError ? <p role="alert">{t('The changes did not load.')} <button type="button" className="ctl" disabled={looked.isFetching} onClick={() => void looked.refetch()}>{t('Try again')}</button></p> : <p role="status">{t('Opening…')}</p>}
      {look?.asks ? <><h3>{t`${look.agent} has a question for you`}</h3><blockquote>{cut && [...look.asks].length > CUT ? `${[...look.asks].slice(0, CUT).join('')}…` : look.asks}</blockquote></> : null}
      {own && details && !words.step ? <pre>{words.details.join('\n')}</pre> : null}
      <Lines lines={words.lines} />
      {open && !words.step ? <dl className="oai-facts">{ai ? <><div><dt>{t('Who')}</dt><dd>{ai.back ? t`${ai.name}, from ${ai.back}` : ai.name}</dd></div>{data?.limit ? <div><dt>{t('Today')}</dt><dd>{t`${data.limit.tasks[0]} of ${data.limit.tasks[1]} tasks, ${data.limit.questions[0]} of ${data.limit.questions[1]} questions`}</dd></div> : null}</> : null}
        {!own ? words.details.map((line, index) => <div key={line}><dt>{index ? '' : t('Details')}</dt><dd>{line}</dd></div>) : null}</dl> : null}
    </Paper>
  );
  // Nothing is taken in unseen: no yes before the changes are on the screen, and none for a file that somebody else changed since.
  const careful = Boolean((words.safe || look?.files.some(file => file.hidden)) && !cut), yes: Tile | null = cut ? { key: 'read', yes: true, label: reading ? t('Opening…') : t('Read all of it'), note: t('Then you can say yes'), press: () => void read() }
    : work && moved ? { key: 'look', yes: true, label: looked.isFetching ? t('Opening…') : t('Look again'), note: t('After you put your files back'), press: () => void looked.refetch() }
    : work && !look ? null : { key: 'yes', yes: !careful, label: words.yes, note: words.yesNote, press: from => desk.answer({ from, now: true, kept: true, said: words.yes, about: words.title, send: send('yes') }) };
  // The agent only asked something: there is nothing to say no to.
  const no: Tile | null = ask.action === 'task.take-in' && !words.work ? null : { key: 'no', yes: careful, label: words.no, note: words.noNote, press: from => desk.answer({ from, now: true, kept: true, said: words.no, about: words.title, send: send('no') }) };
  const who = entry.who.name, about = !ask.from?.cn || ask.action === 'task.take-in' ? null : words.by ? t`The words in quotes are from ${words.by}.` : ai?.back ? t`The words in quotes are from ${who}. It came in from ${ai.back}, with your sign-in.` : t`The words in quotes are from ${who}.`;
  return (
    <Sheet entry={entry} profile={profile} text={moved ? t('These files changed meanwhile, so it cannot go in') : words.title} more={moved ? t('Your files are as you left them. Put them back and look again, or throw this away and have the task done again.') : words.said ? about : null} paper={paper}
      // Finished work keeps its two answers in one place, as a wrong press throws it away: only the one that stands out changes.
      tiles={(careful && !words.work ? [no, yes] : [yes, no]).filter(tile => tile !== null)}
      write={no ? <span className="oai-until">{t`No answer until ${dayClock(ask.until)} counts as No.`}</span> : null}
      row={ai || (details && !own) ? <button type="button" className="yd-quiet" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? t('Hide details') : t('Details')}</button> : null} />
  );
}
