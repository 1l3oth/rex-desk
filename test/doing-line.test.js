import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SAID_MAX, doingLine, plainLine, saidLine, stepOf } from '../src/doing-line.js';
import { doingText, toolLine } from '../ui/src/lib/tool-line.ts';
import { useLanguage } from '../public/i18n.js';

const words = (tool, input, server) => plainLine(stepOf(tool, input, server).words);

test('a tool call reads as a plain sentence, never as the name of a tool', () => {
  assert.equal(words('Edit', { file_path: 'D:\\work\\src\\names.ts' }), 'Changes names.ts');
  assert.equal(words('Write', {}), 'Writes a file');
  assert.equal(words('Read', { file_path: '/home/me/shot.png' }), 'Looks at a picture');
  assert.equal(words('Bash', { command: 'npm test -- test/a.test.js' }), 'Runs the tests');
  assert.equal(words('Bash', { command: 'cd ui && rg names' }), 'Looks through the files');
  assert.equal(words('PowerShell', { command: 'Invoke-Thing -Now' }), 'Runs a command');
  assert.equal(words('mcp__rex_desk__desk_browser', {}), 'Looks at the page');
  assert.equal(words('desk_team_task', { agent: 'Code Reviewer', task: 'x' }), 'Asks Code Reviewer');
  assert.equal(words('desk_team_task', { agent: '068a6251-1941-4b45-90f5-669ef61d4cd6' }), 'Asks another agent');
  assert.equal(words('desk_something_new', {}), 'Uses Rex Desk');
  for (const tool of ['Bash', 'Edit', 'Read', 'Grep', 'Glob', 'desk_ask', 'desk_verify', 'local_shell', 'apply_patch', 'read_file']) assert.doesNotMatch(words(tool, {}), new RegExp(`\\b${tool}\\b|desk_`), tool);
});

test('a tool nobody knows is named by the service it belongs to', () => {
  assert.equal(words('mcp__orbit__create_task', { title: 'x' }), 'Uses Orbit');
  assert.equal(words('create_task', { title: 'x' }, 'orbit'), 'Uses Orbit');
  assert.equal(words('mcp__claude_ai_Google_Drive__search', {}), 'Uses Google Drive');
  assert.equal(words('desk_run', { use: 'orbit/tasks.next' }), 'Uses Orbit');
  assert.equal(words('desk_run', { use: 'skill:brag' }), 'Uses the skill brag');
  assert.equal(words('weather_report', {}), 'Uses Weather report');
  assert.equal(words('', {}), 'Uses a tool');
});

test("the agent's own words come first: its last short line, then what it wrote about the call, then ours, then the step, then the task", () => {
  const call = { tool: 'Bash', input: { command: 'npm test', description: 'Check the six names' } };
  assert.deepEqual(doingLine({ said: '**Making six names fit** on one desk:', call, step: 'Names', title: 'New sidebar' }), { text: 'Making six names fit on one desk' });
  assert.deepEqual(doingLine({ said: 'x'.repeat(SAID_MAX + 1), call, title: 'New sidebar' }), { text: 'Check the six names' });
  assert.deepEqual(doingLine({ call: { tool: 'Edit', input: { file_path: 'names.ts' } }, title: 'New sidebar' }), { key: 'Changes {0}', parts: ['names.ts'] });
  assert.deepEqual(doingLine({ step: 'Names', title: 'New sidebar' }), { text: 'Names' });
  assert.deepEqual(doingLine({ title: 'New sidebar' }), { text: 'New sidebar' });
  assert.equal(doingLine(), null);
  assert.deepEqual(['one\ntwo', '| a | b |', '```js', ''].map(saidLine), ['', '', '', ''], 'an answer, a table or code is no sentence');
});

test('the text of a new task is not taken for what the agent does', () => {
  assert.equal(words('desk_create_task', { title: 'Fix it', description: 'The whole text of the task' }), 'Makes a task');
  assert.equal(words('create_task', { description: 'The whole text of the task' }, 'orbit'), 'Uses Orbit');
});

test('no key, command or full address gets into the sentence', () => {
  const made = 'ghp_' + 'a1b2c3d4'.repeat(3);
  const said = [
    words('Bash', { command: `curl -H "Authorization: Bearer ${made}" https://api.example.com` }),
    words('Bash', { command: 'x', description: `Sign in with token=${made}` }),
    words('Grep', { pattern: made }), words('WebSearch', { query: `what is ${made}` }),
    words('WebFetch', { url: `https://www.example.com/a?key=${made}` }), saidLine(`I use ${made} now`),
    plainLine(doingLine({ title: `Turn ${made} off` })), toolLine({ failed: true, tool: 'result', text: `bad password=${made}` }),
  ];
  for (const line of said) assert.doesNotMatch(line, /ghp_|a1b2/, line);
  assert.equal(said[4], 'Opens example.com');
});

test('a key, a password or a command the agent writes itself never shows', () => {
  const made = (...parts) => parts.join('');
  for (const [text, secret] of [['The password is hunter', 'hunter'], ['The password for the server is Tr0ub4dor&3', 'Tr0ub'], ['I log in with password hunter2 now', 'hunter2'], ['비밀번호는 hunter2 예요', 'hunter2'], ['ពាក្យសម្ងាត់គឺ hunter2', 'hunter2'], ['My PIN is 48213', '48213'],
    [made('I send Bearer ', 'abc.def-123456'), 'abc.def'], [made('The key is AK', 'IAIOSFODNN7EXAMPLE'), 'IOSFOD'], [made('I use ey', 'JhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.dBjftJeZ4CVP'), 'JhbG'], [made('Set np', 'm_a1B2c3D4e5F6g7H8'), 'a1B2'], [made('With gl', 'pat-AbCdEf123456xyz'), 'AbCd'],
    ['The value is q7Rt2LmZ9xKe4Vb8Yw1n', 'q7Rt'], ['I send 9f86d081884c7d659a2feaa0c55ad015a3bf4f1b', '9f86']]) {
    for (const line of [saidLine(text), plainLine(doingLine({ title: text })), words('Bash', { command: 'x', description: text }), toolLine({ failed: true, tool: 'result', text })]) assert.ok(line && !line.includes(secret), `${text} => ${line}`);
  }
  for (const text of ['I use password "hunter"', 'I use password `hunter`', 'I log in with password **hunter**', 'Your new password will be hunter', 'The password should be hunter', 'The passwords are hunter and winter', 'I change the password from hunter to winter', 'I put hunter as the password', 'hunter is the new password', 'I type into the password field: hunter', 'I type hunter into the password field', 'I enter hunter.2 in the password box', 'I fill in hunter for the password', 'I use “winter hunter” as the password', 'hunter is now the password']) {
    for (const line of [saidLine(text), plainLine(doingLine({ title: text })), words('Bash', { command: 'x', description: text }), toolLine({ failed: true, tool: 'result', text })]) assert.ok(line && !/hunter|winter/.test(line), `${text} => ${line}`);
  }
  for (const text of ['I run curl -u name:hunter2 now', 'export DB_PASS=hunter2', 'I run `psql mydb hunter2`', 'mysql mydb hunter2 opens', 'Then git push --force', 'cat a.txt | sort']) {
    assert.equal(saidLine(text), '', text); assert.equal(words('Bash', { command: 'npm test', description: text }), 'Runs the tests', text);
  }
  for (const text of ['I check the password field', 'I type into the password field', 'I put the page in order', 'The password page opens', 'This is the password page', 'I look at the password tests', 'I press the key "Enter"', 'The "password" and "name" fields are empty', 'I check the password.', 'The key is missing', 'The token is too old', 'Basic understanding of the page', 'I change TemplateTiktok_ReelHome', 'I look at 2026-12-29-release-notes-v2.md', 'I read D:/dev/products/desk-work/tmp/Sidebar2', 'I press the Enter key now', 'Step 3 of 5 - the names', 'I open TemplateTiktokReelProductPage']) assert.equal(saidLine(text), text);
  assert.equal(saidLine('I check `names.ts` next'), 'I check names.ts next');
  const began = performance.now(); for (const long of ['a1B'.repeat(200_000), 'x '.repeat(200_000), `password ${'is '.repeat(9000)}`, '-'.repeat(90_000)]) { saidLine(long); doingLine({ title: long }); } assert.ok(performance.now() - began < 1000, 'a very long text costs nothing');
});

test('an address is named by its site, wherever it stands: any part of it can be a key', () => {
  const link = 'https://sam:pass@files.example.com/T0/B0/zz9?sig=zz9#zz9';
  const said = [saidLine(`I load ${link}.`), saidLine(`See [the list](${link}) first`), saidLine('Look at www.files.example.com/zz9, then go'), saidLine('postgres://sam:zz9@files.example.com:5432/zz9 answers'),
    words('Bash', { command: 'x', description: `Download ${link}` }), words('WebSearch', { query: `${link} broken` }), words('WebFetch', { url: link }), words('Read', { file_path: link }), words('Grep', { pattern: link }), plainLine(doingLine({ step: `Check ${link}` })), plainLine(doingLine({ title: `Fix ${link}` }))];
  for (const line of said) assert.doesNotMatch(line, /zz9|pass|\/\//, line);
  assert.deepEqual(said.slice(0, 4), ['I load files.example.com.', 'See the list first', 'Look at files.example.com, then go', 'files.example.com answers']);
  assert.equal(saidLine('The ratio is 3:1, see C:/dev/a.ts'), 'The ratio is 3:1, see C:/dev/a.ts');
});

test('our words are translated with their parts, the words of the agent stay as they are', t => {
  t.after(() => useLanguage('en'));
  for (const [code, shown] of [['km', 'កែ names.ts'], ['ko', 'names.ts 고치기']]) {
    useLanguage(code, JSON.parse(readFileSync(new URL(`../public/i18n/${code}.json`, import.meta.url), 'utf8')));
    assert.equal(doingText({ verb: 'Writing', says: stepOf('Edit', { file_path: 'src/names.ts' }).words }), shown);
    assert.equal(doingText({ verb: 'Thinking', says: { text: 'Making six names fit' } }), 'Making six names fit');
    assert.notEqual(doingText({ verb: 'Reading', tool: 'Read' }), '');
    assert.doesNotMatch(doingText({ verb: 'Reading', tool: 'Read' }), /Read/, 'an older Rex Desk on another computer sends only the tool');
  }
});
