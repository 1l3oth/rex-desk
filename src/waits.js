import { execFile, spawn } from 'node:child_process';
import { existsSync, statSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { guardTool } from './app-guard.js';
import { defaultModeFor } from './choices.js';
import { subscriptionEnv } from './runners.js';

export const WAIT_DEFAULT_MINUTES = 60;
export const WAIT_MAX_MINUTES = 360;
export const WAIT_CHECK_MS = 30000;
export const WAIT_RULE = 'When you end a turn on something still running (a GitHub Actions run or build, a background command, a test run), name it with desk_wait first: Rex Desk wakes you with the result when it ends. Start a long test run or build with desk_job (in Full access): it outlives your turn and wakes you when it ends.';
const KINDS = new Set(['ci', 'process', 'file']);
const now = () => new Date().toISOString();

export function githubRun({ id, repo = '', cwd = '' }) {
  const args = ['run', 'view', String(id), '--json', 'status,conclusion,displayTitle,workflowName,url', ...(repo ? ['-R', repo] : [])];
  return new Promise((resolve, reject) => execFile('gh', args, { cwd: cwd || undefined, timeout: 30000, windowsHide: true }, (error, stdout, stderr) => {
    if (error) return reject(new Error(String(stderr || error.message).trim().split('\n')[0]));
    try { resolve(JSON.parse(stdout)); } catch { reject(new Error('gh gave no run details.')); }
  }));
}
const stopTree = pid => { try { if (process.platform === 'win32') execFile('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true }, () => {}); else process.kill(-pid, 'SIGTERM'); } catch {} };
const alive = pid => { try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; } };

export function waitFromReply(text) {
  const value = String(text || '');
  if (!/(still (running|going|in progress)|in progress|is running|are running|waiting (on|for)|report (back|when|once)|when (it|ci|the build) (finishes|ends|is done)|once (it|ci|the build) (finishes|ends|is done)|not live yet)/i.test(value)) return null;
  const link = value.match(/github\.com\/([\w.-]+\/[\w.-]+)\/actions\/runs\/(\d{6,})/i);
  if (link) return { kind: 'ci', id: link[2], repo: link[1] };
  const named = value.match(/\b(?:run|build|CI run|workflow run)\s*#?\(?(\d{9,})\b/i) || value.match(/\(run (\d{9,})\)/i);
  return named ? { kind: 'ci', id: named[1], repo: '' } : null;
}

export class Waits {
  constructor(desk, { checkRun = githubRun } = {}) { this.desk = desk; this.store = desk.store; this.checkRun = checkRun; this.checking = false; this.timer = null; }
  start(every = WAIT_CHECK_MS) { this.stop(); this.timer = setInterval(() => void this.check().catch(() => {}), every); this.timer.unref?.(); }
  stop() { if (this.timer) clearInterval(this.timer); this.timer = null; }

  open(runId = '') { return this.store.list('wait').filter(item => item.state === 'open' && (!runId || item.runId === runId)); }
  label(item) { return item.kind === 'ci' ? `CI run ${item.id}` : item.kind === 'process' ? `process ${item.id}` : `file ${path.basename(item.id)}`; }

  folders(run) {
    const agent = this.store.get('specialist', run.roomAgent || run.specialistId || '');
    return [run.cwd, run.worktree, run.projectPath, agent ? this.desk.specialists.folder(agent) : ''].filter(Boolean);
  }

  add(runId, { kind, id, repo = '', note = '', minutes = WAIT_DEFAULT_MINUTES, by = 'agent' }) {
    const run = this.desk.run(runId);
    if (!KINDS.has(kind)) throw new Error('Say what you wait on: ci (a GitHub Actions run or build), process (a process id) or file (a file a background command writes when it ends).');
    const ref = String(id || '').trim();
    if (kind === 'ci' && !/^\d{3,}$/.test(ref)) throw new Error('For ci, give the GitHub Actions run number, like 47505979805.');
    if (kind === 'process' && !/^\d+$/.test(ref)) throw new Error('For process, give its process id (pid).');
    if (kind === 'file' && !path.isAbsolute(ref)) throw new Error('For file, give the full path of the file the background command writes when it ends.');
    if (repo && !/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error('repo is owner/name, like octo/app.');
    const limit = Math.min(WAIT_MAX_MINUTES, Math.max(1, Math.round(Number(minutes) || WAIT_DEFAULT_MINUTES)));
    const same = this.open(runId).find(item => item.kind === kind && item.id === ref);
    if (same) return this.view(same);
    const cwd = kind === 'ci' ? (this.folders(run).find(folder => existsSync(path.join(folder, '.git'))) || '') : '';
    const taskId = this.desk.stepTask?.(runId) || '';
    const item = { key: crypto.randomUUID(), runId, kind, id: ref, repo, cwd, note: String(note || '').trim().slice(0, 300), by, taskId,
      state: 'open', createdAt: now(), until: new Date(Date.now() + limit * 60000).toISOString(), minutes: limit,
      ...(kind === 'file' && existsSync(ref) ? { fileAt: statSync(ref).mtimeMs } : {}) };
    this.store.put('wait', item.key, item);
    this.mark(item, true);
    this.store.event(runId, 'status', { text: `Waiting on ${this.label(item)}. This chat carries on by itself when it ends (at most ${limit} minutes).` }, true);
    return this.view(item);
  }
  view(item) { return { waiting: true, on: this.label(item), until: item.until, note: 'End your turn now. Rex Desk wakes this chat with the result when it ends or the time limit runs out. Do not poll it yourself.' }; }

  mark(item, on) {
    const task = item.taskId && this.store.get('task', item.taskId); if (!task) return;
    const others = this.open().filter(other => other.taskId === item.taskId && other.key !== item.key);
    const shown = on ? item : others[0];
    this.store.put('task', task.id, { ...task, waitingOn: shown ? { label: this.label(shown), until: shown.until, kind: shown.kind } : undefined, updatedAt: now() });
  }

  turnEnded(runId) {
    const run = this.store.get('run', runId); if (!run || run.state === 'failed' || run.state === 'stopped') return null;
    const text = this.store.events(runId, { visible: true, limit: 30 }).filter(event => event.kind === 'agent-text' && event.text).at(-1)?.text;
    const found = waitFromReply(text); if (!found) return null;
    // A run this chat already waited on is never read from a reply again: it would wake the chat every 30 seconds.
    if (this.store.list('wait').some(item => item.runId === runId && item.kind === found.kind && item.id === found.id)) return null;
    try { return this.add(runId, { ...found, by: 'reply', note: 'Read from the reply' }); } catch { return null; }
  }
  waiting(runId) { return this.open(runId).length > 0; }

  async check(at = Date.now()) {
    if (this.checking || this.desk.closed) return; this.checking = true;
    try {
      for (const item of this.open()) {
        const fresh = this.store.get('wait', item.key); if (!fresh || fresh.state !== 'open') continue;
        if (!this.store.get('run', fresh.runId)) { this.store.put('wait', fresh.key, { ...fresh, state: 'dropped', endedAt: now() }); this.mark(fresh, false); continue; }
        let result = null;
        try { result = await this.look(fresh); } catch (error) { result = null; this.store.put('wait', fresh.key, { ...fresh, lastError: error.message }); }
        if (result) { this.end(fresh, 'done', result); continue; }
        if (at >= Date.parse(fresh.until)) this.end(this.store.get('wait', fresh.key) || fresh, 'timeout', '');
      }
    } finally { this.checking = false; }
  }

  async look(item) {
    if (item.kind === 'process') return alive(Number(item.id)) ? '' : `Process ${item.id} has ended.`;
    if (item.kind === 'file') {
      // A job gone without its exit code (Rex Desk restarted under it on Windows) ends now, not at the time limit.
      if (!existsSync(item.id)) return item.jobPid && !alive(Number(item.jobPid)) ? `The job stopped before it ended and wrote no exit code (Rex Desk probably restarted while it ran). Its output so far is in ${path.join(path.dirname(item.id), 'output.log')}. Run it again if you still need it.` : '';
      const stat = statSync(item.id); if (item.fileAt && stat.mtimeMs <= item.fileAt) return '';
      // Only that it is there: its contents are never copied into the turn, so a chat cannot read files through a wait.
      return `The file ${item.id} is there now. Read it for the result.`;
    }
    const value = await this.checkRun({ id: item.id, repo: item.repo, cwd: item.cwd });
    if (String(value?.status || '').toLowerCase() !== 'completed') return '';
    const name = [value.workflowName, value.displayTitle].filter(Boolean).join(': ');
    return `GitHub run ${item.id}${name ? ` (${name})` : ''} finished: ${value.conclusion || 'no result given'}.${value.url ? ` ${value.url}` : ''}`;
  }

  end(item, state, result) {
    // Only a job this Rex Desk started: after a restart the saved id may belong to another program.
    if (state === 'timeout' && item.jobPid && item.jobServer === process.pid && alive(Number(item.jobPid))) { stopTree(Number(item.jobPid)); result = 'The job was stopped.'; }
    this.store.put('wait', item.key, { ...item, state, result, endedAt: now() });
    this.mark(item, false);
    const why = item.note ? ` (${item.note})` : '';
    const prompt = state === 'done'
      ? `What you were waiting on has ended${why}. ${result}\n\nCarry on from where you stopped: do the next step you said you would do after it, and report as you were asked.`
      : result ? `The ${item.minutes}-minute limit of the job${why} ran out, so Rex Desk stopped it. Its output so far is in ${path.join(path.dirname(item.id), 'output.log')}.

Check why it took so long, then run it again with a longer limit or report what is stuck.`
      : `The ${item.minutes}-minute wait on ${this.label(item)}${why} ran out and it has not ended yet.${item.lastError ? ` The last check said: ${item.lastError}` : ''}\n\nCheck it yourself now. Wait again with desk_wait if it is still going, or report what is stuck.`;
    this.wake(item.runId, prompt);
  }

  wake(runId, prompt) {
    const desk = this.desk, run = this.store.get('run', runId); if (!run || desk.closed) return;
    if (desk.team?.wakeTurn?.(runId, prompt)) return;
    if (desk.live.has(runId)) { this.store.put('run', runId, { ...run, queued: [...(run.queued || []), prompt] }); return; }
    void desk.resume(runId, { prompt, silent: true }).catch(error => this.store.event(runId, 'error', { message: `Could not wake the chat: ${error.message}` }, true));
  }

  // Runs apart from the agent's turn so the turn ending never cuts it off; only for a chat that may already run any command unasked.
  job(runId, { command, cwd = '', minutes = WAIT_DEFAULT_MINUTES, note = '' }, { launch = spawn } = {}) {
    const run = this.desk.run(runId), line = String(command || '').trim();
    if (!line || line.length > 4000 || /[\r\n]/.test(line)) throw new Error('Give one command line (at most 4000 characters).');
    const mode = run.permissionMode || defaultModeFor(run.provider || 'claude', this.store.config().defaultMode);
    if (mode !== 'bypassPermissions') throw new Error('desk_job runs a command without asking, so it is only for a chat in Full access. Run the command yourself in the background and set desk_wait on its output file instead.');
    const blocked = guardTool('Bash', { command: line }, { data: process.env.REX_DATA_DIR || this.store.directory, install: process.env.REX_DESK_EXE ? path.dirname(process.env.REX_DESK_EXE) : '', serverPid: process.pid });
    if (blocked) throw new Error(blocked);
    const folder = cwd ? path.resolve(String(cwd)) : run.worktree || run.cwd || '';
    if (!folder || !existsSync(folder)) throw new Error('Give cwd, the folder to run it in.');
    const id = crypto.randomUUID().slice(0, 8), home = path.join(this.store.directory, 'jobs', id); mkdirSync(home, { recursive: true });
    const output = path.join(home, 'output.log'), exit = path.join(home, 'exit-code.txt'), windows = process.platform === 'win32';
    // The script writes the exit code itself, so it survives a Rex Desk restart. The exit redirect comes first on Windows: "echo 1> file" reads as a redirect of handle 1.
    // Not detached on Windows: a detached cmd there loses everything the command prints.
    const script = path.join(home, windows ? 'job.cmd' : 'job.sh');
    writeFileSync(script, windows
      ? ['@echo off', 'cmd /d /s /c "%REX_JOB_COMMAND%" > "%REX_JOB_OUTPUT%" 2>&1', '> "%REX_JOB_EXIT%" echo %ERRORLEVEL%', ''].join('\r\n')
      : ['sh -c "$REX_JOB_COMMAND" > "$REX_JOB_OUTPUT" 2>&1', 'echo $? > "$REX_JOB_EXIT"', ''].join('\n'));
    const child = launch(windows ? 'cmd.exe' : '/bin/sh', windows ? ['/d', '/c', script] : [script], { cwd: folder, detached: !windows, stdio: 'ignore', windowsHide: true,
      env: { ...this.jobEnv(run, folder), REX_JOB_COMMAND: line, REX_JOB_OUTPUT: output, REX_JOB_EXIT: exit } });
    child.on?.('error', error => writeFileSync(exit, `could not start: ${error.message}\n`)); child.unref?.();
    const wait = this.add(runId, { kind: 'file', id: exit, minutes, note: note || `job ${id}: ${line.slice(0, 120)}`, by: 'job' });
    const open = this.open(runId).find(item => item.kind === 'file' && item.id === exit);
    if (open && child.pid) this.store.put('wait', open.key, { ...open, jobPid: child.pid, jobServer: process.pid });
    return { job: id, pid: child.pid || null, output, exitCode: exit, ...wait, note: `The job runs on its own. End your turn now; Rex Desk wakes this chat when it ends. Then read ${exit} (the exit code) and ${output} (its output).` };
  }

  // No API keys: a claude call inside a job would bill the wrong subscription, and keys could land in the output file.
  jobEnv(run, folder) {
    const desk = this.desk, provider = run.provider || 'claude';
    let env = process.env;
    try { env = desk.agents?.environmentOn ? desk.agents.environmentOn(provider, desk.agents.use?.(provider, desk.accountFor?.(run)) || '') : env; } catch { env = process.env; }
    let extra = {};
    try { extra = { ...(desk.javaEnv?.(run) || {}), ...(desk.workTemp?.(run.projectPath && existsSync(run.projectPath) ? run.projectPath : folder) || {}) }; } catch { extra = {}; }
    return subscriptionEnv({ ...env, ...extra });
  }

  cancel(runId) { for (const item of this.open(runId)) { this.store.put('wait', item.key, { ...item, state: 'canceled', endedAt: now() }); this.mark(item, false); } }
}
