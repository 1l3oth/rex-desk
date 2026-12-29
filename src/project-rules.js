import { saidBy } from './outside.js';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { now, keepLines, projectOwner } from './store.js';

const NOTES_MS = 10 * 60000, UNKNOWN_MS = 60000, ANSWER_MS = 20000;
// Earlier versions wrote true: only the agents' own notes were out.
const ALL_OUT = 2;
const WORKING = ['starting', 'running', 'queued', 'waiting', 'verifying'];

export class ProjectRules {
  constructor(desk) { this.desk = desk; this.store = desk.store; this.unknownMs = UNKNOWN_MS; }
  agents(slug) { const name = String(slug || '').toLowerCase(); return this.store.list('specialist').filter(agent => agent.kind !== 'main' && String(agent.projectSlug || '').toLowerCase() === name); }
  of(slug) { const agents = this.agents(slug); return { pinned: agents.some(agent => agent.pinned), noCloud: agents.some(agent => agent.noCloud) }; }
  list() {
    const peers = this.desk.peers, found = new Map(), left = new Set(this.waiting().map(done => this.slugOf(done.id)));
    for (const agent of this.store.list('specialist')) {
      if (agent.kind === 'main' || !agent.projectSlug) continue;
      const item = found.get(agent.projectSlug) || { slug: agent.projectSlug, agents: 0, pinned: false, noCloud: false, computers: [] };
      item.agents += 1; item.pinned ||= Boolean(agent.pinned); item.noCloud ||= Boolean(agent.noCloud);
      const computer = peers.deviceName(agent.node); if (!item.computers.includes(computer)) item.computers.push(computer);
      found.set(agent.projectSlug, item);
    }
    return [...found.values()].map(item => ({ ...item, ...(item.noCloud && left.has(item.slug.toLowerCase()) ? this.waitsFor?.length ? { waits: this.waitsFor } : { unknown: true } : {}), here: Boolean(this.folderHere(item.slug)) })).sort((left, right) => left.slug.localeCompare(right.slug));
  }
  folderHere(slug) {
    const project = this.desk.memory.list().find(item => item.slug === String(slug || '').toLowerCase());
    return project?.path && existsSync(project.path) ? project.path : '';
  }
  set(slug, { pinned, noCloud } = {}) {
    const agents = this.agents(slug);
    if (!agents.length) throw new Error(`No agents in the project "${slug}" yet. Create one first.`);
    const before = this.of(slug), next = { pinned: pinned === undefined ? before.pinned : Boolean(pinned), noCloud: noCloud === undefined ? before.noCloud : Boolean(noCloud) };
    for (const agent of agents) if (Boolean(agent.pinned) !== next.pinned || Boolean(agent.noCloud) !== next.noCloud) this.store.put('specialist', agent.id, { ...agent, pinned: next.pinned, noCloud: next.noCloud, ...(next.noCloud && !agent.noCloud ? { outAt: now() } : {}), updatedAt: now() });
    this.askAt = 0; this.sweep();
    return { slug, ...next, agents: agents.length };
  }
  inherit(agent) {
    const rules = this.of(agent.projectSlug), first = this.agents(agent.projectSlug).every(item => item.id === agent.id);
    if (first && this.store.get('cloudkept', projectOwner(agent.projectSlug))) rules.noCloud = true;
    if (!rules.pinned && !rules.noCloud) return agent;
    return this.store.put('specialist', agent.id, { ...agent, pinned: rules.pinned, noCloud: rules.noCloud });
  }
  // The workspace can close at any moment: from then on its database is not asked any more.
  close() { this.closed = true; clearTimeout(this.askTimer); clearTimeout(this.sweepTimer); }
  sweep() {
    if (this.closed || this.store.closed) return;
    for (const agent of this.store.list('specialist')) {
      if (agent.kind === 'main' || !agent.runId || !this.desk.peers.isRemote(agent) || !this.desk.live?.has(agent.runId)) continue;
      const to = this.desk.peers.deviceName(agent.node);
      void this.desk.stop(agent.runId, { keep: true }).then(() => this.store.event(agent.runId, 'notice', { text: `${agent.name} moved to ${to} and carries on there in this same chat.` }, true)).catch(() => {});
    }
    const cloud = this.store.cloud; this.offline = !cloud?.ready; if (!cloud?.enabled) return;
    for (const agent of this.store.list('specialist')) {
      if (agent.kind === 'main') continue;
      const done = this.store.get('cloudkept', agent.id), me = this.store.nodeId, here = !this.desk.peers.isRemote(agent), kept = done?.schedules === me;
      // Its schedules are taken out of the cloud, and brought back, only by the computer it works on.
      if (agent.noCloud && (!done?.at || (here && !kept))) { const result = cloud.forget(agent.id, { schedules: here }); this.store.put('cloudkept', agent.id, { ...(done?.runs ? { runs: done.runs } : {}), id: agent.id, at: now(), removed: result.removed, ...(here || kept ? { schedules: me } : {}) }); }
      else if (!agent.noCloud && done) this.store.transaction(() => { this.store.delete('cloudkept', agent.id); cloud.restoreAgent(agent.id, { schedules: kept, own: here }); });
    }
    // The memory of a project goes with the setting of its agents.
    for (const id of new Set(this.store.list('specialist').filter(agent => agent.kind !== 'main' && agent.projectSlug).map(agent => projectOwner(agent.projectSlug)))) {
      const done = this.store.get('cloudkept', id), out = this.store.privateAgent(id);
      if (out && !done) this.store.put('cloudkept', id, { id, at: now() });
      else if (!out && done) this.store.transaction(() => { this.store.delete('cloudkept', id); cloud.restoreAgent(id, { schedules: false }); });
    }
    void this.notesOut();
  }
  slugOf(id) { return id.startsWith('project:') ? id.slice(8) : String(this.store.get('specialist', id)?.projectSlug || '').toLowerCase(); }
  // What is set to stay out of the cloud and still has its notes there.
  waiting() { return this.store.list('cloudkept').filter(done => done.notes !== ALL_OUT && this.store.privateAgent(done.id)); }
  // Notes leave the cloud only when every computer has a version that keeps its own without the cloud's copy.
  // Gives back the names of those that do not, or null when that is not known: the cloud is not connected or did not answer.
  async notesOut() {
    const { cloud } = this.store;
    if (this.closed || this.store.closed) return null;
    if (!cloud?.enabled || !this.waiting().length) return this.found([]);
    if (this.asking) return this.asking;
    if (!cloud.ready) return this.found(null);
    if (Date.now() < (this.askAt || 0)) return this.waitsFor;
    this.asking = (async () => {
      let late; const older = await Promise.race([cloud.olderComputers(), new Promise(resolve => { late = setTimeout(resolve, ANSWER_MS, null); late.unref?.(); })]).catch(() => null).finally(() => clearTimeout(late));
      if (this.closed || this.store.closed) return null;
      if (older && !older.length) this.store.transaction(() => { for (const done of this.waiting()) { cloud.forgetNotes(done.id); this.store.put('cloudkept', done.id, { ...done, notes: ALL_OUT }); } });
      return this.found(older);
    })().finally(() => { this.asking = null; });
    return this.asking;
  }
  found(names) {
    const changed = JSON.stringify(this.waitsFor) !== JSON.stringify(names); this.waitsFor = names;
    clearTimeout(this.askTimer); this.askAt = 0;
    if (!names || names.length) {
      const wait = names ? NOTES_MS : this.unknownMs; this.askAt = Date.now() + wait;
      this.askTimer = setTimeout(() => { this.askAt = 0; try { this.sweep(); } catch {} }, wait); this.askTimer.unref?.();
    }
    if (changed) this.store.emit?.('change', { kind: 'project-rules' });
    return names;
  }
  watch() {
    if (this.watching) return; this.watching = true;
    this.store.on?.('change', event => {
      const back = event.kind === 'database' && this.offline && this.store.cloud?.ready; if (back) this.askAt = 0;
      if ((event.kind !== 'specialist' && !back) || this.sweepTimer || this.closed) return;
      this.sweepTimer = setTimeout(() => { this.sweepTimer = null; try { this.sweep(); } catch {} }, 1500); this.sweepTimer.unref?.();
    });
    try { this.sweep(); } catch {}
    try { this.recoverSends(); } catch {}
  }
  guard(agent) {
    if (!agent || agent.kind === 'main') return;
    if (agent.pinned && this.desk.peers.isRemote(agent)) throw new Error(`${agent.name}'s project (${agent.projectSlug}) runs only on ${this.desk.peers.deviceName(agent.node)}. Your message is sent there when that computer is on.`);
    if (this.desk.peers.isRemote(agent)) return;
    const folder = this.desk.specialists.folder(agent);
    if (agent.projectPath && !folder) throw new Error(`${agent.name}'s project (${agent.projectSlug || agent.projectPath}) is not on this computer, so it cannot work here. Add its folder in Settings, Projects.`);
  }
  async move(agentId, { wait = 180000 } = {}) {
    const desk = this.desk, peers = desk.peers, agent = desk.specialists.get(agentId);
    if (agent.kind === 'main') throw new Error('Every computer has its own Rex Agent.');
    if (!peers.isRemote(agent)) throw new Error(`${agent.name} already works on this computer.`);
    const from = peers.deviceName(agent.node);
    if (agent.pinned) throw new Error(`${agent.name}'s project (${agent.projectSlug}) is set to run only on ${from}. Turn that off in Settings, Projects first.`);
    const folder = agent.projectSlug ? this.folderHere(agent.projectSlug) : '';
    if (agent.projectSlug && !folder) throw new Error(`The project "${agent.projectSlug}" is not on this computer. Add its folder in Settings, Projects, then move ${agent.name}.`);
    const runId = agent.runId || '';
    const steps = [], write = (name, text, extra) => this.store.event(runId, 'move-step', { step: name, text, agentId: agent.id, from, to: peers.self.name, ...extra }, true);
    let arrived = false;
    const moveId = randomUUID(), keys = { saved: 'saved', committed: 'committed', moved: 'moved', 'picked-up': 'pickedUp' };
    const mark = (name, text) => {
      const current = this.store.get('specialist', agent.id); if (!current) return;
      const move = current.move?.id === moveId ? current.move : { id: moveId, from: agent.node, to: peers.self.id, state: 'running', steps: { saved: false, committed: false, moved: false, pickedUp: false }, error: '', at: now() };
      const next = { ...move, at: now(), steps: { ...move.steps, ...(keys[name] ? { [keys[name]]: true } : {}) }, ...(name === 'failed' ? { state: 'failed', error: text } : name === 'picked-up' ? { state: 'done' } : {}) };
      this.store.put('specialist', agent.id, { ...current, move: next });
    };
    mark('start');
    const step = (name, text, extra = {}) => { mark(name, text); if (!runId) return; if (arrived || name === 'failed') write(name, text, extra); else steps.push([name, text, extra]); };
    const until = Date.now() + wait;
    while (['busy', 'replying', 'waiting'].includes(peers.statusOf(this.store.get('specialist', agent.id) || agent).state)) {
      if (Date.now() > until) { step('failed', `${agent.name} is still working on ${from}, so it stayed there.`); throw new Error(`${agent.name} is working on ${from} right now. Move it when it is done.`); }
      await new Promise(resolve => setTimeout(resolve, 1000));
    }
    let saved = { nothing: true }, picked = {};
    try {
      if (peers.online(agent.node)) {
        saved = await desk.handover.request(agent, { to: peers.self.name });
        step('saved', saved.branch ? `Work saved on ${from}.` : `Nothing unsaved on ${from}.`);
        if (saved.others) step('saved', saved.others === 1 ? `1 other change in the folder stays on ${from}, untouched.` : `${saved.others} other changes in the folder stay on ${from}, untouched.`, { others: saved.others });
        if (saved.mixed?.length) step('saved', `${saved.mixed.length === 1 ? '1 file' : `${saved.mixed.length} files`} ${agent.name} edited also ${saved.mixed.length === 1 ? 'holds' : 'hold'} someone else's changes, so ${saved.mixed.length === 1 ? 'it stays' : 'they stay'} on ${from}: ${saved.mixed.join(', ')}.`, { mixed: saved.mixed });
        if (saved.committed) step('committed', `Uncommitted changes committed on ${saved.branch} (WIP).`, { branch: saved.branch, commit: saved.committed });
      } else step('saved', `${from} is off, so work not committed there stays on it until it is back.`, { skipped: true });
      if (saved.branch) picked = await desk.handover.pickUp({ project: folder, branch: saved.branch, head: saved.head, bundle: saved.bundle, directory: desk.handover.directoryFor(agent, saved.branch, folder) });
    } catch (error) {
      const why = String(error.message || error).split('\n')[0];
      step('failed', `${agent.name} stayed on ${from}: ${why}`);
      throw new Error(why);
    }
    const repository = this.store.config().repositories.find(item => path.resolve(item.path).toLowerCase() === path.resolve(folder).toLowerCase());
    const copy = runId ? this.store.get('chatcopy', runId) : null, local = runId ? this.store.get('run', runId) : null;
    let carried = 0;
    if (local && WORKING.includes(local.state)) { step('failed', `${agent.name} is still working in its chat here.`); throw new Error(`${agent.name} is still working in its chat here. Stop it first.`); }
    if (copy?.run && copy.node !== peers.self.id) {
      const last = local ? this.store.events(runId, { visible: true, limit: 20 }).filter(event => !event.moving).at(-1)?.createdAt || '' : '';
      const events = (copy.events || []).filter(event => !last || String(event.createdAt || '') > last);
      const { remote, cloudCopy, host, reattach, queued, ...kept } = copy.run;
      this.store.put('run', runId, { ...(local || {}), ...kept, state: 'finished', endedAt: kept.endedAt || now(), cwd: desk.specialists.homeDirectory(agent), projectPath: folder, repositoryId: repository?.id || '', worktree: local?.worktree || '', error: '' });
      if (events.length) this.store.importEvents(runId, events);
      carried = events.length;
    }
    let stopped = [];
    const moved = this.store.transaction(() => {
      const current = this.store.get('specialist', agent.id); if (current.noCloud) stopped = desk.schedules.stopOld(agent.id);
      return this.store.put('specialist', agent.id, { ...current, node: peers.self.id, projectPath: folder, repositoryId: repository?.id || '', roomRuns: {}, movedAt: now(), movedFrom: agent.node });
    });
    if (this.store.get('run', runId)) await desk.freshStart(runId, { reason: `because ${agent.name} moved here from ${from}`, notice: `${agent.name} moved here from ${from}. It starts a fresh session with your next message and reads a handoff of this chat first.` });
    arrived = true; for (const [name, text, extra] of steps.splice(0)) write(name, text, extra);
    step('moved', `${agent.name} moved here from ${from}.`);
    if (stopped.length) desk.schedules.sayStopped(moved, stopped, from);
    if (picked.worktree && this.store.get('run', runId)) {
      this.store.put('run', runId, { ...this.store.get('run', runId), worktree: picked.worktree, branch: picked.branch });
      step('picked-up', `Carrying on in ${picked.worktree} on ${picked.branch}.`, { worktree: picked.worktree, branch: picked.branch });
    } else step('picked-up', saved.branch ? `Carrying on on ${saved.branch}.` : `${agent.name} carries on here.`);
    return { moved: true, agent: moved.name, from, to: peers.self.name, folder, messages: carried, chat: Boolean(this.store.get('run', runId)), branch: picked.branch || saved.branch || '', worktree: picked.worktree || '' };
  }
  sendHere(runId, agent, action, input = {}) {
    const store = this.store, text = String((action === 'say' ? input.text : input.prompt) || '').trim();
    if (!text) throw new Error('Write a message first.');
    store.event(runId, 'human-message', { text: keepLines(text), via: input.voice ? 'voice' : 'rex', moving: true, ...saidBy(input) }, true);
    const shown = store.db.prepare('SELECT uid, kind, visible, value, created_at FROM events WHERE run_id=? ORDER BY sequence DESC LIMIT 1').get(runId);
    const id = randomUUID(), pending = { id, runId, agentId: agent.id, action, input, text, shown: shown ? { ...shown } : null, at: now(), order: Date.now() * 1000 + ((this.sent = ((this.sent || 0) + 1) % 1000)) };
    store.put('movesend', id, pending);
    this.queueSend(pending);
    return { queued: true, moving: true };
  }
  queueSend(pending) {
    const store = this.store, agentId = pending.agentId;
    this.moving ||= new Map();
    const agent = store.get('specialist', agentId);
    const before = this.moving.get(agentId) || (agent && this.desk.peers.isRemote(agent) ? this.move(agentId).catch(error => ({ failed: String(error.message || error) })) : Promise.resolve());
    const after = before.then(async () => {
      if (!store.get('movesend', pending.id)) return null;
      if (!this.arrived(pending)) await this.deliver(pending.runId, agentId, pending.action, pending.input || {}, pending.text, pending.shown, pending.id);
      store.delete('movesend', pending.id);
      return null;
    }).catch(error => {
      const kept = store.get('movesend', pending.id), tries = (kept?.tries || 0) + 1;
      if (kept && tries < 3) store.put('movesend', pending.id, { ...kept, tries });
      else if (kept) store.delete('movesend', pending.id);
      store.event(pending.runId, 'error', { message: kept && tries < 3 ? `${error.message} Your message is kept and is passed on when Rex Desk opens again.` : error.message }, true);
    });
    this.moving.set(agentId, after);
    void after.finally(() => { if (this.moving.get(agentId) === after) this.moving.delete(agentId); });
    return after;
  }
  recoverSends() {
    if (this.recovered) return; this.recovered = true;
    const waiting = this.store.list('movesend').sort((left, right) => (left.order || 0) - (right.order || 0) || String(left.at).localeCompare(String(right.at)));
    for (const pending of waiting) {
      if (!this.store.get('specialist', pending.agentId)) { this.store.delete('movesend', pending.id); continue; }
      void this.queueSend(pending);
    }
  }
  movingHere(agentId) { return Boolean(this.moving?.has(agentId)); }
  arrived(pending) {
    return Boolean(this.store.get('run', pending.runId)?.sentIds?.includes(pending.id) || this.store.get('peercmd', `send-${pending.id}`));
  }
  async deliver(runId, agentId, action, input, text, shown, sendId = '') {
    const desk = this.desk, peers = desk.peers, agent = this.store.get('specialist', agentId), run = this.store.get('run', runId);
    const picked = { model: input.model, effort: input.effort, permissionMode: input.permissionMode, provider: input.provider, voice: input.voice, sendId, ...saidBy(input) };
    if (!run || peers.isRemote(agent)) return peers.chatAction({ id: runId, node: agent?.node || peers.chatCopy(runId)?.node, agentId }, action, input, { shown, sendId });
    if (desk.live.has(runId) || WORKING.includes(run.state)) return desk.say(runId, text, { ...picked, echoed: true });
    return desk.resume(runId, { ...picked, prompt: text, silent: true });
  }
}
