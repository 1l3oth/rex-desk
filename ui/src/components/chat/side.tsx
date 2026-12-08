import { useEffect, useMemo, useState } from 'react';
import { toolLine } from '../../../../public/chat-activity.js';
import { t, locale } from '../../lib/i18n';
import { hhmm, kilo, provider, uploadUrl, type ChatEvent, type Step } from '../../lib/chat';
import type { Agent, Run } from '../../lib/types';
import { Avatar } from '../views';
import { PinButton, PinnedList, useChatPins } from './pins';
import { openFile, openImage } from './viewer';

export type SideTab = 'about' | 'terminal' | 'shared' | 'pinned';
const TAB_KEY = 'rex-chat-side-tab';
export const savedTab = (): SideTab => { try { const value = localStorage.getItem(TAB_KEY); return value === 'terminal' || value === 'shared' || value === 'pinned' ? value : 'about'; } catch { return 'about'; } };

// Shared pictures, files and links, found in what was said in this chat (the classic collectShared, without pins).
const IMAGE = /\.(png|jpe?g|gif|webp|bmp|svg)$/i, VIDEO = /\.(mp4|webm|mov)$/i;
const URL_PATTERN = /\bhttps?:\/\/[^\s<>()"'`\]]+[^\s<>()"'`\].,;:!?]/g;
const WINDOWS_PATH = /(?:^|[\s`'"(])([A-Za-z]:\\(?:[^\\/:*?"<>|\r\n`]+\\)*[^\\/:*?"<>|\r\n`\s]+\.[A-Za-z0-9]{1,6})(?=$|[\s`'").,;:])/g;
const baseName = (file: string) => String(file).split(/[\\/]/).pop() || file;
const isUpload = (file: string) => /[\\/]uploads[\\/][0-9a-f-]{36}[\\/]/i.test(file);
const local = (url: string) => /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/(api|artifacts)\//.test(url);
type Shared = { name: string; path?: string; url: string; at: string; from: string; video?: boolean; host?: string };
export function collectShared(events: ChatEvent[], agentName: string) {
  const media: Shared[] = [], files: Shared[] = [], links: Shared[] = [], seen = new Set<string>();
  const add = (list: Shared[], key: string, item: Shared) => { if (seen.has(key)) return; seen.add(key); list.push(item); };
  for (const event of events) {
    if (!['human-message', 'app-message', 'message', 'agent-text'].includes(event.kind)) continue;
    const text = String(event.text || event.message || ''), meta = { from: event.kind === 'human-message' || event.kind === 'app-message' ? t('You') : agentName, at: String(event.createdAt || '') };
    const attached = /Attached files \(read them from these paths\):\n((?:- .+\n?)+)/.exec(text);
    for (const line of attached ? attached[1].split('\n') : []) {
      const file = line.replace(/^- /, '').trim(); if (!file) continue;
      const item = { ...meta, name: baseName(file), path: file, url: isUpload(file) ? uploadUrl(file) : '' };
      if ((IMAGE.test(file) || VIDEO.test(file)) && item.url) add(media, `m:${file}`, { ...item, video: VIDEO.test(file) });
      add(files, `f:${file}`, item);
    }
    for (const match of text.matchAll(/!\[[^\]]*\]\((\/(?:artifacts|api\/uploads)\/[^)\s]+)\)/g)) add(media, `m:${match[1]}`, { ...meta, name: baseName(match[1].split('?')[0]), url: match[1], video: VIDEO.test(match[1].split('?')[0]) });
    for (const match of text.matchAll(URL_PATTERN)) { const url = match[0]; if (local(url)) continue; let host = url; try { host = new URL(url).host; } catch { /* kept whole */ } add(links, `l:${url}`, { ...meta, name: url, url, host }); }
    for (const match of (attached ? text.slice(0, attached.index) : text).matchAll(WINDOWS_PATH)) { const file = match[1]; add(files, `f:${file}`, { ...meta, name: baseName(file), path: file, url: isUpload(file) ? uploadUrl(file) : '' }); }
  }
  const newest = (left: Shared, right: Shared) => right.at.localeCompare(left.at);
  return { media: media.sort(newest), files: files.sort(newest), links: links.sort(newest) };
}

const NOISE = /^(Shell cwd was reset to .*|\[This command modified .*)$/;
const tone = (text: string) => /\b(fail(?:ed|s)?\s*[:=]?\s*0|0\s+fail(?:ed|ures?)?)\b/i.test(text) ? 'ok' : /(error|exception|denied|not found|exceeded|\bfail)/i.test(text) ? 'bad' : /(\bpass|\bok\b|done|success)/i.test(text) ? 'ok' : '';
const when = (at: string) => at ? `${new Date(at).toLocaleDateString(locale(), { month: 'short', day: 'numeric' })} ${hhmm(at)}` : '';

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

function SharedView({ events, agentName, pinChat }: { events: ChatEvent[]; agentName: string; pinChat?: string | null }) {
  const shared = useMemo(() => collectShared(events, agentName), [events, agentName]);
  const [tab, setTab] = useState<'media' | 'files' | 'links'>('media');
  const counts = { media: shared.media.length, files: shared.files.length, links: shared.links.length };
  return (
    <>
      <div className="seg side-filter" role="group" aria-label={t('Shared in this chat')}>
        <button type="button" aria-pressed={tab === 'media'} onClick={() => setTab('media')}>{t('Media')} {counts.media || ''}</button>
        <button type="button" aria-pressed={tab === 'files'} onClick={() => setTab('files')}>{t('Files')} {counts.files || ''}</button>
        <button type="button" aria-pressed={tab === 'links'} onClick={() => setTab('links')}>{t('Links')} {counts.links || ''}</button>
      </div>
      {tab === 'media' ? (shared.media.length ? <div className="sh-grid">{shared.media.map(item => <span key={item.url} className="sh-cell"><button type="button" className="sh-thumb" title={`${item.name} · ${item.from} · ${when(item.at)}`} onClick={() => item.video ? void openFile(item.url) : openImage(item.url, shared.media.filter(entry => !entry.video).map(entry => ({ src: entry.url, alt: entry.name })))}>{item.video ? <video src={item.url} preload="metadata" muted /> : <img src={item.url} alt={item.name} loading="lazy" />}</button>{pinChat ? <PinButton chat={pinChat} kind="media" item={item} /> : null}</span>)}</div> : <p className="side-empty muted">{t('Pictures and videos shared in this chat show here.')}</p>)
        : tab === 'files' ? (shared.files.length ? <ul className="sh-list">{shared.files.map(item => <li key={item.path || item.url}><span className="sh-kind" aria-hidden="true">{(item.name.split('.').pop() || '').slice(0, 4).toUpperCase()}</span><span className="sh-text"><b title={item.path || item.name}><button type="button" className="link-btn" onClick={() => void openFile(item.path || item.url)}>{item.name}</button></b><small>{item.from} · {when(item.at)}</small></span>{pinChat ? <PinButton chat={pinChat} kind="file" item={item} /> : null}</li>)}</ul> : <p className="side-empty muted">{t('Files shared in this chat show here.')}</p>)
        : (shared.links.length ? <ul className="sh-list">{shared.links.map(item => <li key={item.url}><span className="sh-kind" aria-hidden="true">URL</span><span className="sh-text"><b><a href={item.url} target="_blank" rel="noopener noreferrer">{item.host}</a></b><small title={item.url}>{item.url}</small></span>{pinChat ? <PinButton chat={pinChat} kind="link" item={item} /> : null}</li>)}</ul> : <p className="side-empty muted">{t('Links shared in this chat show here.')}</p>)}
    </>
  );
}

function About({ agent, run, name }: { agent?: Agent; run: Run; name: string }) {
  const used = Number(run.contextUsed || 0), size = Number(run.contextWindow || 200000), share = Math.min(1, used / size);
  return (
    <div className="about">
      <div className="about-head"><Avatar agent={agent || { name }} large /><div><h3>{agent?.name || name}</h3><p className="muted">{agent?.status?.label ? t(agent.status.label) : provider(run.provider)}</p></div></div>
      {agent?.purpose ? <p>{agent.purpose}</p> : null}
      <dl className="facts">
        <dt>{t('AI')}</dt><dd>{provider(run.provider)}</dd>
        {run.model || agent?.model ? <><dt>{t('Model')}</dt><dd>{run.model || agent?.model}</dd></> : null}
        {agent?.device ? <><dt>{t('Computer')}</dt><dd>{agent.device}</dd></> : null}
        <dt>{t('Context')}</dt>
        <dd>
          <span className="meter" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(share * 100)} aria-label={t('Context')}><i style={{ width: `${Math.round(share * 100)}%` }} className={share > 0.7 ? 'full' : ''} /></span>
          <small className="muted">{used ? t`${kilo(used)} of ${kilo(size)}` : t('Empty. It fills as you talk.')}</small>
          {share > 0.7 ? <small className="warn-text">{t('Getting full. Type /clear to start fresh with a short summary.')}</small> : null}
        </dd>
      </dl>
    </div>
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
  return (
    <>
    <button type="button" className="side-scrim" aria-label={t('Close')} tabIndex={-1} onClick={close} />
    <aside className="chat-side" aria-label={t('Chat details')}>
      <div className="side-top">
        <div className="side-tabs" role="tablist">
          {([['about', t('About'), 0], ['terminal', t('Terminal'), shells.length], ['shared', t('Shared'), 0]] as const).map(([key, label, count]) => <button key={key} type="button" role="tab" aria-selected={tab === key} onClick={() => pick(key)}>{label}{count ? <span className="tcount">{count}</span> : null}</button>)}
          {pinChat ? <button type="button" role="tab" data-pin-tab aria-selected={tab === 'pinned'} onClick={() => pick('pinned')}>{t('Pinned')}{pins.length ? <span className="tcount">{pins.length}</span> : <span className="tcount" hidden />}</button> : null}
        </div>
        <button type="button" className="btn quiet icon" aria-label={t('Close')} title={t('Close')} onClick={close}>×</button>
      </div>
      <div className="side-body">
        {tab === 'about' ? <About agent={agent} run={run} name={name} /> : tab === 'terminal' ? <Terminal shells={shells} /> : tab === 'pinned' && pinChat ? <PinnedList chat={pinChat} loadOlder={loadOlder} /> : <SharedView events={events} agentName={name} pinChat={pinChat} />}
      </div>
    </aside>
    </>
  );
}
