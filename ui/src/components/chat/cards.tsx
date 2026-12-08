import { useEffect, useState } from 'react';
import { t } from '../../lib/i18n';
import { api } from '../../lib/api';
import { queryClient, useSnapshot } from '../../lib/query';
import { markdown } from '../../lib/rich';
import { useUi } from '../../lib/ui-store';
import type { Snapshot } from '../../lib/types';

// Two cards an agent can put in front of the person: a file to fill in (desk_edit_file, like an .env key), and a command to
// run or a sign-in (desk_sign_in).
export type CardItem = { id: string; runId?: string; kind: string; title?: string; cloudCopy?: boolean; request?: { path?: string; keys?: string[]; exists?: boolean; lockKey?: string; purpose?: string; command?: string } };
type Snap = Omit<Snapshot, 'tasks'> & { tasks?: { id: string; title?: string; titleEn?: string }[] };
const say = (text: string, bad = false) => useUi.getState().say(text, bad);
const refresh = () => queryClient.refetchQueries({ queryKey: ['state'] });
const run = (job: () => Promise<unknown>) => void job().catch((error: Error) => say(error.message, true));
function runTitle(snap: Snap | undefined, runId?: string) {
  const found = (snap?.runs || []).find(item => item.id === runId) as ({ id: string; taskId?: string; title?: string; branch?: string } | undefined);
  const task = found?.taskId ? (snap?.tasks || []).find(item => item.id === found.taskId) : null;
  return task?.titleEn || found?.title || found?.branch || t`Run ${String(found?.id || '').slice(0, 8)}`;
}
const isEnv = (file: string) => /(^|[\\/])\.env(\.[\w.-]+)?$|\.env$/i.test(file);
const secretKey = (key: string) => /key|secret|token|passw|pwd|auth|credential|private|cookie|session/i.test(key);
const envLine = (line: string) => /^(\s*(?:export\s+)?)([A-Za-z_][\w.-]*)(\s*=\s*)(.*)$/.exec(line);
const Md = ({ text }: { text: string }) => <div className="qtext md" dangerouslySetInnerHTML={{ __html: markdown(text) }} />;

// What was typed stays while the card redraws, per card.
type FileState = { loading: boolean; content: string; mode: 'fields' | 'text'; shown: Set<number>; keys: string[]; exists?: boolean; error?: string; remote?: boolean };
const files = new Map<string, FileState>();
function startState(item: CardItem): FileState {
  // On another computer: only the keys the agent asked for, empty; what is typed is locked here and saved on the agent's computer.
  if (item.cloudCopy) { const keys = item.request?.keys || []; return { loading: false, remote: true, content: keys.map(key => `${key}=`).join('\n'), mode: 'fields', shown: new Set(), keys, exists: item.request?.exists, error: keys.length && item.request?.lockKey ? '' : t`Open this file on the computer the agent works on to fill it in.` }; }
  return { loading: true, content: '', mode: isEnv(item.request?.path || '') ? 'fields' : 'text', shown: new Set(), keys: [] };
}

export function FileCard({ item }: { item: CardItem }) {
  const snap = useSnapshot().data as Snap | undefined;
  const [state, setState] = useState<FileState>(() => files.get(item.id) || startState(item));
  const put = (patch: Partial<FileState>) => setState(old => { const next = { ...old, ...patch }; files.set(item.id, next); return next; });
  useEffect(() => {
    if (!state.loading) return;
    api<{ content: string; exists?: boolean; keys?: string[] }>(`/interactions/${item.id}/file`).then(file => {
      let content = file.content;
      const present = new Set(content.split('\n').map(envLine).filter(Boolean).map(match => match![2]));
      const missing = (file.keys || []).filter(key => !present.has(key));
      if (missing.length && state.mode === 'fields') content = `${content}${content && !content.endsWith('\n') ? '\n' : ''}${missing.map(key => `${key}=`).join('\n')}\n`;
      put({ loading: false, content, exists: file.exists, keys: file.keys || [] });
    }, (error: Error) => put({ loading: false, error: error.message }));
  }, [item.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const file = item.request?.path || '', title = runTitle(snap, item.runId);
  const setLine = (index: number, value: string) => {
    const lines = state.content.split('\n'), match = envLine(lines[index]); if (!match) return;
    const quote = /^(["']).*\1$/.exec(match[4])?.[1] || (/[\s#]/.test(value) ? '"' : '');
    lines[index] = `${match[1]}${match[2]}${match[3]}${quote}${value}${quote}`; put({ content: lines.join('\n') });
  };
  const toggleShown = (index: number) => { const shown = new Set(state.shown); if (!shown.delete(index)) shown.add(index); put({ shown }); };
  const done = () => { files.delete(item.id); (document.activeElement as HTMLElement | null)?.blur?.(); };
  const save = (event: React.FormEvent) => {
    event.preventDefault(); if (state.loading) return;
    if (state.remote) {
      const values = Object.fromEntries(state.content.split('\n').map(envLine).filter(Boolean).map(match => [match![2], match![4].replace(/^(["'])(.*)\1$/, '$2')]).filter(([, value]) => value.trim()));
      run(async () => { await api(`/interactions/${item.id}/sealed`, { method: 'POST', data: { values } }); done(); say(t('Sent locked. It is saved on the agent\'s computer.')); await refresh(); });
      return;
    }
    run(async () => { await api(`/interactions/${item.id}/file`, { method: 'POST', data: { content: state.content } }); done(); say(t('File saved.')); await refresh(); });
  };
  let body;
  if (state.loading) body = <p className="muted">{t`Opening the file…`}</p>;
  else if (state.error) body = <p className="fbad">{state.error}</p>;
  else if (state.mode === 'fields') {
    const rows = state.content.split('\n').map((line, index) => [index, envLine(line)] as const).filter(([, match]) => match);
    body = rows.length ? <div className="frows">{rows.map(([index, match]) => {
      const key = match![2], value = match![4].replace(/^(["'])(.*)\1$/, '$2'), hidden = secretKey(key) && !state.shown.has(index), wanted = state.keys.includes(key);
      return (
        <label key={index} className={`frow${wanted ? ' wanted' : ''}`}><span className="fkey">{key}{wanted ? <small>{t`asked for`}</small> : null}</span>
          <span className="fval"><input type={hidden ? 'password' : 'text'} value={value} onChange={event => setLine(index, event.target.value)} autoComplete="off" spellCheck={false} placeholder={wanted ? t('Paste the value here') : 'empty'} />
            {secretKey(key) ? <button type="button" className="btn small quiet" onClick={() => toggleShown(index)}>{hidden ? t('Show') : t('Hide')}</button> : null}</span></label>
      );
    })}</div> : <p className="muted">{t`No KEY=value lines yet. Switch to text to write the file.`}</p>;
  } else body = <textarea className="ftext" spellCheck={false} value={state.content} onChange={event => put({ content: event.target.value })} />;
  const device = (snap?.specialists || []).find(agent => agent.id === (snap?.runs || []).find(item2 => item2.id === item.runId)?.specialistId)?.device || t('the agent\'s computer');
  return (
    <form className="card ask fcard" onSubmit={save}>
      <div className="qhead"><span className="qdot" />{t`File to fill in · ${title}`}</div>
      <Md text={String(item.title || '')} />
      <div className="fpath"><code title={file}>{file}</code>{state.exists === false ? <span className="chip">{t`new file`}</span> : null}
        {!state.loading && !state.error && !state.remote && isEnv(file) ? <button type="button" className="btn small quiet" onClick={() => put({ mode: state.mode === 'fields' ? 'text' : 'fields' })}>{state.mode === 'fields' ? t('Edit as text') : t('Edit as fields')}</button> : null}</div>
      {body}
      <p className="fnote">{state.remote ? t`Locked on this computer so only ${device} can read it, then saved there. ${title} sees only which keys have a value, never what you type.` : t`Saved straight to this computer. ${title} sees only which keys have a value, never what you type.`}</p>
      <div className="row"><button className="send-btn wide" disabled={state.loading || Boolean(state.error)}>{t`Save file`}</button>
        <button type="button" className="btn small" onClick={() => run(async () => { await api(`/interactions/${item.id}/answer`, { method: 'POST', data: { action: 'decline' } }); files.delete(item.id); say(t('Closed without saving.')); await refresh(); })}>{t`Close without saving`}</button></div>
    </form>
  );
}

const opened = new Set<string>();
export function SignInCard({ item }: { item: CardItem }) {
  const snap = useSnapshot().data as Snap | undefined;
  const [open, setOpen] = useState(opened.has(item.id)), title = runTitle(snap, item.runId), runs = item.request?.purpose === 'run';
  const start = () => run(async () => { await api(`/interactions/${item.id}/terminal`, { method: 'POST', data: {} }); opened.add(item.id); setOpen(true); say(runs ? t('Running. When it is finished, press Done.') : t('Terminal opened. Sign in there, then press "I\'m signed in".')); });
  const finish = () => run(async () => { await api(`/interactions/${item.id}/answer`, { method: 'POST', data: { action: 'accept', content: {} } }); say(t('Thanks. The agent checks it and goes on.')); await refresh(); });
  const skip = () => run(async () => { await api(`/interactions/${item.id}/answer`, { method: 'POST', data: { action: 'decline' } }); await refresh(); });
  return (
    <div className="card ask scard">
      <div className="qhead"><span className="qdot" />{runs ? t`Your agent needs you to run this · ${title}` : t`Sign-in needed · ${title}`}</div>
      <Md text={String(item.title || '')} />
      <div className="scmd"><code>{item.request?.command || ''}</code></div>
      <p className="fnote">{runs ? t`No terminal needed: Run opens a window on this computer with this command running. Do what it asks, then press Done.` : t`Opens a terminal on this computer running this command. Sign in there; the tool keeps the sign-in on this computer, so every agent can use it.`}</p>
      <div className="row">
        <button type="button" className="send-btn wide" onClick={start}>{runs ? (open ? t('Run again') : t('Run')) : open ? t('Open the terminal again') : t('Open terminal')}</button>
        <button type="button" className={`btn small ${open ? 'primary' : ''}`} onClick={finish}>{runs ? t`Done` : t`I'm signed in`}</button>
        <button type="button" className="btn small" onClick={skip}>{t`Not now`}</button>
      </div>
    </div>
  );
}
