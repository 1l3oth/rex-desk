import { useEffect, useRef, useState } from 'react';
import { api } from '../../lib/api';
import { answerNow, answerWithFeedback } from '../../lib/answer';
import { Composer } from '../chat/composer';
import { t } from '../../lib/i18n';
import { ago, answerShape, askOutcome, groupEntries, inboxEntries, settledEntry, type Entry, type Grouping } from '../../lib/inbox';
import { useTaskUi } from '../../lib/task-store';
import type { Interaction, Snapshot } from '../../lib/task-types';
import { Av, RexCore } from '../../classic/av';
import { Stage } from '../../classic/stage';
import { DecisionCard } from '../chat/decision';
import { openPage } from '../chat/viewer';
import { useDesk } from './bits';
import { openProfile } from '../../features/agents/store';

const TG_ICON = <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M22 2 11 13" /><path d="M22 2 15 22l-4-9-9-4z" /></svg>;
const PHONE_ICON = <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><rect x="7" y="2.5" width="10" height="19" rx="2" /><path d="M11 18.5h2" /></svg>;
const BACK = <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg>;

function Face({ snap, entry, size = '' }: { snap: Snapshot; entry: Entry; size?: string }) {
  if (entry.tg) return <span className={`av ${size} icon`.replace('  ', ' ')} aria-hidden="true">{TG_ICON}</span>;
  if (entry.phone) return <span className={`av ${size} ny-device`.replace('  ', ' ')} aria-hidden="true">{PHONE_ICON}</span>;
  const agent = entry.who.agent;
  if (agent?.kind === 'main' || (!agent && entry.who.name === 'Rex Agent')) return <RexCore size={size} agents={(snap.specialists || []).filter(item => item.kind !== 'main').length} />;
  return <Av name={entry.who.name} agent={agent || (snap.specialists || []).find(item => item.name === entry.who.name) || null} size={size} />;
}

const markRead = (id: string) => api('/telegram/inbox/read', { method: 'POST', data: { id } });
const runTitle = (snap: Snapshot, runId = '') => { const run = (snap.runs || []).find(item => item.id === runId); const task = run?.taskId ? (snap.tasks || []).find(item => item.id === run.taskId) : null; return task?.titleEn || run?.title || (run as { branch?: string } | undefined)?.branch || t`Run ${String(runId).slice(0, 8)}`; };

function useAnswer() {
  const { refresh } = useDesk();
  return async (item: Interaction, decision: string, content: Record<string, unknown> = {}) => {
    (document.activeElement as HTMLElement | null)?.blur?.();
    if (await answerNow(item, decision, content)) void refresh();
  };
}

// The chat's own message box on every Needs you card (L660): words, pasted or dropped pictures and files go to the agent.
function ReplyBox({ item, placeholder, onSent }: { item: Interaction; placeholder: string; onSent?: () => void }) {
  const { refresh } = useDesk();
  const send = async (text: string, files: string[]) => {
    if (!text.trim() && !files.length) return false;
    onSent?.();
    const sent = await answerWithFeedback(item, text, files); if (sent) void refresh();
    return sent;
  };
  return <div className="qreply ny-reply"><Composer embedded chatKey={`ask:${item.id}`} commands={[]} placeholder={placeholder} onSend={send} /></div>;
}

function TextAsk({ item, head, question }: { item: Interaction; head: React.ReactNode; question: React.ReactNode }) {
  const answer = useAnswer();
  const [[name, property]] = Object.entries(item.request?.requestedSchema?.properties || {});
  const options = (property.options || (property.enum || []).map(label => ({ label, description: '' }))).slice(0, 6);
  return (
    <div className="ny-detail">
      {head}{question}
      {options.length ? <div className="ny-opts">{options.map(option => <button key={option.label} type="button" className="btn" title={option.description || option.label} onClick={() => void answer(item, 'accept', { [name]: option.label })}>{option.label}</button>)}</div> : null}
      <ReplyBox item={item} placeholder={t('Write your answer…')} />
      <div className="ny-dact"><button type="button" className="btn" onClick={() => void answer(item, 'decline')}>{t('Skip')}</button></div>
    </div>
  );
}

function Approval({ item, head, question }: { item: Interaction; head: React.ReactNode; question: React.ReactNode }) {
  const answer = useAnswer();
  const request = item.request || {}, command = request.command || request.input || '';
  return (
    <div className="ny-detail">
      {head}{question}
      {command ? <pre className="ny-cmd">{typeof command === 'string' ? command : JSON.stringify(command, null, 2).slice(0, 4000)}</pre> : null}
      <div className="ny-dact">
        <button className="btn" onClick={() => void answer(item, 'decline')}>{t('Deny')}</button>
        {request.allowAlways ? <button className="btn" onClick={() => void answer(item, 'always')}>{t('Always allow')}</button> : null}
        <button className="btn primary" onClick={() => void answer(item, 'accept')}>{t('Approve')}</button>
      </div>
      {/* A held A2A message (L759): the agent never saw it, so words for it would have nowhere to go. */}
      {item.method === 'a2a' ? null : <ReplyBox item={item} placeholder={t('Not this way? Tell the agent what you want…')} />}
    </div>
  );
}

// One shared piece with its own OK and What to change (L745). Answering it opens the next piece from the same agent;
// OK all lists what it covers and sends only after a second press.
function Review({ snap, entry, head, question }: { snap: Snapshot; entry: Entry; head: React.ReactNode; question: React.ReactNode }) {
  const answer = useAnswer(), { refresh, say } = useDesk(), { set } = useTaskUi();
  const item = entry.item!;
  const [sure, setSure] = useState(false), [busy, setBusy] = useState(false);
  const pieces = inboxEntries(snap).filter(other => other.item?.kind === 'review' && other.who.name === entry.who.name);
  const goNext = () => { const at = pieces.findIndex(other => other.id === item.id), next = pieces.slice(at + 1).concat(pieces.slice(0, Math.max(at, 0))).find(other => other.id !== item.id); if (next) set({ picked: next.id }); };
  const okAll = async () => {
    setBusy(true);
    try { await api('/interactions/ok-all', { method: 'POST', data: { ids: pieces.map(other => other.id) } }); say(t`Sent ${pieces.length} OKs to ${entry.who.name}.`); await refresh(); }
    catch (error) { say((error as Error).message, true); } finally { setBusy(false); setSure(false); }
  };
  return (
    <div className="ny-detail">
      {head}{question}
      <div className="ny-shots">{(item.request?.pictures || []).map((picture, index) => {
        const title = picture.title || '', url = picture.url || '';
        const look = String(picture.type).startsWith('image/') ? <img className="md-media" src={url} alt={title} loading="lazy" />
          : String(picture.type).startsWith('video/') ? <video src={url} controls preload="metadata" />
            : <button type="button" className="btn" onClick={() => { if (picture.page) openPage(url, title || undefined); else window.open(url, '_blank', 'noopener'); }}>{t('Open')} {title}</button>;
        return <figure key={`${url}${index}`}>{look}<figcaption>{title}{picture.note ? <small>{picture.note}</small> : null}</figcaption></figure>;
      })}</div>
      <ReplyBox item={item} placeholder={t`What to change`} onSent={goNext} />
      {sure ? (
        <div className="ny-okall" ref={box => box?.scrollIntoView({ block: 'nearest' })} role="group" aria-label={t`OK all ${pieces.length} from ${entry.who.name}`}>
          <b>{t`OK all ${pieces.length} from ${entry.who.name}?`}</b>
          <ul>{pieces.map(other => <li key={other.id}>{other.text.replace(/^Is this OK\?\s*/, '')}</li>)}</ul>
          <div className="ny-dact"><button type="button" className="btn" disabled={busy} onClick={() => setSure(false)}>{t('Cancel')}</button><button type="button" className="btn primary" disabled={busy} onClick={() => void okAll()}>{t`OK all ${pieces.length}`}</button></div>
        </div>
      ) : (
        <div className="ny-dact">
          {pieces.length > 1 ? <button type="button" className="btn" onClick={() => setSure(true)}>{t`OK all ${pieces.length}`}</button> : null}
          <button className="btn primary" onClick={() => { goNext(); void answer(item, 'accept', {}); }}>{t('OK')}</button>
        </div>
      )}
    </div>
  );
}

function Detail({ snap, entry, back }: { snap: Snapshot; entry: Entry; back: () => void }) {
  const { open, refresh, say } = useDesk();
  const [busy, setBusy] = useState(false);
  const profileId = (entry.who.agent || (snap.specialists || []).find(item => item.name === entry.who.name))?.id || '';
  const head = (
    <header className="ny-dhead">
      <button type="button" className="ny-back" aria-label={t('Back to the list')} onClick={back}>{BACK}</button>
      <Face snap={snap} entry={entry} />
      <div className="ny-dwho"><b>{profileId ? <button type="button" className="head-name" onClick={() => openProfile(profileId)} title={t`Open ${entry.who.name}'s profile`}>{entry.who.name}</button> : entry.who.name}</b><span>{[entry.sub, ago(entry.at)].filter(Boolean).join(' · ')}</span></div>
    </header>
  );
  const question = <div className="ny-dq">{entry.text}</div>;
  const run = async (call: () => Promise<unknown>, done = '') => { try { await call(); if (done) say(done); await refresh(); } catch (error) { say((error as Error).message, true); } };
  if (entry.phone) {
    const phone = entry.phone, code = String(phone.code || '');
    return (
      <div className="ny-detail">{head}<div className="ny-dcard"><div className="dv-ask">
        <div className="dv-ask-text"><b>{t`${phone.name} wants to open your desk`}</b><small>{t('Approve only if the phone shows this same code.')}</small></div>
        <span className="dv-code" aria-label={t('Code')}>{code.slice(0, 3)} {code.slice(3)}</span>
        <div className="dv-ask-act">
          <button className="btn small" onClick={() => void run(() => api('/phone-relay', { method: 'POST', data: { action: 'deny', device: phone.id } }))}>{t('Deny')}</button>
          <button className="btn small primary" onClick={() => void run(() => api('/phone-relay', { method: 'POST', data: { action: 'approve', device: phone.id, code } }), t('Phone approved.'))}>{t('Approve')}</button>
        </div>
      </div></div></div>
    );
  }
  if (entry.tg) {
    const tg = entry.tg;
    const openChat = () => { void markRead(tg.id).catch(() => {}); if (tg.roomId) open('room', tg.roomId); else if (tg.agentId === 'main') open('main'); else open('run', tg.runId || ''); };
    return <div className="ny-detail">{head}{question}<div className="ny-dact"><button type="button" className="btn primary" onClick={openChat}>{t('Open chat')}</button></div></div>;
  }
  if (entry.mcp) {
    const name = entry.mcp.label || entry.mcp.name, away = entry.mcp.elsewhere;
    const how = away ? `${t`Agents cannot use ${name} until you sign in again.`} ${t('Finish sign-in on the computer running Rex Desk.')}` : t`Agents cannot use ${name} until you sign in again. Rex Desk opens your browser and does the rest. Do this on the computer that runs Rex Desk.`;
    const again = async () => { setBusy(true); try { const { url } = await api<{ url: string }>('/mcp-sign-in/start', { method: 'POST', data: { name: entry.mcp!.name } }); window.open(url, '_blank', 'noopener'); } catch (error) { say((error as Error).message, true); } finally { setBusy(false); } };
    return <div className="ny-detail">{head}{question}<p className="muted">{how}</p>{away ? null : <div className="ny-dact"><button className="btn primary" disabled={busy} onClick={() => void again()}>{t('Sign in again')}</button></div>}</div>;
  }
  if (entry.wake) {
    const id = entry.wake.id;
    return (
      <div className="ny-detail">{head}{question}<div className="ny-dact">
        <button className="btn" onClick={() => void run(() => api(`/rooms/x/wakes/${id}`, { method: 'DELETE' }))}>{t('Dismiss')}</button>
        <button className="btn primary" onClick={() => void run(() => api(`/rooms/x/wakes/${id}`, { method: 'POST', data: {} }), t('Agent resumed.'))}>{t('Wake it up')}</button>
      </div></div>
    );
  }
  const item = entry.item!, shape = answerShape(item);
  if (item.state && item.state !== 'pending') return <div className="ny-detail">{head}{question}<p className="ny-outcome">{askOutcome(item)}</p></div>;
  if ((item as { memoryCheck?: { items?: unknown[] } }).memoryCheck?.items?.length) return <div className="ny-detail">{head}<div className="ny-dcard"><DecisionCard key={item.id} item={item as never} runTitle={runTitle(snap, item.runId)} onDone={() => void refresh()} /></div></div>;
  if ((item as { clonePlan?: unknown }).clonePlan) return <div className="ny-detail">{head}<div className="ny-dcard"><DecisionCard key={item.id} item={item as never} runTitle={runTitle(snap, item.runId)} onDone={() => void refresh()} /></div></div>;
  if (shape === 'review') return <Review key={item.id} snap={snap} entry={entry} head={head} question={question} />;
  if (shape === 'approval') return <Approval item={item} head={head} question={question} />;
  if (shape === 'text') return <TextAsk key={item.id} item={item} head={head} question={question} />;
  return <div className="ny-detail">{head}{question}<div className="ny-dcard"><DecisionCard key={item.id} item={item as never} runTitle={runTitle(snap, item.runId)} onDone={() => void refresh()} /></div></div>;
}

export function InboxPage({ linked = '' }: { linked?: string }) {
  const { snap } = useDesk();
  const { group, setGroup, picked, nyOpen, set } = useTaskUi();
  const [open, setOpen] = useState(false);
  const seen = useRef(new Set<string>());
  const entries = snap ? inboxEntries(snap) : [];
  const [settledId, setSettledId] = useState('');
  const current = entries.find(entry => entry.id === picked) || entries[0];
  const currentId = current?.id || '';
  const settled = snap && settledId ? settledEntry(snap, settledId) : null;
  const pickedSettled = Boolean(snap && picked && !entries.some(entry => entry.id === picked) && settledEntry(snap, picked));
  useEffect(() => { if (!nyOpen && currentId && currentId !== picked) { set({ picked: currentId }); setOpen(false); } }, [nyOpen, currentId, picked, set]);
  // The island's Open, or a notification, picks its ask and shows it, on a phone too, scrolled into view; one already answered shows its outcome.
  useEffect(() => { if (!nyOpen) return; setSettledId(pickedSettled ? picked : ''); set({ nyOpen: false }); setOpen(true); requestAnimationFrame(() => document.querySelector(`.ny-item[data-ny-pick="${CSS.escape(picked)}"]`)?.scrollIntoView({ block: 'nearest' })); }, [nyOpen, picked, pickedSettled, set]);
  // A link that names a question (a chat in its own window sends one) picks it.
  useEffect(() => { if (linked) set({ picked: linked, nyOpen: true }); }, [linked, set]);
  // A Telegram message counts as read once it is the one on show, not only when picked.
  useEffect(() => { const tg = current?.tg; if (!tg || tg.read || seen.current.has(tg.id)) return; seen.current.add(tg.id); void markRead(tg.id).catch(() => {}); }, [current?.tg]);
  if (!snap) return null;
  if (!current && !settled) return <Stage feature="needs-you" title={t('Needs you')} meta=""><div className="empty"><h2>{t('All clear')}</h2><p>{t('Questions, approvals and messages from your agents show up here.')}</p></div></Stage>;
  const groups: [Grouping, string][] = [['time', t('Newest')], ['agent', t('Agent')], ['project', t('Project')]];
  const seg = (
    <div className="kg-switch ny-seg" role="radiogroup" aria-label={t('Group by')}>
      {groups.map(([value, label]) => <button key={value} type="button" role="radio" aria-checked={group === value} className={group === value ? 'on' : ''} onClick={() => setGroup(value)}>{label}</button>)}
    </div>
  );
  const pick = (entry: Entry) => { setSettledId(''); set({ picked: entry.id }); setOpen(true); if (entry.tg) void markRead(entry.tg.id).catch(() => {}); };
  return (
    <Stage feature="needs-you" title={t('Needs you')} meta={t`${entries.length} waiting`} top actions={seg} feedClass="ny-feed">
      <div className={`ny${open ? ' open' : ''}`}>
        <nav className="ny-list" aria-label={t('Waiting questions')}>
          {groupEntries(entries, group).map(section => (
            <div key={section.label || 'all'} className="md-in">
              {section.label ? <h3 className="ny-sec">{section.label}<span>{section.entries.length}</span></h3> : null}
              {section.entries.map(entry => (
                <button key={entry.id} type="button" data-ny-pick={entry.id} className={`ny-item${!settled && entry === current ? ' on' : ''}${entry.unread ? ' unread' : ''}`} aria-current={!settled && entry === current} onClick={() => pick(entry)}>
                  <Face snap={snap} entry={entry} size="sm" />
                  <span className="ny-item-body">
                    <span className="ny-item-top"><b>{entry.who.name}</b><span className="ny-when"><time dateTime={entry.at}>{ago(entry.at)}</time>{entry.unread ? <i className="ny-dot" aria-hidden="true" /> : null}</span></span>
                    {entry.sub ? <span className="ny-item-sub">{entry.sub}</span> : null}
                    <span className="ny-item-q">{entry.text}</span>
                  </span>
                </button>
              ))}
            </div>
          ))}
        </nav>
        <section className="ny-pane">{settled ? <Detail key={`done:${settled.id}`} snap={snap} entry={settled} back={() => { setSettledId(''); setOpen(false); }} /> : current ? <Detail key={current.id} snap={snap} entry={current} back={() => setOpen(false)} /> : null}</section>
      </div>
    </Stage>
  );
}
