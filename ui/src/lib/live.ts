/* eslint-disable @typescript-eslint/no-explicit-any */
import { t, statusText, waitText } from './i18n';

// One source for what every agent is doing: the title bar pill, the sidebar and phone rows and their filter chips all read it.
export const RUN_WORKING = ['starting', 'running', 'queued', 'verifying'];
const FINISHED = ['ready_for_review', 'needs_evidence', 'published', 'failed', 'interrupted', 'stopped', 'finished', 'completed'];
const BUSY = ['busy', 'replying'];
export const isBusy = (status: any) => BUSY.includes(status?.state || '');
export const guardStopped = (run: any) => Boolean(run?.stuckStopped) && FINISHED.includes(run?.state);
// The dot beside an agent's status words, from the same status the words come from: Asleep and Offline are gray, never green; Needs you is red, like its count.
export const AGENT_TONE: Record<string, string> = { busy: 'working', replying: 'working', waiting: 'needs', idle: 'idle', offline: 'off' };
export const agentTone = (agent: any, stopped = false) => stopped ? 'warn' : AGENT_TONE[agent?.status?.state] || '';
export const stateTone = (run: any) => guardStopped(run) ? 'warn' : RUN_WORKING.includes(run.state) || run.state === 'waiting' ? 'working' : ['ready_for_review', 'needs_evidence', 'published'].includes(run.state) ? 'warn' : ['failed', 'interrupted'].includes(run.state) ? 'bad' : 'good';
// What an agent is doing right now (from the server's liveStatus): a step and its tool, or what it waits on.
export const nowText = (now: any) => !now ? '' : now.wait ? waitText(now.wait) : [t(now.verb), now.tool].filter(Boolean).join(' · ');
export const stateLabel = (run: any) => guardStopped(run) ? t('Stopped') : ({ starting: t('Preparing'), queued: t('Queued'), running: t('Working'), waiting: t('Needs you'), verifying: t('Checking'), ready_for_review: t('Ready for review'), needs_evidence: t('Needs proof'), published: t('PR created'), failed: t('Failed'), interrupted: t('Cut off'), stopped: t('Stopped'), finished: t('Finished'), completed: t('Finished') } as Record<string, string>)[run?.state] || '';

export const mainRun = (snap: any) => (snap?.runs || []).find((run: any) => run.role === 'coordinator' && run.main && !run.roomAgent && run.computer === snap.computer) || (snap?.runs || []).find((run: any) => run.main);
export function mainStatus(snap: any) {
  const listed = (snap?.specialists || []).find((agent: any) => agent.kind === 'main')?.status; if (listed) return listed;
  const main = mainRun(snap);
  if (main && RUN_WORKING.includes(main.state)) return { state: 'replying' };
  if (main?.state === 'waiting') return { state: 'waiting' };
  return { state: 'idle' };
}
// The words under Rex Agent's name, the same on the desktop list and the phone list.
export function mainWords(snap: any) {
  const main = mainRun(snap), live = mainStatus(snap);
  if (guardStopped(main)) return t('Stopped');
  if (!main) return t('Not started');
  return nowText(live.now) || (isBusy(live) ? t('Working') : live.state === 'waiting' ? t('Needs you') : live.state === 'offline' ? t('Offline') : t('Asleep'));
}
// The words under an agent's name, without where it runs.
export function agentWords(agent: any, stopped = false) {
  const state = agent?.status?.state, doing = nowText(agent?.status?.now);
  if (stopped) return t('Stopped');
  if (isBusy(agent?.status)) return doing || statusText(agent.status.label) || t('Working');
  if (state === 'waiting') return statusText(agent.status.label) || t('Needs you');
  if (state === 'offline') return t('Offline');
  return doing || t('Asleep');
}

const own = (snap: any) => (snap?.specialists || []).filter((agent: any) => agent.kind !== 'main' && agent.id !== 'main');
// Everyone working right now: Rex Agent, each agent and each clone. The pill's number and the Working chip are its length.
export function workers(snap: any): any[] {
  const list = own(snap).filter((agent: any) => isBusy(agent.status));
  return isBusy(mainStatus(snap)) ? [{ id: 'main', main: true }, ...list] : list;
}
const busyClones = (snap: any, agent: any) => own(snap).filter((clone: any) => clone.shadowOf === agent?.id && isBusy(clone.status)).length;
// A list row's words: the agent's own, then its working clones, so a row never says Asleep while the pill counts its clone.
export function rowWords(snap: any, agent: any, stopped = false) {
  const words = agentWords(agent, stopped), clones = stopped || isBusy(agent?.status) ? 0 : busyClones(snap, agent);
  return clones ? `${words} · ${clones === 1 ? t('1 clone working') : t`${clones} clones working`}` : words;
}
// The title bar pill: the one who works by name, or how many work.
export function workingLabel(snap: any) {
  const list = workers(snap);
  if (list.length !== 1) return t`${list.length} working`;
  return t`${list[0].main ? t('Rex Agent') : list[0].name} working`;
}
const stoppedAgent = (snap: any, agent: any) => Boolean(agent?.runId) && guardStopped((snap?.runs || []).find((run: any) => run.id === agent.runId));
// The filter states one agent row answers to. A row is working when the agent or one of its clones is.
export function agentStates(snap: any, agent: any): string[] {
  if (agent?.main) return [isBusy(mainStatus(snap)) ? 'working' : mainStatus(snap).state === 'waiting' ? 'waiting' : ''].filter(Boolean);
  if (stoppedAgent(snap, agent)) return ['stopped'];
  const states: string[] = [];
  if (isBusy(agent?.status) || own(snap).some((clone: any) => clone.shadowOf === agent?.id && isBusy(clone.status))) states.push('working');
  if (agent?.status?.state === 'waiting') states.push('waiting');
  return states;
}
export function liveCounts(snap: any) {
  const agents = own(snap).filter((agent: any) => !agent.shadowOf), main = { main: true };
  const count = (state: string) => [main, ...agents].filter(agent => agentStates(snap, agent).includes(state)).length;
  return { working: workers(snap).length, waiting: count('waiting'), stopped: count('stopped') };
}
export const isStopped = stoppedAgent;
