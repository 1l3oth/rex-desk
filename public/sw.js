const BUILD = '__REX_BUILD__';
const CACHE = `rexdesk-app-${BUILD}`;
const OFFLINE = '/offline.html';
const PRECACHE = ['__REX_PRECACHE__'];
const APP_FILES = new Set(PRECACHE);
const keepable = response => Boolean(response) && response.status === 200 && response.type === 'basic' && !response.redirected;
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => Promise.allSettled(PRECACHE.map(file => fetch(file, { cache: 'reload' }).then(response => keepable(response) ? cache.put(file, response) : null)))));
  self.skipWaiting();
});
self.addEventListener('activate', event => { event.waitUntil(caches.keys().then(names => Promise.all(names.filter(name => name !== CACHE && name !== OPENING).map(name => caches.delete(name)))).then(() => self.clients.claim())); });
function isAppFile(url) { return url.origin === self.location.origin && !url.search && APP_FILES.has(url.pathname); }
const pageBuild = new Map();
self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).then(response => { if (event.resultingClientId) { if (pageBuild.size > 100) pageBuild.clear(); pageBuild.set(event.resultingClientId, response.headers.get('X-Rex-Build') || ''); } return response; })
      .catch(() => { if (event.resultingClientId) pageBuild.set(event.resultingClientId, BUILD); return caches.match(OFFLINE); }));
    return;
  }
  if (!isAppFile(url)) return;
  if (pageBuild.get(event.clientId) !== BUILD) return;
  event.respondWith(caches.match(url.pathname).then(saved => saved || fetch(request).then(response => {
    if (keepable(response)) { const copy = response.clone(); caches.open(CACHE).then(cache => cache.put(url.pathname, copy)); }
    return response;
  })));
});

// Every push shows a notice (a phone that gets a push and shows nothing is cut off by Apple and Google), tagged by message so repeats replace it.
const SCREENS = new Set(['main', 'inbox', 'room', 'run', 'task', 'tasks']);
function hashOf(target) {
  const type = SCREENS.has(target?.type) ? target.type : 'main', id = type === 'main' || type === 'inbox' || type === 'tasks' ? '' : String(target?.id || '');
  return `#/${type}${id ? `/${encodeURIComponent(id)}` : ''}`;
}
function readPush(data) {
  try { const notice = data ? data.json() : null; if (notice && typeof notice === 'object') return notice; } catch { }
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
self.addEventListener('notificationclick', event => {
  event.notification.close();
  const hash = event.notification.data?.hash || '#/main';
  event.waitUntil(keepOpening(hash).then(() => self.clients.matchAll({ type: 'window', includeUncontrolled: true })).then(async windows => {
    const win = windows.find(item => new URL(item.url).origin === self.location.origin);
    if (win) { await win.focus(); win.postMessage({ type: 'rex-open', hash }); return; }
    return self.clients.openWindow(`/${hash}`);
  }));
});
self.addEventListener('message', event => {
  if (event.data?.type !== 'rex-opening' || !event.source) return;
  event.waitUntil(takeOpening().then(hash => { if (hash) event.source.postMessage({ type: 'rex-open', hash }); }));
});
