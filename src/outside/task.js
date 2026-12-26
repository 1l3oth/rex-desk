// A task another AI handed in: done on a fresh copy of the project, looked at by the person, and only then put in.
import path from 'node:path';
import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import { cleanCopy, keyName } from './copy.js';
import { checkOut, hides, plainPart, visible } from './text.js';

export const TASK_LIMITS = { seconds: 1800, steps: 200, tokens: Infinity, usd: 3 };
const SHOWN = 20_000, NAMED = 5, LISTED = 200, DAY = 24 * 3600_000;
// What can run, or tell an agent what to do, once it is in the project.
const RUNS = new RegExp(`^(${[
  String.raw`\.(github|claude|codex|gemini|agents?|vscode|cursor|windsurf|husky|githooks|circleci|devcontainer|roo|kiro|junie|idea)`, 'hooks|skills|scripts',
  String.raw`\.(mcp\.json|cursorrules|windsurfrules|clinerules|envrc|gitattributes|gitmodules|lfsconfig|gitlab-ci\.yml|pre-commit-config\.yaml|pnpmfile\.cjs|aider\.conf\.yml)`,
  String.raw`\.eslintrc(\.(js|cjs))?|(agents(\.override)?|claude(\.local)?|gemini)\.md`,
  String.raw`package\.json|makefile|justfile|rakefile|jenkinsfile|dockerfile|opencode\.jsonc?`,
  String.raw`(docker-)?compose\.ya?ml|azure-pipelines\.ya?ml|lefthook(-local)?\.ya?ml`,
  String.raw`setup\.py|conftest\.py|pyproject\.toml|cargo\.toml|build\.rs`,
  String.raw`.*\.(sh|bash|ps1|bat|cmd|exe|dll|msi|vbs|gradle|csproj)|.*\.config\.(js|cjs|mjs|ts|cts|mts)`,
].join('|')})$`, 'i');
export const canRun = name => name.split('/').some(part => RUNS.test(part));
const takeable = parts => parts.every(plainPart) && !keyName(parts) && !parts.some(part => /^node_modules$/i.test(part));

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
// latin1 keeps every byte as it is, so only the line endings change.
const lf = bytes => (bytes.includes(0) ? bytes : Buffer.from(bytes.toString('latin1').replaceAll('\r\n', '\n'), 'latin1'));
const crlf = bytes => Buffer.from(bytes.toString('latin1').replace(/\r?\n/g, '\r\n'), 'latin1');
// A file with a zero byte that is not valid UTF-8 either is no text: a picture, a program.
const readable = bytes => { try { return new TextDecoder('utf-8', { fatal: bytes.includes(0) }).decode(bytes); } catch { return ''; } };
const hidingLines = bytes => readable(bytes).replaceAll('\r\n', '\n').split('\n').filter(line => !/^[\t\x20-\x7e]*$/.test(line) && hides(line));
// Did the agent write a line with a hiding sign that was not there before?
const putHidden = (before, after) => { const had = new Set(hidingLines(before)); return hidingLines(after).some(line => !had.has(line)); };
const many = names => `${names.slice(0, NAMED).join(', ')}${names.length > NAMED ? ` and ${names.length - NAMED} more` : ''}`;

// It waits between files, so a big project never stops the app.
async function snapshot(folder, at = '', found = new Map()) {
  for (const entry of await readdir(path.join(folder, at), { withFileTypes: true })) {
    const name = at ? `${at}/${entry.name}` : entry.name;
    if (entry.isDirectory()) await snapshot(folder, name, found);
    else if (entry.isFile()) { const bytes = await readFile(path.join(folder, name)); found.set(name, { raw: hash(bytes), lf: hash(lf(bytes)) }); }
  }
  return found;
}

// Is the project's file still what the copy started from? A link anywhere on the way is a no.
function asCopied(project, name, before) {
  const parts = name.split('/');
  let at = project;
  for (const [index, part] of parts.entries()) {
    at = path.join(at, part);
    let stat;
    try { stat = lstatSync(at); } catch { return !before; }
    if (stat.isSymbolicLink() || (index < parts.length - 1 ? !stat.isDirectory() : !stat.isFile() || stat.nlink > 1)) return false;
  }
  return Boolean(before) && hash(lf(readFileSync(at))) === before.lf;
}

export class Tasks {
  constructor(outside, { copy = cleanCopy, write = writeFileSync } = {}) {
    Object.assign(this, { outside, copy, write, queue: Promise.resolve() });
    outside.tasks = this;
    outside.question?.signUp('task.start', pressed => this.start(pressed));
    outside.question?.signUp('task.take-in', pressed => this.takeIn(pressed));
    this.tidy();
  }
  get root() { return path.join(this.outside.desk.store.directory, 'outside-tasks'); }
  folderOf(item) { return path.join(this.root, item.id); }
  // Claude Code holds the copy open for a moment after a stop: tidy takes what is left.
  drop(item) { try { rmSync(this.folderOf(item), { recursive: true, force: true }); } catch { /* next tidy */ } }
  item(cn, number) { return this.outside.calls.item(cn, number); }
  save(item, patch) { return this.outside.calls.save(item, patch); }

  agent(id) { return id === 'main' ? null : this.outside.desk.store.get('specialist', id); }
  project(id) { const agent = this.agent(id); return (agent && this.outside.desk.specialists?.folder(agent)) || ''; }
  // Only Claude Code, also with OpenRouter, can be held to reading and editing one folder.
  ready(id) {
    const ai = this.outside.settings().answers[id] || this.agent(id)?.provider || this.outside.desk.store.config().provider || 'claude';
    return Boolean(this.project(id)) && ['claude', 'openrouter'].includes(ai);
  }

  // ---------- the run ----------

  // The press on "Yes, start" or "No".
  start(pressed) {
    const { number, choice } = this.outside.take1(pressed, 'task.start'), item = this.item(pressed.cn, number);
    if (item?.state !== 'waiting_yes' || item.look) return { why: 'failed' };
    const yes = choice === 'yes', connection = this.outside.get(item.cn);
    this.outside.answered(item.cn, yes);
    if (!yes) { this.save(item, { state: 'stopped' }); return { ok: true }; }
    if (this.outside.settings().off || connection?.state !== 'live' || !this.outside.calls.allowed(item, connection)) { this.save(item, { state: 'stopped' }); return { why: 'failed' }; }
    this.save(item, { state: 'received' });
    // One task at a time: the home computer is often slow.
    this.queue = this.queue.then(() => this.run(item.cn, number)).catch(error => this.outside.calls.failed(error));
    return { ok: true };
  }

  async run(cn, number) {
    const { calls } = this.outside, item = this.item(cn, number);
    if (calls.over || item?.state !== 'received') return;
    // A task can wait in line: its yes does not outlive Off, a pause or a right that was taken away.
    const connection = this.outside.get(cn);
    if (this.outside.settings().off || connection?.state !== 'live' || !calls.allowed(item, connection)) return void this.save(item, { state: 'stopped' });
    const controller = new AbortController();
    const done = this.work(item, controller.signal).catch(error => { calls.failed(error); this.drop(item); if (!calls.over && this.item(cn, number)?.state !== 'stopped') this.save(item, { state: 'failed' }); })
      .finally(() => calls.running.delete(item.id));
    calls.running.set(item.id, { cn, controller, done });
    await done;
  }

  async work(item, signal) {
    const { desk, calls } = this.outside, connection = this.outside.get(item.cn), { limits } = this.outside.settings();
    const left = limits.usd - this.outside.today().usd;
    if (left <= 0) return void this.save(item, { state: 'failed' });
    item = this.save(item, { state: 'working', startedAt: this.outside.now() });
    const home = this.folderOf(item), project = this.project(item.agentId);
    let made;
    try {
      mkdirSync(home, { recursive: true });
      made = await this.copy(project, { for: 'task', into: home });
    } catch (error) { calls.failed(error); this.drop(item); return signal.aborted ? undefined : void this.save(item, { state: 'failed', why: 'not_ready' }); }
    writeFileSync(path.join(home, 'base.json'), JSON.stringify({ project, folder: made.folder, leftOut: made.leftOut, files: [...await snapshot(made.folder)] }));
    if (signal.aborted) return this.drop(item);
    const result = await desk.net.lockedTurn({ agentId: item.agentId, ai: this.outside.settings().answers[item.agentId] || '', talk: { from: connection.name }, text: item.text, folder: made.folder, task: true, limit: { ...TASK_LIMITS, usd: Math.min(TASK_LIMITS.usd, left) }, signal });
    if (calls.over) return;
    this.outside.spend(item.cn, result.used);
    if (signal.aborted) return this.drop(item);
    if (result.end === 'needs') { this.drop(item); return void this.save(item, { state: 'failed', why: result.needs }); }
    await this.finish(item, result, signal);
  }

  // What the person is asked about: the changes, and the report for the other AI. A question of the agent is for the person alone.
  async finish(item, { end, text }, signal) {
    const said = end === 'done' || end === 'asks' ? visible(text).trim() : '';
    const answer = end === 'done' ? said : '', asks = end === 'asks' ? said : '';
    const hidden = Boolean(answer) && checkOut(text).found.some(each => each.what === 'hidden');
    const changes = await this.changes(item);
    // Off or Stop may have come while the copy was read, or the app is ending.
    if (this.item(item.cn, item.number)?.state !== 'working') return this.drop(item);
    if (signal.aborted) return;
    if (!changes.files.length && !answer && !asks) { this.drop(item); return void this.save(item, { state: 'failed' }); }
    const need = [...(changes.files.length || asks ? ['take'] : []), ...(answer ? ['send'] : [])];
    item = this.save(item, { state: 'waiting_yes', lookAt: this.outside.now(), look: { need, got: {}, asks, limit: end === 'limit', sum: changes.sum }, ...(answer ? { held: answer, hidden } : {}) });
    if (need.includes('take')) await this.askTakeIn(item, changes);
    if (need.includes('send') && this.item(item.cn, item.number)?.state === 'waiting_yes') await this.askSend(item);
  }

  // ---------- the look ----------

  async changes(item) {
    const { project, folder, leftOut, files } = JSON.parse(readFileSync(path.join(this.folderOf(item), 'base.json'), 'utf8'));
    const base = new Map(files), now = await snapshot(folder), ours = new Set(leftOut.map(name => name.toLowerCase()));
    const changed = [], notTaken = [];
    for (const name of new Set([...base.keys(), ...now.keys()])) {
      const before = base.get(name), after = now.get(name);
      if (before?.raw === after?.raw) continue;
      // A name that was left out of the copy is a file of the project: it is never written over.
      if (!takeable(name.split('/')) || (!before && ours.has(name.toLowerCase()))) notTaken.push(name);
      else {
        const old = before && after ? await readFile(path.join(project, name)).catch(() => Buffer.alloc(0)) : Buffer.alloc(0);
        const hidden = Boolean(after) && putHidden(old, await readFile(path.join(folder, name)));
        changed.push({ name, what: !before ? 'added' : !after ? 'deleted' : 'changed', runs: canRun(name), hidden });
      }
    }
    changed.sort((a, b) => b.runs - a.runs || a.name.localeCompare(b.name));
    // What the person is asked about, to the letter: a yes counts for nothing else.
    const sum = hash(JSON.stringify(changed.map(file => [file.name, file.what, now.get(file.name)?.raw])));
    // Sorted again only after the sum: what counts as hidden hangs on the project's file, which may change while the question waits.
    changed.sort((a, b) => b.hidden - a.hidden);
    return { project, folder, base, leftOut, files: changed, notTaken, sum };
  }

  async look(cn, number) {
    const item = this.item(cn, number);
    if (item?.state !== 'waiting_yes' || !item.look) return null;
    const { project, folder, base, files, notTaken, leftOut } = await this.changes(item);
    const read = (root, name) => { try { const bytes = readFileSync(path.join(root, name)); return bytes.includes(0) || bytes.length > SHOWN ? null : bytes.toString('utf8'); } catch { return null; } };
    return {
      number, agent: item.agent, task: item.text, answer: item.held ?? item.out ?? '', asks: item.look.asks, limit: item.look.limit, notTaken, leftOut,
      files: files.map(file => {
        const same = asCopied(project, file.name, base.get(file.name));
        return { ...file, ...(same ? {} : { moved: true }), before: same && file.what !== 'added' ? read(project, file.name) : null, after: file.what === 'deleted' ? null : read(folder, file.name) };
      }),
    };
  }

  ask(action, item, { yes, no, facts, details }) {
    const connection = this.outside.get(item.cn);
    return this.outside.question.askPerson({ action, from: { cn: item.cn, name: connection.name }, facts, details, choices: [{ id: 'yes', label: yes }, { id: 'no', label: no }], hours: (item.lookAt + DAY - this.outside.now()) / 3600_000, then: { do: action, cn: item.cn, number: item.number } });
  }

  askTakeIn(item, { files, notTaken, leftOut }) {
    const { name } = this.outside.get(item.cn), runs = files.filter(file => file.runs).map(file => file.name), hidden = files.filter(file => file.hidden).map(file => file.name);
    const details = [
      ...(item.look.limit ? ['It stopped at its limit: the work may be half done.'] : []),
      ...files.slice(0, LISTED).map(file => `${file.what}: ${file.name}${file.runs ? ' (can run or give orders)' : ''}`),
      ...(files.length > LISTED ? [`and ${files.length - LISTED} more files`] : []),
      ...(notTaken.length ? [`Never taken in: ${many(notTaken)}`] : []),
      ...(leftOut.length ? [`Left out of its version: ${many(leftOut)}`] : []),
    ];
    const facts = files.length
      ? [`Take in what ${item.agent} did for ${name}?`, `${files.length} ${files.length === 1 ? 'file changes' : 'files change'}.${runs.length ? ` Can run or give orders: ${many(runs)}.` : ''}${hidden.length ? ` Hidden characters in: ${many(hidden)}.` : ''}${item.look.asks ? ` The agent asks you: ${item.look.asks}` : ''}`,
        'Taking it in means you trust this code. It runs the next time you or an agent starts the project.']
      : [`${item.agent} asks you about the task of ${name}.`, item.look.asks, 'Nothing was changed.'];
    return this.ask('task.take-in', item, { yes: files.length ? 'Take it in' : 'I have seen it', no: 'Throw it away', facts, details });
  }

  // All off closed the questions about what goes out, and none is asked while it holds.
  askAgain() { for (const item of this.outside.calls.items()) if (item.state === 'waiting_yes' && item.look?.need.includes('send') && item.look.got.send === undefined && this.outside.calls.recent(item)) void this.askSend(item); }
  // Always a press, also when nothing in the answer looks wrong.
  askSend(item) {
    if (this.outside.settings().off) return null;
    const { name } = this.outside.get(item.cn), held = checkOut(item.held, { secrets: this.outside.calls.secrets() }).found.map(each => each.what);
    const found = [...new Set([...(item.hidden ? ['hidden'] : []), ...held])].map(what => `Look again: it may hold ${what === 'link' || what === 'embed' ? 'a link' : `a ${what}`}.`);
    const addresses = [...new Set(item.held.match(/\bhttps?:\/\/[^\s<>"')\]]+/gi) || [])];
    return this.ask('answer.send', item, { yes: 'Yes, send it', no: 'No', facts: [`Send this answer of ${item.agent} to ${name}?`, item.held, 'It is sent only if you say so.'], details: [...found, ...addresses] });
  }

  // ---------- the two presses at the end ----------

  decide(item, what, yes, patch = {}) {
    // The other press, or Off, may have come while this one was at work.
    item = this.item(item.cn, item.number);
    if (item?.state !== 'waiting_yes') return item;
    const next = this.save(item, { ...patch, look: { ...item.look, got: { ...item.look.got, [what]: yes } } }), { need, got } = next.look;
    if (need.some(each => got[each] === undefined)) return next;
    this.drop(next);
    return this.save(next, { state: got.take || got.send ? 'done' : 'stopped', held: undefined });
  }

  // The press on "Take it in" or "Throw it away".
  async takeIn(pressed) {
    const { number, choice } = this.outside.take1(pressed, 'task.take-in'), item = this.item(pressed.cn, number);
    if (item?.state !== 'waiting_yes' || !item.look?.need.includes('take') || item.look.got.take !== undefined) return { why: 'failed' };
    if (choice !== 'yes') return this.throwAway(item);
    const changes = await this.changes(item), { project, folder, base, files } = changes;
    if (this.item(item.cn, item.number)?.state !== 'waiting_yes') return { why: 'failed' };
    // The copy is not what the person was asked about: something wrote into it since.
    if (changes.sum !== item.look.sum) { this.decide(item, 'take', false); return { why: 'failed' }; }
    const moved = files.filter(file => !asCopied(project, file.name, base.get(file.name))).map(file => file.name);
    // All or nothing. The question is asked again, so it can be taken in later or thrown away.
    if (moved.length) { await this.askTakeIn(item, changes); return { why: 'changed', files: moved }; }
    const undo = [];
    try {
      for (const file of [...files].sort((a, b) => (b.what === 'deleted') - (a.what === 'deleted'))) {
        const target = path.join(project, file.name), old = file.what === 'added' ? null : readFileSync(target);
        if (file.what === 'deleted') { rmSync(target); undo.push(() => writeFileSync(target, old)); continue; }
        let bytes = readFileSync(path.join(folder, file.name));
        // A file with Windows line endings in the project keeps them.
        if (old && !bytes.includes(0) && old.includes('\r\n')) bytes = crlf(bytes);
        mkdirSync(path.dirname(target), { recursive: true });
        // A write can break off halfway, on a full disk: what it began is put back too. A file that was already there is not ours to remove.
        if (old) undo.push(() => writeFileSync(target, old));
        try { this.write(target, bytes, old ? undefined : { flag: 'wx' }); } catch (error) { if (!old && error.code !== 'EEXIST') undo.push(() => rmSync(target, { force: true })); throw error; }
        if (!old) undo.push(() => rmSync(target));
      }
    } catch (error) {
      // A file held open by an editor: what was already written goes back.
      for (const back of undo.reverse()) try { back(); } catch (failed) { this.outside.calls.failed(failed); }
      this.outside.calls.failed(error);
      await this.askTakeIn(item, changes);
      return { why: 'failed' };
    }
    this.decide(item, 'take', files.length > 0);
    return { ok: true };
  }

  throwAway(item) { this.decide(item, 'take', false); return { ok: true }; }
  // The press on "Send this answer?", checked by the caller.
  send(item, yes) { this.decide(item, 'send', yes, { ...(yes ? { out: item.held } : {}), held: undefined }); return { ok: true }; }

  // ---------- ending ----------

  stop(item) { this.drop(item); }
  // Nobody answered for a day: what was not said yes to is a no.
  expire(item) {
    this.outside.question?.close?.(item.cn, item.number);
    let next = item;
    for (const what of item.look.need) if (next.look.got[what] === undefined) next = this.decide(next, what, false);
  }
  // Copies of tasks that are over.
  tidy() {
    let names = [];
    try { names = readdirSync(this.root); } catch { return; }
    for (const id of names) {
      const item = this.outside.desk.store.get('outside-item', id);
      if (!this.outside.calls.running.has(id) && !(item?.state === 'waiting_yes' && item.look)) this.drop({ id });
    }
  }
}
