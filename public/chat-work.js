import { t, locale } from './i18n.js';
import { lanesHtml } from './chat-lanes.js';
// The Work view (L129): every piece of work in progress, in one place. On top, one row for each live team handoff and each
// task an agent is on (snap.work, from the server, pushed with every change); below, the agents' lines from the Tasks page.
const clock = value => { const date = new Date(value); if (Number.isNaN(+date)) return ''; const time = date.toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' }); return date.toDateString() === new Date().toDateString() ? time : `${date.toLocaleDateString(locale(), { month: 'short', day: 'numeric' })} ${time}`; };
const TONE = { waiting: 'warn', failed: 'bad', limit: 'warn', working: 'working', manager: '', queued: '', done: 'good' };
export function stateText(item) {
  if (item.state === 'queued') return item.position ? t`Queued, ${item.position} in line` : t('Queued');
  if (item.state === 'working') return item.since ? t`Working since ${clock(item.since)}` : t('Working');
  if (item.state === 'waiting') return t('Waiting on you');
  if (item.state === 'manager') return t`Waiting on ${item.managerName}`;
  if (item.state === 'limit') return t`Usage limit until ${clock(item.until)}`;
  if (item.state === 'done') return item.endedAt ? t`Done at ${clock(item.endedAt)}` : t('Done');
  return item.endedAt ? t`Failed at ${clock(item.endedAt)}` : t('Failed');
}
const GROUPS = () => [[t('Waiting on you'), ['waiting']], [t('Failed or stopped'), ['failed', 'limit']], [t('In progress'), ['working', 'manager', 'queued']], [t('Done in the last day'), ['done']]];
// How many pieces of work are not finished, for the sidebar's count.
export const liveWork = snap => (snap?.work || []).filter(item => !['done', 'failed'].includes(item.state)).length;

function row(ctx, item) {
  const { esc, ui } = ctx;
  const agent = (ui.snap.specialists || []).find(entry => entry.id === item.agentId) || null;
  const face = ctx.avatar(item.agentId === 'main' ? { name: 'Rex Agent', size: 'xs' } : { name: item.agentName, agent, size: 'xs' });
  // A task opens its page; work on a tracker task, or with no task, opens the agent's chat.
  const open = item.state === 'waiting' ? 'data-open="inbox" data-id=""' : item.taskId ? `data-open="task" data-id="${esc(item.taskId)}"` : `data-open="run" data-id="${esc(item.runId)}"`;
  const step = item.step ? (item.step.done ? t('All steps done') : t`Step ${item.step.index + 1} of ${item.step.total}: ${esc(item.step.name)}`) : '';
  const meta = [esc(item.agentName), step].filter(Boolean).join(' · ');
  return `<li><button type="button" class="wv-row" ${open}><span class="wv-face">${face}</span><span class="wv-text"><span class="wv-title">${esc(item.title)}</span><span class="wv-meta">${meta}</span>${item.line ? `<span class="wv-line">${esc(item.line)}</span>` : ''}</span><span class="wv-state ${TONE[item.state] || ''}">${esc(stateText(item))}</span></button></li>`;
}

export function workStage(ctx) {
  const items = ctx.ui.snap.work || [], live = liveWork(ctx.ui.snap), local = (ctx.ui.snap.tasks || []).filter(task => task.local && !task.demo);
  const groups = GROUPS().map(([title, states]) => { const list = items.filter(item => states.includes(item.state)); return list.length ? `<section class="wv-group"><h3>${title} <span>${list.length}</span></h3><ul class="wv-list">${list.map(item => row(ctx, item)).join('')}</ul></section>` : ''; }).join('');
  const empty = `<div class="empty wv-empty"><h2>${t`No work in progress`}</h2><p>${t`When an agent is given a task, it shows here as it goes: waiting its turn, working, and done.`}</p></div>`;
  const lanes = Object.values(ctx.ui.snap.lanes || {}).some(list => list.length) ? `<section class="wv-lines tv"><h3>${t`Agent lines`}</h3>${lanesHtml(ctx, local)}</section>` : '';
  return { title: t('Work'), meta: live === 1 ? t('1 in progress') : t`${live} in progress`, top: true, feed: `<div class="page wv">${groups || empty}${lanes}</div>` };
}

// The line a report leaves in the giving manager's chat (src/reports.js), in the person's language.
export function reportHtml(item, esc, hhmm) {
  const report = item.report;
  const head = report.state === 'batch' ? (report.failed ? t`All finished: ${report.done} done, ${report.failed} failed` : t('All done'))
    : report.state === 'done' ? t('Done') : report.state === 'limit' ? t('Stopped on a usage limit') : t('Failed');
  const line = report.state === 'limit' ? t`It carries on by itself at ${clock(report.until)}.` : report.line;
  const body = report.state === 'batch' ? esc(line) : `<b>${esc(report.title)}</b> · ${esc(report.agent)}${line ? `<span class="wr-line">${esc(line)}</span>` : ''}${report.running ? `<span class="wr-line">${report.running === 1 ? t('1 still running') : t`${report.running} still running`}</span>` : ''}`;
  const open = report.taskId ? `data-open="task" data-id="${esc(report.taskId)}"` : 'data-open="work" data-id=""';
  return `<div class="wr-note ${report.state === 'failed' || report.failed ? 'bad' : report.state === 'limit' ? 'warn' : 'good'}" role="status"><i aria-hidden="true"></i><span class="wr-text"><span class="wr-head">${head}</span> ${body}</span><time>${esc(hhmm(item.at))}</time><button type="button" class="btn small" ${open}>${t`Open`}</button></div>`;
}
