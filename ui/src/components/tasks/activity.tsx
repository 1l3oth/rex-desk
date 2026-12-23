import { useState, type ReactNode } from 'react';
import { t } from '../../lib/i18n';
import { attachedFiles } from '../../lib/chat';
import { stepText, timelineEvents } from '../../lib/playbook';
import { markdown } from '../../lib/rich';
import type { Agent, Artifact, Playbook, Snapshot, Task } from '../../lib/task-types';
import { Av } from '../../classic/av';
import { openPage } from '../chat/viewer';
import { Files } from '../chat/items';
import { ICONS } from '../controls';
import { BigFace, ago, dayTime } from './bits';

const SHOWN = 6;
const Md = ({ text }: { text: string }) => <div className="md" dangerouslySetInnerHTML={{ __html: markdown(text) }} />;
const Time = ({ at }: { at?: string }) => at ? <time dateTime={at} title={dayTime(at)}>{ago(at)}</time> : null;
/** A translated line with one name in it in bold, wherever the language puts it. */
function Bold({ line, name }: { line: string; name: string }) {
  const at = name ? line.indexOf(name) : -1;
  return at < 0 ? <>{line}</> : <>{line.slice(0, at)}<b>{name}</b>{line.slice(at + name.length)}</>;
}

function Proof({ item }: { item: Artifact }) {
  const url = `/artifacts/${item.runId}/${encodeURIComponent(item.file)}`, type = item.type || '';
  const result = item.result || (/^Passing/.test(item.title || '') ? 'passed' : /^Failing/.test(item.title || '') ? 'failed' : '');
  const look = /^image\//.test(type) ? <img src={url} alt={item.title || item.file} loading="lazy" /> : /^video\//.test(type) ? <video src={url} preload="metadata" muted /> : null;
  return (
    <figure className="lt-ev">
      <a className={look ? '' : 'file'} href={url} target="_blank" rel="noopener noreferrer" onClick={event => { if (item.page) { event.preventDefault(); openPage(url, item.title || undefined); } }}>{look || <><b>{(item.file.split('.').pop() || 'file').toUpperCase()}</b>{t('Open')}</>}</a>
      <figcaption>{result === 'passed' || result === 'failed' ? <><b className={result}>{result === 'passed' ? t('Passed') : t('Failed')}</b> · </> : null}{item.title || item.file}{item.note ? <small>{item.note}</small> : null}</figcaption>
    </figure>
  );
}

type Item = { key: string; at: string; face?: ReactNode; icon?: ReactNode; body: ReactNode };
const opened: Record<string, boolean> = {};

/** Everything that happened to a task as one line of time, newest last: comments, test proof, and its moves. */
export function Activity({ snap, task, book }: { snap: Snapshot; task: Task; book?: Playbook | null }) {
  const [all, setAll] = useState(Boolean(opened[task.id]));
  const agents = [snap.mainAgent, ...(snap.specialists || [])].filter((item): item is Agent => Boolean(item));
  const nameOf = (by = '') => /^(you|person|the person)$/i.test(by) ? t('You') : by;
  const said = (key: string, by: string, at: string, body: ReactNode): Item => {
    const agent = agents.find(item => item.name === by), name = nameOf(by) || t('Someone');
    return { key, at, face: agent ? <BigFace agent={agent} snap={snap} /> : <span className="tsk-face"><Av name={name} /></span>, body: <><b>{name}</b><Time at={at} />{body}</> };
  };
  const moved = (step: { to: string; at?: string; by?: string }, index: number): Item | null => {
    const found = book?.steps?.find(item => item.id === step.to); if (!found) return null;
    const name = stepText(found.name), by = agents.find(item => item.name === step.by)?.name || (step.by === 'you' ? t('you') : '');
    return { key: `s${index}`, at: step.at || '', icon: ICONS.step, body: <><Bold line={by ? t`Moved to ${name} by ${by}` : t`Moved to ${name}`} name={name} /><Time at={step.at} /></> };
  };
  const runs = new Set((snap.runs || []).filter(run => run.taskId === task.id).map(run => run.id));
  const maker = nameOf(task.createdBy || 'you'), made = task.local ? t`${maker} added this task` : '';
  const items: Item[] = [
    ...(made ? [{ key: 'made', at: task.createdAt || '', icon: ICONS.plus, body: <><Bold line={made} name={maker} /><Time at={task.createdAt} /></> }] : []),
    ...(task.comments || []).filter(item => item && (item.text || item.content || item.body)).map((item, index) => {
      const text = String(item.text || item.content || item.body).slice(0, 8000);
      return said(`c${index}`, item.by || item.author || item.name || '', item.at || item.createdAt || item.date || '', <><Files text={text} part="top" /><Md text={attachedFiles(text).text} /><Files text={text} part="cards" /></>);
    }),
    ...(snap.artifacts || []).filter(item => item.taskId === task.id || runs.has(item.runId)).slice(0, 60).map(item => said(`e${item.runId}/${item.file}`, item.from || '', item.createdAt || '', <Proof item={item} />)),
    ...(task.stepHistory || []).map(moved).filter((item): item is Item => Boolean(item)),
    ...timelineEvents(task, snap.teamTasks).map((event, index): Item => ({ key: `t${index}`, at: event.at, icon: ICONS.step, body: <>{event.text}<Time at={event.at} /></> })),
  ].sort((a, b) => a.at.localeCompare(b.at));
  const early = all ? 0 : items.length - SHOWN > 1 ? items.length - SHOWN : 0;
  return (
    <section className="lt-sec">
      <h3>{t('Activity')}</h3>
      {items.length ? <ol className="lt-act">
        {early ? <li><span className="lt-mark">{ICONS.dots}</span><button type="button" className="ctl text" onClick={() => { opened[task.id] = true; setAll(true); }}>{t`Show ${early} earlier`}</button></li> : null}
        {items.slice(early).map(item => <li key={item.key} className={item.icon ? 'move' : ''}>{item.icon ? <span className="lt-mark">{item.icon}</span> : item.face}<div>{item.body}</div></li>)}
      </ol> : <p className="lt-quiet">{t('Nothing yet. Comments and test results show here.')}</p>}
    </section>
  );
}
