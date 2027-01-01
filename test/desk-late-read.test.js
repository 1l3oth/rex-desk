// A read of the whole desk that was given up can still come in, after a newer one.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';

const source = name => stripTypeScriptTypes(readFileSync(new URL(`../ui/src/lib/${name}.ts`, import.meta.url), 'utf8')).replace(/^import .*$/gm, '');
const STAND_INS = 'const t = String, showsLastDesk = () => false, forgetDesk = async () => {};';
const { api } = await import(`data:text/javascript,${encodeURIComponent([STAND_INS, source('desk-parts'), source('api')].join('\n'))}`);
const answer = (tag, name) => new Response(JSON.stringify({ name }), { headers: { etag: tag } });

test('a desk read that comes in late never brings the desk before it back', async context => {
  const asked = [], read = () => api('/state', { etag: true });
  context.mock.method(globalThis, 'fetch', (_path, { headers }) => new Promise(resolve => { asked.push({ tag: headers['If-None-Match'], resolve }); }));
  const late = read(), newer = read();
  asked[1].resolve(answer('"two"', 'new')); assert.deepEqual(await newer, { name: 'new' });
  const next = read(); assert.equal(asked[2].tag, '"two"');
  asked[0].resolve(answer('"one"', 'old')); await late;
  asked[2].resolve(new Response(null, { status: 304 })); assert.deepEqual(await next, { name: 'new' }, 'nothing changed: what the page had when it asked');
  // The one after it goes on from what came in last, so the computer sends all that is newer.
  const last = read(); assert.equal(asked[3].tag, '"one"');
  asked[3].resolve(new Response('{"set":{"name":"new"}}', { headers: { etag: '"two"', 'x-desk-parts': '1' } })); assert.deepEqual(await last, { name: 'new' });
});
