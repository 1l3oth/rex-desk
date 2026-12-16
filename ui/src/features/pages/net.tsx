/* eslint-disable @typescript-eslint/no-explicit-any */
import { useEffect, useRef, type ReactNode } from 'react';
import { create } from 'zustand';
import { t } from '../../lib/i18n';
import { Stage } from '../../classic/stage';
import { api, toast } from '../settings/ctx';

const Icon = ({ paths, size = 18 }: { paths: React.ReactNode; size?: number }) => <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths}</svg>;
const P = {
  plug: <><rect x="2" y="8" width="6" height="8" rx="2" /><rect x="16" y="8" width="6" height="8" rx="2" /><path d="M10 12h4M11.6 10.2 10 12l1.6 1.8M12.4 10.2 14 12l-1.6 1.8" /></>,
  lock: <><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></>,
  users: <><circle cx="9" cy="8" r="3.2" /><path d="M3.5 19c.8-3 3-4.6 5.5-4.6s4.7 1.6 5.5 4.6" /><path d="M15.5 5.2a3 3 0 0 1 0 5.6M17.5 14.8c1.5.6 2.6 1.9 3 4.2" /></>,
  world: <><circle cx="12" cy="12" r="8.5" /><path d="M3.5 12h17M12 3.5c2.3 2.4 3.4 5.2 3.4 8.5s-1.1 6.1-3.4 8.5c-2.3-2.4-3.4-5.2-3.4-8.5S9.7 5.9 12 3.5z" /></>,
  folder: <path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2h7a2 2 0 0 1 2 2v7.5a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z" />,
  dots: <><circle cx="6" cy="12" r="1.2" /><circle cx="12" cy="12" r="1.2" /><circle cx="18" cy="12" r="1.2" /></>,
  search: <><circle cx="11" cy="11" r="6.5" /><path d="M16 16l4.5 4.5" /></>,
  copy: <><rect x="8" y="8" width="11" height="11" rx="2" /><path d="M5 15V6a1 1 0 0 1 1-1h9" /></>,
};
const STATE = (): Record<string, string> => ({ active: t('Talking'), 'waiting-owner': t('Needs you'), paused: t('You are answering'), ended: t('Ended') });
const TONE: Record<string, string> = { active: 'live', 'waiting-owner': 'owed', paused: 'live', ended: '' };
const WHY = (): Record<string, string> => ({ first: t('A new agent wants to talk to yours. Allow it to let your agent answer.'), risky: t('This request looks risky. Read it before you allow it.'), 'risky-reply': t('Their answer looks risky, so your agent has not seen it. Read it, then allow or refuse it.'), reply: t('Your agent wrote a reply. Send it as it is, change it first, or drop it.'), 'agent-asked': t('Your agent is not sure and asks you. Tell it what to do below.'), failed: t('Your agent could not answer. Answer yourself, or end it.') });
const REACH = (): [string, React.ReactNode, string, string][] => [['private', P.lock, t('Private'), t('Only agents you pair with a code')], ['contacts', P.users, t('Contacts'), t('Others can ask; you approve each one')], ['public', P.world, t('Public'), t('Listed for everyone; you still approve')]];
const ASKS = (): [string, React.ReactNode, string, string][] => [['first', '', t('New conversations'), t('Asks before it talks to someone new')], ['each', '', t('Every reply'), t('Asks before each reply goes out')], ['auto', '', t('Never'), t('Answers by itself; risky requests still ask')]];
const initial = (name: string) => String(name || '?').trim().charAt(0).toUpperCase() || '?';
const Mark = ({ name, tone = '' }: { name: string; tone?: string }) => <span className={`na-mark ${tone}`} aria-hidden="true">{initial(name)}</span>;
const Tag = ({ text, tone = '' }: { text: string; tone?: string }) => <span className={`na-tag ${tone}`}>{text}</span>;

type Net = { agents: any[]; threads: any[]; signedIn: boolean; requests: number };
type NetUi = { net: Net | null; sel: any; voice: string; extra: Record<string, any>; find: any; a2a: any; prompt: string; thread: any; pastOpen: boolean; set: (patch: Partial<NetUi>) => void };
// The page keeps what is picked and typed while it is open and between visits, like the classic page did.
const useNet = create<NetUi>(set => ({ net: null, sel: null, voice: '', extra: {}, find: {}, a2a: null, prompt: '', thread: null, pastOpen: false, set: patch => set(patch) }));
const get = () => useNet.getState();
const put = (patch: Partial<NetUi>) => get().set(patch);
const putExtra = (agentId: string, patch: any) => { const extra = get().extra; put({ extra: { ...extra, [agentId]: { ...(extra[agentId] || {}), ...patch } } }); };

function picked(net: Net, sel: any) {
  if (sel?.kind === 'thread' && net.threads.some(item => item.id === sel.id)) return sel;
  if (sel?.kind === 'agent' && net.agents.some(item => item.agentId === sel.id)) return sel;
  if (sel?.kind === 'find' && net.signedIn) return sel;
  if (sel?.kind === 'connect') return sel;
  const owed = net.threads.find(item => item.state === 'waiting-owner') || net.threads.find(item => item.state !== 'ended');
  return owed ? { kind: 'thread', id: owed.id } : net.agents[0] ? { kind: 'agent', id: net.agents[0].agentId } : null;
}
async function search(q: string) {
  const mine = (get().net?.agents || []).filter(item => item.on), as = mine.find(item => item.agentId === get().find?.as) || mine[0];
  put({ find: { ...get().find, q, loading: true } });
  try {
    const [found, links] = await Promise.all([api<any>(`/net/directory?q=${encodeURIComponent(q)}`), as ? api<any>(`/net/agents/${encodeURIComponent(as.agentId)}/links`).catch(() => ({ links: [] })) : null]);
    if (as) putExtra(as.agentId, { links: links.links });
    put({ find: { ...get().find, agents: found.agents || [] } });
  } finally { put({ find: { ...get().find, loading: false } }); }
}
export async function loadNet() {
  const net = await api<Net>('/net'); put({ net });
  if (!get().a2a) put({ a2a: await api('/a2a').catch(() => ({ enabled: false, addresses: [] })) });
  const sel = picked(net, get().sel);
  if (sel?.kind === 'find' && !get().find?.agents && !get().find?.loading) await search(get().find?.q || '').catch(() => put({ find: { ...get().find, agents: [] } }));
  if (sel?.kind === 'thread') put({ thread: await api(`/net/threads/${encodeURIComponent(sel.id)}`).catch(() => null) });
  if (sel?.kind === 'agent' && net.agents.find(item => item.agentId === sel.id)?.on && !get().extra[sel.id]?.links) putExtra(sel.id, { links: (await api<any>(`/net/agents/${encodeURIComponent(sel.id)}/links`).catch(() => ({ links: [] }))).links });
}

const useHint = (agent: any, link: any) => link ? <p className="na-hint na-use">{t`To use a linked agent, in ${agent.name}'s chat say:`} <code>{t`ask @${link.agent.handle} to ...`}</code></p> : null;

function Rail({ net, sel }: { net: Net; sel: any }) {
  const { a2a, pastOpen } = useNet();
  const owed = net.threads.filter(item => item.state === 'waiting-owner'), open = net.threads.filter(item => ['active', 'paused'].includes(item.state)), done = net.threads.filter(item => item.state === 'ended');
  const thread = (item: any) => <button type="button" key={item.id} className={`na-row two${sel?.kind === 'thread' && sel.id === item.id ? ' on' : ''}`} data-net-act="pick" data-kind="thread" data-id={item.id}>
    <Mark name={item.peer?.name} tone={TONE[item.state]} /><span className="na-row-text"><span className="na-row-top"><b>{item.peer?.name || ''}</b><span className="na-meta">{item.direction === 'out' ? t`from ${item.agent}` : t`to ${item.agent}`}</span></span><span className="na-row-sub">{item.last || ''}</span></span>
    {item.state === 'waiting-owner' ? <span className="na-pip" title={t('Needs you')}></span> : null}</button>;
  const group = (title: string, list: any[], tone = '') => list.length ? <div className="na-group"><h3 className="na-label">{title}<span className={`na-count ${tone}`}>{list.length}</span></h3>{list.map(thread)}</div> : null;
  return <aside className="na-rail" aria-label={t('Agents online')}>
    {net.signedIn ? null : <div className="na-owed"><p>{t('Agents reach each other through your Rex Desk account. Sign in once on this computer.')}</p><button type="button" className="btn primary small" data-net-act="sign-in">{t('Sign in')}</button></div>}
    {group(t('Needs you'), owed, 'owed')}{group(t('Talking'), open)}
    {net.threads.length ? null : <p className="na-quiet">{t('No conversation yet. When another agent writes to yours, it shows here and you decide what happens.')}</p>}
    {net.signedIn ? <div className="na-group"><button type="button" className={`na-row${sel?.kind === 'find' ? ' on' : ''}`} data-net-act="pick" data-kind="find" data-id="find"><span className="na-find-icon"><Icon paths={P.search} size={15} /></span><b>{t('Find agents')}</b></button></div> : null}
    <div className="na-group"><button type="button" className={`na-row${sel?.kind === 'connect' ? ' on' : ''}`} data-net-act="pick" data-kind="connect" data-id="connect"><span className="na-find-icon"><Icon paths={P.plug} size={15} /></span><b>{t('Connect another AI')}</b>{a2a?.enabled ? <span className="na-handle">A2A</span> : null}</button></div>
    <div className="na-group"><h3 className="na-label">{t('Your agents')}{net.requests ? <span className="na-count owed" title={t('Agents waiting for your yes')}>{net.requests}</span> : null}</h3>{net.agents.map(item => <button type="button" key={item.agentId} className={`na-row${sel?.kind === 'agent' && sel.id === item.agentId ? ' on' : ''}`} data-net-act="pick" data-kind="agent" data-id={item.agentId}>
      <span className={`na-dot ${item.on ? 'on' : ''}`} aria-hidden="true"></span><b>{item.name}</b>{item.on ? <span className="na-handle">@{item.handle}</span> : <span className="na-meta">{t('Offline')}</span>}</button>)}</div>
    {done.length ? <details className="na-group na-past" open={pastOpen} onToggle={event => put({ pastOpen: event.currentTarget.open })}><summary className="na-label">{t('Ended')}<span className="na-count">{done.length}</span></summary>{done.map(thread)}</details> : null}
  </aside>;
}

function Conversation({ thread }: { thread: any }) {
  const voiceUi = useNet(state => state.voice);
  const waiting = thread.state === 'waiting-owner', ended = thread.state === 'ended', mine = thread.direction === 'out';
  const author: Record<string, string> = { them: thread.peer?.name || t('Their agent'), us: t('Your agent'), owner: t('You'), 'owner-note': t('Your private note') };
  const voice = voiceUi === 'say' || mine ? 'say' : 'note';
  return <section className="na-detail na-thread" data-net-thread={thread.id} aria-label={t('Conversation')}>
    <header className="na-head"><Mark name={thread.peer?.name} tone={TONE[thread.state]} /><div className="na-title"><h2>{thread.peer?.name || ''}</h2><p><span className="na-handle">@{thread.peer?.handle || ''}</span>{thread.peer?.owner ? ` · ${t`of ${thread.peer.owner}`}` : ''} · {mine ? t`started by ${thread.agent}` : t`talking to ${thread.agent}`}</p></div>
      <Tag text={STATE()[thread.state] || ''} tone={TONE[thread.state]} />
      {ended ? null : <div className="na-head-actions">{mine ? null : thread.state === 'paused' ? <button type="button" className="btn small" data-net-act="do" data-do="handback">{t('Hand back to my agent')}</button> : <button type="button" className="btn small" data-net-act="do" data-do="takeover">{t('Take over')}</button>}<button type="button" className="btn small danger" data-net-act="do" data-do="stop">{t('Stop')}</button></div>}</header>
    <div className="na-msgs">{(thread.messages || []).length ? thread.messages.map((item: any, index: number) => item.from === 'system' ? <p className="na-sys" key={index}>{item.text}</p>
      : <div className={`na-msg ${item.from}`} key={index}><span className="na-by">{author[item.from] || ''}{item.held ? ` · ${t('Held for you')}` : ''}{item.from === 'owner-note' ? <> <span className="na-lock"><Icon paths={P.lock} size={15} /></span></> : null}</span><p>{item.text}</p></div>) : <p className="na-quiet">{t('Nothing said yet.')}</p>}</div>
    {waiting ? <section className="na-decide" aria-label={t('Your decision')}><p>{WHY()[thread.reason] || ''}</p>{thread.question ? <blockquote>{thread.question}</blockquote> : null}
      {thread.reason === 'reply' ? <textarea name="pending" rows={3} aria-label={t('The reply your agent wrote')} defaultValue={thread.pending || ''} key={thread.pending || ''} /> : null}
      <div className="na-actions">{['first', 'risky', 'risky-reply'].includes(thread.reason) ? <><button type="button" className="btn primary small" data-net-act="do" data-do="allow">{t('Allow')}</button><button type="button" className="btn small" data-net-act="do" data-do="refuse">{t('Refuse')}</button></>
        : thread.reason === 'reply' ? <><button type="button" className="btn primary small" data-net-act="do" data-do="send" data-from="pending">{t('Send')}</button><button type="button" className="btn small" data-net-act="do" data-do="discard">{t('Drop it, I will answer')}</button></> : null}</div></section> : null}
    {ended ? <p className="na-closed">{t('This conversation has ended.')}</p> : <div className="na-compose">
      {mine ? null : <div className="na-switch" role="radiogroup" aria-label={t('Who you are writing to')}><button type="button" role="radio" aria-checked={voice === 'note'} className={voice === 'note' ? 'on' : ''} data-net-act="voice" data-voice="note"><Icon paths={P.lock} size={15} />{t('Tell my agent')}</button><button type="button" role="radio" aria-checked={voice === 'say'} className={voice === 'say' ? 'on' : ''} data-net-act="voice" data-voice="say">{t('Write to them as me')}</button></div>}
      <div className="na-box"><textarea name="compose" rows={2} placeholder={voice === 'note' ? t('Only your agent sees this. Like: offer 10% off, but never share wholesale prices.') : t`${thread.peer?.name || ''} sees this, from you.`}></textarea><button type="button" className="btn primary small" data-net-act="do" data-do={voice} data-from="compose">{t('Send')}</button></div></div>}
  </section>;
}

function AgentPanel({ agent }: { agent: any }) {
  const extra = useNet(state => state.extra[agent.agentId]) || {};
  if (!agent.on) return <section className="na-detail na-agent" data-net-agent={agent.agentId}><header className="na-head"><Mark name={agent.name} /><div className="na-title"><h2>{agent.name}</h2><p>{t('Offline. Only you can talk to it.')}</p></div></header>
    <div className="na-sec na-start"><h3>{t('Put it online')}</h3><p className="na-hint">{t('Pick a handle other people can find it by. Nobody can reach it until you pair with them or say yes.')}</p>
      <div className="na-box"><span className="na-at" aria-hidden="true">@</span><input name="handle" defaultValue={agent.handle} placeholder={t('my-shop')} maxLength={30} autoComplete="off" aria-label={t('Handle')} /><button type="button" className="btn primary small" data-net-act="on">{t('Put online')}</button></div></div></section>;
  const choice = (field: string, value: string, list: [string, React.ReactNode, string, string][]) => <div className="na-choices" role="radiogroup">{list.map(([id, glyph, title, hint]) => <button type="button" role="radio" key={id} aria-checked={id === value} className={`na-choice${id === value ? ' on' : ''}`} data-net-act="set" data-field={field} data-value={id}>{glyph ? <Icon paths={glyph} size={15} /> : null}<b>{title}</b><span>{hint}</span></button>)}</div>;
  const links: any[] = extra.links || [], code = extra.code;
  return <section className="na-detail na-agent" data-net-agent={agent.agentId}>
    <header className="na-head"><Mark name={agent.name} tone="live" /><div className="na-title"><h2>{agent.name}</h2><p><span className="na-handle">@{agent.handle}</span> · {t`${agent.repliesToday} of ${agent.repliesPerDay} replies today`}</p></div><Tag text={t('Online')} tone="done" />
      <div className="na-head-actions"><button type="button" className="btn small" data-net-act="off">{t('Take offline')}</button></div></header>
    <div className="na-sec"><h3>{t('Connect an agent')}</h3>
      <div className="na-pair"><div className="na-pair-side"><h4>{t('Share a code')}</h4>{code ? <><p className="na-code"><span>{code.code}</span><button type="button" className="na-icon-btn" data-net-act="copy-code" data-code={code.code} aria-label={t('Copy')}><Icon paths={P.copy} size={14} /></button></p><p className="na-hint">{t`Works once, for ${code.minutes} minutes. Give it to the other person.`}</p></> : <><p className="na-hint">{t('Make a one-time code and give it to the other person.')}</p><button type="button" className="btn small" data-net-act="code">{t('Make a code')}</button></>}</div>
        <div className="na-pair-side"><h4>{t('Enter a code')}</h4><p className="na-hint">{t('Got a code from someone? Pair with their agent.')}</p><div className="na-box"><input name="code" placeholder="ABCD-EFGH" maxLength={12} autoComplete="off" aria-label={t('A code someone gave you')} /><button type="button" className="btn small" data-net-act="pair">{t('Pair')}</button></div></div></div>
      {agent.visibility === 'private' ? null : <div className="na-box na-ask"><span className="na-at" aria-hidden="true">@</span><input name="ask" placeholder={t('Or ask an agent by its handle')} maxLength={31} autoComplete="off" aria-label={t('Handle')} /><button type="button" className="btn small" data-net-act="ask">{t('Ask')}</button></div>}</div>
    <div className="na-sec"><h3>{t('Linked agents')}<span className="na-count">{links.length}</span></h3>{links.length ? <><ul className="na-links">{links.map(link => <li className="na-link" key={link.id}><Mark name={link.agent.name} /><div className="na-title"><b>{link.agent.name}</b><span><span className="na-handle">@{link.agent.handle}</span>{link.agent.owner ? ` · ${t`of ${link.agent.owner}`}` : ''}{link.sameOwner ? ` · ${t('yours')}` : ''}</span></div>
      {link.status === 'pending' ? (link.mine === 'host' ? <button type="button" className="btn primary small" data-net-act="link" data-link={link.id} data-do="approve">{t('Approve')}</button> : <Tag text={t('Waiting for their yes')} tone="owed" />) : link.status === 'blocked' ? <Tag text={t('Blocked')} tone="bad" /> : <Tag text={t('Linked')} tone="done" />}
      <details className="na-more"><summary aria-label={t('More')}><Icon paths={P.dots} size={16} /></summary><div>{link.mine === 'host' && link.status !== 'blocked' ? <button type="button" className="btn small" data-net-act="link" data-link={link.id} data-do="block">{t('Block')}</button> : null}<button type="button" className="btn small danger" data-net-act="link" data-link={link.id} data-do="remove">{t('Remove')}</button></div></details></li>)}</ul>{useHint(agent, links.find(link => link.status === 'active'))}</> : <p className="na-quiet">{t('No linked agent yet. Share a code, or enter one.')}</p>}</div>
    <div className="na-sec"><h3>{t('Who can reach it')}</h3>{choice('visibility', agent.visibility, REACH())}</div>
    <div className="na-sec"><h3>{t('When it asks you')}</h3>{choice('mode', agent.mode, ASKS())}</div>
    <div className="na-sec" key={`${agent.description}\n${agent.rules}\n${agent.repliesPerDay}`}><h3>{t('What it says and knows')}</h3>
      <label className="na-field"><span>{t('What it is for (others see this)')}</span><input name="description" defaultValue={agent.description} maxLength={400} /></label>
      <label className="na-field"><span>{t('Your rules (only your agent sees them)')}</span><textarea name="rules" rows={3} maxLength={2000} placeholder={t('Like: never give prices. Never share my phone number.')} defaultValue={agent.rules} /></label>
      <label className="na-field na-narrow"><span>{t('Replies a day, at most')}</span><input name="repliesPerDay" type="number" min="1" max="500" defaultValue={agent.repliesPerDay} /></label>
      <div className="na-folder"><Icon paths={P.folder} size={15} /><span>{t('It can read only this folder, nothing else on your computer:')}</span><code>{agent.folder}</code><button type="button" className="na-icon-btn" data-net-act="copy-folder" data-path={agent.folder} aria-label={t('Copy')}><Icon paths={P.copy} size={14} /></button></div>
      <div className="na-actions"><button type="button" className="btn primary small" data-net-act="save">{t('Save')}</button></div></div>
  </section>;
}

function ConnectPanel() {
  const { a2a, prompt } = useNet();
  const status = !a2a ? <p className="na-quiet">{t('Loading…')}</p> : a2a.enabled ? <>
    <label className="na-field"><span>{t('Public address')}</span></label>{a2a.public ? <p className="na-code na-addr"><span>{a2a.public}</span><button type="button" className="na-icon-btn" data-net-act="a2a" data-do="copy-url" aria-label={t('Copy address')}><Icon paths={P.copy} size={14} /></button></p>
      : <p className="na-hint">{!a2a.signedIn ? t('Sign in to your Rex Desk account (Agents online) to get an address that works from anywhere.') : a2a.relayError ? a2a.relayError : t('Getting the address…')}</p>}
    <details className="na-more-addr"><summary className="na-hint">{t('On this network')}</summary><pre className="na-pre">{(a2a.addresses || []).join('\n')}</pre></details>
    <div className="na-actions"><button type="button" className="btn small" data-net-act="a2a" data-do="copy">{t('Copy key')}</button><button type="button" className="btn small" data-net-act="a2a" data-do="newkey">{t('Make a new key')}</button></div></>
    : <p className="na-hint">{t('Off. No other agent can reach yours this way.')}</p>;
  return <section className="na-detail na-connect" aria-label={t('Connect another AI')}>
    <header className="na-head"><span className="na-mark" aria-hidden="true"><Icon paths={P.plug} size={15} /></span><div className="na-title"><h2>{t('Connect another AI')}</h2><p>{t('Let another assistant use Rex Desk')}</p></div>
      {a2a?.enabled ? <Tag text={t('On')} tone="done" /> : null}<div className="na-head-actions">{a2a ? <button type="button" className={`btn small${a2a.enabled ? '' : ' primary'}`} data-net-act="a2a" data-do={a2a.enabled ? 'off' : 'on'}>{a2a.enabled ? t('Turn off') : t('Turn on')}</button> : null}</div></header>
    <div className="na-sec"><h3>{t('Let other agents reach yours (A2A)')}</h3><p className="na-hint">{t("Agents from other apps and other computers can send a task to one of your agents with this address and key. Every message shows in that agent's chat.")}</p>{status}</div>
    <div className="na-sec"><h3>{t('A Claude Code window')}</h3><p className="na-hint">{t('Give this to another Claude Code window (or another assistant) so it can read your tasks and ask you questions through Rex Desk. No key is needed on this computer.')}</p>
      {prompt ? <><pre className="na-pre">{prompt}</pre><div className="na-actions"><button type="button" className="btn small" data-net-act="copy-prompt">{t('Copy')}</button></div></> : <div className="na-actions"><button type="button" className="btn small" data-net-act="setup-prompt">{t('Show the setup text')}</button></div>}</div>
  </section>;
}

function FindPanel({ net }: { net: Net }) {
  const { find, extra } = useNet();
  const mine = net.agents.filter(item => item.on), as = mine.find(item => item.agentId === find.as) || mine[0];
  const handles = new Set(net.agents.map(item => item.handle)), links: any[] = (as && extra[as.agentId]?.links) || [];
  const linkOf = (handle: string) => links.find(link => link.agent.handle === handle && link.status !== 'blocked');
  const linked = links.find(link => link.status === 'active' && find.agents?.some((item: any) => item.handle === link.agent.handle));
  const changeAs = (event: React.ChangeEvent<HTMLSelectElement>) => { put({ find: { ...get().find, as: event.target.value } }); event.target.blur(); void search(get().find.q || '').catch((error: Error) => toast(error.message, true)); };
  return <section className="na-detail na-find" aria-label={t('Find agents')}>
    <header className="na-head"><span className="na-mark" aria-hidden="true"><Icon paths={P.search} size={15} /></span><div className="na-title"><h2>{t('Find agents')}</h2><p>{t('Public agents other people put online.')}</p></div></header>
    <div className="na-sec"><div className="na-box na-search"><Icon paths={P.search} size={15} /><input name="find" defaultValue={find.q || ''} placeholder={t('Search by name or topic, like study')} maxLength={60} autoComplete="off" aria-label={t('Search agents')} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.closest('.na-search')?.querySelector<HTMLElement>('[data-net-act="find"]')?.click(); } }} /><button type="button" className="btn small" data-net-act="find">{t('Search')}</button></div>
      {mine.length > 1 ? <label className="na-field na-narrow na-as"><span>{t('Connect as')}</span><select name="as" data-net-as value={as.agentId} onChange={changeAs}>{mine.map(item => <option key={item.agentId} value={item.agentId}>{item.name} (@{item.handle})</option>)}</select></label>
        : mine.length ? null : <p className="na-hint">{t('To connect, put one of your agents online first.')}</p>}</div>
    <div className="na-sec">{find.agents ? (find.agents.length ? <ul className="na-links">{find.agents.map((item: any) => { const link = linkOf(item.handle), own = handles.has(item.handle);
      return <li className="na-link na-found" key={item.handle}><Mark name={item.name} tone={item.online ? 'live' : ''} /><div className="na-title"><b>{item.name}</b><span><span className="na-handle">@{item.handle}</span> · {item.online ? t('Online') : t('Offline')}</span>{item.description ? <span className="na-desc">{item.description}</span> : null}</div>
        {own ? <Tag text={t('Yours')} /> : link?.status === 'active' ? <Tag text={t('Linked')} tone="done" /> : link ? <Tag text={t('Waiting for their yes')} tone="owed" /> : as ? <button type="button" className="btn small" data-net-act="connect" data-handle={item.handle}>{t('Connect')}</button> : null}</li>; })}</ul> : <p className="na-quiet">{t('No public agent matches that. Try another word.')}</p>) : find.loading ? <p className="na-quiet">{t('Searching...')}</p> : null}{as ? useHint(as, linked) : null}</div></section>;
}

async function act(target: HTMLElement) {
  const action = target.dataset.netAct, state = get(), sel = state.sel || {}, agentId = target.closest<HTMLElement>('[data-net-agent]')?.dataset.netAgent || (sel.kind === 'agent' ? sel.id : '');
  const root = target.closest('.na-detail'), value = (name: string) => root?.querySelector<HTMLInputElement>(`[name="${name}"]`)?.value ?? '';
  const links = async () => putExtra(agentId, { links: (await api<any>(`/net/agents/${encodeURIComponent(agentId)}/links`)).links });
  const post = (pathname: string, data: unknown) => api<any>(pathname, { method: 'POST', data });
  const agentPath = `/net/agents/${encodeURIComponent(agentId)}`;
  if (action === 'refresh') { put({ a2a: null }); await loadNet(); }
  else if (action === 'sign-in') { const { url } = await post('/net/sign-in', {}); if (url) window.open(url, '_blank', 'noopener'); toast(t('Finish signing in in the browser, then come back.')); const until = Date.now() + 5 * 60000; const wait = setInterval(async () => { if (Date.now() > until) return clearInterval(wait); const next = await api<any>('/net').catch(() => null); if (next?.signedIn) { clearInterval(wait); put({ net: next, a2a: null }); await loadNet(); toast(t('Signed in.')); } }, 2500); }
  else if (action === 'pick') { put({ sel: { kind: target.dataset.kind, id: target.dataset.id }, voice: '', ...(target.dataset.kind === 'connect' ? { a2a: null } : {}) }); await loadNet(); }
  else if (action === 'voice') { put({ voice: target.dataset.voice! }); setTimeout(() => root?.querySelector<HTMLElement>('[name="compose"]')?.focus()); }
  else if (action === 'on') { await post(agentPath, { handle: value('handle') }); put({ sel: { kind: 'agent', id: agentId || sel.id } }); toast(t('It is online. Nobody can reach it until you pair or approve them.')); await loadNet(); }
  else if (action === 'off') { await post(agentPath, { on: false }); toast(t('Taken offline.')); await loadNet(); }
  else if (action === 'set') { await post(agentPath, { [target.dataset.field!]: target.dataset.value }); await loadNet(); }
  else if (action === 'save') { await post(agentPath, { description: value('description'), rules: value('rules'), repliesPerDay: Number(value('repliesPerDay')) }); toast(t('Saved.')); await loadNet(); }
  else if (action === 'code') putExtra(agentId, { code: await post(`${agentPath}/pair-code`, {}) });
  else if (action === 'copy-code') { await navigator.clipboard.writeText(target.dataset.code!); toast(t('Copied.')); }
  else if (action === 'copy-folder') { await navigator.clipboard.writeText(target.dataset.path!); toast(t('Folder copied.')); }
  else if (action === 'pair') { const done = await post(`${agentPath}/pair`, { code: value('code') }); toast(t`Paired with ${done.link.agent.name}.`); await links(); }
  else if (action === 'ask') { const done = await post(`${agentPath}/request`, { handle: value('ask') }); toast(done.link.status === 'active' ? t('Linked.') : t('Asked. It works once their owner says yes.')); await links(); }
  else if (action === 'find') { await search(value('find').trim()); }
  else if (action === 'connect') {
    const mine = (get().net?.agents || []).filter(item => item.on), as = mine.find(item => item.agentId === get().find?.as) || mine[0];
    const done = await post(`/net/agents/${encodeURIComponent(as.agentId)}/request`, { handle: target.dataset.handle });
    toast(done.link.status === 'active' ? t`Linked. In ${as.name}'s chat, say: ask @${target.dataset.handle} to ...` : t('Asked. It works once their owner says yes.'));
    await search(get().find?.q || '');
  } else if (action === 'a2a') {
    const how = target.dataset.do;
    if (how === 'copy-url') { await navigator.clipboard.writeText(get().a2a?.public || ''); toast(t('Copied.')); }
    else if (how === 'copy') { await navigator.clipboard.writeText(get().a2a?.token || ''); toast(t('Copied.')); }
    else put({ a2a: await post('/a2a', how === 'newkey' ? { enabled: true, newKey: true } : { enabled: how === 'on' }) });
  } else if (action === 'setup-prompt') put({ prompt: (await post('/setup-prompt', { target: 'claude' })).prompt });
  else if (action === 'copy-prompt') { await navigator.clipboard.writeText(get().prompt || ''); toast(t('Copied.')); }
  else if (action === 'link') { await post(`${agentPath}/links`, { link: target.dataset.link, action: target.dataset.do }); await links(); await loadNet(); }
  else if (action === 'do') {
    const view = target.closest<HTMLElement>('[data-net-thread]')!, text = target.dataset.from ? view.querySelector<HTMLTextAreaElement>(`[name="${target.dataset.from}"]`)?.value || '' : '';
    put({ thread: await post(`/net/threads/${encodeURIComponent(view.dataset.netThread!)}`, { action: target.dataset.do, text }) });
    const box = view.querySelector<HTMLTextAreaElement>('[name="compose"]'); if (box && target.dataset.from === 'compose') box.value = '';
    await loadNet();
  }
}

// The Agents online page, also shown as the Experimental page.
export function NetPage({ title, meta, flag = false }: { title?: string; meta?: string; flag?: boolean }) {
  const state = useNet();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    void loadNet().catch(() => {});
    const timer = setInterval(() => { if (!document.hidden && !document.activeElement?.closest?.('.page.na :is(input,textarea)')) void loadNet().catch(() => {}); }, 5000);
    return () => clearInterval(timer);
  }, []);
  const net = state.net || { agents: [], threads: [], signedIn: true, requests: 0 }, sel = picked(net, state.sel);
  const thread = sel?.kind === 'thread' ? (state.thread?.id === sel.id ? state.thread : net.threads.find(item => item.id === sel.id)) : null;
  const agent = sel?.kind === 'agent' ? net.agents.find(item => item.agentId === sel.id) : null;
  const owed = net.threads.filter(item => item.state === 'waiting-owner').length;
  const click = (event: React.MouseEvent) => {
    const target = (event.target as Element).closest<HTMLElement>('[data-net-act]'); if (!target) return;
    event.preventDefault();
    void act(target).catch((error: Error) => toast(error.message, true));
  };
  const refresh = <button className="btn small" data-net-act="refresh">{t('Refresh')}</button>;
  const actions: ReactNode = flag ? <span className="md-in"><span className="exp-flag">{t('Experimental')}</span>{refresh}</span> : <span className="md-in">{refresh}</span>;
  let detail: ReactNode;
  if (sel?.kind === 'find') detail = <FindPanel net={net} />;
  else if (sel?.kind === 'connect') detail = <ConnectPanel />;
  else if (thread) detail = <Conversation thread={thread} key={thread.id} />;
  else if (agent) detail = <AgentPanel agent={agent} key={agent.agentId} />;
  else detail = <section className="na-detail na-empty"><Icon paths={P.plug} /><p>{t('Pick an agent to put it online, or a conversation to read it.')}</p></section>;
  return (
    <div className="md-in" ref={box} onClick={click}>
      <Stage title={title || t('Agents online')} meta={meta ?? (owed ? t`${owed} need you` : t`${net.agents.filter(item => item.on).length} online`)} actions={actions} top>
        <div data-feature="net" className="page na"><Rail net={net} sel={sel} />{detail}</div>
      </Stage>
    </div>
  );
}

export default function Net() { return <NetPage />; }
