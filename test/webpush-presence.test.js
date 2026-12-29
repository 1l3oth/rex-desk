import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createApp } from '../src/server.js';
import { temporary } from './helpers.js';

async function deskWithPhone() {
  const dir = temporary('wp-presence'), memory = process.env.REX_DESK_MEMORY; process.env.REX_DESK_MEMORY = path.join(dir, 'memory');
  const app = await createApp({ dataDirectory: path.join(dir, 'data'), port: 0, requireAccount: false, runnerFactory: () => ({ async start() {}, interrupt() {}, close() {} }) });
  const desk = app.desk, sent = [];
  desk.notifier.enabled = () => true; desk.notifier.show = () => {};
  desk.notifier.webPush = { send: async notice => { sent.push(notice.title); return { sent: 1 }; }, status: '' };
  desk.phoneRelay.save({ enabled: true });
  const waiting = desk.phoneRelay.pendingFor({ id: 'phone-1', name: 'iPhone', account: 'user-2' }); desk.phoneRelay.approve(waiting.ref, waiting.code);
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const phone = { 'x-rex-relay': desk.phoneRelay.secret, 'x-rex-relay-device': 'phone-1', 'x-rex-relay-name': 'iPhone', 'x-rex-relay-account': 'user-2' };
  const presence = (headers, data) => fetch(`${base}/api/presence`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-rex-desk': '1', ...headers }, body: JSON.stringify(data) });
  return { desk, sent, phone, presence, close: async () => { await app.close(); process.env.REX_DESK_MEMORY = memory; } };
}

test('the phone app open in front does not hold back phone notices for stopped work and Needs you', async () => {
  const kit = await deskWithPhone(); let limits = 0; kit.desk.limitsSeen = async () => { limits += 1; return false; };
  try {
    assert.equal((await kit.presence(kit.phone, { focused: true, seen: true, view: 'main:' })).status, 200); assert.equal(limits, 1, 'the phone shows what is left on each AI too');
    kit.desk.notifier.notify({ kind: 'failed', title: 'Dara stopped', body: 'Not signed in.', target: { type: 'run', id: 'r2' }, source: 'msg:a' });
    kit.desk.notifier.notify({ kind: 'ask', title: 'Needs your answer', body: 'Which name?', target: { type: 'inbox', id: '' }, source: 'ask:b' });
    assert.deepEqual(kit.sent, ['Dara stopped', 'Needs your answer']);
  } finally { await kit.close(); }
});

test('the window on this computer in front still holds phone notices back', async () => {
  const kit = await deskWithPhone();
  try {
    assert.equal((await kit.presence({}, { focused: true, view: 'main:' })).status, 200);
    kit.desk.notifier.notify({ kind: 'failed', title: 'Dara stopped', body: 'Not signed in.', target: { type: 'run', id: 'r2' }, source: 'msg:a' });
    assert.deepEqual(kit.sent, []);
  } finally { await kit.close(); }
});
