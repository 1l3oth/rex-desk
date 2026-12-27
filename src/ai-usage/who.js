export const flat = value => String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '-');
export const slashed = value => String(value || '').toLowerCase().replaceAll('\\', '/').replace(/\/+$/, '');
const HOME = /agents-home-([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})/, CLONE = /-clones-l(\d+)-(.+)-[0-9a-f]{6}(?:-work)?(?:-|$)/;
const NUMBER = /(?:^|[/\\-])l(\d{1,6})(?=[/\\-]|$)/i;

const projectAt = (map, cwd) => { const here = `${slashed(cwd)}/`; return map.projects.find(([folder]) => here.startsWith(`${folder}/`) || here.startsWith(`${folder}-work/`))?.[1] || ''; };

// Whose tokens these are. What the desk noted when the turn began counts first; then the chat the session belongs to; then the folder
// the log lies in. Nothing found: somebody worked with this AI outside Rex Desk.
export function whose(answer, folder, map, turn) {
  const log = flat(folder), known = turn || map.chats[answer.session], clone = log.match(CLONE);
  let agent = known?.agent || '', task = turn?.task || '';
  if (!agent) agent = map.agents[log.match(HOME)?.[1]]?.agent || log.match(HOME)?.[1] || (clone && map.slugs[clone[2]]) || (map.desk && log.endsWith(`workspaces-${flat(map.desk)}-coordinator`) ? 'main' : '');
  if (!task && clone) task = map.tasks[clone[1]] || '';
  if (!task && agent) task = map.work.find(([id, from, to]) => id === agent && from <= answer.at && answer.at <= to)?.[3] || '';
  if (!task) task = map.tasks[(answer.branch.match(NUMBER) || answer.cwd.match(NUMBER))?.[1]] || known?.task || '';
  return { agent, chat: known?.chat || '', task, project: turn?.project || projectAt(map, answer.cwd) || map.agents[agent]?.project || '', ai: known?.ai || '' };
}
