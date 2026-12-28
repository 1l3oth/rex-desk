import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';

// The attachment reader is plain TypeScript in lib/chat.ts: cut it out, strip its types and run it.
const source = readFileSync(new URL('../ui/src/lib/chat.ts', import.meta.url), 'utf8').replace(/\r/g, '');
const start = source.indexOf('const IMAGE = '), end = source.indexOf('\n}\n', source.indexOf('export function attachedFiles(')) + 2;
const attachedFiles = new Function(`${stripTypeScriptTypes(source.slice(start, end).replace(/export /g, ''))}; return attachedFiles;`)();
const items = readFileSync(new URL('../ui/src/components/chat/items.tsx', import.meta.url), 'utf8');

test('pictures in a message are square thumbnails above the text that open the full picture; other files stay cards below', () => {
  const folder = 'D:\\Rex Desk\\uploads\\b41c7ae2-6843-4659-a836-282113e63089';
  const text = `Look at these\n\nAttached files (read them from these paths):\n- ${folder}\\one.png\n- ${folder}\\two.jpg\n- ${folder}\\notes.pdf`;
  const shown = attachedFiles(text);
  assert.equal(shown.text.trim(), 'Look at these');
  assert.deepEqual(shown.files.map(file => [file.name, file.picture]), [['one.png', true], ['two.jpg', true], ['notes.pdf', false]]);
  assert.match(shown.files[0].url, /^\/api\/uploads\/file\?path=/);
  assert.deepEqual(attachedFiles('Just words'), { text: 'Just words', files: [] });
  assert.match(items, /<div className="att-thumbs">/, 'pictures sit in a row of thumbnails');
  assert.match(items, /className="att-card"[^\n]*file\.dir \? openFolder\(file\.path\) : openFile\(file\.path\)/, 'other files are cards that open the file, a folder shows in the list');
  assert.match(readFileSync(new URL('../ui/src/components/rooms/room.tsx', import.meta.url), 'utf8'), /<Files text=\{shown\} part="top" \/>[\s\S]*<Files text=\{shown\} part="cards" \/>/, 'group chats show attachments the same way');
});
