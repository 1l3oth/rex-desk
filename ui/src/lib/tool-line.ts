import { t } from '../../../public/i18n.js';

type Input = Record<string, unknown>;
export type ToolStep = { tool?: string; input?: Input; failed?: boolean; text?: string };

export const clip = (value: unknown, size = 70) => { const text = String(value ?? '').replace(/\s+/g, ' ').trim(); return text.length > size ? `${text.slice(0, size - 1)}…` : text; };
const base = (value: unknown) => String(value || '').split(/[\\/]/).filter(Boolean).slice(-2).join('/');

// One plain line for what an agent's tool call does.
export function toolLine(item: ToolStep): string {
  const input = item.input || {}, tool = item.tool || '';
  const known: Record<string, () => string> = {
    desk_memory: () => t`Reads project memory: ${clip(input.page || 'index', 40)}`,
    desk_memory_note: () => t`Saves a note to ${clip(input.project, 40)}`,
    desk_specialists: () => t('Checks which agents exist'),
    desk_create_specialist: () => t`Creates the agent “${clip(input.name, 40)}” for ${clip(input.project, 40)}`,
    desk_ask: () => (input.message ? t`Asks you: ${clip(input.message, 110)}` : t('Asks you a question')),
    desk_message: () => t('Sends you a message'),
    desk_tasks: () => t('Reads your issues'), desk_task: () => t('Reads an issue'), desk_repositories: () => t('Checks the repositories'),
    desk_dispatch: () => t('Asks to start a run'), desk_progress: () => t`Sets progress: ${clip(input.status, 30)}`,
    desk_rooms: () => t('Checks its rooms'), desk_room_read: () => t('Reads its room messages'), desk_room_post: () => t('Posts in a room'),
    Read: () => t`Reads ${base(input.file_path)}`, Write: () => t`Writes ${base(input.file_path)}`, Edit: () => t`Edits ${base(input.file_path)}`, MultiEdit: () => t`Edits ${base(input.file_path)}`,
    Glob: () => t`Looks for files: ${clip(input.pattern, 50)}`, Grep: () => t`Searches for “${clip(input.pattern, 40)}”`,
    Bash: () => input.description ? clip(input.description, 80) : t`Runs ${clip(input.command, 80)}`, PowerShell: () => input.description ? clip(input.description, 80) : t`Runs ${clip(input.command, 80)}`,
    WebFetch: () => t`Opens ${clip(input.url, 60)}`, WebSearch: () => t`Searches the web: ${clip(input.query, 50)}`,
  };
  if (item.failed) return t`Something failed: ${clip(item.text, 120)}`;
  // No tool name: the whole line is one text, so a language never gets half of it in English ("a tool 사용").
  if (!tool) return t('Uses a tool');
  return (known[tool] || (() => t`Uses ${tool.replaceAll('_', ' ')}`))();
}
