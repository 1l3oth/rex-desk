import test from 'node:test';
import assert from 'node:assert/strict';
import { userBinPath } from '../src/processes.js';

test('a Mac app started from the Dock still finds tools in ~/.local/bin and Homebrew', () => {
  const there = new Set(['/opt/homebrew/bin']);
  const result = userBinPath('/usr/bin:/bin:/usr/sbin:/sbin', '/Users/rex', folder => there.has(folder));
  assert.equal(result, '/Users/rex/.local/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin');
  assert.equal(userBinPath(result, '/Users/rex', folder => there.has(folder)), result);
});

test('on a Mac the full path of Claude Code is found, so the Agent SDK is always told where it is (L54)', async () => {
  const { unixCommand } = await import('../src/processes.js');
  const there = new Set(['/Users/rex/.local/bin/claude']);
  assert.equal(unixCommand('claude', { pathValue: '/usr/bin:/bin:/usr/sbin:/sbin', home: '/Users/rex', exists: file => there.has(file) }), '/Users/rex/.local/bin/claude');
  assert.equal(unixCommand('claude', { pathValue: '/usr/bin', home: '/Users/rex', exists: file => file === '/opt/homebrew/bin/claude' }), '/opt/homebrew/bin/claude');
  assert.equal(unixCommand('claude', { pathValue: '/custom/bin:/usr/bin', home: '/Users/rex', exists: file => file === '/custom/bin/claude' || file === '/Users/rex/.local/bin/claude' }), '/custom/bin/claude');
  assert.equal(unixCommand('claude', { pathValue: '/usr/bin', home: '/Users/rex', exists: () => false }), '');
});
