import test from 'node:test';
import assert from 'node:assert/strict';
import '../public/i18n.js';
import '../public/recorder.js';

// Hotfix (audit 5): any web page can open http://127.0.0.1:4317/jev?text=..., so a link only fills the box and never runs a command by itself.
// The page runs here with a tiny fake DOM: what matters is which calls it makes to Rex Desk.
async function openJev(search) {
  const calls = [], element = () => ({ value: '', innerHTML: '', textContent: '', className: '', dataset: {}, classList: { toggle() {} }, addEventListener() {}, focus() { this.focused = true; }, querySelector: () => null });
  const elements = {};
  globalThis.document = { body: { dataset: {} }, querySelector: selector => (elements[selector] ||= element()) };
  globalThis.location = { search };
  globalThis.addEventListener = () => {};
  globalThis.window = globalThis;
  globalThis.fetch = async (url, options = {}) => {
    calls.push({ url, method: options.method || 'GET' });
    const body = url.endsWith('/auth') ? { mode: 'none' } : url.endsWith('/computer') ? { control: { enabled: true }, voice: { installed: false } } : { done: true };
    return { ok: true, status: 200, json: async () => body };
  };
  await import(`../public/jev.js?${encodeURIComponent(search)}`);
  for (let i = 0; i < 20; i++) await new Promise(resolve => setTimeout(resolve, 5));
  return { calls, input: elements['#jev-text'] };
}

test('a /jev?text= link fills the box and waits for Enter: it never asks Rex Desk to do anything by itself', async () => {
  const { calls, input } = await openJev('?text=open%20win%2Br%20and%20type%20calc');
  assert.equal(input.value, 'open win+r and type calc', 'the words are shown');
  assert.ok(input.focused, 'the box is ready for Enter');
  assert.deepEqual(calls.filter(call => call.method !== 'GET'), [], 'nothing was run');
  assert.ok(!calls.some(call => call.url.includes('/computer/do')));
});
