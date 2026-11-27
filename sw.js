// 電波が無くても開けるようにする仕組み（service worker）
// 最初に開いたときに、アプリのファイルを全部端末に保存しておき、次からはそこから出す。
// アプリを直したら VERSION を変える → 新しい版のファイルを保存し直し、古い版は消す。
const VERSION = '2026-11-27.3';
const CACHE = `fcphoto-${VERSION}`;

// 配るファイルの一覧（ファイルを足したらここにも足す。試験で一覧とフォルダの中身を比べている）
const FILES = [
  './',
  'index.html',
  'style.css',
  'manifest.webmanifest',
  'js/app.js',
  'js/auto-exposure.js',
  'js/exif.js',
  'js/export.js',
  'js/grader.js',
  'js/jpeg.js',
  'js/params.js',
  'js/presets-store.js',
  'js/shader.js',
  'js/strips.js',
  'icons/icon-180.png',
  'icons/icon-192.png',
  'icons/icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    // 古い版が残らないよう、ブラウザーの一時保存を通さずに読む
    await cache.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith('fcphoto-') && key !== CACHE) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    // 保存してあるファイルなら、それを出す（アドレスの ? 以降は見ない）
    const hit = await cache.match(req, { ignoreSearch: true });
    if (hit) return hit;
    // 保存していないもの（試験のファイルなど）は、ふつうに読みに行く
    return fetch(req);
  })());
});
