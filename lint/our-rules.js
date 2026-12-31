// Rules of our own for Oxlint: what its built-in rules do not see. Each one stands in docs/CODE-RULES.md.
import { hastyRead } from './hasty-read.js';

function nameOf(node) {
  if (node?.type === 'Identifier') return node.name;
  return node?.type === 'MemberExpression' && !node.computed ? node.property.name : '';
}
const report = (context, node, message) => context.report({ node, message });
function isFixed(node) {
  if (node.type === 'BinaryExpression') return isFixed(node.left) && isFixed(node.right);
  return node.type === 'Literal' || (node.type === 'TemplateLiteral' && !node.expressions.length);
}
const putTogether = node => ['TemplateLiteral', 'BinaryExpression'].includes(node?.type) && !isFixed(node);
const propertyOf = (node, name) => node?.type === 'ObjectExpression' ? node.properties.find(item => item.type === 'Property' && (item.key.name || item.key.value) === name)?.value : undefined;

const SHELL_ALWAYS = new Set(['exec', 'execSync']), TAKES_SHELL = new Set(['spawn', 'spawnSync', 'execFile', 'execFileSync']);
const SHELL_SAYS = 'This text goes to a shell, so a word in it can start another program. Use execFile or spawn with a list of arguments, without shell.';
const shellText = {
  create: context => ({
    CallExpression(node) {
      const called = nameOf(node.callee), [command] = node.arguments;
      // `pattern.exec(text)` is a regular expression, not a program.
      const own = node.callee.type === 'Identifier' || /^(?:child_?process|cp)$/i.test(nameOf(node.callee.object));
      const shell = propertyOf(node.arguments.at(-1), 'shell');
      const inShell = (own && SHELL_ALWAYS.has(called)) || (TAKES_SHELL.has(called) && shell && shell.value !== false);
      if (inShell && command && !isFixed(command)) report(context, node, SHELL_SAYS);
    },
  }),
};

const isEmptyFunction = node => /^(?:Arrow)?Function(?:Expression)?$/.test(node?.type || '') && node.body.type === 'BlockStatement' && !node.body.body.length;
const CATCH_SAYS = 'This error disappears. Handle it, or say in a comment inside the braces why it does not matter.';
const silentCatch = {
  create: context => ({
    CallExpression(node) {
      if (nameOf(node.callee) !== 'catch' || !isEmptyFunction(node.arguments[0])) return;
      if (!context.sourceCode.getCommentsInside(node.arguments[0]).length) report(context, node.arguments[0], CATCH_SAYS);
    },
  }),
};

const HTML = new Set(['innerHTML', 'outerHTML']), HTML_SAYS = 'Text put into the page as HTML can run as code. Use textContent, or build the elements.';
function htmlOf(node) {
  const called = nameOf(node.callee);
  if (called === 'insertAdjacentHTML') return node.arguments[1];
  return called === 'write' && nameOf(node.callee.object) === 'document' ? node.arguments[0] : null;
}
const rawHtml = {
  create: context => ({
    AssignmentExpression(node) { if (HTML.has(nameOf(node.left)) && !isFixed(node.right)) report(context, node, HTML_SAYS); },
    CallExpression(node) {
      const html = htmlOf(node);
      if (html && !isFixed(html)) report(context, node, HTML_SAYS);
    },
  }),
};

const sqlText = {
  create: context => ({
    CallExpression(node) {
      const [sql] = node.arguments;
      if (!['prepare', 'execute'].includes(nameOf(node.callee)) || node.callee.type !== 'MemberExpression' || !putTogether(sql)) return;
      report(context, sql, 'A value written into SQL text can change the command. Put ? there and pass the value beside it.');
    },
  }),
};

const LONGEST = 200;
const longLine = {
  create: context => ({
    Program(node) {
      context.sourceCode.lines.forEach((text, index) => {
        const line = index + 1, column = text.length;
        if (column <= LONGEST || /^\s*(?:\/\/|\*|import )|https?:\/\//.test(text)) return;
        const message = `This line has ${column} signs, more than ${LONGEST}. Give each step a line of its own.`;
        context.report({ node, loc: { start: { line, column: LONGEST }, end: { line, column } }, message });
      });
    },
  }),
};

const SWITCHED_OFF = /^\s*(?:eslint|oxlint)-disable/, REASON = / -- \S.{5,}/;
const disableReason = {
  create: context => ({
    Program() {
      const silent = context.sourceCode.getAllComments().filter(({ value }) => SWITCHED_OFF.test(value) && !REASON.test(value));
      for (const { loc } of silent) context.report({ loc, message: 'A rule is switched off here and nobody knows why. Write the reason behind it, like: -- <reason>.' });
    },
  }),
};

const isNumber = node => (node?.type === 'UnaryExpression' ? isNumber(node.argument) : node?.type === 'Literal' && typeof node.value === 'number');
const STARTERS = new Set(['spawn', 'spawnSync', 'execFile', 'execFileSync', 'exec', 'call']);
const NUMBER_SAYS = 'The system gives the number of an ended program to the next one. Look first whether it is still the same program (its start time), or use the object you started it with.';
const endByNumber = {
  create: context => ({
    CallExpression(node) {
      const [first, signal] = node.arguments, called = nameOf(node.callee);
      // Signal 0 only asks whether it is there.
      const kills = called === 'kill' && nameOf(node.callee.object) === 'process' && !(isNumber(signal) && signal.value === 0);
      const taskkill = STARTERS.has(called) && first?.type === 'Literal' && /^taskkill(?:\.exe)?$/i.test(first.value);
      if (kills || taskkill) report(context, node, NUMBER_SAYS);
    },
  }),
};

const callLimit = {
  create: context => ({
    CallExpression(node) {
      if (node.callee.type !== 'Identifier' || node.callee.name !== 'fetch' || node.arguments.some(item => item.type === 'SpreadElement')) return;
      const [, options] = node.arguments, given = options?.properties?.map(item => item.type === 'SpreadElement' ? '...' : item.key.name || item.key.value);
      const open = !options || (options.type === 'ObjectExpression' && !given.some(name => name === '...' || name === 'signal'));
      if (open) report(context, node, 'This waits for ever when the other side is silent. Give it a limit for the whole answer: signal: AbortSignal.timeout(ms).');
    },
  }),
};

// `/page` and `https://one.site/${id}`: the place is ours, only what stands behind it changes.
const OURS = /^(?:\/(?!\/)|https:\/\/[\w.-]+\/)/;
function isOurPlace(node) {
  if (node.type === 'Identifier') return /^[A-Z][A-Z_]+$/.test(node.name);
  return isFixed(node) || (node.type === 'TemplateLiteral' && OURS.test(node.quasis[0].value.cooked || ''));
}
const openAddress = {
  create: context => ({
    CallExpression(node) {
      const [address] = node.arguments;
      if (nameOf(node.callee) !== 'open' || nameOf(node.callee.object) !== 'window' || !address || isOurPlace(address)) return;
      report(context, node, 'An address from somewhere else opens only after a look at where it goes. Use the one function for that (openAddress).');
    },
  }),
};

// The Khmer sign for "a word ends here" cannot be seen. What a person or an agent wrote keeps it: without it that text breaks in the wrong place.
const WORD_END = '\u200b', SIGN_SAYS = 'This takes U+200B out of what somebody wrote. Khmer needs it between words there: leave it in. (Only our own words in km.json are written without it.)';
const khmerSigns = {
  create: context => ({
    CallExpression(node) {
      const [pattern] = node.arguments;
      if (!['replace', 'replaceAll'].includes(nameOf(node.callee)) || !(pattern?.value instanceof RegExp)) return;
      const signs = new RegExp(pattern.value.source, pattern.value.flags.replace(/[gy]/g, ''));
      // "All but letters" makes a name or a key: that is not the text a person reads.
      if (signs.test(WORD_END) && !['\u1780', '!'].some(sign => signs.test(sign))) report(context, pattern, SIGN_SAYS);
    },
  }),
};

const SHORTEST = 1000;
const tightClock = {
  create: context => ({
    CallExpression(node) {
      const [claim] = node.arguments;
      if (!/^(?:assert|ok)$/.test(nameOf(node.callee)) || claim?.type !== 'BinaryExpression' || !['<', '<='].includes(claim.operator)) return;
      if (!isNumber(claim.right) || claim.right.value >= SHORTEST || !/\bnow\(\)|\} ms\b/.test(context.sourceCode.getText(node))) return;
      report(context, node, 'A busy computer needs longer than that, and the test is red without a fault. Count the steps, or allow a second and more.');
    },
  }),
};

const rules = {
  'shell-text': shellText, 'silent-catch': silentCatch, 'raw-html': rawHtml, 'sql-text': sqlText, 'long-line': longLine, 'disable-reason': disableReason,
  'end-by-number': endByNumber, 'call-limit': callLimit, 'open-address': openAddress, 'khmer-signs': khmerSigns, 'tight-clock': tightClock,
  'hasty-read': hastyRead,
};
export default { meta: { name: 'rex' }, rules };
