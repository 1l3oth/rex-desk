import { useEffect, useRef, useState, type ReactNode } from 'react';
import { create } from 'zustand';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { queryClient } from '../../lib/query';
import { t } from '../../lib/i18n';
import { appName, lineWords, noWords } from '../../lib/outside-words';
import { outside, useOutside, type Answer, type Door, type Outside, type OutsideAsk } from '../../lib/outside';
import { ICONS } from '../../components/controls';
import { again, AiTile, AskLines, change, drop, Facts, goSettings, press, Rights, Steps, tell, useMinutes, Warn, type Choice } from './ai-bits';
import { Box, Own, showBox, Switch } from './bits';
import { copy, post, reload, say, useOnce, type A2a } from './data';

// Connecting another AI: pick the app, paste one address there, say yes here and type a short code there.
const B = ({ children }: { children: string }) => <b className="their">{children}</b>;
const ALLOW = () => t('Sign in to Rex Desk there and press Allow. Then come back here.');
// Words in B are those of the other app's own menus, as its help page writes them: they stay English in every language.
const words = (text: string, ...menu: string[]) => text.split('*').flatMap((part, index): ReactNode[] => index ? [<B key={index}>{menu[index - 1]}</B>, part] : [part]);
const HOW: Record<string, () => ReactNode[]> = {
  chatgpt: () => [words(t('Open ChatGPT in the browser, then *.'), 'Plugins'), words(t('Press *, then *. Name it Rex Desk.'), '+', 'Add custom MCP server'), words(t('Paste the address under *. Tick * and press *.'), 'Connection', 'I understand and want to continue', 'Create as a plugin'), ALLOW()],
  claude: () => [words(t('In the browser, open *.'), 'claude.ai/customize/connectors'), words(t('Press *, then *.'), '+ Add', 'Add custom connector'), words(t('Paste the address, press *, then *.'), 'Continue', 'Add'), ALLOW()],
  codex: () => [words(t('In the ChatGPT app on your computer, open *, then *.'), 'Settings', 'MCP servers'), words(t('Press *, name it Rex Desk and choose *.'), 'Add server', 'Streamable HTTP'), words(t('Paste the address and save. Press *, then *.'), 'Restart', 'Authenticate'), ALLOW()],
  other: () => [t('Open the settings of the other app and look for a place to add a connector by its address.'), t('Paste the address there and save. Name it Rex Desk.'), ALLOW()],
};
const PICKS = (): [string, string, string][] => [
  ['claude', 'Claude', t('In the browser or on the computer. Every plan.')], ['claude-code', 'Claude Code', t('Needs a Pro plan or higher.')], ['codex', 'Codex', t('With every ChatGPT plan.')],
  ['chatgpt', 'ChatGPT', t('Today this needs a Business plan. With any ChatGPT plan you can use Codex.')], ['new', t('Another app'), t('Cursor, Mistral, Perplexity and more.')],
];

const Do = ({ steps }: { steps: ReactNode[] }) => <ol className="oai-do">{steps.map((step, index) => <li key={index}><i>{index + 1}</i><span>{step}</span></li>)}</ol>;
const Put = ({ text, code = false, main = false }: { text: string; code?: boolean; main?: boolean }) => <div className="oai-put">{code ? <code>{text}</code> : <span>{text}</span>}<button type="button" className={`ctl${main ? ' main' : ''}`} onClick={() => void copy(text)}>{ICONS.copy}{t('Copy')}</button></div>;
const Fold = ({ title, children }: { title: string; children: ReactNode }) => <details className="oai-more"><summary>{title}{ICONS.down}</summary>{children}</details>;

// Two lines, never one: the second opens a browser and cannot run behind the first in every terminal.
function ClaudeCode({ address, before }: { address: string; before: boolean }) {
  const [prompt, setPrompt] = useState(''), { busy, once } = useOnce(), add = `claude mcp add --scope user --transport http rex-desk ${address}`, login = 'claude mcp login rex-desk';
  const known = <Fold title={before ? t('It does not know rex-desk?') : t('It says rex-desk already exists?')}>{before ? <><p>{t('Paste this line first, then the one above.')}</p><Put text={add} code /></> : <p>{t('Then only the second line is needed.')}</p>}</Fold>;
  return <>
    {before ? <><p className="oai-lead">{t('You connected Claude Code before, so one line is enough. Paste it in a terminal and press Enter.')}</p><Put text={login} code main /><Do steps={[t('Your browser opens.'), ALLOW()]} /></>
      : <ol className="oai-do put"><li><i>1</i><div>{t('Paste the first line in a terminal and press Enter.')}<Put text={add} code main /></div></li><li><i>2</i><div>{t('Then the second line. Your browser opens.')}<Put text={login} code main /></div></li><li><i>3</i><span>{ALLOW()}</span></li></ol>}
    {known}
    <Fold title={t('No browser on that computer?')}><Put text={`${login} --no-browser`} code /></Fold>
    <Fold title={t('Only this computer, without connecting')}><p>{t('A Claude Code window on this computer can hand tasks to your agents with a setup text.')}</p>{prompt ? <><button type="button" className="ctl" onClick={() => void copy(prompt)}>{ICONS.copy}{t('Copy')}</button><pre className="onl-pre">{prompt}</pre></>
      : <button type="button" className="ctl" disabled={busy} onClick={() => void once(async () => setPrompt((await post<{ prompt: string }>('/setup-prompt', { target: 'claude' })).prompt))}>{t('Show the setup text')}</button>}</Fold>
  </>;
}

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

function Open({ door, wait, onStop }: { door: Door; wait: string; onStop: () => void }) {
  const left = useMinutes(door.until), { busy, once } = useOnce(), name = appName(door.app);
  return (
    <div className="oai-open"><i aria-hidden="true" /><span role="status"><b>{wait}</b><small>{left === 1 ? t`Open for 1 more minute, only for ${name}.` : t`Open for ${left} more minutes, only for ${name}.`}</small></span>
      <button type="button" className="ctl" disabled={busy} onClick={() => void once(() => change('longer', { id: door.id }, <AiTile app={door.app} name={name} size={48} />))}>{t('10 more minutes')}</button><button type="button" className="ctl" disabled={busy} onClick={onStop}>{t('Stop')}</button></div>
  );
}

function Knock({ door, ask, data, close }: { door: Door; ask: OutsideAsk; data: Outside; close: () => void }) {
  const { busy, once } = useOnce(), name = ask.from?.name || appName(door.app), known = door.known !== false && door.app !== 'other', at = door.back || '';
  const answer = (choice: 'yes' | 'no') => () => void once(async () => { tell(await press(ask, choice)); await again(); if (choice === 'no') close(); });
  const yes = <button type="button" className={`ctl${known ? ' main' : ''}`} disabled={busy} onClick={answer('yes')}>{t('Let it in')}</button>, no = <button type="button" className={`ctl${known ? '' : ' main'}`} disabled={busy} onClick={answer('no')}>{t('No')}</button>;
  const facts = (ask.facts || []).slice(1, -1).map(lineWords);
  return (
    <Box title={known ? t`${name} wants to come in` : t('An unknown app is asking')} sub={known ? t('It signed in a moment ago.') : t('It wants to come in. We do not know it.')} face={known ? <AiTile app={door.app} name={name} size={48} /> : <AiTile size={48} />} end={<Steps at={3} />} close={close} className="oai" foot={<><span />{known ? <>{no}{yes}</> : <>{yes}{no}</>}</>}>
      <Facts rows={[[t('Its address'), at ? known ? t`${at}, the real address of ${name}` : <b>{at}</b> : facts.join(' ')], ...(known ? [] : [[t('It says it is'), t`“${name}”. We cannot check that.`] as [string, ReactNode]]), [t('Where to'), data.home.name]]} />
      <Warn>{t('Let it in only if you started this yourself, in that app, a moment ago.')}</Warn>
    </Box>
  );
}

const start = () => ({ app: '', ask: null as OutsideAsk | null, no: null as Answer | null });
/** While this window is open it tells what comes in itself, so nothing pops up over it. */
export const useJoin = create<{ open: boolean }>(() => ({ open: false }));

function Join({ close: shut }: { close: () => void }) {
  const { data } = useOutside(2000), [{ app, ask, no }, set] = useState(start), [choice, setChoice] = useState<Choice | null>(null), { busy, once } = useOnce(), mine = useRef('');
  const door = data?.door || null;
  const close = () => { drop(ask); shut(); };
  useEffect(() => { useJoin.setState({ open: true }); return () => useJoin.setState({ open: false }); }, []);
  if (door) mine.current = door.id;
  if (!data) return null;
  const name = appName(door?.app || app), shown = door?.app || app, face = <AiTile app={shown === 'other' ? 'new' : shown} name={name} size={48} />, first = data.agents.filter(agent => agent.ready).slice(0, 1).map(agent => agent.id);
  const rights = choice || { agents: first, task: false }, fresh = () => { mine.current = ''; drop(ask); set(start()); };
  const stop = () => void once(async () => { tell(await outside('off', { id: door!.id })); mine.current = ''; await again(); close(); });

  if (door && door.state !== 'off') {
    if (door.state === 'asks') {
      const knock = data.waiting.find(item => item.action === 'connection.let-in' && item.from?.cn === door.id);
      if (knock?.once) return <Knock door={door} ask={knock} data={data} close={close} />;
      return <Box title={t`${name} is signing in`} face={face} end={<Steps at={3} />} close={close} className="oai"><Open door={door} wait={data.locked ? t`Answer it in Rex Desk on ${data.home.name}` : t('One moment')} onStop={stop} /></Box>;
    }
    if (door.state === 'code') return (
      <Box title={t`Type this in ${name}`} sub={t('So we know that it is really you there.')} face={face} end={<Steps at={3} />} close={close} className="oai">
        {door.code ? <p className="oai-code"><span>Rex Desk code</span> <b>{door.code}</b><button type="button" className="ctl icon" aria-label={t('Copy the code')} title={t('Copy')} onClick={() => void copy(`Rex Desk code ${door.code}`)}>{ICONS.copy}</button></p> : <p className="oai-lead">{t`The code shows only on ${data.home.name}.`}</p>}
        {door.wrong ? <p className="ctl-wrong" role="alert">{t`That was not the code. ${5 - door.wrong} tries are left.`}</p> : null}
        <p className="oai-lead"><b>{t`Type it only in your own ${name}. Never send it to anyone.`}</b></p><Open door={door} wait={t('Waiting for the code')} onStop={stop} /></Box>
    );
    const before = data.mine.some(ai => ai.app === 'claude-code');
    return (
      <Box title={door.app === 'claude-code' ? t('Paste this in a terminal') : t`Paste this address in ${name}`} sub={t('It belongs to Rex Desk. Then sign in there.')} face={face} end={<Steps at={2} />} close={close} className="oai">
        {!door.address ? <p className="oai-lead">{t`The address shows only on ${data.home.name}.`}</p> : door.app === 'claude-code' ? <ClaudeCode address={door.address} before={before} /> : <><Put text={door.address} main /><Do steps={(HOW[door.app] || HOW.other)()} />
          {door.app === 'codex' ? <Fold title={t('In a terminal instead')}><Put text={`codex mcp add rex-desk --url ${door.address}`} code /><Put text="codex mcp login rex-desk" code /></Fold> : null}</>}
        <Open door={door} wait={t`Waiting for ${name}`} onStop={stop} /></Box>
    );
  }
  const joined = mine.current && data.mine.find(ai => ai.id === mine.current);
  if (joined) {
    const tryIt = t`Ask ${joined.agents[0]?.name || t('Rex Agent')} what is open today.`;
    return <Box title={t`${joined.name} is connected`} sub={t('You find it under My AIs, with Pause and Off.')} face={<AiTile app={joined.app} name={joined.name} size={48} />} close={close} className="oai" foot={<><span /><button type="button" className="ctl main" onClick={close}>{t('Done')}</button></>}><h3>{t`Try it. Ask in ${joined.name}:`}</h3><Put text={tryIt} /></Box>;
  }
  if (mine.current) {
    const wrong = door?.why === 'five_wrong';
    return (
      <Box title={t('The door is closed')} sub={wrong ? t('There were five wrong codes.') : t('It closes by itself after 10 minutes.')} face={face} close={close} className="oai" foot={<><span />{wrong ? <button type="button" className="ctl" onClick={() => { close(); goSettings('backup'); }}>{t('Account and backup')}</button> : <button type="button" className="ctl" onClick={close}>{t('Close')}</button>}<button type="button" className="ctl main" onClick={fresh}>{t('Start again')}</button></>}>
        <p className="oai-lead">{t('Nobody came in and nothing changed. Start again and you get a new code.')}</p>{wrong ? <Warn>{t('Did you not type them yourself? Then someone else may be in your account. Sign them out first: Settings, Account and backup.')}</Warn> : null}</Box>
    );
  }
  if (no?.why === 'one_on_free') return (
    <Box title={t('Your free account has room for one AI')} sub={t`${appName(no.app)} is connected and stays connected.`} close={close} className="oai" foot={<><span /><button type="button" className="ctl" onClick={close}>{t('Not now')}</button><button type="button" className="ctl main" onClick={() => { close(); goSettings('plan'); }}>{t('See Plus')}</button></>}>
      <div className="oai-pair"><AiTile app={no.app} name={appName(no.app)} size={48} /><AiTile app="new" size={48} /></div><p className="oai-lead">{t('With Rex Desk Plus you connect as many as you like.')}</p><p className="oai-lead soft">{t`Or press Off at ${appName(no.app)} and connect another one in its place.`}</p></Box>
  );
  if (no) {
    const open = no.why === 'door_open', other = appName(no.app);
    const end = () => void once(async () => { if (tell(await outside('off', { id: no.cn }))) set({ app, ask: null, no: null }); await again(); });
    return <Box title={open ? t('Another door is open') : t('The door did not open')} sub={open ? (no.computer ? t`For ${other}, on ${no.computer}.` : t`For ${other}.`) : ''} face={face} close={close} className="oai" foot={<><span /><button type="button" className="ctl" onClick={close}>{t('Close')}</button><button type="button" className="ctl main" disabled={busy} onClick={open ? end : () => set({ app, ask: null, no: null })}>{open ? t('Close that door') : t('Try again')}</button></>}><p className="oai-lead">{open ? t('Only one can be open at a time. Close that one, or finish it first.') : noWords(no)}</p></Box>;
  }
  if (!app) return (
    <Box title={t('Which app do you use?')} sub={t('It will be able to ask your agents.')} end={<Steps at={1} />} close={close} className="oai">
      <ul>{PICKS().map(([id, title, text]) => <li key={id}><button type="button" className="oai-pick" data-app={id} onClick={() => set({ app: id === 'new' ? 'other' : id, ask: null, no: null })}><AiTile app={id} name={title} /><span><b>{title}</b><small>{text}</small></span>{ICONS.next}</button></li>)}</ul></Box>
  );
  const next = () => void once(async () => { const answer = await outside('open', { app, agents: rights.agents, rights: { ask: true, task: rights.task, project: null } }); set({ app, ask: answer.ask || null, no: answer.ask ? null : answer }); });
  const open = () => void once(async () => { const answer = await press(ask!, 'yes'); if (!answer) return; set({ app, ask: null, no: noWords(answer) ? answer : null }); await again(); });
  if (ask) return <Box title={t`Open the door for ${name}?`} sub={t`It stays open for 10 minutes, only for ${name}.`} face={face} end={<Steps at={1} />} close={close} className="oai" foot={<><span /><button type="button" className="ctl" disabled={busy} onClick={() => { drop(ask); set({ app, ask: null, no: null }); }}>{t('Back')}</button><button type="button" className="ctl main" disabled={busy} onClick={open}>{t('Yes, open')}</button></>}><AskLines ask={ask} /></Box>;
  return (
    <Box title={t`What may ${name} do?`} sub={t('You can change this any time.')} face={face} end={<Steps at={1} />} close={close} className="oai" foot={<><span>{rights.agents.length ? '' : t('Pick at least one agent.')}</span><button type="button" className="ctl" onClick={fresh}>{t('Back')}</button><button type="button" className="ctl main" disabled={busy || !rights.agents.length} onClick={next}>{t('Next')}</button></>}>
      <Rights data={data} app={name} value={rights} onChange={setChoice} face={(id, own) => <Own id={id} name={own} />} />
      {app === 'other' ? <Fold title={t('The app asks for a key, or runs on this network?')}><OldKey /></Fold> : null}</Box>
  );
}
export const openJoin = () => { if (!useJoin.getState().open) showBox(close => <Join close={() => { close(); void reload(); }} />); };
