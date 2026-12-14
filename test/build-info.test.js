import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { officialBuild } from '../src/build-info.js';

const folder = () => mkdtempSync(path.join(os.tmpdir(), 'build-info-'));

test('a copy built from the source is not an official build', () => {
  const root = folder();
  try {
    assert.equal(officialBuild(root), false, 'no file');
    writeFileSync(path.join(root, 'build-info.json'), '{broken');
    assert.equal(officialBuild(root), false, 'broken file');
    writeFileSync(path.join(root, 'build-info.json'), '{"official":"yes"}');
    assert.equal(officialBuild(root), false, 'only true counts');
    writeFileSync(path.join(root, 'build-info.json'), '{"official":true}');
    assert.equal(officialBuild(root), true);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('this checkout is not an official build', () => assert.equal(officialBuild(), false));
