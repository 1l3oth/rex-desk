import test from 'node:test';
import assert from 'node:assert/strict';
import { createSurvey } from '../src/survey.js';

function desk() {
  const rows = new Map(), service = { round: 2, answered: new Set(), posts: [], down: false, statusMissing: false, token: '' };
  const store = { get: (kind, id) => rows.get(`${kind}/${id}`), put: (kind, id, value) => rows.set(`${kind}/${id}`, structuredClone(value)) };
  const fetcher = async (url, options) => {
    const reply = (status, body) => ({ ok: status < 300, status, json: async () => body });
    if (service.down) return reply(500, {});
    if (url.endsWith('/status')) return service.statusMissing ? reply(404, {}) : reply(200, { needed: !service.answered.has(service.round), round: service.round });
    service.posts.push(JSON.parse(options.body)); service.answered.add(service.round);
    return reply(200, { saved: true, round: service.round });
  };
  // A new one each time is a new start of Rex Desk over the same saved data.
  const start = () => createSurvey({ store: () => store, token: () => service.token, base: 'http://api.test', fetcher });
  const answer = () => store.put('survey', 'main', { age: '25 to 34', heard: ['friend'], other: '', at: 'then', sent: false });
  return { store, service, start, answer };
}

test('an answer given before sign-in is sent after sign-in', async () => {
  const { store, service, start, answer } = desk(), survey = start();
  answer();
  assert.equal(await survey.send(), false); assert.equal(service.posts.length, 0);
  assert.deepEqual(await survey.status(), { needed: false }, 'nobody signed in: nothing is asked');
  service.token = 'key';
  assert.equal(await survey.send(), true);
  assert.deepEqual(service.posts, [{ age: '25 to 34', heard: ['friend'], other: '', at: 'then' }]);
  assert.equal(store.get('survey', 'main').sent, true);
});

test('a failed send is tried again on the next start, however many times it failed', async () => {
  const { store, service, start, answer } = desk();
  service.token = 'key'; service.down = true; answer();
  for (let time = 0; time < 3; time++) assert.equal(await start().send(), false);
  assert.equal(store.get('survey', 'main').tries, 3);
  assert.deepEqual(await start().status(), { needed: false }, 'an answer still waiting is not asked for again');
  service.down = false;
  assert.equal(await start().send(), true); assert.equal(service.posts.length, 1);
});

test('needed shows the popup, Skip hides it until the round changes, and not needed shows nothing', async () => {
  const { service, start } = desk(); service.token = 'key';
  assert.deepEqual(await start().status(), { needed: true, round: 2 });
  start().skip(2);
  assert.deepEqual(await start().status(), { needed: false, round: 2 });
  service.round = 3;
  assert.deepEqual(await start().status(), { needed: true, round: 3 });
  service.answered.add(3);
  assert.deepEqual(await start().status(), { needed: false });
});

test('questions left empty in the tour skip the round that is on then', async () => {
  const { service, start } = desk(); service.token = 'key';
  start().skip(undefined);
  assert.equal((await start().status()).needed, false);
  assert.equal((await start().status()).needed, false);
  service.round = 3;
  assert.equal((await start().status()).needed, true);
});

test('a service without the status route yet shows nothing', async () => {
  const { service, start } = desk(); service.token = 'key'; service.statusMissing = true;
  assert.deepEqual(await start().status(), { needed: false });
});

test('offline: the answer is kept, nothing is asked and nothing throws', async () => {
  const { store, service, answer } = desk(); service.token = 'key';
  const offline = createSurvey({ store: () => store, token: () => service.token, base: 'http://api.test', fetcher: async () => { throw new TypeError('fetch failed'); } });
  assert.deepEqual(await offline.status(), { needed: false });
  answer();
  assert.equal(await offline.send(), false);
  assert.equal(store.get('survey', 'main').sent, false);
  assert.deepEqual(await offline.status(), { needed: false });
});
