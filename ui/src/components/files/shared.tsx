import { t } from '../../lib/i18n';
import { uploadUrl, type ChatEvent } from '../../lib/chat';
import { PinButton, WhoWhen, linkName, when } from '../chat/pins';
import { downloadUrl, openFile, openImage } from './window';
import { openFolder } from './list';
import { SmallPicture } from '../small-picture';

// Shared pictures, files and links, found in what was said in this chat (the classic collectShared, without pins).
const IMAGE = /\.(png|jpe?g|gif|webp|bmp|svg)$/i, VIDEO = /\.(mp4|webm|mov)$/i;
const URL_PATTERN = /\bhttps?:\/\/[^\s<>()"'`\]]+[^\s<>()"'`\].,;:!?]/g;
const WINDOWS_PATH = /(?:^|[\s`'"(])([A-Za-z]:\\(?:[^\\/:*?"<>|\r\n`]+\\)*[^\\/:*?"<>|\r\n`\s]+\.[A-Za-z0-9]{1,6})(?=$|[\s`'").,;:])/g;
const baseName = (file: string) => String(file).split(/[\\/]/).filter(Boolean).pop() || file;
const decoded = (text: string) => { try { return decodeURIComponent(text); } catch { return text; } };
const isUpload = (file: string) => /[\\/]uploads[\\/][0-9a-f-]{36}[\\/]/i.test(file);
const local = (url: string) => /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/(api|artifacts)\//.test(url);
export type Shared = { name: string; path?: string; url: string; at: string; from: string; video?: boolean; host?: string };
export type SharedEntry = { from: string; at: string; text: string };
export type SharedArtifact = { runId: string; file: string; type?: string; createdAt?: string; from?: string };
const SAID = new Set(['human-message', 'app-message', 'message', 'agent-text']);
/** What somebody said in the chat; the steps of the agent share nothing. */
export const isSaid = (event: ChatEvent) => SAID.has(event.kind);
export const collectShared = (events: ChatEvent[], agentName: string, artifacts: SharedArtifact[] = []) => collectSharedEntries(events.filter(isSaid)
  .map(event => ({ from: event.kind === 'human-message' || event.kind === 'app-message' ? t('You') : agentName, at: String(event.createdAt || ''), text: String(event.text || event.message || '') })), artifacts);
export function collectSharedEntries(entries: SharedEntry[], artifacts: SharedArtifact[] = []) {
  const media: Shared[] = [], files: Shared[] = [], links: Shared[] = [], seen = new Set<string>();
  const add = (list: Shared[], key: string, item: Shared) => { if (seen.has(key)) return; seen.add(key); list.push(item); };
  for (const entry of entries) {
    const text = String(entry.text || ''), meta = { from: entry.from, at: String(entry.at || '') };
    const attached = /Attached files \(read them from these paths\):\n((?:- .+\n?)+)/.exec(text);
    for (const line of attached ? attached[1].split('\n') : []) {
      const file = line.replace(/^- /, '').trim(); if (!file) continue;
      const item = { ...meta, name: baseName(file), path: file, url: isUpload(file) ? uploadUrl(file) : '' };
      if ((IMAGE.test(file) || VIDEO.test(file)) && item.url) add(media, `m:${file}`, { ...item, video: VIDEO.test(file) });
      add(files, `f:${file}`, item);
    }
    for (const match of text.matchAll(/!\[[^\]]*\]\((\/(?:artifacts|api\/uploads)\/[^)\s]+)\)/g)) add(media, `m:${match[1]}`, { ...meta, name: baseName(match[1].split('?')[0]), url: match[1], video: VIDEO.test(match[1].split('?')[0]) });
    // A file an agent shared ([Open name](/artifacts/...)): on another computer's copy of the chat it has no artifact record, only this link.
    for (const match of text.matchAll(/(?<!!)\[[^\]\n]+\]\((\/(?:artifacts|api\/uploads)\/[^)\s]+)\)/g)) { const url = match[1], name = decoded(baseName(url.split('?')[0])).replace(/^\d{10,}-/, ''); if (IMAGE.test(name) || VIDEO.test(name)) add(media, `m:${url}`, { ...meta, name, url, video: VIDEO.test(name) }); else add(files, `f:${url}`, { ...meta, name, path: '', url }); }
    for (const match of text.matchAll(URL_PATTERN)) { const url = match[0]; if (local(url)) continue; let host = url; try { host = new URL(url).host; } catch { /* kept whole */ } add(links, `l:${url}`, { ...meta, name: url, url, host }); }
    for (const match of (attached ? text.slice(0, attached.index) : text).matchAll(WINDOWS_PATH)) { const file = match[1]; add(files, `f:${file}`, { ...meta, name: baseName(file), path: file, url: isUpload(file) ? uploadUrl(file) : '' }); }
  }
  for (const artifact of artifacts) {
    const url = `/artifacts/${artifact.runId}/${encodeURIComponent(artifact.file)}`, meta = { from: artifact.from || t('Agent'), at: artifact.createdAt || '' };
    const video = /^video\//.test(artifact.type || '') || VIDEO.test(artifact.file);
    if (/^image\//.test(artifact.type || '') || IMAGE.test(artifact.file) || video) add(media, `m:${url}`, { ...meta, name: artifact.file, url, video });
    else add(files, `f:${url}`, { ...meta, name: artifact.file.replace(/^\d{10,}-/, ''), path: '', url });
  }
  const newest = (left: Shared, right: Shared) => right.at.localeCompare(left.at);
  return { media: media.sort(newest), files: files.sort(newest), links: links.sort(newest) };
}

// Links from the whole chat, read by the server (GET /runs/:id/links), added to those found in the messages on screen: the page
// holds only the last messages, and another computer's copy only the last 160 (L767).
export type ChatLink = { url: string; at: string; you?: boolean };
export function withChatLinks(shared: ReturnType<typeof collectShared>, links: ChatLink[] | undefined, agentName: string) {
  if (!links?.length) return shared;
  const seen = new Set(shared.links.map(item => item.url)), added: Shared[] = [];
  for (const link of links) {
    if (seen.has(link.url)) continue; seen.add(link.url);
    let host = link.url; try { host = new URL(link.url).host; } catch { /* kept whole */ }
    added.push({ name: link.url, url: link.url, host, at: String(link.at || ''), from: link.you ? t('You') : agentName });
  }
  return added.length ? { ...shared, links: [...shared.links, ...added].sort((left, right) => right.at.localeCompare(left.at)) } : shared;
}

const kind = (name: string, fallback = '') => (name.split('.').pop() || fallback).slice(0, 4).toUpperCase();
const LINK = <svg viewBox="0 0 16 16" width="14" height="14"><path d="M7 9a3 3 0 0 0 4.2 0l2-2a3 3 0 0 0-4.2-4.2l-.8.8M9 7a3 3 0 0 0-4.2 0l-2 2A3 3 0 0 0 7 13.2l.8-.8" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg>;

const DOWNLOAD = (
  <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M8 2.5v7M5 7l3 3 3-3M3 13h10" />
  </svg>
);
const openShared = (item: Shared) => void (/[\\/]$/.test(item.path || '') ? openFolder(item.path || '') : openFile(item.path || item.url));
/** A file or link that opens wherever its row is pressed; the whole path or address is its tooltip. */
function PressRow({ item, link, pinChat }: { item: Shared; link: boolean; pinChat?: string | null }) {
  const name = link ? linkName(item.url) : item.name, words = (
    <>
      <span className={`sh-icon${link ? ' link' : ''}`} aria-hidden="true">{link ? LINK : kind(name, 'file')}</span>
      <span className="sh-text"><b>{name}</b><WhoWhen from={item.from} at={item.at} /></span>
    </>
  );
  return (
    <li>
      {link ? <a className="pin-open" href={item.url} target="_blank" rel="noopener noreferrer" title={item.url}>{words}</a>
        : <button type="button" className="pin-open" title={item.path || name} onClick={() => openShared(item)}>{words}</button>}
      <span className="pin-acts">
        {link || !item.url ? null : <a className="cpin" href={downloadUrl(item.url)} download title={t('Download')} aria-label={t`Download ${name}`}>{DOWNLOAD}</a>}
        {pinChat ? <PinButton chat={pinChat} kind={link ? 'link' : 'file'} item={item} /> : null}
      </span>
    </li>
  );
}

// The Media, Files and Links lists of a chat, in the classic markup (public/chat-media.js sharedTabsHtml). `rows`: a file or link is one
// row to press, for a narrow place. `most`: only so many pictures are drawn; next and previous still go through all.
type ListProps = { shared: ReturnType<typeof collectShared>; tab: 'media' | 'files' | 'links'; pinChat?: string | null; rows?: boolean; most?: number };
export function SharedList({ shared, tab, pinChat, rows = false, most = Infinity }: ListProps) {
  if (rows && tab !== 'media' && shared[tab].length) {
    return <ul className="sh-list">{shared[tab].map(item => <PressRow key={item.path || item.url} item={item} link={tab === 'links'} pinChat={pinChat} />)}</ul>;
  }
  if (tab === 'media') {
    if (!shared.media.length) return <p className="sh-empty">{t('No pictures or videos yet. Attach one with + in the message box.')}</p>;
    const pictures = shared.media.filter(item => !item.video).map(item => ({ src: item.url, alt: item.name }));
    return <div className="sh-grid">{shared.media.slice(0, most).map(item => (
      <div key={item.url} className="sh-cell">
        <a className="sh-thumb" href={item.url} title={`${item.name} · ${item.from} · ${when(item.at)}`} onClick={event => { event.preventDefault(); if (item.video) void openFile(item.path || item.url); else openImage(item.url, pictures); }}>
          {item.video ? <><span className="sh-video" aria-hidden="true">▶</span><span className="sh-cap">{item.name}</span></> : <SmallPicture src={item.url} alt={item.name} />}
        </a>
        {pinChat ? <PinButton chat={pinChat} kind="media" item={item} /> : null}
      </div>
    ))}</div>;
  }
  if (tab === 'files') {
    if (!shared.files.length) return <p className="sh-empty">{t('No files yet.')}</p>;
    return <ul className="sh-list">{shared.files.map(item => (
      <li key={item.path || item.url}>
        <span className="sh-icon" aria-hidden="true">{kind(item.name, 'file')}</span>
        <span className="sh-text"><b title={item.path || item.name}>{item.name}</b><small>{item.from} · {when(item.at)}</small>{item.url ? null : <code title={item.path}>{item.path}</code>}</span>
        <button type="button" className="btn small" onClick={() => openShared(item)}>{t('Open')}</button>
        {item.url ? <a className="btn small" href={downloadUrl(item.url)} download>{t('Download')}</a> : null}
        {pinChat ? <PinButton chat={pinChat} kind="file" item={item} /> : null}
      </li>
    ))}</ul>;
  }
  if (!shared.links.length) return <p className="sh-empty">{t('No links yet.')}</p>;
  return <ul className="sh-list">{shared.links.map(item => (
    <li key={item.url}>
      <span className="sh-icon link" aria-hidden="true">{LINK}</span>
      <span className="sh-text"><a href={item.url} target="_blank" rel="noopener noreferrer"><b>{item.host}</b></a><small>{item.from} · {when(item.at)}</small><code title={item.url}>{item.url}</code></span>
      {pinChat ? <PinButton chat={pinChat} kind="link" item={item} /> : null}
    </li>
  ))}</ul>;
}
