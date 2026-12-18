import { useQuery } from '@tanstack/react-query';
import { create } from 'zustand';
import { api } from '../../lib/api';
import { useSnapshot } from '../../lib/query';
import type { Agent, Run, Snapshot } from '../../lib/types';
import { t } from '../../lib/i18n';
import { ASK, setupShows, setupSteps, type SetupStep } from '../../lib/setup';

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

const TICK = <svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m3 8.5 3.2 3L13 4.5" /></svg>;
const CHEVRON = <svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m4 6 4 4 4-4" /></svg>;

// The first-run checklist above the main chat; it hides itself once everything is done or the person hides it.
export function SetupChecklist({ onAsk, onSettings, onAction }: SetupHandlers) {
  const snap = useSnapshot().data as SetupSnap | undefined;
  const view = useSetupView();
  const accounts = useQuery({ queryKey: ['agents-accounts'], queryFn: () => api<Accounts>('/agents'), enabled: Boolean(snap) && !view.hidden, staleTime: 60_000 });
  if (!snap) return null;
  const steps = setupSteps(snap, { accounts: accounts.data });
  if (!setupShows(steps, view)) return null;
  // Signing in has one home, the account row at the foot of the sidebar, so the folded list points past it.
  const done = steps.filter(step => step.done).length, open = view.open || view.shown, next = steps.find(step => !step.done && step.id !== 'account');
  const doIt = (step: SetupStep) => step.done ? null
    : step.ask ? <button type="button" className="btn small" onClick={() => void onAsk(ASK[step.id])}>{t`Do it for me`}</button>
    : step.action ? <button type="button" className="btn small" onClick={() => onAction(step.action!)}>{t`Do it for me`}</button>
    : step.settings ? <button type="button" className="btn small" onClick={() => onSettings(step.settings!)}>{t`Open`}</button>
    : step.focus ? <button type="button" className="btn small" onClick={() => document.getElementById('draft')?.focus()}>{t`Write it`}</button> : null;
  const mark = (step: SetupStep, number: string | number) => <span className={`su-mark${step.done ? ' done' : ''}`} role="img" aria-label={step.done ? t('Done') : t('Not done yet')}>{step.done ? TICK : number}</span>;
  return (
    <section data-feature="setup" className={`su${open ? ' open' : ''}`} aria-label={t`Set up Rex Desk`}>
      <div className="su-head">
        <button type="button" className="su-toggle" onClick={view.toggle} aria-expanded={open}><b>{t`Set up Rex Desk`}</b><span className="su-count">{t`${done} of ${steps.length} done`}</span>{!open && next ? <span className="su-next">{t`Next:`} {next.title}</span> : null}<span className="su-chev">{CHEVRON}</span></button>
        <progress max={steps.length} value={done} aria-hidden="true" />
        <button type="button" className="icon-btn su-close" onClick={view.hide} aria-label={t`Hide the setup list`} title={t`Hide. Type /setup to open it again.`}><svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="m4 4 8 8M12 4l-8 8" /></svg></button>
      </div>
      {open ? <ol className="su-list">{steps.map((step, index) => (
        <li key={step.id} className={`su-row${step.done ? ' done' : ''}`}>{mark(step, index + 1)}
          <div className="su-text"><b>{step.title}</b><span>{step.how}</span>
            {step.extras ? <ul className="su-extras">{step.extras.map(item => <li key={item.id} className={item.done ? 'done' : ''}>{mark(item, '')}<span><b>{item.title}</b> {item.how}</span>{doIt(item)}</li>)}</ul> : null}
          </div>{step.extras ? null : doIt(step)}
        </li>
      ))}</ol> : null}
    </section>
  );
}
