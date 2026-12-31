import { WorkDone, WorkLine, type WorkStep } from '..';

// THE LINE OF A CHAT while an agent works, and when it is done. No box, no glass, no face around it. Press a line, then a step.
const step = (id: string, kind: WorkStep['kind'], words: string, more: Partial<WorkStep> = {}): WorkStep => ({ id, kind, words, time: '05:31 PM', ...more });
const STEPS = [
  step('1', 'read', 'Reads clock.ts'), step('2', 'web', 'Searches the web: countries with an odd time zone'), step('3', 'write', 'Changes clock.test.ts', { changed: [24, 3] }),
  step('4', 'run', 'Runs the tests', { took: 31 }), step('5', 'talk', 'Asks Code Reviewer'), step('6', 'look', 'Looks at the page'),
];
const MANY = Array.from({ length: 46 }, (_, at) => ({ ...STEPS[at % 6], id: `m${at}` })), FAILED = STEPS.map(one => one.kind === 'run' ? { ...one, state: 'failed' as const } : one);
const LONG = 'Searches the web: every country, its time zone and the day on which it changes its clock';
const more = (one: WorkStep) => <p>{one.words}</p>, ago = (seconds: number) => new Date(Date.now() - seconds * 1000).toISOString();

// What `npm run look` draws. Keep all five.
export const place = 'panel';
export const examples = {
  full: <div style={{ width: '100%' }}><WorkLine kind="run" words="Runs the tests" steps={STEPS.slice(0, 3)} since={ago(13)} more={more} /><WorkDone steps={STEPS} seconds={81} more={more} /></div>,
  empty: <WorkLine kind="think" words="Thinks" since={ago(2)} />,
  loading: <WorkLine kind="think" words="Queued" rests />,
  problem: <WorkDone steps={FAILED} seconds={81} more={more} />,
  long: <div style={{ width: '100%' }}><WorkLine kind="web" words={LONG} steps={MANY} since={ago(4210)} more={more} /><WorkDone steps={MANY} seconds={4210} more={more} /></div>,
};
