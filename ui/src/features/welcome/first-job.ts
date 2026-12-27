import { create } from 'zustand';
import { api } from '../../lib/api';
import { t } from '../../lib/i18n';
import { queryClient, stateQuery } from '../../lib/query';
import { aiStep, type Pull } from './free-ai';
import { deskNow, keepWelcome } from './store';
import type { Habit } from './work';

// Why the first job has not started yet: the free AI is still coming (with how far it is), or something went wrong.
export const useFirstJob = create<{ wait: boolean; percent: number | null; error: string }>(() => ({ wait: false, percent: null, error: '' }));

type Desk = { config?: { provider?: string; models?: { claude?: string } } };
type Local = { servers?: { id: string; running?: boolean; models?: { name: string }[] }[]; pulls?: Pull[] };
const chosen = () => String((deskNow() as Desk | undefined)?.config?.models?.claude || '');
const isHere = (model: string, local: Local) => Boolean(local.servers?.some(server => server.running && server.models?.some(item => model === `local:${server.id}/${item.name}`)));

// A person without an AI of their own gets the free one of this computer: false while there is nothing to run the job with.
async function aiReady() {
  const config = (deskNow() as Desk | undefined)?.config || {}, model = chosen();
  const [accounts, local] = await Promise.all([
    api<Record<string, { profiles?: { loggedIn?: boolean }[] }>>('/agents').catch(() => null),
    api<Local>('/local-ai').catch(() => null),
  ]);
  const { localReady, putConfig, snapConfig } = await import('../../classic/tour-ai'), found = localReady({ ai: { local } }), kept = Boolean(deskNow()?.welcome?.free);
  // No answer about the free AI: the run itself says what is missing.
  const step = aiStep({ model, here: !local || isHere(model, local), signedIn: Boolean(accounts?.[config.provider || 'claude']?.profiles?.some(item => item.loggedIn)), found: Boolean(found), pull: local?.pulls?.find(item => item.setup), kept });
  if (step.do === 'use-free') await putConfig({ ...snapConfig(), provider: 'claude', models: { ...snapConfig().models, claude: `local:${found!.server}/${found!.model}` } });
  if (step.do === 'stopped') useFirstJob.setState({ wait: false, error: step.error || t('The free AI is not on this computer yet.') });
  if (step.do !== 'wait') return step.do !== 'stopped';
  useFirstJob.setState({ wait: true, percent: step.percent, error: '' });
  if (!kept) await keepWelcome({ free: true });
  return false;
}

export interface Send { say?: string; again?: boolean; model?: string; effort?: string; permissionMode?: string }
let going: Promise<void> | null = null;
async function run(send: Send) {
  try {
    if (!await aiReady()) return;
    const welcome = await api('/welcome/start', { method: 'POST', data: send });
    useFirstJob.setState({ wait: false, percent: null, error: '' });
    queryClient.setQueryData(stateQuery.queryKey, old => old ? { ...old, welcome: welcome as typeof old.welcome } : old);
    void queryClient.invalidateQueries({ queryKey: stateQuery.queryKey });
  } catch (error) { useFirstJob.setState({ wait: false, error: (error as Error).message }); }
}
// The server starts it once. Called again while the free AI downloads; what went wrong stands in the card.
export const beginFirstJob = (send: Send = {}) => going ||= run(send).finally(() => { going = null; });

export async function retryFirstJob() {
  useFirstJob.setState({ error: '' });
  try { if (deskNow()?.welcome?.free || chosen().startsWith('local:')) await api('/local-ai/setup', { method: 'POST', data: {} }); }
  catch (error) { return useFirstJob.setState({ error: (error as Error).message }); }
  await beginFirstJob({ again: true });
}

// The first job, by itself, at the times of the person's kind of work. The same id each time, so a second press changes nothing.
export async function makeHabit(habit: Habit) {
  const job = deskNow()?.welcome?.job;
  const text = job ? `${job}\n\nDo it like the first time, then tell me it is ready.` : `${habit.what}. Do it, then tell me it is ready.`;
  await api('/specialists/main/schedules', { method: 'POST', data: { id: 'welcome-first-habit', text, ...habit.plan, workHours: false } });
  await queryClient.invalidateQueries({ queryKey: stateQuery.queryKey });
}
