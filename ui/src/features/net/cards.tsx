import { useState, type ReactNode } from 'react';
import { t } from '../../lib/i18n';
import { isRisky, riskAdvice, riskTitle } from '../../lib/net-words';
import { ICONS } from '../../components/controls';
import { age, endText, linkAct, openTalk, talkAct, useOnce, type Asking, type Net, type Talk } from './data';
import { Disc, Own } from './bits';

// An answer that does not fit on its card is read in the conversation before it goes out.
const LONG = 420;
const newTo = (item: Asking) => item.peer.owner ? t`New to you, of ${item.peer.owner}.` : t('New to you.');

function Card({ item }: { item: Asking }) {
  const { busy, once } = useOnce(), [note, setNote] = useState(''), who = item.peer.name, agent = item.agent, risky = isRisky(item);
  const act = (action: string, text = '') => () => void once(() => talkAct(item.id, action, text));
  const link = (action: 'approve' | 'remove') => () => void once(() => linkAct(item.agentId, item.link!, action));
  const open = (label: string) => <button type="button" className="ctl text onl-whole" onClick={() => openTalk(item.id)}>{label}</button>;
  const main = (label: string, press?: () => void) => <button type={press ? 'button' : 'submit'} className="ctl main" disabled={busy} onClick={press}>{label}</button>;
  const other = (label: string, press: () => void) => <button type="button" className="ctl" disabled={busy} onClick={press}>{label}</button>;
  const line = t`${who} to ${agent}`;
  let top: ReactNode = line, title: ReactNode = item.text, body: ReactNode = null, acts: ReactNode = null;
  if (item.kind === 'link') { title = t`Wants to link with ${agent}`; body = <p className="onl-say">{newTo(item)} {t('Nothing is said yet.')}</p>; acts = <>{other(t('Refuse'), link('remove'))}{main(t('Allow'), link('approve'))}</>; }
  else if (risky) {
    top = <><b>{t('Be careful')}</b> · {line}</>; title = riskTitle(item.about);
    body = <p className="onl-say"><q>{item.text}</q><span>{t`${agent} has not read it.`} {riskAdvice(item.about)}</span></p>;
    acts = <>{open(t('Open'))}{main(t('Do not answer'), act('refuse'))}</>;
  } else if (item.reason === 'reply') {
    const long = item.pending.length > LONG;
    body = <div className={`onl-ans${long ? ' long' : ''}`}><small>{t`${agent} wants to answer`}</small><p>{item.pending}</p></div>;
    acts = long ? main(t('Read it all'), () => openTalk(item.id)) : <>{open(t('Change it'))}{main(t('Send'), act('send', item.pending))}</>;
  } else if (item.reason === 'agent-asked') {
    top = t`${agent} needs your help with ${who}`; title = item.question || item.text;
    body = <label className="ctl-field onl-note"><input aria-label={t`Tell ${agent}. ${who} does not see it.`} placeholder={t`Only ${agent} sees this`} value={note} maxLength={2000} onChange={event => setNote(event.target.value)} /></label>;
    acts = <>{open(t('Open'))}{main(t('Send'))}</>;
  } else if (item.reason === 'failed') {
    top = t`${agent} could not answer ${who}`; body = <p className="onl-say">{t`${agent} ended without a reply. Answer them, or stop the talk.`}</p>;
    acts = <><button type="button" className="ctl text" disabled={busy} onClick={act('stop')}>{t('Stop')}</button>{main(t('Answer'), () => void once(async () => { await talkAct(item.id, 'takeover'); openTalk(item.id); }))}</>;
  } else { body = <p className="onl-say">{newTo(item)} {t`Allow lets them talk with ${agent}.`}</p>; acts = <>{open(t('Open'))}{other(t('Refuse'), act('refuse'))}{main(t('Allow'), act('allow'))}</>; }
  const send = (event: React.FormEvent) => { event.preventDefault(); if (note.trim()) void once(async () => { await talkAct(item.id, 'note', note); }); };
  return (
    <article className="tsk-seat" aria-label={`${who}, ${agent}`} data-net-card={item.id}><Disc name={who} /><Own id={item.agentId} name={agent} className="onl-second" />
      <form className={`tsk-tile${risky ? ' care' : ''}`} onSubmit={send} aria-busy={busy}><small>{top} · {age(item.at)}</small>
        <h3 className="bby-q">{risky ? ICONS.warn : null}<span>{title}</span></h3>{body}<div className="onl-acts">{acts}</div></form></article>
  );
}

// The same answers in one row. What cannot be judged from one line opens first.
function Short({ item }: { item: Asking }) {
  const { busy, once } = useOnce(), risky = isRisky(item), asks = item.kind === 'link' || item.reason === 'first';
  const yes = () => void once(() => item.kind === 'link' ? linkAct(item.agentId, item.link!, 'approve') : talkAct(item.id, 'allow'));
  const no = () => void once(() => item.kind === 'link' ? linkAct(item.agentId, item.link!, 'remove') : talkAct(item.id, 'refuse'));
  const line = item.kind === 'link' ? t`Wants to link with ${item.agent}` : risky ? riskTitle(item.about) : item.reason === 'reply' ? t`${item.agent} wrote an answer` : item.reason === 'agent-asked' ? t`${item.agent} needs your help` : item.reason === 'failed' ? t`${item.agent} could not answer` : t('New to you');
  return (
    <li className={`bby-row onl-row ask${risky ? ' care' : ''}`} data-net-card={item.id}><Disc name={item.peer.name} />
      <div className="bby-what"><b>{item.kind === 'talk' ? <button type="button" className="onl-whole" onClick={() => openTalk(item.id)}>{item.peer.name}</button> : item.peer.name}</b><span>{item.question || item.text || line}</span><small>{line} · {age(item.at)}</small></div>
      <div className="onl-acts">{asks ? <><button type="button" className="ctl" disabled={busy} onClick={no}>{t('Refuse')}</button><button type="button" className="ctl main" disabled={busy} onClick={yes}>{t('Allow')}</button></>
        : risky ? <button type="button" className="ctl main" disabled={busy} onClick={no}>{t('Do not answer')}</button> : <button type="button" className="ctl main" onClick={() => openTalk(item.id)}>{t('Open')}</button>}</div></li>
  );
}

function TalkRow({ talk, signedIn }: { talk: Talk; signedIn: boolean }) {
  const { busy, once } = useOnce(), mine = talk.state === 'paused';
  const state = talk.state === 'ended' ? endText(talk.end, talk.agent) : !signedIn ? t('Waits for you to sign in') : mine ? t('You are answering') : talk.direction === 'out' ? t`${talk.agent} asked them` : t`${talk.agent} answers`;
  return (
    <li className={`bby-row onl-row${mine ? ' mine' : ''}`} data-net-talk={talk.id}><Disc name={talk.peer.name} />
      <div className="bby-what"><b><button type="button" className="onl-whole" onClick={() => openTalk(talk.id)}>{talk.peer.name}</button></b><span>{talk.last}</span></div>
      <small className="onl-st">{state}{mine && signedIn ? <button type="button" className="ctl text" disabled={busy} onClick={() => void once(() => talkAct(talk.id, 'handback'))}>{t('Give it back')}</button> : null}</small><time dateTime={talk.updatedAt}>{age(talk.updatedAt)}</time></li>
  );
}

const CARDS = 3, FEW = 6;
function Part({ title, count, few = FEW, children }: { title: string; count: number; few?: number; children: (shown: number) => ReactNode }) {
  const [all, setAll] = useState(false);
  return <section className="bby-part" aria-label={title}><h3>{title}<span>{count}</span></h3><ul>{children(all ? count : few)}</ul>{!all && count > few ? <div className="bby-more"><button type="button" className="ctl text" onClick={() => setAll(true)}>{t`Show ${count - few} more`}</button></div> : null}</section>;
}

export function Waiting({ items }: { items: Asking[] }) {
  if (!items.length) return null;
  const rest = items.slice(CARDS);
  return <><section className="bby-left" aria-label={t('Needs you')}>{items.slice(0, CARDS).map(item => <Card key={`${item.id}:${item.reason}`} item={item} />)}</section>
    {rest.length ? <Part title={t('Also waiting')} count={rest.length}>{shown => rest.slice(0, shown).map(item => <Short key={item.id} item={item} />)}</Part> : null}</>;
}

export function Talks({ net }: { net: Net }) {
  const open = net.threads.filter(item => item.state === 'active' || item.state === 'paused' || (!net.signedIn && item.state === 'waiting-owner')), ended = net.threads.filter(item => item.state === 'ended');
  return <>{open.length ? <Part title={t('Talking now')} count={open.length}>{shown => open.slice(0, shown).map(item => <TalkRow key={item.id} talk={item} signedIn={net.signedIn} />)}</Part> : null}
    {ended.length ? <Part title={t('Ended')} count={ended.length}>{shown => ended.slice(0, shown).map(item => <TalkRow key={item.id} talk={item} signedIn={net.signedIn} />)}</Part> : null}</>;
}
