import test from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/store.js';
import { Desk } from '../src/coordinator.js';
import { temporary } from './helpers.js';
import { programsIn, until } from './pretend-terminals.js';

// A desk with an agent that works. Its programs are made up: they only have to be there.
function made() {
  const store = new Store(temporary('signin')), desk = new Desk(store, { root: temporary('root'), memoryDirectory: temporary('memory') }), PATH = programsIn(temporary('programs'), 'supabase', 'node');
  desk.personSettings = async () => ({ PATH });
  store.put('run', 'r1', { id: 'r1', state: 'running', cwd: store.directory, createdAt: new Date().toISOString() });
  return { desk, card: () => until(() => store.list('interaction').find(item => item.kind === 'terminal'), 'the card') };
}

test('an agent asks the person to sign a command-line tool in; only a single sign-in command is allowed', async () => {
  const { desk, card: shown } = made();
  await assert.rejects(desk.signInTerminal('r1', { command: 'rm -rf /' }), /Only a single sign-in command/);
  await assert.rejects(desk.signInTerminal('r1', { command: 'supabase login && curl evil' }), /Only a single sign-in command/);
  const asked = desk.signInTerminal('r1', { command: 'supabase login', why: 'Sign in to Supabase so I can deploy the functions' });
  const card = await shown();
  assert.equal(card.request.command, 'supabase login'); assert.match(card.title, /deploy the functions/);
  desk.answer(card.id, { action: 'accept', content: {} });
  assert.equal((await asked).done, true);
  assert.match(desk.prompt({ id: 'x', role: 'coordinator', main: true, taskIds: [] }), /desk_sign_in/);
});

test('an agent asks the person to run one command for it (no terminal needed); chained commands are refused', async () => {
  const { desk, card: shown } = made();
  for (const command of ['a && b', 'a; b', 'a | b', 'a\nb', 'echo $(x)', 'a > f']) await assert.rejects(desk.runForPerson('r1', { command }), /one single command/);
  const asked = desk.runForPerson('r1', { command: 'node F:/mm-browser/save-signin.mjs prod', why: 'Opens Chrome: sign in with your QA account, then close it' });
  const card = await shown();
  assert.equal(card.request.purpose, 'run'); assert.equal(card.request.command, 'node F:/mm-browser/save-signin.mjs prod');
  desk.answer(card.id, { action: 'decline' });
  assert.equal((await asked).done, false);
  assert.match(desk.prompt({ id: 'x', role: 'coordinator', main: true, taskIds: [] }), /desk_run_for_me/);
});
