import { Worker } from 'node:worker_threads';
import { appendFileSync } from 'node:fs';

const shared = new SharedArrayBuffer(16 + 512);
const beat = new Float64Array(shared, 0, 1), began = new Float64Array(shared, 8, 1), label = new Uint8Array(shared, 16, 512);
let watcher = null, ticker = null, slowLog = '';
const SLOW_STEP_MS = 500;

export function doing(text) {
  const bytes = Buffer.from(String(text || '').slice(0, 200));
  label.fill(0); label.set(bytes.subarray(0, 511)); began[0] = Date.now();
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

export function watchStalls({ logFile, threshold = 3000, every = 250 } = {}) {
  if (watcher || !logFile) return;
  beat[0] = Date.now(); slowLog = logFile;
  ticker = setInterval(() => { beat[0] = Date.now(); }, every); ticker.unref();
  watcher = new Worker(`
    const { workerData: { shared, logFile, threshold } } = require('node:worker_threads');
    const { appendFileSync } = require('node:fs');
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
    let since = 0, cause = '', told = 0, stepAt = 0;
    setInterval(() => {
      const late = Date.now() - beat[0];
      if (late > threshold) {
        if (!since) { since = beat[0]; cause = what(); stepAt = began[0] || since; told = 0; stackOf(text => { if (text) write(\`Rex Desk server stuck in: \${text}\`); }); }
        // Said while still stuck too (at 10 s, 30 s, 60 s, then every minute): a server restarted while stuck never says it came back.
        const seconds = Math.round(late / 1000), marks = [10, 30, 60];
        if (seconds >= (marks[told] ?? (60 * (told - 1)))) { write(\`Rex Desk server stuck for \${seconds}s while: \${named()}\`); told++; }
      } else if (since) {
        write(\`Rex Desk server was stuck for \${((Date.now() - since) / 1000).toFixed(1)}s while: \${named()}\`); since = 0;
      }
    }, 500);
  `, { eval: true, workerData: { shared, logFile, threshold } });
  watcher.unref();
  watcher.on('error', () => { watcher = null; });
}

export function stopStallWatch() { clearInterval(ticker); ticker = null; void watcher?.terminate(); watcher = null; }
