import test from 'node:test';
import assert from 'node:assert/strict';
import { AgentProfiles } from '../src/agents.js';
import { Store } from '../src/store.js';
import { temporary } from './helpers.js';

test('an account check still running when the desk closes ends as a failed read, never as an error nothing catches', async () => {
  const store = new Store(temporary('accounts-closed')), agents = new AgentProfiles(store);
  agents.status = () => new Promise(() => {});
  const read = agents.overview({ wait: 50 });
  store.close();
  await assert.rejects(read, /database is not open/);
});
