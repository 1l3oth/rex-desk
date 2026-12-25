// Loaded as a file: the page CSP (script-src 'self') blocks inline scripts.
// The logo is drawn here, not loaded: these screens show when the server is down.
(() => {
  // Runs before the page loads its words, and while the server is away, so the texts are inline in both languages.
  let lang = 'en'; try { lang = (localStorage.getItem('rex-lang') || (navigator.language || '').slice(0, 2)).toLowerCase(); } catch { lang = (navigator.language || '').slice(0, 2).toLowerCase(); }
  const L = (english, khmer, korean) => (lang === 'km' ? khmer : lang === 'ko' ? korean : english);
  const MARK = '<svg class="boot-mark" viewBox="0 0 64 64" width="44" height="44" aria-hidden="true"><defs><linearGradient id="rex-mark-g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#5a97ff"/><stop offset="1" stop-color="#3a72e8"/></linearGradient></defs><rect x="2" y="2" width="60" height="60" rx="14" fill="url(#rex-mark-g)"/><g fill="#fff"><rect x="16" y="16" width="14" height="14" rx="3"/><rect x="34" y="16" width="14" height="14" rx="3"/><rect x="16" y="34" width="14" height="14" rx="3"/><rect x="34" y="34" width="14" height="14" rx="3" opacity=".47"/></g></svg>';
  let reason = '', opening = false, readyAt = 0;
  // Failed page scripts retry twice (1 s, 3 s) under a new address so a slow first answer is not cached as a failure.
  const RETRY_AFTER = [1000, 3000];
  let retrying = 0;
  function retryScript(el) {
    const url = new URL(el.src, location.href), tries = Number(url.searchParams.get('rex-retry')) || 0;
    if (tries >= RETRY_AFTER.length || !el.src.startsWith(location.origin)) return false;
    url.searchParams.set('rex-retry', String(tries + 1));
    retrying++;
    setTimeout(() => {
      const again = document.createElement('script'); if (el.type) again.type = el.type;
      again.onload = again.onerror = () => { retrying = Math.max(0, retrying - 1); };
      again.src = url.href; document.head.append(again);
    }, RETRY_AFTER[tries]);
    return true;
  }
  addEventListener('error', event => { if (event.target?.tagName === 'SCRIPT' && event.target.src && retryScript(event.target)) return; reason ||= event.message ? `${event.message}${event.filename ? ` in ${event.filename.replace(location.origin, '')}${event.lineno ? `:${event.lineno}` : ''}` : ''}` : (event.target?.src ? `Could not load ${event.target.src.replace(location.origin, '')}` : ''); }, true);
  const showFailed = async () => {
    // The page script started (chat.js marks the screen) and is only waiting for a slow first answer: that is not a broken page.
    const boot = document.querySelector('#root > .boot'); if (!boot || boot.querySelector('h2') || boot.dataset.started) return;
    if (retrying) { setTimeout(showFailed, 500); return; }
    // The server is still opening the desk (a one-time database compact can take minutes): the page waits for it, it is not broken.
    // Once it is ready, the page gets the usual 8 s to start.
    if (opening || (readyAt && Date.now() - readyAt < 8000)) { setTimeout(showFailed, 1000); return; }
    // No answer seen yet (on a slow disk the page files can hold every connection past 8 s): ask once before calling it broken.
    const now = await fetch('/api/boot', { cache: 'no-store' }).then(reply => reply.json()).catch(() => null);
    if (now?.ready === false) { opening = true; setTimeout(showFailed, 1000); return; }
    if (document.querySelector('#root > .boot') !== boot || boot.dataset.started) return;
    boot.classList.add('boot-msg'); boot.innerHTML = MARK + '<h2>' + L('Rex Desk could not open', 'Rex Desk មិនអាចបើកបានទេ', 'Rex Desk를 열지 못했어요') + '</h2><p class="boot-why"></p><p>' + L('A page file may be mid-edit, or the server may be updating.', 'ឯកសារទំព័រប្រហែលជាកំពុងត្រូវបានកែ ឬម៉ាស៊ីនមេកំពុងធ្វើបច្ចុប្បន្នភាព។', '페이지 파일을 수정하는 중이거나 서버가 업데이트하는 중일 수 있어요.') + '</p><div class="boot-actions"><button type="button" class="btn primary">' + L('Reload now', 'ផ្ទុកឡើងវិញឥឡូវនេះ', '지금 새로고침') + '</button><span class="boot-count"></span></div>';
    boot.querySelector('.boot-why').textContent = reason || L('The page script did not start.', 'ស្គ្រីបទំព័រមិនបានចាប់ផ្ដើមទេ។', '페이지 스크립트가 시작되지 않았어요.');
    boot.querySelector('button').onclick = () => location.reload();
    // Reload only when it can help; reloading into a stopped server leaves an error page that never retries.
    const count = boot.querySelector('.boot-count'), why = boot.querySelector('.boot-why');
    let left = 10;
    const gone = () => document.querySelector('#root > .boot') !== boot || boot.dataset.started;
    const waitRetry = () => { count.textContent = L('Trying the page file again…', 'កំពុងសាកល្បងឯកសារទំព័រម្ដងទៀត…', '페이지 파일을 다시 시도하는 중…'); setTimeout(tick, 500); };
    const tick = async () => {
      if (gone()) return;
      if (retrying) return waitRetry();
      if (left-- > 0) { count.textContent = L(`Checking again in ${left + 1}s`, `នឹងពិនិត្យម្ដងទៀតក្នុង ${left + 1} វិនាទី`); setTimeout(tick, 1000); return; }
      count.textContent = L('Checking…', 'កំពុងពិនិត្យ…', '확인하는 중…');
      const state = await deskState();
      if (gone()) return;
      // A retry may have been planned while the server was being asked: never reload over it.
      if (retrying) { left = 0; return waitRetry(); }
      // Signed out: a reload is sent on to the sign-in page by the relay.
      if (state !== 'down' && state !== 'frozen') location.reload();
      else { why.textContent = L('The Rex Desk server is not running. The desktop app starts it again by itself; in a browser, run Start-RexDesk.ps1.', 'ម៉ាស៊ីនមេ Rex Desk មិនកំពុងដំណើរការទេ។ កម្មវិធីលើកុំព្យូទ័របើកវាម្ដងទៀតដោយខ្លួនឯង។ ក្នុងកម្មវិធីរុករក សូមដំណើរការ Start-RexDesk.ps1។', 'Rex Desk 서버가 실행되고 있지 않아요. 데스크톱 앱은 자동으로 다시 시작하고, 브라우저에서는 Start-RexDesk.ps1을 실행하세요.'); left = 5; setTimeout(tick, 1000); }
    };
    tick();
  };
  setTimeout(showFailed, 8000);
  // Shows what the server is doing ("Making your database smaller and faster…: 40%") until it is ready. The page swaps its
  // start screen for its own copy while it loads, so a moment without the label must not end the watch.
  const stageTimer = setInterval(async () => {
    try {
      const boot = await (await fetch('/api/boot', { cache: 'no-store' })).json();
      if (boot.ready) { if (opening) readyAt = Date.now(); opening = false; clearInterval(stageTimer); return; }
      opening = true;
      const label = document.querySelector('#root > .boot:not(.boot-failed) span');
      if (label && boot.stage) label.textContent = `${boot.stage}…`;
    } catch { /* the server is still starting */ }
  }, 800);
  // Do not follow the relay's sign-in redirect: it fails like a stopped server and kept signed-out phones on "server stopped".
  // A frozen server still takes the connection and never answers, so the question has its own time limit.
  // Safari's engine (the Mac window, iPhones) names that limit AbortError; nothing else aborts this question.
  const ANSWER_WITHIN_MS = 5000;
  async function deskState() {
    try {
      const reply = await fetch('/api/auth', { cache: 'no-store', redirect: 'manual', signal: globalThis.AbortSignal?.timeout?.(ANSWER_WITHIN_MS) });
      if (reply.ok) return 'up';
      if (reply.status === 403 && (await reply.json()).approve) return 'refused';
      return reply.type === 'opaqueredirect' || reply.status === 401 ? 'signed-out' : 'down';
    } catch (error) { return ['TimeoutError', 'AbortError'].includes(error?.name) ? 'frozen' : 'down'; }
  }
  // This device is out: refused by the computer, or signed out on our server. The page clears what it keeps here (ui/src/lib/api.ts).
  const clearPage = async out => { const work = []; try { dispatchEvent(new CustomEvent('rex-out', { detail: { out, work } })); } catch { /* an old browser */ } await Promise.race([Promise.allSettled(work), new Promise(resolve => { setTimeout(resolve, ANSWER_WITHIN_MS); })]); };
  // A relay drop or a phone waking from sleep fails a check or two for a few seconds; only a longer silence is a stopped server.
  const STOPPED_AFTER_MS = 15000;
  // awaySince counts every silence, a busy computer too: a word about it before that long only worries people.
  let awaySince = 0, downSince = 0, cover = null, note = null, noteHome = null, stopped = false, asking = false;
  // The desk stays on screen, unsent text included; only this small line says the server is away.
  // It stands in the page's own place for it (ui/src/components/desk-note.tsx), or in the corner when there is no page yet.
  const placeNote = () => {
    const home = document.querySelector('.note-slot') || document.body;
    if (home === noteHome && note.isConnected !== false) return;
    // In the window bar a click or Tab opens the whole sentence.
    if (home.closest?.('.win-bar')) note.tabIndex = 0; else note.removeAttribute?.('tabindex');
    home.append(note); noteHome = home;
  };
  const showNote = () => {
    // The relay's own screen or line (rex-desk-api, EPOCH_SCRIPT) already says what is wrong.
    if (document.querySelector('[data-rd]')) { hideNote(); return; }
    // The network is back but the desk is not: "No connection" would be wrong now.
    if (cover?.dataset.kind === 'offline') { cover.remove(); cover = null; }
    if (cover) return;
    if (note) { placeNote(); return; }
    const full = L('Rex Desk is not answering. Reconnecting…', 'Rex Desk មិនឆ្លើយតបទេ។ កំពុងភ្ជាប់ឡើងវិញ…', 'Rex Desk가 응답하지 않아요. 다시 연결하는 중…');
    note = document.createElement('div'); note.title = full; note.className = 'offline reconnecting'; note.setAttribute('role', 'status'); note.dataset.feature = 'reconnecting';
    note.innerHTML = '<i class="of-dot" aria-hidden="true"></i><span class="of-text" aria-hidden="true">' + L('Reconnecting…', 'កំពុងភ្ជាប់ឡើងវិញ…', '다시 연결하는 중…') + '</span><span class="of-full">' + full + '</span>';
    placeNote();
  };
  const hideNote = () => { note?.remove(); note = noteHome = null; };
  // Over every window of the app, but under the strip that keeps an iPhone's clock readable (chat.css, 94).
  const showCover = (kind, html) => {
    if (cover?.dataset.kind === kind) return;
    if (!cover) { cover = document.createElement('div'); cover.className = 'boot boot-msg'; cover.style.zIndex = '93'; document.body.append(cover); }
    cover.dataset.kind = kind; cover.innerHTML = MARK + html;
  };
  const check = async () => {
    // The first load failed (server restarting for an update): reload once it answers.
    if (document.querySelector('#root > .boot-failed[data-retrying]')) return;
    if (document.querySelector('#root > .boot-failed')) {
      // At most 5 tries in a row, so a server that answers but cannot open the page does not reload it forever.
      let tries = 0; try { tries = Number(sessionStorage.getItem('rex-boot-retries')) || 0; } catch {}
      if (tries < 5 && !['down', 'frozen'].includes(await deskState())) { try { sessionStorage.setItem('rex-boot-retries', String(tries + 1)); } catch {} location.reload(); }
      return;
    }
    if (document.querySelector('#root > .boot')) return;
    if (document.hidden) { awaySince = 0; if (!stopped) downSince = 0; return; }
    try { sessionStorage.removeItem('rex-boot-retries'); } catch {}
    const asked = Date.now(), state = await deskState();
    // Back after a freeze: nothing was lost, so the page goes on as it is. Back after a real stop: it loads again.
    if (state === 'up') { awaySince = downSince = 0; hideNote(); if (cover || stopped) location.reload(); return; }
    if (state === 'refused') { await clearPage(state); location.reload(); return; }
    if (state === 'signed-out') {
      awaySince = downSince = 0; hideNote(); if (cover?.dataset.kind !== state) void clearPage(state);
      showCover('signed-out', '<h2>' + L('You are signed out', 'អ្នកបានចាកចេញហើយ', '로그아웃되었어요') + '</h2><p>' + L('Sign in again to open Rex Desk on this device.', 'សូមចូលម្តងទៀត ដើម្បីបើក Rex Desk លើឧបករណ៍នេះ។', '이 기기에서 Rex Desk를 열려면 다시 로그인하세요.') + '</p><div class="boot-actions"><button type="button" class="btn primary">' + L('Sign in', 'ចូល', '로그인') + '</button></div>');
      cover.querySelector('button').onclick = () => { location.href = '/'; };
      return;
    }
    // This device lost its network: the desk may be fine, so say that instead of "server stopped".
    if (globalThis.navigator?.onLine === false) { awaySince = downSince = 0; hideNote(); showCover('offline', '<h2>' + L('No connection', 'គ្មានការតភ្ជាប់', '연결 없음') + '</h2><p>' + L('This device is offline. Rex Desk reconnects by itself when the network is back.', 'ឧបករណ៍នេះគ្មានអ៊ីនធឺណិត។ Rex Desk នឹងតភ្ជាប់ឡើងវិញដោយខ្លួនឯង ពេលបណ្ដាញត្រឡប់មកវិញ។', '이 기기가 오프라인이에요. 네트워크가 돌아오면 Rex Desk가 자동으로 다시 연결해요.') + '</p><i class="boot-bar"></i>'); return; }
    awaySince ||= asked;
    if (state === 'frozen') { if (!stopped) downSince = 0; }
    else { downSince ||= Date.now(); if (Date.now() - downSince >= STOPPED_AFTER_MS) stopped = true; }
    if (cover || stopped || Date.now() - awaySince >= STOPPED_AFTER_MS) showNote();
  };
  setInterval(async () => { if (asking) return; asking = true; try { await check(); } finally { asking = false; } }, 4000);
})();
