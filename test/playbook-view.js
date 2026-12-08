// The playbook views as the markup the React components draw from them, so the tests can read what a person sees.
import { trackView, taskTrackView } from '../ui/src/lib/playbook.ts';

const esc = value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export function trackHtml(view) {
  const steps = view.steps.map(step => `<li class="pbt-step ${step.phase}"${step.phase === 'current' ? ' aria-current="step"' : ''}${step.phase === 'done' ? ' data-done="1"' : ''}><span class="pbt-dot" aria-hidden="true"></span><span class="pbt-name">${esc(step.name)}</span>`
    + (step.round && step.phase === 'current' ? `<span class="pbt-round">Round ${step.round}</span>` : '')
    + (step.owner && step.phase === 'current' ? `<span class="pbt-av${step.you ? ' you' : ''}" title="${esc(step.owner)}">${esc(step.owner.trim().slice(0, 1).toUpperCase())}</span>` : '') + '</li>').join('');
  return `<div class="pbt${view.known ? '' : ' unknown'}">${view.working ? `<span class="pbt-working">${esc(view.working)}</span>` : ''}<ol class="pbt-steps">${steps}</ol></div>`;
}
export const renderTrack = (playbook, state) => trackHtml(trackView(playbook, state));
export function taskTrack(task, book, teamTasks = [], part = 'all') {
  const view = taskTrackView(task, book, teamTasks);
  if (part === 'steps' && !view.track) return '';
  const track = view.track ? trackHtml(view.track) : '';
  const caption = !view.track ? '' : view.next ? `<p class="tp-track-next"><span>Done when</span> ${esc(view.next.doneWhen)}</p>` : view.quiet ? `<p class="tp-track-next tp-track-quiet">${esc(view.quiet)}</p>` : '';
  const log = view.events.length ? `<ol class="tp-events">${view.events.map(event => `<li><span class="tp-ev-text">${esc(event.text)}</span></li>`).join('')}</ol>` : '<p class="tp-track-next tp-track-quiet tp-events-none">No steps yet. It fills in as agents work on this task.</p>';
  const head = `<div class="tp-track-head"><h3>Progress</h3>${view.editSlug ? `<button type="button" class="btn small tp-edit-steps" data-project="${esc(view.editSlug)}">Edit steps</button>` : ''}</div>`;
  return `<section class="tp-sec tp-track">${part === 'events' ? log : `${head}${track}${caption}${part === 'all' ? log : ''}`}</section>`;
}
