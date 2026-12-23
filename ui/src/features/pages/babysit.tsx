import { useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useSearch } from '@tanstack/react-router';
import { dateText, nameList, t } from '../../lib/i18n';
import { api } from '../../lib/api';
import { stepText } from '../../lib/playbook';
import { useUi } from '../../lib/ui-store';
import { nav } from '../../classic/open';
import { Stage } from '../../classic/stage';
import { FaceOf, openBabysit, plainName, reload, turnOff, Who, type Learning } from '../../components/chat/babysit';
import { Viewer, openImage, openPage } from '../../components/chat/viewer';
import { ICONS, MenuButton, usePhone } from '../../components/controls';
import { useAgentUi } from '../agents/store';

// Babysit: one live page for everything the babysitters watch, read from runs, tasks, steps, proof and the decision log.
type Open = { type: string; id: string };
type Proof = { id: string; title: string; at: string; result: string; type: string; url: string; agent?: string; agentId?: string; clone?: boolean; cloneTask?: string };
type Row = { id: string; name: string; project: string; clone: boolean; cloneTask?: string; runId: string; state: 'working' | 'waiting' | 'stuck' | 'done' | 'idle'; withMe?: boolean; pausedUntil: string;
  task: { id: string; title: string } | null; step: { name: string; index: number; total: number; round: number } | null;
  last: { text: string; at: string; kind: string } | null; answer: { text: string; at: string } | null; tokens: number; better: { average: number | null; change: number | null; drafts: number; last: { text: string; why: string } | null } | null; doneToday: number };
type Left = { id: string; kind: 'result' | 'question'; agent: string; agentId: string; clone?: boolean; cloneTask?: string; text: string; reason: string; open: Open };
type Entry = { id: string; sitter: string; sitterName: string; at: string; agent: string; agentId: string; clone?: boolean; cloneTask?: string; event: string; action: string; question: string; text: string; reason: string; wrong: { what: string } | null; proof: Proof[]; open: Open };
type Blocker = { id: string; agent: string; agentId: string; clone?: boolean; cloneTask?: string; task?: string; text: string; at: string; round?: number; retries?: number; yours: boolean; open: Open };
type Sitter = { id: string; name: string; runId: string; answered: number; learning: Learning[] };
type Page = { on: boolean; last: { id: string; name: string; tipSeen: boolean }; sitters: Sitter[]; summary: { working: number; waiting: number; done: number }; left: Left[]; agents: Row[]; blockers: Blocker[]; log: Entry[]; proof: Proof[] };

const TIP = 'rex-babysit-dashboard-tip', FEW = 6;
const say = (text: string, bad = false) => useUi.getState().say(text, bad);
const clock = (at: string) => {
  if (!at) return '';
  const day = new Date(at), time = dateText(day, { hour: '2-digit', minute: '2-digit' });
  return day.toDateString() === new Date().toDateString() ? time : `${dateText(day, { month: 'short', day: 'numeric' })}, ${time}`;
};
const tokens = (count: number) => count >= 1e6 ? `${(count / 1e6).toFixed(1)}M` : count >= 1e3 ? `${Math.round(count / 1e3)}k` : String(count);
const STATE: Record<Row['state'], () => string> = { working: () => t('Working'), waiting: () => t('Needs your answer'), stuck: () => t('Stuck'), done: () => t('Done'), idle: () => t('Idle') };
const ASKED: Record<string, () => string> = { done: () => t('said it is done'), stuck: () => t('was stuck'), failed: () => t('stopped on an error'), idle: () => t('went quiet'), approval: () => t('asked for an OK') };
const gaveUp = (times: number | string) => `${t`I tried ${times} times.`} ${t('It needs you now.')}`;
// The server keeps its fixed reasons in English, also the ones saved by an older version.
const STAYS: Record<string, () => string> = { 'push or release': () => t('Publishing always stays with you.'), money: () => t('Money always stays with you.'), 'deleting data': () => t('Deleting always stays with you.'), 'secrets or sign-in': () => t('Passwords and sign-ins always stay with you.'), 'product choice': () => t('Product choices always stay with you.') };
const FIXED: [RegExp, (part: string) => string][] = [
  [/^Tried (\d+) times on the same problem/, gaveUp],
  [/^It is about (.+), which stays with you/, limit => STAYS[limit]?.() || t('It needs you now.')],
  [/^It asked you itself$/, () => t('It asked you directly, so I left it to you.')],
  [/^Needs the person\.$/, () => t('It needs you now.')],
  [/ made no decision on it in (\d+) minutes\.$/, minutes => t`I did not decide in ${minutes} minutes, so it needs you.`],
  [/^The babysitter chat could not start/, () => t('I could not start, so this waits for you.')],
  [/^Answered elsewhere before/, () => t('It was already answered.')],
  [/^Not covered by a saved rule\. Best guess: (.+)$/, guess => t`No saved rule covers it. My guess: ${guess}`],
  [/^Your answer, saved as a [a-z ]+: (.+)$/, rule => t`Your answer, now a saved rule: ${rule}`],
  [/^Your answer was saved as a .+could not be passed on/, () => t('I saved your answer, but it did not reach the agent.')],
  [/^Proof: (.+)$/, proof => t`Proof: ${proof}`],
  [/^No progress for (\d+) minutes on/, minutes => t`It has been quiet for ${minutes} minutes.`],
  [/^The run stopped with an error\.$/, () => t('It stopped on an error.')],
];
const plain = (text: string) => { for (const [pattern, words] of FIXED) { const found = text.match(pattern); if (found) return words(found[1] || ''); } return t(text); };
const of = (item: { agent?: string; clone?: boolean; cloneTask?: string }) => ({ name: item.agent || '', clone: item.clone, cloneTask: item.cloneTask });
// Inside a sentence a clone's task title is cut, by whole letters so Khmer stays readable.
const inText = (item: Parameters<typeof plainName>[0]) => { const name = plainName(item), letters = item.clone ? [...new Intl.Segmenter().segment(name)].map(part => part.segment) : []; return letters.length > 32 ? `${letters.slice(0, 31).join('').trimEnd()}…` : name; };
const go = (open: Open) => nav.open?.(open.type, open.id);
const showProof = (item: Proof) => /^image\//.test(item.type) || /\.(png|jpe?g|gif|webp)$/i.test(item.url) ? openImage(item.url) : /\.html?$/i.test(item.url) ? openPage(item.url, item.title) : window.open(item.url, '_blank', 'noopener');
const BOOK = <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3z" /><path d="M5 17a3 3 0 0 1 3-3h11" /></svg>;

function More({ list, few, children }: { list: number; few: number; children: (count: number) => ReactNode }) {
  const [all, setAll] = useState(false);
  return <>{children(all ? list : few)}{!all && list > few ? <div className="bby-more"><button type="button" className="ctl text" onClick={() => setAll(true)}>{t`Show ${list - few} more`}</button></div> : null}</>;
}

// An agent and its clones are one name with a count here: the full task titles are in the list below.
const watchedNames = (rows: Row[]) => {
  const names = [...new Set(rows.map(row => row.name))].map(name => ({ name, own: rows.some(row => row.name === name && !row.clone), clones: rows.filter(row => row.name === name && row.clone).length }));
  return names.sort((a, b) => Number(a.clones > 0) - Number(b.clones > 0)).map(({ name, own, clones }) => !clones ? name
    : own ? (clones === 1 ? t`${name} with 1 clone` : t`${name} with ${clones} clones`) : clones === 1 ? t`1 clone of ${name}` : t`${clones} clones of ${name}`);
};
function Top({ data }: { data: Page }) {
  const { sitters, agents, left } = data, one = sitters.length === 1, answered = sitters.reduce((sum, item) => sum + item.answered, 0);
  const learn = sitters.flatMap(item => item.learning), waiting = learn.filter(item => item.waiting), asks = waiting.reduce((sum, item) => sum + item.waiting, 0);
  const first = learn.length > 0 && !answered && !left.length && !data.log.length;
  const lesson = asks ? (asks === 1 ? t`Before I start on ${nameList(waiting.map(item => item.project))}, I have 1 question for you.` : t`Before I start on ${nameList(waiting.map(item => item.project))}, I have ${asks} questions for you.`) : t`Before I start on ${nameList(learn.map(item => item.project))}, I read how you work.`;
  const did = answered === 1 ? t('I answered 1 question for you.') : answered ? t`I answered ${answered} questions for you.` : agents.length === 1 ? t('I am watching 1 agent.') : t`I am watching ${agents.length} agents.`;
  const rest = left.length === 1 ? t('1 is left for you.') : left.length ? t`${left.length} are left for you.` : answered || data.log.length ? t('Nothing is left for you.') : t('Nothing to answer yet.');
  const stuck = new Set(data.blockers.map(item => item.agentId)).size, held = stuck === 1 ? t('1 is stuck.') : stuck ? t`${stuck} are stuck.` : '';
  const watching = (sitter: Sitter) => { const mine = agents.filter(item => (item as Row & { sitter?: string }).sitter === sitter.id); return mine.length ? t`${sitter.name} is watching ${nameList(watchedNames(mine))}.` : t`${sitter.name} is watching nobody right now.`; };
  const about = first ? t('Nothing is saved yet about how you want it handled. Until you answer, its agents ask you as before.') : !answered && !left.length && !data.log.length && one ? t('Each answer shows here with the rule I used. Publishing, money, deleting, sign-ins and product choices still come to you.') : '';
  const ask = waiting[0] ? <button type="button" className="ctl main" onClick={() => nav.open?.('inbox', waiting[0].asks[0] || '')}>{asks === 1 ? t('Answer 1 question') : t`Answer ${asks} questions`}</button> : null;
  return <>
    <header className={`bby-top${one ? '' : ' two'}`}>
      <span className="bby-sitters">{sitters.slice(0, 2).map(item => <FaceOf key={item.id} id={item.id} name={item.name} />)}</span>
      <div><h2>{first ? lesson : [did, rest, held].filter(Boolean).join(' ')}</h2>{about ? <p>{about}</p> : sitters.map(item => <p key={item.id}>{watching(item)}</p>)}</div>
    </header>
    {first ? ask && <div className="bby-ask">{ask}</div> : learn.length ? <div className="bby-tip"><span>{lesson}</span>{ask}</div> : null}
  </>;
}

function LeftTiles({ left }: { left: Left[] }) {
  return <More list={left.length} few={FEW}>{count => <section className="bby-left" aria-label={t('Left for you')}>{left.slice(0, count).map(item => (
    <article key={item.id} className="tsk-seat"><FaceOf id={item.agentId} name={item.agent} />
      <div className="tsk-tile"><small><Who {...of(item)} /> · {item.kind === 'result' ? t('Result') : t('Question')}</small><b className="bby-q">{plain(item.text)}</b>
        <div className="tsk-foot"><span>{plain(item.reason)}</span><button type="button" className="ctl main" onClick={() => go(item.open)}>{item.kind === 'result' ? t('Check') : t('Answer')}</button></div></div>
    </article>
  ))}</section>}</More>;
}

function Decision({ entry, runId, by }: { entry: Entry; runId?: string; by: boolean }) {
  const [open, setOpen] = useState(false), [text, setText] = useState(''), [missing, setMissing] = useState(false), [busy, setBusy] = useState(false);
  const mine = ['answered', 'acted', 'proof'].includes(entry.action), proof = entry.proof[0], rule = entry.reason.replace(/^(Rule|Proof): /, '');
  const asked = entry.action === 'proof' ? rule : plain(entry.question) || (ASKED[entry.event] || (() => t('had a question')))();
  const why = entry.action === 'proof' ? <span><b className="passed">{t('Passed')}</b>, {t('I checked the proof')}</span> : <span>{entry.action === 'asked' ? t('No saved rule covers it, so I asked you') : plain(rule)}</span>;
  const save = async (event: React.FormEvent) => {
    event.preventDefault(); if (!text.trim()) return setMissing(true);
    setBusy(true);
    try { await api('/babysit', { method: 'POST', data: { sitter: entry.sitter, action: 'wrong', entry: entry.id, what: text } }); say(t('Saved. It does it your way from now on.')); setOpen(false); await reload(entry.sitter); }
    catch (error) { say((error as Error).message, true); } finally { setBusy(false); }
  };
  const [before, after = ''] = t('This teaches it for next time. The answer it gave stays. {0} to change it now.').split('{0}');
  return (
    <li className="bby-row">
      <FaceOf id={entry.agentId} name={entry.agent} />
      <div className="bby-what"><span><Who {...of(entry)} />: {asked}{by ? ` · ${entry.sitterName}` : ''}</span><b>{plain(entry.text)}</b></div>
      <div className="bby-rule">{mine ? BOOK : null}{why}</div>
      <div className="bby-end"><time dateTime={entry.at}>{clock(entry.at)}</time><span>
        {entry.wrong ? <small className="bby-marked">{ICONS.tick}{t('You marked this wrong')}</small> : mine && !open ? <button type="button" className="ctl" onClick={() => setOpen(true)}>{t('Mark as wrong')}</button> : null}
        {proof ? <button type="button" className="ctl" onClick={() => showProof(proof)}>{t('View')}</button> : !mine ? <button type="button" className="ctl" onClick={() => go(entry.open)}>{t('Open')}</button> : null}</span></div>
      {entry.wrong ? <p className="bby-fix">{t`Next time: ${entry.wrong.what}`}</p> : open ? (
        <form className="bby-fix" onSubmit={event => void save(event)} onKeyDown={event => { if (event.key === 'Escape') setOpen(false); }}>
          <label htmlFor={`fix-${entry.id}`}>{t('What should it have done?')}</label>
          <div><span className={`ctl-field${missing ? ' missing' : ''}`}><input id={`fix-${entry.id}`} type="text" value={text} maxLength={260} autoFocus aria-invalid={missing || undefined} onChange={event => { setText(event.currentTarget.value); setMissing(false); }} /></span>
            <button type="submit" className="ctl main" disabled={busy}>{t('Save as a lesson')}</button><button type="button" className="ctl text" onClick={() => setOpen(false)}>{t('Cancel')}</button></div>
          {missing ? <p className="ctl-wrong" role="alert">{t('Write what it should do first')}</p> : null}
          <p>{before}{runId ? <button type="button" onClick={() => nav.open?.('run', runId)}>{t`Open ${entry.agent}`}</button> : t`Open ${entry.agent}`}{after}</p>
        </form>) : null}
    </li>
  );
}

function Shared({ item }: { item: Proof }) {
  const result = item.result === 'passed' ? t('Passed') : item.result === 'failed' ? t('Failed') : '';
  return (
    <li className="bby-row"><FaceOf id={item.agentId || ''} name={item.agent || ''} />
      <div className="bby-what"><span><Who {...of(item)} />: {t('shared proof')}</span><b>{item.title}</b></div>
      <div className="bby-rule">{result ? <b className={item.result}>{result}</b> : null}</div>
      <div className="bby-end"><time dateTime={item.at}>{clock(item.at)}</time><span><button type="button" className="ctl" onClick={() => showProof(item)}>{t('View')}</button></span></div></li>
  );
}

function Watched({ row }: { row: Row }) {
  const { step, last, answer } = row, news = last && ['start', 'done', 'blocker'].includes(last.kind) && (!answer || last.at > answer.at) ? last : null;
  const doing = row.state === 'waiting' ? <b className="tsk-waits">{STATE.waiting()}</b> : row.pausedUntil ? t('Paused while you talk to it') : row.withMe ? t('I am on its question') : row.state === 'working' && last?.kind === 'live' ? last.text : STATE[row.state]();
  return (
    <li className={`bby-row watch ${row.state}`}><FaceOf id={row.id} name={row.name} />
      <div className="bby-what"><button type="button" className="bby-name" disabled={!row.runId} onClick={() => nav.open?.('run', row.runId)}><Who {...row} /></button><small>{row.project ? `${row.project} · ` : ''}{doing}</small></div>
      <div className="bby-task">{row.task ? <button type="button" onClick={() => nav.open?.('task', row.task!.id)}>{row.task.title}</button> : <small>{t('No task')}</small>}
        {step ? <span className="bby-step"><span className="tsk-steps" role="img" aria-label={t`Step ${step.index + 1} of ${step.total}: ${stepText(step.name)}`}>{Array.from({ length: step.total }, (_, index) => <i key={index} className={row.state === 'done' || index < step.index ? 'done' : index === step.index ? 'now' : ''} />)}</span><small>{stepText(step.name)}, {t`${step.index + 1} of ${step.total}`}{step.round > 1 ? `, ${t`round ${step.round}`}` : ''}</small></span> : null}</div>
      <div className="bby-last">{news ? <><small>{t`Latest, ${clock(news.at)}`}</small><span>{news.text}</span></> : answer ? <><small>{t`Last answer, ${clock(answer.at)}`}</small><span>{answer.text}</span></> : null}</div>
      <div className="bby-end">{row.tokens ? <small>{t`${tokens(row.tokens)} tokens`}</small> : null}</div></li>
  );
}

function Better({ row }: { row: Row }) {
  const better = row.better!, change = better.change || 0, name = inText(row);
  const score = better.average === null ? t`${name} has no score yet` : change > 0 ? t`${name} scores ${better.average}, up ${change}` : change < 0 ? t`${name} scores ${better.average}, down ${-change}` : t`${name} scores ${better.average}`;
  return (
    <li className="bby-row"><FaceOf id={row.id} name={row.name} />
      <div className="bby-what"><b>{score}</b>{better.drafts ? <span>{better.drafts === 1 ? t('1 skill draft waits for you') : t`${better.drafts} skill drafts wait for you`}</span> : null}</div>
      <div className="bby-rule">{better.last ? <span>{better.last.text}: {better.last.why}</span> : null}</div>
      <div className="bby-end"><span><button type="button" className="ctl" onClick={() => { useAgentUi.getState().setTab('better'); nav.open?.('specialist', row.id); }}>{t('Open')}</button></span></div></li>
  );
}

const Part = ({ title, note, children }: { title: string; note?: ReactNode; children: ReactNode }) => <section className="bby-part"><h3>{title}{note ? <span>{note}</span> : null}</h3>{children}</section>;

function On({ data }: { data: Page }) {
  const [tip, setTip] = useState(() => !localStorage.getItem(TIP));
  const runOf = new Map(data.agents.map(row => [row.id, row.runId])), waiting = new Set(data.left.map(item => item.id));
  const seen = new Set(data.log.flatMap(entry => entry.proof.map(item => item.id)));
  const rows = [...data.log.filter(entry => !waiting.has(entry.id) || entry.action === 'proof').map(entry => ({ at: entry.at, row: <Decision key={entry.id} entry={entry} runId={runOf.get(entry.agentId)} by={data.sitters.length > 1} /> })),
    ...data.proof.filter(item => !seen.has(item.id)).map(item => ({ at: item.at, row: <Shared key={item.id} item={item} /> }))].sort((a, b) => b.at.localeCompare(a.at)).map(item => item.row);
  const better = data.agents.filter(row => row.better && (row.better.average !== null || row.better.last || row.better.drafts)), { summary } = data;
  return <>
    <Top data={data} />
    {tip && (data.log.length || data.left.length) ? <div className="bby-tip" role="note"><span>{t('This page updates by itself. Answer what is left for you; I do the rest and write it down here with the rule I used.')}</span><button type="button" className="ctl" onClick={() => { localStorage.setItem(TIP, '1'); setTip(false); }}>{t('Got it')}</button></div> : null}
    {data.left.length ? <LeftTiles left={data.left} /> : null}
    {data.blockers.length ? <Part title={t('Stuck')} note={data.blockers.length}><ul>{data.blockers.map(item => (
      <li key={item.id} className="bby-row stuck"><FaceOf id={item.agentId} name={item.agent} />
        <div className="bby-what"><span><Who {...of(item)} />{item.task && item.task !== item.cloneTask ? `: ${item.task}` : ''}</span><b>{plain(item.text) || t('It stopped and did not say why')}</b></div>
        <div className="bby-rule"><span>{item.retries ? gaveUp(item.retries) : [(item.round || 1) > 1 ? t`It tried ${item.round} times.` : '', item.yours ? t('It needs you now.') : t('I am still on it.')].filter(Boolean).join(' ')}</span></div>
        <div className="bby-end"><time dateTime={item.at}>{clock(item.at)}</time><span><button type="button" className="ctl" onClick={() => go(item.open)}>{t('Open')}</button></span></div></li>
    ))}</ul></Part> : null}
    {rows.length ? <Part title={t('What I decided')} note={t('newest first')}><More list={rows.length} few={FEW}>{count => <ul>{rows.slice(0, count)}</ul>}</More></Part> : null}
    <Part title={t('Who I watch')} note={t`${summary.working} working, ${summary.waiting} waiting, ${summary.done} done today`}>{data.agents.length ? <ul>{data.agents.map(row => <Watched key={row.id} row={row} />)}</ul> : <p className="bby-quiet">{t('Nobody here right now. New agents of the project show here by themselves.')}</p>}</Part>
    {better.length ? <Part title={t('Getting better')}><ul>{better.map(row => <Better key={row.id} row={row} />)}</ul></Part> : null}
  </>;
}

const Wait = () => <div className="bby-wait" role="status" aria-label={t('Loading Babysit')}><header className="bby-top"><i /><div><b /><b /></div></header><div className="bby-left"><b /><b /></div>{[0, 1, 2].map(index => <div key={index} className="bby-row"><i /><b /><b /></div>)}</div>;

export default function BabysitPage() {
  const query = useQuery({ queryKey: ['babysit-dashboard'], queryFn: () => api<Page>('/babysit/dashboard'), refetchInterval: 3000, staleTime: 1000 });
  const asked = (useSearch({ strict: false }) as { id?: string }).id, phone = usePhone(), data = query.data;
  const last = data?.last || { id: 'main', name: t('Rex Agent'), tipSeen: true }, choose = (item: { id: string; runId?: string }) => openBabysit(item.id, item.runId || '', false);
  const sitters = data?.on ? data.sitters : [], one = sitters.length === 1 ? sitters[0] : null;
  const actions = !sitters.length ? null : one && !phone ? <><button type="button" className="ctl" onClick={() => choose(one)}>{t('Change who')}</button><button type="button" className="ctl" onClick={() => void turnOff(one.id)}>{t('Turn off')}</button></>
    : <MenuButton label={t('More for Babysit')} title={t('Babysit')} className="icon" short button={ICONS.dots} rows={sitters.flatMap((item, index) => [
      ...(index ? [{ kind: 'line' as const }] : []), ...(one ? [] : [{ kind: 'note' as const, label: item.name }]),
      { kind: 'run' as const, label: t('Change who'), run: () => choose(item) }, { kind: 'run' as const, label: t('Turn off'), run: () => void turnOff(item.id) }])} />;
  const body = data?.on ? <On data={data} />
    : data ? <div className="bby-off"><FaceOf id={asked || last.id} name={last.name} /><i /><h2>{t('When you are away, I can answer your agents from the rules you saved.')}</h2><button type="button" className="ctl main" onClick={() => openBabysit(asked || last.id, '', !last.tipSeen)}>{t('Choose who I watch')}</button></div>
    : query.isError ? <div className="tsk-none" role="alert"><h2>{t('Babysit did not load')}</h2><p>{t('Your computer did not answer. Nothing is lost.')}</p><button type="button" className="ctl main" disabled={query.isFetching} onClick={() => void query.refetch()}>{query.isFetching ? t('Trying…') : t('Try again')}</button></div>
    : <Wait />;
  return (
    <div className="md-in"><Stage title={t('Babysit')} top actions={actions}>
      <div data-feature="babysit-dashboard" className="page bby"><div className="bby-in">{body}</div></div>
      <Viewer />
    </Stage></div>
  );
}
