import { t } from '../../../public/i18n.js';
const clip = (value: any, size = 70) => { const text = String(value ?? '').replace(/\s+/g, ' ').trim(); return text.length > size ? `${text.slice(0, size - 1)}…` : text; };
const base = (value: any) => String(value || '').split(/[\\/]/).filter(Boolean).slice(-2).join('/');

export function toolLine(item: any) {
  const input = item.input || {}, tool = item.tool || 'a tool';
  const known = {
    desk_memory: () => t`Reads project memory: ${clip(input.page || 'index', 40)}`,
    desk_memory_note: () => t`Saves a note to ${clip(input.project, 40)}`,
    desk_specialists: () => t('Checks which agents exist'),
    desk_create_specialist: () => t`Creates the agent “${clip(input.name, 40)}” for ${clip(input.project, 40)}`,
    desk_ask: () => (input.message ? t`Asks you: ${clip(input.message, 110)}` : t('Asks you a question')),
    desk_message: () => t('Sends you a message'),
    desk_tasks: () => t('Reads your issues'), desk_task: () => t('Reads an issue'), desk_repositories: () => t('Checks the repositories'),
    desk_dispatch: () => t('Asks to start a run'), desk_progress: () => t`Sets progress: ${clip(input.status, 30)}`,
    desk_rooms: () => t('Checks its rooms'), desk_room_read: () => t('Reads its room messages'), desk_room_post: () => t('Posts in a room'),
    Read: () => t`Reads ${base(input.file_path)}`, Write: () => t`Writes ${base(input.file_path)}`, Edit: () => t`Edits ${base(input.file_path)}`, MultiEdit: () => t`Edits ${base(input.file_path)}`,
    Glob: () => t`Looks for files: ${clip(input.pattern, 50)}`, Grep: () => t`Searches for “${clip(input.pattern, 40)}”`,
    Bash: () => input.description ? clip(input.description, 80) : t`Runs ${clip(input.command, 80)}`, PowerShell: () => input.description ? clip(input.description, 80) : t`Runs ${clip(input.command, 80)}`,
    WebFetch: () => t`Opens ${clip(input.url, 60)}`, WebSearch: () => t`Searches the web: ${clip(input.query, 50)}`,
  };
  if (item.failed) return t`Something failed: ${clip(item.text, 120)}`;
  return ((known as any)[tool] || (() => t`Uses ${tool.replaceAll('_', ' ')}`))();
}

export function stepsHtml(group: any, { esc, hhmm, live, openKeys, specialists, link }: any) {
  const key = String(group[0].at), last = group.at(-1);
  const state = openKeys.get(key), open = state === undefined ? live : state;
  const lines = group.map((item: any) => {
    if ((item.tool === 'Bash' || item.tool === 'PowerShell') && item.id) {
      const out = item.output;
      return `<li class="step"><span class="when">${esc(hhmm(item.at))}</span><span class="what">${esc(toolLine(item))}</span><button type="button" class="linkish" data-term-focus="${esc(item.id)}">${t`view`}</button><span class="tstate ${out ? (out.failed ? 'bad' : 'ok') : 'run'}">${out ? (out.failed ? 'failed' : 'done') : 'running…'}</span></li>`;
    }
    const created = item.tool === 'desk_create_specialist' ? specialists.find((agent: any) => agent.name.toLowerCase() === String(item.input?.name || '').toLowerCase()) : null;
    if (item.change) return `<li class="step"><span class="when">${esc(hhmm(item.at))}</span><span class="what">${changeHtml(item.change, esc)}</span></li>`;
    return `<li class="step ${item.failed ? 'bad' : ''}"><span class="when">${esc(hhmm(item.at))}</span><span class="what">${esc(toolLine(item))}</span>${created ? link(created) : ''}</li>`;
  }).join('');
  const word = group.length === 1 ? '1 step' : t`${group.length} steps`;
  return `<details class="steps" data-steps="${esc(key)}" ${open ? 'open' : ''}><summary><span class="count">${word}</span><span class="latest">${esc(toolLine(last))}</span></summary><ul>${lines}</ul></details>`;
}

export const terminalItems = (items: any) => items.filter((item: any) => item.role === 'tool' && (item.tool === 'Bash' || item.tool === 'PowerShell') && item.id);
const openTerm = new Set(), closedTerm = new Set();
const NOISE = /^(Shell cwd was reset to .*|\[This command modified .*)$/;
const took = (from: any, to: any) => { const seconds = Math.max(0, Math.round(((new Date(to) as any) - (new Date(from) as any)) / 1000)); return !to || Number.isNaN(seconds) ? '' : seconds < 60 ? t`${seconds}s` : `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`; };
document.addEventListener('toggle', event => { const box = event.target; if (!(box as any).matches?.('details.tl')) return; const key = (box as any).dataset.entry; if ((box as any).open) { openTerm.add(key); closedTerm.delete(key); } else { openTerm.delete(key); closedTerm.add(key); } }, true);
export function terminalHtml(entries: any, { esc, hhmm, who = null }: any) {
  const groups: any[] = []; let last: any = null;
  for (const item of entries) { const at = new Date(item.at).getTime(); if (!last || at - last.end > 120000) groups.push(last = { start: at, end: at, items: [] }); last.items.push(item as any); last.end = at; }
  const failed = entries.filter((item: any) => item.output?.failed).length, running = entries.filter((item: any) => !item.output).length;
  const line = (item: any) => {
    const out = item.output, state = out ? (out.failed ? 'bad' : 'ok') : 'run', said = clip(item.input?.description || toolLine(item).replace(/^Runs /, ''), 90);
    const lines = String(out?.text || '').split(/\r?\n/).filter(text => text.trim() && !NOISE.test(text.trim())), shown = lines.slice(-6);
    const open = closedTerm.has(item.id) ? false : openTerm.has(item.id) || state === 'bad' || state === 'run';
    const face = who ? (who as any)(item) : '';
    // "fail 0" and "0 failed" are good news.
    const tone = (text: any) => /\b(fail(?:ed|s)?\s*[:=]?\s*0|0\s+fail(?:ed|ures?)?)\b/i.test(text) ? 'ok' : /(error|exception|denied|not found|exceeded|✖|✗|\bfail)/i.test(text) ? 'bad' : /(\bpass|\bok\b|done|success|✔|✓)/i.test(text) ? 'ok' : '';
    return `<details class="tl ${state}" id="term-${esc(item.id)}" data-entry="${esc(item.id)}" data-state="${state}" data-find="${esc(`${said} ${item.input?.command || ''} ${lines.join(' ')}`.toLowerCase().slice(0, 4000))}" ${open ? 'open' : ''}>
      <summary>${face ? `<span class="tl-face">${face}<i class="tl-dot ${state}"></i></span>` : `<span class="tl-st ${state}" aria-label="${state === 'ok' ? t('Passed') : state === 'bad' ? t('Failed') : t('Running')}">${state === 'ok' ? '✓' : state === 'bad' ? '!' : ''}</span>`}<span class="tl-what" title="${esc(said)}">${esc(said)}</span><span class="tl-time">${state === 'run' ? '…' : esc(took(item.at, out?.createdAt || out?.at) || hhmm(item.at))}</span></summary>
      <div class="tl-body"><code class="tl-cmd"><span>${item.tool === 'PowerShell' ? 'PS&gt;' : '$'}</span> ${esc(item.input?.command || '')}</code>
        ${shown.length ? `<pre class="tl-out">${shown.map(text => `<span class="${tone(text)}">${esc(text)}</span>`).join('\n')}</pre>` : out ? `<p class="tl-none">${t`No output.`}</p>` : `<p class="tl-none">${t`Still running…`}</p>`}
        <div class="tl-links">${lines.length > shown.length ? `<button type="button" class="linkish" data-term-all="${esc(item.id)}">${t`Show all ${lines.length} lines`}</button>` : ''}<button type="button" class="linkish" data-term-copy="${esc(item.id)}">${t`Copy`}</button></div>
        <pre class="tl-full" hidden>${esc(lines.join('\n'))}</pre></div></details>`;
  };
  const body = groups.slice().reverse().map(group => `<div class="tl-turn">${(group.items.length === 1 ? t`${esc(hhmm(new Date(group.start).toISOString()))} · ${group.items.length} step` : t`${esc(hhmm(new Date(group.start).toISOString()))} · ${group.items.length} steps`)}</div>${group.items.slice().reverse().map(line).join('')}`).join('');
  const bar = `<div class="tl-bar" role="toolbar" aria-label="${t`Show`}"><button type="button" class="on" data-term-show="all">${t`All`}</button><button type="button" data-term-show="run">${t`Running${running ? ` <b>${running}</b>` : ''}`}</button><button type="button" data-term-show="bad">${t`Failed${failed ? ` <b class="bad">${failed}</b>` : ''}`}</button><label class="tl-find"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><input type="search" placeholder="${t`Search`}" aria-label="${t`Search commands and output`}" data-term-find></label></div>`;
  return `<div class="side-head"><strong>${t`Terminal`}</strong><span class="muted">${(entries.length === 1 ? t`${entries.length} command` : t`${entries.length} commands`)}</span><span class="spacer"></span><button type="button" class="btn small" data-action="term-close" aria-label="${t`Close the terminal panel`}">${t`Close`}</button></div>${bar}<div class="side-body tl-list" id="side-body">${body || `<p class="tl-none">${t`No commands yet.`}</p>`}</div>`;
}
const termFilter = { show: 'all', words: '' };
const applyTerm = (root: any) => { for (const entry of (root || document).querySelectorAll('details.tl')) entry.hidden = (termFilter.show !== 'all' && entry.dataset.state !== termFilter.show) || (termFilter.words && !entry.dataset.find.includes(termFilter.words)); };
document.addEventListener('click', event => {
  const show = (event.target as any).closest?.('[data-term-show]');
  if (show) { termFilter.show = show.dataset.termShow; for (const button of show.parentElement.querySelectorAll('[data-term-show]')) button.classList.toggle('on', button === show); (applyTerm as any)(); return; }
  const all = (event.target as any).closest?.('[data-term-all]');
  if (all) { const entry = document.getElementById(`term-${all.dataset.termAll}`); (entry as any).querySelector('.tl-out')?.remove(); (entry as any).querySelector('.tl-full').hidden = false; all.remove(); return; }
  const copy = (event.target as any).closest?.('[data-term-copy]');
  if (copy) { const entry = document.getElementById(`term-${copy.dataset.termCopy}`); void navigator.clipboard?.writeText(`${(entry as any).querySelector('.tl-cmd').textContent.trim()}\n${(entry as any).querySelector('.tl-full').textContent}`); copy.textContent = t('Copied'); setTimeout(() => { copy.textContent = t('Copy'); }, 1200); }
});
document.addEventListener('input', event => { if (!(event.target as any).matches?.('[data-term-find]')) return; termFilter.words = (event.target as any).value.trim().toLowerCase(); (applyTerm as any)(); });
let termQueued = false;
new MutationObserver(() => { if (termQueued || (termFilter.show === 'all' && !termFilter.words)) return; termQueued = true; requestAnimationFrame(() => { termQueued = false; (applyTerm as any)(); }); }).observe(document.documentElement, { childList: true, subtree: true });

const openChanges = new Set();
const changeKey = (change: any) => [change.file, change.added, change.removed, change.created ? 1 : 0, (change.diff || []).length].join('|');
document.addEventListener('toggle', event => { const box = event.target; if (!(box as any).matches?.('details.dfile')) return; if ((box as any).open) openChanges.add((box as any).dataset.dfile); else openChanges.delete((box as any).dataset.dfile); }, true);
export function changeHtml(change: any, esc: any) {
  if (!change) return '';
  const key = changeKey(change);
  const name = String(change.file).split(/[\\/]/).filter(Boolean).slice(-3).join('/');
  const counts = `<span class="dchg add">+${change.added}</span><span class="dchg del">−${change.removed}</span>`;
  const body = change.hidden ? `<p class="muted small">${t`Not shown: this file usually holds secrets.`}</p>`
    : change.diff.length ? `<pre class="diff">${change.diff.map((line: any) => line === '…' ? '<span class="dgap">⋯</span>' : `<span class="${line[0] === '+' ? 'dadd' : 'ddel'}">${esc(line)}</span>`).join('')}${change.more ? `<span class="dgap">${t`… ${change.more} more lines`}</span>` : ''}</pre>` : `<p class="muted small">${t`No line changes.`}</p>`;
  return `<details class="dfile" data-dfile="${esc(key)}" ${openChanges.has(key) ? 'open' : ''}><summary><span class="dname" title="${esc(change.file)}">${change.created ? t('Created') : t('Changed')} ${esc(name)}</span>${counts}</summary>${body}</details>`;
}
