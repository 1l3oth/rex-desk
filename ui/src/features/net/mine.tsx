import { useEffect, useRef, useState } from 'react';
import { t } from '../../lib/i18n';
import { ICONS, Pop, usePhone } from '../../components/controls';
import { agentPath, known, online, openTalks, post, reload, save, say, usePanel, useOnce, type Mine, type Mode, type Net } from './data';
import { OffAsk, Own, Switch } from './bits';
import { openSettings } from './settings';

// "Your agents": who is online, a switch for each, when it asks, and putting a new one online.
const MODES = (): [Mode, string, string][] => [['first', t('Before someone new'), t('Asks before someone new')], ['each', t('Before every reply'), t('Asks before every reply')], ['auto', t('Never, only risky ones'), t('Asks only if risky')]];

function Asks({ agent, done }: { agent: Mine; done: () => void }) {
  const { busy, once } = useOnce();
  return <>{MODES().map(([mode, label]) => <button key={mode} type="button" role="menuitemradio" aria-checked={agent.mode === mode} disabled={busy} className="ctl-row" onClick={() => void once(async () => { if (mode !== agent.mode) await save(agent.agentId, { mode }); done(); })}><span>{label}</span>{agent.mode === mode ? ICONS.tick : null}</button>)}</>;
}

function Row({ net, agent, show, open }: { net: Net; agent: Mine; show: (view: string) => void; open: string }) {
  const { busy, once } = useOnce(), [sure, setSure] = useState(false), talks = openTalks(net, agent.agentId);
  const off = () => void once(async () => { await post(agentPath(agent.agentId), { on: false }); setSure(false); await reload(); });
  const turn = (on: boolean) => { if (on) void once(() => save(agent.agentId, { handle: agent.handle })); else if (talks) setSure(true); else off(); };
  return (
    <div className={`onl-a${agent.on ? '' : ' no'}`} data-net-mine={agent.agentId}><Own id={agent.agentId} name={agent.name} />
      <div><b>{agent.name}</b>{agent.on ? <button type="button" className="onl-asks" data-asks={agent.agentId} aria-haspopup="menu" aria-expanded={open === `ask:${agent.agentId}`} onClick={() => show(`ask:${agent.agentId}`)}><span>{MODES().find(([mode]) => mode === agent.mode)?.[2]}</span>{ICONS.next}</button> : <span className="onl-asks">{t('Off. Nobody can reach it.')}</span>}</div>
      <button type="button" className="ctl icon" aria-label={t`Online settings of ${agent.name}`} title={t('Online settings')} onClick={() => openSettings(agent.agentId)}>{ICONS.gear}</button>
      <Switch on={agent.on} label={t`${agent.name} online`} busy={busy || !net.signedIn} onChange={turn} />
      {sure ? <OffAsk name={agent.name} talks={talks} busy={busy} onYes={off} onNo={() => setSure(false)} /> : null}</div>
  );
}

const handleOf = (name: string) => name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30);
function PutOnline({ net, done }: { net: Net; done: () => void }) {
  const items = net.agents.filter(item => !item.on && !item.handle).sort((a, b) => Number(a.agentId === 'main') - Number(b.agentId === 'main')), [picked, setPicked] = useState(''), [typed, setTyped] = useState<string | null>(null), { busy, once } = useOnce();
  const agent = items.find(item => item.agentId === picked) || items[0];
  if (!agent) return <p className="onl-hint">{t('Every agent you have is in the list already. Use its switch.')}</p>;
  const handle = typed ?? handleOf(agent.name);
  const go = (event: React.FormEvent) => { event.preventDefault(); if (handle.trim()) void once(async () => { await save(agent.agentId, { handle: handle.trim() }); say(t`${agent.name} is online now.`); done(); }); };
  return <>
    <div className="onl-picks ctl-group" role="radiogroup" aria-label={t('Which agent')}>{items.map(item => <button key={item.agentId} type="button" role="radio" aria-checked={item === agent} className="onl-pick" onClick={() => { setPicked(item.agentId); setTyped(null); }}><Own id={item.agentId} name={item.name} /><span>{item.name}</span>{item === agent ? ICONS.tick : null}</button>)}</div>
    <form className="onl-form" onSubmit={go}><label htmlFor="onl-handle">{t('The name others find it by')}</label>
      <span className="ctl-field"><span aria-hidden="true">@</span><input id="onl-handle" value={handle} maxLength={30} autoComplete="off" autoCapitalize="none" spellCheck={false} onChange={event => setTyped(event.target.value)} /></span>
      <p>{t('Nobody can reach it until you connect with them or say yes.')}</p><button type="submit" className="ctl main" disabled={busy || !handle.trim()}><span className="onl-cut">{t`Put ${agent.name} online`}</span></button></form>
  </>;
}

export function MinePanel({ net, from }: { net: Net; from: React.RefObject<HTMLElement | null> }) {
  const { view, open } = usePanel(), phone = usePhone(), entered = useRef(view);
  useEffect(() => { if (!view) entered.current = ''; else if (!entered.current) entered.current = view; }, [view]);
  if (!view) return null;
  const close = () => open(''), list = known(net), asked = view.startsWith('ask:') ? net.agents.find(item => `ask:${item.agentId}` === view && item.on) : null;
  const show = (next: string) => open(next === view ? 'list' : next);
  const choices = asked ? <div className={phone ? 'ctl-group ctl-choices' : 'ctl-menu sub ctl-choices'} role="menu" aria-label={t`${asked.name} asks you`}><Asks agent={asked} done={() => open('list')} /></div> : null;
  if (view === 'put') {
    const back = list.length ? () => open('list') : null;
    return <Pop from={from} title={t('Put an agent online')} close={close} back={back} className="onl-pop" page="put">
      {phone ? null : <div className="onl-pop-h">{back ? <button type="button" className="ctl icon" aria-label={t('Back')} onClick={back}>{ICONS.back}</button> : null}{t('Put an agent online')}</div>}<PutOnline net={net} done={() => open('list')} /></Pop>;
  }
  if (asked && phone) return <Pop from={from} title={t`${asked.name} asks you`} close={close} back={() => open('list')} className="onl-pop" page={view}>{choices}</Pop>;
  const more = net.agents.some(item => !item.on && !item.handle);
  return (
    <Pop from={from} title={t('Your agents')} close={close} back={asked ? () => open('list') : null} side={choices} className="onl-pop" page={asked ? view : 'list'}>
      <div className="ctl-group">{list.map(item => <Row key={item.agentId} net={net} agent={item} show={show} open={view} />)}</div>
      {more ? <div className="ctl-group"><button type="button" className="ctl-row onl-put" disabled={!net.signedIn} onClick={() => open('put')}><i>{ICONS.plus}</i><span>{online(net).length ? t('Put an agent online') : t('Put another agent online')}</span></button></div> : null}
      <p className="onl-hint">{net.signedIn ? t('Turning an agent off ends the talks it is in.') : t('Sign in to change these.')}</p>
    </Pop>
  );
}
