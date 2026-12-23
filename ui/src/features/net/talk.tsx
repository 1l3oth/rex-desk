import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { t } from '../../lib/i18n';
import { isRisky, riskAdvice, riskTitle } from '../../lib/net-words';
import { Stage } from '../../classic/stage';
import { ICONS, MenuButton, Pop, usePhone } from '../../components/controls';
import { age, draft, endText, goHome, signIn, talkAct, useDrafts, useNet, useOnce, useTalk, type Detail, type Message } from './data';
import { Disc, Own } from './bits';
import { openSettings } from './settings';

type To = 'say' | 'note';

function Line({ talk, item }: { talk: Detail; item: Message }) {
  if (item.from === 'system') return <p className="onl-sys">{endText({ text: item.text, theirs: Boolean(item.id) }, talk.agent) || item.text}</p>;
  const mine = item.from !== 'them', who = item.from === 'them' ? talk.peer.name : item.from === 'us' ? talk.agent : item.from === 'owner' ? t('You') : t`Only ${talk.agent} sees this`;
  return (
    <div className={`onl-m${mine ? ' us' : ''}${item.held ? ' care' : ''}${item.from === 'owner-note' ? ' private' : ''}`}><small title={age(item.at)}>{item.held ? <b>{t('Be careful')}</b> : null}<span className="onl-cut">{who}</span>{item.refused ? <span>{t('You refused it')}</span> : null}{item.from === 'us' ? <Own id={talk.agentId} name={talk.agent} /> : null}</small><p>{item.text}</p></div>
  );
}

function WriteTo({ talk, to, set }: { talk: Detail; to: To; set: (to: To) => void }) {
  const [open, setOpen] = useState(false), from = useRef<HTMLButtonElement>(null), phone = usePhone(), name = talk.peer.name;
  const rows: [To, string, string][] = [['say', name, t('They see it.')], ['note', t`Only ${talk.agent}`, t`A private note. ${name} does not see it.`]];
  const list = rows.map(([id, label, hint]) => <button key={id} type="button" role="radio" aria-checked={to === id} className="ctl-row onl-to" onClick={() => { set(id); setOpen(false); from.current?.focus(); }}><span>{label}<small>{hint}</small></span>{to === id ? ICONS.tick : null}</button>);
  return <><button ref={from} type="button" className="ctl" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)}><span className="onl-cut">{to === 'say' ? t`To ${name}` : t`Only to ${talk.agent}`}</span>{ICONS.down}</button>
    {open ? <Pop from={from} title={t('Write to')} close={() => setOpen(false)} className="onl-write"><div className={phone ? 'ctl-group ctl-choices' : 'ctl-choices'} role="radiogroup" aria-label={t('Write to')}>{list}</div></Pop> : null}</>;
}

function Answer({ talk }: { talk: Detail }) {
  const { busy, once } = useOnce(), { texts, to: chosen, set } = useDrafts(), phone = usePhone(), area = useRef<HTMLTextAreaElement>(null);
  const name = talk.peer.name, agent = talk.agent, waits = talk.state === 'waiting-owner', reason = waits ? talk.reason : '', written = waits && ['reply', 'failed'].includes(reason) ? talk.pending || '' : '';
  const to: To = talk.direction === 'out' ? 'say' : chosen[talk.id] || (written || reason === 'failed' || talk.state === 'paused' ? 'say' : 'note'), theirs = to === 'say' && Boolean(written);
  const key = `${talk.id}:${to}:${theirs ? written : ''}`, value = texts[key] ?? (theirs ? written : '');
  const act = (action: string, seen: string[] = []) => () => void once(() => talkAct(talk.id, action, '', seen));
  useLayoutEffect(() => { const box = area.current; if (!box) return; box.style.height = 'auto'; box.style.height = `${box.scrollHeight}px`; }, [value, key]);
  if (isRisky({ reason })) {
    const held = talk.messages.filter(item => item.held).map(item => item.id || '');
    return <div className="onl-box care"><div className="onl-top">{ICONS.warn}<span><b>{riskTitle(talk.about || '')}. {riskAdvice(talk.about || '')}</b><br />{held.length > 1 ? t`${agent} has not read these messages.` : t`${agent} has not read this message.`}</span></div>
      <div className="onl-acts"><button type="button" className="ctl" disabled={busy} onClick={act('allow', held)}><span className="onl-cut">{t`Let ${agent} read it`}</span></button><button type="button" className="ctl main" disabled={busy} onClick={act('refuse')}>{t('Do not answer')}</button></div></div>;
  }
  if (reason === 'first') return <div className="onl-box"><div className="onl-top"><span>{t`${name} is new to you. Allow lets them talk with ${agent}.`}</span></div><div className="onl-acts"><button type="button" className="ctl" disabled={busy} onClick={act('refuse')}>{t('Refuse')}</button><button type="button" className="ctl main" disabled={busy} onClick={act('allow')}>{t('Allow')}</button></div></div>;
  const send = () => { const text = value.trim(); if (text) void once(async () => { await talkAct(talk.id, theirs ? 'send' : to, text); draft(key); }); };
  const top = theirs ? (reason === 'failed' ? t('This answer did not go out. Send it again, or change it.') : t`${agent} wrote this. Change it, or send it as it is.`)
    : reason === 'agent-asked' ? talk.question || t`${agent} needs your help with ${name}` : reason === 'failed' ? t`${agent} could not answer. Answer them yourself, or stop the talk.` : talk.state === 'paused' ? t`You are answering. ${agent} stays out of it.` : '';
  const hint = to === 'say' ? t`Write to ${name}` : t`Tell ${agent}. ${name} does not see it.`;
  return (
    <form className="onl-box" aria-busy={busy} onSubmit={event => { event.preventDefault(); send(); }}>
      {top ? <div className={`onl-top${reason === 'agent-asked' ? ' ask' : ''}`}><span>{top}</span>{theirs ? <button type="button" className="ctl text" disabled={busy} onClick={() => { draft(key); act('discard')(); }}>{t('Clear it')}</button> : talk.state === 'paused' ? <button type="button" className="ctl text" disabled={busy} onClick={act('handback')}>{t('Give it back')}</button> : null}</div> : null}
      <label className="onl-write-in" aria-label={hint}><textarea ref={area} rows={1} value={value} maxLength={to === 'say' ? 12000 : 2000} aria-label={hint} placeholder={hint} onChange={event => draft(key, event.target.value)}
        onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !phone && !event.nativeEvent.isComposing) { event.preventDefault(); send(); } }} /></label>
      <div className="onl-acts">{talk.direction === 'out' ? <span className="onl-hint onl-cut">{t`To ${name}`}</span> : <WriteTo talk={talk} to={to} set={next => set({ to: { ...chosen, [talk.id]: next } })} />}<button type="submit" className="onl-go" aria-label={t('Send')} title={t('Send')} disabled={busy || !value.trim()}>{ICONS.up}</button></div>
    </form>
  );
}

export function TalkPage({ id }: { id: string }) {
  const query = useTalk(id), net = useNet().data, talk = query.data, phone = usePhone(), feed = useRef<HTMLDivElement>(null), end = useRef(true), { busy, once } = useOnce();
  const count = talk?.messages.length || 0, name = talk?.peer.name || '', agent = talk?.agent || '';
  useEffect(() => { end.current = true; }, [id]);
  useLayoutEffect(() => { const box = feed.current; if (box && count && end.current) box.scrollTop = box.scrollHeight; }, [id, count, talk?.state]);
  const back = phone ? null : <button type="button" className="ctl" onClick={goHome}>{ICONS.back}{t('Agents online')}</button>;
  const of = talk?.peer.owner || '', about = !talk ? '' : talk.direction === 'out' ? (of ? t`of ${of}, ${agent} wrote first` : t`${agent} wrote first`) : of ? t`of ${of}, talking to ${agent}` : t`Talking to ${agent}`;
  const who = <div className="head-title onl-ch">{back}{talk ? <><Disc name={name} /><div><h1>{name}</h1><small>{about}</small></div></> : null}</div>;
  const open = Boolean(talk && talk.state !== 'ended'), act = (action: string) => () => void once(() => talkAct(id, action));
  const actions = talk ? <span className="md-in onl-head">{open ? <button type="button" className="ctl text" disabled={busy} onClick={act('stop')}>{t('Stop')}</button> : null}
    <MenuButton label={t`More for ${name}`} title={name} className="icon" short button={ICONS.dots} rows={[{ kind: 'note', label: `@${talk.peer.handle}` }, { kind: 'line' },
      ...(open && talk.direction === 'in' && net?.signedIn !== false ? [talk.state === 'paused' ? { kind: 'run' as const, label: t('Give it back'), run: act('handback') } : { kind: 'run' as const, label: t('Answer them yourself'), run: act('takeover') }] : []),
      { kind: 'run', label: t`${agent}'s online settings`, run: () => openSettings(talk.agentId) }]} /></span> : null;
  const foot = !talk ? null : <div className="onl-foot">{!open ? <p className="onl-hint">{t('This conversation has ended.')}</p> : net?.signedIn === false ? <div className="onl-box"><div className="onl-top"><span>{t('Sign in to answer.')}</span><button type="button" className="ctl main" disabled={busy} onClick={() => void once(signIn)}>{t('Sign in')}</button></div></div> : <Answer key={talk.id} talk={talk} />}</div>;
  return (
    <div className="md-in"><Stage title={t('Agents online')} who={who} up={goHome} actions={actions} top composer={foot} feedRef={feed} onScroll={event => { const box = event.currentTarget; end.current = box.scrollHeight - box.scrollTop - box.clientHeight < 80; }}>
      <div data-feature="net-talk" className="page bby onl onl-chat">
        {talk ? <><span className="onl-grow" />{talk.messages.length ? talk.messages.map((item, index) => <Line key={item.id || `${item.at}${index}`} talk={talk} item={item} />) : <p className="onl-sys">{t('Nothing said yet.')}</p>}</>
          : query.isError ? <div className="tsk-none" role="alert"><h2>{t('This conversation did not open')}</h2><p>{t('It may be gone, or your computer did not answer.')}</p><button type="button" className="ctl main" disabled={query.isFetching} onClick={() => void query.refetch()}>{query.isFetching ? t('Trying…') : t('Try again')}</button></div>
          : <div className="bby-wait onl-wait" role="status" aria-label={t('Loading…')}><b /><b /><b /></div>}
      </div></Stage></div>
  );
}
