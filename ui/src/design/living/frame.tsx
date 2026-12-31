import './frame.css';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useLanguage as speak } from '../../../../public/i18n.js';
import '../../classic/compat.css';
import '../../styles/glass.css';
import { Floor } from '../../classic/desks';
import { AgentDesk, BigNumber, Block, Blocks, Button, Buttons, Choice, Empty, FlowLine, ICONS, Loading, Problem, Row, Rows, Steps, SwitchLine, TimeLine, Typing, Working, t, useCalm, Face } from '..';
import { PopupPane, QuestionPane } from '../over';
import { useWide } from '../../side/alive';
import { ACT, APP, RELEASE, REVIEWER, TEAMS } from './people';

// One mood of the living page. The page around it (shell.ts) draws this twice and says which mood, theme and language it wears.
const root = document.documentElement;
Object.assign(window, { rexCalm: { get value() { return root.dataset.calm === 'on'; }, set() { /* the page around it says so */ } } });
const nothing = () => undefined;

const DOING = ['Putting notes with the word in the title first', 'Reading every note once', 'Trying it with 2,000 notes'];
/** Counts on, so that one sees what moves and what does not. */
function useTurn() {
  const [turn, setTurn] = useState(0);
  useEffect(() => { const timer = setInterval(() => setTurn(now => now + 1), 3200); return () => clearInterval(timer); }, []);
  return turn;
}

function sayMood(wide: boolean, isCalm: boolean, lively: string, calm: string) {
  if (!wide) return '';
  return isCalm ? calm : lively;
}
function Part({ name, lively, calm, children }: { name: string; lively: string; calm: string; children: ReactNode }) {
  const isCalm = useCalm(), wide = useWide(), words = sayMood(wide, isCalm, lively, calm);
  return <section className="lv-part" data-part={name}><header><h2>{name}</h2>{words ? <p>{words}</p> : null}</header>{children}</section>;
}
const Two = ({ children }: { children: ReactNode }) => <div className="lv-two">{children}</div>;

const Team = () => (
  <div className="rail lv-rail"><div className="rail-scroll"><div className="rail-desk"><Floor desks={TEAMS} sifting={false} above={0} act={ACT} /></div></div></div>
);
const TeamRows = () => (
  <Blocks><Block title={t('Agents')}><Rows>
    <Row lead={<Face agent={APP} />} title="App Agent" sub={DOING[0]} end="12:40" onClick={nothing} />
    <Row lead={<Face agent={REVIEWER} waits />} title="Code Reviewer" sub="May I merge the change?" end="09:14" onClick={nothing} />
    <Row lead={<Face agent={RELEASE} />} title="Release Agent" end="08:30" onClick={nothing} />
  </Rows></Block></Blocks>
);
function People({ turn }: { turn: number }) {
  const isCalm = useCalm(), wide = useWide();
  return (
    <Part name="Agents" lively="Real faces behind a glass desk. A light on its edge says who works." calm="The same agents as plain rows. A ring says who works.">
      <Two>
        {wide ? <Team /> : <TeamRows />}
        <Blocks><section className="b m look-glass c-grey t-now" aria-label={t('Now')}><header><h3>{t('Now')}</h3></header><div className="b-body">
          <AgentDesk agent={APP} beside={[REVIEWER, RELEASE]} title="Search finds every note" end="12:40">
            {isCalm || !wide ? null : <FlowLine id="living" moved={String(turn)} done={[]} />}
            <Working words={DOING[turn % DOING.length]} /><Steps at={3} of={5} />
          </AgentDesk></div></section></Blocks>
      </Two>
    </Part>
  );
}
const Panes = ({ turn }: { turn: number }) => (
  <Part name="Blocks" lively="A pane of glass. Its edge lights up while something works, digits roll." calm="A flat block. The number is simply there. Who writes still shows it.">
    <Two>
      <Blocks><Block title={t('Tokens')} icon={ICONS.up} busy end={t('Today')}><BigNumber value={(1285621 + turn * 1874).toLocaleString('en-US')} words={t('tokens')} /></Block></Blocks>
      <Blocks><Block title={t('Messages')} onOpen={nothing}><Rows>
        <Row lead={<Face agent={REVIEWER} waits />} title="Code Reviewer" sub="May I merge the change?" end="09:14" onClick={nothing} />
        <Row lead={<Face agent={APP} />} title="App Agent" sub={<Typing />} end="09:12" onClick={nothing} />
      </Rows></Block></Blocks>
    </Two>
  </Part>
);
function Controls() {
  const [range, setRange] = useState('week'), [on, setOn] = useState(true), [quiet, setQuiet] = useState(false);
  return (
    <Part name="Choices and buttons" lively="What you pick lies under a drop of glass that slides along." calm="The same places and words, flat. The mark jumps at once.">
      <Two>
        <Blocks><Block><Choice whole label="Time" value={range} onChange={setRange} items={[['day', t('Today')], ['week', t('7 days')], ['month', t('30 days')]]} />
          <SwitchLine label={t('Sound')} on={on} onChange={setOn} /><SwitchLine label={t('Do not disturb')} on={quiet} onChange={setQuiet} /></Block></Blocks>
        <Blocks><Block><Buttons start><Button kind="main">{t('Save')}</Button><Button icon={ICONS.plus}>{t('Add a task')}</Button></Buttons>
          <div className="lv-gap"><Buttons start>
            <Button kind="quiet">{t('Not now')}</Button><Button kind="danger">{t('Delete')}</Button><Button off>{t('Cannot be pressed yet')}</Button>
          </Buttons></div></Block></Blocks>
      </Two>
    </Part>
  );
}
function Over() {
  const [from, setFrom] = useState('22:00'), [until, setUntil] = useState('07:00'), [on, setOn] = useState(true);
  return (
    <Part name="Popup and question" lively="The same pane of glass, closed: no words shine through." calm="One flat, closed ground. Same size, same order.">
      <div className="lv-two lv-free">
        <PopupPane title={t('Hours')} onClose={nothing}>
          <SwitchLine label={t('On')} on={on} onChange={setOn} />
          <TimeLine label={t('Starts at')} value={from} onChange={setFrom} off={!on} />
          <TimeLine label={t('Ends at')} value={until} onChange={setUntil} off={!on} />
        </PopupPane>
        <QuestionPane danger title={t`Delete the group ${'Notes app'}?`} why={t('Its agents stay. They go back to the agent list.')} yes={t('Delete')} onYes={nothing} onNo={nothing} />
      </div>
    </Part>
  );
}
const States = () => (
  <Part name="Nothing, loading, problem" lively="Grey shapes of what comes, never a spinner." calm="The same. Loading always moves, also here.">
    <div className="lv-three">
      <Blocks><Block title={t('Tasks')}><Empty title={t('No tasks yet')} action={<Button icon={ICONS.plus}>{t('Add a task')}</Button>}>
        {t('What an agent should do next stands here.')}
      </Empty></Block></Blocks>
      <Blocks><Block title={t('Tasks')}><Loading /></Block></Blocks>
      <Blocks><Block title={t('Tasks')}><Problem title={t`Could not load ${t('Tasks')}`} onRetry={nothing} /></Block></Blocks>
    </div>
  </Part>
);
const WORDS = [['Big', 'The one thing'], ['Title', 'Search finds every note'], ['Text', 'Reading every note once'], ['Small', '3 of 5 done']] as const;
const TONES = [['Text', '--ink'], ['Quiet text', '--muted'], ['Your action', '--accent'], ['Good', '--good'], ['Look here', '--warn'], ['Wrong', '--bad']] as const;
const Look = () => (
  <Part name="Letters and colours" lively="Few sizes, few colours. All of them follow the theme." calm="Exactly the same in Calm.">
    <Two>
      <Blocks><Block>{WORDS.map(([name, words]) => <p key={name} className={`lv-word ${name.toLowerCase()}`}><span>{words}</span><small>{name}</small></p>)}</Block></Blocks>
      <Blocks><Block><ul className="lv-tones">{TONES.map(([name, tone]) => <li key={name}><i style={{ background: `var(${tone})` }} />{name}</li>)}</ul></Block></Blocks>
    </Two>
  </Part>
);

function Side() {
  const turn = useTurn(), box = useRef<HTMLElement>(null);
  // Both moods get the same heights, so every part stands beside its twin.
  useEffect(() => {
    const node = box.current; if (!node) return;
    const tell = () => {
      const parts = [...node.querySelectorAll<HTMLElement>('.lv-part')].map(part => [...part.children].reduce((sum, child) => sum + child.getBoundingClientRect().height, 0));
      parent.postMessage({ living: 'heights', parts }, '*');
    };
    const watch = new ResizeObserver(tell); for (const child of node.querySelectorAll('.lv-part > *')) watch.observe(child); tell();
    return () => watch.disconnect();
  }, []);
  return <main ref={box} className="lv"><People turn={turn} /><Panes turn={turn} /><Controls /><Over /><States /><Look /></main>;
}

const client = new QueryClient(), host = document.getElementById('root');
const page = host ? createRoot(host) : null;
const draw = (key: string) => page?.render(<QueryClientProvider client={client}><Side key={key} /></QueryClientProvider>);
type Wear = { living?: string; theme: string; skin: string; calm: boolean; lang: string; words: Record<string, string>; parts?: number[] };
function even(parts: number[]) {
  for (const [index, part] of [...document.querySelectorAll<HTMLElement>('.lv-part')].entries()) part.style.setProperty('--high', `${parts[index] || 0}px`);
}
addEventListener('message', ({ data, source }: MessageEvent<Wear | null>) => {
  if (source !== parent || !data) return;
  if (data.living === 'even') { even(data.parts || []); return; }
  if (data.living !== 'wear') return;
  Object.assign(root.dataset, { theme: data.theme, skin: data.skin, calm: data.calm ? 'on' : 'off', size: 'compact' });
  speak(data.lang, data.words); dispatchEvent(new Event('rex-calm')); draw(data.lang);
});
parent.postMessage({ living: 'ready' }, '*');
