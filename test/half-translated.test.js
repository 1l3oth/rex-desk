import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { useLanguage } from '../public/i18n.js';
import { markdown } from '../ui/src/lib/markdown.ts';
import { toolLine } from '../ui/src/lib/tool-line.ts';
import { waitText } from '../ui/src/lib/i18n.ts';

const korean = JSON.parse(readFileSync(new URL('../public/i18n/ko.json', import.meta.url), 'utf8'));

test('a memory page never shows its file markers around the agents\' notes', () => {
  const html = markdown('## Notes from agents\n\n<!-- notes:begin -->\n- 2026-12-11 (agent): Run the tests first.\n<!-- notes:end -->\n');
  assert.doesNotMatch(html, /notes:(begin|end)|&lt;!--/);
  assert.match(html, /Run the tests first\./);
});

test('in Korean a step or wait line is translated whole, never half English like "a tool 사용"', () => {
  useLanguage('ko', korean);
  try {
    assert.equal(toolLine({}), '도구 사용');
    assert.equal(toolLine({ tool: 'Read', input: { file_path: 'src/cart.js' } }), korean['Reads {0}'].replace('{0}', 'src/cart.js'));
    assert.equal(waitText('file exit-code.txt'), '파일 exit-code.txt 기다리는 중');
    assert.equal(waitText('CI run 123'), 'CI 실행 123 기다리는 중');
    assert.equal(waitText('process 42'), '프로세스 42 기다리는 중');
    for (const line of [toolLine({}), waitText('file a.txt'), waitText('CI run 1'), waitText('process 2')]) assert.doesNotMatch(line, /\b(a tool|file|process|CI run|Waiting)\b/, line);
  } finally { useLanguage('en'); }
});
