import { t } from '../../../public/i18n.js';
const HIDDEN = 'rexdesk.setup.hidden', OPEN = 'rexdesk.setup.open';
const TICK = '<svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3 8.5 3.2 3L13 4.5"/></svg>';
const CHEVRON = '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m4 6 4 4 4-4"/></svg>';
const read = (key: any) => { try { return localStorage.getItem(key) === '1'; } catch { return false; } };
const write = (key: any, on: any) => { try { on ? localStorage.setItem(key, '1') : localStorage.removeItem(key); } catch {} };

// Prompts for the agent stay in English.
const ASK = {
  work: 'Help me add my work to Rex Desk. Ask me whether it is a code project (a folder on this computer or a GitHub link) or other work, like writing or marketing. Add the project, or make a named workspace for the other work, yourself.',
  agent: 'Create my first agent for the work I added. Ask me what it should help with, pick a short name, and create it yourself.',
  task: 'Give my first agent a small first task that fits its work, so I can see how it works, and show me its report when it is done.',
};

export function setupSteps(snap = {}, ui = {}) {
  const agents = ((snap as any).specialists || []).filter((agent: any) => agent.kind !== 'main' && !agent.demo);
  const main = ((snap as any).runs || []).some((run: any) => run.role === 'coordinator' && run.main && !run.roomAgent && run.computer === (snap as any).computer);
  const extras = [
    { id: 'room', title: t('Group chat'), done: ((snap as any).rooms || []).length > 0, how: t('Put several agents in one chat to plan together.'), action: 'new-room' },
    { id: 'phone', title: t('Phone'), done: Boolean((snap as any).devices?.remote), how: t('Reach your agents from your phone.'), settings: 'devices' },
    { id: 'backup', title: t('Backup'), done: Boolean((snap as any).database?.space?.paid || (snap as any).cloudSync), how: t('Keep a copy of your desk in your account.'), settings: 'backup' },
    { id: 'updates', title: t('Updates'), done: !(snap as any).update?.supported || !((snap as any).update.available || (snap as any).update.ready), how: t('Rex Desk updates itself; install one when it is ready.'), settings: 'backup' },
  ];
  return [
    { id: 'account', title: t('Sign in to your Rex Desk account'), done: Boolean((snap as any).account?.email || (snap as any).database?.account), how: t('Use an email code, Google or GitHub.'), action: 'account-open' },
    { id: 'ai', title: t('Connect your AI'), done: ['codex', 'claude', 'gemini', 'openrouter'].some(id => (ui as any).accounts?.[id]?.profiles?.some((item: any) => item.loggedIn)), how: t('Sign in to the AI plan you already pay for (ChatGPT, Claude or Gemini), or add an OpenRouter key.'), action: 'accounts' },
    { id: 'hello', title: t('Send Rex Agent a first message'), done: main, how: t('Say what you work on. Rex Agent sets things up from there.'), focus: true },
    { id: 'work', title: t('Add your work'), done: ((snap as any).config?.repositories || []).length > 0 || agents.some((agent: any) => !agent.project), how: t('A project folder, or a named workspace for work that is not code.'), ask: ASK.work },
    { id: 'agent', title: t('Create your first agent'), done: agents.length > 0, how: t('An agent with its own name and job, for one project or workspace.'), ask: ASK.agent },
    { id: 'task', title: t('Give it a first task and see the report'), done: ((snap as any).teamTasks || []).some((task: any) => task.state === 'done') || ((snap as any).tasks || []).some((task: any) => !task.demo && task.status === 'done'), how: t('Ask your agent for one small job and read what it reports back.'), ask: ASK.task },
    { id: 'extras', title: t('Extras'), done: extras.every(item => item.done), how: t('Optional: group chat, phone, backup and updates.'), extras },
  ];
}

export function setupHtml({ ui, esc }: any) {
  if (!ui.snap) return '';
  const steps = setupSteps(ui.snap, ui), done = steps.filter(step => step.done).length, all = done === steps.length;
  if (read(HIDDEN) || (all && !ui.setupShown)) return '';
  const open = read(OPEN) || ui.setupShown, next = steps.find(step => !step.done);
  const doIt = (step: any) => step.done ? '' : step.ask ? `<button type="button" class="btn small" data-action="setup-ask" data-step="${step.id}">${t`Do it for me`}</button>`
    : step.action ? `<button type="button" class="btn small" data-action="${step.action}">${t`Do it for me`}</button>`
    : step.settings ? `<button type="button" class="btn small" data-action="setup-settings" data-section="${step.settings}">${t`Open`}</button>`
    : step.focus ? `<button type="button" class="btn small" data-action="setup-focus">${t`Write it`}</button>` : '';
  const mark = (step: any, number: any) => `<span class="su-mark${step.done ? ' done' : ''}" role="img" aria-label="${step.done ? t('Done') : t('Not done yet')}">${step.done ? TICK : number}</span>`;
  const row = (step: any, index: any) => `<li class="su-row${step.done ? ' done' : ''}">${mark(step, index + 1)}<div class="su-text"><b>${esc(step.title)}</b><span>${esc(step.how)}</span>
    ${step.extras ? `<ul class="su-extras">${step.extras.map((item: any) => `<li class="${item.done ? 'done' : ''}">${mark(item, '')}<span><b>${esc(item.title)}</b> ${esc(item.how)}</span>${doIt(item)}</li>`).join('')}</ul>` : ''}</div>${step.extras ? '' : doIt(step)}</li>`;
  return `<section class="su${open ? ' open' : ''}" aria-label="${t`Set up Rex Desk`}">
    <div class="su-head"><button type="button" class="su-toggle" data-action="setup-toggle" aria-expanded="${open}"><b>${t`Set up Rex Desk`}</b><span class="su-count">${t`${done} of ${steps.length} done`}</span>${!open && next ? `<span class="su-next">${t`Next:`} ${esc(next.title)}</span>` : ''}<span class="su-chev">${CHEVRON}</span></button>
      <progress max="${steps.length}" value="${done}" aria-hidden="true"></progress>
      <button type="button" class="icon-btn su-close" data-action="setup-hide" aria-label="${t`Hide the setup list`}" title="${t`Hide. Type /setup to open it again.`}"><svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="m4 4 8 8M12 4l-8 8"/></svg></button></div>
    ${open ? `<ol class="su-list">${steps.map(row).join('')}</ol>` : ''}</section>`;
}

export async function setupClick(ctx: any, action: any, target: any, { sendMain, settings, redraw }: any) {
  const { ui } = ctx;
  if (action === 'setup-toggle') { const open = !(read(OPEN) || ui.setupShown); write(OPEN, open); if (!open) ui.setupShown = false; redraw(); return true; }
  if (action === 'setup-hide') { write(HIDDEN, true); ui.setupShown = false; redraw(); return true; }
  if (action === 'setup-settings') { settings(target.dataset.section); return true; }
  if (action === 'setup-focus') { document.getElementById('draft')?.focus(); return true; }
  if (action === 'setup-ask') { const text = (ASK as any)[target.dataset.step]; if (text) await sendMain(text); return true; }
  return false;
}
export function showSetup(ctx: any) { write(HIDDEN, false); write(OPEN, true); ctx.ui.setupShown = true; }
