// A computer whose sign-in was ended from another one, with its desk still open: signed in again, its cloud copy goes on at once.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MARKER } from './fake-account.js';
import { until } from './locked-desk.js';
import { LINA, newComputer, OWN } from './new-computer.js';

const cloudOf = at => at.app.store.cloud, status = at => cloudOf(at).status();
const connected = at => until(() => cloudOf(at).state === 'connected', 'the cloud copy goes on within seconds');
const write = (at, id) => at.app.store.put('task', id, { id, title: `Written here ${MARKER}`, status: 'todo' });
// A desk that goes to a copy of its own, open or locked.
async function laptop(t, { locked = false, ...more } = {}) {
  const at = await newComputer(t, { locked, ...more });
  if (locked) { await at.signIn(); assert.deepEqual(await at.join('key', { key: at.key }), { step: 'in' }); await at.join('open', { passphrase: OWN, staySignedIn: true }); await at.arrived(); }
  else { at.account.remove(); await at.signIn(); await at.post('create', { passphrase: OWN, staySignedIn: true }); }
  await connected(at); return at;
}
async function ended(at) {
  at.signedOut(); write(at, 'local:20'); await until(() => status(at).accountNote, 'it hears that its sign-in ended');
  assert.equal(cloudOf(at).ready, false); assert.equal(status(at).account, null); assert.ok(status(at).pending);
}
const login = async at => { at.rested(); assert.equal((await at.signIn()).workspace, 'here'); assert.equal((await at.post('login', { email: LINA, passphrase: OWN })).body.current?.email, LINA); };
const settings = async (at, email = LINA) => { at.rested(); const { body } = await at.page('/api/net/sign-in', { method: 'POST' }); await at.server.browser(body.url, email); };
async function goesOn(at, { early = 0 } = {}) {
  await connected(at); assert.equal(at.who.early, early, 'no key is asked for too soon'); await until(() => !status(at).pending, 'what waited goes up'); assert.equal(status(at).accountNote, ''); assert.equal(status(at).account.url, status(at).url); assert.equal(cloudOf(at).files.hosted(), true);
}

for (const locked of [false, true]) {
  const copy = locked ? 'a locked copy' : 'an open copy';
  test(`${copy}: signed out from another computer and in again at the open desk`, async t => {
    const at = await laptop(t, { locked }), url = at.account.row.url; at.paced(); await ended(at); await login(at); await goesOn(at); assert.equal(status(at).url, url);
    // And once more: nothing is left over from the time before.
    await ended(at); await login(at); await goesOn(at);
  });
  test(`${copy}: the app stops in between`, async t => {
    const at = await laptop(t, { locked }); await ended(at); await at.restart(); await login(at); await goesOn(at);
  });
  test(`${copy}: signed in again in Settings`, async t => {
    const at = await laptop(t, { locked }); await ended(at); assert.deepEqual((await at.page('/api/billing')).body, { signedIn: false });
    at.paced(); await settings(at); await goesOn(at);
  });
}

test('a key was given a moment ago, so the look at the account comes later: the desk opens and its copy follows', async t => {
  const at = await laptop(t, { locked: true }); at.paced(); await ended(at); at.rested(); await at.signIn(); await at.post('account-forget', { keepHalf: true });
  assert.equal((await at.signIn()).reason, 'SLOW_DOWN'); assert.equal((await at.post('login', { email: LINA, passphrase: OWN })).body.current?.email, LINA); at.rested(); cloudOf(at).account.lastTry -= 5000; await goesOn(at, { early: at.who.early });
});

for (const locked of [false, true]) test(`${locked ? 'a locked' : 'an open'} copy, nothing waits: the account says first that the sign-in ended, and signed in again it goes on at once`, async t => {
  const at = await laptop(t, { locked }), cloud = cloudOf(at); await until(() => !cloud.files.running && !status(at).pending, 'all is up there'); at.signedOut();
  await assert.rejects(cloud.account.place(), { status: 401 });
  assert.ok(status(at).accountNote); assert.equal(cloud.ready, false, 'its key may have ended too, so it does not count until the cloud took it'); await login(at); await goesOn(at);
});
test('the sign-in ended and the key of the copy still works: the copy goes on with it', async t => {
  const at = await laptop(t), cloud = cloudOf(at); await until(() => !cloud.files.running && !status(at).pending, 'all is up there'); at.server.sessions.clear();
  await assert.rejects(cloud.account.place(), { status: 401 }); write(at, 'local:21');
  await connected(at); await until(() => !status(at).pending, 'what is new still goes up'); assert.ok(status(at).accountNote);
});

test('signed out here in Settings and in again: the same copy, and nothing of the sign-in was kept in between', async t => {
  const at = await laptop(t), { account } = cloudOf(at), { token } = account.saved, url = status(at).url; await at.page('/api/database/account-signout', { method: 'POST' });
  const kept = JSON.parse(at.app.store.decrypt(readFileSync(account.file, 'utf8'))); assert.deepEqual([kept.url, Object.keys(kept.user), JSON.stringify(kept).includes(token)], [url, ['id'], false]); assert.equal(status(at).accountNote, '');
  assert.deepEqual((await at.page('/api/billing')).body, { signedIn: false }); await settings(at); await until(() => status(at).account, 'signed in again'); await goesOn(at);
});

for (const [where, again] of [['at the door', login], ['in Settings', settings]]) {
  test(`a computer that forgot its copy with an older version finds it again: signed in ${where}`, async t => {
    const at = await laptop(t); at.paced(); await ended(at); cloudOf(at).account.leaveCopy(); assert.equal(cloudOf(at).account.was, null); await again(at); await goesOn(at);
  });
  test(`the copy was made anew at another place meanwhile: signed in ${where}`, async t => {
    const at = await laptop(t, { locked: true }), before = at.account.row.url; at.paced(); await ended(at);
    assert.equal((await at.home.switcher.startAgain()).ok, true); await until(() => !at.home.switcher.job, 'Home PC is done'); assert.notEqual(at.account.row.url, before);
    await again(at); await until(() => status(at).url === at.account.row.url, 'it follows'); await goesOn(at);
  });
  test(`the same with an older version that forgot whose copy it was: signed in ${where}`, async t => {
    const at = await laptop(t, { locked: true }), before = at.account.row.url; await ended(at); cloudOf(at).account.leaveCopy();
    assert.equal((await at.home.switcher.startAgain()).ok, true); await until(() => !at.home.switcher.job, 'Home PC is done'); assert.notEqual(at.account.row.url, before);
    for (const one of at.account.sessions) delete one.hand; // No other computer of hers is signed in any more.
    await again(at); await until(() => status(at).url === at.account.row.url, 'the mail address of the desk is hers, so it follows'); await goesOn(at);
  });
}

for (const [what, name] of [['another mail address', 'lina.before@example.com'], ['no mail address', '']]) test(`the same at a desk with ${what}: her other computer shows that the copy is hers`, async t => {
  const at = await laptop(t, { locked: true }), before = at.account.row.url; await ended(at); cloudOf(at).account.leaveCopy(); cloudOf(at).store.auth.name = name;
  assert.equal((await at.home.switcher.startAgain()).ok, true); await until(() => !at.home.switcher.job, 'Home PC is done'); assert.notEqual(at.account.row.url, before);
  await settings(at); await until(() => status(at).url === at.account.row.url, 'it follows'); await goesOn(at);
});

test('somebody else is signed in when a desk whose copy moved before starts again: he does not get its address', async t => {
  const at = await laptop(t, { locked: true }), before = at.account.row.url, theirs = 'libsql://copy-of-tom.example.invalid', place = { url: theirs, locked: false, no: 1, recovery: [], goneBy: '', locking: null };
  at.strangers.set('tom@example.com', (route, answer) => answer(/sync\/database/.test(route) ? { ...place, authToken: 'key-of-tom' } : /sync\/place/.test(route) ? place : { on: false, devices: [], files: [] }));
  await ended(at); assert.equal((await at.home.switcher.startAgain()).ok, true); await until(() => !at.home.switcher.job, 'Home PC is done'); await settings(at); await until(() => status(at).url === at.account.row.url, 'it follows'); await goesOn(at); const { url } = status(at); assert.notEqual(url, before);
  await ended(at); cloudOf(at).account.leaveCopy(); await settings(at, 'tom@example.com'); await until(() => status(at).account?.email === 'tom@example.com', 'he is signed in');
  await at.restart(); assert.equal((await at.post('login', { email: LINA, passphrase: OWN })).body.current?.email, LINA); await until(() => at.app.store?.cloud, 'the desk is open');
  assert.equal(cloudOf(at).account.saved.user.email, 'tom@example.com'); assert.equal(cloudOf(at).account.saved.url || '', ''); assert.equal(cloudOf(at).files.hosted(), false);
  await at.page('/api/database/account-signout', { method: 'POST' }); await settings(at); await goesOn(at); assert.equal(status(at).url, url);
});

// Somebody else signs in here while the desk is on its way to the new place of its copy. seen: what his sign-in holds right after the move.
function swapped(cloud) {
  const { account } = cloud, moveTo = cloud.moveTo.bind(cloud), swap = () => { if (account.saved.token !== 'token-of-tom') account.save({ token: 'token-of-tom', expiresAt: account.saved.expiresAt, user: { id: 'tom', email: 'tom@example.com', name: 'Tom' } }, {}); }, noted = { swap, before: () => {} };
  cloud.moveTo = async (...given) => { noted.before(); await moveTo(...given); noted.seen = { who: account.saved?.user.email, url: account.saved?.url || '', foreign: cloud.switcher.foreign }; }; return noted;
}
const HIS = { who: 'tom@example.com', url: '', foreign: true };

test('somebody else signs in at the moment the desk moves to its new copy: he does not get its address', async t => {
  const at = await laptop(t, { locked: true }), before = at.account.row.url; await ended(at); assert.equal((await at.home.switcher.startAgain()).ok, true); await until(() => !at.home.switcher.job, 'Home PC is done'); assert.notEqual(at.account.row.url, before);
  const noted = swapped(cloudOf(at)); noted.before = noted.swap; await settings(at); await until(() => noted.seen, 'it has moved'); assert.deepEqual(noted.seen, HIS);
});

test('somebody else signs in while the account answers this computer that its new copy counts: he does not get its address', async t => {
  const at = await laptop(t, { locked: true }), cloud = cloudOf(at), { account } = cloud, noted = swapped(cloud), lockDone = account.lockDone.bind(account), url = at.account.row.url;
  account.lockDone = async given => { const place = await lockDone(given); noted.swap(); return place; };
  assert.equal((await cloud.switcher.startAgain()).ok, true); await until(() => noted.seen, 'it has moved'); assert.notEqual(at.account.row.url, url); assert.deepEqual(noted.seen, HIS);
});

for (const forgot of [false, true]) test(`somebody else signs in at the open desk${forgot ? ' that forgot whose copy it has with an older version' : ''}: nothing of the two accounts is mixed`, async t => {
  const at = await laptop(t), url = at.account.row.url, theirs = 'libsql://copy-of-tom.example.invalid', asked = [], place = { url: theirs, locked: true, no: 1, print: 'print-of-tom', recovery: [], goneBy: '', locking: null };
  at.strangers.set('tom@example.com', (route, answer) => { asked.push(route); return answer(/sync\/database/.test(route) ? { ...place, authToken: 'key-of-tom' } : /sync\/place/.test(route) ? place : { on: false, devices: [{ id: 'd1', desk: 'x', node: 'his-pc', key: 'his-key', proof: 'not-of-this-desk' }], files: [] }); });
  await ended(at); if (forgot) cloudOf(at).account.leaveCopy(); await settings(at, 'tom@example.com');
  await until(async () => (await at.page('/api/billing')).body.email === 'tom@example.com', 'he is signed in'); await new Promise(resolve => { setTimeout(resolve, 400); });
  assert.equal(cloudOf(at).lock, 0, 'his lock is not the lock of this desk'); assert.equal(status(at).url, url); assert.equal(cloudOf(at).files.hosted(), false); // The key of his own copy only says that it is another one.
  assert.deepEqual(asked.filter(route => /sync|files|hand-key/.test(route) && !(forgot && route === 'POST /v1/sync/database')), []);
  const { switcher } = cloudOf(at), { now } = switcher; switcher.now = () => Date.now() + 200000; await cloudOf(at).retry(); await switcher.turn(); switcher.now = now; assert.equal(cloudOf(at).lock, 0, 'not at a later look either');
  await login(at); await goesOn(at); assert.equal(status(at).url, url);
});
