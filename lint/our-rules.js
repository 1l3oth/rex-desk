// Rules of our own for Oxlint: what its built-in rules do not see. Each one stands in docs/CODE-RULES.md.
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

const rules = { 'shell-text': shellText, 'silent-catch': silentCatch, 'raw-html': rawHtml, 'sql-text': sqlText, 'long-line': longLine, 'disable-reason': disableReason };
export default { meta: { name: 'rex' }, rules };
