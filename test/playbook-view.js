// The playbook views as the markup the React components draw from them, so the tests can read what a person sees.
import { trackView } from '../ui/src/lib/playbook.ts';

const esc = value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export function trackHtml(view) {
  const steps = view.steps.map(step => `<li class="pbt-step ${step.phase}"${step.phase === 'current' ? ' aria-current="step"' : ''}${step.phase === 'done' ? ' data-done="1"' : ''}><span class="pbt-dot" aria-hidden="true"></span><span class="pbt-name">${esc(step.name)}</span>`
    + (step.round && step.phase === 'current' ? `<span class="pbt-round">Round ${step.round}</span>` : '')
    + (step.owner && step.phase === 'current' ? `<span class="pbt-av${step.you ? ' you' : ''}" title="${esc(step.owner)}">${esc(step.owner.trim().slice(0, 1).toUpperCase())}</span>` : '') + '</li>').join('');
  return `<div class="pbt${view.known ? '' : ' unknown'}">${view.working ? `<span class="pbt-working">${esc(view.working)}</span>` : ''}<ol class="pbt-steps">${steps}</ol></div>`;
}
export const renderTrack = (playbook, state) => trackHtml(trackView(playbook, state));
