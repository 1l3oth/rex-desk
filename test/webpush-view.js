// The Web Push views as the markup the React components draw from them, so the tests can read what a person sees.
import { webPushView, phonesView, phoneCardView } from '../ui/src/lib/webpush.ts';

export const esc = text => String(text).replace(/[&<>"]/g, ch => `&#${ch.charCodeAt(0)};`);
const row = view => {
  const action = !view.action ? '' : view.action.busy ? `<button type="button" class="btn small" disabled>${view.action.busy}</button>`
    : `<button type="button" class="btn small${view.action.primary ? ' primary' : ''}" data-action="${view.action.action}">${view.action.label}</button>`;
  return `<div class="nt-wp" data-wp-state="${view.state}"><div class="nt-wp-row"><span class="nt-lbl"><b>${view.title}</b>${view.help ? `<small>${view.help}</small>` : ''}</span>${action}</div>`
    + (view.steps.length ? `<ol class="nt-steps nt-wp-steps">${view.steps.map(step => `<li>${step}</li>`).join('')}</ol>` : '')
    + (view.note ? `<p class="small ${view.note.bad ? 'warn-text' : 'muted'} nt-wp-note" role="status">${esc(view.note.text)}</p>` : '')
    + (view.desk ? `<p class="small warn-text nt-wp-note">${esc(view.desk)}</p>` : '') + '</div>';
};
export const webPushHtml = (_esc, deskError = '', w, options) => row(webPushView(deskError, w, options));
export function phonesHtml(_esc, w) {
  const view = phonesView(w); if (!view) return '';
  if (view.kind === 'signed-out') return '<div class="nt-wp-list"><p class="small muted nt-wp-empty">Sign in to Rex Desk to see the phones that get notices.</p></div>';
  const head = '<p class="nt-wp-head">Phones that get notices</p>', note = view.note ? `<p class="small ${view.note.bad ? 'warn-text' : 'muted'} nt-wp-note" role="status">${esc(view.note.text)}</p>` : '';
  if (view.kind === 'failed') return `<div class="nt-wp-list">${head}<div class="nt-wp-row"><span class="nt-lbl"><small class="warn-text">Could not load your phones: ${esc(view.error)}</small></span><button type="button" class="btn small" data-action="nt-wp-list">Try again</button></div>${note}</div>`;
  if (view.kind === 'loading') return `<div class="nt-wp-list">${head}<p class="small muted nt-wp-empty" role="status">Looking up your phones…</p>${note}</div>`;
  if (view.kind === 'empty') return `<div class="nt-wp-list">${head}<p class="small muted nt-wp-empty">No phone gets notices yet. Turn them on from Rex Desk on the phone.</p>${note}</div>`;
  return `<div class="nt-wp-list">${head}<ul class="nt-wp-phones">${view.phones.map(phone => `<li class="nt-wp-phone" data-phone="${esc(phone.id)}"><span class="nt-lbl"><b>${esc(phone.name)}${phone.mine ? ' <span class="nt-wp-me">This phone</span>' : ''}</b>${phone.added ? `<small>Added ${esc(phone.added)}</small>` : ''}</span><button type="button" class="btn small quiet danger" data-action="nt-wp-remove" data-id="${esc(phone.id)}"${view.locked ? ' disabled' : ''}>${phone.busy ? 'Removing…' : 'Remove'}</button></li>`).join('')}</ul>${note}</div>`;
}
export function phoneCardHtml(_esc, w) {
  const card = phoneCardView(w); if (!card) return '';
  return `<section class="card nt-card nt-wp-card"><h3>${card.title}</h3>${card.steps.length ? `<ol class="nt-steps nt-wp-steps">${card.steps.map(step => `<li>${step}</li>`).join('')}</ol>` : ''}${row(card.row)}<div class="nt-chips"><button type="button" class="btn small quiet" data-action="nt-wp-card-hide">${card.close}</button></div></section>`;
}
