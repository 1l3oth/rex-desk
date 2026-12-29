import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';

const LIMIT = 10_000, EVERY = 40;
const matches = (seen, want) => (want instanceof RegExp ? want.test(String(seen)) : isDeepStrictEqual(seen, want));

/**
 * Reads until it is what it should be, for at most ten seconds, then checks it like assert.equal or assert.match.
 * For everything a page shows after a press or a change: await becomes(() => page.locator('.row').count(), 3, 'three rows').
 * Not for "nothing happens": that is true before the page had time to do it.
 */
export async function becomes(read, want, says, { limit = LIMIT } = {}) {
  const end = Date.now() + limit;
  let seen = await read();
  while (!matches(seen, want) && Date.now() < end) { await new Promise(done => { setTimeout(done, EVERY); }); seen = await read(); }
  if (want instanceof RegExp) assert.match(String(seen), want, says); else assert.deepEqual(seen, want, says);
}

/** Where something stands once it has stopped moving: read while it glides, a press lands beside it. */
export async function stands(locator, { rest = 300, limit = LIMIT } = {}) {
  const end = Date.now() + limit;
  let box = await locator.boundingBox(), since = Date.now();
  while (Date.now() - since < rest && Date.now() < end) {
    await new Promise(done => { setTimeout(done, EVERY); });
    const now = await locator.boundingBox();
    if (!isDeepStrictEqual(now, box)) { box = now; since = Date.now(); }
  }
  return box;
}
