import { t } from './i18n.js';
import { solidSlider, wireSeeThrough } from './see-through.js';
export const windowShell = () => document.documentElement.classList.contains('embed') ? '' : (window.__REX_SHELL || '');

export function windowBar(middle = '<span class="win-fill"></span>') {
  const shell = windowShell();
  if (shell !== 'windows' && shell !== 'macos') return null;
  const ask = action => { window.open(`https://rexdesk.window/${action}`, '_blank'); };
  const bar = document.createElement('div');
  bar.className = `win-bar ${shell}`; bar.setAttribute('role', 'toolbar'); bar.setAttribute('aria-label', t('Window'));
  const brand = `<span class="win-brand"><img src="/favicon.svg" alt="" width="20" height="20"><b class="win-name">${t`Rex Desk`}</b></span>`;
  bar.innerHTML = shell === 'windows' ? `${brand}${middle}${solidSlider({ compact: true })}
    <button type="button" class="win-btn" data-win="minimize" aria-label="${t`Minimize`}" title="${t`Minimize`}"><svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M2 6.5h8" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg></button>
    <button type="button" class="win-btn" data-win="maximize" aria-label="${t`Maximize or restore`}" title="${t`Maximize`}"><svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><rect x="2.2" y="2.2" width="7.6" height="7.6" rx="1.8" fill="none" stroke="currentColor" stroke-width="1.3"/></svg></button>
    <button type="button" class="win-btn close" data-win="close" aria-label="${t`Close`}" title="${t`Close (Rex Desk keeps running in the tray)`}"><svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M3 3l6 6M9 3l-6 6" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg></button>`
    : `${brand}${middle}`;
  document.documentElement.classList.add('has-win-bar', `shell-${shell}`);
  document.body.prepend(bar);
  if (shell === 'windows') wireSeeThrough();
  bar.addEventListener('click', event => { const button = event.target.closest('[data-win]'); if (button) ask(button.dataset.win); });
  // The window moves on the mouse's first movement, not on the press, so a double click still zooms it (ui/src/lib/drag.ts says why).
  const SKIP = 'button, [data-solid-box]';
  const drag = event => {
    if (event.button !== 0 || event.detail > 1 || event.target.closest(SKIP)) return;
    const x = event.clientX, y = event.clientY, tauri = window.__REX_DRAG && window.__TAURI_INTERNALS__;
    const start = () => { if (tauri) tauri.invoke('plugin:window|start_dragging').catch(() => ask('drag')); else ask('drag'); };
    const done = () => { removeEventListener('mousemove', move); removeEventListener('mouseup', done); };
    const move = next => { if (Math.hypot(next.clientX - x, next.clientY - y) < 4) return; done(); start(); };
    addEventListener('mousemove', move); addEventListener('mouseup', done);
  };
  bar.addEventListener('mousedown', drag);
  bar.addEventListener('dblclick', event => { if (!event.target.closest('button, [data-solid-box]')) ask('maximize'); });
  return bar;
}
