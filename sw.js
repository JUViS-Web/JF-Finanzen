const CACHE_NAME = "jf-finanzen-shell-v21";
const ASSETS = ["./","./index.html","./css/style.css","./js/app.js","./js/auth.js","./js/config.js","./js/modules/accounts.js","./js/modules/dashboard.js","./js/modules/bookings.js","./js/modules/receipts.js","./js/modules/budgets.js","./js/modules/events.js","./js/modules/donations.js","./js/modules/audits.js","./js/modules/reports.js","./js/modules/settings.js","./manifest.json","./assets/jf-finanzen-logo.svg"];

self.addEventListener("install", event => {
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key !== CACHE_NAME).map(key => caches.delete(key)))).then(() => self.clients.claim()));
});

self.addEventListener("fetch", event => {
  if (event.request.method !== "GET") return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  event.respondWith(fetch(event.request).then(response => {
    if (response && response.ok) {
      const copy = response.clone();
      caches.open(CACHE_NAME).then(cache => cache.put(event.request, copy));
    }
    return response;
  }).catch(() => caches.match(event.request).then(cached => cached || Response.error())));
});
