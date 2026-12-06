// The task order check: the one rule every change to a Rex Desk task goes through (update, assign, team task, room pass and
// create), run BEFORE anything is saved, so a refused change leaves the task exactly as it was.
//
// Who may do what, for an agent that is not a manager (Rex Agent and agents marked as managers set the order freely):
// - The owner (the task's line) works its line in order. It may not shed its first ready task before starting it (give it
//   away, pass it on, unassign it, park it, close it), raise a priority or remove a blocker. Once started it moves it anywhere.
// - The giver (who first put the task in a line, or properly handed it out) may keep sending it to a reviewer or QA and back,
//   even while it is still queued. It may close or move on work only once that work really started. Giving a task to yourself,
//   or to its current owner when you are not its giver, gives no new rights.
// - A handoff to the line's owner always waits for the owner's turn on that task: it starts by itself when the task reaches the
//   front, and reports back to whoever gave it (a waiting team task, kept in the store so it outlives a restart).
// - Anyone else is refused, with a plain reason and what to do.
export const MANAGER_ONLY = 'Only Rex Agent or a manager agent changes the task order.';
// Said to a caller that is no agent at all: an outside AI app (it is the person's own), or an unknown connection.
export const NOT_AN_AGENT = 'The task order is changed inside Rex Desk. Ask Rex Agent there, or change it on the Tasks page.';

const refusal = (me, text) => new Error(me ? `${MANAGER_ONLY} ${text}` : NOT_AN_AGENT);
const statusWord = status => String(status).replace('_', ' ');

// tasks: LocalTasks. who: { me (agent id, 'main' or ''), manager (bool), ownRun (the caller is a task run on this very task) }.
// task: the task as it is now (for a new task, a stand-in with no owner). change: { status, assignee (a name, handle or id; ''
// to unassign), priority, blockedBy, handTo (agent ids it is given to), via ('update', 'assign', 'team', 'room', 'create') }.
// Returns the plan the caller carries out: toEnd (add the task at the end of this agent's line), giver (record as its giver),
// waitTurn (agent ids whose start waits for their turn on it), start (the caller starts it now).
export function orderPlan(tasks, who, task, change = {}) {
  const plan = { toEnd: '', giver: undefined, giverKind: 'line', waitTurn: [], start: false };
  if (!task?.local) return plan;
  const { me = '', manager = false, ownRun = false } = who;
  const owner = tasks.laneOf(task), number = task.taskNumber ? `#${task.taskNumber}` : 'This task';
  const via = change.via || 'update', handTo = [...new Set((change.handTo || []).filter(Boolean))];
  const nameOf = id => (id === 'main' ? 'Rex Agent' : tasks.store.get('specialist', id)?.name || 'another agent');
  let newOwner = change.assignee === undefined ? owner : (change.assignee ? tasks.agentId(change.assignee) : '');
  // A non-manager's desk_assign_task moves the task into the target's line; a team task or room pass of an unowned task puts it
  // there too, so it always has one line and one giver. Managers keep their old ways (they may set any order).
  // A room pass or add of an unowned task makes the pass target (listed first) its owner: it joins the end of that line and waits.
  if (!manager && handTo.length && change.assignee === undefined) {
    if (via === 'assign' && handTo.length === 1 && handTo[0] !== owner) newOwner = handTo[0];
    if (via === 'team' && handTo.length === 1 && !owner) newOwner = handTo[0];
    if (via === 'room' && !owner) newOwner = handTo[0];
  }
  const ownerChange = newOwner !== owner;
  const status = change.status !== undefined && change.status !== task.status ? change.status : '';
  const priority = change.priority !== undefined && change.priority !== (task.priority || 'normal');
  const next = change.blockedBy === undefined ? null : [].concat(change.blockedBy || []).map(ref => tasks.get(ref).id);
  const removed = next !== null && !(task.blockedBy || []).every(id => next.includes(id));
  const added = next !== null && next.some(id => !(task.blockedBy || []).includes(id));
  const ends = target => (target && !['backlog', 'done'].includes(status || task.status) ? target : '');

  if (manager) {
    if ((ownerChange && newOwner && newOwner !== me) || handTo.some(id => id !== me)) plan.giver = me;
    return plan;
  }
  if (!me) {
    // A task run with no agent changes only its own run's task status; an outside app or unknown run changes no order.
    if (ownRun && !ownerChange && !priority && next === null && !handTo.length) return plan;
    if (ownerChange || priority || next !== null || handTo.length || (status && owner)) throw refusal(me);
    return plan;
  }
  if (!owner && !ownerChange && !handTo.length) return plan; // an unowned task that stays unowned reorders nothing

  const isOwner = owner === me, isGiver = tasks.gaveHandoff(me, task), giver = tasks.giverOf(task);
  const started = tasks.startedBy(me, task), ever = tasks.everStarted(task);
  const holds = isOwner || tasks.handedTo(me, task);
  // A giver that put the task in a line may send it on even while queued; one that only handed it to its owner, once it started.
  // A handoff giver counts only for work that started after its handoff: a peer that handed over a task its owner had already
  // begun gets no say over it (it may not close it or move it on).
  const lineGiver = isGiver && giver.kind !== 'handoff';
  const startedAfter = !giver.at || !task.startedAt || String(task.startedAt) >= String(giver.at);
  const mayMove = lineGiver || (isGiver && ever && startedAfter);
  const firstReady = isOwner && tasks.firstInLane(me)?.id === task.id;
  // A Shadow Clone of the owner on this very task is the owner at work on it: it may send it on (a reviewer, QA) like an owner
  // that started it, so its handoff keeps the task link (L446).
  const ownerClone = Boolean(owner) && tasks.cloneOn(me, task) && tasks.store.get('specialist', me)?.shadowOf === owner;
  const notYours = () => refusal(me, `${number} is in ${nameOf(owner)}'s line, not yours; ask Rex Agent or a manager to give it.`);

  if (priority) throw refusal(me, `Ask Rex Agent or a manager to change the priority of ${number}.`);
  if (removed) throw refusal(me, `Removing a blocker lets ${number} jump the line; ask Rex Agent or a manager.`);
  if (added && !started) throw refusal(me, `You add a blocker only to a task you started. ${number} is not started; ask Rex Agent or a manager.`);

  if (ownerChange) {
    if (owner && !isOwner && !mayMove) throw notYours();
    // A handoff giver sends the task on, never into its own line.
    if (owner && !isOwner && !lineGiver && newOwner === me) throw notYours();
    if (isOwner && !started && firstReady) throw refusal(me, `${number} is the first task in your line and you have not started it. Start it first, or ask Rex Agent or a manager to move it.`);
    plan.toEnd = ends(newOwner);
    if (newOwner && newOwner !== me) plan.giver = mayMove || !owner || isOwner ? me : undefined;
  }
  for (const target of handTo) {
    if (target === newOwner) {
      plan.waitTurn.push(target);
      if (target !== me && !owner) plan.giver = me;
      // A handoff to the owner of a task with no giver yet: the caller becomes its giver, but only as a handoff giver.
      else if (target !== me && owner && !ownerChange && !giver.id && !ever && plan.giver === undefined) { plan.giver = me; plan.giverKind = 'handoff'; }
      continue;
    }
    // To someone other than the line's owner (a reviewer, QA, a room helper): only from the giver, from whoever just put the task
    // in a line, or from the owner, except its first ready task before it started it (handing that one on skips the line).
    if (mayMove || (plan.giver === me && plan.giverKind === 'line') || (!owner && !newOwner)) { if (!owner && !newOwner) plan.giver = me; continue; }
    if ((isOwner && (started || !firstReady)) || ownerClone) continue;
    if (isOwner) throw refusal(me, `${number} is the first task in your line. Start it before you send it on; to give it away, ask Rex Agent or a manager.`);
    throw notYours();
  }

  if (status) {
    const target = status;
    let ok = false;
    if (started && holds) ok = true;
    else if (mayMove && ever && ['in_progress', 'in_review', 'done'].includes(target)) ok = true;
    else if (holds && target === 'in_progress') {
      const gate = tasks.canTake(me, task.id); if (!gate.ok) throw refusal(me, gate.reason);
      ok = true;
    } else if ((isOwner || lineGiver) && task.status === 'backlog' && target === 'todo') {
      ok = true; plan.toEnd = newOwner; // scheduled at the END of the line, whatever its priority
    }
    if (!ok) {
      if (isGiver && !ever) throw refusal(me, `${number} never started, so it cannot go to ${statusWord(target)}. It starts when it reaches the front of ${nameOf(owner)}'s line; Rex Agent or a manager can move it up.`);
      if (!holds && !mayMove) throw refusal(me, `${number} is in another agent's line; ask Rex Agent or a manager.`);
      if (target === 'in_review' && holds) throw refusal(me, `${number} is not started. Set it to In progress first (take it), then In review.`);
      throw refusal(me, `${number} is not started, so it cannot go to ${statusWord(target)}. Take the first task in your line, or ask Rex Agent or a manager.`);
    }
    if (target === 'in_progress' && holds) plan.start = true;
  }
  // Check the new place now, so a placement that cannot be made refuses before anything is saved.
  if (plan.toEnd && task.id && tasks.store.get('task', task.id)) tasks.planPlace(task.id, plan.toEnd, Number.POSITIVE_INFINITY, { beforeWaiting: true });
  return plan;
}
