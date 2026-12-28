#!/usr/bin/env python3
"""依檔案內容重產 sw.js（離線快取清單與版本）。改了任何網站檔案後都要跑一次。
用法：python3 tools/build_sw.py [--check]"""
import hashlib, json, pathlib, sys
ROOT = pathlib.Path(__file__).resolve().parent.parent
FILES = ["index.html", "manifest.webmanifest"] + sorted(
    str(p.relative_to(ROOT)) for d in ("css", "js", "icons", "vendor") for p in (ROOT / d).rglob("*") if p.is_file() and p.suffix != ".txt")
h = hashlib.sha256()
for f in FILES:
    h.update(f.encode()); h.update((ROOT / f).read_bytes())
SW = f"""// 由 tools/build_sw.py 產生，不要手改
const CACHE = 'dental-materials-{h.hexdigest()[:12]}';
const FILES = {json.dumps(["./"] + FILES)};
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, {{ cache: 'reload' }})))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('dental-materials-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {{
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(caches.open(CACHE).then(c => c.match(e.request, {{ ignoreSearch: true }})).then(r => r || fetch(e.request)));
}});
"""
out = ROOT / "sw.js"
if "--check" in sys.argv:
    ok = out.exists() and out.read_text() == SW
    print("sw.js 是最新的" if ok else "sw.js 過期了，請跑 python3 tools/build_sw.py"); sys.exit(not ok)
out.write_text(SW); print("已更新 sw.js，快取", len(FILES), "個檔案")
