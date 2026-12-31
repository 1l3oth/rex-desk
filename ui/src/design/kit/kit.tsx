import './kit.css';
import { createElement, useState, type ReactElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider, createMemoryHistory, createRootRoute, createRouter } from '@tanstack/react-router';
import '../../classic/compat.css';
import '../../styles/glass.css';
import { Floor } from '../../classic/desks';
import { useCalm } from '../../lib/calm';
import { stateQuery } from '../../lib/query';
import {
  AgentDesk, BigNumber, Block, Button, Buttons, Choice, Empty, Face, ICONS, Loading, Menu, Page, PopupButton, Problem, Row, Rows, Scene, Steps, SwitchLine, TextField, TimeLine, Typing,
  WorkDone, WorkLine, Working, ask, type WorkKind, type WorkStep,
} from '..';
import type { ButtonKind } from '../controls';
import { QuestionPane } from '../over';
import { Segments } from '../../components/controls';
import { OverlayHost } from '../../components/overlay';
import { ACT, FACES, TEAMS } from '../living/people';

// The kit for loose pages (docs/design/kit/start.html): short tags in a plain HTML file become the real parts of the app.
type Said = Record<string, string>;
type Tag = (said: Said, inside: ReactNode, node: Element) => ReactNode;
const root = document.documentElement, nothing = () => undefined;
const someone = (name = '') => FACES[name] || FACES.app;
const icon = (name?: string) => name ? ICONS[name as keyof typeof ICONS] : undefined;
const pairs = (words = ''): [string, string][] => words.split(',').map(word => [word.trim(), word.trim()]);

function Turn({ said }: { said: Said }) {
  const [on, setOn] = useState('on' in said);
  return <SwitchLine label={said.label} hint={said.hint} on={on} onChange={setOn} />;
}
function Clock({ said }: { said: Said }) {
  const [at, setAt] = useState(said.value || '09:00');
  return <TimeLine label={said.label} value={at} onChange={setAt} />;
}
function Write({ said }: { said: Said }) {
  const [now, setNow] = useState(said.value || '');
  return <TextField label={said.label} value={now} onChange={setNow} wrong={said.wrong} />;
}
function OneOf({ said }: { said: Said }) {
  const items = pairs(said.items), [now, setNow] = useState(said.value || items[0][0]);
  return <Choice whole={'whole' in said} label={said.label || ''} value={now} items={items} onChange={setNow} />;
}
/** steps="read: Reads clock.ts; web: Searches the web". done: the turn is over. */
function OneLine({ said }: { said: Said }) {
  const [since] = useState(() => new Date().toISOString());
  const each = (said.steps || '').split(';').map(one => one.split(':')).filter(([kind]) => kind.trim());
  const steps = each.map(([kind, ...words], at): WorkStep => ({ id: `${at}`, kind: kind.trim() as WorkKind, words: words.join(':').trim() }));
  if ('done' in said) return <WorkDone steps={steps} seconds={Number(said.seconds || 0)} />;
  return <WorkLine kind={(said.kind || 'think') as WorkKind} words={said.words || 'Thinks'} steps={steps} since={'rests' in said ? undefined : since} rests={'rests' in said} />;
}
const press = ({ asks, why, yes = '' }: Said) => asks ? () => void ask({ title: asks, why, yes, danger: true }) : nothing;

const TAGS: Record<string, Tag> = {
  window: (_, inside) => <div className="chat-shell">{inside}</div>,
  agents: () => <aside className="rail"><div className="rail-scroll"><div className="rail-desk"><Floor desks={TEAMS} sifting={false} above={0} act={ACT} /></div></div></aside>,
  page: ({ title }, inside, node) => <main className="stage"><Page title={title} action={slot(node, 'action')}>{inside}</Page></main>,
  chat: (_, inside, node) => <main className="stage"><div className="stage-main kit-chat">{inside}</div>
    <aside className="side info wk on"><div className="b-scroll"><div className="b-board">{slot(node, 'side')}</div></div></aside></main>,
  block: (said, inside) => <Block title={said.title} icon={icon(said.icon)} end={said.end} busy={'busy' in said} half={'half' in said} onOpen={'open' in said ? nothing : undefined}>{inside}</Block>,
  rows: (_, inside) => <Rows>{inside}</Rows>,
  row: said => <Row title={said.title} sub={said.sub} end={said.end} onClick={nothing} lead={said.who ? <Face agent={someone(said.who)} waits={'waits' in said} /> : icon(said.icon)} />,
  face: said => <Face agent={someone(said.who)} waits={'waits' in said} />,
  desk: ({ who, title, end, beside }, inside) => <AgentDesk agent={someone(who)} title={title} end={end} beside={beside ? pairs(beside).map(([name]) => someone(name)) : []}>{inside}</AgentDesk>,
  working: ({ words }) => <Working words={words} />, typing: () => <Typing />, steps: ({ at, of }) => <Steps at={Number(at)} of={Number(of)} />,
  line: said => <OneLine said={said} />, screen: ({ kind = 'think' }) => <Scene kind={kind as WorkKind} />,
  number: ({ value, words }) => <BigNumber value={value} words={words} />,
  buttons: (said, inside) => <Buttons start={'start' in said}>{inside}</Buttons>,
  button: (said, inside) => <Button kind={(said.kind || 'plain') as ButtonKind} icon={icon(said.icon)} off={'off' in said} onClick={press(said)}>{inside}</Button>,
  popup: (said, inside) => <PopupButton word={said.word} icon={icon(said.icon)} kind={said.kind as ButtonKind}>{() => inside}</PopupButton>,
  menu: ({ word, items, icon: picture }) => <Menu word={word} icon={icon(picture)} rows={pairs(items).map(([label]) => ({ kind: 'run', label, run: nothing }))} />,
  question: said => <QuestionPane title={said.title} why={said.why} yes={said.yes} danger={'danger' in said} onYes={nothing} onNo={nothing} />,
  switch: said => <Turn said={said} />, time: said => <Clock said={said} />, field: said => <Write said={said} />, choice: said => <OneOf said={said} />,
  empty: (said, inside, node) => <Empty title={said.title} whole={'whole' in said} action={slot(node, 'action')}>{inside}</Empty>,
  loading: ({ rows = '3' }) => <Loading rows={Number(rows)} />, problem: ({ title }, inside) => <Problem title={title} onRetry={nothing}>{inside}</Problem>,
};
const VOID = /^(?:img|br|hr|input|source|wbr)$/;
/** What stands in a tag with slot="action" (or "side") goes to its own place. */
const slot = (node: Element, name: string) => { const all = [...node.children].filter(child => child.getAttribute('slot') === name); return all.length ? all.map(draw) : undefined; };

/** One piece of the page: one of ours becomes the real part, everything else stays as it is written. */
function draw(node: ChildNode, key: number): ReactNode {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent;
  if (!(node instanceof Element)) return null;
  const name = node.localName, tag = name.startsWith('rex-') ? TAGS[name.slice(4)] : null, said = Object.fromEntries([...node.attributes].map(one => [one.name, one.value]));
  const inside = [...node.childNodes].filter(child => !(tag && child instanceof Element && child.hasAttribute('slot'))).map(draw);
  if (tag) { const Part = () => tag(said, inside.some(one => typeof one !== 'string' || one.trim()) ? inside : null, node); return <Held key={key} part={Part} />; }
  if (name.startsWith('rex-')) return <p key={key} className="kit-unknown">There is no tag {name}. See docs/design/kit/start.html.</p>;
  const wear = (made: Element | null) => { for (const [word, value] of Object.entries(said)) made?.setAttribute(word, value); };
  return createElement(name, { key, ref: wear }, ...(VOID.test(name) ? [] : inside)) as ReactElement;
}
const Held = ({ part }: { part: () => ReactNode }) => part();

const LOOKS = [['Lively', 'Calm'], ['Dark', 'Light']] as const, skins: [string, string][] = JSON.parse(root.dataset.kitSkins || '[["midnight","Midnight"]]');
/** The small bar to try the page in other looks. `data-looks="off"` on <html> leaves it out. */
function Looks() {
  const mood = useCalm() ? 'Calm' : 'Lively', [, again] = useState(0);
  const set = (part: Record<string, string>) => { Object.assign(root.dataset, part); dispatchEvent(new Event('rex-calm')); again(now => now + 1); };
  return (
    <div className="kit-looks">
      <Segments label="Mood" value={mood} items={LOOKS[0].map(word => [word, word])} onChange={word => set({ calm: word === 'Calm' ? 'on' : 'off' })} />
      <Segments label="Light" value={root.dataset.theme === 'light' ? 'Light' : 'Dark'} items={LOOKS[1].map(word => [word, word])} onChange={word => set({ theme: word.toLowerCase() })} />
      <select aria-label="Theme" value={root.dataset.skin} onChange={event => set({ skin: event.target.value })}>{skins.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select>
    </div>
  );
}

Object.assign(window, { rexCalm: { get value() { return root.dataset.calm === 'on'; }, set() { /* the bar does it */ } } });
for (const [name, value] of Object.entries({ theme: 'dark', skin: 'midnight', calm: 'off', size: 'compact' })) root.dataset[name] ||= value;
function start() {
  const page = [...document.body.childNodes].filter(node => !(node instanceof HTMLScriptElement)), host = document.createElement('div'); host.id = 'root';
  const All = () => <>{page.map(draw)}{root.dataset.looks === 'off' ? null : <Looks />}<OverlayHost /></>;
  for (const node of page) node.remove(); document.body.prepend(host);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  client.setQueryData(stateQuery.queryKey, { runs: [], rooms: [], specialists: [], tasks: [] } as never);
  const router = createRouter({ routeTree: createRootRoute({ component: All }), history: createMemoryHistory({ initialEntries: ['/kit'] }) });
  createRoot(host).render(<QueryClientProvider client={client}><RouterProvider router={router as never} /></QueryClientProvider>);
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
