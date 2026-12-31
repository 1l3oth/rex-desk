import { nameList, t } from './i18n';
import { signs } from './line-diff';
import type { Answer, OutsideAsk } from './outside';

// A risk has a warning sign, a line that only goes with the one above it has none, every other line has a tick.
export type Line = { text: string; sign?: 'warn' | 'none' };
// The server's own lines are English. Each is found by its shape and said in the chosen language; what no shape fits stays as it came.
const LINES: [RegExp, (...parts: string[]) => string, Line['sign']?][] = [
  [/^(.+) may talk to (.+)\.$/, (who, agents) => t`${who} may talk to ${agents}.`],
  [/^It may ask questions and hand in tasks\. Each task waits for your yes\.$/, () => t('It may ask questions and hand in tasks. Each task waits for your yes.')],
  [/^It may ask questions\.$/, () => t('It may ask questions.')],
  [/^It can read everything in (.+), also customer data in it\. What it reads leaves this computer\.$/, project => t`It can read everything in ${project}, also private data of other people in it. What it reads leaves this computer.`, 'warn'],
  [/^It can read only the public folder of the agent it asks\.$/, () => t('It can read only the folder other AIs may read.')],
  [/^Every AI you connected can reach you again\.$/, () => t('Every AI you connected can reach you again.')],
  [/^Each keeps the settings it had\.$/, () => t('Each keeps the settings it had.')],
  [/^You can switch all off at any time\.$/, () => t('You can switch all off at any time.')],
  [/^(.+) may reach your agents again\.$/, who => t`${who} may reach your agents again.`],
  [/^It may do what it did before\.$/, () => t('It may do what it did before.')],
  [/^You can pause it again at any time\.$/, () => t('You can pause it again at any time.')],
  [/^Outside AIs may then use up to \$([\d.]+) of AI a day\.$/, usd => t`Outside AIs may then use up to $${usd} of AI a day.`],
  [/^Up to (\d+) questions and (\d+) tasks a day\.$/, (questions, tasks) => t`Up to ${questions} questions and ${tasks} tasks a day.`],
  [/^You can lower this at any time\.$/, () => t('You can lower this at any time.')],
  [/^(.+) works on its own version\. Nothing changes in your project until you take it in\.$/, agent => t`${agent} works on its own version. Nothing changes in your project until you take it in.`],
  [/^Rex Desk held it: it may hold a secret, a key, a path on this computer or a link\.$/, () => t('Rex Desk held it: it may hold a secret, a key, a path on this computer or a link.'), 'warn'],
  [/^It is sent only if you say so\.$/, () => t('It is sent only if you say so.')],
  [/^Taking it in means you trust this code\. It runs the next time you or an agent starts the project\.$/, () => t('Taking it in means you trust this code. It runs the next time you or an agent starts the project.'), 'warn'],
  [/^Nothing was changed\.$/, () => t('Nothing was changed.')],
  [/^It stopped at its limit: the work may be half done\.$/, () => t('It stopped at its limit: the work may be half done.')],
  [/^Never taken in: (.+)$/s, names => t`Never taken in: ${signs(names)}`],
  [/^Left out of its version: (.+)$/s, names => t`Left out, not touched: ${signs(names)}`],
  [/^It is too long to show all of it: the middle is left out\.$/, () => t('It is too long to show all of it: the middle is left out.'), 'warn'],
  [/^It goes to (Telegram|Orbit)\.$/, where => t`It goes to ${where}.`],
  [/^It goes to (@[\w.-]+), an agent of somebody else\.$/, who => t`It goes to ${who}, an agent of somebody else.`],
  [/^A yes lets it go on with all its work, until it reads words from outside again\.$/, () => t('A yes lets it go on with all its work, until it reads words from outside again.'), 'warn'],
  [/^Say yes only if this is what you want\.$/, () => t('Say yes only if this is what you want.'), 'none'],
  [/^It is off until you allow it\.$/, () => t('It is off until you allow it.')],
  [/^New words in a tool are new orders to your agents\.$/, () => t('New words from an app can be new orders to your agents.'), 'warn'],
  [/^If you skip it, your agent no longer asks before it sends or changes something after reading (.+)\.$/, app => t`If you skip it, your agents no longer ask before they send or change something after reading ${app}.`, 'warn'],
];
function lineOf(line: string): Line {
  for (const [shape, say, sign] of LINES) { const found = shape.exec(line); if (found) return { text: say(...found.slice(1)), sign }; }
  return { text: line };
}
export const lineWords = (line: string) => lineOf(line).text;

// What an agent of the person wants to do next, after it read words from outside.
const STEP: Record<string, () => string> = {
  send: () => t('It wants to send something out'), publish: () => t('It wants to publish or push'), delete: () => t('It wants to stop or delete something'),
  settings: () => t('It wants to change a setting'), memory: () => t('It wants to write to its memory or rules'), schedule: () => t('It wants to set something for later'),
  web: () => t('It wants to open a web address'), command: () => t('It wants to run a command'),
  file: () => t('It wants to change a file that gives orders or runs by itself'), tool: () => t('It wants to use a connected app'),
};
/** Whose words an agent read, for the small line beside its name. */
export const readFrom = ({ from }: OutsideAsk) => (from && /\(@/.test(from.name) ? t`words from ${from.name}` : t('words from outside'));
const FOUND: Record<string, () => string> = { hidden: () => t('Hidden characters'), secret: () => t('A secret of yours'), key: () => t('Something like a key'), path: () => t('A path on this computer'), embed: () => t('A picture or page from the web'), link: () => t('A link') };

// What to look at again: just the kind, or in a sentence of its own.
const foundIn = (line: string) => FOUND[/^Look again: it may hold an? (\w+)\.$/.exec(line)?.[1] || line]?.();

/** One question in words. said: the words of somebody else, always shown in quotes and never changed. again: what to look at before a yes. work: the agent changed files. by: whose words they are, when they are not the other AI's. short: the line for a list. */
type Words = { title: string; said: string; lines: Line[]; details: string[]; yes: string; no: string; yesNote: string; noNote: string; again?: string[]; links?: string[]; work?: boolean; by?: string; short?: string;
  /** What an agent wants to do, in everyday words: what exactly it is opens below. */ step?: string;
};
/** safe: there is a warning, so the careful answer comes first and stands out. Never for finished work: a no throws that away. */
export type AskWords = Words & { safe: boolean };
export function askWords(ask: OutsideAsk): AskWords {
  const words = wordsOf(ask);
  return { ...words, safe: !words.work && Boolean(words.again?.length || words.lines.some(line => line.sign === 'warn')) };
}
function wordsOf(ask: OutsideAsk): Words {
  const facts = ask.facts || [], who = ask.from?.name || t('Another AI'), rest = ask.details || [];
  // By its place in the question, never by what it says: somebody else's words must not pass for ours.
  const own = (from: number) => facts.slice(from).map(lineOf);
  const plain = { said: '', lines: own(0), details: rest, yes: t('Yes'), no: t('No'), yesNote: '', noNote: t('Nothing changes') };
  if (!facts.length) return { ...plain, title: t('Something waits for you') };
  if (ask.action === 'task.start') {
    const agent = / asks (.+) to do something\.$/.exec(facts[0])?.[1] || t('Your agent');
    return { ...plain, title: t`${who} has a task for ${agent}`, said: facts[1] || '', lines: own(2), yes: t('Yes, start'), yesNote: t('You look at the result before it goes in'), noNote: t`Nothing starts. ${who} is told.` };
  }
  if (ask.action === 'task.take-in') {
    const did = /^Take in what (.+) did for .+\?$/.exec(facts[0])?.[1], count = /^(\d+) files? changes?\./.exec(facts[1] || '')?.[1];
    if (did) return { ...plain, title: t`Take in what ${did} did for ${who}?`, short: !count ? '' : count === '1' ? t('1 file changes.') : t`${count} files change.`, lines: own(2), details: rest.map(lineWords), yes: t('Take it in'), no: t('Throw it away'), yesNote: t('It goes into your project'), noNote: t('Your project stays as it is'), work: true };
    const agent = /^(.+) asks you about the task of .+\.$/.exec(facts[0])?.[1] || t('Your agent');
    return { ...plain, title: t`${agent} has a question about the task of ${who}`, said: facts[1] || '', lines: [...own(2), { text: t`To go on, let ${who} hand in the task again with your answer in it.` }], details: rest.map(lineWords), yes: t('I have seen it'), yesNote: t('The task ends here') };
  }
  if (ask.action === 'answer.send') {
    // What was found stands in a box of its own, so the line with all it could have been is left out.
    const again = rest.map(foundIn).filter(Boolean) as string[], lines = own(2).filter(line => !again.length || line.sign !== 'warn');
    return { ...plain, title: t`Send this answer to ${who}?`, said: facts[1] || '', by: /^Send this answer of (.+) to .+\?$/.exec(facts[0])?.[1] || t('Your agent'), lines, details: [], again, links: rest.filter(line => /^https?:/i.test(line)), yes: t('Yes, send it'), yesNote: t('All of it leaves this computer'), noNote: t('Nothing is sent') };
  }
  if (ask.action === 'tool.allow') return { ...plain, title: t`${who} changed something`, lines: own(1), yes: t('Allow it'), no: t('Keep it off'), yesNote: t`Your agents can use ${who} again`, noNote: t('Your agents go on without it') };
  if (ask.action === 'tool.skip') return { ...plain, title: t`Other people can write in ${who}. Skip the question anyway?`, lines: own(2), yes: t`Skip for ${who}`, no: t('Keep asking'), yesNote: t('They no longer ask after reading there'), noNote: t('They ask before they send or change something') };
  if (ask.action.startsWith('marked.')) {
    const called = /^(.+) wants to /.exec(facts[0])?.[1], agent = !called || called === 'Your agent' ? t('Your agent') : called, send = ask.action === 'marked.send';
    const writer = ask.from?.owner ? t`${ask.from.owner}'s ${ask.from.agent || who}` : who;
    const met = /\(@/.test(who) ? t`${agent} read a message from ${writer}. May it go on with its work?` : t`${agent} read words from outside. May it go on with its work?`;
    const step = STEP[ask.action.slice(7)]?.() || t('It wants to do something');
    return {
      ...plain, title: met, step, said: send ? rest[0] || '' : '', details: send ? rest.slice(1) : rest, lines: own(1),
      yes: t('Yes, go on'), yesNote: t('With all its work'), noNote: t('This step is not done'),
    };
  }
  if (ask.action === 'connection.more') return { ...plain, title: t`Let ${who} do this?`, yes: t('Yes, allow') };
  if (ask.action === 'connection.go-on') return { ...plain, title: t`Let ${who} go on?`, yes: t('Yes, go on') };
  if (ask.action === 'all.on') return { ...plain, title: t('Turn them all on again?'), yes: t('Turn on again') };
  if (ask.action === 'limits.raise') return { ...plain, title: t('Raise the limits?'), yes: t('Yes, raise') };
  return { ...plain, title: lineWords(facts[0]), lines: own(1) };
}

/** Why a call did not go through, or '' when it did. */
export function noWords(answer: Answer) {
  if (answer.refused) {
    const at = /^(Answer this in Rex Desk|Sign in|Do this) on (.+)$/.exec(answer.refused);
    return !at ? (answer.refused === 'Open the whole text first' ? t('Open the whole text first') : answer.refused) : at[1] === 'Sign in' ? t`Sign in on ${at[2]}` : at[1] === 'Do this' ? t`Do this on ${at[2]}` : t`Answer this in Rex Desk on ${at[2]}`;
  }
  if (answer.why === 'changed') { const files = answer.files || []; return t`Nothing went in, because these changed in your project meanwhile: ${files.length > 3 ? t`${files.slice(0, 3).join(', ')} and ${files.length - 3} more` : nameList(files)}.`; }
  if (answer.why === 'agent_hands') return t('An agent is using the mouse right now. Press Connect once it has stopped.');
  if (answer.why === 'no_agent') return t('No agent can answer other AIs yet. Nothing was opened.');
  if (answer.why === 'off') return t('All your AIs are off. Turn them on again first.');
  return answer.why ? t('That did not work. Nothing changed. Try again.') : '';
}

export const appName = (app = '') => ({ claude: 'Claude', codex: 'Codex', 'claude-code': 'Claude Code', chatgpt: 'ChatGPT' } as Record<string, string>)[app] || t('Another app');
export const aiName = (ai = '') => ({ claude: 'Claude', codex: 'Codex', openrouter: 'OpenRouter', gemini: 'Gemini', antigravity: 'Gemini', local: t('Local AI') } as Record<string, string>)[ai] || ai;
