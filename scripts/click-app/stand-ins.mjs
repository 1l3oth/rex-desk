// The account service and the AI the click test talks to: both made up, both on this machine, no key anywhere.
import http from 'node:http';

// The code of the sign-in mail, which nobody has to read here.
export const EMAIL = 'demo@example.com', MAIL_CODE = '246810';
const MODEL = 'demo-model';
const read = async request => { let text = ''; for await (const part of request) text += part; try { return JSON.parse(text || '{}'); } catch { return {}; } };
const serve = (port, answer) => new Promise((resolve, reject) => {
  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1'), route = `${request.method} ${url.pathname}`;
    const result = await answer(route, url, await read(request));
    response.writeHead(result ? 200 : 404, { 'content-type': 'application/json' });
    response.end(result?.lines ? result.lines.map(line => `${JSON.stringify(line)}\n`).join('') : JSON.stringify(result || { error: { code: 'not_found', message: 'Not part of the test.' } }));
  });
  server.once('error', reject); server.listen(port, '127.0.0.1', () => resolve(server));
});

export async function startStandIns({ reply, accountPort = 4390, aiPort = 11434, seen = () => {} }) {
  // Someone new: no name yet, and no other computer with a desk.
  const person = { id: 'demo', email: EMAIL, name: '', image: null };
  const account = await serve(accountPort, (route, _url, input) => {
    seen('account', route);
    if (route === 'GET /signin/ways') return { google: true, github: true, email: true, password: true, passkey: false };
    if (route === 'POST /api/auth/email-otp/send-verification-otp') return { success: true };
    if (route === 'POST /api/auth/sign-in/email-otp') return input.email === EMAIL && input.otp === MAIL_CODE ? { token: 'demo-session', user: person } : null;
    if (route === 'GET /signin/state') return { state: 'in', user: person };
    if (route === 'POST /api/auth/update-user') { person.name = input.name; return { status: true }; }
    if (route === 'GET /v1/signing') return { on: false, offered: { step: false, passkey: false }, devices: [] };
    if (route === 'GET /v1/me') return { user: person, plan: 'free', sync: { on: false }, space: { paid: false } };
    if (route === 'GET /health') return { ok: true };
    if (route === 'GET /flags' || route === 'GET /v1/flags') return { flags: {} };
    return null;
  });
  const ai = await serve(aiPort, (route, _url, input) => {
    seen('ai', route);
    if (route === 'GET /api/version') return { version: '0.0.0-stand-in' };
    if (route === 'GET /api/tags') return { models: [{ name: MODEL, size: 1, details: { parameter_size: '1' } }] };
    if (route === 'POST /api/show') return { capabilities: ['completion', 'tools'], model_info: { 'demo.context_length': 32768 } };
    if (route === 'POST /api/chat') return { lines: [{ message: { role: 'assistant', content: reply(input) } }, { done: true, prompt_eval_count: 10, eval_count: 10 }] };
    return null;
  });
  return { accountUrl: `http://127.0.0.1:${accountPort}`, close: () => { account.close(); ai.close(); } };
}
