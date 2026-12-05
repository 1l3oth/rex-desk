import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { Store } from '../src/store.js';
import { Toolbox } from '../src/toolbox.js';
import { toolsOff, setItemTeam, setHookTeam, addTeamHook, hooksForAgent, placeInstalled, marketList, worksWith } from '../src/market.js';
import { skillCall } from '../src/coordinator.js';
import { LIGHT_TOOLS, lightCall } from '../src/local-runner.js';
import { createApp } from '../src/server.js';

// L434: the Market is a store. Every item is on for all teams or only one team (the agents of one project), each says which AIs
// can use it, ready-made skills install with one click, and team packs have their slot. No AI runs here: installs are stubbed.
const temp = name => mkdtempSync(path.join(os.tmpdir(), `rex-mk-${name}-`));
const team = (db, id, slug) => db.put('specialist', id, { id, name: id, projectSlug: slug });

test('an item for one team is off for every agent outside it, and back on for all when set to All teams', () => {
  const db = new Store(temp('scope'));
  team(db, 'dara', 'shop'); team(db, 'sophea', 'blog');
  setItemTeam(db, 'skill:pdf', 'shop'); setItemTeam(db, 'mcp:stripe', 'Shop');
  assert.ok(!toolsOff(db, 'dara').has('skill:pdf') && !toolsOff(db, 'dara').has('mcp:stripe'), 'the shop agent keeps both');
  assert.ok(toolsOff(db, 'sophea').has('skill:pdf') && toolsOff(db, 'sophea').has('mcp:stripe'), 'the blog agent does not get them');
  assert.ok(toolsOff(db, 'main').has('skill:pdf'), 'an agent with no team does not get a team-only item');
  setItemTeam(db, 'skill:pdf', '');
  assert.ok(!toolsOff(db, 'sophea').has('skill:pdf'), 'All teams again');
  assert.throws(() => setItemTeam(db, 'mcp:rex_desk', 'shop'), /always on/);
  assert.throws(() => setItemTeam(db, 'skill:pdf', 'not a team!'), /Unknown team/);
  db.close();
});

test('a hook for one team leaves the shared settings file and goes only into that team\'s Claude Code sessions', () => {
  const home = temp('hooks'), db = new Store(temp('hooks-db')), toolbox = new Toolbox({ home });
  team(db, 'dara', 'shop'); team(db, 'sophea', 'blog');
  toolbox.addHook({ event: 'PostToolUse', matcher: 'Edit|Write', command: 'npx prettier --write .' });
  const desk = { store: db, toolbox };
  const [hook] = toolbox.listHooks();
  setHookTeam(desk, hook.id, 'shop');
  assert.equal(toolbox.listHooks().length, 0, 'gone from ~/.claude/settings.json');
  assert.deepEqual(hooksForAgent(db, 'dara'), { PostToolUse: [{ matcher: 'Edit|Write', hooks: [{ type: 'command', command: 'npx prettier --write .' }] }] });
  assert.equal(hooksForAgent(db, 'sophea'), null, 'the other team has none');
  const item = marketList({ ...desk, agents: { selected: () => '' }, specialists: { list: () => db.list('specialist') } }).items.find(entry => entry.kind === 'hook');
  assert.equal(item.team, 'shop'); assert.deepEqual(item.ai, ['claude', 'openrouter'], 'a hook says it works with Claude Code and OpenRouter only');
  setHookTeam(desk, item.id, '');
  assert.equal(hooksForAgent(db, 'dara'), null);
  assert.equal(JSON.parse(readFileSync(path.join(home, '.claude', 'settings.json'), 'utf8')).hooks.PostToolUse[0].hooks[0].command, 'npx prettier --write .', 'back in the shared file');
  addTeamHook(db, { event: 'Stop', command: 'echo done', team: 'blog' });
  assert.ok(hooksForAgent(db, 'sophea').Stop, 'a new hook can go straight to one team');
  db.close();
});

test('what an install for one team adds is kept for that team', () => {
  const db = new Store(temp('place'));
  placeInstalled(db, 'install', { kind: 'skill', skills: ['pdf', 'docx'] }, 'shop');
  placeInstalled(db, 'install', { kind: 'server', check: [{ name: 'notion', ok: true }] }, 'shop');
  placeInstalled(db, 'add-command', { added: '/review' }, 'shop');
  placeInstalled(db, 'add-skill-file', { added: 'notes' }, '');
  team(db, 'sophea', 'blog');
  const off = toolsOff(db, 'sophea');
  assert.deepEqual(['skill:pdf', 'skill:docx', 'mcp:notion', 'command:review'].filter(key => off.has(key)).length, 4);
  assert.ok(!off.has('skill:notes'), 'no team given: all teams');
  db.close();
});

test('every AI reaches a skill: Codex, Gemini and local load it with desk_run, Claude and OpenRouter with the Skill tool', () => {
  const tools = provider => ({ skills: [{ name: 'pdf' }], commands: [], provider });
  for (const provider of ['codex', 'gemini', 'local']) {
    assert.match(skillCall('/pdf report.pdf', tools(provider)), /desk_run \(use "skill:pdf"\)/, provider);
    assert.doesNotMatch(skillCall('/pdf', tools(provider)), /Skill tool/, provider);
    assert.match(skillCall('/unknown', tools(provider)), /desk_find/, `${provider}: an unknown name is looked up, not sent to Claude's Skill tool`);
  }
  for (const provider of ['claude', 'openrouter']) assert.match(skillCall('/pdf', tools(provider)), /Skill tool \(skill "pdf"\)/, provider);
  assert.ok(LIGHT_TOOLS.includes('desk_find') && LIGHT_TOOLS.includes('desk_run'), 'a local agent finds and loads skills');
  // ...and only skills: no computer control or MCP tools for a small model with no mode that asks first.
  assert.equal(lightCall('desk_find', { query: 'pdf' }).args.kind, 'skill');
  assert.ok(lightCall('desk_run', { use: 'skill:pdf' }).args);
  for (const use of ['desk_computer', 'orbit/tasks.next', 'obscura/browser_navigate', 'skillish']) assert.ok(lightCall('desk_run', { use }).refused, use);
  assert.equal(worksWith('skill').length, 5); assert.ok(!worksWith('mcp', 'stripe').includes('local'), 'a small local model gets no MCP tools'); assert.equal(worksWith('mcp', 'rex_desk').length, 5); assert.equal(worksWith('command').length, 5);
});

test('the Market is a store: team packs, installed cards with their team, one-click get for one team, and a team hook reaches that team\'s session', async () => {
  const home = temp('home'), dir = temp('app'), saved = { USERPROFILE: process.env.USERPROFILE, HOME: process.env.HOME, CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR, REX_DESK_MEMORY: process.env.REX_DESK_MEMORY };
  mkdirSync(path.join(home, '.claude', 'skills', 'eli5'), { recursive: true });
  writeFileSync(path.join(home, '.claude', 'skills', 'eli5', 'SKILL.md'), '---\nname: eli5\ndescription: Explain anything simply\n---\nSteps.');
  Object.assign(process.env, { USERPROFILE: home, HOME: home, CLAUDE_CONFIG_DIR: path.join(home, '.claude'), REX_DESK_MEMORY: path.join(home, 'memory') });
  const started = [];
  const app = await createApp({ dataDirectory: dir, port: 0, requireAccount: false, runnerFactory: options => { started.push(options); return { async start() {}, async interrupt() {}, close() {} }; } });
  const browser = await chromium.launch();
  try {
    const desk = app.desk, shop = path.join(home, 'shop'), blog = path.join(home, 'blog');
    for (const folder of [shop, blog]) { mkdirSync(folder); writeFileSync(path.join(folder, 'package.json'), `{"name":"${path.basename(folder)}"}`); }
    desk.memory.scan({ roots: [], folders: [shop, blog] });
    const dara = desk.specialists.create({ name: 'Dara', projectSlug: 'shop' }); desk.specialists.create({ name: 'Sophea', projectSlug: 'blog' });
    desk.store.saveConfig({ ...desk.store.publicConfig(), tourDismissed: true });
    // A ready-made skill installs from its source; here the download is stubbed and only writes the skill folder.
    const installs = [];
    desk.toolbox.install = async text => {
      installs.push(text); const name = text.split('--skill ')[1];
      mkdirSync(path.join(home, '.claude', 'skills', name), { recursive: true });
      writeFileSync(path.join(home, '.claude', 'skills', name, 'SKILL.md'), `---\nname: ${name}\ndescription: A ready-made skill\n---\nSteps.`);
      return { kind: 'skill', skills: [name], check: [{ name, ok: true }] };
    };
    const base = `http://127.0.0.1:${app.server.address().port}`;
    for (const [label, viewport] of [['desktop', { width: 1440, height: 900 }], ['phone', { width: 390, height: 844 }]]) {
      const page = await (await browser.newContext({ viewport, bypassCSP: true })).newPage();
      const errors = []; page.on('pageerror', error => errors.push(error.message));
      await page.goto(`${base}/#/market`, { waitUntil: 'domcontentloaded' });
      await page.addStyleTag({ content: ':has(>.tour-card){display:none!important}' });
      await page.waitForSelector('.page.mk .mk-card', { timeout: 30000 });
      assert.equal(await page.locator('.mk-seg:not(.mk-add-tabs) button').count(), 7, `${label}: All, Team packs, Skills, Commands, Hooks, MCP, API`);
      assert.ok(await page.locator('.mk-sec[data-sec="packs"] .mk-card').count() >= 1, `${label}: a team pack slot`);
      assert.ok(await page.locator('.mk-sec[data-sec="installed"] .mk-card[data-kind="skill"]').count() >= 1, `${label}: installed skills`);
      assert.equal(await page.locator('.page.mk').getByText('All agents').count(), 0, `${label}: no "All agents" wording`);
      assert.doesNotMatch((await page.locator('.mk-filters, .mk-sec h3, .mk-card-foot, .mk-add summary, .mk-pack').allInnerTexts()).join(' '), /project/i, `${label}: says team, never project`);
      // The pack's detail: agents and roles, playbook, skills, setup, and Get is a placeholder.
      await page.locator('[data-action="mk-pack"]').first().click();
      await page.waitForSelector('.mk-pack');
      assert.match(await page.locator('.mk-pack').innerText(), /Agents and roles[\s\S]*Playbook[\s\S]*Skills[\s\S]*Setup/);
      assert.equal(await page.locator('.mk-pack .btn.primary').isDisabled(), true);
      assert.doesNotMatch(await page.locator('.mk-pack').innerText(), /project/i);
      // Search and the kind chips filter the cards in place.
      await page.locator('[data-mk-search]').fill('explain anything simply');
      assert.equal(await page.locator('.mk-card:not([hidden])').count(), 1, `${label}: search finds the one card`);
      await page.locator('[data-mk-search]').fill('');
      await page.locator('[data-action="mk-kind"][data-kind="pack"]').click();
      assert.equal(await page.locator('.mk-card:not([hidden])').count(), await page.locator('.mk-card[data-kind="pack"]').count());
      await page.locator('[data-action="mk-kind"][data-kind=""]').click();
      if (label === 'desktop') {
        // One-click get, only for the shop team.
        const card = page.locator('.mk-sec[data-sec="get"] .mk-card', { hasText: 'pdf' });
        await card.locator('.pick2-btn').click();
        await page.locator('.pop .pop-item', { hasText: 'Only shop' }).click();
        for (let i = 0; i < 100 && !installs.length; i++) await page.waitForTimeout(100);
        assert.deepEqual(installs, ['npx skills add anthropics/skills --skill pdf']);
        await page.waitForSelector('.mk-sec[data-sec="installed"] .mk-card[data-kind="skill"] >> text=pdf', { timeout: 15000 });
        assert.ok(toolsOff(desk.store, desk.specialists.list().find(item => item.name === 'Sophea').id).has('skill:pdf'), 'the blog agent does not get it');
        assert.ok(!toolsOff(desk.store, dara.id).has('skill:pdf'), 'the shop agent does');
        assert.match(await page.locator('.mk-sec[data-sec="installed"] .mk-card', { hasText: 'pdf' }).innerText(), /Only shop/);
        // Where it is on, changed on its card: All teams again.
        // A redraw after the install can close the menu: open it again until the choice is there.
        for (let attempt = 0; attempt < 5; attempt++) {
          await page.locator('.mk-sec[data-sec="installed"] .mk-card', { hasText: 'pdf' }).locator('.mk-where .pick2-btn').click();
          const item = page.locator('.pop .pop-item', { hasText: 'All teams' }).first();
          if (await item.isVisible().catch(() => false)) { await item.click(); break; }
          await page.waitForTimeout(300);
        }
        for (let i = 0; i < 50 && toolsOff(desk.store, desk.specialists.list().find(item => item.name === 'Sophea').id).has('skill:pdf'); i++) await page.waitForTimeout(100);
        assert.ok(!toolsOff(desk.store, desk.specialists.list().find(item => item.name === 'Sophea').id).has('skill:pdf'), 'All teams again');
      }
      assert.deepEqual(errors, [], `${label}: no page errors`);
      await page.context().close();
    }
    // A hook added for the shop team goes into Dara's Claude Code session only.
    const added = await fetch(`${base}/api/toolbox`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-rex-desk': '1' }, body: JSON.stringify({ what: 'add-hook', event: 'Stop', command: 'echo done', team: 'shop' }) });
    assert.ok(added.ok, await added.text().catch(() => ''));
    assert.ok(!existsSync(path.join(home, '.claude', 'settings.json')) || !readFileSync(path.join(home, '.claude', 'settings.json'), 'utf8').includes('echo done'), 'not in the shared settings file');
    await desk.specialistTurn(dara.id, { prompt: 'hello' });
    for (let i = 0; i < 50 && !started.length; i++) await new Promise(resolve => setTimeout(resolve, 100));
    assert.deepEqual(started.at(-1)?.teamHooks, { Stop: [{ hooks: [{ type: 'command', command: 'echo done' }] }] });
  } finally {
    await browser.close(); app.server.close(); await app.desk.shutdown?.().catch(() => {});
    for (const [name, value] of Object.entries(saved)) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
  }
});
