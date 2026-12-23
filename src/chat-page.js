// One page of a chat for the screen, read backwards from a cursor in this computer's database. Work steps are the small print
// between the messages: a page is counted in messages, and the steps between them go as one mark with their number, so an agent
// that works a lot never pushes the person's messages out. The steps behind a mark are read when the person opens or reaches them.
const STEPS = new Set(['agent-tool', 'agent-tool-result', 'subagent-text', 'subagent-done', 'command-output', 'dev-output']);
const PERSON = new Set(['human-message', 'app-message']), SAID = new Set([...PERSON, 'agent-text', 'message']);
// The newest page has at least FIRST messages of both sides together, an older one PAGE, and at least OWN of the person, up to MOST.
const FIRST = 12, PAGE = 20, OWN = 2, MOST = 60, STEP_ROWS = 80;
// The plan bar over a chat lists its last steps, so the newest page has these whole wherever they are.
const TRAIL = 5;
// On a slow disk every row read counts, and the desk waits for it: an answer stops after WALK rows and the next page goes on from
// there. Only the newest page looks further, up to FAR, for the person's last message, and only when the page on screen lacks it.
const WALK = 1000, FAR = 4000;
// A sub-agent is a card of its own that lists its last steps, shortened: more than these go as a number, like the agent's own.
const SUB_STEPS = 40, SUB_TEXT = 140;

// Kind comes before the long value in a row, so walking this never reads the messages themselves, only the start of a step.
const walk = (db, runId, before) => db.prepare(`SELECT sequence, kind, visible, CASE WHEN kind IN ('agent-tool', 'agent-tool-result', 'subagent-text') THEN substr(value, 1, 400) END AS head FROM events WHERE run_id=? AND sequence<? ORDER BY sequence DESC`).iterate(runId, before);
// Whose step it is: an agent's own, a sub-agent's (parent), or the start of a sub-agent.
const whose = head => { const start = String(head || '').split(/"(?:input|text)":/)[0]; return { id: /"id":"([^"]+)"/.exec(start)?.[1] || '', parent: /"parent":"([^"]+)"/.exec(start)?.[1] || '', sub: start.includes('"tool":"Agent"') }; };
const rowOf = (db, sequence) => {
  const row = db.prepare('SELECT * FROM events WHERE sequence=?').get(sequence);
  return { sequence: Number(row.sequence), uid: row.uid, kind: row.kind, visible: true, ...JSON.parse(row.value), createdAt: row.created_at };
};

const short = ({ change, ...row }) => ({ ...row, input: Object.fromEntries(Object.entries(row.input || {}).map(([name, value]) => [name, typeof value === 'string' ? value.slice(0, SUB_TEXT) : value])) });

// newest: how many of the newest rows come whole, steps included (only on the newest page). since: the newest row the page on
// screen has already; no mark goes across it, so what it knows and what is new never overlap.
export function chatPage(db, runId, { before = 0, newest = 60, since = 0 } = {}) {
  const keep = [], subs = new Map(), whole = before ? 0 : Math.min(200, newest), enough = before ? PAGE : FIRST;
  let gap = null, crossed = !since, walked = 0, shown = 0, said = 0, own = 0, steps = before ? TRAIL : 0, cursor = before || 0, more = false;
  // A result whose step is further back, past a message, goes along by itself, or that step would look like it still runs.
  const close = () => { if (gap) keep.push(...new Set([...gap.ends, ...gap.results.values()]), ...(gap.count ? [gap] : [])); gap = null; };
  for (const { sequence, kind, visible, head } of walk(db, runId, before || Number.MAX_SAFE_INTEGER)) {
    if ((walked >= WALK && (before || own || (since && crossed))) || walked >= FAR || (shown >= whole && ((said >= enough && own >= OWN && steps >= TRAIL) || said >= MOST))) { more = true; break; }
    walked += 1; cursor = Number(sequence); if (!crossed && cursor <= since) { crossed = true; close(); for (const helper of subs.values()) helper.hidden = null; }
    if (!visible) continue;
    shown += 1;
    if (SAID.has(kind)) said += 1;
    if (PERSON.has(kind)) own += 1;
    if (shown <= whole || !STEPS.has(kind)) { if (kind === 'agent-tool' && !whose(head).parent) steps += 1; close(); keep.push(cursor); continue; }
    const { id, parent, sub } = whose(head);
    if (kind === 'agent-tool' && !sub) gap?.results.delete(id);
    if (parent) {
      if (!subs.has(parent)) subs.set(parent, { steps: 0, said: false, hidden: null });
      const helper = subs.get(parent);
      if (kind === 'subagent-text') { if (!helper.said) keep.push(cursor); helper.said = true; }
      else if (helper.steps < SUB_STEPS) { helper.steps += 1; keep.push({ step: cursor }); }
      else { if (!helper.hidden) keep.push(helper.hidden = { parent, to: cursor, from: cursor, count: 0 }); helper.hidden.from = cursor; helper.hidden.count += 1; }
      continue;
    }
    if (sub || kind === 'subagent-done') { if (sub) close(); keep.push(cursor); continue; }
    gap ||= { to: cursor, from: cursor, count: 0, ends: [], results: new Map() };
    gap.from = cursor;
    // The newest step shows on the folded line, with its result, so it does not look like it still runs.
    if ((!gap.count || steps < TRAIL) && (kind === 'agent-tool' || (kind === 'agent-tool-result' && gap.ends.length < TRAIL * 2))) gap.ends.push(cursor);
    if (kind === 'agent-tool') { gap.count += 1; steps += 1; } else if (kind === 'agent-tool-result' && id) gap.results.set(id, cursor);
  }
  close();
  const rows = [];
  for (const item of keep) {
    if (typeof item === 'number') { rows.push(rowOf(db, item)); continue; }
    if (item.step) rows.push(short(rowOf(db, item.step)));
    else if (item.parent) rows.push({ kind: 'steps', ...item, createdAt: rows.at(-1).createdAt });
    else if (item.count > 1) rows.push({ kind: 'steps', from: item.from, to: item.to, count: item.count, createdAt: rows.at(-1).createdAt });
  }
  return [{ kind: 'page', more, before: cursor }, ...rows.reverse()];
}

// The steps behind one mark, the newest first, a part at a time.
export function chatSteps(db, runId, from, to) {
  const found = []; let more = false, walked = 0, cursor = to;
  for (const { sequence, kind, visible, head } of walk(db, runId, to + 1)) {
    if (Number(sequence) < from) break;
    if (found.length >= STEP_ROWS || walked >= WALK) { more = true; break; }
    walked += 1; cursor = Number(sequence); if (!visible || !STEPS.has(kind)) continue;
    const { parent, sub } = whose(head); if (!parent && !sub) found.push(cursor);
  }
  return [{ kind: 'page', more, before: cursor }, ...found.reverse().map(sequence => rowOf(db, sequence))];
}
