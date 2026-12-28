const cacheName = 'ifm-trip-monitor-' + self.registration.scope;
const files = [
  'index.html', 'styles.css', 'install.js', 'app.webmanifest',
  'icons.js', 'data.js', 'road-model.js', 'roads.js', 'road-view.js',
  'charts.js', 'app.js', 'assets/mark.svg', 'assets/dm-sans.woff2',
  'assets/ifm-192.png', 'assets/ifm-512.png'
].map(file => new URL(file, self.registration.scope).href);

self.addEventListener('install', event => {
  event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(files)));
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = request.url === self.registration.scope ? files[0] : request.url;
  if (!files.includes(url)) return;
  event.respondWith((async () => {
    const cache = await caches.open(cacheName);
    try {
      const response = await fetch(request);
      if (response.ok) {
        await cache.put(url, response.clone()).catch(console.error);
        return response;
      }
      return await cache.match(url) || response;
    } catch (error) {
      const saved = await cache.match(url);
      if (saved) return saved;
      throw error;
    }
  })());
});
