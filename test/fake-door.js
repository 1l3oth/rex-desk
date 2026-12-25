// A stand-in for the Rex Desk account server while someone signs in: first proof, second step, trust, ask, three days.
import { createHash, randomBytes } from 'node:crypto';

export const API = 'https://accounts.test', MAIL_CODE = '246810', APP_CODE = '135790', OWN_CODE = '417093', BACKUP = 'ABCD-EFGH', PASSWORD = 'an account password';
const DAY = 86400000;

export function fakeDoor() {
  const people = new Map(), sessions = new Map(), handed = new Map(), trusted = new Map(), seen = [];
  const door = { people, sessions, seen, down: false, slow: {}, ways: { google: true, github: true, email: true, password: true, passkey: true }, now: () => Date.now() };
  const reply = (status, data) => ({ status, ok: status >= 200 && status < 300, json: async () => data });
  const no = (status, code, extra = {}) => reply(status, { error: { code, message: `server says ${code}`, ...extra } });
  door.person = (email, { step = false, computer = false, name = 'Lina', password = PASSWORD } = {}) => {
    const person = { id: `u-${email}`, email, name, image: null, step, computer, password, passkeys: [], notMine: false, backup: new Set([BACKUP.replace('-', '')]), left: 5, retryAfter: 0, spent: 0 };
    people.set(email, person); return person;
  };
  const open = (person, headers, { whole } = {}) => {
    const token = randomBytes(24).toString('base64url'), known = trusted.get(headers['x-rd-trust']) === person.email;
    sessions.set(token, { token, email: person.email, whole: whole ?? (!person.step || known), fresh: true, ask: null, wait: null, name: '', kind: '' });
    return reply(200, { token, user: { id: person.id, email: person.email, name: person.name, image: null } });
  };
  const state = session => {
    const person = people.get(session.email), user = { name: person.name, email: person.email, image: null };
    if (session.wait && session.wait.until <= door.now()) { session.whole = true; session.wait = null; }
    if (session.ask?.answer === 'yes') session.whole = true;
    if (session.whole) return { state: 'in', user };
    const wait = session.wait && { since: new Date(session.wait.since).toISOString(), until: new Date(session.wait.until).toISOString() };
    return { state: 'step', user, ways: { passkey: false, code: true, backup: person.backup.size > 0, computer: person.computer }, notMine: person.notMine, ask: session.ask && session.ask.answer !== 'yes' && Date.parse(session.ask.until) > Date.now() ? { number: session.ask.number, until: session.ask.until, answer: session.ask.answer } : null, wait, retryAfter: person.retryAfter };
  };
  door.fetcher = async (url, options = {}) => {
    const route = `${options.method || 'GET'} ${String(url).replace(API, '')}`, headers = options.headers || {}, body = options.body ? JSON.parse(options.body) : {};
    seen.push({ route, headers, body });
    if (door.gate && route.startsWith('POST /api/auth/sign-in/')) await door.gate;
    if (door.slow[route]) await new Promise(resolve => setTimeout(resolve, door.slow[route]));
    if (door.down) throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } });
    if (route === 'GET /health') return reply(200, { ok: true });
    if (route === 'GET /signin/ways') return reply(200, door.ways);
    if (route.startsWith('POST /api/auth/') && headers.origin !== API) return reply(403, { code: 'INVALID_ORIGIN', message: 'Invalid origin' });
    if (route === 'POST /api/auth/email-otp/send-verification-otp') return reply(200, { success: true });
    if (route === 'POST /api/auth/sign-in/email-otp') {
      if (body.otp === '000001') return reply(400, { code: 'OTP_EXPIRED', message: 'OTP expired' });
      if (body.otp === '000002') return reply(403, { code: 'TOO_MANY_ATTEMPTS', message: 'Too many attempts' });
      if (body.otp !== MAIL_CODE) return reply(400, { code: 'INVALID_OTP', message: 'Invalid OTP' });
      return open(people.get(body.email) || door.person(body.email, { name: '' }), headers);
    }
    if (route === 'POST /api/auth/sign-in/email') {
      const person = people.get(body.email);
      if (person?.retryAfter) return reply(429, { code: 'WAIT', message: 'Wait', retryAfter: person.retryAfter });
      if (person?.unconfirmed) return reply(403, { code: 'EMAIL_NOT_VERIFIED', message: 'Email not verified' });
      if (!person || person.password !== body.password) return reply(401, { code: 'INVALID_EMAIL_OR_PASSWORD', message: 'Invalid email or password', left: person ? --person.left : 4 });
      return open(person, headers);
    }
    if (route === 'POST /desktop/exchange') {
      const found = handed.get(body.code); handed.delete(body.code);
      if (!found || createHash('sha256').update(body.verifier).digest('base64url') !== found.challenge) return no(400, 'bad_code');
      const answer = await open(people.get(found.email) || door.person(found.email), headers, { whole: true }).json();
      return reply(200, { ...answer, expiresAt: new Date(Date.now() + 60 * DAY).toISOString() });
    }
    const session = sessions.get((headers.authorization || '').replace(/^Bearer /, ''));
    if (route === 'GET /signin/state') return reply(200, session ? state(session) : { state: 'out' });
    if (route === 'POST /api/auth/sign-out') { sessions.delete(session?.token); return reply(200, { success: true }); }
    if (!session) return no(401, 'signed_out');
    const person = people.get(session.email);
    if (route === 'POST /signin/name') { Object.assign(session, body); return reply(200, { ok: true }); }
    if (route === 'POST /signin/step/code' || route === 'POST /signin/step/backup') {
      if (person.retryAfter) return no(429, 'wait', { retryAfter: person.retryAfter });
      const backup = route.endsWith('backup'), typed = String(body.code).toUpperCase().replace(/[\s-]/g, '');
      if (backup ? !person.backup.delete(typed) : typed !== APP_CODE) return no(400, 'wrong', { left: --person.left });
      session.whole = true; const trustKey = body.trust ? randomBytes(32).toString('base64url') : undefined;
      if (trustKey) trusted.set(trustKey, person.email);
      return reply(200, { state: 'in', ...(trustKey ? { trustKey } : {}), ...(backup ? { backupLeft: person.backup.size } : {}) });
    }
    if (route === 'POST /signin/step/ask') {
      if (!person.computer) return no(409, 'not_now');
      session.ask = { number: '418 205', until: new Date(Date.now() + 5 * 60000).toISOString(), answer: 'waiting' }; return reply(200, { ask: session.ask });
    }
    if (route === 'POST /signin/step/not-you') { if (!person.notMine) return no(409, 'not_now'); person.mailed = (person.mailed || 0) + 1; return reply(200, { ok: true }); }
    if (route === 'POST /signin/step/lost') { session.wait ||= { since: door.now(), until: door.now() + 3 * DAY }; return reply(200, { wait: state(session).wait }); }
    if (route === 'POST /signin/step/lost/stop') { session.wait = null; return reply(200, { stopped: true }); }
    if (!session.whole) return no(401, 'step_needed');
    if (route === 'GET /v1/me') return reply(200, { user: { id: person.id, email: person.email }, plan: 'free', sync: { on: Boolean(person.sync) } });
    // Settings. Whoever signed in or showed who they are a moment ago is not asked again.
    const ways = [person.passkeys.length && 'passkey', person.step && 'code', person.step && person.backup.size && 'backup', !person.step && 'email'].filter(Boolean);
    const shown = () => { session.fresh = true; return reply(200, { ok: true, for: 600 }); };
    if (route === 'GET /v1/signing') return reply(200, { offered: { step: true, passkey: true }, on: person.step, code: person.step, backupLeft: person.step ? person.backup.size : 0, passkeys: person.passkeys, confirmed: session.fresh });
    if (route === 'POST /v1/signing/confirm/mail') { if (person.step) return no(409, 'not_now'); if (person.retryAfter) return no(429, 'wait', { retryAfter: person.retryAfter }); session.mailed = (session.mailed || 0) + 1; return reply(200, { ok: true }); }
    if (route === 'POST /v1/signing/confirm') {
      if (body.handed !== undefined) {
        const found = handed.get(body.handed); handed.delete(body.handed);
        return found?.email === person.email && createHash('sha256').update(body.verifier).digest('base64url') === found.challenge ? shown() : no(400, 'wrong');
      }
      const backup = String(body.backup ?? '').toUpperCase().replace(/[\s-]/g, '');
      if (body.mail !== undefined ? !person.step && session.mailed && body.mail === OWN_CODE : person.step && (body.code === APP_CODE || person.backup.delete(backup))) return shown();
      return no(400, 'wrong', { left: --person.left });
    }
    if (route === 'POST /v1/sessions/revoke-all') {
      if ((person.step || door.careful) && !session.fresh) return no(403, 'confirm_needed', { by: ways });
      for (const [token, item] of sessions) if (item.email === person.email) sessions.delete(token);
      return reply(200, { ok: true });
    }
    return no(404, 'not_found');
  };
  door.session = email => [...sessions.values()].filter(item => item.email === email).at(-1);
  door.browser = async (opened, email) => {
    const link = new URL(opened), code = randomBytes(12).toString('hex'); handed.set(code, { challenge: link.searchParams.get('challenge'), email });
    return fetch(`http://127.0.0.1:${link.searchParams.get('port')}/?${new URLSearchParams({ code, state: link.searchParams.get('state') })}`);
  };
  return door;
}

// Windows' own lock, pretended: what it gives back is not readable without it, and it can be asked what it was given.
export function fakeLock() {
  const flip = data => Buffer.from(data.map(byte => byte ^ 0x5a));
  return { seal: async data => flip(Buffer.from(data)), unseal: async data => flip(Buffer.from(data)) };
}
