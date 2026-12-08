// @ts-nocheck
/* eslint-disable */
// Knowledge (your profile and the knowledge graph), a project's playbook and memory, and Split view: the classic pages
// (public/chat.js stageModel, personPage; public/chat-split.js; public/chat-graph.js) drawn in the classic stage.
import { useEffect, useState } from 'react';
import { create } from 'zustand';
import { esc } from '../../../../public/html.js';
import { playbookView, kindLabel, centerTrack, wirePlaybook } from '../../../../public/chat-playbook.js';
import { splitStage } from '../../../../public/chat-split.js';
import '../../../../public/chat-graph.js';
import { markdown } from '../../lib/rich';
import { t } from '../../lib/i18n';
import { useSnapshot } from '../../lib/query';
import { Stage } from '../../classic/stage';
import { live } from '../../classic/live';
import { initials } from '../../classic/av';

const ctx = live, ui = live.ui, api = live.api, toast = live.toast;
const useTick = create(set => ({ n: 0, bump: () => set(state => ({ n: state.n + 1 })) }));
const redraw = () => useTick.getState().bump();
const refresh = async () => { ui.profile = await api('/profile').catch(() => ui.profile); await live.refresh(); redraw(); };
live.render = redraw;
const mainRun = () => (ui.snap?.runs || []).find(run => run.role === 'coordinator' && run.main && !run.roomAgent && run.computer === ui.snap?.computer);
const workingStates = ['starting', 'running', 'queued', 'verifying'];
live.askMain = async text => { const run = mainRun(); if (run) await api(`/runs/${run.id}/${workingStates.includes(run.state) ? 'say' : 'resume'}`, { method: 'POST', data: { text } }); else await api('/main', { method: 'POST', data: { prompt: text } }); live.open('main'); };
const knowledgeView = () => { try { return localStorage.getItem('rex-knowledge-view') === 'list' ? 'list' : 'graph'; } catch { return 'graph'; } };
const brainBanner = () => ui.snap?.memory?.secondBrain === false ? `<div class="card brainbar"><div><b>${t`Your agents don't know your second brain yet.`}</b><span class="muted small">${t`${ui.snap.memory.brainCandidates?.length ? t` Found ${esc(ui.snap.memory.brainCandidates[0])}.` : ''} Rex Agent can set it up for all of them.`}</span></div><button class="btn primary small" data-action="brain-setup">${t`Set it up`}</button></div>` : '';
function photoUrl() { return `/api/profile/photo?v=${encodeURIComponent(ui.profile?.photo?.updatedAt || '')}`; }
function noteText(item) { const match = /^(.*?)\s+\((\d{4}-\d{2}-\d{2})(, may change)?\)$/.exec(item); return match ? { text: match[1], when: match[2], soft: Boolean(match[3]) } : { text: item, when: '', soft: false }; }
function personPage() {
  const profile = ui.profile || { sections: [], projects: [], agents: [] }, name = profile.name || t('You');
  const photo = profile.photo ? `<img class="kl-photo" src="${photoUrl()}" alt="${esc(name)}">` : `<div class="kl-photo kl-initials" aria-hidden="true">${esc(initials(name))}</div>`;
  const plain = text => String(text || '').replace(/\*\*|__|`/g, '');
  const KINDS = [['explain', t('How to explain things to me'), t('Explain'), t('Format, length, detail, examples: how every agent answers you.'), t('Short answer first, then the steps as a numbered list')],
    ['likes', t('Likes'), t('Likes'), t('What works well for you.'), t('Plain words, no jargon')],
    ['dislikes', t('Dislikes'), t('Dislikes'), t('What agents should stop doing.'), t('Long walls of text')],
    ['works', t('How they work'), t('How you work'), t('Your habits, tools and rules.'), t('I test on my phone before I merge')],
    ['personality', t('Personality'), t('Personality'), t('How you think, so agents meet you where you are.'), t('I learn by doing; show me, then explain')],
    ['about', t('About them'), t('About you'), t('Facts about you.'), t('I speak Khmer, English and Korean')]];
  const itemsOf = title => (profile.sections.find(section => section.title === title)?.items || []).map(noteText);
  const tab = KINDS.some(kind => kind[0] === ui.knowTab) ? ui.knowTab : (KINDS.find(item => itemsOf(item[1]).length) || KINDS[0])[0];
  const [kind, title, label, hint, example] = KINDS.find(item => item[0] === tab);
  const total = KINDS.reduce((sum, item) => sum + itemsOf(item[1]).length, 0);
  const items = itemsOf(title);
  const tabs = `<div class="kl-tabs" role="tablist" aria-label="${t`What the agents know`}">${KINDS.map(([key, heading, short]) => { const count = itemsOf(heading).length; return `<button type="button" role="tab" aria-selected="${key === tab}" class="${key === tab ? 'on' : ''}" data-action="know-tab" data-tab="${key}">${esc(short)}<span>${count}</span></button>`; }).join('')}</div>`;
  const rows = items.length ? `<ul class="kl-list">${items.map(item => `<li><span class="kl-text">${esc(item.text)}</span><span class="kl-meta">${item.when ? esc(item.when) : ''}${item.soft ? `<em>${t`may change`}</em>` : ''}</span><button type="button" class="kl-x" data-note-forget="${esc(kind)}" data-note-text="${esc(item.text)}" title="${t`Remove`}" aria-label="${t`Remove this`}"><svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg></button></li>`).join('')}</ul>`
    : `<p class="kl-empty">${t`Nothing here yet. Agents add to it when they notice what works, or add your own above.`}</p>`;
  const panel = `<section class="kl-panel" role="tabpanel"><header><h2>${esc(label)}</h2><p>${esc(hint)}</p></header>
    <form class="kl-add" data-note-add="${esc(kind)}"><input name="text" type="text" maxlength="240" placeholder="${t`Add one, for example: ${esc(example)}`}" aria-label="${t`Add to ${esc(label)}`}" autocomplete="off"><button class="btn primary small">${t`Add`}</button></form>${rows}</section>`;
  const side = `<aside class="kl-side"><div class="kl-me">${photo}<div><h2>${esc(name)}</h2>${profile.email ? `<p>${esc(profile.email)}</p>` : ''}</div></div>
    <div class="kl-stats"><div><b>${total}</b><span>${t`things known`}</span></div><div><b>${profile.projects.length}</b><span>${t`projects`}</span></div><div><b>${profile.agents.length}</b><span>${t`agents`}</span></div></div>
    <div class="kl-actions"><label class="btn small pf-upload">${profile.photo ? t('Change photo') : t('Add a photo')}<input type="file" accept="image/png,image/jpeg,image/webp" data-photo-upload hidden></label>${profile.photo ? `<button class="btn small" data-action="photo-remove">${t`Remove`}</button>` : ''}</div>
    ${profile.projects.length ? `<h3>${t`Projects`}</h3><div class="kl-chips">${profile.projects.map(project => `<button type="button" data-open="project" data-id="${esc(project.slug)}" title="${esc(plain(project.purpose))}">${esc(project.slug)}</button>`).join('')}</div>` : ''}
    ${profile.agents.length ? `<h3>${t`Agents`}</h3><div class="kl-chips">${profile.agents.map(agent => `<button type="button" data-open="specialist" data-id="${esc(agent.id)}">${esc(agent.name)}</button>`).join('')}</div>` : ''}
    <p class="kl-file">${t`Kept in .rexdesk/user.md. Every agent reads it before it answers you.`}</p></aside>`;

let wired = false;
function wire() {
  if (wired) return; wired = true;
  wirePlaybook(live);
    return `<div class="page kl">${brainBanner()}<div class="kl-body">${side}<div class="kl-main">${tabs}${panel}</div></div></div>`;
  }
  document.addEventListener('change', async event => {
    if (!event.target.matches?.('[data-photo-upload]')) return;
    const file = event.target.files?.[0]; if (!file) return;
    try {
      const bitmap = await createImageBitmap(file), scale = Math.min(1, 512 / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement('canvas'); canvas.width = Math.round(bitmap.width * scale); canvas.height = Math.round(bitmap.height * scale);
      canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      await api('/profile/photo', { method: 'POST', data: { data: canvas.toDataURL('image/jpeg', 0.9).split(',')[1] } });
      toast(t('Profile photo saved.')); await refresh({ full: true });
    } catch (error) { toast(error.message || t('That picture could not be read.'), true); }
  });
  document.addEventListener('click', async event => {
    if (!event.target.closest?.('[data-action="photo-remove"]')) return;
    try { await api('/profile/photo', { method: 'DELETE' }); await refresh({ full: true }); } catch (error) { toast(error.message, true); }
  }, true);
  
  document.addEventListener('submit', async event => {
    const form = event.target.closest?.('[data-note-add]'); if (!form) return; event.preventDefault(); event.stopPropagation();
    const text = form.text.value.trim(); if (!text) return;
    try { await api('/profile/notes', { method: 'POST', data: { kind: form.dataset.noteAdd, text } }); form.text.value = ''; document.activeElement?.blur?.(); toast(t('Saved. Every agent follows it from now on.')); await refresh({ full: true }); } catch (error) { toast(error.message, true); }
  }, true);
  document.addEventListener('click', async event => {
    const button = event.target.closest?.('[data-note-forget]'); if (!button) return; event.stopPropagation();
    try { await api('/profile/notes', { method: 'DELETE', data: { kind: button.dataset.noteForget, text: button.dataset.noteText } }); await refresh({ full: true }); } catch (error) { toast(error.message, true); }
  }, true);
  document.addEventListener('click', async event => {
    const target = event.target.closest?.('[data-action]'); if (!target || !target.closest('.stage-main')) return;
    const action = target.dataset.action;
    try {
      if (action === 'know-tab') { ui.knowTab = target.dataset.tab; redraw(); }
      else if (action === 'kg-view') { try { localStorage.setItem('rex-knowledge-view', target.dataset.view); } catch {} redraw(); }
      else if (action === 'brain-setup') { const found = ui.snap.memory?.brainCandidates?.[0]; await live.askMain(t`Help me set up my second brain for all agents.${found ? t` I think it is at ${found}.` : ''} Ask me how I want you to use it.`); }
      else if (action === 'spec-new') live.open('agent-new');
    } catch (error) { toast(error.message, true); }
  });
}

function model(type, id) {
  if (type === 'split') return splitStage();
  if (type === 'person') { const graph = knowledgeView() === 'graph'; return { title: t('Knowledge'), meta: graph ? t('You, your agents and your second brain') : t('Your profile, from what the agents learned'), top: true,
    actions: `<div class="kg-switch" role="tablist" aria-label="${t`How to look at your knowledge`}"><button type="button" role="tab" aria-selected="${graph}" class="${graph ? 'on' : ''}" data-action="kg-view" data-view="graph">${t`Graph`}</button><button type="button" role="tab" aria-selected="${!graph}" class="${graph ? '' : 'on'}" data-action="kg-view" data-view="list">${t`List`}</button></div>`,
    feed: graph ? '<div class="kg" id="kg" data-keep="kg"></div>' : personPage() }; }
  if (type === 'project') {
    const tab = ui.projectTab === 'memory' ? 'memory' : 'playbook';
    const tabs = `<div class="kg-switch" role="tablist" aria-label="${t`Project`}"><button type="button" role="tab" aria-selected="${tab === 'playbook'}" class="${tab === 'playbook' ? 'on' : ''}" data-project-tab="playbook">${t`Playbook`}</button><button type="button" role="tab" aria-selected="${tab === 'memory'}" class="${tab === 'memory' ? 'on' : ''}" data-project-tab="memory">${t`Memory`}</button></div>`;
    const feed = tab === 'playbook'
      ? (ui.playbook && ui.playbook.slug === id ? playbookView(ctx, id, ui.playbook, ui.playbookRules ? markdown(ui.playbookRules) : '') : `<div class="page"><div class="card"><div class="md">${t('Loading…')}</div></div></div>`)
      : `<div class="page"><div class="row"><button class="btn primary small" data-action="spec-new">${t`Create agent for this project`}</button></div><div class="card"><div class="md">${markdown(ui.page || t('Loading…'))}</div></div></div>`;
    const kinds = tab === 'playbook' ? (ui.playbooksList || []).filter(item => item.slug === id).map(item => item.kind) : [];
    const current = ui.playbook?.kind || 'task';
    const kindSwitch = kinds.length > 1 ? `<div class="kg-switch" role="tablist" aria-label="${t`Which playbook`}">${kinds.map(kind => `<button type="button" role="tab" aria-selected="${kind === current}" class="${kind === current ? 'on' : ''}" data-playbook-kind-pick="${esc(kind)}">${esc(kindLabel(kind))}</button>`).join('')}</div>` : '';
    return { title: id, meta: tab === 'playbook' ? (kinds.length > 1 ? kindLabel(current) : t('Playbook')) : t('Project memory'), top: true, actions: kindSwitch + tabs, feed };
  }
  const run = type === 'main' ? mainRun() : runById(id);
  return { title: '', feed: '' };
}

async function load(type, id) {
  if (type === 'person') { ui.profile = await api('/profile').catch(() => ui.profile); ui.page = (await api('/memory/page?name=user').catch(() => ({ text: '' }))).text; }
  else if (type === 'project') {
    try {
      ui.page = (await api(`/memory/page?name=${encodeURIComponent(id)}`)).text;
      ui.playbook = await api(`/playbook?project=${encodeURIComponent(id)}&kind=${encodeURIComponent(ui.playbookKind || 'task')}`).catch(() => null);
      ui.playbooksList = (await api('/playbooks').catch(() => null))?.playbooks || ui.playbooksList || [];
      ui.playbookRules = (await api(`/workflow?project=${encodeURIComponent(id)}`).catch(() => null))?.text || '';
    } catch (error) { ui.page = error.message; }
  }
}

export function ClassicPage({ type, id = '', tab = '', kind = '' }) {
  useTick(state => state.n);
  const { data } = useSnapshot();
  const [, setLoaded] = useState(0);
  if (data) ui.snap = data;
  useEffect(() => { wire(); }, []);
  useEffect(() => {
    if (type === 'project') { if (tab) ui.projectTab = tab === 'memory' ? 'memory' : 'playbook'; ui.playbookKind = kind || 'task'; ui.pbEdit = ''; ui.pbDraft = null; }
    void load(type, id).finally(() => setLoaded(n => n + 1));
  }, [type, id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (type === 'project' && (ui.projectTab || 'playbook') === 'playbook') queueMicrotask(() => centerTrack()); });
  if (!data) return null;
  const view = model(type, id);
  const html = value => value ? <span className="md-in" dangerouslySetInnerHTML={{ __html: value }} /> : null;
  const click = event => {
    const target = event.target.closest('[data-open]'); if (!target) return;
    event.preventDefault();
    if (target.dataset.open === 'project') { ui.projectTab = target.dataset.projectTabOpen === 'memory' ? 'memory' : 'playbook'; ui.playbookKind = target.dataset.playbookKind || 'task'; }
    live.open(target.dataset.open, target.dataset.id || '');
  };
  return <div className="md-in" onClick={click}><Stage title={view.title || ''} meta={view.meta || ''} actions={html(view.actions)} top={view.top} feedHtml={view.feed || ''} /></div>;
}
export default ClassicPage;
