import { t } from '../../../public/i18n.js';

// The first-run checklist: each step ticks from what Rex Desk already knows.
export type SetupSnapLike = {
  computer?: string; account?: { email?: string }; rooms?: unknown[]; devices?: { remote?: boolean }; cloudSync?: unknown;
  database?: { account?: unknown; space?: { paid?: boolean } }; update?: { supported?: boolean; available?: unknown; ready?: unknown };
  config?: { repositories?: unknown[] }; teamTasks?: { state?: string }[]; tasks?: { status?: string; demo?: boolean }[];
  specialists?: { kind?: string; demo?: boolean; project?: string }[]; runs?: { role?: string; main?: boolean; roomAgent?: unknown; computer?: string }[];
};
export type SetupAccounts = Record<string, { profiles?: { loggedIn?: boolean }[] } | undefined>;
export type SetupStep = { id: string; title: string; done: boolean; how: string; action?: string; settings?: string; focus?: boolean; ask?: string; extras?: SetupStep[] };

// Prompts for the agent stay in English.
export const ASK: Record<string, string> = {
  work: 'Help me add my work to Rex Desk. Ask me whether it is a code project (a folder on this computer or a GitHub link) or other work, like writing or marketing. Add the project, or make a named workspace for the other work, yourself.',
  agent: 'Create my first agent for the work I added. Ask me what it should help with, pick a short name, and create it yourself.',
  task: 'Give my first agent a small first task that fits its work, so I can see how it works, and show me its report when it is done.',
};

export function setupSteps(snap: SetupSnapLike = {}, { accounts }: { accounts?: SetupAccounts } = {}): SetupStep[] {
  const agents = (snap.specialists || []).filter(agent => agent.kind !== 'main' && !agent.demo);
  const main = (snap.runs || []).some(run => run.role === 'coordinator' && run.main && !run.roomAgent && run.computer === snap.computer);
  const extras: SetupStep[] = [
    { id: 'room', title: t('Group chat'), done: (snap.rooms || []).length > 0, how: t('Put several agents in one chat to plan together.'), action: 'new-room' },
    { id: 'phone', title: t('Phone'), done: Boolean(snap.devices?.remote), how: t('Reach your agents from your phone.'), settings: 'devices' },
    { id: 'backup', title: t('Backup'), done: Boolean(snap.database?.space?.paid || snap.cloudSync), how: t('Keep a copy of your desk in your account.'), settings: 'backup' },
    { id: 'updates', title: t('Updates'), done: !snap.update?.supported || !(snap.update.available || snap.update.ready), how: t('Rex Desk updates itself; install one when it is ready.'), settings: 'backup' },
  ];
  return [
    { id: 'account', title: t('Sign in to your Rex Desk account'), done: Boolean(snap.account?.email || snap.database?.account), how: t('Use an email code, Google or GitHub.'), action: 'account-open' },
    { id: 'ai', title: t('Connect your AI'), done: ['codex', 'claude', 'gemini', 'openrouter'].some(id => accounts?.[id]?.profiles?.some(item => item.loggedIn)), how: t('Sign in to the AI plan you already pay for (ChatGPT, Claude or Gemini), or add an OpenRouter key.'), action: 'accounts' },
    { id: 'hello', title: t('Send Rex Agent a first message'), done: main, how: t('Say what you work on. Rex Agent sets things up from there.'), focus: true },
    { id: 'work', title: t('Add your work'), done: (snap.config?.repositories || []).length > 0 || agents.some(agent => !agent.project), how: t('A project folder, or a named workspace for work that is not code.'), ask: ASK.work },
    { id: 'agent', title: t('Create your first agent'), done: agents.length > 0, how: t('An agent with its own name and job, for one project or workspace.'), ask: ASK.agent },
    { id: 'task', title: t('Give it a first task and see the report'), done: (snap.teamTasks || []).some(task => task.state === 'done') || (snap.tasks || []).some(task => !task.demo && task.status === 'done'), how: t('Ask your agent for one small job and read what it reports back.'), ask: ASK.task },
    { id: 'extras', title: t('Extras'), done: extras.every(item => item.done), how: t('Optional: group chat, phone, backup and updates.'), extras },
  ];
}
// Shown until the person hides it, and gone once every step is done, unless /setup asked for it.
export const setupShows = (steps: SetupStep[], { hidden, shown }: { hidden: boolean; shown: boolean }) => !hidden && (shown || steps.some(step => !step.done));
