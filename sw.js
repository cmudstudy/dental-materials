// 由 tools/build_sw.py 產生，不要手改
const CACHE = 'dental-materials-778d0bacf3b1';
const INFO = {"version": "1.10.1", "date": "2026-12-31", "time": "23:20"};
const FILES = ["./", "index.html", "manifest.webmanifest", "css/app.css", "icons/icon-180.png", "icons/icon-192.png", "icons/icon-512.png", "icons/icon-maskable-512.png", "icons/icon.svg", "js/app.js", "js/arch.js", "js/cloud.js", "js/excel.js", "js/firebase-config.js", "js/model.js", "js/store.js", "js/theme.js", "vendor/exceljs.min.js", "vendor/firebase/app.js", "vendor/firebase/auth.js", "vendor/firebase/firestore.js"];
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('dental-materials-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('message', e => { if (e.data === 'version') e.ports[0]?.postMessage(INFO); }); // 舊版的頁面問新版是第幾版、什麼時候上架
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(caches.open(CACHE).then(c => c.match(e.request, { ignoreSearch: true })).then(r => r || fetch(e.request)));
});
