import { useEffect, useRef, useState, type RefObject } from 'react';
import { ActivityTab } from '../classic/side-activity';
import { About, FilesTab, TeamTasks, teamOf, useSheetEscape, useSideClicks, useTick } from '../classic/side';
import { NowBar, SideHead, sidePage, type Doing, type SidePage } from '../classic/side-frame';
import { openSide, useSideTab } from '../classic/side-tab';
import { Av, RexCore } from '../classic/av';
import { usePanes } from '../classic/panes';
import { guardStopped, nowText, stateLabel, stateTone } from '../classic/rail';
import { Terminal, type TermEntry } from '../components/chat/activity';
import { Yours } from '../components/terminal/yours';
import type { Plan } from '../lib/chat-head';
import type { ChatEvent } from '../lib/chat';
import { statusText, t } from '../lib/i18n';
import { useWide } from './alive';
import { endHint, focusBlock, hush, idOf, put, sawHint, shownBoard, start, stop, tell, useArrange } from './arrange';
import { turn } from './back';
import { Board } from './board';
import { kindOf } from './blocks';
import { GalleryPage } from './blocks/gallery';
import { activityOf } from './blocks/now';
import { Menu, closeMenu } from './menu';
import { Sheet, closeSheet, forEveryone } from './sheet';
import { PLUS, Pop, TopStrip, closePop } from './tools';
import { WhoSheet, closeWho } from './who';
import type { Block, BoardAgent, BoardRun, BoardSnap, BoardTask, SideInfo } from './types';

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
export function infoOf(props: SideProps): SideInfo {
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

const PAGE_BLOCK: Record<Exclude<SidePage, 'board'>, string> = { activity: 'now', messages: 'messages', gallery: 'gallery', files: 'files', terminal: 'terminal', about: 'about' };
function Page({ page, info, connectors }: { page: Exclude<SidePage, 'board'>; info: SideInfo; connectors: boolean }) {
  const { snap, run, agent, shells } = info;
  if (page === 'activity') return <ActivityTab key={run.id} {...activityOf(info)} />;
  if (page === 'gallery') return <GalleryPage info={info} />;
  if (page === 'files') return <FilesTab snap={snap} run={run} agent={agent} />;
  if (page === 'terminal') return <Terminal entries={shells} yours={<Yours path={agent.main ? '/chat' : `/chat/${run.id}`} />} />;
  if (page === 'about') return <About snap={snap} run={run} agent={agent} connectors={connectors} />;
  const { tasks } = teamOf(snap, agent.id), none = t`Nothing yet. When ${agent.name} and another agent write to each other, you read it here.`;
  return <div className="side-body">{tasks.length ? <TeamTasks agent={agent} tasks={tasks} /> : <p className="wk-none">{none}</p>}</div>;
}

/** What Escape closes on the board: the small window, the menu, the sheet, the back of a widget, and last the editing. */
function closeOne() {
  const { pop, menu, sheet, flipped } = useArrange.getState();
  if (pop) closePop();
  else if (menu) { closeMenu(); focusBlock(menu.id); }
  else if (sheet === 'who') closeWho();
  else if (sheet) closeSheet();
  else if (flipped) void turn(flipped);
  else { stop(); requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-arrange]')?.focus()); }
}
/** Escape goes one step back: on the board what is open, else a page. */
function useBack(box: RefObject<HTMLElement | null>, onBoard: boolean, back: () => void) {
  const on = useArrange(state => state.on || Boolean(state.menu) || Boolean(state.flipped) || Boolean(state.sheet)), latest = useRef(back);
  useEffect(() => { latest.current = back; });
  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      const at = document.activeElement, here = box.current?.contains(at) || at?.closest('.b-pop') || (on && at === document.body);
      if (event.key !== 'Escape' || event.defaultPrevented || !here) return;
      event.preventDefault();
      if (on) closeOne(); else latest.current();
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
/** The head on a computer: Edit; and while the board is edited only Add widget and Done. */
function EditHead({ info, close }: { info: SideInfo; close: () => void }) {
  const on = useArrange(state => state.on), sheet = useArrange(state => state.sheet), { agent } = info, id = idOf(agent);
  const done = () => {
    stop(); tell(t`Saved for ${agent.name}`, undefined, { text: t('Use it for all agents'), run: () => void forEveryone(id) });
    requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-arrange]')?.focus({ preventScroll: true }));
  };
  const edit = () => { endHint(); start(); }, sheets = () => put({ sheet: sheet ? '' : 'add', menu: null, flipped: '' });
  if (!on) return (
    <SideHead title={agent.name} note={t('Board')} close={close}><button type="button" className="wk-word wk-arrange" data-arrange onClick={edit}>{t('Edit')}</button></SideHead>
  );
  return (
    <div className="side-head wk-bar">
      <button type="button" className="wk-word b-add" aria-expanded={sheet === 'add'} aria-haspopup="dialog" onClick={sheets}>{PLUS}{t('Add widget')}</button>
      <i className="b-mid" /><button type="button" className="wk-word wk-arrange main" data-arrange aria-pressed="true" onClick={done}>{t('Done')}</button>
    </div>
  );
}
function BoardHead({ info, close }: { info: SideInfo; close: () => void }) {
  const on = useArrange(state => state.on), wide = useWide();
  return wide ? <EditHead info={info} close={close} /> : <SideHead title={info.agent.name} note={on ? t('Arrange') : t('Board')} close={close}><ArrangeButton /></SideHead>;
}

/** What stands over the board on a computer: the menu of a widget, and the sheets. */
function Over({ info, board }: { info: SideInfo; board: Block[] }) {
  const on = useArrange(state => state.on), sheet = useArrange(state => state.sheet);
  return (
    <>
      <Menu agent={info.agent} board={board} />
      {on && sheet === 'add' ? <Sheet info={info} board={board} /> : null}
      {sheet === 'who' ? <WhoSheet info={info} board={board} /> : null}
    </>
  );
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
  const ahead = useArrange(state => state.ahead), on = useArrange(state => state.on), wide = useWide();
  const info = infoOf(props), board = shownBoard(props.snap, props.agent, ahead), onBoard = page === 'board', agent = idOf(props.agent);
  const back = () => openSide('');
  useBack(box, onBoard, back);
  useEffect(() => { if (!onBoard) { stop(); put({ menu: null, flipped: '', sheet: '' }); } }, [onBoard]);
  const says = onBoard ? board.some(block => block.type === 'now') : page === 'activity';
  return (
    <div ref={box} data-feature="side-panel" className="md-in">
      {onBoard
        ? <BoardHead info={info} close={close} />
        : <SideHead title={kindOf(PAGE_BLOCK[page])?.name() || ''} back={back} close={close} />}
      {onBoard && on && !wide ? <TopStrip agent={agent} board={board} /> : null}
      <div className="wk-page" id="side-page" data-side-page={page} tabIndex={-1} key={page}>
        {onBoard ? <Board key={agent} board={board} info={info} /> : <Page page={page} info={info} connectors={tab === 'connectors'} />}
      </div>
      {says ? null : <NowBar face={info.face} doing={info.doing} open={() => openSide('activity')} />}
      {onBoard && on && !wide ? <Pop agent={agent} board={board} /> : null}
      {onBoard && wide ? <Over info={info} board={board} /> : null}
    </div>
  );
}
