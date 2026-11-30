import { askConfirm } from './confirm.js';
import { t, languagePicker } from './i18n.js';
import { loadTourAi, tourAiHtml, tourAiClick } from '/chat-tour-ai.js';
import { SOCIAL } from '/social-icons.js';
import { firstRunHtml, firstRunClick, firstRunSubmit, firstRunResume } from '/chat-firstrun.js';
// Where Rex Desk keeps things (shown in Settings, Folders and in the setup tour), and the setup tour a new person gets.
const ROWS = [
  ['data', t('Rex Desk data'), t('Chats, tasks, settings and saved keys.'), 'restart'],
  // The AI memory stays in the home folder (~/.rexdesk): every account on this computer and every agent reads the same one.
  ['memory', t('AI memory'), t('What agents know about you and your projects. Every agent and every account on this computer reads it, so it stays in your home folder.'), 'fixed'],
  ['files', t('Files from agents'), t('Screenshots, recordings and files you attach.'), 'now'],
];

// One line icon per kind of folder (16px, 2px stroke, like the rest of the app).
const svg = body => `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
const ICONS = {
  data: svg('<ellipse cx="12" cy="5.5" rx="7.5" ry="2.8"/><path d="M4.5 5.5v6.5c0 1.5 3.4 2.8 7.5 2.8s7.5-1.3 7.5-2.8V5.5"/><path d="M4.5 12v6.5c0 1.5 3.4 2.8 7.5 2.8s7.5-1.3 7.5-2.8V12"/>'),
  memory: svg('<path d="M12 6.5c-1.6-1.3-4-2-7.5-2v13c3.5 0 5.9.7 7.5 2 1.6-1.3 4-2 7.5-2v-13c-3.5 0-5.9.7-7.5 2Z"/><path d="M12 6.5v13"/>'),
  files: svg('<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><circle cx="9" cy="10" r="1.7"/><path d="m20.5 16-4.5-4.5-8.5 8"/>'),
};
const FOLDER = svg('<path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2.5h7a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2Z"/>').replace('width="18" height="18"', 'width="14" height="14"');
// A path breaks at its folder separators, not inside a folder name.
const pathHtml = (esc, value) => esc(value).replace(/([\\/])/g, '$1<wbr>');

export async function loadFolders({ api }, state) { state.folders = await api('/folders').catch(error => ({ error: error.message })); return state.folders; }

export function foldersHtml({ esc }, state) {
  const folders = state.folders;
  if (!folders) return `<p class="muted">${t`Finding your folders…`}</p>`;
  if (folders.error) return `<p class="error-text">${esc(folders.error)}</p>`;
  const pending = { data: folders.dataPending, memory: folders.memoryPending };
  return `<div class="st-folders">${ROWS.map(([kind, label, help, when]) => `<div class="st-folder"><span class="st-folder-icon st-folder-${kind}">${ICONS[kind]}</span><div class="st-folder-text"><b>${label}</b><small>${help}</small><span class="st-folder-path" title="${esc(folders[kind])}">${FOLDER}<code>${pathHtml(esc, folders[kind])}</code></span>
      ${pending[kind] ? `<small class="st-folder-note">${t`Moves to ${esc(pending[kind])} when Rex Desk restarts.`}</small>` : ''}
      ${kind === 'data' && folders.dataFailed ? `<small class="error-text">${t`The last move did not happen: ${esc(folders.dataFailed)}`}</small>` : ''}
      ${kind === 'files' && folders.filesInData ? `<small class="st-folder-note">${t`Kept with your Rex Desk data, so they are backed up with it.`}</small>` : ''}</div>
    <div class="st-folder-actions"><button type="button" class="btn small quiet" data-fd-open="${kind}">${t`Open`}</button>${when === 'fixed' ? '' : `<button type="button" class="btn small" data-fd-change="${kind}" data-fd-when="${when}" title="${t`Copies everything to a folder you pick, then uses it. The old folder stays as a backup.`}">${t`Move…`}</button>`}</div></div>`).join('')}</div>`;
}

// Clicks on the folder rows. Returns true when it handled the click.
export async function folderClick(ctx, state, target, draw) {
  const { api, toast } = ctx;
  const open = target.closest('[data-fd-open]');
  if (open) { await api('/folders/open', { method: 'POST', data: { kind: open.dataset.fdOpen } }); return true; }
  const change = target.closest('[data-fd-change]');
  if (!change) return false;
  const kind = change.dataset.fdChange, label = ROWS.find(([id]) => id === kind)[1];
  const picked = await api('/folders/pick', { method: 'POST', data: {} }).catch(() => null);
  if (!picked?.path) return true;
  if (kind === 'files') { state.folders = await api('/folders/files', { method: 'POST', data: { to: picked.path } }); toast(t`${label} moved to ${state.folders.files}.`); draw(); return true; }
  const note = kind === 'memory' ? ' Agents start their next chat fresh, with a summary of the old one.' : '';
  if (!await askConfirm(t`Move ${label.toLowerCase()} to ${picked.path}?\n\nRex Desk restarts, copies everything there, and opens again in a few seconds. The old folder stays as a backup you can delete later.${note}`)) return true;
  await api('/folders/move', { method: 'POST', data: { kind, to: picked.path, restart: true } });
  document.body.insertAdjacentHTML('beforeend', `<div class="dialog-back tour-wait"><div class="tour-card"><h2>${t`Moving your folder`}</h2><p>${t`Rex Desk is restarting. This page opens again by itself.`}</p></div></div>`);
  // Wait for the old server to go away, then for the new one to answer.
  await new Promise(resolve => setTimeout(resolve, 3000));
  for (let i = 0; i < 120; i++) { try { if ((await fetch('/api/folders', { cache: 'no-store' })).status < 500) break; } catch { /* still restarting */ } await new Promise(resolve => setTimeout(resolve, 1000)); }
  location.reload(); return true;
}

// The setup tour. It opens by itself for a new person (no project yet, never finished), and from Settings, General.
const TOUR_STEPS = ['welcome', 'about', 'ai', 'folders', 'project', 'done'];
// A new person gets the short one, which ends at "Connect your AI": it cannot be skipped, and once an AI is signed in Rex
// Agent opens and sets up projects and agents through the chat.
const FIRST_STEPS = ['welcome', 'about', 'connect'];
// The two welcome questions (both can be skipped): an age range, and where the person heard about Rex Desk.
// [what is sent, what is shown]: the answer stays English whatever language the person reads.
const AGES = [['Under 18', t('Under 18')], ['18 to 24', t('18 to 24')], ['25 to 34', t('25 to 34')], ['35 to 44', t('35 to 44')], ['45 to 54', t('45 to 54')], ['55 or older', t('55 or older')], ['Prefer not to say', t('Prefer not to say')]];
const HEARD = ['tiktok', 'youtube', 'facebook', 'instagram', 'x', 'linkedin', 'reddit', 'github', 'telegram', 'discord', 'threads', 'friend', 'search', 'other'];
const OTHER_ICON = {
  friend: '<path d="M8 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2 20a6 6 0 0 1 12 0M16.5 11a3 3 0 1 0 0-6M18 20a5 5 0 0 0-3-4.6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  search: '<circle cx="10.5" cy="10.5" r="6.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="m20 20-4.8-4.8" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  other: '<circle cx="5" cy="12" r="1.8" fill="currentColor"/><circle cx="12" cy="12" r="1.8" fill="currentColor"/><circle cx="19" cy="12" r="1.8" fill="currentColor"/>',
};
const HEARD_NAME = { friend: t('A friend or colleague'), search: t('A search engine'), other: t('Somewhere else') };
// The two questions, used by the tour and by the small popup that asks again.
function aboutHtml(esc, survey) {
  const icon = id => { const brand = SOCIAL[id]; return `<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">${brand ? brand.svg || `<path d="${brand.path}" fill="${brand.color}"/>` : OTHER_ICON[id]}</svg>`; };
  return `<h2>${t`A little about you`}</h2><p>${t`Two quick questions so we can make Rex Desk better for people like you. Skip them if you like.`}</p>
  <fieldset class="tour-q"><legend>${t`Your age`}</legend><div class="tour-chips">${AGES.map(([age, shown]) => `<label class="tour-chip"><input type="radio" name="tour-age" value="${esc(age)}" ${survey.age === age ? 'checked' : ''}><span>${esc(shown)}</span></label>`).join('')}</div></fieldset>
  <fieldset class="tour-q"><legend>${t`Where did you hear about Rex Desk? Pick any that apply.`}</legend><div class="tour-chips tour-heard">${HEARD.map(id => `<label class="tour-chip"><input type="checkbox" name="tour-heard" value="${id}" ${survey.heard.includes(id) ? 'checked' : ''}>${icon(id)}<span>${esc(SOCIAL[id]?.name || HEARD_NAME[id])}</span></label>`).join('')}</div>
  <input class="tour-other" data-tour-other maxlength="120" placeholder="${t`Where? (optional)`}" value="${esc(survey.other)}" ${survey.heard.includes('other') ? '' : 'hidden'} aria-label="${t`Where you heard about Rex Desk`}"></fieldset>`;
}
function readSurvey(back, survey) {
  survey.age = back.querySelector('[name="tour-age"]:checked')?.value || survey.age;
  if (back.querySelector('[name="tour-heard"]')) survey.heard = [...back.querySelectorAll('[name="tour-heard"]:checked')].map(box => box.value);
  survey.other = back.querySelector('[data-tour-other]')?.value.trim() ?? survey.other;
}
const answered = survey => Boolean(survey.age || survey.heard.length);
// Ticking "Somewhere else" shows a box for where.
function showOtherBox(back, event) {
  if (event.target.name !== 'tour-heard' || event.target.value !== 'other') return;
  const box = back.querySelector('[data-tour-other]'); box.hidden = !event.target.checked; if (event.target.checked) box.focus();
}

// An account that still owes an answer for the current round gets only the two questions, in a small popup. Asked when the
// window opens and after a sign-in (the desk raises surveyStamp), never on top of the tour.
let surveyAsked = null;
export async function checkSurvey(ctx) {
  const { ui, api } = ctx, stamp = ui.snap?.surveyStamp;
  if (stamp === undefined || stamp === surveyAsked || ui.snap.devSkipSetup || document.querySelector('.tour-back') || document.documentElement.classList.contains('embed')) return;
  surveyAsked = stamp;
  const found = await api('/survey/status').catch(() => null);
  if (found?.needed && !document.querySelector('.tour-back, .survey-back')) showSurvey(ctx, found.round);
}

function showSurvey({ esc, api, toast }, round) {
  const survey = { age: '', heard: [], other: '' };
  const back = document.createElement('div'); back.className = 'dialog-back survey-back';
  back.innerHTML = `<div class="tour-card survey-card" role="dialog" aria-modal="true" aria-label="${t`A little about you`}"><div class="tour-body">${aboutHtml(esc, survey)}</div>
    <div class="tour-foot"><span class="spacer"></span><button type="button" class="btn quiet" data-survey-skip>${t`Skip`}</button><button type="button" class="btn primary" data-survey-send disabled>${t`Send`}</button></div></div>`;
  back.addEventListener('change', event => { showOtherBox(back, event); readSurvey(back, survey); back.querySelector('[data-survey-send]').disabled = !answered(survey); });
  back.addEventListener('click', async event => {
    const send = event.target.closest('[data-survey-send]');
    if (!send && !event.target.closest('[data-survey-skip]')) return;
    try {
      if (send) { readSurvey(back, survey); send.disabled = true; await api('/survey', { method: 'POST', data: { ...survey, round } }); toast(t`Thank you.`); }
      else await api('/survey/skip', { method: 'POST', data: { round } });
      back.remove();
    } catch (error) { if (send) send.disabled = false; toast(error.message, true); }
  });
  document.body.append(back);
}

// Set once the tour is finished here: a refresh already on its way still carries the old settings and would open it again.
let tourFinished = false;
export function maybeStartTour(ctx) {
  const config = ctx.ui.snap?.config;
  // REX_DEV_SKIP_SETUP=1 on a dev copy (src/dev-setup.js): no setup, only a quiet note so nobody takes it for a real state.
  if (ctx.ui.snap?.devSkipSetup) { devSkipNote(); return; }
  if (!config || tourFinished || config.tourDismissed || (config.repositories || []).length || document.querySelector('.tour-back')) return;
  startTour(ctx, { firstRun: true });
}

function devSkipNote() {
  if (document.querySelector('.dev-skip-note')) return;
  const note = document.createElement('div'); note.className = 'dev-skip-note'; note.textContent = t('Setup skipped (dev)'); document.body.append(note);
}

export function startTour(ctx, { firstRun = false } = {}) {
  const STEPS = firstRun ? FIRST_STEPS : TOUR_STEPS;
  const { ui, esc, api, toast, refresh } = ctx;
  document.querySelector('.tour-back')?.remove();
  const back = document.createElement('div'); back.className = 'dialog-back tour-back'; document.body.append(back);
  const state = { step: 0, survey: { age: '', heard: [], other: '' } };
  void loadFolders(ctx, state).then(() => { if (STEPS[state.step] === 'folders') draw(); });
  const picture = step => `<svg class="tour-pic" viewBox="0 0 120 80" aria-hidden="true">${{
    welcome: '<rect x="14" y="14" width="92" height="52" rx="8" class="tp-line"/><circle cx="38" cy="40" r="10" class="tp-fill"/><path d="M58 34h34M58 46h22" class="tp-line"/>',
    ai: '<circle cx="40" cy="40" r="16" class="tp-fill"/><path d="M62 40h20M74 32l8 8-8 8" class="tp-line"/><rect x="86" y="26" width="22" height="28" rx="5" class="tp-line"/>',
    folders: '<path d="M14 26a5 5 0 0 1 5-5h18l6 6h40a5 5 0 0 1 5 5v30a5 5 0 0 1-5 5H19a5 5 0 0 1-5-5z" class="tp-line"/><rect x="30" y="38" width="16" height="16" rx="3" class="tp-fill"/><rect x="52" y="38" width="16" height="16" rx="3" class="tp-line"/><rect x="74" y="38" width="16" height="16" rx="3" class="tp-line"/>',
    project: '<rect x="18" y="16" width="84" height="48" rx="6" class="tp-line"/><path d="M32 32l-8 8 8 8M88 32l8 8-8 8M66 28l-12 24" class="tp-line"/>',
    done: '<circle cx="60" cy="40" r="24" class="tp-fill"/><path d="M48 40l8 8 16-16" class="tp-check"/>',
  }[step]}</svg>`;
  const body = {
    welcome: () => `<h2>${t`Welcome to Rex Desk`}</h2><p>${t`An agent is an AI teammate you hand a project to: it reads your code, does the work, and you chat with it like a colleague. A few short steps get you ready.`}</p>
      <div class="tour-lang">${languagePicker(t('Language'))}</div>
      <label class="st-field"><span>${t`What should agents call you?`}</span><input data-tour-name value="" placeholder="${esc(ui.snap.config?.name || t('Your name'))}" maxlength="60"></label>`,
    about: () => aboutHtml(esc, state.survey),
    ai: () => tourAiHtml(ctx, state),
    connect: () => firstRunHtml(ctx, state),
    folders: () => `<h2>${t`Where things are kept`}</h2><p>${t`These are good places to start. You can change any of them now, or later in Settings, Folders.`}</p>${foldersHtml(ctx, state)}`,
    project: () => `<h2>${t`Add your first project`}</h2><p>${t`Pick the folder of some code you work on, or type owner/name to bring it from GitHub. Rex Desk never changes your own copy: agents work in their own.`}</p>
      <div class="st-add"><input data-tour-repo placeholder="${t`A folder, or owner/name on GitHub`}" spellcheck="false" aria-label="${t`Project folder or GitHub project`}"><button type="button" class="btn small" data-tour-browse>${t`Browse…`}</button><button type="button" class="btn small primary" data-tour-add>${t`Add`}</button></div>
      ${(ui.snap.config?.repositories || []).length ? `<p class="tour-ok">Added: ${ui.snap.config.repositories.map(repo => `<b>${esc(repo.name)}</b>`).join(', ')}</p>` : `<p class="muted">${t`You can skip this and ask Rex Agent to add one later.`}</p>`}`,
    done: () => `<h2>${t`You are ready`}</h2><p>${t`Talk to ${`<b>${t`Rex Agent`}</b>`} first. Tell it what you work on, and it sets up an agent for each project.`}</p><p class="muted">${t`Phone and other computers: Settings, Devices and phone. This tour is in Settings, General.`}</p>`,
  };
  const draw = () => {
    const step = STEPS[state.step];
    const connecting = step === 'connect', locked = connecting && state.fr?.step === 'done';
    const left = state.step && step !== 'done' ? (locked ? '' : `<button type="button" class="btn quiet" data-tour-back>${t`Back`}</button>`) : firstRun ? '' : `<button type="button" class="btn quiet" data-tour-skip>${t`Skip the tour`}</button>`;
    back.innerHTML = `<div class="tour-card${connecting ? ' tour-connect' : ''}" role="dialog" aria-modal="true" aria-label="${t`Set up Rex Desk`}"><div class="tour-dots">${STEPS.map((id, index) => `<span class="${index === state.step ? 'on' : index < state.step ? 'done' : ''}"></span>`).join('')}</div>
      ${connecting ? '' : picture(step)}<div class="tour-body">${body[step]()}</div>
      <div class="tour-foot">${left}<span class="spacer"></span>${connecting ? '' : `<button type="button" class="btn primary" data-tour-next>${step === 'done' ? t('Start') : step === 'project' && !(ui.snap.config?.repositories || []).length ? t('Skip for now') : t('Next')}</button>`}</div></div>`;
  };
  const finish = async () => { tourFinished = true; back.remove(); try { ui.snap.config = await api('/config', { method: 'PUT', data: { ...ui.snap.config, tourDismissed: true } }); } catch (error) { toast(error.message, true); } void refresh(); };
  const saveName = async () => {
    const name = back.querySelector('[data-tour-name]')?.value.trim();
    if (name && name !== ui.snap.config?.name) ui.snap.config = await api('/config', { method: 'PUT', data: { ...ui.snap.config, name } });
  };
  back.addEventListener('change', event => showOtherBox(back, event));
  back.addEventListener('click', async event => {
    const target = event.target;
    try {
      if (target.closest('[data-tour-skip]')) { await finish(); return; }
      if (target.closest('[data-tour-back]')) { if (STEPS[state.step] === 'about') readSurvey(back, state.survey); state.step = Math.max(0, state.step - 1); draw(); return; }
      if (target.closest('[data-tour-next]')) {
        if (STEPS[state.step] === 'welcome') await saveName();
        if (STEPS[state.step] === 'about') {
          readSurvey(back, state.survey);
          // Left empty: that skips this round, so the small popup does not ask again right after the tour.
          void api(...(answered(state.survey) ? ['/survey', { method: 'POST', data: state.survey }] : ['/survey/skip', { method: 'POST', data: {} }])).catch(() => {});
        }
        if (STEPS[state.step] === 'done') { await finish(); return; }
        state.step += 1; draw();
        if (['ai', 'connect'].includes(STEPS[state.step])) void loadTourAi(ctx, state).then(() => { if (['ai', 'connect'].includes(STEPS[state.step]) && document.body.contains(back)) draw(); });
        return;
      }
      if (STEPS[state.step] === 'connect' && await firstRunClick(ctx, state, target, () => { if (STEPS[state.step] === 'connect' && document.body.contains(back)) draw(); }, {
        load: () => loadTourAi(ctx, state), alive: () => document.body.contains(back), finish: async () => { await finish(); ctx.open?.('main'); } })) return;
      if (STEPS[state.step] === 'ai' && await tourAiClick(ctx, state, target, () => { if (STEPS[state.step] === 'ai' && document.body.contains(back)) draw(); })) return;
      if (await folderClick(ctx, state, target, draw)) return;
      if (target.closest('[data-tour-browse]')) { const picked = await api('/repositories/pick', { method: 'POST', data: {} }).catch(() => null); if (picked?.path) back.querySelector('[data-tour-repo]').value = picked.path; return; }
      if (target.closest('[data-tour-add]')) {
        const button = target.closest('[data-tour-add]'); let folder = back.querySelector('[data-tour-repo]').value.trim();
        if (!folder) { toast(t('Type or browse to a project folder first.'), true); return; }
        button.disabled = true; button.textContent = t('Adding…');
        try {
          if ((!/[\\:]/.test(folder) && /^[\w.-]+\/[\w.-]+$/.test(folder)) || /^https:\/\/github\.com\//.test(folder)) folder = (await api('/repositories/clone', { method: 'POST', data: { repository: folder } })).path;
          const found = await api('/repositories/inspect', { method: 'POST', data: { path: folder } }), config = ui.snap.config;
          if (!config.repositories.some(repo => repo.path.toLowerCase() === found.path.toLowerCase())) ui.snap.config = await api('/config', { method: 'PUT', data: { ...config, repositories: [...config.repositories, { name: found.name, path: found.path, baseBranch: found.preferredBranch || 'develop', targetBranch: found.preferredBranch || 'develop' }] } });
          toast(t`Added ${found.name}.`);
        } finally { draw(); }
      }
    } catch (error) { toast(error.message, true); }
  });
  back.addEventListener('submit', async event => {
    if (STEPS[state.step] !== 'connect') return;
    event.preventDefault();
    await firstRunSubmit(ctx, state, event.target, () => { if (STEPS[state.step] === 'connect' && document.body.contains(back)) draw(); }, {
      load: () => loadTourAi(ctx, state), finish: async () => { await finish(); ctx.open?.('main'); } }).catch(error => toast(error.message, true));
  });
  back.addEventListener('keydown', event => { if (event.key === 'Enter' && event.target.matches('[data-tour-repo]')) back.querySelector('[data-tour-add]')?.click(); });
  draw(); back.querySelector('[data-tour-next]')?.focus();
  if (firstRun) void firstRunResume(ctx, state, () => { if (STEPS[state.step] === 'connect' && document.body.contains(back)) draw(); }, {
    load: () => loadTourAi(ctx, state), alive: () => document.body.contains(back), finish: async () => { await finish(); ctx.open?.('main'); },
    show: () => { state.step = STEPS.indexOf('connect'); draw(); },
  }).catch(() => {});
}
