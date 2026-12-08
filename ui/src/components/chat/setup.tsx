import { useQuery } from '@tanstack/react-query';
import { create } from 'zustand';
import { api } from '../../lib/api';
import { useSnapshot } from '../../lib/query';
import type { Agent, Run, Snapshot } from '../../lib/types';
import { setupHtml } from '../../../../public/chat-setup.js';
import { esc } from '../../../../public/html.js';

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

// The first-run checklist above the main chat, drawn by the classic page's own setupHtml (public/chat-setup.js);
// it hides itself once everything is done or the person hides it.
export function SetupChecklist({ onAsk, onSettings, onAction }: SetupHandlers) {
  const snap = useSnapshot().data as SetupSnap | undefined;
  const view = useSetupView();
  const accounts = useQuery({ queryKey: ['agents-accounts'], queryFn: () => api<Accounts>('/agents'), enabled: Boolean(snap) && !view.hidden, staleTime: 60_000 });
  if (!snap || view.hidden) return null;
  const html = setupHtml({ ui: { snap, accounts: accounts.data, setupShown: view.shown }, esc });
  if (!html) return null;
  const click = (event: React.MouseEvent) => {
    const target = (event.target as Element).closest<HTMLElement>('[data-action]'); if (!target) return;
    const action = target.dataset.action || '';
    if (action === 'setup-toggle') view.toggle();
    else if (action === 'setup-hide') view.hide();
    else if (action === 'setup-settings') onSettings(target.dataset.section || '');
    else if (action === 'setup-focus') document.getElementById('draft')?.focus();
    else if (action === 'setup-ask') { const text = ASK[target.dataset.step || '']; if (text) void onAsk(text); }
    else onAction(action);
  };
  return <div className="md-in" onClick={click} dangerouslySetInnerHTML={{ __html: html }} />;
}
