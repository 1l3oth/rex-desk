import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { failedText, noteItems, whyUnreachable } from '../ui/src/lib/update.ts';

test('release notes become one list item per change, from a paragraph or from lines', () => {
  assert.deepEqual(noteItems('Faster start. The app shows why it stopped! Version 2 of sync.'), ['Faster start', 'The app shows why it stopped!', 'Version 2 of sync']);
  assert.deepEqual(noteItems('- Move folders\n- Keep files safe.\n\n* Reopens after an update'), ['Move folders', 'Keep files safe', 'Reopens after an update']);
  assert.deepEqual(noteItems('Settings > Folders: e.g. a path. Done'), ['Settings > Folders: e.g. a path', 'Done']);
  assert.deepEqual(noteItems(''), []);
});

test('an update press that cannot reach the server shows the reason the server gives once it answers', async () => {
  const lost = new Error('Cannot reach your computer. Trying again.');
  let calls = 0;
  const answers = async () => { calls++; if (calls < 2) throw lost; return { update: { problem: 'The C: drive is almost full (40 MB free).' } }; };
  assert.equal(await whyUnreachable(answers, lost, { pause: 1 }), 'The C: drive is almost full (40 MB free).');
  assert.match(await whyUnreachable(async () => { throw lost; }, lost, { tries: 2, pause: 1 }), /^Rex Desk is not answering\. The drive may be full/);
  assert.equal(await whyUnreachable(answers, new Error('Rex Agent is still working.')), 'Rex Agent is still working.', 'other errors stay as they are');
});

test('the card names the program that kept a file of Rex Desk open and the one thing to do', () => {
  const stopped = 'a file of Rex Desk is still open in another program', text = inTheWay => failedText({ version: '0.3.0', why: 'not-installed', stopped, inTheWay });
  assert.equal(text({ name: 'Paper Notes', close: true }), 'A file of Rex Desk was still open in Paper Notes, so the update stopped. Close Paper Notes, then try again.');
  assert.equal(text({ name: 'node.exe', close: false }), 'A file of Rex Desk was still open in node.exe, so the update stopped. Restart the computer, then try again.');
  assert.equal(text({ name: '', close: false }), 'A file of Rex Desk was still open in another program, so the update stopped. Restart the computer, then try again.');
  assert.equal(failedText({ version: '0.3.0', why: 'gone', inTheWay: { name: 'Paper Notes', close: true } }), 'The downloaded installer is gone, so the update could not run. Check for updates to download it again.');
});

test('the update card has a state for an install antivirus blocked, with a button to the installer folder', () => {
  const card = readFileSync(new URL('../ui/src/components/update.tsx', import.meta.url), 'utf8'), lib = readFileSync(new URL('../ui/src/lib/update.ts', import.meta.url), 'utf8');
  assert.match(card, /did not install/); assert.match(card, /onClick=\{\(\) => run\(\(\) => revealInstaller\(api, \{ version, failed: broke \}\)\)\}>\{t`Install manually`\}/);
  assert.match(lib, /api<\{ opened\?: boolean; folder\?: string \}>\('\/update\/reveal'/);
});

test('an install security software blocked gets its own view: no progress bar, the steps, Show installer and Try again', () => {
  const card = readFileSync(new URL('../ui/src/components/update.tsx', import.meta.url), 'utf8');
  const view = card.slice(card.indexOf('function Blocked('), card.indexOf('function Foot('));
  assert.match(card, /if \(failed\?\.why === 'blocked'\) return .*<Blocked /);
  for (const text of ['This computer blocked the update', 'Run anyway or Allow', 'Run as administrator', 'IT team', 'Show installer', 'Try again']) assert.ok(view.includes(text), text);
  assert.doesNotMatch(view, /progressbar|uc-bar/);
});

test('the folder path after Explorer could not open stays on the card until it is dismissed or Install manually works', async () => {
  const { revealInstaller, revealNote, updateLater, cardState } = await import('../ui/src/lib/update.ts');
  const saved = globalThis.localStorage, store = new Map();
  globalThis.localStorage = { getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, String(value)), removeItem: key => store.delete(key) };
  try {
    await revealInstaller(async () => ({ opened: false, folder: String.raw`D:\O'Brien\Rex Desk\updates` }), { version: '0.3.0' });
    assert.equal(cardState().error, String.raw`Rex Desk could not open the folder. Open it yourself: D:\O'Brien\Rex Desk\updates`);
    assert.equal(revealNote('0.3.0'), cardState().error, 'kept for this version, so a card refresh shows it again');
    assert.equal(revealNote('0.4.0'), '', 'not for another version');
    await revealInstaller(async () => ({ opened: true }), { version: '0.3.0' });
    assert.equal(revealNote('0.3.0'), '', 'a retry that opened the folder clears it');
    assert.match(cardState().hint, /The installer is selected in the window that opened/);
    await revealInstaller(async () => ({ opened: false, folder: 'D:/x' }), { version: '0.3.0' });
    updateLater('0.3.0');
    assert.equal(revealNote('0.3.0'), '', 'dismissing the card clears it');
  } finally { globalThis.localStorage = saved; }
});
