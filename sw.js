const CACHE = 'haidara-v22';
const ASSETS = [
  './',
  './index.html',
  './features.js',
  './features.css',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png',
  './assets/038277f5c81df83b7967fc750207ce23.jpg',
  './assets/1000075187.jpg',
  './assets/1000075188.jpg',
  './assets/1000075189.jpg',
  './assets/1000075190.jpg',
  './assets/1000075191.jpg',
  './assets/1000075192.jpg',
  './assets/1000075193.jpg',
  './assets/1000075194.jpg',
  './assets/1000075195.jpg',
  './assets/1000075196.jpg',
  './assets/1000075197.jpg',
  './assets/1000075198.jpg',
  './assets/1000075199.jpg',
  './assets/1000075200.jpg',
  './assets/1000075201.jpg',
  './assets/1000075202.jpg',
  './assets/1000075203.jpg',
  './assets/1000075204.jpg',
  './assets/1000075205.jpg',
  './assets/1000075206.jpg',
  './assets/1000075207.jpg',
  './assets/1000075208.jpg',
  './assets/1000075209.jpg',
  './assets/1000075210.jpg',
  './assets/1000075211.jpg',
  './assets/1000075212.jpg',
  './assets/1000075213.jpg',
  './assets/1000075214.jpg',
  './assets/1000075215.jpg',
  './assets/1000075216.jpg',
  './assets/1000075217.jpg',
  './assets/1000075218.jpg',
  './assets/1000075219.jpg',
  './assets/1000075220.jpg',
  './assets/1000075221.jpg',
  './assets/1000075222.jpg',
  './assets/1000075223.jpg',
  './assets/1000075224.jpg',
  './assets/1000075225.jpg',
  './assets/1000075241.jpg',
  './assets/1000075242.jpg',
  './assets/1000075243.jpg',
  './assets/1000075244.jpg',
  './assets/1000075245.jpg',
  './assets/1000075246.jpg',
  './assets/1000075247.jpg',
  './assets/1000075248.jpg',
  './assets/1000075249.jpg',
  './assets/1000075250.jpg',
  './assets/1000075251.jpg',
  './assets/1000075252.jpg',
  './assets/1000075458.jpg',
  './assets/1000075459.jpg',
  './assets/1000075460.jpg',
  './assets/1000075461.jpg',
  './assets/1000075462.jpg',
  './assets/1000075463.jpg',
  './assets/1000075464.jpg',
  './assets/enceinte-portable-sing-e.jpg',
  './assets/cable-nqtel-usb-c-lightning.jpg',
  './assets/trepied-neepho-np-z1.jpg',
  './assets/perche-selfie-h12d.jpg'
];

async function precacheAssets(cache) {
  await Promise.all(ASSETS.map(async (asset) => {
    const cacheUrl = new URL(asset, self.registration.scope);
    const fetchUrl = new URL(cacheUrl);
    fetchUrl.searchParams.set('__precache', CACHE);
    const response = await fetch(new Request(fetchUrl, { cache: 'reload' }));
    if (!response.ok) throw new Error(`Unable to precache ${asset}: ${response.status}`);
    await cache.put(cacheUrl.href, response);
  }));
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then(precacheAssets).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key.startsWith('haidara-') && key !== CACHE)
          .map((key) => caches.delete(key))
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;

  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const isNavigation = request.mode === 'navigate';
    const isAppShell = ['index.html', 'features.js', 'features.css', 'manifest.webmanifest'].some((path) =>
      url.pathname.endsWith(`/${path}`)
    );

    if (isNavigation || isAppShell) {
      try {
        const response = await fetch(request, { cache: 'no-store' });
        if (response.ok && response.type === 'basic') await cache.put(request, response.clone());
        return response;
      } catch (error) {
        const cached = isNavigation
          ? await cache.match('./index.html')
          : await cache.match(request);
        if (cached) return cached;
        throw error;
      }
    }

    const cached = await cache.match(request);
    if (cached) return cached;
    const response = await fetch(request);
    if (response.ok && response.type === 'basic') await cache.put(request, response.clone());
    return response;
  })());
});
