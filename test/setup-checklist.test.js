import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setupSteps, setupShows } from '../ui/src/lib/setup.ts';

const done = steps => Object.fromEntries(steps.map(step => [step.id, step.done]));

test('a brand new person starts with nothing ticked, and each step ticks from what Rex Desk already knows', () => {
  const fresh = setupSteps({ runs: [], specialists: [{ kind: 'main' }], rooms: [] }, {});
  assert.deepEqual(done(fresh), { account: false, ai: false, hello: false, work: false, agent: false, task: false, extras: false });
  const snap = {
    computer: 'pc1', account: { email: 'me@example.com' }, runs: [{ role: 'coordinator', main: true, computer: 'pc1' }], config: { repositories: [] },
    specialists: [{ kind: 'main' }, { kind: 'specialist', name: 'Writer', project: '' }], teamTasks: [{ state: 'done' }],
    rooms: [{ id: 'r' }], devices: { remote: true }, cloudSync: { on: true }, update: { supported: true, available: false },
  };
  const all = setupSteps(snap, { accounts: { claude: { profiles: [{ loggedIn: true }] } } });
  assert.equal(setupShows(all, { hidden: false, shown: false }), false, 'all done: the list goes away');
  assert.equal(setupShows(all, { hidden: false, shown: true }), true, '/setup shows it even when all is done');
  assert.ok(all.every(step => step.done), 'a named workspace agent counts as added work');
  assert.ok(all.filter(step => !step.done).length === 0);
  const elsewhere = setupSteps({ computer: 'pc2', runs: [{ role: 'coordinator', main: true, computer: 'pc1' }] }, {});
  assert.equal(elsewhere.find(step => step.id === 'hello').done, false, 'a Rex Agent chat on another computer does not count here');
});

test('the list hides when closed, and /setup opens it again', () => {
  const steps = setupSteps({ runs: [], specialists: [], rooms: [] }, {});
  assert.equal(steps.length, 7);
  assert.equal(setupShows(steps, { hidden: false, shown: false }), true, 'a new person sees it');
  assert.equal(setupShows(steps, { hidden: true, shown: false }), false, 'closed: it stays hidden');
  const view = readFileSync(new URL('../ui/src/components/chat/setup.tsx', import.meta.url), 'utf8');
  assert.match(view, /show: \(\) => \{ write\(HIDDEN, false\); write\(OPEN, true\); set\(\{ hidden: false, open: true, shown: true \}\); \}/, '/setup opens it again, open');
  assert.match(view, /t`\$\{done\} of \$\{steps\.length\} done`/);
  assert.match(view, /\{t`Do it for me`\}/);
});
