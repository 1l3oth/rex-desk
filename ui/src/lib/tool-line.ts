import { t } from '../../../public/i18n.js';
import { hideSecrets } from '../../../src/hide-secrets.js';
import { stepOf } from '../../../src/doing-line.js';

export type Line = { text?: string; key?: string; parts?: string[] };
export type Now = { verb?: string; tool?: string; says?: Line | null };
export type ToolStep = { tool?: string; server?: string; input?: Record<string, unknown>; failed?: boolean; text?: string };

export const clip = (value: unknown, size = 70) => { const text = String(value ?? '').replace(/\s+/g, ' ').trim(); return text.length > size ? `${text.slice(0, size - 1)}…` : text; };

/** A sentence from src/doing-line.js in the person's language: finished words stay as they are, ours are translated. */
export const lineText = (line?: Line | null): string => !line ? '' : line.text ?? (line.key ? t(line.key, line.parts || []) : '');

/** What an agent does now. The word alone comes from a computer with an older Rex Desk. */
export const doingText = (now?: Now | null): string => !now ? '' : lineText(now.says) || (now.verb ? t(now.verb) : '');

/** One plain line for one tool call. */
export function toolLine(item: ToolStep): string {
  if (item.failed) return t`Something failed: ${clip(hideSecrets(item.text), 120)}`;
  return lineText(stepOf(item.tool, item.input, item.server).words);
}
