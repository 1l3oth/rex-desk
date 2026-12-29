import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { Desk } from '../src/coordinator.js';
import { framePage, livePageRoute, pageAddress, PAGE } from '../src/live-pages.js';
import { createMcp } from '../src/mcp.js';
import { Store } from '../src/store.js';
import { WIDGET_RULES } from '../src/widget-page.js';
import { temporary } from './helpers.js';
import { pageProgram } from './live-page-world.js';

// A running web page of this computer on the right side of a chat (src/live-pages.js). In a real browser: live-page-browser.test.js.
function desk() {
  const projects = temporary('page-projects'), folder = path.join(projects, 'notes');
  mkdirSync(path.join(folder, '.git'), { recursive: true }); writeFileSync(path.join(folder, 'package.json'), JSON.stringify({ name: 'notes' }));
  const store = new Store(temporary('pages')), made = new Desk(store, { root: temporary('page-root'), memoryDirectory: temporary('page-memory') });
  made.memory.scan({ roots: [projects] });
  return { desk: made, store, pages: made.livePages, agent: name => made.specialists.create({ name, projectSlug: 'notes' }) };
}
async function call(made, method, address, input, { here = true, host = '127.0.0.1:4318' } = {}) {
  const response = { writeHead(status, headers) { Object.assign(this, { status, headers }); }, end(text = '') { this.text = text; } };
  const json = (to, status, data) => { to.writeHead(status, {}); to.end(JSON.stringify(data)); };
  await livePageRoute(made, { method, headers: { host } }, response, { url: new URL(address, 'http://desk'), json, body: async () => input, here });
  return { status: response.status, headers: response.headers, text: response.text, data: response.headers['Content-Type'] ? null : JSON.parse(response.text) };
}

test('only a page of this computer, with its port', () => {
  assert.equal(pageAddress(' http://localhost:5173/a?b=1#c '), 'http://127.0.0.1:5173/a?b=1');
  const wrong = ['', 'page', 'https://127.0.0.1:5173/', 'http://127.0.0.1/', 'http://example.com:80/', 'http://192.168.1.4:5173/', 'http://127.0.0.1.example.com:5173/', 'http://localhost@example.com:5173/',
    'http://me:pass@localhost:5173/', 'file:///C:/x.html', 'data:text/html,x', 'http://0.0.0.0:5173/', `http://localhost:5173/${'x'.repeat(PAGE.address)}`];
  for (const address of wrong) assert.throws(() => pageAddress(address), undefined, address);
});

test('a page asks first, and the yes counts for that agent and that address', async () => {
  const { desk: made, store, pages, agent } = desk(), writer = agent('Writer'), other = agent('Editor'), program = await pageProgram();
  try {
    const { id, next } = pages.show(writer.id, { address: program.address, title: ' My   film ' }), at = `/api/pages/${id}`, state = async () => (await call(made, 'GET', `${at}/state`)).data.state;
    assert.match(next, /asked there once/);
    const [now, block] = store.get('specialist', writer.id).board; assert.equal(now.type, 'now');
    assert.deepEqual([block.type, block.look, block.data], ['page', 'solid', { page: id, title: 'My film' }]);
    assert.deepEqual(made.snapshot().livePages, [{ id, agentId: writer.id, title: 'My film', address: program.address, answer: '' }]);
    assert.equal(await state(), 'ask'); assert.equal((await call(made, 'GET', `${at}/frame`)).status, 403);
    assert.deepEqual((await program.asked()).seen, [], 'nothing is asked of the page before the yes');
    assert.equal((await call(made, 'POST', `${at}/allow`, { yes: true, address: `${program.address}else` })).status, 409, 'a yes for what was not on the screen');
    let hands = true; made.question = { agentAtWork: () => hands };
    assert.equal((await call(made, 'POST', `${at}/allow`, { yes: true, address: program.address })).data.code, 'agent_hands', 'the mouse of an agent');
    hands = false;
    assert.equal((await call(made, 'POST', `${at}/allow`, { yes: true, address: program.address }, { here: false })).status, 403, 'from elsewhere');
    assert.equal(await state(), 'ask');
    assert.equal((await call(made, 'POST', `${at}/allow`, { yes: true, address: program.address })).data.answer, 'yes'); assert.equal(await state(), 'on');
    assert.equal((await call(made, 'GET', `${at}/state`, null, { here: false })).data.state, 'away');
    assert.equal((await call(made, 'GET', `${at}/frame`, null, { here: false })).status, 403);
    assert.equal(pages.show(writer.id, { address: program.address }).id, id, 'the same page is not there twice');
    pages.show(writer.id, { id, address: `${program.address}other` }); assert.equal(await state(), 'ask', 'another address asks again');
    pages.show(writer.id, { id, address: program.address }); assert.equal(await state(), 'on');
    const second = pages.show(other.id, { address: program.address, title: 'Film' }); assert.equal(await pages.state(second.id), 'ask', 'another agent asks again');
    assert.throws(() => pages.show(other.id, { id, address: program.address }), /another agent/);
    await program.stop(); assert.equal(await state(), 'off'); await program.start(); assert.equal(await state(), 'on');
    await call(made, 'POST', `${at}/allow`, { yes: false, address: program.address });
    assert.equal(await state(), 'no'); assert.match(pages.show(writer.id, { address: program.address }).next, /said no/);
    await call(made, 'POST', `${at}/allow`, { yes: null, address: program.address }); assert.equal(await state(), 'ask');
    for (const kind of ['livepage', 'livepageyes']) assert.equal(store.isPrivate(kind, { agentId: writer.id }), true, 'it stays on this computer');
    made.specialists.remove(writer.id); assert.deepEqual(store.list('livepage').map(page => page.agentId), [other.id]);
  } finally { await program.stop(); store.close(); }
});

test('Rex Desk never stands in its own window, and a page that refuses says so', async () => {
  const { store, pages, agent } = desk(), writer = agent('Writer'), program = await pageProgram();
  const own = http.createServer((_, response) => response.end('{"stage":"","ready":true}')); await new Promise(done => { own.listen(0, '127.0.0.1', done); });
  try {
    for (const port of [4317, own.address().port]) assert.throws(() => pages.show(writer.id, { address: `http://localhost:${port}/` }), /Rex Desk itself/);
    const { id } = pages.show(writer.id, { address: `${program.address}shy` }); pages.allow(id, { yes: true, address: `${program.address}shy` }); assert.equal(await pages.state(id), 'refuses');
    // Another Rex Desk on this computer, in a program of its own, is known by how it answers.
    await program.stop(); assert.equal(await pages.state(id), 'off'); await program.start('as-desk'); assert.equal(await pages.state(id), 'desk');
  } finally { await program.stop(); own.close(); store.close(); }
});

test('the page gets the other name of this computer, and only its own address is let in', () => {
  const address = 'http://127.0.0.1:5173/?a="><b>&c', { headers, html } = framePage(pageAddress(address), '127.0.0.1:4317'), rules = headers['Content-Security-Policy'];
  assert.match(html, /src="http:\/\/localhost:5173\//); assert.doesNotMatch(html, /<b>/); assert.match(framePage(address, 'localhost:4317').html, /src="http:\/\/127\.0\.0\.1:5173\//);
  assert.match(rules, /default-src 'none'; frame-src http:\/\/localhost:5173;/); assert.match(rules, /frame-ancestors 'self'/);
  for (const text of [rules, html]) assert.doesNotMatch(text, /allow-(top|popups|modals|downloads)/);
  assert.match(headers['Permissions-Policy'], /camera=\(\).*fullscreen=\(self "http:\/\/localhost:5173"\)/); assert.match(WIDGET_RULES['Permissions-Policy'], /fullscreen=\(\)/);
});

test('the tool: an agent can show a page and read how it stands, and has no way to answer', async () => {
  const { desk: made, store, agent } = desk(), writer = agent('Writer');
  store.put('run', 'run-1', { id: 'run-1', role: 'specialist', specialistId: writer.id, state: 'running', createdAt: new Date().toISOString() });
  const server = createMcp(made, { role: 'specialist', runId: 'run-1' }), client = new Client({ name: 'test', version: '1' }), [here, there] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(there), client.connect(here)]);
  const use = async input => {
    const given = await client.callTool({ name: 'desk_widget', arguments: input }), text = given.content.map(part => part.text).join('');
    return given.isError ? text : JSON.parse(text);
  };
  const { id } = await use({ action: 'page', address: 'http://localhost:5999/', title: 'Film' });
  assert.equal((await use({ action: 'read', id })).state, 'ask'); assert.equal((await use({ action: 'read' })).pages.length, 1);
  assert.match(String(await use({ action: 'allow', id, yes: true })), /invalid/i);
  await use({ action: 'page', address: 'http://localhost:5999/', yes: true, answer: 'yes' }); assert.equal((await use({ action: 'read', id })).state, 'ask');
  assert.match(await use({ action: 'page', address: 'https://example.com/' }), /runs on this computer/);
  for (let at = 1; at < PAGE.each; at++) await use({ action: 'page', address: `http://localhost:${6000 + at}/` });
  assert.match(await use({ action: 'page', address: 'http://localhost:7000/' }), /pages there already/);
  await client.close(); store.close();
});
