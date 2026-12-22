import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { relayFrame, readRelayFrame, RELAY_OP } from '../src/phone-relay-frame.js';

export const temporary = label => mkdtempSync(path.join(os.tmpdir(), `rex-desk-${label}-`));
// The app has no model names of its own: a test that needs some says what this AI listed.
export const CLAUDE_LISTED = [{ id: 'claude-opus-5-5', label: 'Opus 5.5' }, { id: 'claude-sonnet-5-5', label: 'Sonnet 5.5' }, { id: 'claude-haiku-5-5', label: 'Haiku 5.5' }, { id: 'claude-fable-5-1', label: 'Fable 5.1' }];
export const listClaudeModels = store => store.put('models', 'list', { id: 'list', items: CLAUDE_LISTED });

// The message box keeps the AI, model, effort and permission behind one settings chip: these open it, list and pick the way a person does.
const exact = text => new RegExp(`^\\s*${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`);
export async function openChip(page) {
  if (!await page.locator('.set-pop').count()) await page.locator('.composer .set-chip').click();
  await page.locator('.set-pop').waitFor();
}
export async function closeChip(page) {
  if (await page.locator('.set-pop').count()) await page.keyboard.press('Escape');
  await page.locator('.set-pop').waitFor({ state: 'detached' });
}
// id is opt-provider, opt-model, opt-effort or opt-mode, as the hidden fields that hold the values.
export async function chipOptions(page, id) {
  await openChip(page);
  if (id === 'opt-effort') return page.locator('.set-pop [data-effort]').allInnerTexts();
  if (!await page.locator('.pop .pop-item').count()) await page.locator(`.set-pop [data-pick="${id}"] .pick2-btn`).click();
  await page.locator('.pop .pop-item').first().waitFor();
  const items = await page.locator(id === 'opt-provider' ? '.pop .pop-item b' : '.pop .pop-item').allInnerTexts();
  await page.locator(`.set-pop [data-pick="${id}"] .pick2-btn`).click();
  await page.locator('.pop').waitFor({ state: 'detached' });
  return items;
}
const CHIP_PARTS = { 'opt-provider': '.set-pop [data-pick="opt-provider"]', 'opt-model': '.set-pop [data-pick="opt-model"]', 'opt-effort': '.set-pop [data-effort]', 'opt-mode': '.set-pop [data-pick="opt-mode"]' };
export async function chipHas(page, id) {
  await openChip(page);
  return await page.locator(CHIP_PARTS[id]).count() > 0;
}
export async function chipPick(page, id, text) {
  await openChip(page);
  if (id === 'opt-effort') await page.locator('.set-pop [data-effort]', { hasText: exact(text) }).click();
  else {
    await page.locator(`.set-pop [data-pick="${id}"] .pick2-btn`).click();
    const items = page.locator('.pop .pop-item');
    await (id === 'opt-provider' ? items.filter({ has: page.locator('b', { hasText: exact(text) }) }) : items.filter({ hasText: text }).first()).click();
    if (id === 'opt-provider') return;
  }
  await page.waitForFunction(want => (document.querySelector('.composer .set-chip')?.getAttribute('data-tip') || '').includes(want), text, { timeout: 5000 });
}

// A phone relay without the network (peer-files, shared-page-window): sockets that replay frames, and a fetcher that carries
// each file request to the desk holding it, the way the relay does.
export function fakeSocket() {
  const listeners = {}, socket = { readyState: 1, onSend: () => {}, addEventListener: (name, fn) => { listeners[name] = fn; }, send: frame => socket.onSend(readRelayFrame(frame)), close() {}, emit: (name, event) => listeners[name]?.(event) };
  socket.play = (op, streamId, payload) => socket.emit('message', { data: relayFrame(op, streamId, payload) });
  return socket;
}
export function fakeRelay(holders, { account = 'user-1' } = {}) {
  let next = 0; const streams = new Map(), asked = [];
  for (const [node, socket] of holders) socket.onSend = frame => {
    const stream = streams.get(frame.streamId); if (!stream) return;
    if (frame.op === RELAY_OP.RES) { const head = JSON.parse(frame.payload); stream.head(head); }
    else if (frame.op === RELAY_OP.RES_BODY) { if (frame.payload.length) stream.controller.enqueue(new Uint8Array(frame.payload)); else { stream.controller.close(); streams.delete(frame.streamId); } }
    else if (frame.op === RELAY_OP.ABORT) { stream.controller.error(new Error('aborted')); streams.delete(frame.streamId); }
    void node;
  };
  const fetcher = async (url, { headers = {} } = {}) => {
    const address = new URL(url), [, , , , node] = address.pathname.split('/');
    asked.push({ node, key: address.searchParams.get('key'), range: headers.range || '' });
    if (headers.authorization !== 'Bearer desk-a-token') return new Response('', { status: 401 });
    const socket = holders.get(decodeURIComponent(node)); if (!socket) return new Response('desk offline', { status: 503 });
    const streamId = (next += 2);
    return new Promise(resolve => {
      const stream = {}; let controller;
      const body = new ReadableStream({ start(c) { controller = c; }, cancel() { socket.play(RELAY_OP.ABORT, streamId, Buffer.from('{}')); streams.delete(streamId); } });
      stream.controller = { enqueue: chunk => controller.enqueue(chunk), close: () => controller.close(), error: error => controller.error(error) };
      stream.head = head => { const out = new Headers(); for (const [key, value] of Object.entries(head.headers || {})) out.set(key, String(value)); resolve(new Response([204, 304].includes(head.status) ? null : body, { status: head.status, headers: out })); };
      streams.set(streamId, stream);
      socket.play(RELAY_OP.REQ, streamId, Buffer.from(JSON.stringify({ method: 'GET', path: `/api/peer/file?key=${encodeURIComponent(address.searchParams.get('key'))}`, headers: headers.range ? { range: headers.range } : {}, device: { id: `desk.${address.searchParams.get('from')}`, name: 'A phone' }, account: { id: account }, end: true })));
    });
  };
  return { fetcher, asked };
}
