import { useId, type CSSProperties, type ReactNode } from 'react';
import { queryClient } from '../../lib/query';
import { dateText, nameList, t } from '../../lib/i18n';
import { aiName, askWords, noWords, type Line } from '../../lib/outside-words';
import { outside, type Answer, type Outside, type OutsideAgent, type OutsideAi, type OutsideAsk } from '../../lib/outside';
import { proven } from '../../components/prove';
import { AiLogo } from '../../components/ai-logo';
import { ICONS } from '../../components/controls';
import { nav } from '../../classic/open';
import { Box, showBox } from './bits';
import { say, useOnce } from './data';
import '../../styles/outside.css';

const line = (body: ReactNode, width = 1.9) => <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{body}</svg>;
export const SIGNS = {
  off: line(<path d="M12 4v8M7 6.500a8 8 0 1 0 10 0" />), pause: line(<path d="M9 6v12M15 6v12" />, 2.4), go: line(<path d="M8 5.500v13l10.500-6.500z" />),
  in: line(<path d="M17 7 7 17M7 9v8h8" />, 2.2), out: line(<path d="M7 17 17 7M9 7h8v8" />, 2.2),
};

// Another AI is a square tile, an agent of the person a round face, everywhere. The two programs for the terminal get a dark
// tile with a prompt, so Codex is never taken for ChatGPT, or Claude Code for Claude.
const LOGO: Record<string, string> = { chatgpt: 'codex', claude: 'claude' };
export function AiTile({ app = '', name = '', size = 40 }: { app?: string; name?: string; size?: number }) {
  const code = app === 'codex' || app === 'claude-code', style = { '--s': `${size}px` } as CSSProperties;
  if (code) return <span className={`oai-tile dark ${app}`} style={style} aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="m6 8 4.500 4L6 16M13 16.500h5.500" /></svg></span>;
  if (LOGO[app]) return <span className="oai-tile" style={style} aria-hidden="true"><AiLogo id={LOGO[app]} size={Math.round(size * .58)} /></span>;
  if (app === 'gemini') return <span className="oai-tile gemini" style={style} aria-hidden="true"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2c1 6 4 9 10 10-6 1-9 4-10 10-1-6-4-9-10-10 6-1 9-4 10-10z" /></svg></span>;
  return <span className="oai-tile no" style={style} aria-hidden="true"><b>{app === 'new' ? '+' : name ? [...name][0].toUpperCase() : '?'}</b></span>;
}

// The names our server gives to the apps it knows. A name an app gave itself has no address of ours behind it.
const APPS: Record<string, string> = { ChatGPT: 'chatgpt', Claude: 'claude', Codex: 'codex', 'Claude Code': 'claude-code' };
export const AskTile = ({ ask, size }: { ask?: OutsideAsk; size?: number }) => <AiTile name={ask?.from?.name} app={ask?.from?.cn ? APPS[ask.from.name] : ''} size={size} />;

export const Warn = ({ children }: { children: ReactNode }) => <div className="oai-warn">{ICONS.warn}<span>{children}</span></div>;
export const Facts = ({ rows }: { rows: [string, ReactNode][] }) => <dl className="oai-facts">{rows.map(([name, text]) => <div key={name}><dt>{name}</dt><dd>{text}</dd></div>)}</dl>;
export const Note = ({ title, text, warn = false, alert = false, children = null }: { title: string; text?: ReactNode; warn?: boolean; alert?: boolean; children?: ReactNode }) => (
  <div className={`oai-note${warn ? ' warn' : ''}`} role={alert ? 'alert' : undefined}>{warn ? ICONS.warn : null}<div><b>{title}</b>{text ? <small>{text}</small> : null}</div>{children}</div>
);

export const clock = (at: string) => dateText(new Date(at), { hour: '2-digit', minute: '2-digit' });
/** The time alone would read as today. */
export const dayClock = (at: string) => new Date(at).toDateString() === new Date().toDateString() ? clock(at) : dateText(new Date(at), { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
export const money = (usd: number) => Number.isInteger(usd) ? String(usd) : usd.toFixed(2);
export const percent = (share: number) => Math.round(share * 100);
export const limitOut = (data: Outside) => Boolean(data.limit && data.limit.share >= 1);

export const again = () => Promise.all([['outside'], ['state']].map(queryKey => queryClient.invalidateQueries({ queryKey })));
export const openAi = (id: string) => nav.open?.('net', id);
export const goSettings = (tab: string) => nav.open?.('settings', tab);
/** A no of the server becomes the line at the top of the app. True when it went through. */
export function tell(answer: Answer | null) { const no = answer ? noWords(answer) : ''; if (no) say(no, true); return Boolean(answer) && !no; }
export const press = (ask: OutsideAsk, choice: string) => proven(() => outside('press', { id: ask.id, once: ask.once, choice }), askWords(ask).title);
/** The person left without an answer: that is a no, so nothing of it stays open. */
export const drop = (ask: OutsideAsk | null | undefined) => { if (ask?.once) void outside('press', { id: ask.id, once: ask.once, choice: 'no' }).catch(() => {}); };
export const Lines = ({ lines }: { lines: Line[] }) => <ul className="oai-ticks">{lines.map(({ text, sign }) => <li key={text} className={sign}>{sign === 'warn' ? ICONS.warn : sign ? null : ICONS.tick}<span>{text}</span></li>)}</ul>;

function AskBox({ ask, face, close }: { ask: OutsideAsk; face: ReactNode; close: () => void }) {
  const words = askWords(ask), { busy, once } = useOnce();
  const no = () => { drop(ask); close(); };
  const yes = () => void once(async () => { const answer = await press(ask, 'yes'); if (!answer) return; tell(answer); close(); await again(); });
  // The one that stands out is the last, also when that is the no.
  const keys: [string, () => void][] = [[t('No'), no], [words.yes, yes]]; if (words.safe) keys.reverse();
  return <Box title={words.title} face={face} close={no} className="oai" foot={keys.map(([label, act], index) => <button key={label} type="button" className={index ? 'ctl main' : 'ctl'} disabled={busy} onClick={act}>{label}</button>)}><Lines lines={words.lines} /></Box>;
}

/** Does it, or shows what it means first when it lets another AI do more. */
export async function change(what: string, data: unknown, face: ReactNode = null) {
  const answer = await proven(() => outside(what, data), t('This changes what other AIs may do.'));
  if (answer?.ask) { const { ask } = answer; showBox(close => <AskBox ask={ask} face={face} close={close} />); return false; }
  const ok = tell(answer); await again(); return ok;
}

export function OffBox({ ai, home, finished, close }: { ai: OutsideAi; home: string; finished: boolean; close: () => void }) {
  const { busy, once } = useOnce(), act = (what: 'off' | 'pause') => () => void once(async () => { if (await change(what, { id: ai.id }) && what === 'off') nav.open?.('net'); close(); });
  // A program on this computer takes the new address by itself, the others keep the old entry until somebody removes it.
  const stays = ai.app === 'claude-code' || ai.app === 'codex' ? [] : [[t('Over there'), t`${ai.name} still shows Rex Desk in its list, but it no longer works. Remove it there too.`] as [string, ReactNode]];
  return (
    <Box title={t`Turn ${ai.name} off for good?`} sub={t('To come back, it has to be connected again.')} face={<AiTile app={ai.app} name={ai.name} size={48} />} close={close} className="oai"
      foot={<><span>{ai.state === 'live' ? t('Only a break? Take Pause.') : ''}</span>{ai.state === 'live' ? <button type="button" className="ctl" disabled={busy} onClick={act('pause')}>{t('Pause')}</button> : null}<button type="button" className="ctl main danger" disabled={busy} onClick={act('off')}>{t('Turn off')}</button></>}>
      <Facts rows={[[t('Right away'), t`It can no longer come in to ${home}.`], [t('What runs'), t('Its open questions and tasks stop, also a task you said yes to.')], ...(finished ? [[t('What is done'), t('Work of a task that you have not taken in yet is thrown away.')] as [string, ReactNode]] : []), ...stays, [t('What stays'), t('The list of what came in and went out.')]]} />
    </Box>
  );
}

// Which AI answers. A kind that cannot be locked for an outside talk yet needs another one to answer for it.
const ANSWERS = ['claude', 'codex', 'openrouter'];
function NotReady({ agent }: { agent: OutsideAgent }) {
  const { busy, once } = useOnce(), id = useId(), codex = agent.why === 'codex-sign-in';
  const send = (what: string, data: unknown, after = '') => () => void once(async () => { if (await change(what, data) && after) say(after); });
  return (
    <div className="oai-not"><p id={id}>{codex ? t`${agent.name} runs on Codex. Sign in to Codex once more, so questions from other AIs never touch your own settings.` : t`${agent.name} runs on ${aiName(agent.why)}, which cannot answer other AIs yet. Another AI of yours can answer for it:`}</p>
      <div aria-describedby={id}>{codex ? <button type="button" className="ctl" disabled={busy} onClick={send('codex-sign-in', {}, t('Finish signing in in the browser, then come back.'))}>{t('Sign in to Codex')}</button>
        : ANSWERS.map(ai => <button key={ai} type="button" className="ctl" disabled={busy} onClick={send('answers', { agent: agent.id, ai })}>{aiName(ai)}</button>)}</div></div>
  );
}

export function May({ task, label, busy = false, onChange }: { task: boolean; label: string; busy?: boolean; onChange: (task: boolean) => void }) {
  const name = useId(), may: [boolean, string, string][] = [[false, t('Ask questions'), t('Your agents answer. Nothing on your desk changes.')], [true, t('Also hand in tasks'), t('You say yes to each one before it starts.')]];
  return <div className="oai-may" role="radiogroup" aria-label={label}>{may.map(([on, title, text]) => <label key={title}><input type="radio" name={name} checked={task === on} disabled={busy} onChange={() => onChange(on)} /><i /><span><b>{title}</b><small>{text}</small></span></label>)}</div>;
}

/** Said where a task is allowed: not every agent that can answer can also take one. */
export function NoTasks({ data, ids, task }: { data: Outside; ids: string[]; task: boolean }) {
  const names = task ? data.agents.filter(agent => agent.tasks === false && ids.includes(agent.id)).map(agent => agent.name) : [];
  return names.length ? <p className="oai-foot">{t`Only questions for ${nameList(names)}. A task needs an agent with a project here, run by Claude or OpenRouter.`}</p> : null;
}

export type Choice = { agents: string[]; task: boolean };
export function Rights({ data, app, value, onChange, face }: { data: Outside; app: string; value: Choice; onChange: (value: Choice) => void; face: (id: string, name: string) => ReactNode }) {
  const ready = data.agents.filter(agent => agent.ready), not = data.agents.filter(agent => !agent.ready), who = useId();
  const pick = (id: string) => onChange({ ...value, agents: value.agents.includes(id) ? value.agents.filter(each => each !== id) : [...value.agents, id] });
  return <>
    <h3 id={who}>{t('Who it can ask')}</h3>
    <div className="oai-who" role="group" aria-labelledby={who}>{ready.map(agent => <label key={agent.id}><input type="checkbox" checked={value.agents.includes(agent.id)} onChange={() => pick(agent.id)} />{face(agent.id, agent.name)}<span>{agent.name}</span><i>{ICONS.tick}</i></label>)}</div>
    {not.length ? <details className="oai-more"><summary>{not.length === 1 ? t('1 more agent cannot answer yet') : t`${not.length} more agents cannot answer yet`}{ICONS.down}</summary>{not.map(agent => <NotReady key={agent.id} agent={agent} />)}</details> : null}
    <h3>{t`What ${app} can do`}</h3>
    <May task={value.task} label={t`What ${app} can do`} onChange={task => onChange({ ...value, task })} /><NoTasks data={data} ids={value.agents} task={value.task} />
  </>;
}

