import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { chromium } from 'playwright';
import { createApp } from '../src/server.js';
import { Store } from '../src/store.js';
import { Storage } from '../src/storage.js';
import { temporary } from './helpers.js';

const at = days => new Date(Date.now() - days * 86400000).toISOString();
// A desk with old raw output between its messages, and some that is not old enough.
function filled(rows, { old = false } = {}) {
  const directory = temporary('raw-output'), file = path.join(directory, 'desk.sqlite');
  if (old) { const db = new DatabaseSync(file); db.exec('PRAGMA auto_vacuum=NONE; CREATE TABLE before_it (n INTEGER)'); db.close(); }
  const store = new Store(directory), add = store.db.prepare('INSERT INTO events(run_id,kind,visible,value,created_at,uid) VALUES(?,?,?,?,?,?)'), raw = JSON.stringify({ text: 'x'.repeat(20000) });
  store.db.exec('BEGIN'); for (let i = 0; i < rows; i++) { add.run('r', 'agent-raw', 0, raw, at(60), `a.${i}`); add.run('r', 'human-message', 1, JSON.stringify({ text: `message ${i}` }), at(60), `b.${i}`); }
  for (let i = 0; i < 5; i++) add.run('r', 'agent-operation', 0, raw, at(20), `c.${i}`); store.db.exec('COMMIT');
  const storage = new Storage({ store }); storage.runHere = async () => ({ total: 1e9 }); storage.noWorker = true;
  return { directory, file, store, storage };
}
const count = (db, where) => Number(db.prepare(`SELECT count(*) AS n FROM events WHERE ${where}`).get().n);
const whole = (db, rows) => { assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok'); assert.equal(count(db, "visible=1 AND json_extract(value,'$.text') LIKE 'message %'"), rows, 'every message stays'); assert.equal(count(db, "kind='agent-operation'"), 5, 'what is not 30 days old stays'); };

test('raw output is cleared in small steps: the desk goes on working in between, and the space comes back', async () => {
  const { store, storage } = filled(1500), ran = [], exec = store.db.exec.bind(store.db); store.db.exec = sql => { ran.push(sql); return exec(sql); };
  store.moveLogElsewhere(); let turns = 0, half = 0; const timer = setInterval(() => { turns++; store.put('note', `n${turns}`, { id: `n${turns}` }); const left = count(store.db, "kind='agent-raw'"); if (left && left < 1500) half++; }, 5);
  const done = await storage.clean('raw-output'); clearInterval(timer);
  assert.ok(turns > 20 && half > 3, `${turns} turns, ${half} while part of it was gone`); assert.deepEqual(ran.filter(sql => /VACUUM\b/.test(sql) && !/incremental_vacuum/.test(sql)), [], 'the file is never written anew');
  assert.equal(count(store.db, "kind='agent-raw'"), 0); whole(store.db, 1500); assert.ok(store.get('note', `n${turns}`));
  assert.ok(done.freed > 25e6 && done.kept < 1e6, JSON.stringify(done)); assert.equal(done.running, false); assert.equal(Number(store.db.prepare('PRAGMA freelist_count').get().freelist_count) < 50, true); store.close();
});

test('a database from before incremental mode keeps its size, says so, and uses the room again', async () => {
  const { store, storage } = filled(300, { old: true }); assert.equal(store.db.prepare('PRAGMA auto_vacuum').get().auto_vacuum, 0); const pages = () => Number(store.db.prepare('PRAGMA page_count').get().page_count), before = pages();
  const done = await storage.clean('raw-output'); assert.equal(count(store.db, "kind='agent-raw'"), 0); whole(store.db, 300); assert.equal(done.freed, 0); assert.ok(done.kept > 5e6, JSON.stringify(done));
  for (let i = 0; i < 200; i++) store.put('note', `n${i}`, { id: `n${i}`, text: 'y'.repeat(20000) }); assert.ok(pages() <= before + 5, `${before} pages, then ${pages()}`); store.close();
});

test('closed in the middle, the clean-up stops, nothing else is lost, and the next one does the rest', async () => {
  const { directory, store, storage } = filled(800); const work = storage.clean('raw-output'); while (count(store.db, "kind='agent-raw'") === 800) await new Promise(resolve => { setTimeout(resolve, 5); });
  store.close(); await work; const again = new Store(directory), left = count(again.db, "kind='agent-raw'"); assert.ok(left > 0 && left < 800, `${left} left`); whole(again.db, 800);
  const rest = new Storage({ store: again }); rest.runHere = async () => ({ total: 1e9 }); rest.noWorker = true; await rest.clean('raw-output'); assert.equal(count(again.db, "kind='agent-raw'"), 0); whole(again.db, 800); again.close();
});

test('killed in the middle, nothing else is lost', async () => {
  const { directory, store } = filled(1500); store.close();
  const code = `import { Store } from ${JSON.stringify(new URL('../src/store.js', import.meta.url).href)}; import { Storage } from ${JSON.stringify(new URL('../src/storage.js', import.meta.url).href)};
    const store = new Store(${JSON.stringify(directory)}), storage = new Storage({ store }); storage.runHere = async () => ({ total: 1 }); storage.noWorker = true; store.moveLogElsewhere(); setInterval(() => { const { n } = store.db.prepare("SELECT count(*) AS n FROM events WHERE kind='agent-raw'").get(); if (n < 1200) console.log('half'); }, 5); await storage.clean('raw-output');`;
  const script = path.join(directory, 'clear.mjs'); writeFileSync(script, code); const child = spawn(process.execPath, [script], { stdio: ['ignore', 'pipe', 'inherit'] }), gone = new Promise(resolve => { child.once('close', resolve); }); await Promise.race([new Promise(resolve => { child.stdout.once('data', resolve); }), gone]);
  child.kill('SIGKILL'); await gone; const again = new Store(directory), left = count(again.db, "kind='agent-raw'"); assert.ok(left > 0 && left < 1500, `${left} left`); whole(again.db, 1500); again.close();
});

test('closed after the output went and before its space was given back: the next start gives it back by itself', async () => {
  const { directory, store, storage } = filled(600), clicked = Date.now(); storage.giveBack = () => {}; storage.pause = () => new Promise(resolve => { setTimeout(resolve, 1); });
  void storage.clean('raw-output'); while (count(store.db, "kind='agent-raw'")) await new Promise(resolve => { setTimeout(resolve, 5); });
  store.close(); const again = new Store(directory), empty = () => Number(again.db.prepare('PRAGMA freelist_count').get().freelist_count), next = new Storage({ store: again }); next.runHere = async () => ({ total: 1e9 }); next.noWorker = true;
  assert.ok(empty() > 1000, `${empty()} empty pages were left behind`);
  again.db.prepare('INSERT INTO events(run_id,kind,visible,value,created_at,uid) VALUES(?,?,?,?,?,?)').run('r', 'agent-later', 0, '{}', new Date(clicked - 30 * 86400000 + 60000).toISOString(), 'later');
  const { freed } = await next.clearTick(clicked + 120000, { rest: 1 }); assert.ok(freed > 4e6, `${freed} freed`); assert.equal(empty(), 0); whole(again.db, 600);
  assert.equal(count(again.db, "kind='agent-later'"), 1, 'what was not old enough at the click stays'); assert.equal(await next.clearTick(clicked + 3600000), null, 'once'); again.close();
});

test('a click gives back every empty page; without a click none is', async () => {
  const { store, storage } = filled(300), empty = () => Number(store.db.prepare('PRAGMA freelist_count').get().freelist_count); store.db.exec("DELETE FROM events WHERE kind='agent-raw' AND sequence % 4 = 1");
  const left = empty(); assert.ok(left > 100, `${left}`); assert.equal(await storage.clearTick(), null); assert.equal(empty(), left);
  await storage.clean('raw-output'); assert.equal(empty(), 0); whole(store.db, 300); store.close();
});

test('when the old output cannot be read, the click says so instead of saying it is done', async () => {
  const { store, storage } = filled(10); store.chats.hidden = async () => null; await assert.rejects(storage.clean('raw-output'), /could not be read/); assert.equal(count(store.db, "kind='agent-raw'"), 10); assert.equal(storage.clearing, null); store.close();
});

test('on a very big desk the click gets its answer and the work goes on; a second click joins it', async () => {
  const { store, storage } = filled(400), first = await storage.clean('raw-output', Date.now(), { answerMs: 30 }); assert.equal(first.running, true); assert.ok(count(store.db, "kind='agent-raw'") > 0);
  const work = storage.clearing, second = await storage.clean('raw-output'); assert.ok(work); assert.equal(second.running, false); assert.ok(second.freed > 5e6); assert.equal(count(store.db, "kind='agent-raw'"), 0); assert.equal(storage.clearing, null); store.close();
});

test('a size counted while the output went is not kept as the new one', async () => {
  const { store, storage } = filled(50), total = 5; let count; storage.runHere = () => new Promise(resolve => { count = () => resolve({ usage: { total }, suggestions: [{ id: 'raw-output', bytes: 1e6, count: 50 }] }); });
  void storage.summary({ wait: false }); storage.forget(); count(); await new Promise(resolve => { setImmediate(resolve); });
  const next = await storage.summary({ wait: false }); assert.equal(next.usage.total, total); assert.equal(next.counting, true, 'it is counted again'); count(); await new Promise(resolve => { setImmediate(resolve); });
  assert.equal((await storage.summary({ wait: false })).counting, false); store.close();
});

// Agents in a turn, as the desk keeps them: a live entry and a run record.
function agents(desk) {
  const { store, storage } = desk, live = new Map(); storage.desk.live = live;
  return { start: (id, run = {}) => { store.put('run', id, { id, state: 'running', specialistId: id, ...run }); live.set(id, { controller: new AbortController() }); }, end: id => { live.delete(id); store.put('run', id, { ...store.get('run', id), state: 'finished' }); }, change: (id, state) => store.put('run', id, { ...store.get('run', id), state }) };
}
const soon = async (check, what) => { for (let i = 0; i < 300; i++) { if (await check()) return; await new Promise(resolve => { setTimeout(resolve, 25); }); } assert.fail(`${what} did not happen`); };

test('a clean-up waits for the turns that run at the click, not for later ones or one that waits for an answer', async () => {
  const desk = filled(40), { store, storage } = desk, work = agents(desk), raw = () => count(store.db, "kind='agent-raw'"), state = () => storage.summary({ wait: false });
  work.start('one'); work.start('clone', { shadowOf: 'one' }); work.start('room', { roomAgent: 'two', specialistId: '', roomId: 'r1' }); work.start('two', { specialistId: 'two' }); work.start('asks', { state: 'waiting' }); work.start('app', { inApp: true });
  const answer = await storage.clean('raw-output'); assert.equal(answer.waiting, 3, 'one agent in a room and in its chat is one'); assert.equal((await state()).waiting, 3); assert.equal((await storage.clean('raw-output')).waiting, 3, 'a second press joins');
  work.start('late'); work.end('one'); work.start('one'); await soon(() => storage.waitingFor() === 2, 'the countdown'); assert.equal(raw(), 40);
  work.change('clone', 'waiting'); await soon(() => storage.waitingFor() === 1, 'one that began to wait for an answer'); work.end('room'); await new Promise(resolve => { setTimeout(resolve, 700); }); assert.equal(raw(), 40); assert.equal(storage.waitingFor(), 1);
  let runs = 0; const drop = storage.dropRawOutput.bind(storage); storage.dropRawOutput = (...input) => { runs++; return drop(...input); };
  work.end('two'); await soon(async () => (await state()).cleared, 'the clean-up'); assert.equal(raw(), 0); assert.equal(runs, 1); assert.equal((await state()).waiting, 0); whole(store.db, 40); store.close();
});

test('the wait can be stopped, a closed desk forgets it, and with nobody working it clears at once', async () => {
  const desk = filled(40), { store, storage } = desk, work = agents(desk), raw = () => count(store.db, "kind='agent-raw'"); work.start('one');
  await storage.clean('raw-output'); const stopped = await storage.clean('raw-output', Date.now(), { stop: true }); assert.equal(stopped.waiting, 0); work.end('one'); await new Promise(resolve => { setTimeout(resolve, 900); }); assert.equal(raw(), 40);
  work.start('one'); await storage.clean('raw-output'); storage.close(); work.end('one'); await new Promise(resolve => { setTimeout(resolve, 900); }); assert.equal(raw(), 40); assert.equal(existsSync(storage.clearMark), false, 'nothing goes on after the next start');
  work.start('asks', { state: 'waiting' }); const done = await storage.clean('raw-output'); assert.equal(done.running, false); assert.equal(raw(), 0); whole(store.db, 40); store.close();
});

test('a clean-up that fails after its answer went out is kept as failed until the next one', async () => {
  const { store, storage } = filled(10), hidden = store.chats.hidden.bind(store.chats); let fail; store.chats.hidden = () => new Promise(resolve => { fail = () => resolve(null); });
  assert.equal((await storage.clean('raw-output', Date.now(), { answerMs: 20 })).running, true); fail(); await soon(async () => !storage.clearing, 'the end'); let now = await storage.summary({ wait: false }); assert.equal(now.clearFailed, true); assert.equal(now.cleared, null);
  storage.clearAt = 0; void storage.clearTick(); assert.equal(storage.clearing, null, 'it does not start again by itself: the page asks the person');
  store.chats.hidden = hidden; await storage.clean('raw-output'); now = await storage.summary({ wait: false }); assert.equal(now.clearFailed, false); assert.ok(now.cleared.freed + now.cleared.kept > 0); store.close();
});

// The desk after a restart, with a cloud that only counts what is queued for it.
function restarted(directory) {
  const store = new Store(directory), queued = []; store.cloud = { enabled: true, workspace: 'w', enqueue: sql => queued.push(sql), schedule() {} };
  const storage = new Storage({ store }); storage.runHere = async () => ({ total: 1e9 }); storage.noWorker = true; return { store, storage, queued: () => queued.filter(sql => sql.includes('rex_events') && !sql.includes('agent-operation')).length };
}

test('a clock that ran ahead at the click and was put right does not make the clean-up delete newer output', async () => {
  const { directory, store, storage } = filled(20); writeFileSync(storage.clearMark, JSON.stringify({ at: Date.now() + 60 * 86400000 })); store.close();
  const next = restarted(directory); await next.storage.clearTick(Date.now(), { rest: 1 }); assert.equal(count(next.store.db, "kind='agent-raw'"), 0); whole(next.store.db, 20); next.store.close();
  const wait = filled(20), work = agents(wait); work.start('one'); await wait.storage.clean('raw-output', Date.now() + 60 * 86400000); work.end('one'); await soon(() => wait.storage.ended, 'the clean-up after the wait'); whole(wait.store.db, 20); wait.store.close();
});

test('space that cannot be given back is tried three times, the cloud is asked once, and the page is told what stays', async () => {
  const { directory, store } = filled(300); store.close(); const one = restarted(directory), stuck = desk => { desk.storage.giveBack = () => {}; desk.storage.pause = async () => {}; }; stuck(one);
  const first = await one.storage.clean('raw-output'); assert.equal(first.stuck, true); assert.ok(first.kept > 5e6, JSON.stringify(first)); assert.equal(one.queued(), 1);
  let now = Date.now(); const tries = async desk => { let ran = 0; for (let i = 0; i < 6; i++) { now += 700000; if (await desk.storage.clearTick(now, { rest: 1 })) ran++; } return ran; };
  now += 700000; assert.ok(await one.storage.clearTick(now, { rest: 1 })); one.store.close();
  const two = restarted(directory); stuck(two); assert.equal(await tries(two), 1, 'the tries before the restart count'); assert.equal(one.queued() + two.queued(), 1, 'one cloud delete for one click'); assert.equal(existsSync(two.storage.clearMark), false);
  const { cleared, clearFailed } = await two.storage.summary({ wait: false }); assert.equal(clearFailed, false); assert.equal(cleared.stuck, true); assert.ok(cleared.kept > 5e6, 'what stays is told after the last try too'); whole(two.store.db, 300); two.store.close();
});

test('output that cannot be read is tried once after each start, three times in all; a new click starts anew', async () => {
  const { directory, store } = filled(10); store.close(); let queued = 0, ran = 0;
  for (let start = 0; start < 5; start++) {
    const desk = restarted(directory), read = desk.store.chats.hidden; desk.store.chats.hidden = async () => { ran++; return null; };
    if (!start) await assert.rejects(desk.storage.clean('raw-output')); else await desk.storage.clearTick(Date.now(), { rest: 1 }).catch(() => {});
    assert.equal(desk.storage.lastClearing().clearFailed, start < 3); queued += desk.queued(); desk.store.chats.hidden = read;
    if (start === 4) { await desk.storage.clean('raw-output'); assert.equal(count(desk.store.db, "kind='agent-raw'"), 0); assert.equal(desk.queued(), 1); }
    desk.store.close();
  }
  assert.equal(ran, 3); assert.equal(queued, 1);
});

const noPages = !existsSync(new URL('../public/app/index.html', import.meta.url)) && 'npm run build:ui first';
test('the Storage page asks with Delete, says Clearing now, and shows how it ended and the new size by itself', { skip: noPages }, async t => {
  const app = await createApp({ dataDirectory: temporary('raw-page'), port: 0, requireAccount: false, runnerFactory: () => ({ run: async () => ({}) }) }), browser = await chromium.launch(); t.after(async () => { await browser.close(); await app.close(); });
  const { store } = app, { storage } = app.desk, clean = storage.clean.bind(storage); let end; store.saveConfig({ ...store.config(), tourDismissed: true });
  store.db.prepare('INSERT INTO events(run_id,kind,visible,value,created_at,uid) VALUES(?,?,?,?,?,?)').run('r', 'agent-raw', 0, JSON.stringify({ text: 'x'.repeat(200000) }), at(60), 'one');
  storage.clean = (id, now, options) => clean(id, now, { ...options, answerMs: 50 }); storage.dropRawOutput = () => new Promise(resolve => { end = () => { store.db.exec("DELETE FROM events WHERE kind='agent-raw'"); resolve({ freed: 0, kept: 2 * 1024 * 1024 }); }; });
  const page = await browser.newPage({ locale: 'en-US', viewport: { width: 1280, height: 860 } }); await page.goto(`${app.address}/#/settings`); await page.locator('[data-st-section=storage]').click({ timeout: 60000 });
  const item = page.locator('.sg-clean').first(), button = item.locator('button'); await page.locator('[data-sg=clean][data-id=raw-output]:not([disabled])').click({ timeout: 30000 });
  assert.equal(await page.locator('[data-confirm=yes]').innerText(), 'Delete'); await page.locator('[data-confirm=yes]').click();
  await item.getByText('Clearing now…').waitFor({ timeout: 10000 }); assert.equal(await button.isDisabled(), true); end();
  await item.getByText('Cleared. Rex Desk keeps this 2.0 MB of your disk').waitFor({ timeout: 15000 }); assert.equal(await item.locator('.sg-clean-size').innerText(), 'Nothing'); assert.equal(await button.isDisabled(), true);
});

test('the Storage page says whom it waits for, lets the person stop, and tells the end and a late failure also when opened again', { skip: noPages }, async t => {
  const app = await createApp({ dataDirectory: temporary('raw-wait'), port: 0, requireAccount: false, runnerFactory: () => ({ run: async () => ({}) }) }), browser = await chromium.launch(); t.after(async () => { await browser.close(); await app.close(); });
  const { store } = app, { storage, live } = app.desk, clean = storage.clean.bind(storage); let end, fail; store.saveConfig({ ...store.config(), tourDismissed: true });
  store.db.prepare('INSERT INTO events(run_id,kind,visible,value,created_at,uid) VALUES(?,?,?,?,?,?)').run('r', 'agent-raw', 0, JSON.stringify({ text: 'x'.repeat(200000) }), at(60), 'one');
  storage.clean = (id, now, options) => clean(id, now, { ...options, answerMs: 50 }); storage.dropRawOutput = () => new Promise((resolve, reject) => { fail = () => reject(new Error('no')); end = () => { store.db.exec("DELETE FROM events WHERE kind='agent-raw'"); resolve({ freed: 9 * 1024 * 1024, kept: 2 * 1024 * 1024, stuck: true }); }; });
  const tidy = storage.hiddenTick.bind(storage); storage.hiddenTick = async () => null;
  const start = id => { store.put('run', id, { id, title: id, role: 'worker', state: 'running', specialistId: id }); live.set(id, { controller: new AbortController() }); }, stop = id => { live.delete(id); store.put('run', id, { ...store.get('run', id), state: 'finished' }); };
  const show = async () => { const page = await browser.newPage({ locale: 'en-US', viewport: { width: 1280, height: 860 } }); await page.goto(`${app.address}/#/settings`); await page.locator('[data-st-section=storage]').click({ timeout: 60000 }); const item = page.locator('.sg-clean').first(); return { page, item, says: text => item.getByText(text).waitFor({ timeout: 20000 }), press: async () => { await page.locator('[data-sg=clean][data-id=raw-output]:not([disabled])').click({ timeout: 30000 }); await page.locator('[data-confirm=yes]').click(); } }; };
  start('w1'); start('w2'); const one = await show(); await one.press(); await one.says('Waiting for 2 agents to finish. It starts by itself.'); stop('w1'); await one.says('Waiting for 1 agent to finish. It starts by itself.');
  await one.item.getByRole('button', { name: 'Cancel' }).click(); await one.item.getByRole('button', { name: 'Clean up' }).waitFor({ timeout: 20000 }); assert.equal(storage.waitingFor(), 0); assert.equal(await one.item.locator('.sg-done').count(), 0);
  await one.press(); await one.says('Waiting for 1 agent to finish.'); await one.page.close(); const two = await show(); await two.says('Waiting for 1 agent to finish.'); stop('w2'); await two.says('Clearing now…'); fail(); await two.says('Not all of it was cleared. Try again.'); await two.page.close();
  const three = await show(); await three.says('Not all of it was cleared. Try again.'); await three.press(); await three.says('Clearing now…'); await three.page.close(); end();
  const four = await show(); await four.says('Cleared. Rex Desk keeps this 2.0 MB of your disk'); assert.equal(await four.item.locator('.sg-clean-size').innerText(), 'Nothing'); await four.page.close();
  // The daily tidy took the rest after a failure: nothing is left to try again.
  store.db.prepare('INSERT INTO events(run_id,kind,visible,value,created_at,uid) VALUES(?,?,?,?,?,?)').run('r', 'agent-raw', 0, JSON.stringify({ text: 'x'.repeat(200000) }), at(60), 'two'); storage.forget();
  const five = await show(); await five.press(); await five.says('Clearing now…'); fail(); await five.says('Not all of it was cleared. Try again.'); await five.page.close(); await tidy(Date.now(), { rest: 1 }); storage.forget();
  const six = await show(); await six.says('Nothing'); assert.equal(await six.item.locator('.sg-done').count(), 0);
});
