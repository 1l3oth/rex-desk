import { ORBIT_URL, ORBIT_OLD_URLS, orbitCall, orbitTasks, orbitStatus, orbitComment } from './orbit.js';

export const CONNECTOR_TYPES = [
  { id: 'tasks', name: 'Task trackers' },
  { id: 'chat', name: 'Chat' },
  { id: 'code', name: 'Code hosts' },
  { id: 'docs', name: 'Docs and files' },
];

const entry = (id, name, type, icon, auth, gives, extra = {}) => ({ id, name, type, icon, auth, gives, fields: [], ready: false, ...extra });
export const CONNECTORS = [
  entry('orbit', 'Orbit', 'tasks', 'color/orbit.png', 'key', ['tasks', 'statuses', 'comments', 'report', 'mcpTools'], { ready: true, fields: ['apiKey', 'baseUrl', 'statusFilter', 'sendReport'], keyHint: 'Orbit: open the goal, then Settings, API, Generate Project Key.', account: 'device' }),
  entry('flow', 'Flow', 'tasks', 'color/flow.png', 'key', ['tasks', 'statuses', 'runPresets'], { ready: true, fields: ['apiKey', 'baseUrl', 'projectIds', 'userId', 'statusFilter', 'statusMap'] }),
  entry('morningmate', 'Morningmate', 'tasks', 'color/morningmate.png', 'key', ['tasks', 'statuses', 'runPresets'], { ready: true, fields: ['apiKey', 'baseUrl', 'projectIds', 'userId', 'statusFilter', 'statusMap'] }),
];
export const connector = id => CONNECTORS.find(item => item.id === id) || null;
export const catalog = () => ({ types: CONNECTOR_TYPES, connectors: CONNECTORS.map(({ id, name, type, icon, auth, gives, ready, keyHint, keyUrl, account }) => ({ id, name, type, icon, auth, gives, ready, keyHint: keyHint || '', keyUrl: keyUrl || '', account: account || '', baseUrl: defaultBase(id) })) });

const OPTION_KEYS = ['baseUrl', 'projectIds', 'userId', 'repositoryId', 'statusFilter', 'statuses', 'statusMap', 'sendReport'];
// Old source rows have no sendReport: the global send-final-report switch decides.
export function connectionOf(source, config = {}) {
  const options = Object.fromEntries(OPTION_KEYS.filter(key => source[key] !== undefined).map(key => [key, source[key]]));
  if (source.type === 'orbit' && options.sendReport === undefined) options.sendReport = Boolean(config.reportToOrbit);
  return { id: source.id, connectorId: source.type, name: source.name, enabled: source.enabled !== false, secretRef: source.hasKey || source.apiKey ? `secret:${source.id}` : '', options };
}
export function sourceOf(connection) {
  const { id, connectorId, name, enabled, options = {} } = connection;
  return { ...Object.fromEntries(OPTION_KEYS.filter(key => options[key] !== undefined).map(key => [key, options[key]])), id, type: connectorId, name, ...(enabled === false ? { enabled: false } : {}) };
}
export const connections = (config = {}) => (config.sources || []).map(source => connectionOf(source, config));

const MODULES = {
  orbit: {
    test: (ctx, source, key) => orbitCall(source, key, 'tasks.list', { limit: 1 }, ctx.fetcher).then(result => ({ ok: true, sample: (result.tasks || []).length })),
    fetchTasks: (ctx, source) => { const key = ctx.store.credential(source.id); if (!key) throw new Error(`Add the Orbit project key for ${source.name}.`); return orbitTasks(source, key, ctx.fetcher); },
    pushStatus: (ctx, source, task, phase) => orbitStatus(source, ctx.store.credential(source.id), task, phase, ctx.fetcher),
    pushComment: (ctx, source, task, body) => orbitComment(source, ctx.store.credential(source.id), task, body, ctx.fetcher),
    promptHint: connection => connection.options.sendReport ? 'After the investigation, send a concise report through the installed Orbit MCP if it is available. Include the source task reference and what you found. Never claim a local file URL is publicly accessible.' : '',
  },
};
export const connectorModule = id => MODULES[id] || null;
// Flow and Morningmate share an open API, but a Flow key only works on Flow's own address.
export const DEFAULT_BASES = { orbit: ORBIT_URL, flow: 'https://api.flow.team', morningmate: 'https://api.morningmate.com' };
export const defaultBase = type => DEFAULT_BASES[type] || '';
// Wrong saved addresses (old Orbit, Morningmate default on Flow cards) are read at the app's own address.
const MOVED = { orbit: ORBIT_OLD_URLS, flow: ['https://api.morningmate.com'] };
export const currentBase = (type, base) => { try { return MOVED[type]?.includes(new URL(base).origin) ? defaultBase(type) : base; } catch { return base; } };
export const promptHints = (config, extra = {}) => [...new Set(connections(config).filter(item => item.enabled).map(item => connectorModule(item.connectorId)?.promptHint?.(item, extra) || '').filter(Boolean))];
