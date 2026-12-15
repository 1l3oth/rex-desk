import { existsSync, statSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { ORBIT_URL } from './orbit.js';

export const FEEDBACK_GOAL = '0ef209a1-e63f-48e9-a0fd-14179422bcfc';
export const ORBIT_JOIN = `${ORBIT_URL}/join/38458253-3ce7-4791-8e97-83feb210b96b`;

export const CONNECT_STEPS = [
  `Sign up or sign in to Orbit at ${ORBIT_URL}`,
  `Open this invite link and join the Rex Desk feedback goal: ${ORBIT_JOIN}`,
  'In Rex Desk, open Settings, Connectors, find Orbit and press Sign in. Rex Desk does the rest.',
];
const guide = (why, done = 0) => ({ filed: false, needsOrbit: true, why,
  tellThePerson: `Guide the person one step at a time (give one step, wait until they say it is done, then the next). Keep the report ready meanwhile and file it again with desk_report_to_orbit once they are done.`,
  steps: CONNECT_STEPS.slice(done) });

export function reportBody(kind, input) {
  const section = (title, value, fallback = 'Not given.') => `## ${title}\n${String(value || '').trim() || fallback}`;
  const list = (items, mark) => (Array.isArray(items) ? items : String(items || '').split('\n')).map(item => String(item).replace(/^\s*(?:\d+[.)]|[-*]|\[[ x]\])\s*/, '').trim()).filter(Boolean).map((item, index) => mark === 'n' ? `${index + 1}. ${item}` : `- [ ] ${item}`).join('\n');
  const files = attachmentsText(input.attachments, input.uploaded);
  if (kind === 'feature') return [section('User story', input.userStory), section('Problem', input.problem), section('Proposed solution', input.solution),
    section('Acceptance criteria', list(input.acceptanceCriteria, 'c')), section('Priority', input.priority), section('Attachments', files, 'None.')].join('\n\n');
  return [section('Summary', input.summary), section('Environment', input.environment), section('Steps to reproduce', list(input.steps, 'n')),
    section('Expected result', input.expected), section('Actual result', input.actual), section('Frequency', input.frequency), section('Severity', input.severity),
    section('Attachments', files, 'None.'), section('Notes', input.notes, 'None.')].join('\n\n');
}
function attachmentsText(paths = [], uploaded = {}) {
  return (paths || []).map(file => uploaded[file] ? String(uploaded[file]) :`Screenshot: ${file}`).join('\n');
}

const SECRET = /\b(?:dgm_(?:pat_)?[A-Za-z0-9_-]{8,}|sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|xox[abpr]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})|-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:password|passwd|api[_ -]?key|secret|token)\s*[:=]\s*\S{6,}/i;
export const holdsSecret = text => SECRET.test(String(text || ''));

const ATTACHABLE = /\.(png|jpe?g|gif|webp|mp4|webm|mov|txt|log)$/i;
const words = text => new Set(String(text || '').toLowerCase().replace(/^(bug|feature):\s*/, '').match(/[a-z0-9]{3,}/g) || []);
export function likeness(a, b) { const x = words(a), y = words(b); if (!x.size || !y.size) return 0; let same = 0; for (const word of x) if (y.has(word)) same++; return same / Math.min(x.size, y.size); }

const textOf = result => (result?.content || []).filter(item => item.type === 'text').map(item => item.text).join('\n');
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
// search_knowledge answers in text: "1. [task] <title>  (seed, score 0.01)" then "   id: <uuid>" (structured rows are read too).
export function searchRows(result) {
  const data = parsed(result), list = data && (data.results || data.objects || data.items);
  if (Array.isArray(list)) return list.map(item => ({ id: String(item.id || item.object_id || ''), title: String(item.title || item.name || '').slice(0, 200) }));
  const rows = [];
  for (const match of textOf(result).matchAll(/^\s*\d+\.\s*\[task\]\s*(.+?)\s+\([^)]*\)\s*\n\s*id:\s*(\S+)/gm)) rows.push({ id: match[2], title: match[1].slice(0, 200) });
  return rows;
}
const parsed = result => { if (result?.structuredContent) return result.structuredContent; try { return JSON.parse(textOf(result)); } catch { return null; } };

export class OrbitReporter {
  constructor({ account, connect, feedback } = {}) { this.account = account; this.connect = connect || defaultConnect; this.feedback = feedback; }

  async report(input) {
    const account = this.account?.();
    // A person's own Orbit connection wins; otherwise the official app files as their Rex Desk account.
    const sender = account?.token ? null : this.feedback?.();
    if (!account?.token && !sender) return guide('Orbit is not connected in Rex Desk yet.');
    const kind = input.kind === 'feature' ? 'feature' : 'bug';
    const title = String(input.title || '').trim().replace(/^(bug|feature)\s*:\s*/i, '');
    if (!title) throw new Error('Give the report a short title, like "Send button does nothing in group chat on phone".');
    const files = (input.attachments || []).map(file => path.resolve(String(file)));
    for (const file of files) {
      if (!existsSync(file) || !statSync(file).isFile()) throw new Error(`No file at ${file}. Take the screenshot first, then pass its full path.`);
      if (!ATTACHABLE.test(file)) throw new Error(`${path.basename(file)} cannot be attached. Attach a screenshot, a screen recording or a log (png, jpg, gif, webp, mp4, webm, mov, txt, log).`);
      if (statSync(file).size > 25 * 1024 * 1024) throw new Error(`${path.basename(file)} is over 25 MB. Cut the recording shorter.`);
    }
    const fullTitle = `${kind === 'feature' ? 'Feature' : 'Bug'}: ${title}`.slice(0, 200);
    const draft = reportBody(kind, { ...input, attachments: files });
    if (holdsSecret(`${fullTitle}\n${draft}`)) throw new Error('The report seems to hold a key, token or password. Take it out (and crop it out of any screenshot), then send it again.');
    if (sender) return sendAsAccount(sender, { input, kind, title, fullTitle, files });
    let client;
    try { client = await this.connect(account); }
    catch (error) { if (/401|403|unauthori[sz]ed|forbidden/i.test(error.message)) return guide('The Orbit sign-in in Rex Desk has expired.', 2); throw new Error(`Orbit could not be reached: ${error.message}`); }
    try {
      const call = async (name, args) => { const result = await client.callTool({ name, arguments: args }); if (result.isError) throw new Error(textOf(result) || `Orbit ${name} failed.`); return result; };
      const tools = (await client.listTools()).tools.map(tool => tool.name);
      const me = await call('orbit_whoami', {});
      if (!`${textOf(me)}${JSON.stringify(me.structuredContent || {})}`.includes(FEEDBACK_GOAL)) return guide('This Orbit account has not joined the Rex Desk feedback goal yet.', 1);
      if (!input.commentOn && !input.confirmedNew) {
        const rows = searchRows(await call('search_knowledge', { query: title, goal_id: FEEDBACK_GOAL, types: ['task'], limit: 8, expand_graph: false }))
          .filter(item => item.id && likeness(item.title, fullTitle) >= 0.5).slice(0, 5);
        if (rows.length) return { filed: false, similar: rows, next: 'These tasks may be the same problem. If one is, call desk_report_to_orbit again with commentOn set to its id (your details become a comment there). If none is, call again with confirmedNew: true.' };
      }
      // An upload over 10 MB, one Orbit refuses, or an Orbit without the tool stays named by its local path.
      const uploaded = {};
      if (tools.includes('upload_file')) for (const file of files) {
        if (statSync(file).size > 10 * 1024 * 1024) continue;
        try { const line = textOf(await call('upload_file', { file_name: path.basename(file), content_base64: readFileSync(file).toString('base64') })).trim(); if (line) uploaded[file] = line; } catch {}
      }
      const body = reportBody(kind, { ...input, attachments: files, uploaded });
      const target = input.commentOn ? String(input.commentOn) : '';
      let taskId = target;
      if (target) await call('create_comment', { task_id: target, body: `${fullTitle}\n\n${body}`.slice(0, 20000) });
      else {
        const made = await call('create_task', { goal_id: FEEDBACK_GOAL, title: fullTitle, description: body, tags: [kind, ...(input.tags || [])].map(String).slice(0, 8), status: 'todo' });
        const data = parsed(made) || {};
        taskId = String(data.id || data.task?.id || data.task_id || textOf(made).match(UUID)?.[0] || '');
      }
      const local = files.filter(file => !uploaded[file]);
      return { filed: true, taskId, title: fullTitle, goal: 'RexDesk QA/VOC', ...(target ? { commented: true } : {}),
        ...(local.length ? { screenshots: `Orbit did not take ${local.length === 1 ? 'one file' : 'some files'} (over 10 MB, or no upload in this Orbit), so the report names ${local.length === 1 ? 'its local path' : 'their local paths'}. Say so to the person.` } : {}),
        tellThePerson: `One line: "${fullTitle}" is in RexDesk QA/VOC in Orbit. Do not close it yourself.` };
    } finally { await client.close?.().catch(() => {}); }
  }
}

async function sendAsAccount(sender, { input, kind, title, fullTitle, files }) {
  try {
    if (!input.commentOn && !input.confirmedNew) {
      const rows = (await sender.mine(title)).filter(item => item.id && likeness(item.title, fullTitle) >= 0.5).slice(0, 5);
      if (rows.length) return { filed: false, similar: rows, next: 'You reported these before and they may be the same problem. If one is, call desk_report_to_orbit again with commentOn set to its id (your details become a comment there). If none is, call again with confirmedNew: true.' };
    }
    const uploaded = {};
    for (const file of files) {
      if (statSync(file).size > 10 * 1024 * 1024) continue;
      try { const line = (await sender.upload(path.basename(file), readFileSync(file))).trim(); if (line) uploaded[file] = line; } catch (error) { if (error.status === 401 || error.status === 403) throw error; }
    }
    const body = reportBody(kind, { ...input, attachments: files, uploaded });
    const target = input.commentOn ? String(input.commentOn) : '';
    const taskId = await sender.report({ kind, title: fullTitle, description: body.slice(0, 20000), tags: [kind, ...(input.tags || [])].map(String).slice(0, 8), ...(target ? { commentOn: target } : {}) });
    const local = files.filter(file => !uploaded[file]);
    return { filed: true, taskId: taskId || target, title: fullTitle, goal: 'RexDesk QA/VOC', ...(target ? { commented: true } : {}),
      ...(local.length ? { screenshots: `Orbit did not take ${local.length === 1 ? 'one file' : 'some files'} (over 10 MB, or refused), so the report names ${local.length === 1 ? 'its local path' : 'their local paths'}. Say so to the person.` } : {}),
      tellThePerson: `One line: "${fullTitle}" went to the Rex Desk team. Do not close it yourself.` };
  } catch (error) {
    if (error.status === 401 && !error.orbit) return guide('The Rex Desk account sign-in ended, so the report could not go out.');
    // 404: Orbit has not opened its report intake yet (or took it down), so the report is kept, not lost in an error.
    if (error.status === 401 || error.status === 403 || (error.status === 404 && error.orbit)) return guide('Bug reports to the Rex Desk team are not open for this account right now.');
    if (error.status === 429) throw new Error('That is the most reports for today. Keep this one and send it again tomorrow.');
    throw error;
  }
}

export async function defaultConnect(account) {
  const client = new Client({ name: 'rex-desk-report', version: '1' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${account.base.replace(/\/$/, '')}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${account.token}` } } }));
  return client;
}
