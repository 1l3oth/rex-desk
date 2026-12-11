import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, utimesSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { listSkills } from '../src/toolbox.js';
import { forgetReads } from '../src/folder-cache.js';

const skill = (root, name, description) => { mkdirSync(path.join(root, name), { recursive: true }); writeFileSync(path.join(root, name, 'SKILL.md'), `---\nname: ${name}\ndescription: ${description}\n---\nBody\n`); };

test('the skill list is read from disk once, not again for every agent start, and still sees a skill added or removed', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'rex-skill-cache-'));
  try {
    forgetReads();
    for (let index = 0; index < 30; index++) skill(root, `skill-${index}`, `Does thing ${index}`);
    assert.equal(listSkills([root]).length, 30);
    // A file inside a skill changes without the folder list changing: the second build answers from memory, without reading it.
    writeFileSync(path.join(root, 'skill-0', 'SKILL.md'), '---\nname: skill-0\ndescription: Changed\n---\n');
    assert.equal(listSkills([root]).find(item => item.name === 'skill-0').description, 'Does thing 0', 'the second build did not read every SKILL.md again');
    const later = new Date(Date.now() + 2000); skill(root, 'brand-new', 'Just added');
    utimesSync(root, later, later);
    const names = listSkills([root]).map(item => item.name);
    assert.ok(names.includes('brand-new'), 'a new skill shows at once');
    rmSync(path.join(root, 'skill-1'), { recursive: true, force: true }); utimesSync(root, new Date(Date.now() + 4000), new Date(Date.now() + 4000));
    assert.ok(!listSkills([root]).some(item => item.name === 'skill-1'), 'a removed skill goes at once');
    const first = listSkills([root])[0]; first.description = 'mutated by a caller';
    assert.notEqual(listSkills([root])[0].description, 'mutated by a caller', 'callers get copies, never the kept list');
  } finally { forgetReads(); rmSync(root, { recursive: true, force: true }); }
});
