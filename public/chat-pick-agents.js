import { t } from './i18n.js';

// One dialog for picking agents: a title and a line under it, a name, a find box, a grid of agent cards (a click picks or
// drops one), a count, Cancel and the main button. New group, Edit group, New meeting room and Add agents all use it.
// The markup is a plain function of its options and the picked ids (pickAgentsHtml), so any page can draw it the same way;
// pickAgentsDialog shows it and handles the clicks.
//   key: the data attribute prefix (data-<key>-find, -count, -go) and the title id (<key>-title).
//   people: [{ id, name, projectSlug, ... }]; avatar(person) and sub(person) draw each card's picture and second line.
//   name: { value, placeholder, maxlength }. chips: { fixed } shows the picked names as removable chips (fixed stays).
//   countText(size), goText, goNeedsPick: the main button stays off until someone is picked. focus: 'name' or 'find'.
//   submit({ name, members, close }): called on the main button; close() removes the dialog.
const TICK = '<span class="ra-tick" aria-hidden="true"><svg viewBox="0 0 16 16" width="12" height="12"><path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg></span>';
const FIND_ICON = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>';

export function pickAgentCard(person, { esc, avatar, sub }) {
  return `<button type="button" class="ra-card" data-pick="${esc(person.id)}" aria-pressed="false" data-find="${esc(`${person.name} ${person.projectSlug || ''}`.toLowerCase())}">${avatar(person)}<span class="ra-text"><b>${esc(person.name)}</b><small>${esc(sub(person))}</small></span>${TICK}</button>`;
}

export function pickAgentsHtml(options) {
  const { key, className = '', title, intro, name, people, esc, chips, goText } = options;
  return `<form class="dialog ra-dialog${className ? ` ${className}` : ''}" aria-labelledby="${key}-title">
    <header class="ra-head"><div><h2 id="${key}-title">${title}</h2><p>${intro}</p></div><button type="button" class="ra-x" data-close aria-label="${t`Close`}">×</button></header>
    <label class="ra-field"><span>${t`Name`}</span><input type="text" name="name" placeholder="${name.placeholder}" required maxlength="${name.maxlength}" value="${esc(name.value || '')}"></label>
    <div class="ra-search">${FIND_ICON}<input type="search" placeholder="${t`Find an agent or a project`}" aria-label="${t`Find an agent or a project`}" data-${key}-find></div>
    ${chips ? `<div class="ra-chosen" data-${key}-chosen>${chipsHtml(options, new Set())}</div>\n    ` : ''}<div class="ra-grid" role="group" aria-label="${t`Agents`}">${people.length ? people.map(person => pickAgentCard(person, options)).join('') : `<p class="muted">${t`No agents yet. Create one with the + next to Agents.`}</p>`}</div>
    <footer class="ra-foot"><span class="ra-count" data-${key}-count></span><button class="btn" type="button" data-close>${t`Cancel`}</button><button class="btn primary" data-${key}-go>${goText}</button></footer></form>`;
}

function chipsHtml({ people, esc, chips }, picked) {
  const fixed = chips.fixed ? `<span class="ra-chip fixed">${esc(chips.fixed)}</span>` : '';
  const names = people.filter(person => picked.has(person.id)).map(person => `<button type="button" class="ra-chip" data-pick="${esc(person.id)}" title="${t`Remove`}">${esc(person.name)} <span aria-hidden="true">×</span></button>`).join('');
  return `${fixed}${names || `<span class="ra-none">${t`Nobody picked yet`}</span>`}`;
}

export function pickAgentsDialog(options) {
  const { key, picked: start = [], countText, goNeedsPick = false, focus = 'name', submit } = options;
  const picked = new Set(start);
  const back = document.createElement('div'); back.className = 'dialog-back';
  back.innerHTML = pickAgentsHtml(options);
  document.body.append(back);
  const form = back.querySelector('form'), count = back.querySelector(`[data-${key}-count]`), go = back.querySelector(`[data-${key}-go]`), chosen = back.querySelector(`[data-${key}-chosen]`);
  const close = () => back.remove();
  const draw = () => {
    if (chosen) chosen.innerHTML = chipsHtml(options, picked);
    count.textContent = countText(picked.size);
    if (goNeedsPick) go.disabled = !picked.size;
    for (const button of back.querySelectorAll('.ra-card')) { const on = picked.has(button.dataset.pick); button.classList.toggle('on', on); button.setAttribute('aria-pressed', String(on)); }
  };
  back.querySelector(`[data-${key}-find]`).addEventListener('input', event => { const words = event.target.value.trim().toLowerCase(); for (const button of back.querySelectorAll('.ra-card')) button.hidden = Boolean(words) && !button.dataset.find.includes(words); });
  back.addEventListener('click', event => {
    if (event.target === back || event.target.closest('[data-close]')) { close(); return; }
    const pick = event.target.closest('[data-pick]'); if (!pick) return;
    if (picked.has(pick.dataset.pick)) picked.delete(pick.dataset.pick); else picked.add(pick.dataset.pick);
    draw();
  });
  back.addEventListener('keydown', event => { if (event.key === 'Escape') close(); });
  form.addEventListener('submit', event => { event.preventDefault(); void submit({ name: String(new FormData(form).get('name') || ''), members: [...picked], picked, close }); });
  draw();
  (focus === 'find' ? back.querySelector(`[data-${key}-find]`) : form.querySelector('input[name="name"]')).focus();
  return { close };
}
