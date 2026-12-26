// A stand-in for the cloud database and a signed-in browser, shared by the account and sync tests.
import { DatabaseSync } from 'node:sqlite';
import { createApp } from '../src/server.js';

// check runs before every call, with the connection and the read's SQL; it throws to act like a network that is down.
export function fakeTurso(check = () => {}) {
  const remote = new DatabaseSync(':memory:');
  const clientFactory = connection => ({
    async batch(statements) {
      check(connection); remote.exec('BEGIN');
      try { for (const statement of statements) typeof statement === 'string' ? remote.exec(statement) : remote.prepare(statement.sql)[/^\s*select/i.test(statement.sql) ? 'all' : 'run'](...statement.args); remote.exec('COMMIT'); }
      catch (error) { remote.exec('ROLLBACK'); throw error; }
    },
    async execute({ sql, args }) { check(connection, sql); return { rows: remote.prepare(sql).all(...args) }; },
    close() {},
  });
  return { remote, clientFactory };
}
export async function accountApp(root, options = {}) {
  const previous = process.env.REX_DATA_DIR; process.env.REX_DATA_DIR = root;
  try { return await createApp({ port: 0, ...options }); } finally { if (previous === undefined) delete process.env.REX_DATA_DIR; else process.env.REX_DATA_DIR = previous; }
}
export function browser(app) {
  let cookie = '';
  return async (route, { method = 'GET', data } = {}) => {
    const response = await fetch(app.address + route, { method, headers: { 'x-rex-desk': '1', 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, ...(data ? { body: JSON.stringify(data) } : {}) });
    const set = response.headers.get('set-cookie'); if (set) cookie = set.split(';')[0].endsWith('=') ? '' : set.split(';')[0];
    return { status: response.status, body: await response.json() };
  };
}
