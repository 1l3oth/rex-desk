import { useState } from 'react';
import { t } from '../../lib/i18n';
import { isRisky, riskTitle } from '../../lib/net-words';
import { age, endText, linkAct, openTalk, talkAct, useOnce, type Asking, type Net, type Talk } from './data';
import { Disc } from './bits';

// Someone who waits, in one row. A short yes or no is pressed here; what cannot be judged from one line opens first.
export function Short({ item }: { item: Asking }) {
  const { busy, once } = useOnce(), risky = isRisky(item), asks = item.kind === 'link' || item.reason === 'first';
  const yes = () => void once(() => item.kind === 'link' ? linkAct(item.agentId, item.link!, 'approve') : talkAct(item.id, 'allow'));
  const no = () => void once(() => item.kind === 'link' ? linkAct(item.agentId, item.link!, 'remove') : talkAct(item.id, 'refuse'));
  const line = item.kind === 'link' ? t`Wants to link with ${item.agent}` : risky ? riskTitle(item.about) : item.reason === 'reply' ? t`${item.agent} wrote an answer` : item.reason === 'agent-asked' ? t`${item.agent} needs your help` : item.reason === 'failed' ? t`${item.agent} could not answer` : t('New to you');
  const first = item.kind === 'talk' && item.reason === 'first' && !risky, name = first ? t`${item.peer.name} wants to talk with ${item.agent}` : item.peer.name, said = item.question || item.text;
  return (
    <li className={`bby-row onl-row ask${risky ? ' care' : ''}`} data-net-card={item.id}><Disc name={item.peer.name} />
      <div className="bby-what"><b>{item.kind === 'talk' ? <button type="button" className="onl-whole" onClick={() => openTalk(item.id)}>{name}</button> : name}</b><span>{said ? <q>{said}</q> : line}</span><small>{first && item.peer.owner ? t`New to you, of ${item.peer.owner}` : line} · {age(item.at)}</small></div>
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

const FEW = 6;
function Rows({ talks, signedIn }: { talks: Talk[]; signedIn: boolean }) {
  const [all, setAll] = useState(false);
  return <><ul>{(all ? talks : talks.slice(0, FEW)).map(talk => <TalkRow key={talk.id} talk={talk} signedIn={signedIn} />)}</ul>{!all && talks.length > FEW ? <div className="bby-more"><button type="button" className="ctl text" onClick={() => setAll(true)}>{t`Show ${talks.length - FEW} more`}</button></div> : null}</>;
}

export function Talks({ net }: { net: Net }) {
  const [shown, setShown] = useState(false), open = net.threads.filter(item => item.state === 'active' || item.state === 'paused' || (!net.signedIn && item.state === 'waiting-owner')), ended = net.threads.filter(item => item.state === 'ended');
  return <><Rows talks={open} signedIn={net.signedIn} />
    {ended.length ? <><p className="oai-foot">{ended.length === 1 ? t('1 talk has ended.') : t`${ended.length} talks have ended.`} <button type="button" className="oai-link" aria-expanded={shown} onClick={() => setShown(!shown)}>{shown ? t('Hide them') : t('Show them')}</button></p>{shown ? <Rows talks={ended} signedIn={net.signedIn} /> : null}</> : null}</>;
}
