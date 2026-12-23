// A push the person typed to a manager agent, passed on to the agent that holds the work. The app reads the words itself from
// the manager's own chat; the manager only names the agent, the project, the branch and the commit.
import { chatCaller } from './agent-control.js';
import { git } from './processes.js';
import { longPath } from './worktrees.js';
import { id as newId, latestLocalMain, now } from './store.js';

const HOLD_MS = 4 * 3600000, KEEP_MS = 2 * 24 * 3600000;
const STOP = /\b(stop|wait|hold on|hold off|cancel)\b|멈춰|중지|중단|그만|잠깐|잠시만|기다려|하지\s*마|ឈប់|រង់ចាំ|ចាំសិន|កុំ/i;
const BRANCH = String.raw`(?:origin\/)?(?:main|master|develop|dev|release|hotfix|global\/[\w./-]*\w)\b`;
const NAMED = new RegExp(String.raw`\b(?:in)?to\s+(?:the\s+)?(${BRANCH}(?:(?:\s*(?:,|&|\+|\band\b|\bthen\b)\s*)+${BRANCH})*)`, 'gi');
const trunk = branch => (['main', 'master'].includes(branch) ? 'trunk' : branch);

// The person's own words: a quote, a piece of code or a list of attached files in the message is somebody else's text.
export const ownWords = text => String(text || '').split(/\n*Attached files \(read them from these paths\):/)[0]
  .replace(/```[\s\S]*?(```|$)/g, ' ').replace(/`[^`\n]*`|"[^"]*"|“[^”]*”|«[^»]*»/g, ' ').replace(/^\s*>.*$/gm, ' ').trim();
// "did you push to master?" asks about a push, it does not ask for one. "can you push to master?" does.
export const asksAbout = text => /^(did|didn'?t|has|have|had|is|was|were|are|why|when|what|who|how|which|where)\b/i.test(text)
  || (text.includes('?') && !/^(can|could|will|would|please|pls)\b/i.test(text));
export const saysStop = text => STOP.test(String(text || ''));
export function branchesNamed(text) {
  return [...String(text || '').matchAll(NAMED)].flatMap(match => match[1].match(new RegExp(BRANCH, 'gi'))).map(name => name.toLowerCase().replace(/^origin\//, ''));
}

export class PushPass {
  constructor(desk, intent) { this.desk = desk; this.store = desk.store; this.intent = intent; this.busy = new Set(); }
  list() { return this.store.list('pushpass'); }
  // What was sent to a chat in the person's name since a moment. typed: only what came from their message box.
  said(runId, since, { typed = false } = {}) {
    if (!runId) return [];
    return this.store.db.prepare("SELECT sequence, uid, value, created_at FROM events WHERE run_id=? AND kind='human-message' AND visible=1 AND created_at>=? ORDER BY created_at, sequence").all(runId, since)
      .map(row => ({ ...JSON.parse(row.value), sequence: Number(row.sequence), uid: row.uid, at: row.created_at })).filter(item => !item.outside && (!typed || item.typed === true));
  }
  stopped(chat, pass) {
    return this.said(chat, pass.words.at).some(item => item.uid !== pass.words.uid && !/^Scheduled message /.test(item.text) && (saysStop(item.text) || this.intent(item.text) === 'no'));
  }
  chatOf(agentId) { return agentId === 'main' ? latestLocalMain(this.store.list('run'))?.id || '' : this.store.get('specialist', agentId)?.runId || ''; }
  // The newest words about a push decide, as they do in an agent's own chat.
  words(runId) {
    for (const item of this.said(runId, new Date(Date.now() - HOLD_MS).toISOString(), { typed: true }).reverse()) {
      const own = ownWords(item.text), want = asksAbout(own) ? '' : this.intent(own);
      if (this.intent(item.text) === 'no') return null;
      if (want) return { ...item, own, way: want };
      if (saysStop(item.text)) return null;
    }
    return null;
  }
  manager(runId) {
    const caller = chatCaller(this.store, runId), run = caller && this.store.get('run', runId);
    if (!caller || run.roomOf || run.roomTurn?.roomId || (caller.kind !== 'main' && !caller.manager) || this.chatOf(caller.id) !== run.id) throw new Error('Only an agent the person marked as manager, or Rex Agent, can pass a push on, and only from its own chat with the person.');
    return caller;
  }
  repository(wanted, agent) {
    const all = this.store.config().repositories || [], key = String(wanted || agent.projectSlug || '').trim().toLowerCase();
    const folder = this.desk.memory?.list?.().find(item => String(item.slug || '').toLowerCase() === key)?.path;
    const found = all.find(item => folder && longPath(item.path).toLowerCase() === longPath(folder).toLowerCase()) || all.find(item => [item.id, item.name].some(value => String(value || '').toLowerCase() === key)) || (wanted ? null : all.find(item => item.id === agent.repositoryId));
    if (!found) throw new Error(`No project "${wanted || agent.projectSlug || ''}" on this computer (see desk_repositories).`);
    return found;
  }
  async commit(repository, { commit = '', pullRequest = '' }) {
    if (Boolean(commit) === Boolean(pullRequest)) throw new Error('Name the commit or the pull request that goes out, one of the two.');
    if (commit) {
      if (!/^[0-9a-f]{7,40}$/i.test(commit)) throw new Error('Give the commit as its id, at least 7 characters.');
      try { return (await git(repository.path, ['rev-parse', '--verify', '--quiet', `${commit}^{commit}`])).trim(); } catch { throw new Error(`Commit ${commit} is not in ${repository.name} on this computer.`); }
    }
    if (!/^(#?\d+|https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+)$/.test(pullRequest)) throw new Error('Give the pull request as its number or its GitHub link.');
    const { stdout } = await this.desk.gh(['pr', 'view', pullRequest.replace(/^#/, ''), '--json', 'headRefOid,state'], { cwd: repository.path, timeout: 20000 });
    const seen = JSON.parse(String(stdout || '{}'));
    if (seen.state !== 'OPEN' || !/^[0-9a-f]{40}$/i.test(seen.headRefOid || '')) throw new Error(`Pull request ${pullRequest} is not open.`);
    return seen.headRefOid;
  }
  async give(runId, { agent, project = '', target = '', commit = '', pullRequest = '', first = '' }) {
    const caller = this.manager(runId), branch = String(target).trim().replace(/^origin\//, '');
    if (!agent || agent.id === caller.id) throw new Error('Name the agent that holds the work. For your own work the words in this chat already count.');
    if (this.desk.peers?.isRemote?.(agent)) throw new Error(`${agent.name} works on another computer, so this cannot reach it. Ask the person to type the push in its chat.`);
    if (!branch) throw new Error('Name the branch it goes to.');
    const repository = this.repository(project, agent);
    await git(repository.path, ['check-ref-format', '--branch', branch]);
    const full = await this.commit(repository, { commit: String(commit).trim(), pullRequest: String(pullRequest).trim() });
    this.manager(runId);
    const words = this.words(runId);
    if (!words) throw new Error('The person has not typed a push in this chat in the last 4 hours, or they said stop, wait or no after it. A report, a quote, a task or an answer in Needs you does not count. Tell them what is ready and let them type it.');
    const named = branchesNamed(words.own);
    if (named.length && !named.some(name => trunk(name) === trunk(branch))) throw new Error(`The person said ${named.join(' and ')}, not ${branch}.`);
    if (first && (words.way !== 'direct' || first === branch)) throw new Error('A first branch only goes with a straight push to another branch.');
    const same = item => item.agentId === agent.id && item.repositoryId === repository.id && item.target === branch;
    if (this.list().some(item => same(item) && item.usedAt && item.words.uid === words.uid)) throw new Error(`Those words were already used for a push of ${agent.name} to ${branch}. Another push needs new words from the person.`);
    for (const item of this.list()) if ((same(item) && !item.usedAt) || Date.now() - Date.parse(item.at) > KEEP_MS) this.store.delete('pushpass', item.id);
    const pass = { id: newId(), words: { runId, uid: words.uid, at: words.at }, managerId: caller.id, manager: caller.name, agentId: agent.id, agent: agent.name, repositoryId: repository.id, project: repository.name,
      target: branch, first, way: words.way, commit: full, at: now(), expiresAt: new Date(Date.parse(words.at) + HOLD_MS).toISOString(), firstAt: '', usedAt: '' };
    this.store.put('pushpass', pass.id, pass);
    const quote = words.own.replace(/\s+/g, ' ').slice(0, 80), short = full.slice(0, 8), where = first ? `${first}, then ${branch}` : branch;
    const line = { quote, manager: caller.name, agent: agent.name, commit: short, project: repository.name, first, target: branch, way: words.way,
      message: `You told ${caller.name} "${quote}". ${agent.name} sends ${short} of ${repository.name} ${words.way === 'direct' ? `straight to ${where}` : `as a pull request into ${where}`}.` };
    for (const chat of new Set([runId, this.chatOf(agent.id)])) if (chat) this.store.event(chat, 'push-passed', line, true);
    return { passed: true, agent: agent.name, project: repository.name, commit: short, target: branch, ...(first ? { first } : {}), how: words.way === 'direct' ? 'straight push' : 'pull request', until: pass.expiresAt,
      note: `Tell ${agent.name} to call desk_publish with targetBranch${words.way === 'direct' ? ' and direct: true' : ''} for exactly this commit. A new commit needs passing on again.` };
  }
  // Why a pass no longer holds, or '' while it does.
  ended(pass) {
    const giver = pass.managerId === 'main' ? null : this.store.get('specialist', pass.managerId);
    if (pass.usedAt) return 'It was used already.';
    if (Date.parse(pass.expiresAt) <= Date.now()) return 'It is older than 4 hours.';
    if (pass.managerId !== 'main' && (!giver?.manager || giver.shadowOf)) return `${pass.manager} is no longer a manager.`;
    if (!this.said(pass.words.runId, pass.words.at, { typed: true }).some(item => item.uid === pass.words.uid)) return 'The person took their words back.';
    return [pass.words.runId, this.chatOf(pass.managerId), this.chatOf(pass.agentId)].some(chat => this.stopped(chat, pass)) ? 'The person said stop, wait or no after it.' : '';
  }
  // The pass that covers this push, or why the ones there do not. asker is the chat that really calls, never one it names.
  async find(session, asker, { worktree = '', targetBranch = '', direct }, own) {
    const agentOf = run => run?.roomAgent || run?.specialistId || '', agentId = agentOf(asker);
    if (!agentId || agentId !== agentOf(session)) return {};
    const mine = this.list().filter(item => item.agentId === agentId).sort((left, right) => right.at.localeCompare(left.at));
    if (!mine.length) return {};
    const room = Boolean(session.roomOf || session.roomTurn?.roomId);
    if (own === 'no' && room) return { why: 'The person said no in this chat.' };
    const live = mine.filter(item => !this.ended(item));
    if (!live.length) return { why: `The push ${mine[0].manager} passed on does not count any more. ${this.ended(mine[0])}` };
    const folder = session.worktree || worktree; if (!folder) return { why: 'Pass worktree, the folder of the work.' };
    const repository = await this.desk.repositoryOf(folder).catch(() => null), head = (await git(folder, ['rev-parse', 'HEAD']).catch(() => '')).trim();
    const here = live.filter(item => item.repositoryId === repository?.id);
    if (!here.length) return { why: `${live[0].manager} passed on a push of ${live[0].project}, not of this project.` };
    const target = targetBranch || (direct === true && here.length === 1 ? here[0].target : '');
    const step = item => (item.target === target ? 'usedAt' : item.first && item.first === target && !item.firstAt ? 'firstAt' : '');
    const pass = here.find(step);
    if (!pass) return { why: `${here[0].manager} passed on a push to ${[here[0].first, here[0].target].filter(Boolean).join(', then ')}, not to ${target || 'another branch'}.` };
    if (pass.commit !== head) return { why: `${pass.manager} passed on commit ${pass.commit.slice(0, 8)} and this folder is at ${head.slice(0, 8)}. ${pass.manager} has to pass the new commit on.` };
    if (pass.way === 'pr' && direct) return { why: 'The person asked for a push, not for one without a pull request.' };
    if (pass.way === 'direct' && direct === false) return {};
    const later = item => { const words = ownWords(item.text); return item.uid !== pass.words.uid && !asksAbout(words) && this.intent(words) === 'pr'; };
    if (pass.way === 'direct' && own === 'pr' && (room || this.said(session.id, pass.words.at).some(later))) return { why: 'The person asked for a pull request in this chat after that.' };
    return { pass, step: step(pass), target };
  }
  async use(pass, step, work) {
    if (this.busy.has(pass.id)) throw new Error('This push is already on its way.');
    this.busy.add(pass.id);
    try {
      const why = this.ended(this.store.get('pushpass', pass.id) || { ...pass, usedAt: now() }); if (why) throw new Error(`The push ${pass.manager} passed on does not count any more. ${why}`);
      const result = await work(() => this.ended(pass));
      this.store.put('pushpass', pass.id, { ...pass, ...this.store.get('pushpass', pass.id), [step]: now() });
      return result;
    } finally { this.busy.delete(pass.id); }
  }
}
