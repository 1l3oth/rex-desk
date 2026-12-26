import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createApp } from '../src/server.js';
import { temporary } from './helpers.js';

const waitFor = async (check, what = 'it') => { for (let attempt = 0; attempt < 400; attempt++) { if (await check()) return; await new Promise(resolve => setTimeout(resolve, 25)); } throw new Error(`timed out waiting for ${what}`); };
const runnerFactory = options => ({ async start() { options.event('session', { sessionId: '7c3a8d71-d78d-409a-9a84-91fb162c1be3' }); options.event('agent-text', { text: 'Noted.' }); }, async interrupt() {} });

test('"push to master" typed in an agent\'s chat, a group chat, the phone or another computer counts as the person\'s yes', async () => {
  const app = await createApp({ dataDirectory: temporary('person-words'), port: 0, requireAccount: false, runnerFactory }), { desk, store } = app;
  const send = (route, data, headers = {}) => new Promise((resolve, reject) => {
    const request = http.request(app.address + route, { method: 'POST', headers: { 'x-rex-desk': '1', 'content-type': 'application/json', ...headers } }, response => {
      let raw = ''; response.on('data', chunk => { raw += chunk; }); response.on('end', () => (response.statusCode < 300 ? resolve(JSON.parse(raw)) : reject(new Error(`${response.statusCode} ${raw}`))));
    });
    request.on('error', reject); request.end(JSON.stringify(data));
  });
  const settled = () => waitFor(() => !desk.live.size && !store.list('run').some(run => ['queued', 'starting', 'running'].includes(run.state)), 'the turns to end');
  let made = 0;
  const agent = () => desk.specialists.create({ name: `Bot${++made}`, purpose: 'Tests' });
  const yes = async id => { await settled(); const run = store.get('run', store.get('specialist', id).runId); return desk.personAskedDirect(desk.run(run.id)); };
  try {
    const typed = agent(); await send(`/api/specialists/${typed.id}/say`, { text: 'push to master' });
    assert.equal(await yes(typed.id), true, 'an agent\'s chat');

    const later = agent(); await send(`/api/specialists/${later.id}/say`, { text: 'hello' }); assert.equal(await yes(later.id), false);
    await send(`/api/runs/${store.get('specialist', later.id).runId}/resume`, { prompt: 'push to master' });
    assert.equal(await yes(later.id), true, 'a later message in the chat');

    const member = agent(), room = desk.rooms.create('Team', [member.id]);
    await desk.rooms.post(room.id, { text: `@${member.name} push to master` }); await settled();
    const roomRun = () => desk.run(Object.values(store.get('specialist', member.id).roomRuns)[0]);
    assert.equal(desk.personAskedDirect(roomRun()), false, 'a room message an agent wrote');
    await send(`/api/rooms/${room.id}/messages`, { text: `@${member.name} push to master` }); await settled();
    assert.equal(desk.personAskedDirect(roomRun()), true, 'a group chat');

    const phone = agent(), relay = desk.phoneRelay, pixel = { Host: 'node-1.relay.rexdesk.dev', 'x-rex-relay': relay.secret, 'x-rex-relay-device': 'phone-1', 'x-rex-relay-name': 'Pixel', 'x-rex-relay-account': 'user-1' };
    relay.save({ enabled: true }); relay.account = 'user-1';
    // A new phone counts for nothing until the person said yes to it here.
    await assert.rejects(send(`/api/specialists/${phone.id}/say`, { text: 'push to master' }, pixel), /403 .*Say yes to this phone/);
    await send('/api/phone-door', { action: 'again' }, pixel); const [{ id, code }] = relay.pending(); relay.approve(id, code);
    await send(`/api/specialists/${phone.id}/say`, { text: 'push to master' }, pixel);
    assert.equal(await yes(phone.id), true, 'the phone');

    const computer = { 'x-rex-peer-key': desk.peers.key() };
    const far = agent(); await send(`/api/specialists/${far.id}/say`, { text: 'push to master', person: true }, computer);
    assert.equal(await yes(far.id), true, 'another computer passing on what the person typed');
    const relayed = agent(); await send(`/api/specialists/${relayed.id}/say`, { text: 'push to master' }, computer);
    assert.equal(await yes(relayed.id), false, 'another computer passing on something else');

    const own = agent(); await desk.specialistTurn(own.id, { prompt: 'push to master' });
    assert.equal(await yes(own.id), false);
    await desk.say(store.get('specialist', own.id).runId, 'push to master');
    assert.equal(await yes(own.id), false);
  } finally { await app.close(); }
});
