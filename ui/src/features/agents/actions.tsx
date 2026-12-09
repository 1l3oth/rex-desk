/* eslint-disable @typescript-eslint/no-explicit-any */
import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { api } from '../../lib/api';
import { t } from '../../lib/i18n';
import { queryClient } from '../../lib/query';
import { useUi } from '../../lib/ui-store';
import { askConfirm } from '../../components/files/confirm';
import { Picker } from '../../components/picker';
import { nav } from '../../classic/open';
import { setDraft } from '../../components/chat/composer';

export const toast = (text: string, bad = false) => useUi.getState().say(text, bad);
export const refresh = () => queryClient.refetchQueries({ queryKey: ['state'] });
const snap = () => queryClient.getQueryData<any>(['state']) || {};
const agentById = (id: string) => (snap().specialists || []).find((item: any) => item.id === id);
const runById = (id: string) => (snap().runs || []).find((run: any) => run.id === id);
const open = (type: string, id = '') => nav.open?.(type, id);
export const ctxFor = () => ({ api, toast, refresh, esc: (value: unknown) => String(value ?? '').replace(/[&<>"']/g, char => `&#${char.charCodeAt(0)};`) });

type Project = { slug: string; label?: string; hint?: string; selected?: boolean };

function Dialog({ title, nameValue, projects, submit, close }: { title: string; nameValue: string; projects: Project[] | null; submit: (form: Record<string, string>) => Promise<void>; close: () => void }) {
  const name = useRef<HTMLInputElement>(null);
  const [project, setProject] = useState((projects?.find(item => item.selected) || projects?.[0])?.slug || '');
  useEffect(() => { name.current?.select(); }, []);
  // Escape cancels, like the other boxes; an open project list takes its own Escape first.
  useEffect(() => {
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape' && !event.defaultPrevented) { event.preventDefault(); close(); } };
    document.addEventListener('keydown', escape); return () => document.removeEventListener('keydown', escape);
  }, [close]);
  const send = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = Object.fromEntries(new FormData(event.currentTarget)) as Record<string, string>;
    try { await submit({ ...form, project }); close(); } catch (error) { toast((error as Error).message, true); }
  };
  return (
    <div className="dialog-back" onClick={event => { if (event.target === event.currentTarget) close(); }}>
      <form className="dialog" onSubmit={event => void send(event)}>
        <h2>{title}</h2>
        <label>{t('Name')}<input ref={name} type="text" name="name" defaultValue={nameValue} maxLength={40} required /></label>
        {projects ? <>
          <label>{t('Project')}<Picker id="newagent-project" label={t('Project')} searchable={projects.length > 6} value={project} onChange={setProject} items={projects.map(item => ({ value: item.slug, label: item.label || item.slug, ...(item.hint ? { hint: item.hint } : {}) }))} /></label>
          <label>{t('What is it for?')}<textarea name="purpose" rows={3} maxLength={400} placeholder={t('Like: helps me write posts for my shop. Needed when there is no project.')} /></label>
        </> : null}
        <div className="row"><button className="btn primary">{t('Create')}</button><button className="btn" type="button" onClick={close}>{t('Cancel')}</button></div>
      </form>
    </div>
  );
}

function dialog(props: { title: string; nameValue?: string; projects?: Project[] | null; submit: (form: Record<string, string>) => Promise<void> }) {
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host), close = () => { root.unmount(); host.remove(); };
  root.render(<Dialog title={props.title} nameValue={props.nameValue || ''} projects={props.projects || null} submit={props.submit} close={close} />);
}

export async function newAgent() {
  const memory = await queryClient.fetchQuery({ queryKey: ['memory'], queryFn: () => api<any>('/memory'), staleTime: 60_000 }).catch(() => null);
  const added = (projects: any[]) => { const paths = new Set((snap().config?.repositories || []).map((item: any) => String(item.path || '').replace(/\/+$/, '').toLowerCase())); return (projects || []).filter((project: any) => paths.has(String(project.path || '').replace(/\/+$/, '').toLowerCase())); };
  let projects = added(memory?.projects);
  if (!projects.length) {
    toast(t('Looking for your projects…'));
    await api('/memory/scan', { method: 'POST', data: {} }).catch(() => {}); await refresh();
    projects = added((await queryClient.fetchQuery({ queryKey: ['memory'], queryFn: () => api<any>('/memory'), staleTime: 0 }).catch(() => null))?.projects);
  }
  const choices = [{ slug: '', label: t('No project'), hint: t('An agent for anything: writing, research, study, planning'), selected: true }, ...projects.map((project: any) => ({ slug: project.slug }))];
  dialog({ title: t('New agent'), projects: choices, submit: async form => {
    if (!form.project && !String(form.purpose || '').trim()) throw new Error(t('Say what this agent is for.'));
    const created = await api<any>('/specialists', { method: 'POST', data: { name: form.name, projectSlug: form.project, purpose: form.purpose } }); await refresh(); open('specialist', created.id);
  } });
}

export function duplicateAgent(agent: any) {
  dialog({ title: t`Duplicate ${agent.name}`, nameValue: `${agent.name} 2`, submit: async form => {
    const copy = await api<any>(`/specialists/${agent.id}/duplicate`, { method: 'POST', data: { name: form.name } }); await refresh(); open('specialist', copy.id); toast(t('Duplicated. It has the same project and rules, and its own conversation.'));
  } });
}

export async function moveAgent(agent: any) {
  if (!await askConfirm(t`Move ${agent.name} to this computer?

Its chat comes along and it starts fresh from a summary of the chat. Code that was not pushed on ${agent.device || t('the other computer')} stays there, so push it first.`)) return;
  const moved = await api<any>(`/specialists/${agent.id}/move`, { method: 'POST', data: {} }); await refresh();
  toast(t`${agent.name} now works on this computer, in ${moved.folder}.`);
}

export async function followAgent(agent: any) {
  await api(`/specialists/${agent.id}/follow`, { method: 'POST', data: { on: agent.follows === false } });
  toast(agent.follows !== false ? t('It stays on its own computer now.') : t('It now works on whichever computer you write to it from.')); await refresh();
}

const starting = new Set<string>(), introduced = new Set<string>();
export async function openAgentChat(agent: any) {
  if (agent.remote && agent.status?.state === 'offline' && !(agent.runId && runById(agent.runId))) { toast(t`${agent.name} is offline: ${agent.device} is off. Its chat opens when it is back; messages in rooms wait for it.`); return; }
  let runId = agent.runId && runById(agent.runId) ? agent.runId : '';
  if (!runId && agent.remote) { open('specialist', agent.id); if (!introduced.has(agent.id)) { introduced.add(agent.id); toast(t`${agent.name}'s chat is on ${agent.device || t('its computer')}. It shows here once that computer shares it; or write to ${agent.name} from its card.`); } return; }
  if (!runId) {
    if (starting.has(agent.id) || introduced.has(agent.id)) { open('specialist', agent.id); return; }
    starting.add(agent.id); introduced.add(agent.id);
    try { await api(`/specialists/${agent.id}/say`, { method: 'POST', data: { text: 'Introduce yourself in one or two lines: who you are and which project you look after.', greeting: true } }); await refresh(); }
    catch (error) { toast(t`${agent.name} could not start a chat: ${(error as Error).message}`, true); open('specialist', agent.id); return; }
    finally { starting.delete(agent.id); }
    runId = agentById(agent.id)?.runId;
  }
  if (runId) open('run', runId);
}

export async function answerQuestion(agent: any, question: string) {
  const runId = agent.runId && runById(agent.runId) ? agent.runId : '';
  if (!runId) return openAgentChat(agent);
  setDraft(runId, t`About "${question}": `); open('run', runId);
  setTimeout(() => document.getElementById('draft')?.focus(), 50);
}

export function download(name: string, text: string) {
  const link = document.createElement('a'); link.href = URL.createObjectURL(new Blob([text], { type: 'text/markdown' })); link.download = name;
  document.body.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(link.href), 2000);
}
export function exportNotes(agent: any, data: any) {
  if (!data) return;
  download(`${agent.slug || agent.name}-SOUL.md`, data.soul?.text || ''); setTimeout(() => download(`${agent.slug || agent.name}-MEMORY.md`, data.memory?.text || ''), 300);
}
export const notesQuery = (id: string) => ({ queryKey: ['agent-notes', id], queryFn: () => api<any>(`/specialists/${id}/notes`), staleTime: 30_000 });

export async function removeAgent(agent: any) {
  if (!await askConfirm(t`Remove ${agent.name}? Its card, soul and memory are deleted here and in the cloud. Past runs stay.`)) return;
  if (await askConfirm(t`Export ${agent.name}'s soul and memory first (SOUL.md and MEMORY.md)?`)) {
    exportNotes(agent, await queryClient.fetchQuery(notesQuery(agent.id)).catch(() => null));
    await new Promise(resolve => setTimeout(resolve, 700));
  }
  await api(`/specialists/${agent.id}`, { method: 'DELETE' }); await refresh(); open('main');
}
