// The waiting page of a phone (src/phone-door.js): asks this computer every two seconds until the person there says yes or no.
const FAST_MS = 2000, SLOW_MS = 5000, SLOW_AFTER_MS = 120000, GIVE_UP_MS = 20000, ARRIVE_MS = 30000;
const door = JSON.parse(document.getElementById('door').textContent), body = document.body, opened = Date.now();
let timer = 0, missed = 0, asking = false, leaving = false;

let lang = document.documentElement.lang;
try { const chosen = localStorage.getItem('rex-lang'); if (door.words[chosen]) lang = chosen; } catch { /* storage is off */ }
document.documentElement.lang = lang;
const say = (key, place = key) => { const text = door.words[lang][key].replaceAll('{0}', door.computer), box = document.querySelector(`[data-says="${place}"]`); if (box.textContent !== text) box.textContent = text; };
for (const box of document.querySelectorAll('[data-says]')) say(box.dataset.says);

// The next page may take its time: asking on would start its load over each time.
function leave() { leaving = true; location.reload(); }
function show({ state, number, computer }) {
  if (state === 'in') return leave();
  if (computer && computer !== door.computer) { door.computer = computer; for (const key of ['same', 'once']) say(key); }
  if (state === 'waiting') { document.querySelector('.number').textContent = `${number.slice(0, 3)} ${number.slice(3)}`; body.toggleAttribute('data-unnumbered', !number); }
  if (state === 'waiting' || state === 'no') body.dataset.state = state;
}
function silent(on) { body.toggleAttribute('data-silent', on); say(on ? 'silent' : 'wait', 'wait'); }

async function ask(action = '') {
  clearTimeout(timer); asking = true; leaving = false;
  const stop = new AbortController(), late = setTimeout(() => stop.abort(), GIVE_UP_MS);
  try {
    const answer = await fetch('/api/phone-door', { cache: 'no-store', redirect: 'manual', signal: stop.signal, ...(action ? { method: 'POST', headers: { 'content-type': 'application/json', 'x-rex-desk': '1' }, body: JSON.stringify({ action }) } : {}) });
    // The sign-in of this phone ended: only a page load can follow to the sign-in page.
    if (answer.type === 'opaqueredirect') return leave();
    if (!answer.ok) throw new Error(String(answer.status));
    show(await answer.json()); missed = 0; silent(false);
  } catch { missed += 1; if (missed > 1) silent(true); }
  finally { clearTimeout(late); asking = false; next(); }
}
// After a no there is nothing to wait for, and this phone is signed out: another question would only lead away from the answer.
const quiet = () => document.hidden || body.dataset.state === 'no';
function next() {
  clearTimeout(timer); if (quiet()) return;
  timer = setTimeout(() => void ask(), leaving ? ARRIVE_MS : Date.now() - opened > SLOW_AFTER_MS ? SLOW_MS : FAST_MS);
}
document.addEventListener('visibilitychange', () => { if (document.hidden) clearTimeout(timer); else if (!asking && !quiet()) void ask(); });
addEventListener('pageshow', event => { if (event.persisted && !quiet()) void ask(); });
document.getElementById('stop').addEventListener('click', () => { void ask('stop').finally(() => { clearTimeout(timer); location.assign('/__rd/'); }); });
document.getElementById('again').addEventListener('click', () => { if (asking) return; body.dataset.state = 'waiting'; body.toggleAttribute('data-unnumbered', true); void ask('again'); });
next();
