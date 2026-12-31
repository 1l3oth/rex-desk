import type { BlockKind, BoardAgent, BodyProps, SideInfo } from '../types';
import { ActivityTab, AskCard, LiveCard, Meeting, Rest, Since, clock, long, poseOf, useDoings, type ActivityProps, type Pose } from '../../classic/side-activity';
import { modelOf, placeOf, waitsAfter } from '../../classic/side';
import { provider } from '../../lib/chat';
import { useCalm } from '../../lib/calm';
import { t } from '../../lib/i18n';
import { lineText } from '../../lib/tool-line';
import { forYou, stepNow, wayOf, type Doings, type Stop } from '../../lib/way';
import { workKind } from '../../../../src/work-kind.js';
import { WorkScreen } from '../../design/line/screen';
import type { WorkKind } from '../../design/line/count';
import { Lit, useWide } from '../alive';
import { FlowLine } from '../flow-line';
import { OwnDesk, type Mate } from '../own-desk';
import { helpersAtWork, markOf, tasksWith, withWhom } from '../work';

// Now: the agent's own desk close up, with what it does, how busy it was and which step it is on; in Calm the same without the
// desk. A phone shows the line in short. "Open" shows the whole line, every row of it.
type Data = {
  /** What kind of work it does now; nothing when it does none. */ kind: WorkKind | '';
  runId: string; mark: string; moved: string; pose: Pose; title: string; face: SideInfo['face']; tone: string; person: string;
  helpers: number; after: { id: string; title: string }[]; whole: ActivityProps | null; meeting: SideInfo['snap'] | null; mates: Mate[];
};

export function activityOf({ snap, run, agent, events, task, working, stopped, title, doing, face }: SideInfo): ActivityProps {
  const facts = [provider(agent.provider || 'claude'), agent.model ? modelOf(snap, agent) : '', placeOf(snap, agent)].filter(Boolean);
  return { snap, run, agent, events, working, stopped, title, doing, face, facts, after: waitsAfter(snap, agent.id, String(task?.id || '')) };
}

const BUSY = new Set(['works', 'ask', 'waits', 'stopped']);
type Work = ReturnType<typeof workOf>;
function workOf(data: Data, doings?: Doings & { ahead?: number }) {
  const rows = doings?.rows || [], busy = BUSY.has(data.pose.kind), way = wayOf({ rows, plan: doings?.plan, busy });
  const at = way.stops.findIndex(stop => stop.kind === 'now'), named = way.stops.some(stop => stop.name);
  const asked = way.stops[0]?.lead?.kind === 'got' ? lineText(way.stops[0].lead.title) : '';
  const heading = data.title || asked || (busy ? t('Working on your message') : t('Nothing to do right now'));
  const last = rows.at(-1), moved = [doings?.moved || '', data.moved].sort((one, other) => one.localeCompare(other)).at(-1) || '';
  return { rows, way, at, named, heading, moved, ahead: doings?.ahead || 0, last: last?.end || last?.at || '' };
}

function Head({ data, work }: { data: Data; work: Work }) {
  const since = data.pose.kind === 'works' && work.way.began;
  return (
    <div className="b-top"><b>{work.heading}</b>
      {since ? <Since at={since} ahead={work.ahead} every={20000} show={seconds => t`${long(seconds)} so far`} /> : null}
    </div>
  );
}

type Parts = { data: Data; work: Work; goTo: (page: string) => void };
function Card({ data, work, goTo }: Parts) {
  const { pose } = data, works = pose.kind === 'works';
  if (pose.kind === 'ask' || pose.kind === 'stopped') return <AskCard pose={pose} />;
  if (pose.kind === 'meeting') return <Meeting room={pose.room} snap={data.meeting} />;
  if (pose.kind === 'asleep' || pose.kind === 'off') return <Rest pose={{ ...pose, since: pose.since || work.last }} />;
  const about = { runId: data.runId, snap: null, talk: () => goTo('messages') }, row = works ? work.rows.findLast(one => one.state === 'now') : undefined;
  return <LiveCard words={pose.title} step={works ? stepNow(work.rows) : null} row={row} since={work.moved} ahead={work.ahead} waits={!works} about={about} />;
}

const nameOf = (stop: Stop) => stop.name || (typeof stop.answer === 'object' ? t`Answer to ${stop.answer.name}` : t('Answer to you'));
function Next({ stop, person }: { stop: Stop; person: string }) {
  const theirs = Boolean(person) && (stop.answer === true || forYou(stop.name));
  return <li className="next"><i className={theirs ? 'you' : ''}>{theirs ? person : ''}</i><span>{nameOf(stop)}</span></li>;
}
function doneWords(count: number, named: boolean) {
  if (named) return count === 1 ? t('1 step done') : t`${count} steps done`;
  return count === 1 ? t('1 thing done') : t`${count} things done`;
}

/** The line in short: what is done in one row, the step it is on, what comes. */
function Line({ data, work, open, goTo }: Parts & { open: () => void }) {
  const { stops } = work.way, done = stops.filter(stop => stop.kind === 'done').length, on = stops[work.at], next = stops.filter(stop => stop.kind === 'next');
  const helpers = data.helpers === 1 ? t('1 clone or helper at work') : t`${data.helpers} clones and helpers at work`;
  return (
    <>
      <Head data={data} work={work} />
      <ul className="b-way">
        {done ? <li className="done"><i /><button type="button" onClick={open}>{doneWords(done, work.named)}</button></li> : null}
        {on?.name ? <li className="cur" aria-current="step"><i /><b>{on.name}</b></li> : null}
      </ul>
      <Card data={data} work={work} goTo={goTo} />
      <ul className="b-way">
        {data.helpers ? <li className="help"><i /><button type="button" onClick={open}>{helpers}</button></li> : null}
        {next.map(stop => <Next key={stop.key} stop={stop} person={data.person} />)}
      </ul>
    </>
  );
}

function StepBar({ work }: { work: Work }) {
  if (!work.named || work.at < 0) return null;
  const at = work.at + 1, of = work.way.stops.length, words = t`Step ${at} of ${of}`;
  return <div className="b-step"><span>{words}</span><progress max={of} value={at - 0.5} aria-label={words} /></div>;
}
const wordsOf = ({ pose }: Data) => pose.kind === 'ask' && pose.text ? pose.text : pose.title || t('In a meeting');
const Said = ({ data, look }: { data: Data; look: string }) => <div className={look}><span className={`wk-face ${data.tone}`}>{data.face}</span><p role="status">{wordsOf(data)}</p></div>;

type DeskProps = Parts & { block: BodyProps<Data>['block']; open: () => void };
const SILENT = 300;
/** How long it works; and after a long silence that, said and not judged: a big answer or a slow program takes its time. */
function Times({ work, still }: { work: Work; still: boolean }) {
  if (!work.way.began) return null;
  return <Since at={work.way.began} ahead={work.ahead} every={still ? 20000 : 1000} show={seconds => still ? long(seconds) : clock(seconds)} />;
}
function Quiet({ work }: { work: Work }) {
  if (!work.moved || stepNow(work.rows)?.shell) return null;
  const show = (seconds: number) => seconds < SILENT ? '' : t`No movement for ${Math.floor(seconds / 60)} min`;
  return <p className="nd-quiet"><Since key={work.moved} at={work.moved} ahead={work.ahead} every={20000} show={show} /></p>;
}
function Progress({ work, open }: { work: Work; open: () => void }) {
  if (!work.named || work.at < 0) return null;
  const at = work.at + 1, of = work.way.stops.length, words = t`Step ${at} of ${of}`;
  return (
    <button type="button" className="nd-step" onClick={open}><span>{words}</span>
      <span className="trk" role="progressbar" aria-label={words} aria-valuemin={0} aria-valuemax={of} aria-valuenow={at}>
        <i style={{ transform: `translateX(${at / of * 100 - 100}%)` }} />
      </span>
    </button>
  );
}
/** The large one also says what was done last and what comes. */
function Around({ data, work, open }: { data: Data; work: Work; open: () => void }) {
  const done = work.rows.filter(row => row.kind === 'did' && row.state !== 'now').slice(-4).reverse(), next = work.way.stops.filter(stop => stop.kind === 'next' && stop.name);
  return (
    <>
      <ul className="nd-old">{done.map(row => <li key={row.id}><button type="button" onClick={open}>{lineText(row.title)}</button></li>)}</ul>
      {next.length ? <ul className="b-way">{next.map(stop => <Next key={stop.key} stop={stop} person={data.person} />)}</ul> : null}
      {data.after.length ? <><h4>{t('After this')}</h4><ul className="b-list">{data.after.map(task => <li key={task.id}><span>{task.title}</span></li>)}</ul></> : null}
    </>
  );
}
function doneOf(work: Work) {
  const now = Date.now() + work.ahead;
  return work.rows.flatMap(row => (row.steps || []).filter(step => step.out || row.state !== 'now').map(step => ({ id: step.id, ago: now - Date.parse(step.at) }))).slice(-14);
}
/** What stands on the front of the desk. */
function Front({ data, work, goTo, block, open }: DeskProps) {
  const calm = useCalm(), { pose } = data, small = block.size === 's', does = pose.kind === 'works' || pose.kind === 'waits', whole = block.view !== 'only' && !small;
  const helpers = data.helpers === 1 ? t('1 clone or helper at work') : t`${data.helpers} clones and helpers at work`;
  return (
    <>
      {small ? null : <div className="nd-title"><b>{work.heading}</b>{does ? <Times work={work} still={calm} /> : null}</div>}
      {does && !calm ? <FlowLine id={data.runId} moved={work.moved} done={doneOf(work)} /> : null}
      {does ? <p className={`act${pose.kind === 'waits' ? ' rests' : ''}`} role="status"><i /><Lit words={pose.title} /></p> : <Card data={data} work={work} goTo={goTo} />}
      {does ? <Quiet work={work} /> : null}
      {whole && data.helpers ? <button type="button" className="nd-more" onClick={open}>{helpers}</button> : null}
      {whole ? <Progress work={work} open={open} /> : null}
      {block.size === 'l' ? <Around data={data} work={work} open={open} /> : null}
    </>
  );
}
function Desk(props: DeskProps) {
  const calm = useCalm(), front = <Front {...props} />;
  const { kind } = props.data, screen = kind && props.block.size !== 's' ? <WorkScreen kind={kind} /> : null;
  if (calm) return <div className={`nd${screen ? ' has-screen' : ''}`}>{screen}<div className="nd-front">{front}</div></div>;
  return <OwnDesk mates={props.block.size === 's' ? props.data.mates.filter(mate => mate.me) : props.data.mates} screen={screen}>{front}</OwnDesk>;
}

function Body({ data, block, open, goTo }: BodyProps<Data>) {
  const work = workOf(data, useDoings(data.runId, data.mark).data), wide = useWide();
  if (wide && block.view !== 'big') return <Desk data={data} work={work} goTo={goTo} block={block} open={open} />;
  if (block.view === 'big') return <><Said data={data} look={`b-big ${block.size}`} /><StepBar work={work} /></>;
  if (block.size === 's') return <><Said data={data} look="b-small" /><StepBar work={work} /></>;
  if (block.view === 'only') return (
    <>
      <Head data={data} work={work} /><Card data={data} work={work} goTo={goTo} /><StepBar work={work} />
      {block.size === 'l' && data.after.length ? <><h4>{t('After this')}</h4><ul className="b-list">{data.after.map(task => <li key={task.id}><span>{task.title}</span></li>)}</ul></> : null}
    </>
  );
  if (data.whole) return <ActivityTab {...data.whole} />;
  return <Line data={data} work={work} open={open} goTo={goTo} />;
}

/** The agent in the middle, beside it the two it had to do with last, and else others of its own desk. */
function matesOf(info: SideInfo): Mate[] {
  const { agent } = info, me: Mate = { id: agent.main ? 'main' : agent.id, name: agent.name, agent, me: true, talk: '', wrote: false }, seen = new Map<string, Mate>();
  for (const task of tasksWith(info).sort((left, right) => (right.endedAt || right.createdAt || '').localeCompare(left.endedAt || left.createdAt || ''))) {
    const { id, name, agent: other } = withWhom(task, info); if (seen.size === 2) break;
    if (!id || seen.has(id)) continue;
    const back = task.state === 'needs-manager' || Boolean(task.answer), author = back ? task.workerId : task.managerId;
    seen.set(id, { id, name, agent: other as BoardAgent | null, me: false, talk: `${task.id} ${task.state}`, wrote: author === id });
  }
  for (const one of info.snap.specialists || []) {
    const beside = one.projectSlug === agent.projectSlug && !one.shadowOf && one.id !== me.id && !seen.has(one.id);
    if (beside && seen.size < 2 && !agent.main) seen.set(one.id, { id: one.id, name: one.name, agent: one, me: false, talk: '', wrote: false });
  }
  const [left, right] = seen.values(); return [left, me, right].filter(Boolean);
}

const TONE: Record<Pose['kind'], string> = { works: 'on', meeting: 'on', ask: 'ask', stopped: 'ask', waits: '', off: 'zz', asleep: 'zz' };
export const now: BlockKind<Data> = {
  type: 'now', page: 'activity', name: () => t('Now'), busy: info => info.working,
  views: [{ id: 'line', name: () => t('Whole line') }, { id: 'only', name: () => t('Only now') }, { id: 'big', name: () => t('Big words') }],
  data: (info, block) => {
    const { snap, run, agent, working, stopped, doing, face, title } = info, pose = poseOf({ snap, run, agent, working, doing, stopped, last: '' });
    // Only a phone still shows it here; on a computer "Open" does.
    const whole = block.size === 'l' && block.view !== 'only' && block.view !== 'big';
    const act = run.activity as { tool?: string; says?: { key?: string } | null } | undefined;
    return {
      kind: pose.kind === 'works' ? workKind(act?.tool, {}, '', act?.says) as WorkKind : '',
      runId: run.id, mark: markOf(info), moved: run.activity?.at || '', pose, title, face, tone: TONE[pose.kind], person: Array.from(snap.person || '').at(0)?.toUpperCase() || '',
      helpers: helpersAtWork(info), after: waitsAfter(snap, agent.id, String(info.task?.id || '')), whole: whole ? activityOf(info) : null,
      meeting: pose.kind === 'meeting' ? snap : null, mates: matesOf(info),
    };
  },
  Body,
};
