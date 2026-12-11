import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Files, TEXT_MAX } from '../src/files.js';

test('an explanation page too big to edit still opens as its sandboxed preview, and other big files keep the old message', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'rex-bigpage-')), store = path.join(root, 'data'), folder = path.join(store, 'artifacts', 'run-1');
  mkdirSync(folder, { recursive: true });
  const page = path.join(folder, 'explainer.html');
  writeFileSync(page, `<!doctype html><title>Explainer</title><img src="data:image/png;base64,${'A'.repeat(Math.ceil(TEXT_MAX) + 500000)}">`);
  const desk = { worktreeRoot: path.join(root, 'worktrees'), memory: null,
    store: { directory: store, media: name => path.join(store, name), config: () => ({ repositories: [] }), get: () => null, list: () => [] } };
  const opened = new Files(desk).open(page);
  assert.equal(opened.kind, 'html'); assert.equal(opened.editable, false, 'editing keeps its limit'); assert.equal(opened.text, undefined, 'the contents are not sent');

  const screen = readFileSync(new URL('../ui/src/components/files/window.tsx', import.meta.url), 'utf8');
  assert.match(screen, /\{tab\.kind === 'html' \? <Preview tab=\{tab\} \/> : <Viewer tab=\{tab\} \/>\}/, 'a page that cannot be edited is previewed, never the too-big message');
  // The preview frame allows scripts only, no same-origin, so the page cannot reach Rex Desk's session.
  const frame = screen.split('\n').find(line => line.includes("if (tab.kind === 'html') return <><iframe className=\"fw-frame\""));
  assert.ok(frame && frame.includes('tab.page ?') && frame.includes('sandbox="allow-scripts"'), 'sandboxed frame from the page link');
  assert.doesNotMatch(frame, /allow-same-origin/);
  const server = readFileSync(new URL('../src/server.js', import.meta.url), 'utf8');
  assert.match(server, /sandbox: artifact\.type === 'text\/html' \? \(artifact\.page \? 'scripts' : true\) : false/, 'shared pages are served sandboxed');
  assert.match(server, /const PAGE_POLICY = "sandbox allow-scripts; default-src 'none';/, 'with no same-origin');
  assert.match(server, /if \(sandbox === 'scripts'\) headers\['Content-Security-Policy'\] = PAGE_POLICY;/, 'shared pages get the page rules');
  assert.match(screen, /t\('This file is too big to edit here\.'\)/, 'other big files keep the message');
});
