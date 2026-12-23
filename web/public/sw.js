// Keeps a copy of the app itself, so it opens with no connection. The match data is saved by the page.
// API answers are never stored here: an old score must not look like a live one.
const CACHE = 'app-v1';

/** Store the page and everything it loads. The file names change with each build, so read them from the page. */
async function saveApp() {
  const cache = await caches.open(CACHE);
  const page = await fetch('/', { cache: 'no-cache' });
  if (!page.ok) throw new Error(`The page answered ${page.status}`);
  const files = filesIn(await page.clone().text());
  for (const css of files.filter((f) => f.endsWith('.css'))) files.push(...filesIn(await (await fetch(css)).text()));
  const wanted = new Set([...files, '/ball.svg', '/manifest.webmanifest']);
  await cache.addAll([...wanted]);
  await cache.put('/', page);
  for (const old of await cache.keys()) {
    const { pathname } = new URL(old.url);
    if (pathname !== '/' && !wanted.has(pathname)) await cache.delete(old); // left over from an earlier version
  }
}
const filesIn = (text) => text.match(/\/assets\/[\w.-]+\.(?:js|css|woff2|webp)\b/g) ?? [];

self.addEventListener('install', (event) => event.waitUntil(saveApp().then(() => self.skipWaiting())));
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const { pathname, origin } = new URL(request.url);
  if (request.method !== 'GET' || origin !== location.origin || pathname.startsWith('/api')) return;
  if (request.mode === 'navigate') {
    // Newest page first. When a new version is out, store it in full before it is needed offline.
    event.respondWith(fetch(request).then((page) => {
      if (page.ok) event.waitUntil(refresh(page.clone()));
      return page.status >= 500 ? caches.match('/').then((saved) => saved ?? page) : page; // the server is restarting
    }, () => caches.match('/')));
  } else {
    event.respondWith(caches.match(request).then((saved) => saved ?? fetch(request)));
  }
});

async function refresh(page) {
  const saved = await caches.match('/');
  if (saved && (await saved.text()) === (await page.text())) return;
  await saveApp();
}

// A wicket alert from the server. It shows even when the app is closed.
self.addEventListener('push', (event) => {
  const { title, body } = event.data.json();
  // One tag, so a new wicket replaces the last alert and they never pile up.
  event.waitUntil(self.registration.showNotification(title, { body, tag: 'wicket', renotify: true, icon: '/icon-192.png' }));
});
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(self.clients.matchAll({ type: 'window' }).then(([open]) => (open ? open.focus() : self.clients.openWindow('/'))));
});
