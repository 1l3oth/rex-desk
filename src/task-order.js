export const MANAGER_ONLY = 'Only Rex Agent or a manager agent changes the task order.';
export const NOT_AN_AGENT = 'The task order is changed inside Rex Desk. Ask Rex Agent there, or change it on the Tasks page.';

const refusal = (me, text) => new Error(me ? `${MANAGER_ONLY} ${text}` : NOT_AN_AGENT);
const statusWord = status => String(status).replace('_', ' ');

export function orderPlan(tasks, who, task, change = {}) {
  const plan = { toEnd: '', giver: undefined, giverKind: 'line', waitTurn: [], start: false };
  if (!task?.local) return plan;
  const { me = '', manager = false, ownRun = false } = who;
  const owner = tasks.laneOf(task), number = task.taskNumber ? `#${task.taskNumber}` : 'This task';
  const via = change.via || 'update', handTo = [...new Set((change.handTo || []).filter(Boolean))];
  const nameOf = id => (id === 'main' ? 'Rex Agent' : tasks.store.get('specialist', id)?.name || 'another agent');
  const onIt = tasks.cloneOn(me, task);
  let newOwner = change.assignee === undefined ? owner : (change.assignee ? tasks.agentId(change.assignee) : '');
  if (!manager && handTo.length && change.assignee === undefined) {
    if (via === 'assign' && handTo.length === 1 && handTo[0] !== owner) newOwner = handTo[0];
    if (via === 'team' && handTo.length === 1 && !owner && !onIt) newOwner = handTo[0];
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
    if (ownRun && !ownerChange && !priority && next === null && !handTo.length) return plan;
    if (ownerChange || priority || next !== null || handTo.length || (status && owner)) throw refusal(me);
    return plan;
  }
  if (!owner && !ownerChange && !handTo.length) return plan;

  const isOwner = owner === me, isGiver = tasks.gaveHandoff(me, task), giver = tasks.giverOf(task);
  const started = tasks.startedBy(me, task), ever = tasks.everStarted(task);
  const holds = isOwner || tasks.handedTo(me, task);
  const lineGiver = isGiver && giver.kind !== 'handoff';
  const startedAfter = !giver.at || !task.startedAt || String(task.startedAt) >= String(giver.at);
  const mayMove = lineGiver || (isGiver && ever && startedAfter);
  const firstReady = isOwner && tasks.firstInLane(me)?.id === task.id;
  const ownerClone = Boolean(owner) && onIt && tasks.store.get('specialist', me)?.shadowOf === owner;
  const notYours = () => refusal(me, `${number} is in ${nameOf(owner)}'s line, not yours; ask Rex Agent or a manager to give it.`);

  if (priority) throw refusal(me, `Ask Rex Agent or a manager to change the priority of ${number}.`);
  if (removed) throw refusal(me, `Removing a blocker lets ${number} jump the line; ask Rex Agent or a manager.`);
  if (added && !started) throw refusal(me, `You add a blocker only to a task you started. ${number} is not started; ask Rex Agent or a manager.`);

  if (ownerChange) {
    if (owner && !isOwner && !mayMove) throw notYours();
    if (owner && !isOwner && !lineGiver && newOwner === me) throw notYours();
    if (isOwner && !started && firstReady) throw refusal(me, `${number} is the first task in your line and you have not started it. Start it first, or ask Rex Agent or a manager to move it.`);
    plan.toEnd = ends(newOwner);
    if (newOwner && newOwner !== me) plan.giver = mayMove || !owner || isOwner ? me : undefined;
  }
  for (const target of handTo) {
    // Nobody can take a card while a clone is on it, so a piece of work the clone hands over would wait for its turn in that line for
    // ever. The card itself waits until the clone is done: two agents never work on one card.
    if (via === 'team' && onIt && target === owner) continue;
    if (target === newOwner) {
      plan.waitTurn.push(target);
      if (target !== me && !owner) plan.giver = me;
      else if (target !== me && owner && !ownerChange && !giver.id && !ever && plan.giver === undefined) { plan.giver = me; plan.giverKind = 'handoff'; }
      continue;
    }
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
      ok = true; plan.toEnd = newOwner;
    }
    if (!ok) {
      if (isGiver && !ever) throw refusal(me, `${number} never started, so it cannot go to ${statusWord(target)}. It starts when it reaches the front of ${nameOf(owner)}'s line; Rex Agent or a manager can move it up.`);
      if (!holds && !mayMove) throw refusal(me, `${number} is in another agent's line; ask Rex Agent or a manager.`);
      if (target === 'in_review' && holds) throw refusal(me, `${number} is not started. Set it to In progress first (take it), then In review.`);
      throw refusal(me, `${number} is not started, so it cannot go to ${statusWord(target)}. Take the first task in your line, or ask Rex Agent or a manager.`);
    }
    if (target === 'in_progress' && holds) plan.start = true;
  }
  if (plan.toEnd && task.id && tasks.store.get('task', task.id)) tasks.planPlace(task.id, plan.toEnd, Number.POSITIVE_INFINITY, { beforeWaiting: true });
  return plan;
}
