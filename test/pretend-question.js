// A pretend "one place that takes a yes" (CONTRACT section 7): it keeps the questions, and only its own press counts.
export function pretendQuestion() {
  const made = new WeakSet(), handlers = {}, question = { asked: [], closed: [] };
  Object.assign(question, {
    signUp: (name, handler) => { handlers[name] = handler; },
    askPerson: async input => { const item = { id: `oq_${question.asked.length}`, once: 'one', ...input }; question.asked.push(item); return item; },
    isPressed: (pressed, action, cn) => Boolean(pressed) && made.has(pressed) && pressed.action === action && pressed.cn === cn,
    of: action => question.asked.findLast(each => each.action === action),
    pressed(action, choice = 'yes') {
      const item = question.of(action); if (!item) throw new Error(`nobody asked ${action}`);
      const pressed = { action, cn: item.then.cn, values: { ...item.then, choice }, by: { window: true }, at: Date.now() };
      made.add(pressed);
      return pressed;
    },
    // A press that is itself the yes, as Question.straight does it.
    straight({ action, cn = '', values = {}, by }) {
      const pressed = { action, cn, values, by, at: Date.now() };
      made.add(pressed);
      return handlers[action](pressed);
    },
    yes: (action, choice = 'yes') => { const pressed = question.pressed(action, choice); question.of(action).over = true; return handlers[pressed.values.do](pressed); },
    press: async ({ id, choice }) => { const item = question.asked.find(each => each.id === id); return item ? question.yes(item.action, choice) : { why: 'failed' }; },
    close: (cn, number) => { question.closed.push([cn, number]); },
    waiting: () => question.pending(),
    pending: () => question.asked.filter(each => !each.over),
    end: item => { item.over = true; },
    hand: id => question.asked.find(each => each.id === id),
    onScreen: () => false,
    someoneWaits: () => false,
  });
  return question;
}
