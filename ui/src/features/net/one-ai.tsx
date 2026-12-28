import { useState, type ReactNode } from 'react';
import { dateText, t } from '../../lib/i18n';
import { useOutside, type LogLine, type Outside, type OutsideAi } from '../../lib/outside';
import { Stage } from '../../classic/stage';
import { ICONS, MenuButton, usePhone } from '../../components/controls';
import { AiTile, change, clock, May, money, Note, NoTasks, OffBox, percent, Rights, SIGNS, Warn, type Choice } from './ai-bits';
import { Box, Own, showBox, Switch } from './bits';
import { goHome, useOnce } from './data';
import { connect } from './join';
import { openLimits } from './limits';

// One AI of the person: what it may do, what it used today, and all that came in and went out.
const Back = () => <button type="button" className="oai-back" onClick={goHome}>{ICONS.back}{t('Outside AIs')}</button>;
export const pausedWhy = (why = '') => ({ three_no: t('Paused after three No'), unused: t('Paused, not used for 30 days'), used_key: t('Paused, its key was used twice') } as Record<string, string>)[why] || t('Paused');

function RightsBox({ data, ai, close }: { data: Outside; ai: OutsideAi; close: () => void }) {
  const [value, setValue] = useState<Choice>({ agents: ai.agents.map(agent => agent.id), task: ai.rights.task }), { busy, once } = useOnce(), face = <AiTile app={ai.app} name={ai.name} size={48} />;
  const save = () => void once(async () => { await change('more', { id: ai.id, agents: value.agents, rights: { ...ai.rights, task: value.task } }, face); close(); });
  return (
    <Box title={t`What may ${ai.name} do?`} sub={t('Less counts at once. More waits for your yes.')} face={face} close={close} className="oai" foot={<><span>{value.agents.length ? '' : t('Pick at least one agent.')}</span><button type="button" className="ctl" onClick={close}>{t('Cancel')}</button><button type="button" className="ctl main" disabled={busy || !value.agents.length} onClick={save}>{t('Save')}</button></>}>
      <Rights data={data} app={ai.name} value={value} onChange={setValue} face={(id, name) => <Own id={id} name={name} />} /></Box>
  );
}

function Reads({ data, ai }: { data: Outside; ai: OutsideAi }) {
  const { busy, once } = useOnce(), now = data.projects.find(project => project.id === ai.rights.project), label = t`${ai.name} may read a project without asking`;
  const set = (project: string | null) => void once(() => change('more', { id: ai.id, agents: ai.agents.map(agent => agent.id), rights: { ...ai.rights, project } }, <AiTile app={ai.app} name={ai.name} size={48} />));
  const pick = data.projects.length > 1 ? <MenuButton label={t('Which project')} button={<><span>{now?.name || t('Choose a project')}</span>{ICONS.down}</>} rows={data.projects.map(project => ({ kind: 'switch' as const, label: project.name, on: project.id === now?.id, onChange: () => { if (project.id !== now?.id) set(project.id); } }))} /> : null;
  return (
    <div className="oai-set"><div><b>{label}</b>{now ? null : <small>{!data.projects.length ? t('You have no project here yet.') : t('Off. Plain questions get an answer. It sees only the folder other AIs may read.')}</small>}</div>
      {now || data.projects.length === 1 ? <Switch on={Boolean(now)} label={label} busy={busy || !data.projects.length} onChange={on => set(on ? data.projects[0].id : null)} /> : pick}
      {now ? <div className="wide">{pick || <b>{now.name}</b>}<Warn>{t`${ai.name} can then read everything in ${now.name}, also private data of other people in it. What it reads leaves this computer. Files with keys stay out.`}</Warn></div> : null}</div>
  );
}

const STATE: Record<string, () => string> = { waiting_yes: () => t('Waits for your yes.'), working: () => t('Your agent is on it.'), received: () => t('Your agent is on it.'), stopped: () => t('It was stopped.'), failed: () => t('It did not work.'), done: () => t('It is done.'), needs_answer: () => t('Your agent asked back.') };
const FEW = 5;
function Log({ lines, locked, home }: { lines: LogLine[]; locked: boolean; home: string }) {
  const [all, setAll] = useState(false), today = new Date().toDateString();
  const at = (line: LogLine) => new Date(line.at).toDateString() === today ? clock(line.at) : dateText(new Date(line.at), { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  const rows = lines.flatMap(line => {
    const what = line.kind === 'task' ? t`${at(line)}, a task for ${line.agent}.` : t`${at(line)}, a question for ${line.agent}.`, state = STATE[line.state]?.() || '';
    const came = { key: `${line.number}in`, sign: SIGNS.in, text: line.in, small: `${what}${line.out || !state ? '' : ` ${state}`}` };
    return line.out ? [{ key: `${line.number}out`, sign: SIGNS.out, text: line.out, small: t`${line.agent} answered` }, came] : [came];
  });
  if (!rows.length) return <p className="oai-foot">{t('Nothing yet. Each question and each answer will stand here.')}</p>;
  return <><ul className="oai-log">{(all ? rows : rows.slice(0, FEW)).map(row => <li key={row.key}>{row.sign}<div>{row.text ? <q>{row.text}</q> : null}<small>{row.small}</small></div></li>)}</ul>
    <p className="oai-foot">{!all && rows.length > FEW ? <><button type="button" className="oai-link" onClick={() => setAll(true)}>{t`Show all ${rows.length}`}</button>. </> : null}{locked ? t`The texts show only on ${home}.` : t('These texts stay on this computer.')}</p></>;
}

const Can = () => (
  <details className="oai-more line"><summary>{t('What this can and cannot protect')}{ICONS.down}</summary><div className="oai-can">
    <div><h4>{t('This protects you')}</h4><ul><li>{t('It never gets your keys or what your agents remember.')}</li><li>{t('It can never press yes for you.')}</li><li>{t('No change goes into a project before you have seen it.')}</li></ul></div>
    <div><h4>{t('This cannot')}</h4><ul><li>{t('An AI that was fooled can still give you a wrong answer.')}</li><li>{t('What it may read leaves this computer, and we cannot call it back.')}</li><li>{t('Someone who takes over our server could ask questions as this AI, within what it may do.')}</li></ul></div></div></details>
);

// The same way in once more, at the same address. The keys it has end with the press.
function Again({ data, ai }: { data: Outside; ai: OutsideAi }) {
  const { busy, once } = useOnce(), program = ai.app === 'claude-code' || ai.app === 'codex';
  if (!data.on || !data.home.here || data.locked || (program && data.phone)) return null;
  return <p className="oai-foot">{t('It stopped working there?')} <button type="button" className="oai-link" disabled={busy} onClick={() => void once(() => connect({ id: ai.id }, Boolean(data.phone), goHome))}>{t('Connect again')}</button> {t`The old sign-in ends, and it leaves My AIs until you press ${t('Allow')}. Handing in tasks and reading a project are off again.`}</p>;
}

const Part = ({ title, children }: { title: string; children: ReactNode }) => <section><h3>{title}</h3>{children}</section>;

function Page({ data, ai, acts }: { data: Outside; ai: OutsideAi; acts: ReactNode }) {
  const { busy, once } = useOnce(), { limit } = data, live = ai.state === 'live' && data.on, share = percent(limit?.share || 0), own = percent(ai.today.share);
  const line = !data.on ? t('All your AIs are off. Everything below is kept.') : live ? (ai.back ? t`It comes in to ${data.home.name}, from ${ai.back}.` : t`It comes in to ${data.home.name}.`) : t('It waits until you press “Go on”. Everything below is kept.');
  return <><Back />
    <header className={`oai-top${live ? '' : ' away'}`}><span className="oai-sit"><AiTile app={ai.app} name={ai.name} size={58} /></span><div><h2>{!data.on ? t`${ai.name} is off for now` : live ? t`${ai.name} can reach your desk` : t`${ai.name} is paused`}</h2><p>{line}</p></div></header>{acts}
    {data.on && !live && ai.why && ai.why !== 'person' ? <Note title={pausedWhy(ai.why)} text={ai.why === 'three_no' ? t('You said No three times in a row, so it stopped by itself.') : ai.why === 'used_key' ? t('Somebody else may have it. Turn it off and connect it again.') : undefined} warn={ai.why === 'used_key'} /> : null}
    <div className="oai-cols"><div>
      <Part title={t('What it may do')}>
        <div className="oai-set"><div><b>{t('Who it can ask')}</b>{ai.agents.length ? <div className="oai-faces">{ai.agents.map(agent => <span key={agent.id}><Own id={agent.id} name={agent.name} />{agent.name}</span>)}</div> : <small>{t('Nobody now. Pick an agent.')}</small>}</div><button type="button" className="ctl" onClick={() => showBox(close => <RightsBox data={data} ai={ai} close={close} />)}>{t('Change')}</button></div>
        <May task={ai.rights.task} label={t`What ${ai.name} can do`} busy={busy} onChange={task => void once(() => change('more', { id: ai.id, agents: ai.agents.map(agent => agent.id), rights: { ...ai.rights, task } }, <AiTile app={ai.app} name={ai.name} size={48} />))} />
        <NoTasks data={data} ids={ai.agents.map(agent => agent.id)} task={ai.rights.task} />
        <Reads data={data} ai={ai} />
      </Part>
      {limit ? <Part title={t('Limits for all your AIs together')}><div className="oai-set"><div>{t('Money a day')}</div><span>{t`$${money(limit.used)} of $${money(limit.usd)} today`}</span></div><div className="oai-set"><div>{t('Questions a day')}</div><span>{t`${limit.questions[0]} of ${limit.questions[1]} today`}</span></div><div className="oai-set"><div>{t('Tasks a day')}</div><span>{t`${limit.tasks[0]} of ${limit.tasks[1]} today`}</span></div><button type="button" className="ctl" onClick={() => openLimits(data)}>{t('Change limits')}</button></Part> : null}
    </div><div>
      <Part title={t('Today')}><div className="oai-meter" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={share} aria-label={t("Today's limit")}><i style={{ width: `${share}%` }} /></div><p className="oai-foot">{t`Outside AIs used ${share}% of today's limit.`}{data.mine.length > 1 ? ` ${t`${ai.name} alone: ${own}%.`}` : ''}</p></Part>
      <Part title={t('What came in and went out')}><Log lines={ai.log} locked={Boolean(data.locked)} home={data.home.name} /></Part>
    </div></div><Again data={data} ai={ai} /><Can /></>;
}

export function OneAi({ id }: { id: string }) {
  const { data, isError, isFetching, refetch } = useOutside(), ai = data?.mine.find(item => item.id === id), { busy, once } = useOnce(), phone = usePhone();
  const act = (what: 'pause' | 'go-on') => () => void once(() => change(what, { id }, <AiTile app={ai!.app} name={ai!.name} size={48} />));
  const actions = ai && data ? <span className={phone ? 'oai-acts' : 'md-in onl-head'}>
    {!data.on ? null : ai.state === 'live' ? <button type="button" className="ctl w" disabled={busy} onClick={act('pause')}>{SIGNS.pause}<span>{t('Pause')}</span></button> : <button type="button" className="ctl main w" disabled={busy} onClick={act('go-on')}>{SIGNS.go}<span>{t('Go on')}</span></button>}
    <button type="button" className="ctl w" disabled={busy} onClick={() => showBox(close => <OffBox ai={ai} home={data.home.name} finished={data.waiting.some(ask => ask.action === 'task.take-in' && ask.from?.cn === ai.id)} close={close} />)}>{SIGNS.off}<span>{t('Off')}</span></button></span> : null;
  return (
    <div className="md-in"><Stage title={ai?.name || t('Outside AIs')} up={goHome} actions={phone ? null : actions} top><div data-feature="net-ai" className="page bby onl oai"><div className="bby-in">
      {ai && data ? <Page data={data} ai={ai} acts={phone ? actions : null} />
        : isError && !data ? <div className="tsk-none" role="alert"><h2>{t('Outside AIs did not load')}</h2><p>{t('Your computer did not answer. Nothing is lost, and nobody got an answer without you.')}</p><button type="button" className="ctl main" disabled={isFetching} onClick={() => void refetch()}>{isFetching ? t('Trying…') : t('Try again')}</button></div>
        : data ? <div className="tsk-none"><h2>{t('This AI is not connected any more')}</h2><p>{t('It can no longer come in. You can connect it again.')}</p><button type="button" className="ctl main" onClick={goHome}>{t('Back')}</button></div>
        : <div className="bby-wait" role="status" aria-label={t('Loading Outside AIs')}><header className="bby-top"><i /><div><b /><b /></div></header></div>}
    </div></div></Stage></div>
  );
}
