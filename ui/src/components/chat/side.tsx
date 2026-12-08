import { Fragment, useEffect, useMemo, useState } from 'react';
import { toolLine } from '../../../../public/chat-activity.js';
import { t } from '../../lib/i18n';
import { hhmm, provider, type ChatEvent, type Step } from '../../lib/chat';
import type { Agent, Run } from '../../lib/types';
import { Av } from '../../classic/av';
import { PinnedList, useChatPins } from './pins';
import { SharedList, collectShared } from '../files/shared';

export { collectShared };
export type SideTab = 'about' | 'terminal' | 'shared' | 'pinned';
const TAB_KEY = 'rex-chat-side-tab';
export const savedTab = (): SideTab => { try { const value = localStorage.getItem(TAB_KEY); return value === 'terminal' || value === 'shared' || value === 'pinned' ? value : 'about'; } catch { return 'about'; } };


const NOISE = /^(Shell cwd was reset to .*|\[This command modified .*)$/;
const tone = (text: string) => /\b(fail(?:ed|s)?\s*[:=]?\s*0|0\s+fail(?:ed|ures?)?)\b/i.test(text) ? 'ok' : /(error|exception|denied|not found|exceeded|\bfail)/i.test(text) ? 'bad' : /(\bpass|\bok\b|done|success)/i.test(text) ? 'ok' : '';

function Terminal({ shells }: { shells: Step[] }) {
  const [show, setShow] = useState<'all' | 'run' | 'bad'>('all');
  const state = (item: Step) => item.output ? (item.output.failed ? 'bad' : 'ok') : 'run';
  const running = shells.filter(item => state(item) === 'run').length, failed = shells.filter(item => state(item) === 'bad').length;
  const list = [...shells].reverse().filter(item => show === 'all' || state(item) === show);
  if (!shells.length) return <p className="side-empty muted">{t('No commands yet. Commands the agent runs show here with their output.')}</p>;
  return (
    <>
      <div className="seg side-filter" role="group" aria-label={t('Show')}>
        <button type="button" aria-pressed={show === 'all'} onClick={() => setShow('all')}>{t('All')}</button>
        <button type="button" aria-pressed={show === 'run'} onClick={() => setShow('run')}>{running ? t`Running ${running}` : t('Running')}</button>
        <button type="button" aria-pressed={show === 'bad'} onClick={() => setShow('bad')}>{failed ? t`Failed ${failed}` : t('Failed')}</button>
      </div>
      <div className="term">
        {list.map(item => {
          const now = state(item), lines = String(item.output?.text || '').split(/\r?\n/).filter(text => text.trim() && !NOISE.test(text.trim())).slice(-6);
          const said = typeof item.input?.description === 'string' ? item.input.description : toolLine(item);
          return (
            <details key={item.id} className={`term-item ${now}`} open={now !== 'ok'}>
              <summary><i className={`dot ${now === 'ok' ? 'done' : now === 'bad' ? 'failed' : 'working'}`} aria-label={now === 'ok' ? t('Passed') : now === 'bad' ? t('Failed') : t('Running')} /><span className="term-what">{said}</span><time>{hhmm(item.at)}</time></summary>
              <code className="term-cmd"><span aria-hidden="true">{item.tool === 'PowerShell' ? 'PS>' : '$'}</span> {String(item.input?.command || '')}</code>
              {lines.length ? <pre className="term-out">{lines.map((text, index) => <span key={index} className={tone(text)}>{text}{'\n'}</span>)}</pre> : <p className="muted">{item.output ? t('No output.') : t('Still running…')}</p>}
            </details>
          );
        })}
      </div>
    </>
  );
}

function SharedSection({ events, agentName, pinChat, pins, loadOlder }: { events: ChatEvent[]; agentName: string; pinChat?: string | null; pins: number; loadOlder?: (step: number) => Promise<boolean> }) {
  const shared = useMemo(() => collectShared(events, agentName), [events, agentName]);
  const [part, setPart] = useState<'media' | 'files' | 'links' | 'pinned'>('media');
  const count = { media: shared.media.length, files: shared.files.length, links: shared.links.length, pinned: pins };
  const parts = [['media', t('Media')], ['files', t('Files')], ['links', t('Links')], ...(pinChat ? [['pinned', t('Pinned')]] : [])] as [typeof part, string][];
  return (
    <section className="aps-sec"><h3>{t('Media, files and links')}</h3>
      <div className="pshared">
        <div className="pseg">{parts.map(([key, label]) => <button key={key} type="button" className={`tab ${part === key ? 'on' : ''}`} onClick={() => setPart(key)}>{label}{count[key] ? <span className="tcount quiet">{count[key]}</span> : null}</button>)}</div>
        <div className="shared">{part === 'pinned' && pinChat ? <PinnedList chat={pinChat} loadOlder={loadOlder} /> : <SharedList shared={shared} tab={part === 'pinned' ? 'media' : part} pinChat={pinChat} />}</div>
      </div>
    </section>
  );
}

const TAB_ICON = {
  profile: <><circle cx="12" cy="8" r="3.5" /><path d="M5 20c1-3.6 3.8-5.5 7-5.5s6 1.9 7 5.5" /></>,
  terminal: <><rect x="3" y="4.5" width="18" height="15" rx="2.5" /><path d="M7.5 10l3 2.5-3 2.5M13 15h4" /></>,
};
const working = (agent?: Agent) => ['replying', 'busy', 'working'].includes(String(agent?.status?.state || ''));

function Profile({ agent, run, name }: { agent?: Agent; run: Run; name: string }) {
  return (
    <>
      <header className="aps-head">
        <Av name={agent?.name || name} agent={agent || null} size="sm" />
        <div className="aps-who"><h2>{agent?.name || name}</h2><p><span className={`dot ${working(agent) ? 'working' : 'good'}`} />{agent?.status?.label ? t(agent.status.label) : ''}{agent && agent.kind !== 'main' && agent.projectSlug ? <> · <a href={`/?classic=1#/project/${encodeURIComponent(agent.projectSlug)}`}>{agent.projectSlug}</a></> : null}</p></div>
      </header>
      {agent?.purpose ? <p className="aps-about">{agent.purpose}</p> : null}
      {agent && agent.kind !== 'main' ? <section className="aps-sec"><h3>{t('Setup')}</h3>
        <div className="aps-row"><span>AI</span><div>{provider(agent.provider || run.provider || 'claude')}</div></div>
        <div className="aps-row"><span>{t('Model')}</span><div>{agent.model || run.model || t('Default')}</div></div>
      </section> : null}
    </>
  );
}

export function SidePanel({ tab, setTab, close, agent, run, name, events, shells, pinChat, loadOlder }: { tab: SideTab; setTab: (tab: SideTab) => void; close: () => void; agent?: Agent; run: Run; name: string; events: ChatEvent[]; shells: Step[]; pinChat?: string | null; loadOlder?: (step: number) => Promise<boolean> }) {
  const pins = useChatPins(pinChat);
  const pick = (next: SideTab) => { setTab(next); try { localStorage.setItem(TAB_KEY, next); } catch { /* storage blocked */ } };
  // On a phone the panel is a sheet over the chat: Escape or a tap outside it closes it, like any sheet.
  useEffect(() => {
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape' && matchMedia('(max-width: 760px)').matches && !document.querySelector('dialog[open]')) close(); };
    document.addEventListener('keydown', escape);
    return () => document.removeEventListener('keydown', escape);
  }, [close]);
  const current = tab === 'terminal' && shells.length ? 'terminal' : 'profile';
  const tabs = [{ id: 'profile', label: t('Profile') }, ...(shells.length ? [{ id: 'terminal', label: t('Terminal'), count: shells.length }] : [])] as { id: 'profile' | 'terminal'; label: string; count?: number }[];
  return (
    <>
      <div className="side-head stabs" role="toolbar">
        {tabs.map((item, index) => <Fragment key={item.id}>{index ? <span className="stab-sep" aria-hidden="true" /> : null}<button type="button" className={`stab${item.id === current ? ' on' : ''}`} title={item.label} aria-label={item.label} aria-pressed={item.id === current} onClick={() => pick(item.id === 'terminal' ? 'terminal' : 'about')}>
          <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{TAB_ICON[item.id]}</svg>
          {item.id === current ? <span className="stab-l">{item.label}</span> : null}{item.count ? <span className="stab-n">{item.count > 99 ? '99+' : item.count}</span> : null}
        </button></Fragment>)}
        <span className="spacer" />
        <button type="button" className="side-x" aria-label={t('Close the side panel')} title={t('Close')} onClick={close}><svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg></button>
      </div>
      {current === 'terminal' ? <div className="side-body"><Terminal shells={shells} /></div> : (
        <div className="side-body aps">
          <Profile agent={agent} run={run} name={name} />
          <SharedSection events={events} agentName={name} pinChat={pinChat} pins={pins.length} loadOlder={loadOlder} />
        </div>
      )}
    </>
  );
}
