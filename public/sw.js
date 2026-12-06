// Rex Desk as an installed app. On a phone the app is loaded through the relay from the home computer, so every script,
// style and icon would otherwise cross the relay on each open. This worker keeps the app's own files saved on the phone,
// so only data (messages, lists, photos) still goes through the relay. The cache is named after the running build; the
// server writes it in when it serves this file, so a new release makes a new worker and a new cache and the old one is
// dropped. Nothing private is saved: only code, styles and icons are cached, and a page open always goes to the computer,
// so a signed-out phone is sent to sign in instead of showing a saved page.
const BUILD = '__REX_BUILD__';
const CACHE = `rexdesk-app-${BUILD}`;
const OFFLINE = '/offline.html';
// The app's own files, written in by the server (public scripts and styles, fonts, icons, the offline page and the vendor
// bundles). Saved at install so the next open needs none of them from the relay. Saved one by one, so one file that fails
// to come (a slow relay) does not throw the whole save away; the rest are still kept and the missing one is fetched later.
const PRECACHE = ['__REX_PRECACHE__'];
// Only the files on that list are ever saved: an image of an agent's chat (/artifacts/...) or any other signed-in file is
// never kept on the phone, whatever its name ends in.
const APP_FILES = new Set(PRECACHE);
// A copy is kept only when it is the file itself: a redirect (to sign in, or anywhere else) is never saved in its place.
const keepable = response => Boolean(response) && response.status === 200 && response.type === 'basic' && !response.redirected;
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => Promise.allSettled(PRECACHE.map(file => fetch(file, { cache: 'reload' }).then(response => keepable(response) ? cache.put(file, response) : null)))));
  self.skipWaiting();
});
self.addEventListener('activate', event => { event.waitUntil(caches.keys().then(names => Promise.all(names.filter(name => name !== CACHE && name !== OPENING).map(name => caches.delete(name)))).then(() => self.clients.claim())); });
// The app's own files, by the list above, with no query. Not the data API, not language files, not pages.
function isAppFile(url) { return url.origin === self.location.origin && !url.search && APP_FILES.has(url.pathname); }
// The build of each open page, from its X-Rex-Build header. While a new release installs, this worker can still be the one
// answering a page of the new build; that page's files then come from the computer, not from this build's saved copies.
// A page this worker did not see load (it was stopped in between) is not known, so its files come from the computer too.
const pageBuild = new Map();
self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  // A page open always asks the computer, so a signed-out phone is sent to sign in and a new release's page loads. Only
  // when the computer cannot be reached does the saved offline page show.
  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).then(response => { if (event.resultingClientId) { if (pageBuild.size > 100) pageBuild.clear(); pageBuild.set(event.resultingClientId, response.headers.get('X-Rex-Build') || ''); } return response; })
      .catch(() => { if (event.resultingClientId) pageBuild.set(event.resultingClientId, BUILD); return caches.match(OFFLINE); }));
    return;
  }
  if (!isAppFile(url)) return; // data and everything else: straight to the computer, never saved.
  if (pageBuild.get(event.clientId) !== BUILD) return; // another build's page, or one not seen: straight to the computer.
  // An app file never changes within a build, so a saved copy is served without touching the relay; a new build has a new
  // cache, so nothing stale survives a release.
  event.respondWith(caches.match(url.pathname).then(saved => saved || fetch(request).then(response => {
    if (keepable(response)) { const copy = response.clone(); caches.open(CACHE).then(cache => cache.put(url.pathname, copy)); }
    return response;
  })));
});

// ---------- phone notifications (web push) ----------
// The computer locks each notice for this phone; the browser unlocks it and hands it here. Every push shows a notice (a
// phone that gets a push and shows nothing is cut off by Apple and Google), tagged by message so a repeat or the same
// message from another computer replaces the old one. If that chat is already open and in front, the notice is quiet.
const SCREENS = new Set(['main', 'inbox', 'room', 'run', 'task', 'tasks']);
function hashOf(target) {
  const type = SCREENS.has(target?.type) ? target.type : 'main', id = type === 'main' || type === 'inbox' || type === 'tasks' ? '' : String(target?.id || '');
  return `#/${type}${id ? `/${encodeURIComponent(id)}` : ''}`;
}
function readPush(data) {
  try { const notice = data ? data.json() : null; if (notice && typeof notice === 'object') return notice; } catch { /* falls through */ }
  return { title: 'Rex Desk', body: 'Open Rex Desk to read it.' };
}
self.addEventListener('push', event => {
  const notice = readPush(event.data), hash = hashOf(notice.target);
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(windows => {
    const onScreen = windows.some(win => win.visibilityState === 'visible' && new URL(win.url).hash === hash);
    return self.registration.showNotification(String(notice.title || 'Rex Desk').slice(0, 120), {
      body: String(notice.body || ''), tag: String(notice.tag || hash), icon: '/icon-192.png', badge: '/icon-192.png',
      data: { hash }, silent: onScreen, renotify: false,
    });
  }));
});
// The chat of the last tap, kept 5 minutes. When the phone's sign-in has ended, the tap goes through sign-in and the desk
// opens on its home screen without the chat in its address; the page then asks for this and opens the chat (pwa.js).
const OPENING = 'rexdesk-opening', OPENING_KEY = '/__rex-opening', OPENING_MS = 5 * 60_000;
const keepOpening = hash => caches.open(OPENING).then(cache => cache.put(OPENING_KEY, new Response(JSON.stringify({ hash, at: Date.now() })))).catch(() => {});
async function takeOpening() {
  try {
    const cache = await caches.open(OPENING), saved = await cache.match(OPENING_KEY); if (!saved) return '';
    await cache.delete(OPENING_KEY);
    const { hash, at } = await saved.json();
    return Date.now() - Number(at) < OPENING_MS ? String(hash || '') : '';
  } catch { return ''; }
}
// A tap brings an open Rex Desk to the front on that chat, or opens it there.
self.addEventListener('notificationclick', event => {
  event.notification.close();
  const hash = event.notification.data?.hash || '#/main';
  event.waitUntil(keepOpening(hash).then(() => self.clients.matchAll({ type: 'window', includeUncontrolled: true })).then(async windows => {
    const win = windows.find(item => new URL(item.url).origin === self.location.origin);
    if (win) { await win.focus(); win.postMessage({ type: 'rex-open', hash }); return; }
    return self.clients.openWindow(`/${hash}`);
  }));
});
// A page that just loaded asks for the chat of a tap; it gets it once.
self.addEventListener('message', event => {
  if (event.data?.type !== 'rex-opening' || !event.source) return;
  event.waitUntil(takeOpening().then(hash => { if (hash) event.source.postMessage({ type: 'rex-open', hash }); }));
});
