import type { Agent } from './types';

// Where tapping an agent goes: its chat when it has one, else its card on the Agents page.
export const agentLink = (agent: Agent) => agent.kind === 'main' ? { to: '/chat' as const }
  : agent.runId ? { to: '/chat/$runId' as const, params: { runId: agent.runId } }
  : { to: '/$section' as const, params: { section: 'agents' } };
