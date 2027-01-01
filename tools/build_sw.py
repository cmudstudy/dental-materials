#!/usr/bin/env python3
"""依檔案內容重產 sw.js（離線快取清單、版本號、上架的日期和時間）。改了任何網站檔案後都要跑一次。
版本號讀 js/app.js 的 APP_VERSION；APP_DATE、APP_TIME 不用自己改，網站檔案有變動時會自動填成現在（台灣時間）。
測試都過、要推 main 上架時加 --release 再跑一次：檔案沒變動也把上架時間改成現在，commit 後馬上推，寫出來的時間才準。
用法：python3 tools/build_sw.py [--release | --check]"""
import datetime, hashlib, json, pathlib, re, sys
ROOT = pathlib.Path(__file__).resolve().parent.parent
APP_FILES = ["index.html", "manifest.webmanifest"] + sorted(
    str(p.relative_to(ROOT)) for d in ("css", "js", "icons") for p in (ROOT / d).rglob("*") if p.is_file() and p.suffix != ".txt")
VENDOR_FILES = sorted(
    str(p.relative_to(ROOT)) for p in (ROOT / "vendor").rglob("*") if p.is_file() and p.suffix != ".txt")
APP, OUT, VER = ROOT / "js/app.js", ROOT / "sw.js", re.compile(r"APP_VERSION = '([^']+)', APP_DATE = '([^']+)', APP_TIME = '([^']+)'")
def digest(files):
    h = hashlib.sha256()
    for f in files:
        h.update(f.encode()); h.update((ROOT / f).read_bytes())
    return h.hexdigest()[:12]
def build():
    info = dict(zip(("version", "date", "time"), VER.search(APP.read_text()).groups()))
    return f"""// 由 tools/build_sw.py 產生，不要手改
const CACHE = 'dental-materials-app-{digest(APP_FILES)}';
const VENDOR = 'dental-materials-vendor-{digest(VENDOR_FILES)}';
const INFO = {json.dumps(info)};
const FILES = {json.dumps(["./"] + APP_FILES)};
const VFILES = {json.dumps(VENDOR_FILES)};
self.addEventListener('install', e => e.waitUntil(Promise.all([
  caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, {{ cache: 'reload' }})))),
  caches.open(VENDOR).then(c => Promise.all(VFILES.map(f => c.match(f).then(r => r || c.add(new Request(f, {{ cache: 'reload' }})))))),
]).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('dental-materials-') && k !== CACHE && k !== VENDOR).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('message', e => {{
  if (e.data === 'version') e.ports[0]?.postMessage(INFO); // 舊版的頁面問新版是第幾版、什麼時候上架
  if (e.data === 'refresh') {{ // 手動更新：整份重新下載，全部拿到才換掉快取，有一個失敗就不動
    const grab = f => fetch(new Request(f, {{ cache: 'reload' }})).then(r => {{ if (!r.ok) throw new Error(f); return [f, r]; }});
    const p = Promise.all([Promise.all(FILES.map(grab)), Promise.all(VFILES.map(grab))])
      .then(([al, vl]) => Promise.all([
        caches.open(CACHE).then(c => Promise.all(al.map(([f, r]) => c.put(f, r)))),
        caches.open(VENDOR).then(c => Promise.all(vl.map(([f, r]) => c.put(f, r)))),
      ])).then(() => true, () => false).then(ok => e.ports[0]?.postMessage(ok));
    e.waitUntil?.(p);
  }}
}});
self.addEventListener('fetch', e => {{
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(caches.open(CACHE).then(c => c.match(e.request, {{ ignoreSearch: true }})).then(r => r || caches.open(VENDOR).then(c => c.match(e.request, {{ ignoreSearch: true }}))).then(r => r || fetch(e.request)));
}});
"""
same = OUT.exists() and OUT.read_text() == build()
if "--check" in sys.argv:
    print("sw.js 是最新的" if same else "sw.js 過期了，請跑 python3 tools/build_sw.py"); sys.exit(not same)
new = not same or "--release" in sys.argv
if new:
    now = datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=8)))
    APP.write_text(VER.sub(lambda m: f"APP_VERSION = '{m[1]}', APP_DATE = '{now:%Y-%m-%d}', APP_TIME = '{now:%H:%M}'", APP.read_text())); OUT.write_text(build())
print("已更新 sw.js" if new else "沒有變動", "{}，{} {} 上架".format(*VER.search(APP.read_text()).groups()), "快取 app", len(APP_FILES), "+ vendor", len(VENDOR_FILES), "個檔案")
