// Linux: WebKit's own test driver starts the installed app and clicks in its window.
import { execFileSync, spawn } from 'node:child_process';
import { find, place } from './finder.mjs';
import { until } from './wait.mjs';

const BASE = 'http://127.0.0.1:4444', ELEMENT = 'element-6066-11e4-a52e-4f735466cecf';
async function ask(method, route, body) {
  const response = await fetch(BASE + route, { method, headers: { 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const { value } = await response.json();
  if (!response.ok) throw new Error(`${value?.error}: ${value?.message}`);
  return value;
}
export async function open({ app, env }) {
  const driver = spawn('WebKitWebDriver', ['--port=4444'], { env: { ...env, TAURI_AUTOMATION: 'true', TAURI_WEBVIEW_AUTOMATION: 'true' }, stdio: 'inherit' });
  await until('the driver', () => ask('GET', '/status'), 20);
  const session = await ask('POST', '/session', { capabilities: { alwaysMatch: { 'webkitgtk:browserOptions': { binary: app, args: [] } } } });
  const at = `/session/${session.sessionId}`, run = (script, args = []) => ask('POST', `${at}/execute/sync`, { script, args });
  await until('Rex Desk in the window', async () => (await ask('GET', `${at}/url`)).startsWith('http://127.0.0.1:4317'), 240);
  const get = async (name, kind) => (await run(`return (${find})(arguments[0], arguments[1])`, [name, kind]))?.[ELEMENT];
  // The browser opened for the sign-in covers the window, and the pictures are of the whole screen.
  const front = () => { execFileSync('xdotool', ['search', '--onlyvisible', '--class', 'rex-desk', 'windowactivate']); };
  const press = (name, kind) => until(`"${name}"`, async () => {
    front();
    const id = await get(name, kind); if (id) await ask('POST', `${at}/element/${id}/click`, {}); return id;
  });
  return {
    front,
    where: async text => {
      const box = await run(`return (${place})(arguments[0])`, [text]); if (!box) return null;
      const corner = execFileSync('xdotool', ['search', '--onlyvisible', '--class', 'rex-desk', 'getwindowgeometry', '--shell'], { encoding: 'utf8' });
      return { ...box, x: box.x + Number(/^X=(-?\d+)/m.exec(corner)[1]), y: box.y + Number(/^Y=(-?\d+)/m.exec(corner)[1]) };
    },
    click: name => press(name, 'button'),
    type: async (name, text) => { const id = await press(name, 'field'); await ask('POST', `${at}/element/${id}/clear`, {}); await ask('POST', `${at}/element/${id}/value`, { text }); },
    text: () => run('return document.body.innerText'),
    holds: (name, text) => run(`return (${find})(arguments[0], 'field')?.value === arguments[1]`, [name, text]),
    close: async () => { await ask('DELETE', at).catch(() => {}); driver.kill(); },
  };
}
