/* eslint-disable @typescript-eslint/no-explicit-any */
import { useEffect, useRef, useState } from 'react';
import { GettingBetter } from '../../components/better';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { t, locale, statusText } from '../../lib/i18n';
import { useSnapshot } from '../../lib/query';
import { Picker } from '../../components/picker';
import { ModelPick } from '../../components/model-pick';
import { Av, RexCore } from '../../classic/av';
import { Stage } from '../../classic/stage';
import { agentTone } from '../../classic/rail';
import { useClassicOpen } from '../../classic/open';
import { aiId, aiName, aiChoices, confirmAiSwitch } from '../../../../public/ai-names.js';
const TRACKER_NAMES: Record<string, string> = { orbit: 'Orbit', flow: 'Flow', morningmate: 'Morningmate' };
const connectorName = (type: string) => TRACKER_NAMES[type] || type;
import { loopFindsNothing } from '../../../../public/agent-loop.js';
import { answerQuestion, duplicateAgent, followAgent, moveAgent, openAgentChat, refresh, removeAgent, toast } from './actions';
import { NotesSection } from './notes';
import { ScheduleForm, ruleOfItem, ruleText } from './schedule-form';
import { useAgentUi, useProfilePop } from './store';
import { reasonText, undoAi, type AiLogEntry, type AiSetup } from '../../components/chat/ai-line';
import { aiText } from '../../components/chat/clone-card';

const providerName = (name: string) => name === 'gemini' ? t('Gemini (Antigravity)') : aiName(name);
const STEP: Record<number, string> = { 15: '15m', 30: '30m', 60: '1h', 120: '2h', 240: '4h', 1440: '1 day' };
const everyLabel = (minutes: number) => minutes >= 1440 ? t('Once a day') : minutes >= 60 ? (minutes === 60 ? t`Every ${minutes / 60} hour` : t`Every ${minutes / 60} hours`) : t`Every ${minutes} minutes`;
const minutesOf = (value: string) => { const [hour, minute] = String(value).split(':').map(Number); return hour * 60 + minute; };
// Same rule as the server's inHours.
function onShift(hours: any, date = new Date()) {
  const start = minutesOf(hours.start), end = minutesOf(hours.end), at = date.getHours() * 60 + date.getMinutes(), days = hours.days || [];
  if (start === end) return days.includes(date.getDay());
  if (start < end) return days.includes(date.getDay()) && at >= start && at < end;
  return at >= start ? days.includes(date.getDay()) : at < end && days.includes((date.getDay() + 6) % 7);
}
const dayName = (day: number) => new Date(2024, 0, 7 + day).toLocaleDateString(locale(), { weekday: 'short' });

const Row = ({ label, sub = '', extra = '', children }: { label: React.ReactNode; sub?: React.ReactNode; extra?: string; children?: React.ReactNode }) => (
  <div className={`agp-r${extra}`}><div className="agp-rl"><span>{label}</span>{sub ? <small>{sub}</small> : null}</div><div className="agp-rc">{children}</div></div>
);
const Block = ({ children, extra = '' }: { children: React.ReactNode; extra?: string }) => <div className={`agp-r agp-block${extra}`}>{children}</div>;
const Group = ({ title, note, extra = '', children }: { title?: React.ReactNode; note?: React.ReactNode; extra?: string; children: React.ReactNode }) => (
  <section className={`agp-grp${extra}`}>{title ? <h2 className="agp-gh">{title}</h2> : null}<div className="agp-list">{children}</div>{note ? <p className="agp-note">{note}</p> : null}</section>
);
// Flips at once; the key puts the saved value back after the refresh.
const Toggle = ({ on, label, change, disabled = false }: { on: boolean; label: string; change: (on: boolean) => unknown; disabled?: boolean }) => (
  <label className="switch agp-switch"><input key={String(on)} type="checkbox" role="switch" defaultChecked={on} disabled={disabled} aria-label={label} onChange={event => void change(event.target.checked)} /><span /></label>
);
const X = <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>;
const BIN = <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" /></svg>;
const PEN = <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16v4zM13.5 6.5l4 4" /></svg>;
const CHECK = <svg className="wh-check" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>;

const run = async (job: () => Promise<unknown>) => { try { await job(); } catch (error) { toast((error as Error).message, true); } };
const put = (agent: any, data: Record<string, unknown>) => api(`/specialists/${agent.id}`, { method: 'PUT', data });

function computers(snap: any) {
  const devices = snap?.devices || {}, self = devices.self || {};
  const list = [{ id: self.id || 'here', name: self.name || t('This computer'), online: true, here: true }];
  for (const peer of devices.peers || []) if (peer.id && peer.id !== self.id && !list.some(item => item.id === peer.id)) list.push({ id: peer.id, name: peer.name || t('Another computer'), online: Boolean(peer.online), here: false });
  return list;
}
const moveOf = (agent: any) => { const move = agent.move; if (!move || !move.steps) return null; const age = Date.now() - Date.parse(move.at || 0); return move.state === 'running' || (move.state === 'failed' && age < 30 * 60000) || age < 120000 ? move : null; };

function WhereRows({ agent, snap }: { agent: any; snap: any }) {
  const follows = agent.follows !== false && !agent.pinned, here = agent.node || snap?.devices?.self?.id || 'here', list = computers(snap);
  const place = agent.device || list.find(item => item.id === here)?.name || t('this computer'), locked = agent.pinned || agent.kind === 'main';
  const option = (on: boolean, label: string) => <button type="button" role="radio" aria-checked={on} className={on ? 'on' : ''} disabled={locked} onClick={() => { if (!on && !locked) void run(() => followAgent(agent)); }}>{label}</button>;
  const move = moveOf(agent), steps = [['saved', t('Work saved')], ['committed', t('Committed')], ['moved', t('Moved')], ['pickedUp', t('Picked up')]];
  return <>
    <Row label={t('Mode')} sub={follows ? t('Moves to the computer you write from.') : t`Works on ${place}. You can chat from any device.`}><div className="agp-seg wh-mode" role="radiogroup" aria-label={t('Where it works')}>{option(!follows, t('Stays here'))}{option(follows, t('Follows you'))}</div></Row>
    {list.map(item => { const on = item.id === here; return (
      <div key={item.id} className={`agp-r wh-pc${on ? ' here' : ''}${item.online ? '' : ' off'}`}><div className="agp-rl"><span>{item.name}{item.here ? <> <span className="agp-faint">{t('(this computer)')}</span></> : null}</span></div>
        <div className="agp-rc"><span className="agp-value">{on ? t('Working here') : item.online ? t('Online') : t('Offline')}</span>{on ? CHECK : <span className="wh-check" />}</div></div>
    ); })}
    {move ? <div className={`agp-r wh-steps${move.state === 'failed' ? ' failed' : ''}`} role="status" aria-label={t('Moving')}><div className="agp-rl"><span>{move.state === 'failed' ? t('Move failed') : move.state === 'running' ? t('Moving') : t('Moved')}</span>{move.state === 'failed' && move.error ? <small>{move.error}</small> : null}</div>
      <div className="agp-rc"><ol className="wh-progress">{steps.map(([key, label]) => <li key={key} className={move.steps[key] ? 'done' : ''}>{label}</li>)}</ol></div></div> : null}
  </>;
}

// What reaches the agent next, what it watches and what waits for the person: refreshed while open, so it reads as live.
function AlwaysOn({ agent }: { agent: any }) {
  const view = useQuery({ queryKey: ['always-on', agent.id], queryFn: () => api<any>(`/specialists/${agent.id}/always-on`), refetchInterval: 15_000 });
  const data = view.data, inbox: any[] = data?.inbox || [], waits: any[] = data?.waits || [], approvals: any[] = data?.approvals || [];
  const until = (at: string) => new Date(at).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' });
  const idle = data?.idle, mins = idle ? Math.max(0, Math.round((Date.parse(idle.nextAt) - Date.now()) / 60000)) : 0;
  const idleSub = !idle ? '' : !idle.on ? t('Off') : idle.offDuty ? t`Off duty until ${agent.loop?.hours?.start || '08:00'}` : [mins <= 0 ? t('Checking soon') : t`Next check in ${mins >= 60 ? `${Math.round(mins / 60)} h` : t`${mins} min`}`, idle.pick ? t`Will pick up: ${idle.pick}` : idle.waitingOnYou ? t('Waits on you in Needs you') : t('Nothing open')].join(' · ');
  return (
    <Group title={t('Always on')} note={t`What arrives while ${agent.name} is busy or away waits here and reaches it next, in the order it came.`}>
      {idle ? <Row label={t('Pick up unfinished work')} sub={<span className="agp-wrap">{idleSub}</span>}><Toggle on={idle.on} label={t('Pick up unfinished work')} change={on => run(async () => { await put(agent, { loop: { idle: on } }); await view.refetch(); })} /></Row> : null}
      {view.isError ? <Row label={t('Could not load this.')} /> : !data ? <Row label={t('Loading…')} /> : !inbox.length && !waits.length && !approvals.length ? <Row label={t('Nothing waiting')} sub={t`Everything that came in has reached ${agent.name}.`} /> : null}
      {inbox.map((item, index) => <Row key={`in-${item.runId}-${index}`} label={<span className="agp-wrap">{item.text}</span>} sub={t('Reaches it next')} />)}
      {waits.map(item => <Row key={`wait-${item.runId}-${item.on}`} label={t`Watching ${item.on}`} sub={item.note ? `${item.note} · ${t`Until ${until(item.until)}`}` : t`Until ${until(item.until)}`} />)}
      {approvals.map(item => <Row key={item.id} label={<span className="agp-wrap">{item.title}</span>} sub={t('Waiting for your answer in Needs you')} />)}
    </Group>
  );
}

const HELD: Record<string, () => string> = { hours: () => t('Waiting for work hours'), limit: () => t('Waiting for the usage limit to reset'), busy: () => t('Waiting until the agent is free') };

function Schedules({ agent, snap }: { agent: any; snap: any }) {
  const items = (snap.schedules || []).filter((item: any) => item.agentId === agent.id), [editing, setEditing] = useState('');
  const when = (item: any) => item.on && item.nextAt ? t`Next ${new Date(item.nextAt).toLocaleString(locale(), { weekday: 'short', hour: '2-digit', minute: '2-digit' })}` : item.lastAt ? t('Sent') : t('Paused');
  return (
    <Group title={t('Scheduled messages')} note={t`Rex Desk sends these to ${agent.name} at the time you set, as if you typed them.`}>
      {items.map((item: any) => editing === item.id ? <Block key={item.id}><ScheduleForm agent={agent} item={item} done={() => setEditing('')} /></Block> : (
        <Row key={item.id} extra={item.on ? ' agp-sched' : ' agp-sched off'} label={<span className="agp-wrap">{item.text}</span>} sub={`${ruleText(ruleOfItem(item))} · ${when(item)}${item.setBy ? ` · ${t`Set by ${item.setBy.name || t('another agent')}`}` : ''}${item.on && item.held ? ` · ${HELD[item.held]?.() || ''}` : ''}${item.missed ? ` · ${t`Rex Desk was closed at ${new Date(item.missed).toLocaleString(locale(), { weekday: 'short', hour: '2-digit', minute: '2-digit' })}; sent when it opened`}` : ''}${item.error ? ` · ${item.error}` : ''}`}>
          {item.repeat === 'once' && !item.on ? null : <Toggle on={item.on} label={t('On')} change={on => run(async () => { await api(`/schedules/${item.id}`, { method: 'PUT', data: { on } }); await refresh(); })} />}
          <button type="button" className="icon-btn agp-x" title={t('Edit')} aria-label={t('Edit')} onClick={() => setEditing(item.id)}>{PEN}</button>
          <button type="button" className="icon-btn agp-x" title={t('Delete')} aria-label={t('Delete')} onClick={() => void run(async () => { await api(`/schedules/${item.id}`, { method: 'DELETE' }); toast(t('Deleted.')); await refresh(); })}>{BIN}</button>
        </Row>
      ))}
      {editing ? null : <Block><ScheduleForm agent={agent} /></Block>}
    </Group>
  );
}

function Cover({ agent, hue }: { agent: any; hue: number }) {
  const upload = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]; event.target.value = '';
    if (file) void import('../../components/avatar-picker').then(module => module.saveCover(agent, file));
  };
  return (
    <div className={`agp-cover agp-h${hue % 12}${agent.cover ? ' has' : ''}`}>
      {agent.cover ? <img src={agent.cover} alt="" /> : <svg viewBox="0 0 900 190" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><circle cx="760" cy="30" r="170" /><circle cx="560" cy="215" r="140" /><circle cx="130" cy="15" r="110" className="dk" /><path className="dk" d="M0 150C220 90 380 190 640 120S860 110 900 130V190H0Z" /></svg>}
      {agent.remote ? null : <span className="agp-cover-acts">
        {agent.cover ? <button type="button" className="agp-cbtn" onClick={() => void import('../../components/avatar-picker').then(module => module.saveCover(agent, null))}>{t('Remove cover')}</button> : null}
        <label className="agp-cbtn">{t('Change cover')}<input type="file" accept="image/*" hidden onChange={upload} /></label>
      </span>}
    </div>
  );
}

function Head({ agent, loop }: { agent: any; loop: any }) {
  const open = useClassicOpen();
  const tone = agentTone(agent);
  const unsure = (agent.unsure || []).filter(Boolean), lessons = agent.lessons || [];
  const hue = [...String(agent.id)].reduce((sum, char) => (sum * 31 + char.charCodeAt(0)) % 360, 7);
  const stats: [unknown, string][] = [[unsure.length, unsure.length === 1 ? t('question for you') : t('questions for you')], [lessons.length, lessons.length === 1 ? t('lesson learned') : t('lessons learned')], [loop.on ? STEP[loop.every] || `${loop.every}m` : t('Off'), t('own loop')]];
  const rename = (event?: React.FormEvent<HTMLFormElement>) => {
    event?.preventDefault();
    const name = (document.getElementById('sp-name') as HTMLInputElement | null)?.value.trim() || '';
    if (!name || name === agent.name) return;
    void run(async () => { await api(`/specialists/${agent.id}/rename`, { method: 'POST', data: { name } }); toast(t('Renamed.')); await refresh(); });
  };
  const main = agent.kind === 'main', others = (useSnapshot().data?.specialists || []).filter((item: any) => item.kind !== 'main').length;
  const face = main ? <RexCore size="xl" agents={others} /> : <Av name={agent.name} agent={agent} size="xl" />;
  const pickAvatar = () => void import('../../components/avatar-picker').then(module => module.openAvatarPicker(agent));
  return <>
    <Cover agent={agent} hue={hue} />
    <header className="agp-head">
      {agent.remote || main ? face : <button type="button" className="av-edit agp-av" title={t`Change ${agent.name}'s avatar`} aria-label={t`Change ${agent.name}'s avatar`} onClick={pickAvatar}>{face}</button>}
      <div className="agp-who">
        <form className="ag-name agp-name" onSubmit={rename}><input id="sp-name" key={agent.name} type="text" maxLength={40} defaultValue={agent.name} aria-label={t('Agent name')} spellCheck={false} readOnly={main} onBlur={() => main || rename()} /><button className="btn small" type="submit" hidden>{t('Rename')}</button></form>
        <p className="agp-line"><span className="agp-state"><span className={`dot ${tone}`} />{statusText(agent.status?.label) || t('Idle')}</span><span className="agp-sep" aria-hidden="true">·</span>
          {agent.projectSlug ? <a href="#" onClick={event => { event.preventDefault(); open('project', agent.projectSlug); }}>{agent.projectSlug}</a> : t('No project')}
          {agent.device ? <><span className="agp-sep" aria-hidden="true">·</span>{agent.device}{agent.remote ? null : <> <span className="agp-faint">{t('(this computer)')}</span></>}</> : null}
        </p>
      </div>
      <div className="agp-actions">{main ? null : <button className="btn small" onClick={() => duplicateAgent(agent)}>{t('Duplicate')}</button>}<button className="btn small primary" onClick={() => main ? open('main') : void run(() => openAgentChat(agent))}>{t('Message')}</button></div>
      {agent.purpose ? <p className="agp-bio">{agent.purpose}</p> : null}
      <p className="agp-stats">{stats.map(([value, label]) => <span key={label}><b>{String(value)}</b> {label}</span>)}</p>
    </header>
    {unsure.length ? <Group extra=" agp-ask" title={t`${agent.name} is not sure about`}>{unsure.map((text: string, index: number) => (
      <Row key={`${index}:${text}`} label={<><i className="agp-dot warn" aria-hidden="true" />{text}</>}>
        <button className="btn small quiet" title={t('Mark as settled')} onClick={() => void run(async () => { await put(agent, { rules: agent.rules, unsure: unsure.filter((_: string, at: number) => at !== index), model: agent.model || '' }); await refresh(); })}>{t('Settled')}</button>
        <button className="btn small" onClick={() => void run(() => answerQuestion(agent, text))}>{t('Answer')}</button>
      </Row>
    ))}</Group> : null}
  </>;
}

function About({ agent }: { agent: any }) {
  const lessons = agent.lessons || [], saved = String(agent.rules || '');
  const [draft, setDraft] = useState<{ id: string; base: string; text: string } | null>(null);
  const text = draft && draft.id === agent.id && draft.base === saved ? draft.text : saved;
  const save = () => run(async () => { await put(agent, { rules: text, unsure: agent.unsure || [], model: agent.model || '' }); toast(t('Rules saved.')); setDraft(null); await refresh(); });
  return <>
    <Group title={t('Rules')}>
      <Block><textarea id="sp-rules" className="agp-text agp-rules" rows={Math.min(16, Math.max(4, Math.ceil(saved.length / 70) + saved.split(/\n/).length))} spellCheck={false} placeholder={t`How ${agent.name} should work here. For example: ask before changing the database.`} aria-label={t('Rules from you')} value={text} onChange={event => setDraft({ id: agent.id, base: saved, text: event.target.value })} /></Block>
      <div className="agp-r agp-actrow ag-save"><button className="btn primary small" disabled={text === saved} onClick={() => void save()}>{t('Save rules')}</button></div>
    </Group>
    <Group title={<>{t('Lessons learned')}{lessons.length ? <> <span className="agp-count">{lessons.length}</span></> : null}</>}>
      {lessons.length ? lessons.map((lesson: any, index: number) => (
        <Row key={`${index}:${lesson.text}`} extra=" agp-lesson" label={<span className="agp-wrap">{lesson.text}</span>}>
          <button type="button" className="ag-x agp-x" title={t('Forget this lesson')} aria-label={t('Forget this lesson')} onClick={() => void run(async () => { await api(`/specialists/${agent.id}/lessons/${index}`, { method: 'DELETE' }); await refresh(); })}>{X}</button>
        </Row>
      )) : <Block><p className="agp-empty">{t`None yet. When you correct ${agent.name}, it keeps the lesson here.`}</p></Block>}
    </Group>
  </>;
}

function Work({ agent, snap, loop, options, chosen }: { agent: any; snap: any; loop: any; options: string[][]; chosen: Set<string> }) {
  const saveLoop = (data: Record<string, unknown>) => run(async () => { await put(agent, { loop: data }); await refresh(); });
  const next = loop.on && loop.lastAt ? new Date(new Date(loop.lastAt).getTime() + Number(loop.every) * 60000) : null;
  const nextIn = next ? Math.max(0, Math.round((next.getTime() - Date.now()) / 60000)) : null;
  const hours = { on: false, start: '08:00', end: '17:00', days: [1, 2, 3, 4, 5], ...(loop.hours || {}) }, offDuty = hours.on && !onShift(hours);
  const blind = loopFindsNothing(loop, agent.taskSources, (snap.config?.sources || []).map((source: any) => source.id));
  const status = blind ? t('On, but finds nothing: choose where its tasks come from above') : loop.on && offDuty ? t`Off duty until ${hours.start}` : loop.on ? (nextIn === null ? t('First check soon') : nextIn <= 0 ? t('Checking soon') : t`Next check in ${nextIn >= 60 ? `${Math.round(nextIn / 60)} h` : t`${nextIn} min`}`) : t('Off');
  const last = loop.lastAt ? t`Last ${new Date(loop.lastAt).toLocaleString(locale(), { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}` : '';
  const saveHours = (change: Record<string, unknown>) => saveLoop({ hours: { on: hours.on, start: hours.start, end: hours.end, days: hours.days, ...change } });
  const sources = (id: string, on: boolean) => run(async () => { const taskSources = options.map(([key]) => key).filter(key => key === id ? on : chosen.has(key)); await put(agent, { taskSources }); await refresh(); });
  const manager = (on: boolean) => run(async () => { await api(`/specialists/${agent.id}/manager`, { method: 'POST', data: { on } }); toast(on ? t`${agent.name} is now a manager.` : t`${agent.name} is no longer a manager.`); await refresh(); });
  return <>
    <Group title={t('Tasks come from')} note={chosen.size ? '' : t`Not set. ${agent.name} asks you before it looks for tasks.`}>
      {options.map(([id, label, hint]) => <Row key={id} label={label} sub={hint}><Toggle on={chosen.has(id)} label={label} change={on => sources(id, on)} /></Row>)}
    </Group>
    {agent.kind === 'main' ? null : <Group title={t('Task order')}><Row label={t('Manager')} sub={t('A manager may reorder any agent\'s line and move tasks between agents, like you can on the Tasks page.')}>{agent.remote ? <span className="agp-value">{agent.manager ? t('On') : t('Off')}</span> : <Toggle on={Boolean(agent.manager)} label={t('Manager')} change={manager} />}</Row></Group>}
    <Group title={t('Own loop')}>
      <Row label={t('Check tasks by itself')} sub={t`${agent.name} looks at its tasks and starts work on its own.`}><Toggle on={loop.on} label={t('Own loop')} change={on => saveLoop({ on })} /></Row>
      <div className={`agp-fold${loop.on ? '' : ' off'}`}>
        <Row label={t('How often')}><div className="agp-seg" role="radiogroup" aria-label={t('How often')}>{[15, 30, 60, 120, 240, 1440].map(minutes => <label key={minutes} title={everyLabel(minutes)}><input type="radio" name={`loop-every-${agent.id}`} value={minutes} checked={Number(loop.every) === minutes} onChange={() => void saveLoop({ every: minutes })} /><span>{STEP[minutes]}</span></label>)}</div></Row>
        <Block><label className="agp-blabel" htmlFor={`lp-prompt-${agent.id}`}>{t('On each check')}</label><textarea id={`lp-prompt-${agent.id}`} key={loop.prompt || ''} className="agp-text" rows={2} maxLength={2000} placeholder={t('Optional. For example: pick up QA issues first and test them in the browser.')} defaultValue={loop.prompt || ''} onBlur={event => { if (event.target.value !== (loop.prompt || '')) void saveLoop({ prompt: event.target.value }); }} /></Block>
        <Row extra=" agp-status" label={<>{loop.on ? <i className={`agp-dot${offDuty || blind ? ' rest' : ' on'}`} /> : null}{status}</>} sub={last}>
          <button type="button" className="btn small" onClick={() => void run(async () => { await api(`/specialists/${agent.id}/loop`, { method: 'POST', data: {} }); toast(t`${agent.name} is checking its tasks.`); await refresh(); })}>{t('Check now')}</button>
        </Row>
      </div>
    </Group>
    <Group title={t('Work hours')} note={hours.on && offDuty ? t`Off duty now until ${hours.start}.` : ''}>
      <Row label={t('Keep to work hours')} sub={t('During these hours the agent works. Off hours its loop pauses and scheduled messages wait.')}><Toggle on={hours.on} label={t('Work hours')} change={on => saveHours({ on })} /></Row>
      {hours.on ? <>
        <Row label={t('Hours')}><div className="agp-time"><input type="time" key={`s${hours.start}`} defaultValue={hours.start} aria-label={t('Starts at')} onChange={event => { if (event.target.value) void saveHours({ start: event.target.value }); }} /><span>{t('to')}</span><input type="time" key={`e${hours.end}`} defaultValue={hours.end} aria-label={t('Ends at')} onChange={event => { if (event.target.value) void saveHours({ end: event.target.value }); }} /></div></Row>
        <Row label={t('Days')}><div className="agp-seg agp-days" role="group" aria-label={t('Work days')}>{[1, 2, 3, 4, 5, 6, 0].map(day => <label key={day}><input type="checkbox" checked={hours.days.includes(day)} onChange={event => void saveHours({ days: event.target.checked ? [...hours.days, day] : hours.days.filter((item: number) => item !== day) })} /><span>{dayName(day)}</span></label>)}</div></Row>
      </> : null}
    </Group>
    <AlwaysOn agent={agent} />
    <Schedules agent={agent} snap={snap} />
  </>;
}

function AiChanges({ agent, log, called }: { agent: any; log: AiLogEntry[]; called: (setup: Partial<AiSetup>) => string }) {
  const [all, setAll] = useState(false), shown = all ? log : log.slice(0, 5);
  const when = (at: string) => new Date(at).toLocaleString(locale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const state = (entry: AiLogEntry) => entry.ended === 'undone' ? t('Undone') : entry.ended === 'person' ? t('You picked another') : entry.ended === 'waiting' ? t('Waits for an answer') : entry.ended ? t('Back after the task') : '';
  return <Group title={t('Model changes by managers')}>
    {shown.map(entry => <Row key={entry.id} label={t`${called(entry.from)} to ${called(entry.to)}`} sub={[entry.by, entry.title, entry.why && reasonText(entry.why), when(entry.at)].filter(Boolean).join(' · ')}>
      {entry.ended ? <span className="agp-value">{state(entry)}</span> : <button className="btn small" onClick={() => void undoAi(agent.id, entry.id)}>{t('Undo')}</button>}
    </Row>)}
    {log.length > shown.length ? <Row label=""><button className="btn small quiet" onClick={() => setAll(true)}>{t`Show all ${log.length}`}</button></Row> : null}
  </Group>;
}

function Setup({ agent, snap }: { agent: any; snap: any }) {
  const accounts = useQuery({ queryKey: ['agents-accounts'], queryFn: () => api<any>('/agents'), staleTime: 60_000 });
  const ai = aiId(agent.provider), choicesOfAi = snap.choices?.providers?.[ai] || snap.choices || {};
  const origin = agent.cloneOf ? (snap.specialists || []).find((item: any) => item.id === agent.cloneOf) : null;
  const profiles = [{ value: '', label: t('Same as everyone'), hint: t('The account chosen at the bottom left') }, ...((accounts.data?.[ai]?.profiles) || []).filter((item: any) => item.loggedIn && (!item.sameAs || item.profile === (agent.profile || ''))).map((item: any) => ({ value: item.profile, label: item.account || item.label, hint: [item.label, item.plan].filter(Boolean).join(' · ') }))];
  const provider = (value: string) => run(async () => { if (agent.provider === value || !await confirmAiSwitch(agent.name, value)) return; await put(agent, { provider: value }); toast(t`${agent.name} now runs on ${aiName(value)}.`); await refresh(); });
  const profile = (value: string) => run(async () => { await put(agent, { profile: value }); toast(value ? t('This agent now uses that Claude account.') : t('This agent uses the same account as everyone.')); await refresh(); });
  const model = (value: string) => run(async () => { await put(agent, { rules: agent.rules, unsure: agent.unsure || [], model: value }); toast(t('Model saved.')); await refresh(); });
  const where = agent.kind !== 'main', called = (setup: Partial<AiSetup>) => aiText(snap, setup), log: AiLogEntry[] = agent.aiLog || [];
  const keep = (value: boolean) => run(async () => { await put(agent, { keepModel: value }); toast(value ? t`${agent.name} now always uses its own model.` : t('Managers may pick the model again.')); await refresh(); });
  return <>
    <Group title={t('AI')} note={t('Switching starts fresh with a summary of the chat.')}>
      <Row label="AI"><Picker id="sp-provider" label="AI" value={ai} onChange={value => void provider(value)} items={aiChoices().map((item: any) => ({ value: item.id, label: item.label, hint: item.hint }))} /></Row>
      <Row label={t('Account')}><Picker id="sp-profile" label={t('Account')} value={agent.profile || ''} onChange={value => void profile(value)} items={profiles} /></Row>
      <Row label={<span id="sp-model-name">{t('Model')}</span>}><ModelPick id="sp-model" labelId="sp-model-name" ai={ai} aiLabel={aiName(ai)} value={agent.model || ''} models={choicesOfAi.models || []} error={choicesOfAi.modelsError} lead={[{ value: '', label: t('Default'), hint: t('The model set in Settings') }]} onChange={value => void model(value)} /></Row>
      {agent.taskAi ? <Row label={t('Used now')} sub={t('For the task it is on. After it, back to its own model.')}><span className="agp-value">{called(agent.taskAi)}</span></Row> : null}
      {where && !agent.shadowOf ? <Row label={t`Always ${called({ provider: ai, model: agent.model })}`} sub={t('Managers never pick another model, not even for one task.')}><Toggle on={Boolean(agent.keepModel)} label={t`Always ${called({ provider: ai, model: agent.model })}`} change={keep} /></Row> : null}
    </Group>
    {log.length ? <AiChanges agent={agent} log={log} called={called} /> : null}
    {where || agent.remote || agent.noCloud ? <Group title={t('Where it works')} note={agent.pinned ? t('Set in Settings, Projects.') : ''}>
      {where ? <WhereRows agent={agent} snap={snap} /> : null}
      {agent.remote && !agent.pinned ? <Row label={t('Move')}><button className="btn small" onClick={() => void run(() => moveAgent(agent))}>{t('Move to this computer')}</button></Row> : null}
      {agent.noCloud ? <Row label={t('Cloud')}><span className="agp-value">{t('Kept out of the cloud')}</span></Row> : null}
    </Group> : null}
    {where ? <Group><Row label={t`Remove ${agent.name}`} sub={t`Created by ${agent.createdBy || t('you')}${origin ? t`, copied from ${origin.name}` : ''}.`}><button className="btn small danger" onClick={() => void run(() => removeAgent(agent))}>{t('Remove')}</button></Row></Group> : null}
  </>;
}

export function AgentPage({ id }: { id: string }) {
  const { data: snap } = useSnapshot() as { data: any };
  if (!snap) return null;
  const agent = id === 'main' ? snap.mainAgent : (snap.specialists || []).find((item: any) => item.id === id);
  if (!agent) return <Stage title={t('Agent')} meta=""><div className="empty"><h2>{t('That agent is gone.')}</h2></div></Stage>;
  return <Stage title={agent.name} meta={[providerName(agent.provider), agent.projectSlug].filter(Boolean).join(' · ')} top><AgentProfile agent={agent} snap={snap} /></Stage>;
}

// The profile over the current screen (L658): read or change an agent and close it, right where you were. A sheet on a phone.
export function ProfilePop() {
  const { data: snap } = useSnapshot() as { data: any };
  const { id, close } = useProfilePop();
  const open = useClassicOpen();
  const sheet = useRef<HTMLDivElement>(null);
  const agent = !snap || !id ? null : id === 'main' ? snap.mainAgent : (snap.specialists || []).find((item: any) => item.id === id);
  useEffect(() => {
    if (!id) return;
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape' && !document.querySelector('.dialog-back')) { event.stopPropagation(); close(); } };
    document.addEventListener('keydown', key, true); sheet.current?.focus();
    return () => document.removeEventListener('keydown', key, true);
  }, [id, close]);
  useEffect(() => { if (id && snap && !agent) close(); }, [id, snap, agent, close]);
  if (!agent) return null;
  return (
    <div className="agp-pop" onMouseDown={event => { if (event.target === event.currentTarget) close(); }}>
      <div ref={sheet} className="agp-pop-sheet" role="dialog" aria-modal="true" aria-label={t`${agent.name}'s profile`} tabIndex={-1}>
        <div className="agp-pop-bar">
          <span className="agp-pop-grip" aria-hidden="true" />
          <button type="button" className="btn small" onClick={() => { close(); open('specialist', agent.id); }}>{t('Open the full profile')}</button>
          <button type="button" className="icon-btn agp-pop-x" onClick={close} aria-label={t('Close')} title={t('Close (Esc)')}><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg></button>
        </div>
        <div className="agp-pop-scroll"><AgentProfile agent={agent} snap={snap} /></div>
      </div>
    </div>
  );
}

function AgentProfile({ agent, snap }: { agent: any; snap: any }) {
  const { tab, setTab } = useAgentUi();
  const loop = { on: true, every: 60, prompt: '', ...(agent.loop || {}) };
  const chosen = new Set<string>(agent.taskSources || []), options: string[][] = [['local', t('Rex Desk tasks'), t('Kept here, made by you or the agents')], ...(snap.config?.sources || []).map((source: any) => [source.id, source.name, t`${connectorName(source.type)} tasks`])];
  const tabId = ['about', 'notes', 'work', 'better', 'setup'].includes(tab) ? tab : 'about';
  const fact = (label: string, value: React.ReactNode) => <div className="agp-fact" key={label}><span>{label}</span><b>{value}</b></div>;
  return (
      <div data-feature="agent-page" className="page ag agp" data-agent={agent.id}>
        <Head agent={agent} loop={loop} />
        <nav className="agp-tabs" role="tablist" aria-label={t('Profile sections')}>{[['about', t('Profile')], ['notes', t('Soul and memory')], ['work', t('Work')], ['better', t('Getting better')], ['setup', t('Setup')]].map(([key, label]) => (
          <button key={key} type="button" role="tab" aria-selected={tabId === key} className={tabId === key ? 'on' : ''} onClick={() => setTab(key)}>{label}{key === 'work' && loop.on ? <span className="agp-live" title={t('Own loop is on')} /> : null}</button>
        ))}</nav>
        <div className="agp-cols">
          <div className="agp-body" role="tabpanel">
            {tabId === 'notes' ? <NotesSection agent={agent} /> : tabId === 'work' ? <Work agent={agent} snap={snap} loop={loop} options={options} chosen={chosen} /> : tabId === 'setup' ? <Setup agent={agent} snap={snap} /> : tabId === 'better' ? <GettingBetter agent={agent.id} /> : <About agent={agent} />}
          </div>
          <aside className="agp-aside"><section className="agp-grp"><h2 className="agp-gh">{t('Where and how it works')}</h2><div className="agp-list agp-facts">
            {fact(t('Where it works'), agent.pinned || agent.follows === false ? t('Stays here') : t('Follows you'))}
            {fact(t('Computer'), agent.device || t('This computer'))}
            {fact('AI', `${providerName(agent.provider)}${agent.model ? ` · ${agent.model}` : ''}`)}
            {agent.projectPath ? fact(t('Main folder'), <code className="agp-code" title={agent.projectPath}>{agent.projectPath}</code>) : null}
            {fact(t('Check tasks by itself'), loop.on ? everyLabel(loop.every) : t('Off'))}
            {fact(t('Tasks come from'), options.filter(([key]) => chosen.has(key)).map(([, label]) => label).join(', ') || t('Not set'))}
          </div></section></aside>
        </div>
      </div>
  );
}
