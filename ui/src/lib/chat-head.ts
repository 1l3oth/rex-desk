import { taskTrackView, type Playbook } from './playbook.ts';
import { toolLine } from './tool-line.ts';

export type Badge = 'edit' | 'search' | 'test' | 'command' | 'think' | '';
export type Plan = { at: number; of: number; steps: { name: string; phase: 'done' | 'current' | 'todo' }[] };
export type TrailStep = { kind: Badge; text: string; current: boolean };
export type HeadTask = { id: string; projectSlug?: string; playbook?: string; status?: string; step?: string; stepRound?: number; chatWork?: { agentId?: string; at?: string } };
type ToolStep = { role: string; tool?: string; input?: Record<string, unknown>; failed?: boolean; text?: string };

const TEST_COMMAND = /\b(npm (run )?test|yarn test|pnpm test|node\s+--test|jest|vitest|pytest|go test|cargo test|mocha|playwright test|rspec|phpunit|gradle test|mvn test)\b/i;

export function badgeOf(activity?: { verb?: string } | null): Badge {
  const verb = activity?.verb || '';
  if (!verb) return '';
  return ({ Writing: 'edit', Reading: 'search', Testing: 'test', 'Running a command': 'command', 'Waiting for a command': 'command' } as Record<string, Badge>)[verb] || 'think';
}

function kindOf(step: ToolStep): Badge {
  const name = String(step.tool || '').replace(/^mcp__[a-z0-9_]+?__/i, '').toLowerCase();
  const command = String(step.input?.command ?? '');
  if (name === 'desk_verify' || (command && TEST_COMMAND.test(command))) return 'test';
  if (/(^|_)(write|edit|multiedit|notebookedit)(_|$)/.test(name) || /apply_?patch|str_replace/.test(name)) return 'edit';
  if (/(^|_)(read|glob|grep|ls|find|search|fetch)(_|$)/.test(name) || /websearch|webfetch/.test(name)) return 'search';
  if (/^(bash|powershell|shell|exec_command)$/.test(name) || command) return 'command';
  return 'think';
}

// The task the agent works on in its chat: the newest open one it took, else the run's own task.
export function taskOf<T extends HeadTask>(tasks: T[], agentId: string, runTaskId: string): T | null {
  const open = tasks.filter(task => agentId && task.chatWork?.agentId === agentId && task.status !== 'done')
    .sort((left, right) => String(right.chatWork?.at || '').localeCompare(String(left.chatWork?.at || '')));
  return open[0] || (runTaskId ? tasks.find(task => task.id === runTaskId) || null : null);
}

export function planOf(task: HeadTask | null | undefined, book: Playbook | null | undefined): Plan | null {
  if (!task || !book || !task.step) return null;
  const { track } = taskTrackView(task, { ...book, slug: book.slug ?? task.projectSlug });
  if (!track?.known || !track.steps.length) return null;
  return { at: track.steps.findIndex(step => step.phase === 'current') + 1, of: track.steps.length, steps: track.steps.map(({ name, phase }) => ({ name, phase })) };
}

export function trailOf(steps: ToolStep[], working: boolean, size = 5): TrailStep[] {
  const last = steps.filter(step => step.role === 'tool' && !('behind' in step)).slice(-size);
  return last.map((step, index) => ({ kind: kindOf(step), text: toolLine(step), current: working && index === last.length - 1 }));
}
