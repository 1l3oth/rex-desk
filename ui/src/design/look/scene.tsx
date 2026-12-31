import './scene.css';
import { Component, useEffect, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider, createMemoryHistory, createRootRoute, createRouter } from '@tanstack/react-router';
import * as file from 'virtual:look-file';
import { useLanguage as speak } from '../../../../public/i18n.js';
import '../../classic/compat.css';
import '../../styles/glass.css';
import { Floor } from '../../classic/desks';
import { OverlayHost } from '../../components/overlay';
import { stateQuery } from '../../lib/query';
import { AgentDesk, Block, Face, Page, Row, Rows, Steps, Working, t } from '..';
import { ACT, APP, RELEASE, REVIEWER, TEAMS } from '../living/people';

// What `npm run look` photographs: the window of the app with the new thing at its place, beside what stands there already.
const root = document.documentElement, given: Partial<typeof file> = { ...file }, One = given.default, place = window.rexPlace || given.place || 'over';
const own: Record<string, ReactNode> = given.examples || {}, examples = { full: One ? <One /> : Object.values(own)[0], ...own } as Record<string, ReactNode>;
Object.assign(window, { rexCalm: { get value() { return root.dataset.calm === 'on'; }, set() { /* the command says so */ } } });

declare global { interface Window { /** Said by the command when the file does not say it. */ rexPlace?: string } }
class Net extends Component<{ children: ReactNode }, { wrong: string }> {
  state = { wrong: '' };
  static getDerivedStateFromError = (error: Error) => ({ wrong: error.message });
  render() { return this.state.wrong ? <pre className="lk-wrong">{this.state.wrong}</pre> : this.props.children; }
}
const Beside = () => (
  <>
    <Block title={t('Now')}><AgentDesk agent={APP} title="Search finds every note" end="12:40"><Working words="Reading every note once" /><Steps at={3} of={5} /></AgentDesk></Block>
    <Block title={t('Agents')}><Rows>
      <Row lead={<Face agent={REVIEWER} waits />} title="Code Reviewer" sub="May I merge the change?" end="09:14" />
      <Row lead={<Face agent={RELEASE} />} title="Release Agent" sub="Good night." end="08:30" />
    </Rows></Block>
  </>
);
/** The same thing stands in the window where it will stand in the app. */
function Placed({ children }: { children: ReactNode }) {
  if (place === 'page') return children;
  if (place === 'panel') return <Page title={t('Settings')}>{children}</Page>;
  if (place === 'side') return (
    <>
      <div className="stage-main lk-chat"><p>Search finds every note now. Shall I check the old ones too?</p></div>
      <aside className="side info wk on" id="side"><div className="b-scroll"><div className="b-board">{children}<Beside /></div></div></aside>
    </>
  );
  return (
    <Page title={t('Settings')}><Block title={t('Agents')}>{children}<div className="lk-under"><Rows>
      <Row lead={<Face agent={APP} />} title="App Agent" sub="Reading every note once" end="12:40" />
      <Row lead={<Face agent={REVIEWER} waits />} title="Code Reviewer" sub="May I merge the change?" end="09:14" />
    </Rows></div></Block></Page>
  );
}
function Window() {
  const [name, setName] = useState('');
  useEffect(() => { Object.assign(window, { rexLook: { names: Object.keys(examples), place, wear } }); show = setName; }, []);
  return (
    <div className="chat-shell"><aside className="rail"><div className="rail-scroll"><div className="rail-desk"><Floor desks={TEAMS} sifting={false} above={0} act={ACT} /></div></div></aside>
      <main className="stage" id="stage">{name ? <Net key={name}><Placed>{examples[name.split('|')[0]]}</Placed></Net> : null}</main><OverlayHost /></div>
  );
}
type Wear = { theme: string; skin: string; calm: boolean; lang: string; words: Record<string, string>; example: string };
let show: (name: string) => void = () => undefined, turn = 0;
function wear({ theme, skin, calm, lang, words, example }: Wear) {
  Object.assign(root.dataset, { theme, skin, calm: calm ? 'on' : 'off', size: 'compact' });
  speak(lang, words); dispatchEvent(new Event('rex-calm')); turn += 1; show(`${example}|${turn}`);
}

const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
client.setQueryData(stateQuery.queryKey, { runs: [], rooms: [], specialists: [], tasks: [] } as never);
const router = createRouter({ routeTree: createRootRoute({ component: Window }), history: createMemoryHistory({ initialEntries: ['/look'] }) });
const host = document.getElementById('root');
if (host) createRoot(host).render(<QueryClientProvider client={client}><RouterProvider router={router as never} /></QueryClientProvider>);
