import type { ReactNode, RefObject } from 'react';
import { nameList, t } from '../../lib/i18n';
import { askWords } from '../../lib/outside-words';
import { outsideEntries } from '../../lib/inbox';
import { useTaskUi } from '../../lib/task-store';
import { outside, type Outside, type OutsideAi, type OutsideAsk } from '../../lib/outside';
import { waitsThere } from '../../lib/waits-there';
import { letThisPhoneIn } from '../../components/phone-yes';
import type { Snapshot } from '../../lib/task-types';
import { useSnapshot } from '../../lib/query';
import { ICONS } from '../../components/controls';
import { nav } from '../../classic/open';
import { AiTile, again, change, limitOut, Note, openAi, percent, SIGNS } from './ai-bits';
import { Own } from './bits';
import { Short, Talks } from './cards';
import { age, copy, known, online, signIn, useOnce, usePanel, type Net } from './data';
import { openConnect, openFind } from './connect';
import { ConnectList, Guide, openOldKey, useOldKey } from './join';
import { openLimits } from './limits';
import { pausedWhy } from './one-ai';

export const openQuestion = (id: string) => { useTaskUi.getState().set({ picked: id, nyOpen: true }); nav.open?.('inbox'); };
/** Everybody from outside who waits for a yes, the risky ones on top; an own agent that asks stands in Needs you. A device that gets no words has nothing to open here: Notes says it. */
const asksOf = (data?: Outside) => outsideEntries({ outside: data?.locked ? [] : data?.waiting } as Parameters<typeof outsideEntries>[0]).map(entry => entry.outside!).filter(ask => !ask.runId);
export const waitCount = (net: Net, data?: Outside) => net.waiting.length + asksOf(data).length;

function AskRow({ ask, data }: { ask: OutsideAsk; data: Outside }) {
  const words = askWords(ask), app = data.mine.find(ai => ai.id === ask.from?.cn)?.app || '', short = words.short || words.lines[0]?.text;
  return (
    <li className="bby-row onl-row ask" data-outside-ask={ask.id}><AiTile app={app} name={ask.from?.name} />
      <div className="bby-what"><b>{words.title}</b>{words.said ? <span><q>{words.said}</q></span> : short ? <span>{short}</span> : null}</div>
      <div className="onl-acts"><button type="button" className="ctl main" onClick={() => openQuestion(ask.id)}>{t('Read and answer')}</button></div></li>
  );
}

export function Waits({ net, data }: { net: Net; data?: Outside }) {
  const asks = asksOf(data), risky = (item: Net['waiting'][number]) => item.reason === 'risky' || item.reason === 'risky-reply', count = waitCount(net, data);
  if (!count) return null;
  return (
    <section className="oai-part" aria-label={t('Waits for your yes')}><header><h3>{t('Waits for your yes')}<i>{count}</i></h3></header><ul className="oai-box">
      {net.waiting.filter(risky).map(item => <Short key={item.id} item={item} />)}{asks.map(ask => <AskRow key={ask.id} ask={ask} data={data!} />)}{net.waiting.filter(item => !risky(item)).map(item => <Short key={item.id} item={item} />)}</ul></section>
  );
}

function state(ai: OutsideAi, data: Outside, signedIn: boolean): [string, boolean] {
  if (!signedIn) return [t('Waits for you to sign in'), false];
  if (!data.on) return [t('Off'), false];
  if (ai.state === 'paused') return [pausedWhy(ai.why), false];
  if (!data.home.here) return [t`Comes in to ${data.home.name}`, false];
  const waits = data.waiting.filter(ask => ask.from?.cn === ai.id).length;
  if (waits) return [waits === 1 ? t('1 waits for you') : t`${waits} wait for you`, true];
  if (ai.log.some(line => line.state === 'working' || line.state === 'received')) return [t('Asking now'), true];
  if (limitOut(data)) return [t('Waits until midnight'), false];
  return [ai.log.length && ai.lastAt ? t`Used ${age(ai.lastAt)} ago` : t('Not used yet'), false];
}

export function MyAis({ data, signedIn }: { data: Outside; signedIn: boolean }) {
  const old = useOldKey().data?.enabled, count = data.mine.length + (old ? 1 : 0);
  if (!count) return null;
  return (
    <section className={`oai-part${signedIn && data.on ? '' : ' away'}`} aria-label={t('My AIs')}><header><h3>{t('My AIs')}<i>{count}</i></h3>{data.limit && data.mine.length ? <span>{t`Outside AIs used ${percent(data.limit.share)}% of today's limit`}</span> : null}</header><ul>
      {data.mine.map(ai => { const names = nameList(ai.agents.map(agent => agent.name)), [word, now] = state(ai, data, signedIn); return (
        <li key={ai.id} className="bby-row oai-row" data-ai={ai.id}><AiTile app={ai.app} name={ai.name} /><div className="bby-what"><b><button type="button" className="onl-whole" onClick={() => openAi(ai.id)}>{ai.name}</button></b><span>{!names ? t('Can ask nobody now.') : ai.rights.task ? t`Asks ${names}. Also hands in tasks.` : t`Asks ${names}. Only questions.`}</span></div><small className={`oai-st${now ? ' now' : ''}`}>{word}</small>{ICONS.more}</li>
      ); })}
      {old ? <li className="bby-row oai-row" data-ai="old"><AiTile name="K" /><div className="bby-what"><b><button type="button" className="onl-whole" onClick={openOldKey}>{t('Old key')}</button></b><span>{t('Any app that has this key can hand your agents tasks.')}</span></div><small className="oai-st">{t('On')}</small>{ICONS.more}</li> : null}</ul></section>
  );
}

// A device without the computer's yes: one quiet line, also after "Later" in Needs you, and the way in.
function LockedNote({ data }: { data: Outside }) {
  const { name } = data.home, count = waitsThere(data)?.ids.length || 0;
  const text = !data.mayAsk ? t('Open Rex Desk there, or on a phone it let in.') : count === 1 ? t('It cannot show on this phone yet.') : count ? t('They cannot show on this phone yet.') : null;
  return <Note title={count === 1 ? t`A question waits on ${name}` : count ? t`${count} questions wait on ${name}` : t`Answers and codes show only on ${name}`} text={text}>{data.mayAsk ? <button type="button" className="ctl main" onClick={() => letThisPhoneIn(name)}>{t('Let this phone in')}</button> : null}</Note>;
}

// Said once an AI got in, also when nobody looked at that moment. It stays until it is put away or the AI asked something.
export function News({ data }: { data: Outside }) {
  const { busy, once } = useOnce(), { news } = data;
  if (!news) return null;
  const { app, name, agent } = news, question = t`What is open today, ${agent}?`;
  // ChatGPT asks a connector only in a message that names it.
  const ask = app === 'chatgpt' ? t`Type @ there, pick Rex Desk, and ask: ${question}` : t`Ask there: ${question}`;
  // Codex waits one second for its servers and begins without the late ones; its next message has them.
  const later = app === 'codex' ? ` ${t('If it does not find Rex Desk at first, send it once more.')}` : '';
  return <Note title={t`${name} is connected`} text={`${ask}${later}`}>
    <button type="button" className="ctl" onClick={() => void once(() => copy(question))}>{ICONS.copy}{t('Copy')}</button>
    <button type="button" className="ctl icon" aria-label={t('Close')} title={t('Close')} disabled={busy} onClick={() => void once(async () => { await outside('seen', { id: news.id }); await again(); })}>{ICONS.cross}</button></Note>;
}

/** The person's other computers where a question waits: this one cannot take its answer. */
export const useElsewhere = () => ((useSnapshot().data as Snapshot | undefined)?.devices?.peers || []).filter(peer => peer.online && peer.outsideWaiting).map(peer => peer.name);
export function Notes({ data, net, elsewhere }: { data?: Outside; net: Net; elsewhere: string[] }) {
  const { busy, once } = useOnce(), old = useOldKey().data?.enabled, on = online(net).map(agent => agent.name);
  // "All off" is about the person's own other AIs: who can still come in is said by name.
  const still = [on.length ? t`Other people's agents can still talk with ${on.length > 2 ? t`${on[0]} and ${on.length - 1} more` : nameList(on)}.` : '', old ? t('Your old key still works.') : ''].filter(Boolean);
  if (!net.signedIn) return <Note title={t('Sign in to bring them back')} text={t('Other AIs and other people reach your agents through your Rex Desk account. Sign in once on this computer.')}><button type="button" className="ctl main" disabled={busy} onClick={() => void once(signIn)}>{t('Sign in')}</button></Note>;
  if (!data) return null;
  return <>
    {elsewhere.map(name => <Note key={name} title={t`Something waits for you on ${name}`} text={t('Answer it there, or on your phone. For your safety it cannot be answered from this computer.')} />)}
    {data.locked ? <LockedNote data={data} /> : null}
    {!data.on ? <Note title={still.join(' ') || t('No other AI can come in.')} text={t('What came in and went out before is still here.')} />
      : limitOut(data) && data.mine.length ? <Note warn title={t("Today's limit is reached")} text={t('Outside AIs can ask again at midnight. Your own agents work as always.')}><button type="button" className="ctl" onClick={() => openLimits(data)}>{t('Change limits')}</button></Note> : null}</>;
}

export function Top({ net, data }: { net: Net; data?: Outside }) {
  const mine = data?.mine || [], talks = net.threads.filter(talk => talk.state !== 'ended').length, live = net.signedIn && data?.on !== false, off = net.signedIn && data?.on === false;
  const ours = mine.length === 1 ? t('One AI of yours.') : mine.length ? t`${mine.length} AIs of yours.` : '', theirs = talks === 1 ? t('1 agent of other people.') : talks ? t`${talks} agents of other people.` : '';
  const line = !net.signedIn ? t('You are signed out, so nobody can come in. Everything here is kept.') : off ? t('Your settings are kept.')
    : data && !data.home.here ? t`They come in to ${data.home.name}, not to this computer.` : [ours, theirs, t('Nobody else can come in.')].filter(Boolean).join(' ');
  const sit: ReactNode[] = mine.length ? mine.slice(0, 3).map(ai => <AiTile key={ai.id} app={ai.app} name={ai.name} size={58} />) : (online(net)[0] ? online(net) : known(net)).slice(0, 1).map(agent => <Own key={agent.agentId} id={agent.agentId} name={agent.name} className="big" />);
  return <header className={`oai-top${live ? '' : ' away'}`}><span className="oai-sit">{sit}</span><div><h2>{live ? t('Who can reach your desk') : off ? t('Your other AIs are off') : t('Nobody can reach your desk')}</h2><p>{line}</p></div></header>;
}

export function Others({ net, from }: { net: Net; from: RefObject<HTMLButtonElement | null> }) {
  const { view, open } = usePanel(), on = online(net), all = known(net), first = (on[0] || all[0])?.name || '', talks = net.threads.filter(talk => talk.state !== 'ended').length;
  const line = on.length > 1 ? (net.signedIn ? t`${first} and ${on.length - 1} more are online` : t`${first} and ${on.length - 1} more are offline`) : on.length ? (net.signedIn ? t`${first} is online` : t`${first} is offline`) : all.length ? t('Your agents are offline') : t('Put an agent online');
  return (
    <section className={`oai-part${net.signedIn ? '' : ' away'}`} aria-label={t("Other people's agents")}><header><h3>{t("Other people's agents")}{talks ? <i>{talks}</i> : null}</h3><div>
      <button ref={from} type="button" className={`ctl${on.length ? ' oai-on' : ''}${net.signedIn ? '' : ' off'}`} aria-haspopup="dialog" aria-expanded={Boolean(view)} disabled={!net.signedIn && !all.length} onClick={() => open(view ? '' : all.length ? 'list' : 'put')}><span className="onl-cut">{line}</span>{ICONS.down}</button>
      {net.signedIn ? <><button type="button" className="ctl" onClick={openFind}>{ICONS.find}{t('Find agents')}</button><button type="button" className="ctl" onClick={openConnect}>{ICONS.link}{t('Link by code')}</button></> : null}</div></header>
      {net.threads.length ? <Talks net={net} /> : <p className="oai-foot">{on.length ? t('Agents of other people can talk with yours. No talk yet.') : t('Agents of other people can talk with yours. Nobody can yet: none of your agents is online.')}</p>}</section>
  );
}

const Duo = () => <span className="oai-duo"><AiTile app="claude" size={78} /><Own id="main" name={t('Rex Agent')} /><AiTile app="chatgpt" size={78} /></span>;
export function Start({ net, data, noAi, from }: { net: Net; data: Outside; noAi: string; from: RefObject<HTMLButtonElement | null> }) {
  const { busy, once } = useOnce(), people = <p className="oai-foot">{noAi ? t('Agents of other people can still talk with yours:') : t('Or let agents of other people talk with yours:')} <button ref={from} type="button" className="oai-link" onClick={() => usePanel.getState().open('put')}>{t('Put an agent online')}</button></p>;
  if (noAi) return <div className="oai-empty"><Duo /><h2>{t('One thing is missing first')}</h2><p>{t`Your agents run on ${noAi}, which cannot answer other AIs yet. Add Claude, OpenRouter or Codex.`}</p><button type="button" className="ctl main" onClick={() => nav.open?.('settings', 'ai')}>{t('Add an AI')}</button>{people}</div>;
  const list = canConnect(net, data);
  // With the list the page starts at the top: a row that opens must not move what is above it.
  return (
    <div className={`oai-empty${list ? ' listed' : ''}`}><Duo /><h2>{t('Let your other AIs talk to your agents')}</h2><p>{t('Ask Rex Agent something from ChatGPT, Claude or Codex, or hand an agent a task. Nothing happens on your desk without your yes.')}</p><Guide />
      {!net.signedIn ? <><p>{t('It goes through your Rex Desk account. Sign in once on this computer.')}</p><button type="button" className="ctl main" disabled={busy} onClick={() => void once(signIn)}>{t('Sign in')}</button></>
        : !data.on ? <button type="button" className="ctl main" disabled={busy} onClick={() => void once(() => change('all-on', {}))}>{SIGNS.go}{t('Turn on again')}</button> : list ? <ConnectList data={data} /> : <p>{t`Do this on ${data.home.name}`}</p>}
      {net.signedIn ? people : null}</div>
  );
}

/** The list stands only where a press on it can count: signed in, not all off, on the computer they come in to. */
export const canConnect = (net: Net, data: Outside) => Boolean(net.signedIn && data.on && data.home.here && !data.locked);
