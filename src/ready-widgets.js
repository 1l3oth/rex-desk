import { pages } from './pages.js';

// Widgets that come with Rex Desk (public/widget/ready/). They run in "Add widget" under these ids as they are; who takes one gets a
// copy of its own, which its agent can change like every other widget it made. ui/src/side/ready-widgets.ts has their names.
const READY = {
  'w-00000001': { ready: 'battery', wants: ['battery'], does: [] },
  'w-00000002': { ready: 'focus', wants: ['quiet'], does: ['quiet'] },
  'w-00000003': { ready: 'radios', wants: ['radios'], does: ['wifi', 'bluetooth'] },
  'w-00000004': { ready: 'tasks', wants: ['tasks'], does: [] },
  'w-00000005': { ready: 'tokens', wants: ['tokens'], does: [] },
};
const read = new Map();
const pageOf = name => {
  if (!read.has(name)) read.set(name, pages.text(`public/widget/ready/${name}.html`).trim());
  return read.get(name);
};
export const READY_IDS = Object.keys(READY);
export const readyWidget = id => (Object.hasOwn(READY, id) ? { id, agentId: '', ...READY[id], page: pageOf(READY[id].ready) } : null);
