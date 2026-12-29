import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { create } from 'zustand';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { queryClient } from '../../lib/query';
import { language, t } from '../../lib/i18n';
import { appName } from '../../lib/outside-words';
import { outside, useOutside, type Answer, type Door, type Outside } from '../../lib/outside';
import { proven } from '../../components/prove';
import { ICONS } from '../../components/controls';
import { again, AiTile, goSettings, tell } from './ai-bits';
import { Box, showBox, Switch } from './bits';
import { copy, post, say, useOnce, type A2a } from './data';

// Connecting another AI takes two presses: Connect here, Allow in the browser. The row of the AI opens and says what to do there.
const B = ({ children }: { children: string }) => <b className="their">{children}</b>;
// Words in B are those of the other app's own menus, as its help page writes them: they stay English in every language.
const words = (text: string, ...menu: string[]) => text.split('*').flatMap((part, index): ReactNode[] => index ? [<B key={index}>{menu[index - 1]}</B>, part] : [part]);
// Our own page's buttons are named by the words written on them there, in this language.
const ALLOW = () => t`Sign in to Rex Desk there and press ${t('Allow')}. Then come back here.`;
const THERE = () => words(t('If Rex Desk is already there, open it and press *. Then only press *.'), 'Connect', t('Allow'));
const HOW: Record<string, () => ReactNode[]> = {
  chatgpt: () => [words(t('In ChatGPT open *, press * and then *. Name it Rex Desk.'), 'Plugins', 'Add', 'Add custom MCP server'), words(t('Paste the address under *, tick * and press *.'), 'Connection', 'I understand and want to continue', 'Create as a plugin'), words(t('Press * on our page. If ChatGPT then shows *, press that too.'), t('Allow'), 'Install')],
  claude: () => [words(t('Press * (* first, if it shows), then *, then * on our page.'), 'Add', 'Continue', 'Connect', t('Allow'))],
  other: () => [t('Open the settings of the other app and look for a place to add a connector by its address.'), t('Paste the address there and save. Name it Rex Desk.'), ALLOW()],
};
const APPS = (): [string, string, string][] => [
  ['chatgpt', 'ChatGPT', t('One paste, already copied for you')], ['claude', 'Claude', t('All filled in, you press Add there')],
  ['claude-code', 'Claude Code', ''], ['codex', 'Codex', ''], ['gemini', 'Gemini', t('Google allows it only in the US today')],
];

// Said only of an address that really went into the clipboard. trying: the copy of this press is not through yet.
// opened: the connection whose row was just opened by a press, which takes the focus once.
const usePress = create<{ copied: string; trying: boolean; opened: string }>(() => ({ copied: '', trying: false, opened: '' }));
async function put(address: string) {
  try { await copy(address); usePress.setState({ copied: address }); }
  catch { usePress.setState({ copied: '' }); say(t('Copying did not work. Press Copy.'), true); }
}

const freeBox = (answer: Answer) => showBox(close => (
  <Box title={t('Your free account has room for one AI')} sub={t`${appName(answer.app)} is connected and stays connected.`} close={close} className="oai" foot={<><span /><button type="button" className="ctl" onClick={close}>{t('Not now')}</button><button type="button" className="ctl main" onClick={() => { close(); goSettings('plan'); }}>{t('See Plus')}</button></>}>
    <div className="oai-pair"><AiTile app={answer.app} name={appName(answer.app)} size={48} /><AiTile app="new" size={48} /></div><p className="oai-lead">{t('With Rex Desk Plus you connect as many as you like.')}</p><p className="oai-lead soft">{t`Or press Off at ${appName(answer.app)} and connect another one in its place.`}</p></Box>
));

/** The guide on our website, in the person's language. */
export const Guide = () => <a className="ctl text oai-guide" href={`https://rexdesk.app/${language() === 'en' ? '' : `${language()}/`}guides/connect`} target="_blank" rel="noopener noreferrer">{t('How to connect')}{ICONS.out}</a>;

/** The press on Connect. what: {app}, or {id} for the same AI once more. On a phone the other app opens only by a press on its link. */
export async function connect(what: { app: string } | { id: string }, phone: boolean, after?: () => void) {
  usePress.setState({ copied: '', trying: true });
  try {
    const answer = await proven(() => outside('connect', what), t('This lets another AI reach your agents.'));
    if (answer?.why === 'one_on_free') freeBox(answer);
    else if (tell(answer)) {
      const id = answer!.address!.split('/').at(-1)!, app = 'app' in what ? what.app : answer!.open?.includes('chatgpt.com') ? 'chatgpt' : '';
      usePress.setState({ opened: id });
      // Copy first: once the browser has opened, this window may no longer write to the clipboard.
      if (app === 'chatgpt') await put(answer!.address!);
      if (answer!.open && !phone) window.open(answer!.open, '_blank', 'noopener');
      after?.();
    }
  } finally { usePress.setState({ trying: false }); await again(); }
}

// An address breaks after a slash, never inside a word of it.
const Address = ({ text }: { text: string }) => <>{text.split(/(?<=\/)(?!\/)/).map((part, index) => <Fragment key={index}>{index ? <wbr /> : null}{part}</Fragment>)}</>;
// Why a row is back to Connect.
const ENDED = { late: () => t('It closed after 30 minutes. Press Connect again.'), restarted: () => t('Rex Desk was restarted. Press Connect again.'), said_no: () => t`You pressed ${t('No')}.` };

const Line = ({ text }: { text: string }) => <div className="oai-put"><code><Address text={text} /></code><button type="button" className="ctl" onClick={() => void put(text)}>{ICONS.copy}{t('Copy')}</button></div>;

// The open row. It holds no countdown: the door closes by itself and then the row says so.
function Opened({ door, data }: { door: Door; data: Outside }) {
  const { copied, trying, opened } = usePress(), { busy, once } = useOnce(), box = useRef<HTMLDivElement>(null);
  const name = appName(door.app), program = door.app === 'claude-code' || door.app === 'codex', done = copied === door.address;
  useEffect(() => { if (opened !== door.id) return; usePress.setState({ opened: '' }); box.current?.focus({ preventScroll: true }); box.current?.scrollIntoView({ block: 'nearest' }); }, [opened, door.id]);
  const link = (label: string, main = false) => <a className={`ctl${main ? ' main' : ''}`} href={door.open} target="_blank" rel="noopener noreferrer">{label}</a>;
  const copyKey = (label: string, main = false) => <button type="button" className={`ctl${main ? ' main' : ''}`} onClick={() => void put(door.address!)}>{ICONS.copy}{label}</button>;
  // The same press as Connect: the program starts once more. A phone cannot start it.
  const retry = program && !data.phone ? <button type="button" className="ctl" disabled={busy} onClick={() => void once(() => connect({ app: door.app }, false))}>{t('Try again')}</button> : null;
  const cancel = <button type="button" className={door.app === 'other' ? 'ctl' : 'ctl text'} disabled={busy} onClick={() => void once(async () => { tell(await outside('off', { id: door.id })); await again(); })}>{t('Cancel')}</button>;
  const lead = program ? (door.step === 'failed' ? t('That did not work by itself. Paste the first line in a terminal. If no browser opens, or it says the name is taken, paste the second.') : t`Your browser opens. Press ${t('Allow')} there.`)
    : door.app === 'chatgpt' ? (done ? t('The address is copied.') : trying ? '' : t('Copy the address, then open ChatGPT.'))
    : door.app === 'claude' ? (data.phone ? t('Open Claude. It is filled in there.') : t('Claude opens, filled in.')) : t('Give the other app this address.');
  const steps = (HOW[door.app] || (program ? null : HOW.other))?.();
  // Said only where something should have opened: a program opens the browser once, ChatGPT and Claude have their own button here.
  const nothing = program ? (retry && door.step !== 'failed' ? t`Nothing opened? Press ${t('Try again')}.` : '')
    : door.app === 'chatgpt' ? t`Nothing opened? Press ${t('Open ChatGPT')}.` : door.app === 'claude' ? t`Nothing opened? Press ${t('Open Claude')}.` : '';
  return (
    <div className="oai-app-open" ref={box} tabIndex={-1} role="group" aria-label={t`Connecting ${name}`}>
      <p className="oai-app-lead">{lead}</p>
      {door.app === 'other' && door.address ? <div className="oai-put"><span><Address text={door.address} /></span>{copyKey(t('Copy'), !done)}</div> : null}
      {program && door.step === 'failed' ? door.lines?.map(line => <Line key={line} text={line} />) : null}
      {/* One step alone has no number. */}
      {!steps ? null : steps.length === 1 ? <p className="oai-app-step">{steps[0]}</p>
        : <ol className="oai-do">{steps.map((step, index) => <li key={index}><i>{index + 1}</i><span>{step}</span></li>)}</ol>}
      {steps && door.again ? <p className="oai-app-there">{THERE()}</p> : null}
      <div className="oai-app-keys">
        {!door.address ? null : door.app === 'chatgpt' ? <>{copyKey(done ? t('Copy again') : t('Copy'), !done && !trying)}{link(t('Open ChatGPT'), done)}</>
          : door.app === 'claude' ? <>{link(t('Open Claude'), true)}{copyKey(t('Copy the address'))}</> : null}
        {retry}{cancel}
      </div>
      <p className="oai-app-wait" role="status"><i aria-hidden="true" />{door.app === 'other' ? t('Waiting for the other app') : t`Waiting for ${name}`}</p>
      {nothing ? <p className="oai-app-nothing">{nothing}</p> : null}
    </div>
  );
}

/** The AIs that can be connected, each with its button. Those already connected stand under My AIs. */
export function ConnectList({ data: given }: { data: Outside }) {
  // While a row is open the page asks more often, so "connected" is said at once.
  const data = useOutside(given.door ? 2000 : 5000).data || given, { door, phone } = data, { busy, once } = useOnce(), [pressed, setPressed] = useState('');
  const press = (app: string) => () => void once(async () => { setPressed(app); await connect({ app }, Boolean(phone)); });
  // While a row is open the other buttons are quiet: the blue one is the next thing to press.
  const key = (app: string, name: string) => <button type="button" className={door ? 'ctl' : 'ctl main'} disabled={busy} aria-label={t`Connect ${name}`} onClick={press(app)}>{busy && pressed === app ? t('Opening…') : t('Connect')}</button>;
  const rows = APPS().filter(([app]) => app === 'gemini' || door?.app === app || !data.mine.some(ai => ai.app === app));
  const other = door?.app === 'other' || Boolean(data.ended?.other);
  if (other) rows.push(['other', t('Another app'), t('Cursor, Mistral, Perplexity and more.')]);
  return <>
    <ul className="oai-apps">{rows.map(([app, name, line]) => {
      const program = app === 'claude-code' || app === 'codex', open = door?.app === app, here = data.programs?.[app as 'codex'];
      // Why it closed is said only where there is a button to press again.
      const ended = data.ended?.[app], text = program && phone ? t('Do this at your computer') : program && !here ? t('Not on this computer') : ended ? ENDED[ended]() : program ? t('On this computer') : line;
      return (
        <li key={app} data-app={app} className={`oai-app${open ? ' open' : ''}`}><AiTile app={app === 'other' ? 'new' : app} name={name} />
          <div className="oai-app-what"><b>{name}</b>{open ? null : <span>{text}</span>}</div>
          {open ? null : app === 'gemini' ? <span className="oai-later">{t('Later')}</span> : program && (phone || !here) ? null : key(app, name)}
          {open ? <Opened door={door} data={data} /> : null}</li>
      );
    })}</ul>
    <p className="oai-apps-more">{other ? null : <button type="button" className="oai-link" data-app="new" disabled={busy} onClick={press('other')}>{t('Another app')}</button>}
      <button type="button" className="oai-link" data-app="old" onClick={openOldKey}>{t('Old key')}</button>
      {phone ? null : <button type="button" className="oai-link" data-app="setup" onClick={openSetupText}>{t('Only this computer, without connecting')}</button>}</p>
  </>;
}

// A Claude Code window on this computer can hand tasks to the agents without any account.
function SetupText() {
  const [prompt, setPrompt] = useState(''), { busy, once } = useOnce();
  return <><p className="oai-lead">{t('A Claude Code window on this computer can hand tasks to your agents with a setup text.')}</p>
    {prompt ? <><button type="button" className="ctl" onClick={() => void copy(prompt)}>{ICONS.copy}{t('Copy')}</button><pre className="onl-pre">{prompt}</pre></>
      : <button type="button" className="ctl" disabled={busy} onClick={() => void once(async () => setPrompt((await post<{ prompt: string }>('/setup-prompt', { target: 'claude' })).prompt))}>{t('Show the setup text')}</button>}</>;
}
const openSetupText = () => showBox(close => <Box title={t('Only this computer, without connecting')} face={<AiTile app="claude-code" size={48} />} close={close} className="oai"><SetupText /></Box>);

/** The older way in for other apps: an address and a key that never ends by itself. */
export const useOldKey = () => useQuery({ queryKey: ['a2a'], queryFn: () => api<A2a>('/a2a'), staleTime: 5000, retry: 1 });
function OldKey() {
  const { data, isError } = useOldKey(), [near, setNear] = useState(false), { busy, once } = useOnce();
  const set = (values: object, done = '') => void once(async () => { queryClient.setQueryData(['a2a'], await post<A2a>('/a2a', values)); if (done) say(done); });
  const why = !data?.enabled || data.public ? '' : !data.signedIn ? t('Sign in to get an address that works from anywhere.') : data.relayError || t('The address is on its way. Open this again in a moment.');
  return <>
    <div className="onl-sw"><span>{t('Let other apps send your agents a task')}</span><Switch on={Boolean(data?.enabled)} label={t('Let other apps send your agents a task')} busy={busy || !data} onChange={on => set({ enabled: on })} /></div>
    {isError ? <p className="ctl-wrong" role="alert">{t('This part did not load. Close it and try again.')}</p> : !data?.enabled ? <p className="onl-hint">{t('Off. No app can come in with a key.')}</p> : <>
      <p className="onl-hint">{why || t('They need this address and key.')}</p>
      <div className="onl-in wrap"><button type="button" className="ctl" disabled={!data.public} onClick={() => void copy(data.public)}>{ICONS.copy}{t('Copy address')}</button><button type="button" className="ctl" onClick={() => void copy(data.token)}>{ICONS.copy}{t('Copy key')}</button>
        <button type="button" className="ctl text" disabled={busy} onClick={() => set({ enabled: true, newKey: true }, t('New key made. The old one no longer works.'))}>{t('Make a new key')}</button><button type="button" className="ctl text" aria-expanded={near} onClick={() => setNear(!near)}>{t('On this network')}</button></div>
      {near ? <pre className="onl-pre">{data.addresses.join('\n')}</pre> : null}</>}
  </>;
}
export const openOldKey = () => showBox(close => <Box title={t('Old key')} sub={t('For apps that ask for an address and a key.')} face={<AiTile name="K" size={48} />} close={close} className="oai"><OldKey /></Box>);
