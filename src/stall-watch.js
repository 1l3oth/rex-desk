import { Worker } from 'node:worker_threads';
import { appendFileSync } from 'node:fs';

const shared = new SharedArrayBuffer(16 + 512 + 16 + 8 + 256);
const beat = new Float64Array(shared, 0, 1), began = new Float64Array(shared, 8, 1), label = new Uint8Array(shared, 16, 512);
// What the answer check reads: the port, the requests open and connections held, and the oldest open request (since when, what).
const counts = new Int32Array(shared, 528, 3), oldestAt = new Float64Array(shared, 544, 1), oldest = new Uint8Array(shared, 552, 256);
let watcher = null, ticker = null, slowLog = '';
const SLOW_STEP_MS = 500;
// How often the watch looks. It also starts this much early, so no freeze over the threshold ends between two looks.
const LOOK_EVERY = 100;

export function doing(text) {
  const bytes = Buffer.from(String(text || '').slice(0, 200));
  label.fill(0); label.set(bytes.subarray(0, 511)); began[0] = Date.now();
}

// A request as the log may name it: the call, never an id, a file name or a person's words that are part of its address.
export function requestName({ method, url }) {
  const [first = '', second = '', ...rest] = String(url || '').split('?')[0].split('/').filter(Boolean), plain = part => (/^[a-z][a-z-]{0,30}$/.test(part) ? part : '…');
  if (first !== 'api') return `${method} /${first && plain(first)}${second ? '/…' : ''}`;
  const last = rest.at(-1);
  return `${method} /api/${plain(second)}${rest.length > 1 ? '/…' : ''}${last ? `/${rest.length > 1 && /\d|%/.test(rest.at(-2)) ? plain(last) : '…'}` : ''}`;
}

// The port the server answers on: from then on the watch also asks it /api/boot every few seconds from its own thread,
// so a server whose main thread is free but that takes no connections (seen 12-12, 0.0.189) says so in the log.
export function watchAnswers(port) { counts[0] = Number(port) || 0; }
export function openRequests(open, connections, since = 0, what = '') {
  counts[1] = open; counts[2] = connections; oldestAt[0] = since;
  oldest.fill(0); oldest.set(Buffer.from(String(what || '').slice(0, 200)).subarray(0, 255));
}

export function step(name, run) {
  doing(name); const start = performance.now();
  try { return run(); } finally {
    const ms = Math.round(performance.now() - start); doing('');
    if (ms > SLOW_STEP_MS && slowLog) { try { appendFileSync(slowLog, `${new Date().toISOString()} Slow step: ${name} took ${ms} ms\n`); } catch {} }
  }
}
export async function waitStep(name, run) {
  doing(`${name} (waiting; the server is free, so a freeze now is unmarked work)`);
  try { return await run(); } finally { doing(''); }
}

export function watchStalls({ logFile, threshold = 2000, every = 250, askEvery = 5000, askWait = 4000, pauseOnce = 0 } = {}) {
  if (watcher || !logFile) return;
  beat[0] = Date.now(); slowLog = logFile;
  ticker = setInterval(() => { beat[0] = Date.now(); }, every); ticker.unref();
  watcher = new Worker(`
    const { workerData: { shared, logFile, threshold, pauseOnce } } = require('node:worker_threads');
    const { appendFileSync } = require('node:fs');
    const http = require('node:http');
    const counts = new Int32Array(shared, 528, 3), oldestAt = new Float64Array(shared, 544, 1), oldest = new Uint8Array(shared, 552, 256);
    const beat = new Float64Array(shared, 0, 1), began = new Float64Array(shared, 8, 1), label = new Uint8Array(shared, 16, 512);
    const what = () => Buffer.from(label).toString('utf8').replace(/\\0+$/, '') || 'nothing marked';
    const write = line => { try { appendFileSync(logFile, \`\${new Date().toISOString()} \${line}\\n\`); } catch {} };
    // The step named, and how long it has run so far (it started before the freeze was noticed).
    const named = () => \`\${cause} (step running \${Math.max(0, Math.round(Date.now() - stepAt))} ms)\`;
    // An unmarked freeze names itself: the main thread is paused for a moment through the inspector and its stack is written,
    // so a freeze in code no step() covers (a sync read loop on a busy disk) still says which function it is in.
    const { Session } = require('node:inspector');
    const stackOf = done => {
      let session = null, over = false;
      const finish = text => { if (over) return; over = true; try { session?.disconnect(); } catch {} done(text); };
      try { session = new Session(); session.connectToMainThread(); } catch { return finish(''); }
      const timer = setTimeout(() => finish(''), 5000), files = new Map();
      session.on('Debugger.scriptParsed', ({ params }) => files.set(params.scriptId, params.url));
      session.on('Debugger.paused', ({ params }) => {
        clearTimeout(timer);
        const file = frame => String(frame.url || files.get(frame.location.scriptId) || '').split('/').slice(-2).join('/');
        const frames = params.callFrames.slice(0, 10).map(frame => (frame.functionName || '(anonymous)') + ' ' + file(frame) + ':' + (frame.location.lineNumber + 1));
        session.post('Debugger.resume', () => finish(frames.join(' < ')));
      });
      session.post('Debugger.enable', () => session.post('Debugger.pause'));
    };
    let since = 0, cause = '', told = 0, stepAt = 0, ticked = Date.now();
    // This watch runs on its own thread, so when it wakes late too, the whole process was held (the computer too busy, memory
    // paged out to a slow disk), not the server's own code: said as that, and not counted as a stuck main thread.
    if (pauseOnce) setTimeout(() => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, pauseOnce), 50);
    setInterval(() => {
      const gap = Date.now() - ticked; ticked = Date.now();
      if (gap - ${LOOK_EVERY} > threshold) { write(\`Rex Desk server process was paused for \${(gap / 1000).toFixed(1)}s (its watch thread too): the computer held the whole process, not a step of its own\`); return; }
      const late = Date.now() - beat[0];
      if (late > threshold - ${LOOK_EVERY}) {
        if (!since) { since = beat[0]; cause = what(); stepAt = began[0] || since; told = 0; stackOf(text => { if (text) write(\`Rex Desk server stuck in: \${text}\`); }); }
        // Said while still stuck too (at 10 s, 30 s, 60 s, then every minute): a server restarted while stuck never says it came back.
        const seconds = Math.round(late / 1000), marks = [10, 30, 60];
        if (seconds >= (marks[told] ?? (60 * (told - 1)))) { write(\`Rex Desk server stuck for \${seconds}s while: \${named()}\`); told++; }
      } else if (since) {
        write(\`Rex Desk server was stuck for \${((Date.now() - since) / 1000).toFixed(1)}s while: \${named()}\`); since = 0;
      }
    }, ${LOOK_EVERY});
    // The answer check: only while the main thread is free (a freeze is told above), and said once when it starts and once when it ends.
    let deaf = 0, misses = 0, asking = false;
    const open = () => { const at = oldestAt[0], text = Buffer.from(oldest).toString('utf8').replace(/\\0+$/, ''); return \`\${counts[1]} requests open, \${counts[2]} connections\${at && text ? \`, oldest \${text} for \${Math.round((Date.now() - at) / 1000)}s\` : ''}\`; };
    const ask = () => {
      if (asking || !counts[0] || Date.now() - beat[0] > threshold) return;
      asking = true;
      const done = problem => {
        asking = false;
        if (!problem) { if (deaf) write(\`Rex Desk server answers on its port again after \${((Date.now() - deaf) / 1000).toFixed(1)}s\`); deaf = 0; misses = 0; return; }
        if (++misses === 2 && !deaf) { deaf = Date.now(); write(\`Rex Desk server does not answer on port \${counts[0]} (\${problem}) while its main thread is free; \${open()}\`); }
      };
      const request = http.get({ host: '127.0.0.1', port: counts[0], path: '/api/boot', timeout: ${askWait}, agent: false }, response => { response.resume(); response.on('end', () => done('')); response.on('error', error => done(error.code || error.message)); });
      request.on('timeout', () => request.destroy(Object.assign(new Error('no answer in ${askWait} ms'), { code: 'no answer in ${askWait} ms' })));
      request.on('error', error => done(error.code || error.message));
    };
    setInterval(ask, ${askEvery});
  `, { eval: true, workerData: { shared, logFile, threshold, pauseOnce } });
  watcher.unref();
  watcher.on('error', () => { watcher = null; });
}

export function stopStallWatch() { clearInterval(ticker); ticker = null; void watcher?.terminate(); watcher = null; }
