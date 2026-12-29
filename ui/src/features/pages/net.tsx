import { useEffect, useRef, type RefObject } from 'react';
import { useSearch } from '@tanstack/react-router';
import { t } from '../../lib/i18n';
import { aiName } from '../../lib/outside-words';
import { useOutside, type Outside } from '../../lib/outside';
import { Stage } from '../../classic/stage';
import { ICONS, usePhone } from '../../components/controls';
import { known, reload, useNet, useOnce, usePanel, type Net } from '../net/data';
import { again, change, Note, SIGNS } from '../net/ai-bits';
import { canConnect, MyAis, News, Notes, Others, Start, Top, useElsewhere, Waits } from '../net/ais';
import { ConnectList, Guide, useOldKey } from '../net/join';
import { OneAi } from '../net/one-ai';
import { MinePanel } from '../net/mine';
import { TalkPage } from '../net/talk';
import { nav } from '../../classic/open';

// The one AI that nothing here can answer with yet: then connecting would lead nowhere.
const noAnswer = (data: Outside) => data.agents.length > 0 && data.agents.every(agent => !agent.ready && agent.why !== 'codex-sign-in') ? [...new Set(data.agents.map(agent => aiName(agent.why)))].join(', ') : '';

// Nobody connected and nobody waiting: the page only says how to begin.
const fresh = (net: Net, data: Outside | undefined, old = false) => Boolean(data && !old && !data.mine.length && !data.waiting.length && !known(net).length && !net.threads.length && !net.waiting.length);

function Another({ data }: { data: Outside }) {
  const title = data.mine.length ? t('Connect another AI') : t('Connect an AI');
  return <section className="oai-part" aria-label={title}><header><h3>{title}</h3><Guide /></header><ConnectList data={data} /></section>;
}

function Body({ net, data, elsewhere, start, failed, retry, from, acts }: { net: Net; data?: Outside; elsewhere: string[]; start: boolean; failed: boolean; retry: () => void; from: RefObject<HTMLButtonElement | null>; acts: React.ReactNode }) {
  if (data && start) return <Start net={net} data={data} noAi={noAnswer(data)} from={from} />;
  return <><Top net={net} data={data} />{acts}<Notes net={net} data={data} elsewhere={elsewhere} />
    {failed && !data ? <Note alert title={t('Your other AIs did not load')} text={t('Your computer did not answer. Nothing is lost, and nobody got an answer without you.')}><button type="button" className="ctl" onClick={retry}>{t('Try again')}</button></Note> : null}
    <Waits net={net} data={data} />{data ? <><News data={data} /><MyAis data={data} signedIn={net.signedIn} />
      {canConnect(net, data) && !noAnswer(data) ? <Another data={data} /> : null}</> : null}<Others net={net} from={from} />
    <p className="oai-foot">{t('Looking for what your agents use, like Orbit or Slack?')} <button type="button" className="oai-link" onClick={() => nav.open?.('settings', 'connectors')}>{t('Open Connectors')}</button></p></>;
}

const Wait = () => <div className="bby-wait" role="status" aria-label={t('Loading Outside AIs')}><header className="bby-top"><i /><div><b /><b /></div></header><div className="bby-left"><b /><b /><b /></div>{[0, 1, 2].map(index => <div key={index} className="bby-row"><i /><b /></div>)}</div>;

function Home({ title, flag }: { title?: string; flag: boolean }) {
  const query = useNet(), net = query.data, other = useOutside(), data = other.data, from = useRef<HTMLButtonElement>(null), { busy, once } = useOnce(), phone = usePhone();
  useEffect(() => () => usePanel.getState().open(''), []);
  const old = useOldKey().data?.enabled, elsewhere = useElsewhere(), start = Boolean(net && !elsewhere.length && fresh(net, data, old));
  const any = Boolean(data && (data.mine.length || data.door));
  const acts = !data || !net?.signedIn || start ? null : !data.on ? <button type="button" className="ctl main" disabled={busy} onClick={() => void once(() => change('all-on', {}))}>{SIGNS.go}<span>{t('Turn on again')}</span></button>
    : any ? <button type="button" className="ctl" disabled={busy} onClick={() => void once(() => change('all-off', {}))}>{SIGNS.off}<span>{t('All off')}</span></button> : null;
  const actions = <span className="md-in onl-head">{flag ? <span className="exp-flag">{t('Experimental')}</span> : null}
    <button type="button" className={`ctl icon${busy ? ' busy' : ''}`} aria-label={t('Refresh')} title={t('Refresh')} disabled={busy} onClick={() => void once(() => Promise.all([reload(), again()]))}>{ICONS.again}</button>{phone ? null : acts}</span>;
  return (
    <div className="md-in"><Stage title={title || t('Outside AIs')} actions={actions} top>
      <div data-feature="net" className="page bby onl oai"><div className="bby-in">
        {net && (data || other.isError) ? <Body net={net} data={data} elsewhere={elsewhere} start={start} failed={other.isError} retry={() => void other.refetch()} from={from} acts={phone && acts ? <div className="oai-acts">{acts}</div> : null} />
          : query.isError ? <div className="tsk-none" role="alert"><h2>{t('Outside AIs did not load')}</h2><p>{t('Your computer did not answer. Nothing is lost, and nobody got an answer without you.')}</p><button type="button" className="ctl main" disabled={query.isFetching} onClick={() => void query.refetch()}>{query.isFetching ? t('Trying…') : t('Try again')}</button></div>
          : <Wait />}</div></div>
      {net ? <MinePanel net={net} from={from} /> : null}
    </Stage></div>
  );
}

// Outside AIs: who else can reach the agents here, the person's own other AIs and other people's agents. Also shown as the Experimental page.
export function NetPage({ title, flag = false }: { title?: string; flag?: boolean }) {
  const id = (useSearch({ strict: false }) as { id?: string }).id;
  return id?.startsWith('cn_') ? <OneAi key={id} id={id} /> : id ? <TalkPage key={id} id={id} /> : <Home title={title} flag={flag} />;
}
export default function NetSection() { return <NetPage />; }
