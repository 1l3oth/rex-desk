import { memo, useMemo, useRef } from 'react';
import { workKind } from '../../../../src/work-kind.js';
import { WorkDone, WorkLine, type WorkKind, type WorkStep } from '../../design';
import { nowText } from '../../classic/rail';
import { hhmm, transcript, type ChatEvent, type Step } from '../../lib/chat';
import { t } from '../../lib/i18n';
import { useNear } from '../../lib/older';
import { queryClient } from '../../lib/query';
import { clean } from '../../../../src/doing-line.js';
import type { Now } from '../../lib/tool-line';
import { Diff, linesOf, toolLine } from './activity';

// The steps of a chat as the light line of the design system (ui/src/design/line): what each step is, and what stands in one that is opened.
export type Behind = NonNullable<Step['behind']>;
type Looks = { onTerm?: (id: string) => void; onSteps?: (behind: Behind) => Promise<unknown> };
type Act = Now & { at?: string };

const isShell = (step: Step) => (step.tool === 'Bash' || step.tool === 'PowerShell') && Boolean(step.id);
const bare = (tool = '') => tool.replace(/^mcp__[a-z0-9_-]+?__/i, '').slice(0, 40);
const secondsFrom = (from?: string, to?: string) => { const seconds = (Date.parse(to || '') - Date.parse(from || '')) / 1000; return seconds >= 0 ? seconds : undefined; };
function stateOf(step: Step, live: boolean): WorkStep['state'] {
  if (step.failed || step.output?.failed) return 'failed';
  return live && isShell(step) && !step.output ? 'runs' : undefined;
}
function stepsOf(steps: Step[], live: boolean) {
  const seen = new Map<string, number>(), source = new Map<string, Step>();
  const list = steps.map((step): WorkStep => {
    if (step.behind) { const id = `behind:${step.behind.from}`; source.set(id, step); return { id, kind: 'think', words: '', behind: step.behind.missing }; }
    // The same id twice, or none: the ones that share a moment are counted.
    const name = `${step.id || ''}:${step.at}`, again = seen.get(name) || 0, id = again ? `${name}:${again}` : name;
    seen.set(name, again + 1); source.set(id, step);
    const { change } = step;
    return {
      id, kind: workKind(step.tool, step.input, step.server) as WorkKind, words: toolLine(step), time: hhmm(step.at), state: stateOf(step, live), took: secondsFrom(step.at, step.output?.createdAt),
      ...(change ? { changed: [change.added, change.removed] as [number, number] } : {}),
    };
  });
  return { list, source };
}

const SHOWN = 6;
function Command({ step, onTerm }: { step: Step } & Pick<Looks, 'onTerm'>) {
  const lines = linesOf(step).slice(-SHOWN), command = step.input?.command;
  return (
    <>
      <code>{step.tool === 'PowerShell' ? 'PS>' : '$'} {typeof command === 'string' ? command : ''}</code>
      {lines.length ? <pre className="wl-out">{lines.join('\n')}</pre> : null}
      <button type="button" className="linkish" onClick={() => onTerm?.(step.id || '')}>{t('view')}</button>
    </>
  );
}
function More({ step, words, onTerm }: { step: Step; words: string } & Pick<Looks, 'onTerm'>) {
  if (isShell(step)) return <Command step={step} onTerm={onTerm} />;
  if (step.change) return <><code>{step.change.file}</code><Diff change={step.change} /></>;
  const about = step.input?.file_path || step.input?.path || step.input?.pattern;
  return <><p>{words}</p>{typeof about === 'string' ? <code>{clean(about)}</code> : null}</>;
}
/** Steps not read yet stand as one line in the list; they are read when it comes near the screen. */
function StepsBehind({ behind, onSteps }: { behind: Behind; onSteps: (behind: Behind) => Promise<unknown> }) {
  const mark = useRef<HTMLSpanElement>(null); useNear(mark, true, behind.read || behind.missing, () => onSteps(behind), 300);
  return <span ref={mark}>{t('Loading…')}</span>;
}
function looksOf(source: Map<string, Step>, { onTerm, onSteps }: Looks) {
  return {
    more: (step: WorkStep) => { const found = source.get(step.id); return found ? <More step={found} words={step.words} onTerm={onTerm} /> : null; },
    behind: (step: WorkStep) => { const found = source.get(step.id)?.behind; return found && onSteps ? <StepsBehind behind={found} onSteps={onSteps} /> : null; },
  };
}

/** A group of steps that is over: "6 steps · 1 min 21 s". */
export const StepsDone = memo(function StepsDone({ steps, began, ended, ...looks }: Looks & { steps: Step[]; began?: string; ended?: string }) {
  const { list, source } = stepsOf(steps, false);
  return <WorkDone steps={list} seconds={secondsFrom(began, ended)} name={String(steps[0].at)} {...looksOf(source, looks)} />;
});

/** Is the last step the one it is on? It stays that until the agent does, or says, something else. The step and the sentence come over two ways, now one first, now the other. */
function isOn(step: Step | undefined, act: Act, words: string) {
  if (!step || step.behind || step.failed) return '';
  if (act.tool ? bare(step.tool) === bare(act.tool) : toolLine(step) === words) return 'said';
  return act.at && step.at > act.at ? 'ahead' : '';
}
type LiveProps = Looks & {
  runId: string; steps: Step[]; act?: Act; /** Said instead of what it does, like "Preparing…". */ says?: string;
  /** Before the words, in a group chat. */ who?: string; since?: string;
};
/** The line of right now: the words, and the step it is on when that is known. */
function lineNow(steps: Step[], act: Act, says: string) {
  const doing: Act = act.verb ? act : { verb: 'Thinking' }, heard = says || nowText(doing), last = steps.at(-1), how = isOn(last, doing, heard);
  const kind = doing.tool ? workKind(doing.tool, {}, '', doing.says) as WorkKind : 'think';
  return { on: how ? last : undefined, words: how === 'ahead' && last && !says ? toolLine(last) : heard, kind };
}
export function LiveLine({ runId, steps, act = {}, says = '', who = '', since, ...looks }: LiveProps) {
  const { on, words, kind } = lineNow(steps, act, says);
  const { list, source } = useMemo(() => stepsOf(steps, true), [steps]), now = on ? list.at(-1) : undefined;
  const ahead = queryClient.getQueryData<{ ahead?: number }>(['doing', runId])?.ahead || 0;
  return (
    <WorkLine kind={now?.kind || kind} words={who ? t`${who}: ${words}` : words} steps={now ? list.slice(0, -1) : list} now={on && isShell(on) ? now : undefined} since={since} ahead={ahead}
      name={String(steps[0]?.at || '')} {...looksOf(source, looks)} />
  );
}
/** One agent of a group chat that answers: the same line with its name in front. */
type MemberProps = { runId: string; name: string; events: ChatEvent[]; act?: Act; /** When its turn began. */ began?: string; onTerm?: () => void };
export function MemberLine({ runId, name, events, act, began, onTerm }: MemberProps) {
  const { steps, since } = useMemo(() => {
    const { items } = transcript(events), from = items.findLastIndex(item => item.role !== 'tool');
    return { steps: items.slice(from + 1).filter((item): item is Step => item.role === 'tool' && !item.behind), since: items[from]?.at };
  }, [events]);
  return <LiveLine runId={runId} who={name} steps={steps} act={act} since={began || since} onTerm={onTerm} />;
}
/** It waits for something: the same line, standing still. */
export const RestLine = ({ words }: { words: string }) => <WorkLine kind="think" words={words} rests />;
