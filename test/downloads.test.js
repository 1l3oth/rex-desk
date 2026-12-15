import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { safeName, saveDownload, showDownload } from '../src/downloads.js';

const folder = () => mkdtempSync(path.join(os.tmpdir(), 'rex-dl-'));

// L824: Download in the desktop app saved the file with no sign at all; now the desk saves it and says where.
test('a download lands in Downloads under its own name, and a second one never overwrites the first', async () => {
  const where = folder();
  const first = await saveDownload(Readable.from([Buffer.from('<h1>deck</h1>')]), '1797299723496-deck.html', { folder: where });
  assert.equal(first.name, 'deck.html', 'the data-folder timestamp is dropped');
  assert.equal(readFileSync(first.path, 'utf8'), '<h1>deck</h1>');
  const second = await saveDownload(Readable.from([Buffer.from('two')]), 'deck.html', { folder: where });
  assert.equal(second.name, 'deck (1).html');
  assert.equal(readFileSync(first.path, 'utf8'), '<h1>deck</h1>');
  assert.deepEqual(readdirSync(where).sort(), ['deck (1).html', 'deck.html'], 'no half-written part file is left');
});

test('a name can never leave Downloads or be one Windows refuses', () => {
  assert.equal(safeName('../../Windows/system32/evil.dll'), 'evil.dll');
  assert.equal(safeName('C:\\Users\\x\\report.pdf'), 'report.pdf');
  assert.equal(safeName('.bashrc'), 'bashrc');
  assert.equal(safeName('a:b*c?.zip'), 'a-b-c-.zip');
  assert.equal(safeName('CON.txt'), 'download');
  assert.equal(safeName(''), 'download');
});

test('a file over the limit is refused and leaves nothing behind', async () => {
  const where = folder();
  await assert.rejects(saveDownload(Readable.from([]), 'big.zip', { folder: where, size: 600 * 1024 * 1024 }), /over 500 MB/);
  assert.deepEqual(readdirSync(where), []);
});

test('Show in folder works only for a file in Downloads', () => {
  const where = folder(), elsewhere = folder();
  writeFileSync(path.join(elsewhere, 'secret.txt'), 'x');
  assert.throws(() => showDownload(path.join(elsewhere, 'secret.txt'), 'folder', { folder: where }), /not in Downloads/);
  assert.throws(() => showDownload(path.join(where, '..', path.basename(elsewhere), 'secret.txt'), 'folder', { folder: where }), /not in Downloads/);
  assert.throws(() => showDownload(path.join(where, 'gone.html'), 'folder', { folder: where }), /not in Downloads/);
});
