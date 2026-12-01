import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../src/store.js';
import { Desk } from '../src/coordinator.js';
import { SKILLS, ELI5_RULE, EXPLAIN_RENDER, explainRule } from '../src/specialists.js';
import { listSkills, rank } from '../src/toolbox.js';
import { render as renderSimply, cleanSvg } from '../skills/rex-eli5/scripts/render.mjs';

const temporary = label => mkdtempSync(path.join(os.tmpdir(), `rex-desk-${label}-`));
const selfContained = html => { assert.doesNotMatch(html, /https?:\/\//i, 'no link to the internet'); assert.doesNotMatch(html, /<script|<link|<img|@import/i, 'nothing loaded from outside'); };

test('the built-in skills ship with Rex Desk and are found by their plain names', () => {
  for (const name of ['rex-code-explainer', 'rex-eli5', 'rex-desk-guide', 'rex-setup-phone']) assert.ok(existsSync(path.join(SKILLS, name, 'SKILL.md')), name);
  const skills = listSkills([SKILLS]);
  assert.deepEqual(skills.map(skill => skill.name).sort(), ['agent-reach', 'rex-code-explainer', 'rex-desk-guide', 'rex-eli5', 'rex-report-to-orbit', 'rex-setup-orchestration', 'rex-setup-phone', 'rex-setup-playbook']);
  assert.ok(skills.every(skill => skill.description && !skill.error));
  assert.equal(rank(skills, 'explain my changes')[0].name, 'rex-code-explainer');
  assert.equal(rank(skills, 'explain it simply')[0].name, 'rex-eli5');
  assert.equal(rank(skills, 'set up my phone')[0].name, 'rex-setup-phone');
  assert.equal(rank(skills, 'where is the setting in Rex Desk')[0].name, 'rex-desk-guide');
  assert.match(ELI5_RULE, /rex-eli5[\\/]SKILL\.md/);
});

test('the code change rule: on with a reviewer, on without one, and off', () => {
  const reviewed = explainRule({ on: true, reviewer: 'Codex Reviewer' });
  assert.match(reviewed, /After you change code, always use the rex-code-explainer skill/);
  assert.match(reviewed, /needsOk: true, only once Codex Reviewer \(the team's code reviewer\) has approved/);
  const alone = explainRule({ on: true });
  assert.match(alone, /After you change code, always/); assert.match(alone, /needsOk: true, right away, asking the person to OK the change/);
  const off = explainRule({ on: false, reviewer: 'Codex Reviewer' });
  for (const rule of [reviewed, alone, off]) assert.ok(rule.includes(EXPLAIN_RENDER), 'every agent gets the exact render command');
  assert.doesNotMatch(off, /After you change code|needsOk/); assert.match(off, /When the person asks what you changed/);
});

test('an agent gets the rule for its own team and the person\'s setting', () => {
  const projects = temporary('projects'), directory = path.join(projects, 'shop');
  mkdirSync(path.join(directory, '.git'), { recursive: true });
  writeFileSync(path.join(directory, 'package.json'), JSON.stringify({ name: 'shop' }));
  const store = new Store(temporary('explain')), desk = new Desk(store, { root: temporary('root'), memoryDirectory: temporary('memory') });
  desk.memory.scan({ roots: [projects] });
  const dev = desk.specialists.create({ name: 'Builder', projectSlug: 'shop' });
  assert.match(desk.specialists.identity(dev), /right away, asking the person to OK the change/, 'no reviewer: straight to the person');
  desk.specialists.create({ name: 'Shop Reviewer', projectSlug: 'shop', purpose: 'Reviews every code change' });
  assert.match(desk.specialists.identity(store.get('specialist', dev.id)), /only once Shop Reviewer \(the team's code reviewer\) has approved/);
  store.saveConfig({ ...store.publicConfig(), showChanges: false });
  assert.equal(store.config().showChanges, false, 'the setting is kept');
  assert.doesNotMatch(desk.specialists.identity(store.get('specialist', dev.id)), /After you change code/, 'off: no page after each change');
});

test('the bundled code explainer has its four files, and SKILL.md and the agent rule point at the bundled renderer', () => {
  const folder = path.join(SKILLS, 'rex-code-explainer');
  for (const file of ['SKILL.md', 'scripts/render.mjs', 'examples/mm43949.json', 'examples/record-proof-video.mjs']) assert.ok(existsSync(path.join(folder, file)), file);
  const skill = readFileSync(path.join(folder, 'SKILL.md'), 'utf8');
  // From the skill's folder, three up is the desktop payload that holds node/ (desktop/stage.mjs puts skills/ in payload/app).
  assert.ok(skill.includes('"<skill folder>/../../../node/node.exe" "<skill folder>/scripts/render.mjs"'));
  assert.match(skill, /desk_show_page.*needsOk: true/);
  assert.ok(!skill.includes('~/.agents') && !skill.includes('--open'), 'nothing left from the copy it came from');
  assert.match(readFileSync(path.join(SKILLS, '..', 'desktop', 'stage.mjs'), 'utf8'), /'scripts', 'skills'/, 'the whole skills folder ships');
  assert.ok(EXPLAIN_RENDER.startsWith(`"${process.execPath}" `) && EXPLAIN_RENDER.includes(path.join(folder, 'scripts', 'render.mjs')));
});

test('rex-code-explainer renders the worked example into a self-contained page that stays on disk', () => {
  const folder = path.join(SKILLS, 'rex-code-explainer'), out = path.join(temporary('explainer'), 'code-explainer-example.html');
  const run = (...args) => spawnSync(process.execPath, [path.join(folder, 'scripts', 'render.mjs'), ...args], { encoding: 'utf8', windowsHide: true });
  // --out may come first, and the old --open flag does nothing.
  const made = run('--out', out, path.join(folder, 'examples', 'mm43949.json'), '--open');
  assert.equal(made.status, 0, made.stderr); assert.equal(made.stderr, '', 'the example has no style warnings'); assert.equal(made.stdout.trim(), out);
  const html = readFileSync(out, 'utf8');
  const outside = html.replaceAll('http://www.w3.org/2000/svg', ''); // the name of the SVG format, not a link
  assert.doesNotMatch(outside, new RegExp('https?:|<link|<script src|@import|--clean', 'i'), 'nothing loaded from outside');
  assert.match(html, /<tr class="ln add"/); assert.match(html, /class="badge/); assert.match(html, /prefers-color-scheme:dark/);
  const clean = run('--clean', out);
  assert.equal(clean.status, 2); assert.ok(existsSync(out), 'the page is kept');
  assert.doesNotMatch(readFileSync(path.join(folder, 'scripts', 'render.mjs'), 'utf8'), /spawn|xdg-open|rmSync/, 'never opens a browser or deletes');
});

test('rex-eli5 renders numbered picture steps, and an agent\'s own drawing keeps no links or scripts', () => {
  const html = renderSimply({ title: 'Why the message was lost', steps: [
    { text: 'You schedule a message.', picture: ['You', 'Schedule'] },
    { text: 'The agent reads an old note.', picture: ['Old note', 'Agent'], mark: 'bad' },
    { text: 'Now the newest goes first.', svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10" onload="x()"><script>x()</script><a href="https://example.com"><rect/></a><circle r="4"/></svg>' }] });
  selfContained(html);
  assert.equal((html.match(/<li class="step">/g) || []).length, 3);
  assert.match(html, /class="box bad"/); assert.match(html, /<svg class="own" viewBox="0 0 10 10"><rect\/><circle r="4"\/><\/svg>/);
  assert.equal(cleanSvg('<svg><rect style="fill:url(https://x.test/a)"/></svg>').includes('https'), false);
});
