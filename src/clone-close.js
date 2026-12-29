// A finished clone leaves the list at once. Its chat and its folders go after that, a little at a time, while the desk goes on answering.
// What is left to do stands in the store (`shadow`, `close-<clone>`), so a stop in the middle carries on at the next start.
import { existsSync } from 'node:fs';
import path from 'node:path';
import { KeepFolder, forgetFolder, settleWork, sharedGit, worktreesIn } from './clone-work.js';
import { dropLink, findOutsideLinks } from './link-guard.js';
import { git } from './processes.js';
import { removeSlowly } from './slow-remove.js';

const PREFIX = 'close-', START_MS = 20000, AGAIN_MS = 10 * 60000, TRIES = 6;
const BUSY = new Set(['starting', 'running', 'waiting', 'queued', 'verifying']);
const count = (number, one, many) => `${number} ${number === 1 ? one : many}`;
const within = (child, parent) => { const relative = path.relative(parent, child); return !relative.startsWith('..') && !path.isAbsolute(relative); };

function whyLeft({ why, files, detail }, base) {
  if (why === 'conflict') return `bringing them back onto ${base} hit a conflict${files?.length ? ` in ${files.join(', ')}` : ''}`;
  if (why === 'busy') return `${base} kept moving while they were brought back`;
  return `bringing them back onto ${base} was stopped${detail ? ` (${detail})` : ''}`;
}
/** What the agent's chat says about the work of its clone. */
export function workLine({ saved, brought, stays, ...left }, base) {
  if (saved) return ` It had changes that were not committed: all its work is saved on branch ${saved}.`;
  if (brought) return ` Its ${count(brought, 'commit is', 'commits are')} on ${base} now.`;
  if (!stays) return '';
  return left.why ? ` Its commits stay on branch ${stays}, because ${whyLeft(left, base)}. Nothing was forced: bring them onto ${base} yourself.` : ` Its commits stay on branch ${stays}.`;
}

export class CloneClose {
  constructor(shadow, { again = AGAIN_MS } = {}) {
    Object.assign(this, { shadow, desk: shadow.desk, store: shadow.store, again, busy: null, timer: null });
    if (this.open().length) this.later(START_MS);
  }
  open() { return this.store.list('shadow').filter(item => String(item.id).startsWith(PREFIX)); }
  get closed() { return Boolean(this.store.closed || this.desk.closed); }
  note(id, more) { const item = { ...this.store.get('shadow', id), ...more }; this.store.put('shadow', id, item); return item; }

  /** Takes the clone off the list. `folder` is given only when its work folder goes too, `words` starts the line for its agent. */
  take(clone, { folder = '', base = '', home = '', task = null, words = '' } = {}) {
    const { store } = this, runs = store.list('run').filter(run => run.specialistId === clone.id).map(run => run.id);
    if (!clone.noCloud) { try { store.cloud?.forget?.(clone.id); } catch (error) { console.error('clone copy:', error.message); } }
    const id = `${PREFIX}${clone.id}`, agentRun = store.get('specialist', clone.shadowOf)?.runId || '';
    store.transaction(() => {
      store.put('shadow', id, { id, clone: clone.id, runs, folder, base, home, agentRun, words, number: String(task?.taskNumber || 'task'), tries: 0 });
      for (const run of runs) { store.delete('run', run); if (store.get('chatcopy', run)) store.delete('chatcopy', run); }
      // A task that is opened again starts in a folder of its own.
      if (folder && task?.cloneFolder === folder) store.put('task', task.id, { ...store.get('task', task.id), cloneFolder: '', cloneBase: '', cloneHome: '' });
      store.delete('specialist', clone.id);
    });
    this.desk.peers?.dropUnwritten?.(file => file.agentId === clone.id);
    this.wake();
  }

  later(ms) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => { this.timer = null; this.wake(); }, ms); this.timer.unref?.();
  }
  wake() {
    if (this.busy || this.closed) return;
    this.busy = this.work().catch(error => { console.error('closing a clone:', error.message); }).finally(() => { this.busy = null; });
  }
  /** Ends once nothing more can be done now. */
  async settled() { while (this.busy) await this.busy; }

  async work() {
    const tried = new Set();
    while (!this.closed) {
      const item = this.open().find(one => !tried.has(one.id));
      if (!item) break;
      tried.add(item.id);
      await this.close(item);
    }
    if (!this.closed && this.open().length) this.later(this.again);
  }
  async close({ id, runs }) {
    let trouble = null;
    // The work is made safe first, and a folder that cannot go now does not keep the chat.
    try { await this.settle(id); await this.dropFolders(id); } catch (error) { trouble = error; }
    try { for (const run of runs) if (!await this.desk.storage.dropChat(run)) return; } catch (error) { trouble ||= error; }
    if (this.closed) return;
    if (!trouble) { this.store.delete('shadow', id); return; }
    const { folder, tries } = this.note(id, { tries: this.store.get('shadow', id).tries + 1 });
    if (tries < TRIES) return;
    if (folder) this.say(id, `The folder ${folder} of a finished clone could not be removed: ${this.plain(trouble)}. None of its work is lost. Remove the folder yourself when nothing uses it.`);
    this.store.delete('shadow', id);
  }
  plain(error) { return String(error.stderr || error.message || '').split(/\r?\n/).find(line => line.trim())?.trim() || 'no reason was given'; }
  say(id, message) {
    const run = this.store.get('shadow', id)?.agentRun;
    if (message && run && this.store.get('run', run)) this.store.event(run, 'message', { message }, true);
  }

  // Puts the work on a branch and tells the agent, both once. From `going` on, nothing in the folder is needed any more.
  async settle(id) {
    const item = this.store.get('shadow', id);
    if (item.told) return;
    let result = {}, more = { folder: '' };
    if (item.folder && existsSync(item.folder)) {
      try { ({ result, more } = await this.makeSafe(id, item)); } catch (error) {
        if (!(error instanceof KeepFolder)) throw error;
        result = { kept: error.message };
      }
    }
    if (this.closed) throw new Error('Rex Desk closed.');
    const line = result.kept ? ` Its folder ${item.folder} was kept, because ${result.kept}.` : workLine(result, item.base);
    this.store.transaction(() => {
      if (item.words) this.say(id, `${item.words}${line} What it learned is kept.`);
      this.note(id, { ...more, told: true, going: Boolean(more.folder) });
    });
  }
  async makeSafe(id, item) {
    const { folder, base, number, clone } = item, shared = await sharedGit(folder);
    if (this.store.list('run').some(run => BUSY.has(run.state) && run.cwd && within(path.resolve(run.cwd), path.resolve(folder)))) throw new Error('Another chat works in it');
    // One in which something runs stays, and the folder with it until the next try.
    if (await this.desk.terminals?.leaves(folder) === false) throw new Error('A terminal still runs something in it');
    if (item.bringing) await git(folder, ['rebase', '--abort']).catch(() => { /* it had not begun, or it was through */ });
    // The link to the shared packages goes before anything else looks into the folder.
    const links = [...new Set([...item.links || [], ...(await findOutsideLinks(folder)).map(link => link.path)])];
    this.note(id, { links });
    for (const link of links) dropLink(link);
    const left = await findOutsideLinks(folder);
    if (left.length) throw new Error(`${left[0].path} still links to a folder outside`);
    const mark = clone.slice(0, 6), home = item.home && existsSync(item.home) ? item.home : '';
    const names = { open: `temp/rex/${number}/open-${mark}`, kept: `temp/rex/${number}/kept-${mark}` };
    const bringBack = (...given) => { this.note(id, { bringing: true }); return this.shadow.bringBack(...given).catch(error => ({ ok: false, why: 'blocked', detail: this.plain(error) })); };
    const result = await settleWork(folder, { base, home, links, names, bringBack });
    return { result, more: { folder, shared, branch: result.branch, bringing: false } };
  }

  async dropFolders(id) {
    const { folder, shared, branch, going } = this.store.get('shadow', id), stop = () => this.closed;
    if (!going) return;
    if (!await removeSlowly(folder, { keep: ['.git'], stop })) return;
    await forgetFolder(folder, shared, branch);
    // The clone's own temp files stand beside its folder.
    const beside = `${folder}-work`;
    if (!this.used(beside) && !(await worktreesIn(beside, shared)).length && !await removeSlowly(beside, { stop })) return;
    this.note(id, { going: false, folder: '' });
  }
  // A folder of a project a person set up is never a clone's temp folder, whatever its name.
  used(folder) {
    const places = this.store.config().repositories.flatMap(item => [item.path, item.workFolder]).filter(Boolean);
    return places.some(place => within(path.resolve(place), path.resolve(folder)));
  }
}
