// What a message of the person says about publishing: 'direct' (push it), 'pr' (open a pull request), 'no', or '' for a message about something else.
// The rule for a stop: a stop word counts when it opens or ends a sentence, or a part of one after a comma or "but", unless it is about something else
// ("Stop button is ugly", "no bugs found"). After it only a new order in the same message counts ("wait for CI, then push to main").
// "Push to main" is an order when what follows it is known too: the list is MAIN_TAIL.
// A missed stop pushes against the person's word; a stop too many only makes the agent ask once more. So in doubt it is a stop.
const publishWords = /\b(pr|prs|pull request|push|publish)\b/i;
const publishNo = [
  /\b(don'?t|do not|dont|dnt|never|not|no need to|needn'?t|stop|hold off( on)?|wait (to|before|with)|cancel|shouldn'?t|should not|must not|mustn'?t|won'?t|will not|can'?t|cannot|avoid|refrain from)\b[^.!?\n]{0,30}\b(push|publish|pr|prs|pull request|merge)/i,
  /\b(no|not a|without a?)\s*(pr|pull request|push)\b[^.!?\n]{0,15}\b(yet|for now|now|today)\b/i,
  /\bthere('?s| is| are) no (pr|pull request)/i,
  /\b(no|nope|not|no longer)\s+(push|pushing|publish|publishing)\b/i,
  /\b(nobody|no[ -]?one|none of \w+)\s+(should|shall|may|can|must|gets? to|is allowed to|are allowed to|needs? to)\b[^.!?\n]{0,30}\b(push|publish|merge)/i,
  /\b(disable|block|forbid|prevent|turn off|switch off|freeze|skip|postpone|delay|undo|revert|roll back)\s+((the|that|this|any|all|every|last|my|your)\s+)*push(es|ing)?\b(?! (button|icon|text|word|label|rule|step|code|test|message|note|page|script|notification)s?\b)/i,
  /\btoo (early|soon) (to|for)\b[^.!?\n]{0,30}\b(push|publish|merge)/i,
];
const mainNo = /^(?:(?:please|just) )*(?:(?:don'?t|do not|never) (?:touch|change|use|update|break) (?:the )?(?:main|master)|(?:leave|keep) (?:the )?(?:main|master)(?: branch)?(?: alone| as (?:it )?is| like (?:it is|that)| clean)|hands off (?:the )?(?:main|master))(?: branch)?(?: yet| now| please| for now)*$/iu;
const publishDirect = /\b(no (need (for |of )?)?(a )?pr|without (a )?(pr|pull request)|no pull request|push (it )?(straight|directly|direct)|direct push|push (it )?(in)?to (main|master|develop|release(?! (?:notes?|pages?)\b)|global\/\S+))\b/i;

const END = "(?![\\p{L}\\p{M}\\p{N}'-])";
const STOP = "st+o+p+|stpo|sotp|cancel|abort|halt|pause|hold (?:on|off|up|it|(?:the|that|this) (?:deploy|push|release|pr))|hang on|never ?mind|nvm|not (?:yet|now|today|so fast)|(?:i )?changed my mind";
const WAIT = '(?:wa+i+t+|wiat)';
// Words that call it off only when they are all that is said.
const wholeStop = /^(?:(?:(?:put|keep) (?:it|this|that|everything) )?on hold|hold|leave it|do nothing|keep it local|i take it back|(?:(?:can|could|should) )?we wait|(?:give me|gimme) a (?:sec|second|minute|moment)|(?:forget (?:about )?|skip |postpone |delay |drop )(?:it|this|that|the (?:push|deploy|release|pr))|take it back|(?:better|rather|maybe) not|(?:stay|keep it) (?:local|on this computer)|i (?:don'?t|do not) want (?:it|this|that)(?: live)?|i did(?:n'?t| not) say that)(?: please| for now| now| yet)?$/iu;
const notThere = /^(?:please )?not (?:in)?(?:to|on) (?:the )?(?:main|master)(?: branch)?(?: yet| now| please)*$/iu;
const notReady = /(?<![\p{L}'-])(?:(?:not|isn'?t|aren'?t) (?:(?:really|quite|all|yet) )?(?:ready|done|finished)|too (?:early|soon))(?: yet| now| enough| for (?:it|this|that|main|now))*$/iu;
const notReadyAsked = /^(?:why|where|how|if|when|is|isn'?t|are|was|does|did)(?![\p{L}'-])|(?<![\p{L}'-])(?:says?|said|show(?:s|ing)?)\s*$/iu;
const laterStop = /^(?:(?:(?:(?:let'?s |we )?do it|maybe|a bit|not now|please) )*(?:later|tomorrow|next week|another (?:day|time))(?: please)?|(?:나중에|내일|다음에)(?:요|\s?(?:하자|해요?|해\s?줘|할게요?|합시다|push\s?해\s?줘))?|(?:ចាំ\s?)?(?:ស្អែក|ពេលក្រោយ|លើកក្រោយ|ថ្ងៃក្រោយ|បន្តិចទៀត)(?:ទៀត|សិន|ចុះ|វិញ|\s)*)$/iu;
// "Wait 10 minutes, then push": nobody can say that the time is over but the person.
const timedWait = /^wa+i+t+ (?:(?:for|another|about) )*(?:\d+|a few|a couple of|half an|an) ?(?:more )?(?:min(?:ute)?s?|hours?|hrs?|h|days?)(?![\p{L}'-])/iu;
const partBreak = /[.!?។,;:\n…]+|\s[-–—]+\s|(?<![\p{L}\p{M}'-])(?:but|and|then|because|so(?! fast))(?![\p{L}\p{M}'-])|ប៉ុន្តែ|하지만|그런데|근데/iu;
// Words before the one that matters: "ok, can you please ...", "@App ...".
const leadIn = new RegExp(`^(?:(?:ok(?:ay)?|oh|hey|hmm+|uh+|yo+|lol|bro|yes|yeah|yep|actually|sorry|please|pls|just|now|rex agent|go ahead|(?:can|could|would|will) you|you (?:should|must|need to|have to)|i want you to|we (?:should|need to)|let'?s|i said|@[\\p{L}\\p{N}_-]+)${END}\\s*|សូម\\s*)+`, 'iu');
const opens = {
  stop: new RegExp(`^(?:${STOP}|nope|nah)${END}`, 'iu'),
  wait: new RegExp(`^${WAIT}${END}`, 'iu'),
  // "No" and "don't" mostly begin a sentence about something else, so here what may follow is named instead.
  no: /^(?:no+)+(?=$|\s+(?:leave|keep|wait|stop|please|way|no|not|don'?t|i|you|it|it's|that|that's|this|the|thanks?|(?:more )?push\w*)(?![\p{L}\p{M}'-]))/iu,
  dont: /^(?:don'?t|do not)(?=$|\s+(?:do (?:it|that|this|anything)|go|start|send|ship|release|deploy|merge|continue|yet|now|please)(?![\p{L}\p{M}'-]))/iu,
  khmer: /^(?:ឈប់|បញ្ឈប់|រង់ចាំ|ចាំ(?!បាច់)|អត់ទេ|អត់$|ទេ(?!ស)|មិនទាន់|នៅមិនទាន់|មិនមែនឥឡូវ|បោះបង់|កុំ(?=$|\s|ទាន់|ធ្វើ|អី|សិន))/u,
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
const report = /(?<![\p{L}'-])(?:(?:(?:tell|ping|message) me|let me know)(?!.*(?:before|first))|(?:don'?t|do not|no need to|no need for|without) (?:(?:wait(?:ing)? for|ask(?:ing)?|show(?:ing)?) )?(?:me|my \p{L}+)(?: first| again)?)(?![\p{L}'-])/giu;
const isOrder = part => order.test(part) && !about.test(part.replace(/^\S+/, ''));

// What the agent may wait for by itself: machines, and the work being done. Anybody or anything else that is waited for makes it no order.
const MACHINE = "(?:(?:the|all|a|your|our|its|full|whole|code|github)\\s+)*(?:ci|tests?|test runs?|checks?|builds?|pipeline|reviews?|reviewers?)(?:'s ok)?";
const STATE = '(?:done|finish(?:ed|es)?|ready|green|good|ok(?:ay)?|pass(?:ed|es)?|completed?|works?|working|merged)';
const WORK = `(?:(?:(?:${MACHINE}|(?:it|all|everything|that|this)(?:\\s+(?:all|of it|of them))?)(?:'s|\\s+(?:is|are|has|have))?\\s+)?(?:(?:all|fully|really)\\s+)*${STATE}|${MACHINE})`;
const WHEN = `(?:when|once|if|after|as soon as)\\s+${WORK}`;
const WAITS = `wait\\s+(?:(?:for|until|till|on)\\s+)?${WORK}`;
const workWait = new RegExp(`^${WAITS}(?:\\s+first)?$`, 'iu');

// His own turn comes before the push: he is asked, he looks, or he says when. "So I can check it", "before I go to bed" and "let me know" are not that.
const LOOK = '(?:check|look|see|test|try|read|review|verify)';
const hisTurn = [
  /(?<![\p{L}'-])ask me(?![\p{L}'-])/iu,
  /(?<![\p{L}'-])(?:show|tell|ping|message|call|text|send) me(?![\p{L}'-])[^.!?\n]{0,40}(?<![\p{L}'-])(?:first|before(?! i (?:go|leave|sleep)))(?![\p{L}'-])/iu,
  /(?<![\p{L}'-])before[^.!?\n]{0,40}(?<![\p{L}'-])(?:show|tell|ping|message|call) me(?![\p{L}'-])/iu,
  new RegExp(`(?<![\\p{L}'-])let me\\s+(?:(?:first|just|quickly)\\s+)*${LOOK}${END}`, 'iu'),
  new RegExp(`(?<![\\p{L}'-])(?:i|i'll|i'd)\\s+(?:(?!already|just)[\\p{L}']+\\s+){0,4}${LOOK}(?:\\s+[\\p{L}']+){0,3}\\s+first${END}`, 'iu'),
  new RegExp(`(?<![\\p{L}'-])(?:when|until|till|once|after|if)\\s+(?:i'?m|i am|(?:i|i've|i have)\\s+(?:(?:have|had|also|really|say|did)\\s+)?(?:say|says|approved?|agreed?|confirm(?:ed)?|like|${LOOK}(?:ed)?|looked|tried|seen|saw))${END}`, 'iu'),
  new RegExp(`(?<![\\p{L}'-])(?:i will|i'll) ${LOOK}[^.!?\\n]{0,30}(?<![\\p{L}'-])then[^.!?\\n]{0,20}(?:push|publish|deploy|ship|release)${END}`, 'iu'),
  /(?<![\p{L}'-])(?<!(?:have|got|has|given|with) )my (?:ok|okay|yes|approval|permission|review|go|word|sign|confirmation)(?![\p{L}'-])/iu,
  /(?<![\p{L}'-])with my (?:ok|okay|yes|approval|permission|sign|confirmation)(?![\p{L}'-])/iu,
  /(?<![\p{L}'-])first,? (?:show|tell|ask|ping|message) me(?![\p{L}'-])/iu,
  /(?<![\p{L}'-])(?:i'll|i will) (?:tell (?:you|u)|say|let (?:you|u) know) when(?![\p{L}'-])|(?<![\p{L}'-])i (?:say|decide) when\s*[.!]*$/iu,
  /내가\s?(?:먼저\s?|직접\s?)*(?:볼게|보고|본\s|(?:확인|테스트|검토)(?!했))/u, /ខ្ញុំ[^.!?\n]{0,12}(?:មើល|ពិនិត្យ|សាក|តេស្ត|ឆែក)[^.!?\n]{0,12}(?:សិន|មុន)/u,
];
// The same words in plain talk about the work: "my review of the page is good", "when I see the page it is slow". Only these two whole sentences; anything else keeps the push waiting.
const workTalk = [
  /^my (?:review|approval)(?: of (?:the |this |that )?[\p{L}\p{N} -]{1,30})? (?:is|was) (?:very |all )?(?:good|great|fine|ok(?:ay)?|positive)[.!\s]*$/iu,
  /^(?:when|if|after|once) i (?:see|look at|check|test|try|read|open) (?:the |this |that )[\p{L}\p{N} -]{1,30}?,? (?:it|this|that) (?:is|was|looks|feels) (?:too |very |so |still |really )*(?:slow|broken|wrong|empty|ugly|blank|white|black|small|big|bad|stuck|old)[.!\s]*$/iu,
];
const lead = "^(?:(?:and|so|but|ok|okay|hey|now|then|also|oh|bro|rex|@\\S+)[\\s,]+)*";
const asksAbout = new RegExp(`${lead}(?:did|didn'?t|does|doesn'?t|do (?:i|we|you|u|they)|is|isn'?t|are|was|were|am|has|have (?:i|we|you|u|they)|should|shall|can|could|can'?t|would|will|why|how|what|who|where|which|when (?:can|will|do|did|does|is|are|should|would))${END}`, 'iu');
const polite = new RegExp(`${lead}(?:please\\s+)?(?:can|could|would|will) (?:you|u)${END}`, 'iu');
const isQuestion = sentence => !polite.test(sentence) && (/\?\s*$/.test(sentence) || asksAbout.test(sentence) || /(?<![\p{L}'-])or (?:not|no)\s*$/iu.test(sentence));
// "Cant it push today?" says "can't" and is no stop.
const plainQuestion = new RegExp(`${lead}(?:can'?t|why|did|didn'?t|is|isn'?t|has|hasn'?t)${END}`, 'iu');

const DAY = "(?:later|tomorrow|next (?:week|month|time|year)|on (?:mon|tues|wednes|thurs|fri|satur|sun)day|at \\d{1,2}(?:[:.·]\\d\\d)?\\s?(?:am|pm|o'?clock)?|in (?:\\d+|an?|a few) (?:minutes?|hours?|days?|weeks?))";
const PUSHING = '(?:push|publish|(?:re-?)?deploy|(?:ship|release) (?:it|this|that|them|all|everything)|(?:put|make) (?:it|this|that|everything) live|go live)';
const has = (words, flags = 'iu') => new RegExp(`(?<![\\p{L}\\p{M}\\p{N}'-])${words}${END}`, flags);
const pushing = has(PUSHING), otherDay = has(DAY), startsLater = new RegExp(`^${DAY}${END}`, 'iu');
const hisOwn = has(`(?:i will|i'll|i'm going to|i am going to|let me)\\s+(?:[\\p{L}']+\\s+)?${PUSHING}`);
// A wait for something that is not on the list: "you" is the agent and its own work.
const otherWait = has(`(?<!at )(?:when|once|after|if|as soon as|unless)\\s+(?!(?:${WORK}|you|u|it|that|this|all|everything|more|again|please|i (?:told|said|asked)|(?:fix|finish|merg|test|commit|build)\\p{L}*)${END})\\S+`);
// Somebody else's words, somebody else who pushes, or a sentence about the push.
const told = /(?<![\p{L}'-])(?<!(?:^|[^\p{L}])i (?:already |just )?)(?:said|says|wrote|writes|wants|asked|told|(?:docs?|rules?|they|people) (?:say|want|ask))(?![\p{L}'-])/iu;
const elsewhere = has("(?:(?:i|we|he|she|they|you already) (?:(?:will|can|want to|have to|need to|usually|always|already) )?push|there (?:is|was|were|are)|(?:when|once|if|after|before|until) (?:you|u) push|(?:push|pr|pull request)(?: (?:it|to|into|main|master|directly|straight)){0,3} (?:is|was|needs?|came|failed|fails|works?|worked|broke|went|means?|button|rule|last time|release (?:notes?|pages?)))");

// "Deploy", "ship it", "put it live": an order only where the caller says the project goes out by direct pushes.
// These words are also nouns and stand in reports, plans and other people's sentences. So the lists below name everything that MAY stand around them, and a sentence with anything else in it is no order: the agent asks once.
// To allow a new phrase, add it to the list it belongs to and a line to the table in test/publish-consent.test.js.
const phrases = list => list.map(words => new RegExp(`${words}(?=\\s|$)`, 'iuy'));
const ITEM = '(?:it|this|that|them|these|those)', NEXT = '(?=\\s+(?:,|and|then|now|please|if|when|once|so|just|i|you|u)(?:\\s|$))', PART_END = '(?=\\s+(?:,|and|then)(?:\\s|$)|\\s*$)';
const quiet = ["(?:no need to|don'?t|do not|stop|without) (?:ask|asking|wait|waiting)(?: for)?(?: me)?(?: again| anymore| first)?", 'nothing else', 'no more (?:changes|questions)', 'no problem', 'no rush'];
const noPr = ['(?:with )?no (?:pr|pull request)(?: needed)?', 'without (?:a )?(?:pr|pull request)'];
const small = [',', 'and', 'then', 'now', 'please', 'pls', 'plz', 'also', 'thanks', 'thank you', 'thx', 'bro', 'rex(?: agent)?', '@\\S+'];
// "Deploy looks good" is a report, "deploy, looks good" an order: after the order these need a comma.
const fine = ['ok(?:ay)?', 'looks (?:good|great|nice|fine|perfect)(?: to me)?', '(?:it|this|that|all|everything) works', "(?:it|this|that|all|everything)(?:'s| is| looks)? (?:all )?(?:good|great|nice|fine|ok(?:ay)?|perfect|ready|done|finished|green)", 'i (?:already |just )?(?:tested|checked|approved?)(?: (?:it|this|that|them|all|everything))?(?: already)?(?: first)?'];
const FRONT = phrases([...small, ...fine, ...quiet, ...noPr,
  'yes', 'yeah', 'yep', 'yup', 'sure', 'alright', 'all right', 'approved', 'go ahead', 'actually', 'hey', 'oh', 'so', 'just', 'lgtm', 'no(?=\\s+,)', 'សូម', '지금', '바로', '이제', '네',
  `(?:good|great|nice|cool|perfect|awesome|super|fine|done|right|good job|good work|well done|nice work)${NEXT}`,
  "i (?:said|told you|told u|asked you|asked u|want you|want u|need you|need u)(?: to)?", '(?:you|u) (?:can|may|must|should|have to|need to)', "let'?s",
  `(?:fix|finish|finsh|test|check|commit|merge|push|update|review) (?:${ITEM}|all|everything)(?: up| all)?`, `(?:fix|finish|finsh|test|commit|merge|push)${PART_END}`,
  `(?:fix|finish|finsh|update|change) the (?:(?!deploy|release|ship|push|build|test|who|that|which|first|before|instead)\\p{L}+ ?){1,2}(?<! )${PART_END}`,
  WHEN, WAITS]);
const DID = "(?:we|you|u|i)(?:'ve| have)?(?: just| all)? (?:did|made|built|finished|fixed|changed|done)";
const THING = `(?:${ITEM}(?: all)?|(?:the|your|our|my|all|these|those)(?: the| your| our)?(?: (?:new|latest|whole|finished|current))* (?:app|site|website|version|updates?|fix|fixes|changes?|features?|work|code|rest|commits?)|(?:all|everything)(?: of ${ITEM})?(?: ${DID})?|what ${DID}|(?:the )?latest|(?:the )?(?:new )?(?:version )?v?\\d[\\d·]*)`;
const CORE = phrases([`(?:re-?)?deploy(?: ${THING})?`, `(?:ship|release) ${THING}`, '(?:ship|release)(?= (?:now|today))', `(?:put|make|get|bring|take) (?:${ITEM}|all|everything|all of ${ITEM}) live`, 'go live',
  `push (?:(?:${ITEM}|all|everything) )?(?:live|to prod(?:uction)?)`, `i (?:need|want) (?:${ITEM}|all|everything) (?:deployed|released|shipped|live)`, 'i need (?:a )?deploy', 'do (?:a|the) deploy',
  '(?:deploy|배포|출시) ?(?:해 ?주세요|해 ?줘|해요|하세요|해)']);
const TAIL = phrases([...small, ...[...fine, 'good job', 'nice work'].map(words => `(?<=, )${words}`), '(?<=(?:it|this|now|please) )ok(?:ay)?', ...quiet, ...noPr,
  'today', 'asap', 'as (?:fast|soon) as (?:possible|you can)', 'again', 'right away', 'right now', 'immediately', 'at once', '(?<=(?:it|this|all|everything) )live', 'straight', 'directly', 'too', 'as well', 'lol', 'for me', '(?:to|on) (?:the )?(?:master|main|production|prod|live)', '(?:to|for) (?:everyone|all)', 'push(?: it)?',
  WHEN, `(?:but )?(?:please )?${WAITS}`, `but (?:only )?${WHEN}`,
  "(?:tell|ping|message|let) me(?: know)?(?: (?:when|if|once) (?:it|all|everything)(?:'s| is)? (?:done|out|live|ready|finished|online|deployed))?", '(?:show|send|give) me(?: the (?:link|url|page|site|result))?', `so (?:i|we) can (?:check|test|see|try|use)(?: ${ITEM})?(?: live)?`,
  "(?:i will|i'll) (?:check|test|look)(?: it)? (?:after|later|then)", 'i want to see it live', '(?:before )?i (?:go ?to (?:bed|sleep)|go home|leave|sleep)',
  'ឥឡូវ(?:នេះ)?', 'ភ្លាមៗ?', 'ទៅ', 'មក', '지금', '바로']);
// Walks over the words phrase by phrase, so a long message costs no more than its length.
function walk(words, starts, list) {
  const reached = new Set(starts), todo = [...starts];
  while (todo.length) {
    const from = todo.pop();
    for (const phrase of list) { phrase.lastIndex = from; const found = phrase.exec(words); if (!found) continue; const to = from + found[0].length + (words[from + found[0].length] === ' ' ? 1 : 0); if (!reached.has(to)) { reached.add(to); todo.push(to); } }
  }
  return reached;
}
// What may follow "push to main": the same list, what else people ask for in that breath, and which part it is about. Anything unknown is no order, so the agent asks once.
const NOUN = '(?:the|this|that|your|our) (?:(?!(?:first|before|later|tomorrow|tonight|when|if|after|until|once|main|master|not|but|only|unless|and|then)(?:\\s|$))[\\p{L}\\p{N}_-]+ ?){1,2}(?<! )(?=\\s+(?:,|and|then|but)(?:\\s|$)|\\s*$)';
const MAIN_TAIL = [...TAIL, ...CORE, ...phrases(['yes', 'yeah', 'yep', 'ok(?:ay)?(?=\\s+(?:,|and|then))', 'go', 'do it', 'tonight', 'once (?:again|more)', 'and the rest later', '(?<=, )the rest later', '(?:only|but) ' + WHEN,
  '(?:push|merge) (?:(?:it|all|everything) )?(?:in)?to (?:the )?(?:main|master)', '(?:ship|release|deploy) (?:the )?(?:new )?(?:version )?v?\\d[\\d·]*',
  '(?:when|once|after|as soon as|if) (?:you|u) (?:(?:are|have) )?(?:done|finish(?:ed)?|ready|think|want|can|like)(?: (?:it|everything|so))?', '(?:when|once|after) (?:you|u) (?:have )?(?:fix|finish|merge|test|commit)(?:ed)? (?:it|all|everything|' + NOUN + ')', 'after (?:fixing|finishing|merging|testing|committing) (?:it|all|everything|' + NOUN + ')',
  '(?<=then )i (?:will |can )?(?:check|test|look)(?: at)?(?: it)?', 'without my (?:ok|okay|yes|approval)', 'no need for my (?:ok|okay|yes|approval)', "(?:but )?(?:don'?t|do not) (?:touch|change|break) " + NOUN,
  '(?:but )?(?:please )?' + WAITS + ' to (?:finish|pass|end|be (?:done|green|ready))', '(?<=and )(?:for )?' + MACHINE, '(?<=test )runs?', '(?:like|as) (?:last time|before|always|usual|(?:you|i) said)',
  '(?:check|test|verify|close|update) (?:it|all|everything|' + NOUN + ')', '(?:(?:for|of|in|with|both) )*(?:the )?(?:app|server|site|website|api|repo|project|rex[- ]desk\\S*)',
  '해 ?주세요|해 ?줘|해요|하세요|해', '(?:ហើយ ?)?ប្រាប់ខ្ញុំ(?:ផង)?', 'ផង', 'បង'])];
const toMain = /(?<![\p{L}\p{M}\p{N}'-])(?:in)?to (?:the )?(?:main|master)(?: branch)?(?![\p{Script=Latin}\p{N}_])/iu;
const notYetMine = has("(?:when|until|till|once|after|if|as soon as|unless) (?:i|we|my|our)(?! (?:said|told|asked))");
const spaced = sentence => sentence.replace(/:-?[)D](?=\s|$)/g, ' ').replace(/[.!?។…]+\s*$/u, '').replace(/\p{Extended_Pictographic}|\u200d|\ufe0f/gu, ' ').replace(/&/g, ' and ').replace(/[,;]+|\s[-–—]+(?=\s|$)/g, ' , ').replace(/\s+/g, ' ').trim().toLowerCase();
const plainly = sentence => spaced(sentence).replace(/[^\p{L}\p{M}\p{N}\s'@_·,-]+/gu, ' , ').replace(/\s+/g, ' ').trim();
// The order and everything after it. 'no' when that calls it off, '' when something in it is unknown.
function afterMain(sentences, at) {
  const found = toMain.exec(sentences[at].text), rest = plainly(sentences[at].text.slice(found.index + found[0].length)), part = rest.split(/ ?, ?/)[0].replace(/^(?:but|and|then) /, '');
  if (notYetMine.test(rest) || (part && !condition.test(part) && !workWait.test(part) && (isStop(part, []) || laterStop.test(part)))) return 'no';
  const words = `main ${rest}`; if (words.length > 400 || (rest && !walk(words, [5], MAIN_TAIL).has(words.length))) return '';
  return sentences.slice(at + 1).every(item => /\?\s*$/.test(item.text) || isKnown(plainly(item.text), MAIN_TAIL)) ? 'direct' : '';
}
const isKnown = (sentence, list) => { const words = `, ${spaced(sentence)}`; return words.length < 400 && walk(words, [0], list).has(words.length); };
function ordersDeploy(sentence) {
  const words = spaced(sentence); if (!words || words.length > 400) return false;
  if (isQuestion(sentence)) return false;
  const asked = polite.test(sentence) && has('(?:please|pls|plz)').test(words), start = asked ? words.replace(/(?<![\p{L}'-])(?:can|could|would|will) (?:you|u) /iu, '') : words;
  for (const from of walk(start, [0], FRONT)) for (const phrase of CORE) {
    phrase.lastIndex = from; const found = phrase.exec(start); if (!found) continue;
    if (!from && found[0].length === start.length && /^release (?:the )?(?:new )?(?:version )?v?\d/.test(found[0])) continue; // "Release 0.1.2" alone is a title.
    // The phrase list tries the longest thing first; without it, what follows must be known by itself.
    for (const end of new Set([found[0].length, /^(?:re-?)?deploy/.exec(found[0])?.[0].length || found[0].length])) if (walk(start, [from + end + (start[from + end] === ' ' ? 1 : 0)], TAIL).has(start.length)) return true;
  }
  return false;
}
// Which sentence orders the deploy, -1 for none. A quote, a pasted text or a list is none, and after the order nothing unknown may follow.
function deployAt(said, sentences) {
  const lines = said.split('\n').filter(line => line.trim());
  if (/["“”«»„`「」]|(?:^|\s)'|'(?:\s|$)/.test(said) || /:(?!-?[)D](?:\s|$))/.test(said) || /(?:^|\s)\d+[.)]\s/.test(said) || lines.some(line => /^\s*(?:[-–—*•·>#|+]|\d+[.)])/.test(line))) return -1;
  const at = sentences.findLastIndex(item => ordersDeploy(item.text)); if (at < 0) return -1;
  const fits = (item, after) => isKnown(item.text, after ? TAIL : FRONT) || ordersDeploy(item.text) || /\?\s*$/.test(item.text);
  return sentences.every((item, index) => index === at || (index > at || item.line !== sentences[at].line ? fits(item, index > at) : !told.test(item.text))) ? at : -1;
}
const deployNo = new RegExp(`^(?!(?:why|how|if|when)\\s)(?:(?:.*\\s)?(?:don'?t|do not|shouldn'?t|should not|must not|mustn'?t|never|stop)\\s+(?:(?!(?:forget|wait|worry|stop|ask)\\s)\\S+\\s+){0,2}|(?:no|not|no more|no need to|avoid|hold off(?: on)?)\\s+(?:(?:the|a|to)\\s+)?)(?:deploy|deploying|ship|shipping|release|releasing|go(?:ing)? live|(?:put|make) (?:it|this|that) live)(?=$|\\s+(?:yet|now|today|tonight|it|this|that|them|any\\w*|every\\w*|all|please|pls|until|before|without|for|to|the)${END})`, 'iu');

function isStop(part, later) {
  if (keepGoing.test(part)) return false;
  if (wholeStop.test(part) || mainNo.test(part)) return true;
  const early = notReady.exec(part); if (early && !notReadyAsked.test(part.slice(0, early.index))) return true;
  for (const [kind, pattern] of Object.entries(opens)) {
    const found = pattern.exec(part); if (!found || about.test(part.slice(found[0].length))) continue;
    // "Wait, I love it" is joy, not a stop.
    if (kind === 'wait' && later.length && later.every(next => praise.test(next))) continue;
    return true;
  }
  return ends.some(({ word, not }) => { const found = word.exec(part); return found && found.index > 0 && !not.test(part.slice(0, found.index)); });
}
// deploy: true when "deploy", "ship it" and the like count as an order for a direct push in this project.
export function publishIntent(text, { deploy = false } = {}) {
  const said = String(text || '').replace(/[\u2018\u2019]/g, "'").replace(/\bdon;t\b/gi, "don't").replace(/(\d)\.(?=\d)/g, '$1·'), sentences = [];
  said.split('\n').forEach((line, at) => { for (const piece of line.split(/(?<=[.!?។])/u)) if (piece.trim()) sentences.push({ text: piece.trim(), line: at }); });
  if (sentences.some(({ text: sentence }) => publishWords.test(sentence) && !plainQuestion.test(sentence) && publishNo.some(pattern => pattern.test(sentence)))) return 'no';
  if (sentences.some(({ text: sentence }) => { const rest = sentence.replace(report, ' '); return !new RegExp(`${lead}(?:did|does|why|how|what|who)${END}`, 'iu').test(rest) && !workTalk.some(pattern => pattern.test(rest)) && hisTurn.some(pattern => pattern.test(rest)); })) return 'no';

  const deploys = deploy ? deployAt(said, sentences) : -1, parts = [];
  sentences.forEach(({ text: sentence }, index) => {
    if (deploys >= 0 && index > deploys) return;
    const question = isQuestion(sentence), quoted = /^\s*>/.test(sentence), clean = sentence.replace(/"[^"]*"|“[^”]*”|`[^`]*`/g, ' '), blocked = question || quoted || told.test(clean) || startsLater.test(sentence) || /(?<![\p{L}'-])(?:maybe|perhaps)(?![\p{L}'-])/iu.test(sentence);
    for (const piece of index === deploys ? [sentence] : sentence.split(partBreak)) {
      const plain = piece.replace(/^[^\p{L}\p{N}@]+|[^\p{L}\p{M}\p{N}]+$/gu, ''), part = plain.replace(leadIn, '');
      if (part) parts.push({ text: part, plain, clean: clean === sentence ? plain : clean, question, deploys: index === deploys, sentence: index, blocked: blocked || elsewhere.test(plain) });
    }
  });
  if (parts.length === 1 && (laterStop.test(parts[0].text) || notThere.test(parts[0].text) || (!deploy && !parts[0].question && deployNo.test(parts[0].text)))) return 'no';
  const texts = parts.map(part => part.text), orders = parts.map(part => part.deploys || (!part.blocked && isOrder(part.text)));
  const isWait = (part, index) => (condition.test(part.text) || workWait.test(part.text)) && orders.some((yes, at) => yes && at !== index) && (person.lastIndex = 0, !texts.slice(index).some(next => person.test(next.replace(report, ''))));
  let result = '', held = false;
  parts.forEach((part, index) => {
    if (part.deploys) { if (!held) result = 'direct'; return; }
    if (isWait(part, index)) return;
    const pushes = pushing.test(part.text) && !part.question && (deploy || publishWords.test(part.text));
    const waits = pushes && (otherDay.test(part.text) || hisOwn.test(part.plain) || otherWait.test(part.plain) || (index > 0 && parts[index - 1].sentence === part.sentence && /^(?:when|once|after|if|as soon as|unless)\s/iu.test(parts[index - 1].text) && otherWait.test(parts[index - 1].text)));
    const putOff = index > 0 && orders[index - 1] && (laterStop.test(part.text) || notThere.test(part.text));
    if (waits || putOff || isStop(part.text, texts.slice(index + 1)) || (deploy && !part.question && deployNo.test(part.text))) { result = 'no'; held ||= timedWait.test(part.text) || new RegExp(`^${WAIT}\\s+(?:for|until|till|on)\\s`, 'iu').test(part.text) || /^wa+i+t+\s.*(?<![\p{L}'-])(?:i|me|my|we|us)(?![\p{L}-])/iu.test(part.text); } // "wait until I say so, then push": it is still the person's word that counts
    else if (result && !held && orders[index]) result = publishDirect.test(part.text) ? 'direct' : 'pr';
  });
  const kept = parts.filter(part => !part.blocked && !part.deploys).map(part => part.clean).join(' | '), publishing = publishWords.test(kept);
  if (result === 'direct' && publishing && deploys >= 0 && /\b(?:pr|prs|pull request)\b/i.test(kept) && !publishDirect.test(kept)) return 'pr';
  const means = result || (!publishing ? '' : publishDirect.test(kept) ? 'direct' : 'pr');
  if (means !== 'direct' || deploys >= 0) return means;
  const main = parts.findLast((part, index) => toMain.test(part.plain) && (orders[index] || (!part.blocked && publishWords.test(part.plain))));
  return main ? afterMain(sentences, main.sentence) : means;
}
