import { useEffect, useLayoutEffect, useState } from 'react';
import { t } from '../../lib/i18n';
import { api } from '../../lib/api';
import { queryClient, useSnapshot } from '../../lib/query';
import { markdown } from '../../lib/rich';
import { useUi } from '../../lib/ui-store';
import type { Snapshot } from '../../lib/types';
import { show, startCard, terminalsHere, useTerminals } from '../../lib/terminals';
import { settle } from '../terminal/place';
import '../../styles/terminal.css';

// Two cards an agent can put in front of the person: a file to fill in (desk_edit_file, like an .env key), and a command to
// run or a sign-in (desk_sign_in).
export type CardItem = { id: string; runId?: string; kind: string; title?: string; cloudCopy?: boolean; remote?: string; request?: { path?: string; keys?: string[]; exists?: boolean; lockKey?: string; purpose?: string; command?: string; cwd?: string; program?: string } };
type Snap = Omit<Snapshot, 'tasks'> & { devices?: { self?: { name?: string } }; tasks?: { id: string; title?: string; titleEn?: string }[] };
const say = (text: string, bad = false) => useUi.getState().say(text, bad);
const refresh = () => queryClient.refetchQueries({ queryKey: ['state'] });
const run = (job: () => Promise<unknown>) => void job().catch((error: Error) => say(error.message, true));
function runTitle(snap: Snap | undefined, runId?: string) {
  const found = (snap?.runs || []).find(item => item.id === runId) as ({ id: string; taskId?: string; title?: string; branch?: string } | undefined);
  const task = found?.taskId ? (snap?.tasks || []).find(item => item.id === found.taskId) : null;
  return task?.titleEn || found?.title || found?.branch || t`Run ${String(found?.id || '').slice(0, 8)}`;
}
const deviceOf = (snap: Snap | undefined, item: CardItem) => (snap?.specialists || []).find(agent => agent.id === (snap?.runs || []).find(run => run.id === item.runId)?.specialistId)?.device || t('the agent\'s computer');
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
  const device = deviceOf(snap, item);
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

// A phone or another computer comes in by another name than this computer's own.
const atComputer = () => ['127.0.0.1', 'localhost'].includes(location.hostname);
export function SignInCard({ item }: { item: CardItem }) {
  const snap = useSnapshot().data as Snap | undefined, title = runTitle(snap, item.runId), runs = item.request?.purpose === 'run', { command = '', cwd = '', program = '' } = item.request || {};
  const { terms, active, shown } = useTerminals(), mine = terms.find(term => term.about?.ask === item.id && term.state === 'open');
  const [busy, setBusy] = useState(false), elsewhere = Boolean(item.remote || item.cloudCopy), far = elsewhere || !atComputer();
  const running = Boolean(mine);
  useLayoutEffect(settle, [running]);
  useEffect(() => () => { requestAnimationFrame(settle); }, []);
  const start = async () => { setBusy(true); await startCard(item.id); setBusy(false); };
  const copy = () => void navigator.clipboard.writeText(command).then(() => say(t('Command copied.')), () => say(t('This could not be copied.'), true));
  const finish = () => run(async () => { await api(`/interactions/${item.id}/answer`, { method: 'POST', data: { action: 'accept', content: {} } }); say(t('Thanks. The agent checks it and goes on.')); await refresh(); });
  const skip = () => run(async () => { await api(`/interactions/${item.id}/answer`, { method: 'POST', data: { action: 'decline' } }); await refresh(); });
  const over = <><button type="button" className="btn small" onClick={finish}>{runs ? t('Done') : t('I\'m signed in')}</button><button type="button" className="btn small" onClick={skip}>{t('Not now')}</button></>;
  if (mine) {
    const seen = shown && active === mine.id;
    return (
      <div className="card ask scard one" role="status">
        <b>{runs ? seen ? t('Running in the terminal above') : t('Running in your terminal') : seen ? t('Waiting for you to sign in, above') : t('Waiting for you to sign in')}</b>
        {seen ? null : <button type="button" className="send-btn wide" onClick={() => show(mine.id)}>{t('Show it')}</button>}{over}
      </div>
    );
  }
  return (
    <div className="card ask scard">
      <div className="qhead"><span className="qdot" />{runs ? t`Your agent needs you to run this · ${title}` : t`Sign-in needed · ${title}`}</div>
      <Md text={String(item.title || '')} />
      <div className="scmd"><code>{command}</code></div>
      {cwd ? <p className="fnote" title={cwd}>{t`Folder: ${cwd}`}</p> : null}
      {program ? <p className="fnote" title={program}>{t`Starts ${program}`}</p> : null}
      <p className="fnote">{far ? t`Open Rex Desk on ${elsewhere ? deviceOf(snap, item) : snap?.devices?.self?.name || t('your computer')} to do this. It waits for you there.`
        : !terminalsHere() ? t('The Rex Desk app runs this with one press. Here, copy it into a terminal of this computer.')
        : runs ? t('Runs in a terminal here in Rex Desk. Do what it asks.') : t('Runs in a terminal here in Rex Desk. The sign-in stays on this computer, so every agent can use it.')}</p>
      <div className="row">
        {far ? <button type="button" className="btn small" onClick={skip}>{t('Not now')}</button>
          : <>{terminalsHere() ? <button type="button" className="send-btn wide" disabled={busy} onClick={() => void start()}>{runs ? t('Run') : t('Sign in')}</button> : <button type="button" className="send-btn wide" onClick={copy}>{t('Copy command')}</button>}{over}</>}
      </div>
    </div>
  );
}
