const clip = (text, size) => { const value = String(text || '').replace(/\s+/g, ' ').trim(); return value.length > size ? `${value.slice(0, size - 1)}…` : value; };
const drop = object => Object.fromEntries(Object.entries(object).filter(([, value]) => value !== undefined && value !== '' && value !== null && !(Array.isArray(value) && !value.length)));

export const RUNS_SHOWN = 40;
export const ENDED_STATES = new Set(['ready_for_review', 'published', 'failed', 'stopped', 'interrupted', 'finished', 'qa_passed', 'qa_failed', 'qa_blocked']);

// A run record holds its whole first prompt, sign-in keys and token counters: the agent needs only where each run is.
// Every run still going is listed, however old, so it can be stopped.
export function runsView(store, runs, { limit = RUNS_SHOWN } = {}) {
  const sorted = [...runs].sort((left, right) => String(right.updatedAt || right.createdAt || '').localeCompare(String(left.updatedAt || left.createdAt || '')));
  const name = id => (id === 'main' ? 'Rex Agent' : id ? store.get('specialist', id)?.name || '' : '');
  const taskOf = id => { if (!id) return ''; const task = store.get('task', id); return task?.taskNumber ? `#${task.taskNumber}` : id; };
  const going = sorted.filter(run => !ENDED_STATES.has(run.state)), ended = sorted.filter(run => ENDED_STATES.has(run.state));
  const picked = [...going, ...ended.slice(0, Math.max(0, limit - going.length))];
  const shown = picked.map(run => drop({
    id: run.id, title: clip(run.title, 80), role: run.role, state: run.state,
    agent: name(run.roomAgent || run.specialistId), task: taskOf(run.taskId),
    branch: run.branch, pr: run.prUrl,
    tests: run.verification ? (run.verification.passed ? 'passed' : 'failed') : undefined,
    startedAt: run.startedAt, endedAt: run.endedAt,
    error: clip(run.error, 200), summary: clip(run.summary, 300),
  }));
  return sorted.length > shown.length ? { runs: shown, more: `${sorted.length - shown.length} older runs not shown` } : { runs: shown };
}

export const FIND_INPUTS = 3;
const lean = schema => (Array.isArray(schema) ? schema.map(lean) : schema && typeof schema === 'object'
  ? Object.fromEntries(Object.entries(schema).filter(([key, value]) => key !== '$schema' && !(key === 'additionalProperties' && value === false)).map(([key, value]) => [key, lean(value)]))
  : schema);

// Matches from every source are merged by desk_find; only the top few carry their full input, the rest a short line.
export function findView(result) {
  const found = (result.found || []).map((item, index) => {
    if (index < FIND_INPUTS) return item.input && typeof item.input === 'object' ? { ...item, input: lean(item.input) } : item;
    const rest = { ...item, description: clip(item.description, 200) }; delete rest.input;
    return rest;
  });
  return { ...result, found, ...(found.length > FIND_INPUTS && found.some(item => item.kind !== 'skill') ? { inputs: `Only the first ${FIND_INPUTS} matches show their input: search again with a tool's name to see its input.` } : {}) };
}
