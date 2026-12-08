// @ts-nocheck
/* eslint-disable */
// Two cards an agent can put in front of the person: a file to fill in (desk_edit_file, like an .env key) and a command to
// run or a sign-in (desk_sign_in). The classic cards (public/chat.js fileCard, signInCard), copied as they are.
import { create } from 'zustand';
import { esc } from '../../../public/html.js';
import { t } from '../lib/i18n';
import { markdown } from '../lib/rich';
import { live } from './live';

export const useCards = create<{ n: number; bump: () => void }>()(set => ({ n: 0, bump: () => set(state => ({ n: state.n + 1 })) }));
const ui = live.ui, api = live.api, toast = live.toast, refresh = live.refresh, renderAll = () => useCards.getState().bump();
ui.files ||= new Map();
const runById = id => (ui.snap?.runs || []).find(run => run.id === id);
const runTitle = run => { const task = run?.taskId ? (ui.snap?.tasks || []).find(item => item.id === run.taskId) : null; return task?.titleEn || run?.title || run?.branch || t`Run ${String(run?.id || '').slice(0, 8)}`; };
function isEnv(file) { return /(^|[\\/])\.env(\.[\w.-]+)?$|\.env$/i.test(file); }
function secretKey(key) { return /key|secret|token|passw|pwd|auth|credential|private|cookie|session/i.test(key); }
function envLine(line) { return /^(\s*(?:export\s+)?)([A-Za-z_][\w.-]*)(\s*=\s*)(.*)$/.exec(line); }
function fileState(item) {
  let state = ui.files.get(item.id);
  if (!state && item.cloudCopy) {
    // On another computer: only the keys the agent asked for, empty; what is typed is locked here and saved on the agent's computer.
    const keys = item.request?.keys || [];
    state = { loading: false, remote: true, content: keys.map(key => `${key}=`).join('\n'), mode: 'fields', shown: new Set(), keys, exists: item.request?.exists,
      error: keys.length && item.request?.lockKey ? '' : t`Open this file on the computer the agent works on to fill it in.` };
    ui.files.set(item.id, state);
  }
  if (!state) {
    state = { loading: true, content: '', mode: isEnv(item.request?.path) ? 'fields' : 'text', shown: new Set() }; ui.files.set(item.id, state);
    api(`/interactions/${item.id}/file`).then(file => {
      let content = file.content;
      const present = new Set(content.split('\n').map(envLine).filter(Boolean).map(match => match[2]));
      const missing = (file.keys || []).filter(key => !present.has(key));
      if (missing.length && state.mode === 'fields') content = `${content}${content && !content.endsWith('\n') ? '\n' : ''}${missing.map(key => `${key}=`).join('\n')}\n`;
      Object.assign(state, { loading: false, content, original: file.content, exists: file.exists, keys: file.keys || [] }); renderAll(true);
    }).catch(error => { Object.assign(state, { loading: false, error: error.message }); renderAll(true); });
  }
  return state;
}
export function fileCard(item) {
  const run = runById(item.runId), state = fileState(item), file = item.request?.path || '';
  let body;
  if (state.loading) body = `<p class="muted">${t`Opening the file…`}</p>`;
  else if (state.error) body = `<p class="fbad">${esc(state.error)}</p>`;
  else if (state.mode === 'fields') {
    const lines = state.content.split('\n'), rows = lines.map((line, index) => [line, index, envLine(line)]).filter(([, , match]) => match);
    body = rows.length ? `<div class="frows">${rows.map(([, index, match]) => {
      const key = match[2], value = match[4].replace(/^(["'])(.*)\1$/, '$2'), hidden = secretKey(key) && !state.shown.has(index), wanted = state.keys.includes(key);
      return `<label class="frow${wanted ? ' wanted' : ''}"><span class="fkey">${esc(key)}${wanted ? `<small>${t`asked for`}</small>` : ''}</span><span class="fval"><input type="${hidden ? 'password' : 'text'}" data-file-line="${index}" value="${esc(value)}" autocomplete="off" spellcheck="false" placeholder="${wanted ? t('Paste the value here') : 'empty'}">${secretKey(key) ? `<button type="button" class="btn small quiet" data-file-show="${index}">${hidden ? t('Show') : t('Hide')}</button>` : ''}</span></label>`;
    }).join('')}</div>` : `<p class="muted">${t`No KEY=value lines yet. Switch to text to write the file.`}</p>`;
  } else body = `<textarea class="ftext" data-file-text spellcheck="false">${esc(state.content)}</textarea>`;
  const toggle = !state.loading && !state.error && !state.remote && isEnv(file) ? `<button type="button" class="btn small quiet" data-file-mode>${state.mode === 'fields' ? t('Edit as text') : t('Edit as fields')}</button>` : '';
  return `<form class="card ask fcard" data-file="${esc(item.id)}"><div class="qhead"><span class="qdot"></span>${t`File to fill in · ${esc(runTitle(run))}`}</div>
    <div class="qtext md">${markdown(String(item.title || ''))}</div>
    <div class="fpath"><code title="${esc(file)}">${esc(file)}</code>${state.exists === false ? `<span class="chip">${t`new file`}</span>` : ''}${toggle}</div>
    ${body}
    <p class="fnote">${state.remote ? t`Locked on this computer so only ${esc((ui.snap.specialists || []).find(agent => agent.id === run?.specialistId)?.device || t('the agent\'s computer'))} can read it, then saved there. ${esc(runTitle(run))} sees only which keys have a value, never what you type.` : t`Saved straight to this computer. ${esc(runTitle(run))} sees only which keys have a value, never what you type.`}</p>
    <div class="row"><button class="send-btn wide" ${state.loading || state.error ? 'disabled' : ''}>${t`Save file`}</button><button type="button" class="btn small" data-file-close>${t`Close without saving`}</button></div></form>`;
}
function fileLine(state, index, value) {
  const lines = state.content.split('\n'), match = envLine(lines[index]); if (!match) return;
  const quote = /^(["']).*\1$/.exec(match[4])?.[1] || (/[\s#]/.test(value) ? '"' : '');
  lines[index] = `${match[1]}${match[2]}${match[3]}${quote}${value}${quote}`; state.content = lines.join('\n');
}
document.addEventListener('input', event => {
  const form = event.target.closest?.('[data-file]'); if (!form) return;
  const state = ui.files.get(form.dataset.file); if (!state) return;
  if (event.target.dataset.fileLine !== undefined) fileLine(state, Number(event.target.dataset.fileLine), event.target.value);
  else if (event.target.matches('[data-file-text]')) state.content = event.target.value;
});
document.addEventListener('click', async event => {
  const form = event.target.closest?.('[data-file]'); if (!form) return;
  const state = ui.files.get(form.dataset.file); if (!state) return;
  const show = event.target.closest('[data-file-show]');
  if (show) { const index = Number(show.dataset.fileShow); if (state.shown.has(index)) state.shown.delete(index); else state.shown.add(index); renderAll(true); return; }
  if (event.target.closest('[data-file-mode]')) { state.mode = state.mode === 'fields' ? 'text' : 'fields'; renderAll(true); return; }
  if (event.target.closest('[data-file-close]')) {
    try { await api(`/interactions/${form.dataset.file}/answer`, { method: 'POST', data: { action: 'decline' } }); ui.files.delete(form.dataset.file); toast(t('Closed without saving.')); await refresh(); } catch (error) { toast(error.message, true); }
  }
});
document.addEventListener('submit', async event => {
  const form = event.target.closest?.('[data-file]'); if (!form) return; event.preventDefault(); event.stopPropagation();
  const state = ui.files.get(form.dataset.file); if (!state || state.loading) return;
  if (state.remote) {
    const values = Object.fromEntries(state.content.split('\n').map(envLine).filter(Boolean).map(match => [match[2], match[4].replace(/^(["'])(.*)\1$/, '$2')]).filter(([, value]) => value.trim()));
    try { await api(`/interactions/${form.dataset.file}/sealed`, { method: 'POST', data: { values } }); ui.files.delete(form.dataset.file); document.activeElement?.blur?.(); toast(t('Sent locked. It is saved on the agent\'s computer.')); await refresh({ full: true }); }
    catch (error) { toast(error.message, true); }
    return;
  }
  try { await api(`/interactions/${form.dataset.file}/file`, { method: 'POST', data: { content: state.content } }); ui.files.delete(form.dataset.file); document.activeElement?.blur?.(); toast(t('File saved.')); await refresh({ full: true }); }
  catch (error) { toast(error.message, true); }
}, true);

export function signInCard(item) {
  const run = runById(item.runId), opened = ui.signInOpened?.has(item.id);
  if (item.request?.purpose === 'run') return `<div class="card ask scard" data-signin="${esc(item.id)}"><div class="qhead"><span class="qdot"></span>${t`Your agent needs you to run this · ${esc(runTitle(run))}`}</div>
    <div class="qtext md">${markdown(String(item.title || ''))}</div>
    <div class="scmd"><code>${esc(item.request?.command || '')}</code></div>
    <p class="fnote">${t`No terminal needed: Run opens a window on this computer with this command running. Do what it asks, then press Done.`}</p>
    <div class="row"><button type="button" class="send-btn wide" data-signin-open data-run>${opened ? t('Run again') : t('Run')}</button><button type="button" class="btn small ${opened ? 'primary' : ''}" data-signin-done>${t`Done`}</button><button type="button" class="btn small" data-signin-skip>${t`Not now`}</button></div></div>`;
  return `<div class="card ask scard" data-signin="${esc(item.id)}"><div class="qhead"><span class="qdot"></span>${t`Sign-in needed · ${esc(runTitle(run))}`}</div>
    <div class="qtext md">${markdown(String(item.title || ''))}</div>
    <div class="scmd"><code>${esc(item.request?.command || '')}</code></div>
    <p class="fnote">${t`Opens a terminal on this computer running this command. Sign in there; the tool keeps the sign-in on this computer, so every agent can use it.`}</p>
    <div class="row"><button type="button" class="send-btn wide" data-signin-open>${opened ? t('Open the terminal again') : t('Open terminal')}</button><button type="button" class="btn small ${opened ? 'primary' : ''}" data-signin-done>${t`I'm signed in`}</button><button type="button" class="btn small" data-signin-skip>${t`Not now`}</button></div></div>`;
}
document.addEventListener('click', async event => {
  const card = event.target.closest?.('[data-signin]'); if (!card) return;
  const id = card.dataset.signin;
  try {
    if (event.target.closest('[data-signin-open]')) { await api(`/interactions/${id}/terminal`, { method: 'POST', data: {} }); (ui.signInOpened ||= new Set()).add(id); toast(card.querySelector('[data-signin-open]').hasAttribute('data-run') ? t('Running. When it is finished, press Done.') : t('Terminal opened. Sign in there, then press "I\'m signed in".')); renderAll(); }
    else if (event.target.closest('[data-signin-done]')) { await api(`/interactions/${id}/answer`, { method: 'POST', data: { action: 'accept', content: {} } }); toast(t('Thanks. The agent checks it and goes on.')); await refresh(); }
    else if (event.target.closest('[data-signin-skip]')) { await api(`/interactions/${id}/answer`, { method: 'POST', data: { action: 'decline' } }); await refresh(); }
  } catch (error) { toast(error.message, true); }
});

