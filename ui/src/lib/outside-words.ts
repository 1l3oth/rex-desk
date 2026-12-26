import { nameList, t } from './i18n';
import { signs } from './line-diff';
import type { Answer, OutsideAsk } from './outside';

// The server's own lines are English. Each is found by its shape and said in the chosen language; what no shape fits stays as it came.
const LINES: [RegExp, (...parts: string[]) => string][] = [
  [/^(.+) may talk to (.+)\.$/, (who, agents) => t`${who} may talk to ${agents}.`],
  [/^It may ask questions and hand in tasks\. Each task waits for your yes\.$/, () => t('It may ask questions and hand in tasks. Each task waits for your yes.')],
  [/^It may ask questions\.$/, () => t('It may ask questions.')],
  [/^It can read everything in (.+), also customer data in it\. What it reads leaves this computer\.$/, project => t`It can read everything in ${project}, also private data of other people in it. What it reads leaves this computer.`],
  [/^It can read only the public folder of the agent it asks\.$/, () => t('It can read only the folder other AIs may read.')],
  [/^Every AI you connected can reach you again\.$/, () => t('Every AI you connected can reach you again.')],
  [/^Each keeps the settings it had\.$/, () => t('Each keeps the settings it had.')],
  [/^You can switch all off at any time\.$/, () => t('You can switch all off at any time.')],
  [/^Keep the door for (.+) open 10 more minutes\.$/, who => t`Keep the door for ${who} open 10 more minutes.`],
  [/^Only this app can use it\.$/, () => t('Only this app can use it.')],
  [/^It closes by itself after that\.$/, () => t('It closes by itself after that.')],
  [/^(.+) may reach your agents again\.$/, who => t`${who} may reach your agents again.`],
  [/^It may do what it did before\.$/, () => t('It may do what it did before.')],
  [/^You can pause it again at any time\.$/, () => t('You can pause it again at any time.')],
  [/^Outside AIs may then use up to \$([\d.]+) of AI a day\.$/, usd => t`Outside AIs may then use up to $${usd} of AI a day.`],
  [/^Up to (\d+) questions and (\d+) tasks a day\.$/, (questions, tasks) => t`Up to ${questions} questions and ${tasks} tasks a day.`],
  [/^You can lower this at any time\.$/, () => t('You can lower this at any time.')],
  [/^(.+) wants to come in\.$/, who => t`${who} wants to come in.`],
  [/^Its keys go to (.+)\.$/, back => t`It came from ${back}.`],
  [/^Let it in only if you just signed in there yourself\.$/, () => t('Let it in only if you just signed in there yourself.')],
  [/^(.+) works on its own version\. Nothing changes in your project until you take it in\.$/, agent => t`${agent} works on its own version. Nothing changes in your project until you take it in.`],
  [/^Rex Desk held it: it may hold a secret, a key, a path on this computer or a link\.$/, () => t('Rex Desk held it: it may hold a secret, a key, a path on this computer or a link.')],
  [/^It is sent only if you say so\.$/, () => t('It is sent only if you say so.')],
  [/^Taking it in means you trust this code\. It runs the next time you or an agent starts the project\.$/, () => t('Taking it in means you trust this code. It runs the next time you or an agent starts the project.')],
  [/^Nothing was changed\.$/, () => t('Nothing was changed.')],
  [/^It stopped at its limit: the work may be half done\.$/, () => t('It stopped at its limit: the work may be half done.')],
  [/^Never taken in: (.+)$/s, names => t`Never taken in: ${signs(names)}`],
  [/^Left out of its version: (.+)$/s, names => t`Left out, not touched: ${signs(names)}`],
  [/^It is too long to show all of it: the middle is left out\.$/, () => t('It is too long to show all of it: the middle is left out.')],
  [/^It goes to (Telegram|Orbit)\.$/, where => t`It goes to ${where}.`],
  [/^It goes to (@[\w.-]+), an agent of somebody else\.$/, who => t`It goes to ${who}, an agent of somebody else.`],
  [/^Its chat has read words from (.+)\.$/, who => t`Its chat has read words from ${who}.`],
  [/^Say yes only if this is what you want\.$/, () => t('Say yes only if this is what you want.')],
  [/^It is off until you allow it\.$/, () => t('It is off until you allow it.')],
  [/^New words in a tool are new orders to your agents\.$/, () => t('New words from an app can be new orders to your agents.')],
  [/^If you skip it, your agent no longer asks before it sends or changes something after reading (.+)\.$/, app => t`If you skip it, your agents no longer ask before they send or change something after reading ${app}.`],
];
export function lineWords(line: string) {
  for (const [shape, say] of LINES) { const found = shape.exec(line); if (found) return say(...found.slice(1)); }
  return line;
}

const MARKED: Record<string, (agent: string) => string> = {
  send: agent => t`May ${agent} send something out?`, publish: agent => t`May ${agent} publish or push?`, delete: agent => t`May ${agent} stop or delete something?`,
  settings: agent => t`May ${agent} change a setting?`, memory: agent => t`May ${agent} write to its memory or rules?`, schedule: agent => t`May ${agent} set something for later?`,
  web: agent => t`May ${agent} open a web address?`, command: agent => t`May ${agent} run a command?`, file: agent => t`May ${agent} change a file that gives orders or runs by itself?`, tool: agent => t`May ${agent} use a connected app?`,
};
const FOUND: Record<string, () => string> = { hidden: () => t('Hidden characters'), secret: () => t('A secret of yours'), key: () => t('Something like a key'), path: () => t('A path on this computer'), embed: () => t('A picture or page from the web'), link: () => t('A link') };

// What to look at again: just the kind, or in a sentence of its own.
const foundIn = (line: string) => FOUND[/^Look again: it may hold an? (\w+)\.$/.exec(line)?.[1] || line]?.();

/** One question in words. said: the words of somebody else, always shown in quotes and never changed. again: what to look at before a yes. work: the agent changed files. by: whose words they are, when they are not the other AI's. safe: a no is the careful answer, so it is the one that stands out. */
export type AskWords = { title: string; said: string; lines: string[]; details: string[]; yes: string; no: string; yesNote: string; noNote: string; again?: string[]; links?: string[]; work?: boolean; by?: string; safe?: boolean };
export function askWords(ask: OutsideAsk): AskWords {
  const facts = ask.facts || [], who = ask.from?.name || t('Another AI'), rest = ask.details || [];
  // By its place in the question, never by what it says: somebody else's words must not pass for ours.
  const own = (from: number) => facts.slice(from).map(lineWords);
  const plain = { said: '', lines: own(0), details: rest, yes: t('Yes'), no: t('No'), yesNote: '', noNote: t('Nothing changes') };
  if (!facts.length) return { ...plain, title: t('Something waits for you') };
  if (ask.action === 'task.start') {
    const agent = / asks (.+) to do something\.$/.exec(facts[0])?.[1] || t('Your agent');
    return { ...plain, title: t`${who} has a task for ${agent}`, said: facts[1] || '', lines: own(2), yes: t('Yes, start'), yesNote: t('You look at the result before it goes in'), noNote: t`Nothing starts. ${who} is told.` };
  }
  if (ask.action === 'task.take-in') {
    const did = /^Take in what (.+) did for .+\?$/.exec(facts[0])?.[1], count = /^(\d+) files? changes?\./.exec(facts[1] || '')?.[1];
    if (did) return { ...plain, title: t`Take in what ${did} did for ${who}?`, lines: [...(count ? [count === '1' ? t('1 file changes.') : t`${count} files change.`] : []), ...own(2)], details: rest.map(lineWords), yes: t('Take it in'), no: t('Throw it away'), yesNote: t('It goes into your project'), noNote: t('Your project stays as it is'), work: true };
    const agent = /^(.+) asks you about the task of .+\.$/.exec(facts[0])?.[1] || t('Your agent');
    return { ...plain, title: t`${agent} has a question about the task of ${who}`, said: facts[1] || '', lines: [...own(2), t`To go on, let ${who} hand in the task again with your answer in it.`], details: rest.map(lineWords), yes: t('I have seen it'), yesNote: t('The task ends here') };
  }
  if (ask.action === 'answer.send') return { ...plain, title: t`Send this answer to ${who}?`, said: facts[1] || '', by: /^Send this answer of (.+) to .+\?$/.exec(facts[0])?.[1] || t('Your agent'), lines: own(2), details: [], again: rest.map(foundIn).filter(Boolean) as string[], links: rest.filter(line => /^https?:/i.test(line)), yes: t('Yes, send it'), yesNote: t('All of it leaves this computer'), noNote: t('Nothing is sent') };
  if (ask.action === 'connection.let-in') return { ...plain, title: t`${who} wants to come in`, lines: own(1), yes: t('Let it in'), yesNote: t('Then you get a code to type there'), noNote: t('Nobody comes in') };
  if (ask.action === 'tool.allow') return { ...plain, title: t`${who} changed something`, lines: own(1), yes: t('Allow it'), no: t('Keep it off'), yesNote: t`Your agents can use ${who} again`, noNote: t('Your agents go on without it'), safe: true };
  if (ask.action === 'tool.skip') return { ...plain, title: t`Other people can write in ${who}. Skip the question anyway?`, lines: own(2), yes: t`Skip for ${who}`, no: t('Keep asking'), yesNote: t('They no longer ask after reading there'), noNote: t('They ask before they send or change something'), safe: true };
  if (ask.action.startsWith('marked.')) {
    const called = /^(.+) wants to /.exec(facts[0])?.[1], agent = !called || called === 'Your agent' ? t('Your agent') : called, send = ask.action === 'marked.send';
    return { ...plain, title: MARKED[ask.action.slice(7)]?.(agent) || t`May ${agent} do this?`, said: send ? rest[0] || '' : '', details: send ? rest.slice(1) : rest, lines: own(1), yes: t('Yes, do it'), yesNote: t('Only this once'), noNote: t('It is not done') };
  }
  if (ask.action === 'door.open') return { ...plain, title: t`Open the door for ${who}?`, yes: t('Yes, open') };
  if (ask.action === 'door.longer') return { ...plain, title: t`10 more minutes for ${who}?`, yes: t('Yes, 10 more minutes') };
  if (ask.action === 'connection.more') return { ...plain, title: t`Let ${who} do this?`, yes: t('Yes, allow') };
  if (ask.action === 'connection.go-on') return { ...plain, title: t`Let ${who} go on?`, yes: t('Yes, go on') };
  if (ask.action === 'all.on') return { ...plain, title: t('Turn them all on again?'), yes: t('Turn on again') };
  if (ask.action === 'limits.raise') return { ...plain, title: t('Raise the limits?'), yes: t('Yes, raise') };
  return { ...plain, title: lineWords(facts[0]), lines: own(1) };
}

/** Why a call did not go through, or '' when it did. */
export function noWords(answer: Answer) {
  if (answer.refused) {
    const at = /^(Answer this in Rex Desk|Sign in) on (.+)$/.exec(answer.refused);
    return !at ? (answer.refused === 'Open the whole text first' ? t('Open the whole text first') : answer.refused) : at[1] === 'Sign in' ? t`Sign in on ${at[2]}` : t`Answer this in Rex Desk on ${at[2]}`;
  }
  if (answer.why === 'changed') { const files = answer.files || []; return t`Nothing went in, because these changed in your project meanwhile: ${files.length > 3 ? t`${files.slice(0, 3).join(', ')} and ${files.length - 3} more` : nameList(files)}.`; }
  if (answer.why === 'no_line') return t('Rex Desk could not reach our server, so nothing was opened. Try again in a moment.');
  return answer.why ? t('That did not work. Nothing changed. Try again.') : '';
}

export const appName = (app = '') => ({ claude: 'Claude', codex: 'Codex', 'claude-code': 'Claude Code', chatgpt: 'ChatGPT' } as Record<string, string>)[app] || t('Another app');
export const aiName = (ai = '') => ({ claude: 'Claude', codex: 'Codex', openrouter: 'OpenRouter', gemini: 'Gemini', antigravity: 'Gemini', local: t('Local AI') } as Record<string, string>)[ai] || ai;
