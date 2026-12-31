// Finds pull requests that were opened outside Rex Desk, by the branch of a run. Each question starts GitHub's helper program, so one
// question covers a whole project, and it is asked seldom.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { ghCommand } from './processes.js';
import { ENDED_STATES } from './tool-views.js';

const exec = promisify(execFile);
const EVERY = 15 * 60_000, LATELY = 14 * 86_400_000, OPENED_AGAIN = 60_000, FIELDS = 'url,number,state,baseRefName,headRefName';
const lastWork = run => Date.parse(run.endedAt || run.updatedAt || run.createdAt) || 0;

export class PullFinder {
  constructor(desk, { run = exec, clock = Date.now } = {}) { Object.assign(this, { desk, ask: run, clock, asked: new Map(), opened: new Map(), busy: null }); }

  waiting() { return this.desk.store.list('run').filter(run => run.role === 'worker' && run.branch && !run.prUrl && run.repositoryId); }

  // Every project that has such a branch of the last two weeks, at most once in fifteen minutes and never twice at the same time.
  look() { this.busy ||= this.round().finally(() => { this.busy = null; }); return this.busy; }

  async round() {
    const at = this.clock(), recent = this.waiting().filter(run => at - lastWork(run) < LATELY);
    for (const project of new Set(recent.map(run => run.repositoryId))) {
      if (at - (this.asked.get(project) ?? -Infinity) < EVERY) continue;
      this.asked.set(project, at);
      this.note(recent.filter(run => run.repositoryId === project), await this.list(project, ['--limit', '100']));
    }
  }

  // Somebody opened the card: its last branches are looked up at once, however old they are.
  async open(taskId) {
    const at = this.clock();
    const own = this.waiting().filter(item => item.taskId === taskId || item.taskIds?.includes(taskId)).sort((one, other) => lastWork(other) - lastWork(one));
    for (const run of own.slice(0, 3)) {
      if (at - (this.opened.get(run.id) ?? -Infinity) < OPENED_AGAIN) continue;
      this.opened.set(run.id, at);
      this.note([run], await this.list(run.repositoryId, ['--head', run.branch, '--limit', '1']));
    }
  }

  async list(project, which) {
    const folder = this.desk.store.config().repositories.find(item => item.id === project)?.path; if (!folder) return [];
    try {
      const { stdout } = await this.ask(ghCommand(), ['pr', 'list', '--state', 'all', '--json', FIELDS, ...which], { cwd: folder, windowsHide: true, timeout: 20000 });
      return JSON.parse(String(stdout || '[]'));
    } catch { return []; } // No GitHub, no sign-in or no network: the next round asks again.
  }

  note(runs, pulls) {
    const { desk } = this;
    for (const { id, branch } of runs) {
      const pull = pulls.find(item => item.headRefName === branch && item.url), current = desk.store.get('run', id);
      if (!pull || !current || current.prUrl) continue;
      const settled = ENDED_STATES.has(current.state) || current.state === 'needs_evidence';
      desk.patchRun(id, { prUrl: pull.url, prNumber: pull.number, prState: pull.state, targetBranch: pull.baseRefName || current.targetBranch, ...(settled ? { state: 'published' } : {}) });
      desk.store.event(id, 'pull-request-found', { url: pull.url, number: pull.number, state: pull.state, note: 'Opened outside Rex Desk; found by the branch name.' }, true);
    }
  }
}
