import os from 'node:os';

// A test pretends to be another computer with this: { platform, empty, giveable }.
let pretended = {};
export const pretendMemory = computer => { pretended = computer || {}; };
// How many bytes this computer can really give. A Mac keeps its empty memory small on purpose and frees the rest when it is asked for,
// so there Node's own count of what can be given is used. The names are only for tests; the database worker is handed them.
export function freeMemory({ platform = process.platform, empty = os.freemem(), giveable = platform === 'darwin' ? process.availableMemory?.() : 0 } = pretended) {
  return platform === 'darwin' && giveable > 0 ? giveable : empty;
}
