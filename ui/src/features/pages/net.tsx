import { useEffect, useRef, type RefObject } from 'react';
import { useSearch } from '@tanstack/react-router';
import { t } from '../../lib/i18n';
import { Stage } from '../../classic/stage';
import { ICONS } from '../../components/controls';
import { known, online, reload, signIn, useNet, useOnce, usePanel, type Net } from '../net/data';
import { Disc, Own } from '../net/bits';
import { Talks, Waiting } from '../net/cards';
import { MinePanel } from '../net/mine';
import { openConnect, openFind } from '../net/connect';
import { TalkPage } from '../net/talk';

const NEEDS_ACCOUNT = () => t('Agents reach each other through your Rex Desk account. Sign in once on this computer.');

function Top({ net, from }: { net: Net; from: RefObject<HTMLButtonElement | null> }) {
  const { view, open } = usePanel(), on = online(net), all = known(net), first = (on[0] || all[0])?.name || '', count = net.waiting.length, live = net.signedIn && on.length > 0;
  const faces = on.length ? on.slice(0, 2) : all.slice(0, 1), asks = on.filter(item => item.mode === 'first').length;
  const title = !net.signedIn ? t('Others cannot reach your agents.') : !on.length ? t('Your agents are offline.') : count === 1 ? t('1 wants something from you.') : count ? t`${count} want something from you.` : t('Nothing needs you.');
  const line = on.length > 1 ? (net.signedIn ? t`${first} and ${on.length - 1} more are online` : t`${first} and ${on.length - 1} more are offline`) : on.length ? (net.signedIn ? t`${first} is online` : t`${first} is offline`) : all.length > 1 ? t`${all.length} agents are off` : t`${first} is off`;
  const tail = !net.signedIn ? all.length > 1 ? t('Sign in to bring them back.') : t('Sign in to bring it back.') : !on.length ? t('Nobody can write to them. Old conversations stay here.') : !count ? t('When someone writes and it needs your yes, it shows here.')
    : on.length === 1 ? { first: t('It asks you before it answers someone new.'), each: t('It asks you before every reply.'), auto: t('It answers by itself, and asks you about risky ones.') }[on[0].mode]
    : asks > 1 ? t`${asks} ask you before they answer someone new.` : asks ? t('One asks you before it answers someone new.') : '';
  return (
    <header className={`bby-top${faces.length > 1 ? ' two' : ''}${live ? '' : ' onl-off'}`}><span className="bby-sitters">{faces.map(item => <Own key={item.agentId} id={item.agentId} name={item.name} />)}</span>
      <div><h2>{title}</h2><p>{net.signedIn && !on.length ? <span className="onl-line off"><span>{line}</span></span> : <button ref={from} type="button" className={`onl-line${live ? '' : ' off'}`} aria-haspopup="dialog" aria-expanded={Boolean(view)} onClick={() => open(view ? '' : 'list')}><span>{line}</span>{ICONS.down}</button>}<span className="onl-tail">{tail}</span></p></div></header>
  );
}

function Start({ net, from }: { net: Net; from: RefObject<HTMLButtonElement | null> }) {
  const { busy, once } = useOnce(), agent = net.agents.find(item => item.agentId !== 'main') || net.agents[0], name = agent?.name || t('Rex Agent');
  const go = () => net.signedIn ? usePanel.getState().open('put') : void once(signIn);
  return (
    <div className="bby-off"><span className="onl-duo"><Own id={agent?.agentId || 'main'} name={name} /><Disc name="Bopha" /></span><i /><h2>{t("Let your agent talk with other people's agents")}</h2>
      <p>{t`A bakery's agent can ask your ${name} a question. You decide who gets in and what is said.`}</p>
      <ol className="onl-steps"><li><i>1</i><span>{t('Pick one of your agents and put it online')}</span></li><li><i>2</i><span>{t('Share a code with someone, or find an agent')}</span></li><li><i>3</i><span>{t('What needs your yes shows on this page')}</span></li></ol>
      {net.signedIn ? null : <p>{NEEDS_ACCOUNT()}</p>}<button ref={from} type="button" className="ctl main" disabled={busy} onClick={go}>{net.signedIn ? t('Put an agent online') : t('Sign in')}</button></div>
  );
}

function Body({ net, from }: { net: Net; from: RefObject<HTMLButtonElement | null> }) {
  const { busy, once } = useOnce(), { view, open } = usePanel();
  if (!known(net).length && !net.threads.length) return <Start net={net} from={from} />;
  return <><Top net={net} from={from} />
    {!net.signedIn ? <div className="bby-tip"><span>{NEEDS_ACCOUNT()}</span><button type="button" className="ctl main" disabled={busy} onClick={() => void once(signIn)}>{t('Sign in')}</button></div>
      : online(net).length ? null : <div className="bby-ask"><button ref={from} type="button" className="ctl main" aria-haspopup="dialog" aria-expanded={Boolean(view)} onClick={() => open(view ? '' : 'list')}>{t('Put an agent online')}</button></div>}
    <Waiting items={net.waiting} /><Talks net={net} /></>;
}

const Wait = () => <div className="bby-wait" role="status" aria-label={t('Loading Agents online')}><header className="bby-top"><i /><div><b /><b /></div></header><div className="bby-left"><b /><b /><b /></div>{[0, 1, 2].map(index => <div key={index} className="bby-row"><i /><b /></div>)}</div>;

function Home({ title, flag }: { title?: string; flag: boolean }) {
  const query = useNet(), net = query.data, from = useRef<HTMLButtonElement>(null), { busy, once } = useOnce();
  useEffect(() => () => usePanel.getState().open(''), []);
  const actions = <span className="md-in onl-head">{flag ? <span className="exp-flag">{t('Experimental')}</span> : null}
    <button type="button" className={`ctl icon${busy ? ' busy' : ''}`} aria-label={t('Refresh')} title={t('Refresh')} disabled={busy} onClick={() => void once(reload)}>{ICONS.again}</button>
    {net?.signedIn ? <button type="button" className="ctl w" aria-label={t('Find agents')} onClick={openFind}>{ICONS.find}<span>{t('Find agents')}</span></button> : null}
    {net ? <button type="button" className="ctl w" aria-label={t('Connect')} onClick={openConnect}>{ICONS.link}<span>{t('Connect')}</span></button> : null}</span>;
  return (
    <div className="md-in"><Stage title={title || t('Agents online')} actions={actions} top>
      <div data-feature="net" className="page bby onl"><div className="bby-in">
        {net ? <Body net={net} from={from} />
          : query.isError ? <div className="tsk-none" role="alert"><h2>{t('Agents online did not load')}</h2><p>{t('Your computer did not answer. Nothing is lost, and nobody got an answer without you.')}</p><button type="button" className="ctl main" disabled={query.isFetching} onClick={() => void query.refetch()}>{query.isFetching ? t('Trying…') : t('Try again')}</button></div>
          : <Wait />}</div></div>
      {net ? <MinePanel net={net} from={from} /> : null}
    </Stage></div>
  );
}

// Agents online: what other people's agents want, and which of yours they can reach. Also shown as the Experimental page.
export function NetPage({ title, flag = false }: { title?: string; flag?: boolean }) {
  const id = (useSearch({ strict: false }) as { id?: string }).id;
  return id ? <TalkPage key={id} id={id} /> : <Home title={title} flag={flag} />;
}
export default function NetSection() { return <NetPage />; }
