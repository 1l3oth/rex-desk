// The six tools on this computer: what a call may start, what it gets back and when.
import { randomInt } from 'node:crypto';
import { checkOut, clean, visible } from './text.js';

const WAIT = 30_000, DAY = 86_400_000, KEEP = 30 * DAY, TURNS_MOST = 24_000, ASKS_EACH = 2, ASKS_ALL = 5, AT_ONCE = 2;
const OPEN = ['received', 'waiting_yes', 'working', 'needs_answer'];
const TOOLS = ['list_agents', 'ask_agent', 'hand_in_task', 'get_result', 'stop_task'];
const refuse = code => ({ refuse: code });
const textOf = input => {
  const cleaned = clean(input);
  return cleaned.tooLong ? refuse('too_long') : cleaned.refused || !cleaned.text.trim() ? refuse('bad_text') : { text: cleaned.text };
};

// A secret saved as JSON ({"botToken": "..."}) is also looked for value by value.
const values = saved => {
  const found = [saved], walk = each => { if (typeof each === 'string') { if (each.length >= 12) found.push(each); } else if (each && typeof each === 'object') Object.values(each).forEach(walk); };
  try { walk(JSON.parse(saved)); } catch { /* saved plain */ }
  return found;
};

export class Calls {
  constructor(outside) {
    this.outside = outside; this.running = new Map(); this.seen = new Map();
    // What was still being worked on when the app ended will never come.
    for (const item of this.store.list('outside-item')) if (item.state === 'received' || item.state === 'working') this.save(item, { state: 'failed' });
  }
  get store() { return this.outside.desk.store; }
  items(cn) { return this.store.list('outside-item').filter(item => !cn || item.cn === cn); }
  item(cn, number) { return this.store.get('outside-item', `${cn}.${number}`); }
  save(item, patch) {
    const next = { ...(this.store.get('outside-item', item.id) || item), ...patch, sealed: true };
    this.store.put('outside-item', next.id, next);
    this.outside.changed();
    return next;
  }
  create(cn, kind, agentId, text, state) {
    let number;
    do number = `${kind === 'task' ? 'T' : 'Q'}${String(randomInt(0, 1_000_000)).padStart(6, '0')}`; while (this.item(cn, number));
    return this.save({ id: `${cn}.${number}`, cn, number, kind, agentId, agent: this.outside.agentName(agentId), text, turns: [], state, createdAt: new Date(this.outside.now()).toISOString() }, {});
  }

  // The same call number again gets the same answer and never runs twice, also after a restart.
  run(connection, call) {
    // Under its connection: a number the server used before must not fetch another connection's answer.
    const { at } = call.head, id = `${connection.id}.${call.head.id}`, kept = this.store.get('outside-call', id);
    if (kept?.body) return Promise.resolve(kept.body);
    let work = this.seen.get(id);
    if (work) return work;
    if (kept) return Promise.resolve(refuse('try_again'));
    const record = { id, cn: connection.id, at, sealed: true };
    this.store.put('outside-call', id, record);
    work = this.handle(connection.id, call).catch(error => { this.failed(error); return refuse('try_again'); })
      .then(body => { this.store.put('outside-call', id, { ...record, body }); this.seen.delete(id); this.note(connection, call, body); return body; });
    this.seen.set(id, work);
    return work;
  }
  get over() { return this.closed || this.outside.desk.closed; }
  // Which app did what with which agent, never a text. Asking for a result is not written down.
  note(connection, { body }, reply) {
    const tool = TOOLS.includes(body?.tool) ? body.tool : 'unknown';
    if (this.over || tool === 'get_result') return;
    const number = reply.number || '';
    this.outside.note({ cn: connection.id, app: connection.name, tool, agent: (number && this.item(connection.id, number)?.agent) || '', number, word: reply.refuse || reply.state || 'ok' });
  }
  // Only the kind of the error: its words could quote the talk, and an event would go into the cloud copy.
  failed(error) { if (!this.over) this.outside.note({ cn: '', word: 'error', tool: String(error.code || error.name) }); }
  // The app is ending: the work stops, and what waits for a yes is still there next time.
  close() { this.closed = true; for (const { controller } of this.running.values()) controller.abort(); }
  // Off and Pause win over everything, also over an answer that is already there.
  no(connection) { return this.outside.settings().off || connection?.state === 'paused' ? refuse('paused') : null; }

  async handle(cn, { head, body }) {
    const connection = this.outside.get(cn), stopped = this.no(connection);
    if (stopped) return stopped;
    const { tool } = body || {}, input = body?.in || {};
    // One that is not live is answered like one that is not known.
    if (connection?.state !== 'live') return refuse('try_again');
    const tools = { list_agents: () => this.agents(connection), ask_agent: until => this.ask(connection, input, until), hand_in_task: until => this.task(connection, input, until), get_result: until => this.result(connection, input, until), stop_task: () => this.stopOne(connection, input) };
    if (!Object.hasOwn(tools, tool)) return refuse('try_again');
    const reply = await tools[tool](head.at + WAIT);
    // Looked at again as the answer leaves: it may have waited.
    const now = this.outside.get(cn);
    return this.no(now) || (now?.state === 'live' ? reply : refuse('try_again'));
  }

  agents(connection) { return { agents: connection.agents.map(id => ({ name: this.outside.agentName(id) })).filter(each => each.name) }; }
  agentBy(connection, name) {
    const wanted = String(name ?? '').trim().toLowerCase();
    return connection.agents.find(id => wanted && this.outside.agentName(id).toLowerCase() === wanted) || '';
  }
  // An AI sees only what was asked under its own sign-in: not what an earlier one asked at the same address.
  since(connection, item) { return Boolean(item) && Date.parse(item.createdAt) >= (connection.joinedAt || 0); }
  theirs(connection, number) { const item = this.item(connection.id, number); return this.since(connection, item) ? item : null; }
  same(connection, agentId, text) { return this.items(connection.id).find(item => item.agentId === agentId && item.text === text && OPEN.includes(item.state) && this.since(connection, item)); }

  async ask(connection, { agent, question, number }, until) {
    const cn = connection.id;
    if (!connection.rights.ask) return refuse('not_allowed');
    let item = number ? this.theirs(connection, number) : null;
    if (number && item?.kind !== 'question') return refuse('unknown');
    if (item && !this.allowed(item, connection)) return refuse('not_allowed');
    // With a number the text is the answer to what the agent asked back.
    if (item && item.state !== 'needs_answer') return this.answer(item, until);
    const agentId = item ? item.agentId : this.agentBy(connection, agent);
    if (!agentId || !connection.agents.includes(agentId)) return refuse('wrong_agent');
    const { text, refuse: bad } = textOf(question);
    if (bad) return refuse(bad);
    const same = !item && this.same(connection, agentId, text);
    if (same) return this.answer(same, until);
    const no = this.outside.left(cn, 'question');
    if (no) return refuse(no);
    item = item ? this.save(item, { turns: [...item.turns, { from: 'them', text: item.text }, { from: 'us', text: item.ask }], text, ask: '', state: 'received' }) : this.create(cn, 'question', agentId, text, 'received');
    this.outside.started(cn, 'question');
    this.start(item);
    return this.answer(item, until);
  }

  start(item) {
    const controller = new AbortController();
    const done = this.work(item, controller.signal).catch(error => { this.failed(error); if (!this.over) this.save(item, { state: 'failed' }); })
      .finally(() => this.running.delete(item.id));
    this.running.set(item.id, { cn: item.cn, controller, done });
  }
  async work(item, signal) {
    const { desk } = this.outside, connection = this.outside.get(item.cn);
    item = this.save(item, { state: 'working', startedAt: this.outside.now(), project: connection.rights.project || '' });
    const project = this.outside.projectPath(connection.rights.project);
    let folder;
    try { folder = project ? desk.net.copies.take(project) || await desk.net.copies.make(project) : desk.net.folder(item.agentId); }
    catch (error) { this.failed(error); return void (signal.aborted || this.save(item, { state: 'failed', why: 'not_ready' })); }
    if (signal.aborted) return;
    // A talk that grew too long starts empty.
    const turns = item.turns.reduce((sum, turn) => sum + turn.text.length, 0) > TURNS_MOST ? [] : item.turns;
    const result = await desk.net.lockedTurn({ agentId: item.agentId, ai: this.outside.settings().answers[item.agentId] || '', talk: { from: connection.name, turns }, text: item.text, folder, limit: {}, signal });
    if (this.over) return;
    this.outside.spend(item.cn, result.used);
    if (signal.aborted) return;
    if (result.end === 'done' || result.end === 'asks') return this.check(item, result);
    this.save(item, result.end === 'needs' ? { state: 'failed', why: result.needs } : { state: result.end === 'stopped' ? 'stopped' : 'failed' });
  }
  secrets() {
    const open = value => { try { return this.store.decrypt(value); } catch { return ''; } };
    return [...this.store.list('secret'), ...this.outside.list().map(connection => connection.secret)].filter(value => typeof value === 'string' && value).map(open).filter(Boolean).flatMap(values);
  }
  openAsks(cn) { return this.items(cn).filter(item => item.state === 'waiting_yes').length; }
  tooManyAsks(cn) { return this.openAsks(cn) >= ASKS_EACH || this.openAsks() >= ASKS_ALL; }
  async check(item, { end, text }) {
    const secrets = this.secrets(), checked = checkOut(text, { secrets });
    if (checked.ok) return void this.save(item, end === 'asks' ? { state: 'needs_answer', ask: checked.text } : { state: 'done', out: checked.text });
    // Held: the person reads all of it, the hiding signs taken out, and decides.
    const shown = visible(text);
    // Nothing but hiding signs is no answer.
    if (!shown.trim()) return void this.save(item, { state: 'failed' });
    if (!this.outside.question || this.tooManyAsks(item.cn)) return void this.save(item, { state: 'stopped' });
    const connection = this.outside.get(item.cn);
    // Looked at again as shown: a sign taken out can uncover what it split.
    const found = new Set([...checked.found, ...checkOut(shown, { secrets }).found].map(each => each.what));
    this.save(item, { state: 'waiting_yes', held: shown, asks: end === 'asks' });
    await this.outside.ask('answer.send', { cn: item.cn, name: connection.name, yes: 'Yes, send it', hours: 24, data: { number: item.number },
      facts: [`Send this answer of ${item.agent} to ${connection.name}?`, shown, 'Rex Desk held it: it may hold a secret, a key, a path on this computer or a link.'], details: [...found] });
  }
  // The press on "Send this answer?".
  send(pressed) {
    const { number, choice } = this.outside.take1(pressed, 'answer.send'), item = this.item(pressed.cn, number);
    if (item?.state !== 'waiting_yes' || item.held === undefined) return { why: 'failed' };
    this.outside.answered(pressed.cn, choice === 'yes');
    if (item.kind === 'task') return this.outside.tasks.send(item, choice === 'yes');
    this.save(item, { ...(choice !== 'yes' ? { state: 'stopped' } : item.asks ? { state: 'needs_answer', ask: item.held } : { state: 'done', out: item.held }), held: undefined });
    return { ok: true };
  }

  async task(connection, { agent, task }) {
    const cn = connection.id;
    if (!connection.rights.task) return refuse('not_allowed');
    const agentId = this.agentBy(connection, agent);
    if (!agentId) return refuse('wrong_agent');
    const { text, refuse: bad } = textOf(task);
    if (bad) return refuse(bad);
    const same = this.same(connection, agentId, text);
    if (same) return this.view(same);
    if (!this.outside.question || (this.outside.tasks && !this.outside.tasks.ready(agentId))) return refuse('not_ready');
    const no = this.outside.left(cn, 'task') || (this.tooManyAsks(cn) ? 'busy' : '');
    if (no) return refuse(no);
    const item = this.create(cn, 'task', agentId, text, 'waiting_yes');
    this.outside.started(cn, 'task');
    await this.outside.ask('task.start', { cn, name: connection.name, yes: 'Yes, start', hours: 24, data: { number: item.number },
      facts: [`${connection.name} asks ${item.agent} to do something.`, text, `${item.agent} works on its own version. Nothing changes in your project until you take it in.`] });
    return this.view(item);
  }

  // A day from when there was last something to hear.
  recent(item) { return item && (item.lookAt || Date.parse(item.createdAt)) > this.outside.now() - DAY; }
  async result(connection, { number }, until) {
    if (!number) return { list: this.items(connection.id).filter(item => this.recent(item) && this.since(connection, item)).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 100).map(({ number: each, kind, state, agent }) => ({ number: each, kind, state, agent })) };
    const item = this.theirs(connection, number);
    return this.recent(item) ? this.answer(item, until) : refuse('unknown');
  }
  // Waits for work in hand, at most until the server is about to give up.
  async answer(item, until) {
    const running = this.running.get(item.id);
    if (running) {
      let timer;
      await Promise.race([running.done, new Promise(resolve => { timer = setTimeout(resolve, Math.max(0, until - this.outside.line.time()) || 0); })]);
      clearTimeout(timer);
    }
    // What the person took back since it started is not told either.
    const now = this.store.get('outside-item', item.id) || item, connection = this.outside.get(now.cn);
    return this.allowed(now, connection) ? this.view(now) : refuse('not_allowed');
  }
  allowed(item, connection) {
    return Boolean(connection?.agents.includes(item.agentId)) && (item.kind === 'question' ? connection.rights.ask : connection.rights.task) && (!item.project || item.project === connection.rights.project);
  }
  // Work on a right that was taken back stops, not only its answer.
  trim(connection) {
    if (connection.state === 'off') return;
    for (const [id, each] of this.running) {
      const item = each.cn === connection.id && this.store.get('outside-item', id);
      if (item && !this.allowed(item, connection)) this.halt(item);
    }
  }
  view({ state, number, out, ask, why, startedAt }) {
    if (state === 'failed' && why) return refuse('not_ready');
    const minutes = state === 'working' ? Math.floor((this.outside.now() - startedAt) / 60_000) : 0;
    return { state, number, ...(state === 'done' ? { answer: out } : {}), ...(state === 'needs_answer' ? { ask } : {}), ...(minutes ? { minutes } : {}) };
  }

  stopOne(connection, { number }) {
    const item = this.theirs(connection, number);
    if (!this.recent(item)) return refuse('unknown');
    return this.view(OPEN.includes(item.state) ? this.halt(item) : item);
  }
  halt(item) {
    this.running.get(item.id)?.controller.abort();
    if (item.kind === 'task') this.outside.tasks?.stop(item);
    this.outside.question?.close?.(item.cn, item.number);
    return this.save(item, { state: 'stopped', held: undefined });
  }
  // Off: everything of this connection ends now. All off (no cn) leaves what a task has finished: it is on this computer
  // and waits for the person, nobody else.
  stop(cn) { for (const item of this.items(cn)) if (OPEN.includes(item.state) && (cn || !item.look)) this.halt(item); }
  // One question at a time for each AI, two for the person.
  busy(cn) {
    const working = [...this.running.values()];
    return working.length >= AT_ONCE || working.some(each => each.cn === cn);
  }

  tidy() {
    const now = this.outside.now();
    for (const call of this.store.list('outside-call')) if (!(call.at > now - DAY)) this.store.delete('outside-call', call.id);
    for (const item of this.items()) {
      const age = now - Date.parse(item.createdAt);
      if (age > KEEP) this.store.delete('outside-item', item.id);
      else if (item.state !== 'waiting_yes' || now - (item.lookAt || Date.parse(item.createdAt)) <= DAY) continue;
      else if (item.look) this.outside.tasks?.expire(item);
      else this.save(item, { state: 'stopped', held: undefined });
    }
  }
}
