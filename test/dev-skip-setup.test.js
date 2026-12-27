import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { devSkipSetup } from '../src/dev-setup.js';
import { createApp } from '../src/server.js';
import { welcomeFor } from '../ui/src/features/welcome/who.ts';

test('REX_DEV_SKIP_SETUP is on only for a dev run, never for the installed app', () => {
  assert.equal(devSkipSetup({}), false, 'off by default');
  assert.equal(devSkipSetup({ REX_DEV_SKIP_SETUP: '1' }), true);
  assert.equal(devSkipSetup({ REX_DEV_SKIP_SETUP: 'true' }), false, 'only the exact value 1');
  assert.equal(devSkipSetup({ REX_DEV_SKIP_SETUP: '1', REX_DESK_EXE: 'C:/Program Files/Rex Desk/Rex Desk.exe' }), false, 'installed app ignores it');
  assert.equal(devSkipSetup({ REX_DEV_SKIP_SETUP: '1', REX_DESK_VERSION: '0.0.142' }), false, 'installed app ignores it');
});

test('the page is told setup is skipped only while the switch is on, and nothing is saved', async () => {
  const state = async () => {
    const app = await createApp({ dataDirectory: mkdtempSync(path.join(os.tmpdir(), 'rex-desk-devskip-')), port: 0 });
    try { return await (await fetch(app.address + '/api/state')).json(); } finally { await app.close(); }
  };
  try {
    process.env.REX_DEV_SKIP_SETUP = '1';
    const on = await state();
    assert.equal(on.devSkipSetup, true);
    assert.equal(on.config.tourDismissed, false, 'tourDismissed is not saved, so turning the switch off brings setup back');
    process.env.REX_DESK_EXE = 'C:/Program Files/Rex Desk/Rex Desk.exe';
    assert.equal((await state()).devSkipSetup, undefined, 'installed app ignores it');
    delete process.env.REX_DESK_EXE;
    delete process.env.REX_DEV_SKIP_SETUP;
    assert.equal((await state()).devSkipSetup, undefined, 'off: setup opens as before');
  } finally { delete process.env.REX_DEV_SKIP_SETUP; delete process.env.REX_DESK_EXE; }
});

test('the welcome stops before opening when the page says setup is skipped', () => {
  const source = readFileSync(new URL('../ui/src/features/welcome/gate.tsx', import.meta.url), 'utf8');
  assert.match(source, /const fresh = Boolean\(welcomeFor\(snap\)\)/, 'one rule decides who is welcomed');
  const config = { tourDismissed: false };
  assert.equal(welcomeFor({ config, devSkipSetup: true }), '', 'the switch is checked before the welcome starts');
  assert.equal(welcomeFor({ config }), 'all', 'without the switch a new desk is still welcomed');
  assert.match(source, /if \(snap\?\.devSkipSetup\) return <div className="dev-skip-note">/);
});
