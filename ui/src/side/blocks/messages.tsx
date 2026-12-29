import type { BlockKind, BoardAgent, BodyProps, SideInfo, TeamTask } from '../types';
import { Av, RexCore } from '../../classic/av';
import { hhmm } from '../../lib/chat';
import { t } from '../../lib/i18n';
import { flat, tasksWith } from '../work';

// Messages: what this agent and others write to each other, the newest first. "Open" shows every task with its question and answer.
type Talk = { id: string; with: string; agent: BoardAgent | null; words: string; at: string; waits: boolean };
type Data = { name: string; talks: Talk[]; lines: Talk[] };

const atOf = (task: TeamTask) => task.endedAt || task.createdAt || '';
function talkOf(task: TeamTask, { agent, snap }: SideInfo): Talk {
  const mine = task.managerId === agent.id, id = (mine ? task.workerId : task.managerId) || '';
  const other = id === 'main' ? snap.mainAgent : snap.specialists?.find(one => one.id === id);
  const back = task.state === 'needs-manager' ? task.question : task.answer, author = back ? task.workerId : task.managerId;
  const words = flat(back || task.title).slice(0, 160);
  return {
    id: task.id, with: (mine ? task.workerName : task.managerName) || other?.name || t('Rex Agent'), agent: id === 'main' ? { id, name: '', main: true } : other || null,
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
function Body({ data, block, open }: BodyProps<Data>) {
  const small = block.size === 's';
  if (!data.lines.length) return <p className="b-none">{t`Nothing yet. When ${data.name} and another agent write to each other, you read it here.`}</p>;
  if (block.view === 'lines') return (
    <ul className="b-list">{data.lines.slice(0, ROOM[block.size]).map(talk => (
      <li key={talk.id} className={talk.waits ? 'ask' : ''}><span><b>{talk.with}</b>{small ? '' : ` ${talk.words}`}</span><time>{hhmm(talk.at)}</time></li>
    ))}</ul>
  );
  return <ul className="b-talks">{data.talks.slice(0, ROOM[block.size]).map(talk => <TalkRow key={talk.id} talk={talk} small={small} open={open} />)}</ul>;
}

export const messages: BlockKind<Data> = {
  type: 'messages', page: 'messages', name: () => t('Messages'),
  views: [{ id: 'talks', name: () => t('Talks') }, { id: 'lines', name: () => t('One line each') }],
  data: info => {
    const waits = (task: TeamTask) => Number(task.state === 'needs-manager');
    const tasks = tasksWith(info).sort((left, right) => waits(right) - waits(left) || atOf(right).localeCompare(atOf(left)));
    const lines = tasks.slice(0, 30).map(task => talkOf(task, info)), seen = new Set<string>();
    const talks = lines.filter(talk => { const first = !seen.has(talk.with); seen.add(talk.with); return first; });
    return { name: info.agent.name, lines: lines.slice(0, ROOM.l), talks: talks.slice(0, ROOM.l) };
  },
  Body,
};
