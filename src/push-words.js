// What a message of the person says about publishing: 'direct' (push it), 'pr' (open a pull request), 'no', or '' for a message about something else.
// The rule for a stop: a stop word counts when it opens or ends a sentence, or a part of one after a comma or "but", unless it is about something else
// ("Stop button is ugly", "no bugs found"). After it only a new order in the same message counts ("wait for CI, then push to main").
// A missed stop pushes against the person's word; a stop too many only makes the agent ask once more. So in doubt it is a stop.
const publishWords = /\b(pr|prs|pull request|push|publish)\b/i;
const publishNo = [
  /\b(don'?t|do not|dont|never|not|no need to|needn'?t|stop|hold off( on)?|wait (to|before|with)|cancel|shouldn'?t|should not|must not|mustn'?t|won'?t|will not|can'?t|cannot|avoid|refrain from)\b[^.!?\n]{0,30}\b(push|publish|pr|prs|pull request|merge)/i,
  /\b(no|not a|without a?)\s*(pr|pull request|push)\b[^.!?\n]{0,15}\b(yet|for now|now|today)\b/i,
  /\bthere('?s| is| are) no (pr|pull request)/i,
  /\b(no|nope|not)\s+(push|pushing|publish|publishing)\b/i,
];
const publishDirect = /\b(no (need (for |of )?)?(a )?pr|without (a )?(pr|pull request)|no pull request|push (it )?(straight|directly|direct)|direct push|push (it )?(in)?to (main|master|develop|release|global\/\S+))\b/i;

const END = "(?![\\p{L}\\p{M}\\p{N}'-])";
const STOP = "st+o+p+|cancel|abort|halt|pause|hold (?:on|off|up|it)|hang on|never ?mind|not (?:yet|now)";
const WAIT = 'wa+i+t+';
const partBreak = /[.!?។,;:\n…]+|\s[-–—]+\s|(?<![\p{L}\p{M}'-])(?:but|and|then|because|so)(?![\p{L}\p{M}'-])|ប៉ុន្តែ|하지만|그런데|근데/iu;
// Words before the one that matters: "ok, can you please ...", "@App ...".
const leadIn = new RegExp(`^(?:(?:ok(?:ay)?|oh|hey|hmm+|uh+|yo+|lol|bro|yes|yeah|yep|actually|sorry|please|pls|just|now|rex agent|go ahead|(?:can|could|would|will) you|you (?:should|must|need to|have to)|i want you to|we (?:should|need to)|let'?s|i said|@[\\p{L}\\p{N}_-]+)${END}\\s*|សូម\\s*)+`, 'iu');
const opens = {
  stop: new RegExp(`^(?:${STOP}|nope|nah)${END}`, 'iu'),
  wait: new RegExp(`^${WAIT}${END}`, 'iu'),
  // "No" and "don't" mostly begin a sentence about something else, so here what may follow is named instead.
  no: /^(?:no+)+(?=$|\s+(?:leave|keep|wait|stop|please|way|no|not|don'?t|i|you|it|it's|that|that's|this|the|thanks?|(?:more )?push\w*)(?![\p{L}\p{M}'-]))/iu,
  dont: /^(?:don'?t|do not)(?=$|\s+(?:do (?:it|that|this|anything)|go|start|send|ship|release|deploy|merge|continue|yet|now|please)(?![\p{L}\p{M}'-]))/iu,
  khmer: /^(?:ឈប់|បញ្ឈប់|រង់ចាំ|ចាំ(?!បាច់)|អត់ទេ|ទេ(?!ស)|មិនទាន់|នៅមិនទាន់|កុំ(?=$|\s|ទាន់|ធ្វើ|អី|សិន))/u,
  korean: /^(?:멈춰|멈추|그만|중지|중단|정지|보류|취소|스톱|스탑|잠깐|잠시만|기다려|기다리|안\s?돼|하지\s?마|아니(?!면)|아직(?!\p{L}))/u,
};
const about = /^\s*(?:(?:the|a|my|your)\s+)?(?:button|icon|sign|word|label|text|colou?r|key|link|symbol|light|screen|page|menu|state|time|asking|is|are|was|were|looks?|feels?|seems?|sounds?|works?|worked|does|did|should|could|would|has|had|버튼|아이콘|글자|글씨|단어|색|화면|표시|메뉴|기능)s?(?![a-z])/iu;
const ends = [
  { word: new RegExp(`(?<![\\p{L}\\p{M}\\p{N}'-])(?:${STOP}|${WAIT}|(?<=said )no+)(?:\\s+(?:it|that|this|now|right|pls|please|here|there|everything|all|for|an?|sec|second|moment|minute|bit|first|bro|man|ok))*$`, 'iu'),
    not: /(?:^|\s)(?:can'?t|cannot|don'?t|do not|never|won'?t|didn'?t|doesn'?t|not|no need to|without|the|an?|bus|i|we|press|pressed|click|clicked|hit|says?)(?:\s+(?:even|ever|really|just))?\s*$|^(?:why (?!don'?t)|where|how (?!about)|did|does)/iu },
  { word: /(?:ឈប់|បញ្ឈប់|រង់ចាំ)(?:សិន|ទៅ|ភ្លាម|បន្តិច|អី|\s)*$/u, not: /(?:កុំ|មិន|អត់|ប៊ូតុង)\s*$/u },
  { word: /(?:멈춰|멈추|그만|중지|중단|정지|취소|스톱|스탑|기다려|잠깐만?|하지\s?마)(?:해|줘|요|세요|하세요|주세요|해줘|해요|해주세요)*$/u, not: /(?:안|버튼)\s*$/u },
];
const keepGoing = /(?:멈추|중단하|중지하|취소하|기다리|그만하)지\s?마/u;
const praise = /^(?:(?:oh|wow|ok|yes)\s+)*(?:i (?:really )?(?:love|like)|(?:(?:it|this|that)(?:'s| is| looks)|looks)? ?(?:so |really |very )?(?:good|great|nice|perfect|beautiful|amazing|cool|awesome|wow))(?![\p{L}'-])/iu;
const order = /^(?:push|publish|merge|(?:open|create|make|send|raise|submit)(?![\p{L}'-]).*(?<![\p{L}'-])(?:pr|pull request))(?![\p{L}'-])(?!.*(?<![\p{L}'-])(?:later|tomorrow|yet|myself)(?![\p{L}'-]))/iu;

// "Push to main but wait for CI" names what the agent waits for by itself, so it is part of the order. As soon as the person is in it ("and my OK", "ask me first") it is a stop.
const condition = new RegExp(`^${WAIT}\\s+(?:for|until|till|on)\\s+(?:(?:the|all|a|your|our|its|it|it's|is|everything|full|whole|code|github)\\s+)*(?:ci|tests?|test runs?|checks?|builds?|green|reviewers?)(?:'s)?${END}`, 'iu');
const person = /(?<![\p{L}'-])(?:i|me|my|mine|we|us)(?![\p{L}-])/iu;
const report = /(?<![\p{L}'-])(?:(?:(?:tell|ping|message) me|let me know)(?!.*(?:before|first))|(?:don'?t|do not|no need to) (?:wait for|ask) me)(?![\p{L}'-])/giu;
const isOrder = part => order.test(part) && !about.test(part.replace(/^\S+/, ''));
const isCondition = (part, index, parts, deploys) => condition.test(part) && parts.some((other, at) => deploys[at] || (isOrder(other) && !/(?:failed|fails|was|broke|went)(?!\p{L})/iu.test(other)))
  && !parts.slice(index).some(next => person.test(next.replace(report, '')));

// "Deploy", "ship it", "put it live": an order only where the caller says the project goes out by direct pushes. These words are also nouns and stand in reports ("the release notes", "deploy failed"),
// so the whole part has to read as an order; anything else is no order, and the agent asks.
const THINGS = "(?:it|this|that|them|these|those|(?:(?:all|everything)(?:\\s+of (?:it|them|this))?)|(?:all\\s+)?(?:the|our|my|these|those)(?:\\s+(?:new|whole|latest|last|next|current|finished))*\\s+(?:apps?|site|website|page|web|desktop|server|api|version|updates?|fix|fixes|changes?|features?|build|work|rest|stuff|code|release|commits?|branch|project)|(?:the\\s+)?(?:version\\s+)?v?\\d[\\d·]*)";
const WHEN = "(?:when|once|if|after|as soon as)\\s+(?:(?!(?:i|me|my|not)\\s)[\\p{L}']+\\s+){0,6}?(?:done|finish(?:ed|es)?|ready|green|pass(?:ed|es)?|completed?|good|ok(?:ay)?|works?|working|merged|ci|tests?|checks?|builds?|review(?:ed|ers?)?)";
const MORE = `(?:now|today|please|pls|plz|asap|again|right away|right now|immediately|at once|bro|man|dude|ok(?:ay)?|already|live|straight|directly|out|too|also|as well|thanks|thank you|thx|u|you|lol|@\\S+|without asking(?: me)?|(?:to|for|on)\\s+(?:the\\s+)?(?:master|main|production|prod|live|everyone|all|users|customers|server|web|website|real)|${WHEN})`;
const ALL_WE_DID = "(?:all|everything|what)\\s+(?:that\\s+)?(?:we|you|u|i)\\s+(?!.*(?<![\\p{L}'-])(?:is|was|are|were|not|failed|broken?|except|before|first|later|tomorrow|tonight|yet|myself)(?![\\p{L}'-])).*";
const deployOrder = new RegExp(`^(?:(?:nice|good|great|perfect|cool|awesome|super|lgtm|done|all good|looks good)\\s+)*(?:${WHEN}\\s+)?(?:(?:please|pls|plz|just|now|also)\\s+)*`
  + "(?:(?:i|we)\\s+(?:need|want|would like)\\s+(?:(?:you|u|it|this|that|all|everything)\\s+)?(?:to\\s+)?(?:(?:a|the)\\s+)?|need\\s+(?:(?:to|a)\\s+)?|(?:(?:you|u)\\s+(?:can|may|must|should|have to|need to)|(?:can|could)\\s+(?:you|u)|time to|lets|go|(?:do|make|run|start)\\s+(?:a|the)(?:\\s+new)?)\\s+(?:(?:now|please|pls|just)\\s+)*)?"
  + `(?:(?:(?:re-?)?deploy|ship|release)(?:\\s+(?:${ALL_WE_DID}|${THINGS}(?!\\S)))?|(?:put|make)\\s+${THINGS}\\s+live|go live)(?:\\s+${MORE})*$`, 'iu');
const deployNo = new RegExp(`^(?!(?:why|how|if|when)\\s)(?:(?:.*\\s)?(?:don'?t|do not|shouldn'?t|should not|must not|mustn'?t|never|stop)\\s+(?:(?!(?:forget|wait|worry|stop|ask)\\s)\\S+\\s+){0,2}|(?:no|not|no more|no need to|avoid|hold off(?: on)?)\\s+(?:(?:the|a|to)\\s+)?)(?:deploy|deploying|ship|shipping|release|releasing|go(?:ing)? live|(?:put|make) (?:it|this|that) live)(?=$|\\s+(?:yet|now|today|tonight|it|this|that|them|any\\w*|every\\w*|all|please|pls|until|before|without|for|to|the)${END})`, 'iu');
// "Show me first, then deploy", "deploy when I say so": his turn comes before it.
const hisTurn = /(?<![\p{L}'-])(?:(?:ask|show) me|let me(?! know)|(?:before|until|till|when|once|after|if) i|(?:me|i)(?![\p{L}'-]).*(?:first|before))(?![\p{L}-])/iu;

function isStop(part, later) {
  if (keepGoing.test(part)) return false;
  for (const [kind, pattern] of Object.entries(opens)) {
    const found = pattern.exec(part); if (!found || about.test(part.slice(found[0].length))) continue;
    // "Wait, I love it" is joy, not a stop.
    if (kind === 'wait' && later.length && later.every(next => praise.test(next))) continue;
    return true;
  }
  return ends.some(({ word, not }) => { const found = word.exec(part); return found && found.index > 0 && !not.test(part.slice(0, found.index)); });
}
// 'no' for a stop, the new order when one follows it in the same message, '' without a stop.
function afterStop(said, deploy) {
  const parts = [], questions = [];
  for (const sentence of said.replace(/(\d)\.(?=\d)/g, '$1·').split(/(?<=[.!?\n])/)) for (const piece of sentence.split(partBreak)) {
    const part = piece.replace(/^[^\p{L}\p{N}@]+|[^\p{L}\p{M}\p{N}]+$/gu, '').replace(leadIn, ''); if (part) { parts.push(part); questions.push(sentence.endsWith('?')); }
  }
  const waits = !deploy || parts.some(part => hisTurn.test(part.replace(report, ''))), deploys = parts.map((part, index) => !waits && !questions[index] && deployOrder.test(part));
  let result = '', held = false;
  parts.forEach((part, index) => {
    if (isCondition(part, index, parts, deploys)) return;
    if (isStop(part, parts.slice(index + 1)) || (deploy && !questions[index] && deployNo.test(part))) { result = 'no'; held ||= /^wa+i+t+\s.*(?<![\p{L}'-])(?:i|me|my|we|us)(?![\p{L}-])/iu.test(part); } // "wait until I say so, then push": it is still the person's word that counts
    else if (!held && deploys[index]) result = 'direct';
    else if (result && !held && isOrder(part)) result = publishDirect.test(part) ? 'direct' : 'pr';
  });
  return result;
}
// deploy: true when "deploy", "ship it" and the like count as an order for a direct push in this project.
export function publishIntent(text, { deploy = false } = {}) {
  const said = String(text || '').replace(/[\u2018\u2019]/g, "'"), publishing = publishWords.test(said);
  if (publishing && publishNo.some(pattern => pattern.test(said))) return 'no';
  const result = afterStop(said, deploy);
  if (result === 'direct' && publishing && /\b(?:pr|prs|pull request)\b/i.test(said) && !publishDirect.test(said)) return 'pr'; // "open the PR and deploy"
  return result || (!publishing ? '' : publishDirect.test(said) ? 'direct' : 'pr');
}
