import { useEffect, useRef, useState, type RefObject } from 'react';
import { ActivityTab } from '../classic/side-activity';
import { About, FilesTab, TeamTasks, teamOf, useSheetEscape, useSideClicks, useTick } from '../classic/side';
import { Grip, NowBar, SideHead, sidePage, type Doing, type SidePage } from '../classic/side-frame';
import { openSide, useSideTab } from '../classic/side-tab';
import { Av, RexCore } from '../classic/av';
import { usePanes } from '../classic/panes';
import { guardStopped, nowText, stateLabel, stateTone } from '../classic/rail';
import { Terminal, type TermEntry } from '../components/chat/activity';
import { Yours } from '../components/terminal/yours';
import type { Plan } from '../lib/chat-head';
import type { ChatEvent } from '../lib/chat';
import { statusText, t } from '../lib/i18n';
import { endHint, hush, idOf, sawHint, shownBoard, start, stop, useArrange } from './arrange';
import { Board } from './board';
import { kindOf } from './blocks';
import { activityOf } from './blocks/now';
import { drop } from './drag';
import { Pop, TopStrip, closePop } from './tools';
import type { BoardAgent, BoardRun, BoardSnap, BoardTask, SideInfo } from './types';

// The right side of an agent's chat: its board, or one block of it over the whole panel. The head, the edge and the bar at the
// bottom are in classic/side-frame.tsx.
type SideProps = { snap: BoardSnap; run: BoardRun; agent: BoardAgent; events: ChatEvent[]; shells: TermEntry[]; close: () => void; task?: BoardTask | null; plan?: Plan | null };

function toneOf(asks: boolean, working: boolean): Doing['tone'] {
  if (asks) return 'ask';
  return working ? 'on' : '';
}
/** The words and the step for the block Now and for the bar on the pages. */
function stepOf({ run, plan }: SideProps) {
  const own = run.workNotes?.plan, steps = own?.steps?.length || 0, at = steps ? own?.at || 0 : plan?.at || 0, of = steps || plan?.of || 0;
  return at && at <= of ? t`Step ${at} of ${of}` : '';
}
function doingNow(props: SideProps, working: boolean, title: string): Doing {
  const { run, agent } = props;
  const asks = run.state === 'waiting' || Boolean(run.activity?.wait), rest = statusText(agent.status?.label) || stateLabel(run);
  const now = guardStopped(run) ? t('Stopped') : (working && nowText(run.activity)) || rest;
  return { line: asks ? t('Needs you') : now, tone: toneOf(asks, working), step: [working ? stepOf(props) : '', title].filter(Boolean).join(', ') };
}
function infoOf(props: SideProps): SideInfo {
  const { snap, run, agent, events, shells, task = null, plan } = props;
  const working = stateTone(run) === 'working', title = task?.titleEn || task?.title || '';
  const face = agent.main ? <RexCore size="sm" agents={(snap.specialists || []).filter(item => item.kind !== 'main').length} /> : <Av name={agent.name} agent={agent} size="sm" />;
  return { snap, run, agent, events, shells, task, working, stopped: guardStopped(run), title, plan, doing: doingNow(props, working, title), face };
}

/** A closed panel draws nothing and reads nothing; it stays for the moment it slides away. */
export function ChatSide(props: SideProps) {
  const on = usePanes(state => state.side), [there, setThere] = useState(on);
  useEffect(() => { const timer = setTimeout(() => setThere(on), on ? 0 : 400); return () => clearTimeout(timer); }, [on]);
  return on || there ? <SideIn {...props} /> : null;
}

const PAGE_BLOCK: Record<Exclude<SidePage, 'board'>, string> = { activity: 'now', messages: 'messages', files: 'files', terminal: 'terminal', about: 'about' };
function Page({ page, info, connectors }: { page: Exclude<SidePage, 'board'>; info: SideInfo; connectors: boolean }) {
  const { snap, run, agent, events, shells } = info, part = useSideTab(state => state.part);
  if (page === 'activity') return <ActivityTab key={run.id} {...activityOf(info)} />;
  if (page === 'files') return <FilesTab snap={snap} run={run} agent={agent} />;
  if (page === 'terminal') return <Terminal entries={shells} yours={<Yours path={agent.main ? '/chat' : `/chat/${run.id}`} />} />;
  if (page === 'about') return <About snap={snap} run={run} agent={agent} events={events} part={part} connectors={connectors} />;
  const { tasks } = teamOf(snap, agent.id), none = t`Nothing yet. When ${agent.name} and another agent write to each other, you read it here.`;
  return <div className="side-body">{tasks.length ? <TeamTasks agent={agent} tasks={tasks} /> : <p className="wk-none">{none}</p>}</div>;
}

/** Escape goes one step back: the small window, Arrange, a page. */
function useBack(box: RefObject<HTMLElement | null>, onBoard: boolean, back: () => void) {
  const on = useArrange(state => state.on), latest = useRef(back);
  useEffect(() => { latest.current = back; });
  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      const at = document.activeElement, here = box.current?.contains(at) || at?.closest('.b-pop') || (on && at === document.body);
      if (event.key !== 'Escape' || event.defaultPrevented || !here) return;
      event.preventDefault();
      if (useArrange.getState().pop) closePop();
      else if (useArrange.getState().held) drop(false);
      else if (on) { stop(); document.querySelector<HTMLElement>('[data-arrange]')?.focus(); }
      else latest.current();
    };
    if (!onBoard || on) document.addEventListener('keydown', escape);
    return () => document.removeEventListener('keydown', escape);
  }, [box, onBoard, on]);
}
function ArrangeButton() {
  const on = useArrange(state => state.on);
  const press = () => { endHint(); if (on) stop(); else start(); };
  return <button type="button" className={`wk-word wk-arrange${on ? ' main' : ''}`} data-arrange aria-pressed={on} onClick={press}>{on ? t('Done') : t('Arrange')}</button>;
}

let shown = '';
function SideIn(props: SideProps) {
  useTick(state => state.n);
  const { run, events, close } = props, box = useRef<HTMLDivElement>(null), { tab, set } = useSideTab(), page = sidePage(tab);
  useSideClicks(box, { run, events });
  useSheetEscape(close);
  // Another agent has another board, so that is what shows first.
  useEffect(() => {
    if (shown && shown !== run.id) { stop(); hush(); if (page !== 'board') set(''); }
    shown = run.id;
  }, [run.id, page, set]);
  useEffect(() => { sawHint(); return stop; }, []);
  const ahead = useArrange(state => state.ahead), on = useArrange(state => state.on);
  const info = infoOf(props), board = shownBoard(props.snap, props.agent, ahead), onBoard = page === 'board', agent = idOf(props.agent);
  const back = () => openSide('');
  useBack(box, onBoard, back);
  useEffect(() => { if (!onBoard) stop(); }, [onBoard]);
  const says = onBoard ? board.some(block => block.type === 'now') : page === 'activity';
  return (
    <div ref={box} data-feature="side-panel" className="md-in">
      <Grip />
      {onBoard
        ? <SideHead title={info.agent.name} note={on ? t('Arrange') : t('Board')} close={close}><ArrangeButton /></SideHead>
        : <SideHead title={kindOf(PAGE_BLOCK[page])?.name() || ''} back={back} close={close} />}
      {onBoard && on ? <TopStrip agent={agent} board={board} /> : null}
      <div className="wk-page" id="side-page" data-side-page={page} tabIndex={-1} key={page}>
        {onBoard ? <Board board={board} info={info} /> : <Page page={page} info={info} connectors={tab === 'connectors'} />}
      </div>
      {says ? null : <NowBar face={info.face} doing={info.doing} open={() => openSide('activity')} />}
      {onBoard && on ? <Pop agent={agent} board={board} /> : null}
    </div>
  );
}
