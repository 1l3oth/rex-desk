// Text from others is kept as plain text.
export function outsideText(value) {
  return String(value ?? '')
    .replace(/\u2060*@\u2060*/g, '\u2060@\u2060')
    .replace(/\$\u2060*(?=[\p{L}\p{N}_-])/gu, '$$\u2060')
    .replace(/(attached)\u2060*( files)/gi, '$1\u2060$2');
}

// The door that other AIs come in by. Our own agents never get it: they would ask themselves as strangers.
const DOOR = /(?<![\w-])mcp\.rexdesk\.dev\.?(?![\w.-])/i;
export const outsideDoor = config => [config?.url, config?.command, ...(Array.isArray(config?.args) ? config.args : []), ...Object.values(config?.env || {})].some(value => DOOR.test(String(value ?? '')));

export const outsideName = (value, max = 80) => outsideText(String(value ?? '').replace(/[\s\p{Cc}]+/gu, ' ').trim().slice(0, max));

// Who wrote a message is saved with it.
// typed is narrower than person: the window of this computer or a phone with a yes from it. Only src/server.js says so;
// what a message says of itself is dropped.
export const saidBy = input => (input?.outside ? { outside: true } : input?.person ? { person: true, ...(input.typed === true ? { typed: true } : {}) } : {});
// pressed: a button sent it with words that are not the person's own, so it is no order of theirs.
export const fromRequest = (request, { typed, pressed, ...input } = {}, here = false) => {
  const person = pressed !== true && (request.headers['x-rex-peer-key'] ? input.person === true : true);
  return { ...input, person, ...(here && person ? { typed: true } : {}) };
};

// A tracker task is saved as it came; this is the form of it that goes to an AI.
export const forPrompt = task => (!task || task.source === 'local' ? task : outsideTask(task));
export const titleForPrompt = (task, title) => (task?.source === 'local' ? title : outsideText(title));

function outsideTask(task) {
  const words = value => (value ? outsideText(value) : value);
  return { ...task, title: words(task.title), ...(task.titleEn ? { titleEn: words(task.titleEn) } : {}), description: words(task.description), reporter: words(task.reporter), section: words(task.section), projectName: words(task.projectName), statusName: words(task.statusName),
    ...(task.fields ? { fields: task.fields.map(field => ({ ...field, name: words(field.name), value: words(field.value) })) } : {}),
    ...(task.comments ? { comments: task.comments.map(comment => ({ ...comment, author: words(comment.author), text: words(comment.text) })) } : {}),
    ...(task.checklist ? { checklist: task.checklist.map(entry => ({ ...entry, text: words(entry.text) })) } : {}) };
}
