import { aiName } from '../../../../public/ai-names.js';
import { localAiQuery } from '../../classic/tour-ai';
import { api } from '../../lib/api';
import { t } from '../../lib/i18n';
import { queryClient } from '../../lib/query';

// What stands behind the window: the AIs that can work now, the projects of this desk, and making the agent.
type Config = { provider?: string; models?: Record<string, string | undefined>; repositories?: { path?: string }[] };
type Accounts = Record<string, { profiles?: { loggedIn?: boolean }[] } | undefined>;
type Local = { servers?: { id: string; running?: boolean; models?: { name: string }[] }[] } | null;
const config = () => queryClient.getQueryData<{ config?: Config }>(['state'])?.config || {};

/** id: the AI as the desk knows it. logo: whose mark it carries. */
export interface Ai { id: string; logo: string; name: string }
// Named as in the welcome: after the account a person has, not after the program that uses it.
const NAMES: Record<string, string> = { claude: 'Claude', codex: 'ChatGPT' };

/** Every AI that can work on this computer now, the desk's own choice first. A free AI on this computer runs in Claude's place. */
export async function readAis(staleTime = 60_000): Promise<Ai[]> {
  const { provider = 'claude', models = {} } = config(), model = models.claude || '', free = model.startsWith('local:');
  const [accounts, local] = await Promise.all([
    queryClient.fetchQuery({ queryKey: ['agents-accounts'], queryFn: () => api<Accounts>('/agents'), staleTime }),
    free ? queryClient.fetchQuery({ ...localAiQuery, staleTime }) as Promise<Local> : null,
  ]);
  const works = (id: string) => id === 'claude' && free
    ? Boolean(local?.servers?.some(server => server.running && server.models?.some(item => model === `local:${server.id}/${item.name}`)))
    : Boolean(accounts[id]?.profiles?.some(item => item.loggedIn));
  return ['claude', 'codex', 'gemini', 'openrouter'].filter(works).sort((one, other) => Number(other === provider) - Number(one === provider))
    .map(id => id === 'claude' && free ? { id, logo: 'ollama', name: t('Local AI') } : { id, logo: id, name: NAMES[id] || aiName(id) });
}

export type Project = { slug: string; path?: string };
const flat = (path = '') => path.replace(/[\\/]+/g, '/').replace(/\/$/, '').toLowerCase();
/** The projects added to this desk. With none known the desk looks once: it may only be that nobody looked yet. */
export async function readProjects(): Promise<Project[]> {
  const read = async (staleTime: number) => {
    const memory = await queryClient.fetchQuery({ queryKey: ['memory'], queryFn: () => api<{ projects?: Project[] }>('/memory'), staleTime }), added = new Set((config().repositories || []).map(item => flat(item.path)));
    return (memory.projects || []).filter(item => added.has(flat(item.path)));
  };
  const known = await read(60_000); if (known.length) return known;
  await api('/memory/scan', { method: 'POST', data: {} }); await queryClient.refetchQueries({ queryKey: ['state'] });
  return read(0);
}

export type Made = { id: string; name: string };
export const makeAgent = ({ name, face, purpose, project, ai }: { name: string; face: number; purpose: string; project: string; ai: string }) => api<Made>('/specialists', { method: 'POST', data: { name, avatar: `a:${face}`, purpose: purpose.slice(0, 400), projectSlug: project, ...(ai ? { provider: ai } : {}) } });
/** The first words in the agent's chat. Gives back that chat. */
export const tell = (agent: Made, words: { text: string; greeting?: boolean }) => api<{ id: string }>(`/specialists/${agent.id}/say`, { method: 'POST', data: words });
