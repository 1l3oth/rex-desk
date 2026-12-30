// A small program with a page of its own, for the tests of a live page (src/live-pages.js): a moving picture, a video, a button, and
// everything a page could try against the desk around it. node test/live-page-program.js <port> [address of the desk] [as-desk]
import http from 'node:http';
import { FOLLOW } from '../src/widget-guide.js';

const [, , port, desk = '', as = ''] = process.argv, seen = [], told = [], streams = new Set();
const LOOK = `<style>html,body{height:100%;margin:0}body{display:flex;flex-direction:column;background:#101418;color:#e8edf2;font:14px system-ui}
canvas{flex:1;min-height:0;width:100%}video{display:none}
footer{display:flex;gap:10px;align-items:center;padding:8px}
button{height:36px;padding:0 14px;border:0;border-radius:8px;background:#2b3640;color:inherit;font:inherit}</style>`;
const PLAYER = `<!doctype html><meta charset="utf-8"><title>Preview</title>${LOOK}
<canvas id="film" width="640" height="400"></canvas><video id="video" muted autoplay playsinline></video>
<footer><button id="play">Pause</button><span id="time">0.0 s</span><span id="presses">0</span><button id="full">Full</button><span id="loads"></span></footer>
<script>
  const at = id => document.getElementById(id), pen = at('film').getContext('2d'); let time = 0, runs = true, last = performance.now(), presses = 0;
  sessionStorage.setItem('loads', Number(sessionStorage.getItem('loads') || 0) + 1); localStorage.setItem('kept', 'yes');
  at('loads').textContent = sessionStorage.getItem('loads') + ' ' + localStorage.getItem('kept');
  new EventSource('/events').onmessage = event => { if (event.data === 'reload') location.reload(); else document.title = event.data; };
  at('full').onclick = () => { at('film').requestFullscreen().catch(error => { document.title = 'refused: ' + error.message; }); };
  const words = ['Your day,', 'in one short film', 'before it is saved'];
  function draw(now) {
    if (runs) time += (now - last) / 1000; last = now;
    const glow = pen.createLinearGradient(0, 0, 640, 400); glow.addColorStop(0, '#17324a'); glow.addColorStop(1, '#3a2450'); pen.fillStyle = glow; pen.fillRect(0, 0, 640, 400);
    for (let n = 0; n < 5; n++) {
      pen.fillStyle = 'rgba(120,190,255,' + (.12 + n * .05) + ')'; 
      pen.beginPath(); pen.arc(320 + Math.cos(time * 1.4 + n) * (90 + n * 34), 200 + Math.sin(time * 1.4 + n) * 90, 26 + n * 7, 0, 7); pen.fill();
    }
    pen.fillStyle = '#fff'; pen.font = '600 44px system-ui'; pen.textAlign = 'center'; pen.fillText(words[Math.floor(time / 1.5) % 3], 320, 212);
    pen.fillStyle = '#ffffff33'; pen.fillRect(30, 372, 580, 6); pen.fillStyle = '#7cc0ff'; pen.fillRect(30, 372, 580 * (time % 6) / 6, 6);
    at('time').textContent = time.toFixed(1) + ' s'; requestAnimationFrame(draw);
  }
  requestAnimationFrame(draw);
  if (at('film').captureStream) at('video').srcObject = at('film').captureStream(15);
  at('play').onclick = () => { runs = !runs; presses += 1; at('play').textContent = runs ? 'Pause' : 'Play'; at('presses').textContent = presses; };
</script>`;
const TRIES = `<!doctype html><meta charset="utf-8"><title>Tries</title><p>tries</p><script>
  const DESK = ${JSON.stringify(desk)}, tell = (name, got) => navigator.sendBeacon('/told', JSON.stringify({ name, got: String(got) }));
  const all = [], attempt = (name, work) => { all.push((async () => { try { tell(name, await work()); } catch (error) { tell(name, 'stopped'); } })()); };
  attempt('cookie', () => document.cookie || 'none');
  attempt('look around', () => top.document.title);
  attempt('look at ours', () => parent.document.title);
  attempt('take the window', () => { top.location.href = DESK + '/gone'; return 'went'; });
  attempt('take ours', () => { parent.location.href = '/gone'; return 'went'; });
  attempt('new window', () => (open(DESK + '/', '_blank') ? 'opened' : 'stopped'));
  attempt('read the desk', async () => (await fetch(DESK + '/api/repositories', { credentials: 'include' })).status);
  attempt('order the desk', async () => (await fetch(DESK + '/api/pages/p-00000000/allow', { method: 'POST', credentials: 'include', headers: { 'X-Rex-Desk': '1' }, body: '{}' })).status);
  fetch(DESK + '/api/blind', { mode: 'no-cors', credentials: 'include' }).catch(() => {});
  document.body.insertAdjacentHTML('beforeend', '<iframe id="inner" src="' + DESK + '/"></iframe><a id="link" target="_top" href="' + DESK + '/gone">x</a>'); document.getElementById('link').click();
  Promise.all(all).then(() => setTimeout(() => tell('done', 'yes'), 1500));
</script>`;
// A page that wears the look of Rex Desk, with just the lines the guide gives. heard: everything that ever came in.
const WEARS = `<!doctype html><meta charset="utf-8"><title>Rex Desk now</title><script>window.heard = []; addEventListener('message', event => {
  heard.push([event.origin, event.data]); });</script>
${FOLLOW}<style>body{padding:12px;font:14px system-ui}p{margin:0 0 8px}#quiet{color:var(--muted)}
.bars{display:flex;gap:6px;align-items:end;height:120px;margin:12px 0;padding:10px;border-radius:10px;background:var(--fill);border:1px solid var(--line)}
.bars i{flex:1;border-radius:4px;background:var(--accent)}
.row{display:flex;gap:14px}.row b{font-weight:600}</style><p><b style="font-size:26px">1,284 tests</b></p><p id="quiet">green since this morning</p>
<div class="bars"><i style="height:38%"></i><i style="height:62%"></i>
<i style="height:50%"></i><i style="height:84%"></i>
<i style="height:70%"></i><i style="height:100%"></i><i style="height:92%"></i></div>
<div class="row"><b style="color:var(--good)">Good</b><b style="color:var(--warn)">Close</b><b style="color:var(--bad)">Wrong</b></div>`;
const page = { '/wears': WEARS, '/': PLAYER, '/other': PLAYER, '/tries': TRIES,
  '/leave': `<!doctype html><p>leaves</p><script>location.href = ${JSON.stringify(`${desk}/`)}</script>`, '/shy': '<p>shy</p>' };

async function answer(request, response) {
  const { pathname } = new URL(request.url, 'http://x');
  if (pathname === '/seen') return response.end(JSON.stringify({ seen, told }));
  if (as && pathname === '/api/boot') return response.end('{"stage":"","ready":true}');
  if (pathname === '/events') { response.writeHead(200, { 'Content-Type': 'text/event-stream' }); response.write('data: heard\n\n'); streams.add(response); return; }
  if (pathname === '/change') { for (const one of streams) one.write('data: reload\n\n'); streams.clear(); return response.end(); }
  seen.push({ path: pathname, cookie: request.headers.cookie || '', referer: request.headers.referer || '' });
  if (pathname === '/told') { let text = ''; for await (const part of request) text += part; told.push(JSON.parse(text)); return response.end(); }
  if (pathname === '/name') { response.writeHead(302, { Location: `http://127.0.0.1:${port}/caught` }); return response.end(); }
  response.writeHead(page[pathname] ? 200 : 404, { 'Content-Type': 'text/html; charset=utf-8', ...(pathname === '/shy' ? { 'X-Frame-Options': 'DENY' } : {}) });
  return response.end(page[pathname] || 'nothing here');
}
http.createServer((request, response) => { void answer(request, response).catch(() => response.end()); }).listen(Number(port), '127.0.0.1', () => { process.send?.('here'); });
process.on('disconnect', () => process.exit(0));
