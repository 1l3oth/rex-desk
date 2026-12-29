// A browser test that presses something and reads the page at once is red whenever the computer is slow. This rule finds two forms of it:
//   1. a press (or a change on the desk), and then an assert that reads the page with no wait in between;
//   2. an assert that words stand on the page, when no wait before it named those words.
// It reads one function from top to bottom, and follows the helpers written in the same file.
const PRESS = new Set(['click', 'dblclick', 'tap', 'dispatchEvent', 'dragTo', 'pressSequentially', 'selectOption', 'setInputFiles']);
// These names are common, so only an awaited call counts as a press: Array(3).fill(0) does not.
const PRESS_AWAITED = new Set(['check', 'fill', 'press', 'type', 'uncheck']);
const TOLD = new Set(['emit', 'event', 'message', 'patchRun', 'put']), TELLS = /^(?:store|desk)$/;
const READ = new Set(['allInnerTexts', 'allTextContents', 'ariaSnapshot', 'boundingBox', 'count', 'evaluate', 'evaluateAll', 'getAttribute', 'innerHTML', 'innerText', 'inputValue', 'isChecked',
  'isDisabled', 'isEditable', 'isEnabled', 'isHidden', 'isVisible', 'textContent']);
const WAIT = /^(?:wait|until|becomes|eventually|settle|steady|poll)/i, LATER = /\b(?:setTimeout|requestAnimationFrame|waitForTimeout|Date\.now)\b/;
const WORDS = /\b(?:innerText|textContent|allInnerTexts|allTextContents)\b/, IN_PAGE = /\.(?:click|dispatchEvent|requestSubmit)\(/;
const HASTY = 'The page may not have changed yet: this reads it once, right after a press or a change. '
  + 'Wait for the state first: await becomes(() => <read>, <value>) from test/becomes.js, or page.waitForFunction.';
const UNNAMED = 'Nothing before this line waited for these words, so another line can still stand there on a slow computer. Wait for the words themselves, then check.';

const isFunction = node => /^(?:Arrow)?Function(?:Expression|Declaration)?$/.test(node?.type || '');
const partsOf = node => Object.entries(node).filter(([key]) => key !== 'parent').flatMap(([, value]) => value).filter(value => typeof value?.type === 'string');
function nameOf(node) {
  if (node?.type === 'Identifier') return node.name;
  return node?.type === 'MemberExpression' && !node.computed ? node.property.name : '';
}
const isAssert = node => (node.callee.type === 'Identifier' ? node.callee.name : nameOf(node.callee.object)) === 'assert';
function everyNode(node, look) { look(node); for (const part of partsOf(node)) everyNode(part, look); }

/** The functions of the file that have a name, in the order they are written. */
function helpersOf(program) {
  const named = new Map(), add = (name, node) => { if (name && isFunction(node)) named.set(name, [...named.get(name) || [], node]); };
  everyNode(program, node => {
    if (node.type === 'VariableDeclarator') add(nameOf(node.id), node.init);
    if (node.type === 'FunctionDeclaration') add(node.id?.name, node);
    if (node.type === 'Property') add(node.key.name, node.value);
  });
  return named;
}

class Reader {
  // fresh: something was pressed and nothing was waited for since. hasty: names of what was read then. named: the text of every wait so far.
  constructor(file, tell) { Object.assign(this, { file, tell, fresh: false, pressed: false, waited: false, readsFirst: false, asserts: false, hasty: new Set(), texts: new Set(), named: '' }); }
  text(node) { return this.file.source.getText(node); }
  press() { this.fresh = true; this.pressed = true; }
  wait(node) { this.fresh = false; this.waited = true; this.named += ` ${this.text(node)}`; }
  read() { if (!this.waited && !this.pressed) this.readsFirst = true; }

  walk(node, awaited = false) {
    if (isFunction(node)) return;
    if (/^(?:For|While|DoWhile)/.test(node.type)) { this.loop(node); return; }
    if (node.type === 'CallExpression') { this.call(node, awaited); return; }
    for (const part of partsOf(node)) this.walk(part, ['AwaitExpression', 'ReturnStatement', 'ArrayExpression'].includes(node.type) || (awaited && node.type !== 'VariableDeclarator'));
    if (node.type === 'VariableDeclarator' && node.init) this.keep(node.id, node.init);
    if (node.type === 'AssignmentExpression') this.keep(node.left, node.right);
    if (node.type === 'NewExpression' && nameOf(node.callee) === 'Promise' && LATER.test(this.text(node))) this.wait(node);
  }
  loop(node) {
    for (const part of partsOf(node)) this.walk(part);
    if (LATER.test(this.text(node))) this.wait(node);
  }
  body(node) { if (node.body.type === 'BlockStatement') this.walk(node.body); else this.walk(node.body, true); return this; }

  keep(target, value) {
    const names = target.type === 'Identifier' ? [target.name] : [], found = this.readsIn(value);
    if (target.type === 'ArrayPattern' || target.type === 'ObjectPattern') everyNode(target, node => { if (node.type === 'Identifier') names.push(node.name); });
    for (const name of names) {
      if (found && this.fresh) this.hasty.add(name); else this.hasty.delete(name);
      if (found && WORDS.test(this.textOfRead(value))) this.texts.add(name); else this.texts.delete(name);
    }
  }
  /** What a read says of itself, with the helper it goes through. */
  textOfRead(node) {
    let all = this.text(node);
    everyNode(node, one => { const helper = one.type === 'CallExpression' && this.file.helper(one); if (helper) all += this.text(helper); });
    return all;
  }
  readsIn(node) {
    let found = false;
    everyNode(node, one => {
      if (one.type !== 'CallExpression') return;
      const helper = this.file.helper(one);
      found ||= helper ? this.file.told(helper).readsFirst : one.callee.type === 'MemberExpression' && READ.has(nameOf(one.callee));
    });
    return found;
  }

  call(node, awaited) {
    const name = nameOf(node.callee);
    if (isAssert(node)) { this.assert(node); return; }
    for (const part of [node.callee, ...node.arguments]) this.walk(part, awaited);
    const helper = this.file.helper(node);
    if (helper) { this.through(node, this.file.told(helper)); return; }
    if (WAIT.test(name)) { this.wait(node); return; }
    if (node.callee.type !== 'MemberExpression') return;
    if (PRESS.has(name) || (awaited && PRESS_AWAITED.has(name)) || /^mouse$/.test(nameOf(node.callee.object)) || (TOLD.has(name) && TELLS.test(nameOf(node.callee.object)))) { this.press(); return; }
    if (READ.has(name)) this.inside(node);
  }
  // What runs in the page can press, or wait, itself.
  inside(node) {
    const text = node.arguments.map(item => this.text(item)).join();
    if (LATER.test(text)) this.wait(node); else if (IN_PAGE.test(text)) this.press(); else this.read();
  }
  through(node, told) {
    if (told.readsFirst) this.read();
    if (told.asserts && this.fresh) this.tell(node, HASTY);
    if (told.waited) this.wait(node);
    if (told.fresh) this.press();
  }

  assert(node) {
    const before = this.fresh, reads = this.readsIn(node);
    let old = false;
    everyNode(node, one => { if (one.type === 'Identifier' && this.hasty.has(one.name)) old = true; });
    for (const part of node.arguments) this.walk(part);
    if (reads && !this.waited && !this.pressed) this.asserts = true;
    if ((reads && before) || old) this.tell(node, HASTY); else if (this.pressed && this.unnamed(node.arguments[0])) this.tell(node, UNNAMED);
  }
  /** seen.includes('words') that has to be true, when no wait named the words. */
  unnamed(claim) {
    if (claim?.type === 'LogicalExpression' && claim.operator === '&&') return this.unnamed(claim.left) || this.unnamed(claim.right);
    if (claim?.type !== 'CallExpression' || nameOf(claim.callee) !== 'includes') return false;
    const [words] = claim.arguments, { object } = claim.callee;
    if (words?.type !== 'Literal' || typeof words.value !== 'string' || this.named.includes(words.value)) return false;
    return object.type === 'Identifier' ? this.texts.has(object.name) : this.readsIn(object) && WORDS.test(this.textOfRead(object));
  }
}

function fileOf(source, program) {
  const helpers = helpersOf(program), known = new Map(), nothing = { readsFirst: false, asserts: false, waited: false, fresh: false };
  const file = {
    source,
    /** The function of this file that is called here: the last one of that name written before. */
    helper(node) {
      const name = nameOf(node.callee), own = node.callee.type === 'Identifier' || !(PRESS.has(name) || PRESS_AWAITED.has(name) || READ.has(name) || TOLD.has(name));
      const all = own ? helpers.get(name) : null;
      return all?.findLast(one => one.range[0] < node.range[0]) || all?.[0] || null;
    },
    told(helper) {
      if (!known.has(helper)) { known.set(helper, nothing); known.set(helper, new Reader(file, () => {}).body(helper)); }
      return known.get(helper);
    },
  };
  return file;
}

export const hastyRead = {
  create: context => ({
    Program(program) {
      const source = context.sourceCode;
      if (!/\bplaywright\b|\bpage\b/.test(source.text)) return;
      const file = fileOf(source, program), tell = (node, message) => context.report({ node, message });
      new Reader(file, tell).walk(program);
      everyNode(program, node => { if (isFunction(node)) new Reader(file, tell).body(node); });
    },
  }),
};
