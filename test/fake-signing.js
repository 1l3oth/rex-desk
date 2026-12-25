// The part of the stand-in account server that Settings talks to: what is on, the keys, who is signed in, and "Is it you?".
import { createHash } from 'node:crypto';

export const APP_CODE = '135790', OWN_CODE = '417093', SECRET = 'JBSWY3DPEHPK3PXP';
const CODES = ['7KQM-2XVD', 'W8NB-3FJY', 'M2CX-8RWH', 'T3JD-7BGU', 'X8HA-2CWP', 'H4RT-9PLC', 'D6ZG-5TKA', 'P9VL-4QNE', 'F5YK-6MZR', 'R4EN-9LTV'];
const DAY = 86400000, plain = text => String(text ?? '').toUpperCase().replace(/[\s-]/g, '');
// The ways someone still has to say who they are.
const waysOf = person => [person.passkeys.length && 'passkey', person.step && person.code && 'code', person.step && person.backup.size && 'backup', !person.step && 'email'].filter(Boolean);
const FRESH = [/^POST .*\/(on|off|backup|password|accounts|code|code\/start|passkeys\/start)$/, /^DELETE .*\/(code|passkeys\/[^/]+|accounts\/[^/]+)$/];

// Null when the person showed a moment ago who they are.
export const askFirst = (person, session, no) => session.fresh ? null : no(403, 'confirm_needed', { by: waysOf(person) });
export function settingsCall({ person, session, sessions, handed, route, body, reply, no }) {
  const [method, address] = route.split(' '), rest = address.slice('/v1/signing'.length), id = decodeURIComponent(rest.split('/')[2] || ''), ok = () => reply(200, { ok: true }), is = (verb, pattern) => method === verb && pattern.test(rest);
  const wrong = extra => no(400, 'wrong', extra), shown = () => { session.fresh = true; return reply(200, { ok: true, for: 600 }); };
  const lastWay = left => person.step && !left ? no(409, 'not_now') : null, left = () => ({ passkeys: person.passkeys.map(key => ({ ...key, here: false })), code: person.code ? { madeAt: person.madeAt, here: true } : null, backup: person.backup.size ? { madeAt: person.madeAt, here: true } : null, accounts: person.accounts.map(({ id: key, provider }) => ({ id: key, provider, madeAt: person.madeAt })) });
  if (rest === '' && method === 'GET') return reply(200, { offered: person.offered, on: person.step, code: person.code, backupLeft: person.backup.size, passkeys: person.passkeys, trusted: person.trusted, accounts: person.accounts,
    devices: [{ id: 'me', name: session.name || 'This computer', kind: 'computer', place: 'Phnom Penh, KH', usedAt: new Date().toISOString(), this: true, how: 'code' }, ...person.devices], atStep: person.atStep, undo: person.undo, asks: person.asks, waits: person.waits, confirmed: session.fresh });
  if (route.endsWith('/confirm/mail')) { if (person.step) return no(409, 'not_now'); if (person.retryAfter) return no(429, 'wait', { retryAfter: person.retryAfter }); session.mailed = (session.mailed || 0) + 1; return ok(); }
  if (rest === '/confirm') {
    if (body.handed !== undefined) {
      const found = handed.get(body.handed); handed.delete(body.handed);
      return found?.email === person.email && createHash('sha256').update(body.verifier).digest('base64url') === found.challenge ? shown() : wrong();
    }
    if (body.mail !== undefined ? !person.step && session.mailed && body.mail === OWN_CODE : person.step && (body.code === APP_CODE || person.backup.delete(plain(body.backup)))) return shown();
    return wrong({ left: --person.left });
  }
  const first = FRESH.some(pattern => pattern.test(route)) && askFirst(person, session, no); if (first) return first;
  if (rest === '/code/start') return reply(200, { secret: SECRET, uri: `otpauth://totp/Rex%20Desk:${person.email}?secret=${SECRET}&issuer=Rex%20Desk` });
  if (is('POST', /^\/code$/)) { if (body.code !== APP_CODE) return wrong({ left: --person.left }); person.code = true; return reply(200, { ready: true }); }
  if (is('DELETE', /^\/code$/)) { const no = lastWay(person.passkeys.length); if (no) return no; person.code = false; return ok(); }
  if (rest === '/passkeys/start') return reply(200, { url: 'https://app.test/passkey/new#a-ticket-for-one-key' });
  if (is('PATCH', /^\/passkeys\//)) { const key = person.passkeys.find(item => item.id === id); if (!key) return no(404, 'not_found'); key.name = body.name; return ok(); }
  if (is('DELETE', /^\/passkeys\//)) { const others = person.passkeys.filter(item => item.id !== id), no = lastWay(person.code || others.length); if (no) return no; person.passkeys = others; return ok(); }
  if (rest === '/backup') { person.backup = new Set(CODES.map(plain)); return reply(200, { codes: CODES }); }
  if (rest === '/on') {
    if (body.saved !== true) return no(400, 'bad_request'); if (!(person.code || person.passkeys.length) || !person.backup.size) return no(409, 'not_now'); if (person.mailDown) return no(503, 'mail_failed');
    person.step = true; person.undo = new Date(Date.now() + 7 * DAY).toISOString(); return reply(200, { on: true, others: person.devices });
  }
  if (rest === '/off') { Object.assign(person, { step: false, code: false, backup: new Set(), trusted: [], undo: null, atStep: [], waits: [] }); return reply(200, { on: false }); }
  if (rest === '/undo/mail') return person.undo ? ok() : no(409, 'not_now');
  if (rest === '/undo') { if (body.mail !== OWN_CODE) return wrong({ left: --person.left }); Object.assign(person, { step: false, code: false, backup: new Set(), devices: [], accounts: [], undo: null }); return reply(200, { on: false, ...left(), removed: { code: true, backup: true, passkeys: [] } }); }
  if (is('DELETE', /^\/devices$/)) { person.devices = []; return ok(); }
  if (is('DELETE', /^\/devices\//)) { for (const list of ['devices', 'atStep']) person[list] = person[list].filter(item => item.id !== id); return ok(); }
  if (is('DELETE', /^\/trusted\//)) { person.trusted = person.trusted.filter(item => item.id !== id); return ok(); }
  if (is('DELETE', /^\/accounts\//)) { person.accounts = person.accounts.filter(item => item.id !== id); return ok(); }
  if (rest === '/accounts') { person.again = body.provider; return ok(); }
  if (rest === '/password') { if (String(body.password).length < 10) return no(400, 'bad_request'); if (!person.accounts.some(item => item.provider === 'password')) person.accounts.push({ provider: 'password', id: 'a-pw' }); return ok(); }
  if (rest === '/waits/start') { if (!person.step) return no(409, 'not_now'); const wait = { since: new Date().toISOString(), until: new Date(Date.now() + 3 * DAY).toISOString() }; person.waits.push({ id: 'w-me', name: 'Rex Desk app', place: '', ...wait, this: true }); return reply(200, { wait }); }
  if (rest === '/waits/stop') { person.waits = []; return reply(200, { stopped: true }); }
  if (is('POST', /^\/asks\//)) { const asked = person.asks.find(item => item.id === id); if (!asked || (body.yes && body.number !== asked.number)) return no(404, 'not_found'); person.asks = person.asks.filter(item => item !== asked); person.said = body.yes; return ok(); }
  if (rest === '/not-me') { Object.assign(person, { devices: [], trusted: [], atStep: [], waits: [], ...(person.step ? {} : { accounts: [] }) }); for (const [token, item] of sessions) if (item.email === person.email && item !== session) sessions.delete(token); return reply(200, { ok: true, kept: Boolean(person.kept), ...left(), removed: { code: false, backup: false, passkeys: [] }, undo: person.undo }); }
  return no(404, 'not_found');
}
