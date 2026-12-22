// Who may change an agent through the agent tools. A task run, a helper and a team session work from text other people or
// agents wrote, so they never count as the agent itself.
const NOT_YOU = 'Only Rex Agent or a manager agent, from its own chat, can change another agent. The person can also do it on the agent\'s card.';

export function chatCaller(store, runId) {
  const run = runId ? store.get('run', runId) : null;
  if (!run || run.role === 'worker' || run.taskId || run.teamOf) return null;
  if (run.role === 'coordinator') return (run.main && !run.roomAgent) || (run.roomAgent === 'main' && run.roomOf) ? { id: 'main', kind: 'main', name: 'Rex Agent' } : null;
  const own = run.role === 'specialist' && (run.roomOf ? run.roomAgent : !run.roomAgent && run.specialistId), agent = own ? store.get('specialist', own) : null;
  return agent && !agent.shadowOf ? agent : null;
}

// Rex Agent and managers may do it for all; any other agent only where own(agent) holds. rest: what others may do, and where the person does it.
export function mayUse(store, runId, what, rest, own = () => false) {
  const caller = chatCaller(store, runId);
  if (caller && (caller.kind === 'main' || caller.manager || own(caller))) return caller;
  throw new Error(`Only Rex Agent or a manager agent, from its own chat, can ${what}. ${rest}`);
}

// For what only Rex Agent does. A helper, an outside app and a task run pass no role check, so this looks at the run itself.
export function mainOnly(store, runId, what, rest) {
  const caller = chatCaller(store, runId);
  if (caller?.kind === 'main') return caller;
  throw new Error(`Only the main agent, from its own chat, can ${what}. ${rest}`);
}

const ownerOf = run => run?.roomAgent || run?.specialistId || '';
export const mayStop = (store, runId, target) => mayUse(store, runId, 'stop or close any run', 'Any other agent only its own. The person can also do it on its screen.', caller => Boolean(target) && ownerOf(target) === caller.id);

// A tool that ends the run it is given: its own is fine. Outside apps share one key, so they may end any outside conversation, never an agent's run.
export function mayEnd(store, scope, target) {
  if (target && (target.id === scope.runId || (scope.role === 'external' && !scope.runId && target.external))) return;
  mayStop(store, scope.runId, target);
}

// A handoff is cancelled from the chat of the agent that gave it, or by the very run that gave it: a task run never cancels what its agent gave elsewhere.
export function mayCancel(store, runId, handoff) {
  const run = store.get('run', runId);
  if (handoff.managerRunId !== runId && (!run || run.role === 'worker' || run.taskId || run.teamOf)) throw new Error('Only the agent that gave this task, from its own chat, can cancel it. The person can also do it on the task.');
}

export const mayChangeRoom = (store, runId, room) => mayUse(store, runId, 'change any group chat', 'Any other agent only one it is in. The person can also do it in the group chat.', caller => Boolean(room?.members.includes(caller.id)));

// Task tools bring agents into a group chat too. Naming only agents already in it changes nothing there.
export const mayBringIn = (store, runId, room, agentIds) => { if (room && agentIds.some(id => id && !room.members.includes(id))) mayChangeRoom(store, runId, room); };

export const mayDeleteRoom = (store, runId) => mayUse(store, runId, 'delete a group chat', 'The person can also do it in the group chat.');

// project: true for a setting every agent of the project follows, which an agent cannot set as its own.
export function mayChange(store, runId, target, { project = false } = {}) {
  const caller = chatCaller(store, runId);
  if (!caller) throw new Error(NOT_YOU);
  if (caller.kind === 'main') return caller;
  if (target.kind === 'main' || target.id === 'main') throw new Error('No agent changes Rex Agent. The person does it on its card.');
  if (!caller.manager && (caller.id !== target.id || project)) throw new Error(NOT_YOU);
  return caller;
}
