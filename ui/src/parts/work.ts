import { t, locale } from '../../../public/i18n.js';
const clock = (value: any) => { const date = new Date(value); if (Number.isNaN(+date)) return ''; const time = date.toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' }); return date.toDateString() === new Date().toDateString() ? time : `${date.toLocaleDateString(locale(), { month: 'short', day: 'numeric' })} ${time}`; };
export function reportHtml(item: any, esc: any, hhmm: any) {
  const report = item.report;
  const head = report.state === 'batch' ? (report.failed ? t`All finished: ${report.done} done, ${report.failed} failed` : t('All done'))
    : report.state === 'done' ? t('Done') : report.state === 'limit' ? t('Stopped on a usage limit') : t('Failed');
  const line = report.state === 'limit' ? t`It carries on by itself at ${clock(report.until)}.` : report.line;
  const body = report.state === 'batch' ? esc(line) : `<b>${esc(report.title)}</b> · ${esc(report.agent)}${line ? `<span class="wr-line">${esc(line)}</span>` : ''}${report.running ? `<span class="wr-line">${report.running === 1 ? t('1 still running') : t`${report.running} still running`}</span>` : ''}`;
  const open = report.taskId ? `data-open="task" data-id="${esc(report.taskId)}"` : 'data-open="tasks" data-id=""';
  return `<div class="wr-note ${report.state === 'failed' || report.failed ? 'bad' : report.state === 'limit' ? 'warn' : 'good'}" role="status"><i aria-hidden="true"></i><span class="wr-text"><span class="wr-head">${head}</span> ${body}</span><time>${esc(hhmm(item.at))}</time><button type="button" class="btn small" ${open}>${t`Open`}</button></div>`;
}
