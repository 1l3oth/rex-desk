import { useQuery } from '@tanstack/react-query';
import { create } from 'zustand';
import { api } from '../../lib/api';
import { t } from '../../lib/i18n';
import { useSnapshot } from '../../lib/query';
import type { Agent, Run, Snapshot } from '../../lib/types';
import '../../styles/chat-extra.css';

// Local extension of the snapshot until the shared types gain these fields (see the notes).
export type SetupSnap = Omit<Snapshot, 'specialists' | 'tasks' | 'runs'> & {
  specialists?: (Agent & { demo?: boolean; project?: string })[];
  rooms?: unknown[]; devices?: { remote?: boolean }; cloudSync?: boolean;
  database?: { account?: unknown; space?: { paid?: boolean } };
  update?: { supported?: boolean; available?: unknown; ready?: unknown };
  config?: { repositories?: unknown[] };
  teamTasks?: { state?: string }[];
  tasks?: { id: string; title: string; status?: string; demo?: boolean }[];
  runs?: (Run & { main?: boolean })[];
};
type Accounts = Record<string, { profiles?: { loggedIn?: boolean }[] } | undefined>;
export type SetupHandlers = {
  // Sends text to Rex Agent (the main chat), as the classic "Do it for me" does.
  onAsk: (text: string) => void | Promise<void>;
  // Opens a Settings section ("devices" or "backup").
  onSettings: (section: string) => void;
  // Runs a named action: "account-open", "accounts" (AI sign-in) or "new-room".
  onAction: (action: string) => void;
};

const HIDDEN = 'rexdesk.setup.hidden', OPEN = 'rexdesk.setup.open';
const read = (key: string) => { try { return localStorage.getItem(key) === '1'; } catch { return false; } };
const write = (key: string, on: boolean) => { try { if (on) localStorage.setItem(key, '1'); else localStorage.removeItem(key); } catch { /* storage blocked */ } };

// The same storage keys as the classic page, so hiding it in one look hides it in both.
type View = { hidden: boolean; open: boolean; shown: boolean; toggle: () => void; hide: () => void; show: () => void };
export const useSetupView = create<View>((set, get) => ({
  hidden: read(HIDDEN), open: read(OPEN), shown: false,
  toggle: () => { const open = !(get().open || get().shown); write(OPEN, open); set({ open, shown: open ? get().shown : false }); },
  hide: () => { write(HIDDEN, true); set({ hidden: true, shown: false }); },
  // For the /setup command: shows the list again, open.
  show: () => { write(HIDDEN, false); write(OPEN, true); set({ hidden: false, open: true, shown: true }); },
}));
export const showSetup = () => useSetupView.getState().show();

// Prompts for the agent stay in English.
const ASK: Record<string, string> = {
  work: 'Help me add my work to Rex Desk. Ask me whether it is a code project (a folder on this computer or a GitHub link) or other work, like writing or marketing. Add the project, or make a named workspace for the other work, yourself.',
  agent: 'Create my first agent for the work I added. Ask me what it should help with, pick a short name, and create it yourself.',
  task: 'Give my first agent a small first task that fits its work, so I can see how it works, and show me its report when it is done.',
};

type Step = { id: string; title: string; done: boolean; how: string; action?: string; settings?: string; ask?: string; focus?: boolean; extras?: Step[] };

export function setupSteps(snap: SetupSnap, accounts?: Accounts): Step[] {
  const agents = (snap.specialists || []).filter(agent => agent.kind !== 'main' && !agent.demo);
  const main = (snap.runs || []).some(run => run.role === 'coordinator' && run.main && !run.roomAgent && run.computer === snap.computer);
  const extras: Step[] = [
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

const Tick = () => <svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m3 8.5 3.2 3L13 4.5" /></svg>;

// The first-run checklist above the main chat; it hides itself once everything is done or the person hides it.
export function SetupChecklist({ onAsk, onSettings, onAction }: SetupHandlers) {
  const snap = useSnapshot().data as SetupSnap | undefined;
  const view = useSetupView();
  const accounts = useQuery({ queryKey: ['agents-accounts'], queryFn: () => api<Accounts>('/agents'), enabled: Boolean(snap) && !view.hidden, staleTime: 60_000 });
  if (!snap || view.hidden) return null;
  const steps = setupSteps(snap, accounts.data), done = steps.filter(step => step.done).length;
  if (done === steps.length && !view.shown) return null;
  const open = view.open || view.shown, next = steps.find(step => !step.done);
  const act = (step: Step) => {
    if (step.ask) void onAsk(step.ask);
    else if (step.action) onAction(step.action);
    else if (step.settings) onSettings(step.settings);
    else if (step.focus) document.getElementById('draft')?.focus();
  };
  const button = (step: Step) => step.done ? null : (
    <button type="button" className="btn small" onClick={() => act(step)}>{step.settings ? t('Open') : step.focus ? t('Write it') : t('Do it for me')}</button>
  );
  const mark = (step: Step, number: number | string) => <span className={`su-mark${step.done ? ' done' : ''}`} role="img" aria-label={step.done ? t('Done') : t('Not done yet')}>{step.done ? <Tick /> : number}</span>;
  return (
    <section className={`su${open ? ' open' : ''}`} aria-label={t('Set up Rex Desk')}>
      <div className="su-head">
        <button type="button" className="su-toggle" aria-expanded={open} onClick={view.toggle}>
          <b>{t('Set up Rex Desk')}</b><span className="su-count">{t`${done} of ${steps.length} done`}</span>
          {!open && next ? <span className="su-next">{t('Next:')} {next.title}</span> : null}
          <span className="su-chev"><svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m4 6 4 4 4-4" /></svg></span>
        </button>
        <progress max={steps.length} value={done} aria-hidden="true" />
        <button type="button" className="btn quiet icon su-close" aria-label={t('Hide the setup list')} title={t('Hide. Type /setup to open it again.')} onClick={view.hide}>
          <svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="m4 4 8 8M12 4l-8 8" /></svg>
        </button>
      </div>
      {open ? (
        <ol className="su-list">
          {steps.map((step, index) => (
            <li key={step.id} className={`su-row${step.done ? ' done' : ''}`}>
              {mark(step, index + 1)}
              <div className="su-text"><b>{step.title}</b><span>{step.how}</span>
                {step.extras ? (
                  <ul className="su-extras">
                    {step.extras.map(item => <li key={item.id} className={item.done ? 'done' : ''}>{mark(item, '')}<span><b>{item.title}</b> {item.how}</span>{button(item)}</li>)}
                  </ul>
                ) : null}
              </div>
              {step.extras ? null : button(step)}
            </li>
          ))}
        </ol>
      ) : null}
    </section>
  );
}
