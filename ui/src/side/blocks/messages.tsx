import type { BlockKind, BoardAgent, BodyProps, SideInfo, TeamTask } from '../types';
import { Av, RexCore } from '../../classic/av';
import { useCalm } from '../../lib/calm';
import { hhmm } from '../../lib/chat';
import { shortName } from '../../lib/desks';
import { t } from '../../lib/i18n';
import { MiniFace, useMood, useRows, useWide } from '../alive';
import { flat, tasksWith, withWhom } from '../work';

// Messages: what this agent and others write to each other, the newest first. "Open" shows every task with its question and answer.
type Talk = { id: string; who: string; with: string; agent: BoardAgent | null; words: string; at: string; waits: boolean; /** The other one works on it now. */ open: boolean };
type Data = { name: string; talks: Talk[]; lines: Talk[] };

const atOf = (task: TeamTask) => task.endedAt || task.createdAt || '';
function talkOf(task: TeamTask, info: SideInfo): Talk {
  const { agent } = info, mine = task.managerId === agent.id, other = withWhom(task, info);
  const back = task.state === 'needs-manager' ? task.question : task.answer, author = back ? task.workerId : task.managerId;
  const words = flat(back || task.title).slice(0, 160);
  return {
    id: task.id, who: other.id, with: other.name, agent: other.agent, open: mine && task.state === 'working',
    words: author === agent.id ? `${agent.name}: ${words}` : words, at: atOf(task), waits: mine && task.state === 'needs-manager',
  };
}

const ROOM = { s: 2, m: 3, l: 8 };
function Face({ talk }: { talk: Talk }) {
  return <span className={`wk-face${talk.waits ? ' ask' : ''}`}>{talk.agent?.main ? <RexCore size="xs" /> : <Av name={talk.with} agent={talk.agent} size="xs" />}</span>;
}
function TalkRow({ talk, small, open }: { talk: Talk; small: boolean; open: () => void }) {
  return (
    <li><button type="button" onClick={open}>
      <Face talk={talk} />
      <span><b>{talk.with}</b>{small ? null : <small>{talk.waits ? <em>{t('Waits for an answer')} </em> : null}{talk.words}</small>}</span>
      {small ? null : <time>{hhmm(talk.at)}</time>}
    </button></li>
  );
}
/** One who writes the answer right now is seen writing. */
function LiveRow({ talk, small, open }: { talk: Talk; small: boolean; open: () => void }) {
  const person = { id: talk.who, name: talk.with, agent: talk.agent }, mood = useMood(person), calm = useCalm(), writes = talk.open && mood === 'working' && !calm;
  return (
    <li data-row={talk.who}><button type="button" onClick={open}><i className="sweep" aria-hidden="true" />
      <MiniFace person={person} waits={talk.waits} />
      <span className="tx"><b>{small ? shortName(talk.with) : talk.with}</b>
        <small>
          {writes ? <span className="tw3" role="img" aria-label={t('Writes something now')}><i /><i /><i /></span> : null}
          {talk.waits ? <em>{t('Waits for an answer')} </em> : null}{talk.words}
        </small>
      </span>
      <time>{hhmm(talk.at)}</time>
    </button></li>
  );
}
function LiveTalks({ talks, small, open }: { talks: Talk[]; small: boolean; open: () => void }) {
  const box = useRows(talks.map(talk => ({ id: talk.who, words: talk.words })));
  return <ul className="tk-list" ref={box}>{talks.map(talk => <LiveRow key={talk.who} talk={talk} small={small} open={open} />)}</ul>;
}
function Body({ data, block, open }: BodyProps<Data>) {
  const small = block.size === 's', wide = useWide();
  if (!data.lines.length) return <p className="b-none">{t`Nothing yet. When ${data.name} and another agent write to each other, you read it here.`}</p>;
  if (block.view === 'lines') return (
    <ul className="b-list">{data.lines.slice(0, ROOM[block.size]).map(talk => (
      <li key={talk.id} className={talk.waits ? 'ask' : ''}><span><b>{talk.with}</b>{small ? '' : ` ${talk.words}`}</span><time>{hhmm(talk.at)}</time></li>
    ))}</ul>
  );
  if (wide) return <LiveTalks talks={data.talks.slice(0, ROOM[block.size])} small={small} open={open} />;
  return <ul className="b-talks">{data.talks.slice(0, ROOM[block.size]).map(talk => <TalkRow key={talk.id} talk={talk} small={small} open={open} />)}</ul>;
}

export const messages: BlockKind<Data> = {
  type: 'messages', page: 'messages', name: () => t('Messages'),
  views: [{ id: 'talks', name: () => t('Talks') }, { id: 'lines', name: () => t('One line each') }],
  data: info => {
    const waits = (task: TeamTask) => Number(task.state === 'needs-manager');
    const tasks = tasksWith(info).sort((left, right) => waits(right) - waits(left) || atOf(right).localeCompare(atOf(left)));
    const lines = tasks.slice(0, 30).map(task => talkOf(task, info)), seen = new Set<string>();
    const talks = lines.filter(talk => { const first = !seen.has(talk.who); seen.add(talk.who); return first; });
    return { name: info.agent.name, lines: lines.slice(0, ROOM.l), talks: talks.slice(0, ROOM.l) };
  },
  Body,
};
