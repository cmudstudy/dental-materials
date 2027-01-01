// 由 tools/build_sw.py 產生，不要手改
const CACHE = 'dental-materials-87997a9945ef';
const INFO = {"version": "1.11.0", "date": "2027-01-01", "time": "11:21"};
const FILES = ["./", "index.html", "manifest.webmanifest", "css/app.css", "icons/icon-180.png", "icons/icon-192.png", "icons/icon-512.png", "icons/icon-maskable-512.png", "icons/icon.svg", "js/app.js", "js/arch.js", "js/cloud.js", "js/excel.js", "js/firebase-config.js", "js/model.js", "js/store.js", "js/theme.js", "vendor/exceljs.min.js", "vendor/firebase/app.js", "vendor/firebase/auth.js", "vendor/firebase/firestore.js"];
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('dental-materials-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('message', e => {
  if (e.data === 'version') e.ports[0]?.postMessage(INFO); // 舊版的頁面問新版是第幾版、什麼時候上架
  if (e.data === 'refresh') { // 手動更新：整份重新下載，全部拿到才換掉快取，有一個失敗就不動
    const p = Promise.all(FILES.map(f => fetch(new Request(f, { cache: 'reload' })).then(r => { if (!r.ok) throw new Error(f); return [f, r]; })))
      .then(l => caches.open(CACHE).then(c => Promise.all(l.map(([f, r]) => c.put(f, r))))).then(() => true, () => false).then(ok => e.ports[0]?.postMessage(ok));
    e.waitUntil?.(p);
  }
});
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(caches.open(CACHE).then(c => c.match(e.request, { ignoreSearch: true })).then(r => r || fetch(e.request)));
});
