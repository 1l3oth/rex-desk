// Files of a locked cloud copy: the computer may stop, or another one come in between, at every step, and no file is lost, doubled or left with a readable name.
import test from 'node:test';
import assert from 'node:assert/strict';
import { MARKER, lockIt } from './fake-account.js';
import { DAY, MINE, backUp, desk, everyStep, locked, right, save, sent, upThere } from './names-desk.js';

const KEY = `data/uploads/${MARKER}.png`, FEW = { [KEY]: `a picture ${MARKER}`, 'data/artifacts/run-1/shot.png': 'a shot', 'memory/user.md': 'who it is' };

// What two computers left there at the very same moment goes after a week. How many there were.
async function afterAWeek(account, one) {
  const { left } = upThere(account, one); if (!left.length) return 0; account.later(8 * DAY); const newer = `${MINE}data/${'n'.repeat(43)}/${'n'.repeat(43)}`; account.lie(newer, Buffer.from('newer'));
  one.cloud.files.recheck = true; await backUp(one); account.folder.delete(newer); return left.length;
}
test('a stop at any step of sending a changed file', async t => {
  const now = { ...FEW, [KEY]: 'changed, and longer' };
  const steps = await everyStep(t, { start: () => locked(t, ['Home PC'], FEW), go: async ({ list: [a] }) => { save(a, KEY, now[KEY]); await a.cloud.files.run(); }, check: ({ account }, a) => right(account, a, now) });
  assert.ok(steps > 15);
});
test('a stop at any step from the list made for the lock until the last file has its hidden name', async t => {
  const steps = await everyStep(t, {
    start: async () => { const made = await desk(t, ['Home PC'], FEW); made.account.since = made.account.asked.length; return made; }, from: what => what === 'list',
    go: async ({ list: [a] }) => { await (await lockIt(a)).done; await a.cloud.files.running; },
    check: ({ account }, a) => { assert.equal(account.row.locked, true); right(account, a, FEW); assert.equal(sent(account).length, 3, 'nothing is sent again'); },
  });
  assert.ok(steps > 20);
});
test('a stop at any step of taking an agent out of the cloud', async t => {
  const left = { [KEY]: FEW[KEY], 'memory/user.md': FEW['memory/user.md'] };
  await everyStep(t, {
    start: () => locked(t, ['Home PC'], FEW), go: async ({ list: [a] }) => { a.store.put('specialist', 'app-agent', { ...a.store.get('specialist', 'app-agent'), noCloud: true }); a.cloud.forget('app-agent'); await a.cloud.files.run(); }, from: what => !/list is written/.test(what),
    check: ({ account }, a) => right(account, a, left),
  });
});
test('another computer changes the same file at any moment while this one sends its own', async t => {
  let left = 0; const steps = await everyStep(t, {
    start: () => locked(t, ['Home PC', 'Laptop'], FEW), go: async ({ list: [a] }) => { save(a, KEY, 'changed on the Home PC'); await a.cloud.files.run(); },
    during: async ({ list: [, b] }) => { save(b, KEY, 'the Laptop has it too, longer'); await backUp(b); },
    check: async ({ account }, a) => { left += await afterAWeek(account, a); const either = ['changed on the Home PC', 'the Laptop has it too, longer'].find(text => { try { right(account, a, { ...FEW, [KEY]: text }); return true; } catch { return false; } }); if (!either) right(account, a, FEW); },
  });
  t.diagnostic(`${left} left for a week`); assert.ok(steps > 10); assert.ok(left <= 2, 'only when both entries are on their way at the same moment');
});
test('another computer changes a file at any moment while this one looks for missing ones: the newer one stays', async t => {
  const now = { ...FEW, [KEY]: 'changed on the Laptop' };
  await everyStep(t, {
    start: () => locked(t, ['Home PC', 'Laptop'], FEW), go: async ({ list: [a] }) => { a.cloud.files.recheck = true; await a.cloud.files.run(); },
    during: async ({ list: [, b] }) => { save(b, KEY, now[KEY]); await backUp(b); }, check: ({ account }, a) => { right(account, a, now); assert.equal(sent(account).length, 4, 'and only that one was sent'); },
  });
});
test('two computers give the files their hidden names at the same time', async t => {
  await everyStep(t, {
    start: async () => { const made = await desk(t, ['Home PC', 'Laptop'], FEW); made.list[0].cloud.files.names.look = async () => {}; await (await lockIt(made.list[0])).done; delete made.list[0].cloud.files.names.look; assert.ok(made.account.folder.has(MINE + KEY)); made.account.since = made.account.asked.length; return made; },
    go: async ({ list: [a] }) => { await a.cloud.files.run(); }, during: async ({ list: [, b] }) => { await b.tick(); await b.cloud.files.run(); },
    check: ({ account }, a) => { right(account, a, FEW); assert.equal(sent(account).length, 3); },
  });
});
