#!/usr/bin/env python3
"""登入與同步實測，要在 tests/firebase/run.sh 裡跑（它會先開好模擬器）。"""
import functools, http.server, json, pathlib, sys, threading, time, urllib.request
from playwright.sync_api import sync_playwright
ROOT = pathlib.Path(__file__).resolve().parents[2]
FS = 'http://127.0.0.1:8080/v1/projects/demo-dm/databases/(default)/documents/'
CONFIG = ("window.FIREBASE_CONFIG={apiKey:'demo-key',authDomain:'demo-dm.firebaseapp.com',projectId:'demo-dm'};"
          "window.FIREBASE_EMULATOR={auth:'http://127.0.0.1:9099',firestore:['127.0.0.1',8080]};").encode()
class H(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_GET(self):
        if self.path.split('?')[0].endswith('/js/firebase-config.js'):
            self.send_response(200); self.send_header('Content-Type', 'text/javascript'); self.send_header('Content-Length', str(len(CONFIG))); self.end_headers(); self.wfile.write(CONFIG); return
        super().do_GET()
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(H, directory=str(ROOT)))
threading.Thread(target=srv.serve_forever, daemon=True).start()
URL = f'http://127.0.0.1:{srv.server_port}/'
def rest(m, path, body=None):
    q = urllib.request.Request(FS + path, method=m, data=json.dumps(body).encode() if body else None, headers={'Authorization': 'Bearer owner', 'Content-Type': 'application/json'})
    with urllib.request.urlopen(q) as r: return json.loads(r.read() or b'{}')
docs = lambda uid, c: {d['name'].split('/')[-1]: d['fields'] for d in rest('GET', f'dental/{uid}/{c}?pageSize=300').get('documents', [])}
n = 0
def until(fn, sec=15):
    end = time.time() + sec
    while time.time() < end:
        try:
            v = fn()
            if v: return v
        except Exception: pass
        time.sleep(.2)
    try: return fn()
    except Exception as e: print(str(e)[:300]); return False
def ok(fn, m, sec=15):
    global n
    v = until(fn, sec) if callable(fn) else fn
    if not v:
        for g in PAGES: print('---', g.evaluate("location.href"), g.inner_text('body')[:700], g.errs)
        sys.exit('✗ ' + m)
    n += 1; print('✓', m, flush=True)
PAGES = []
with sync_playwright() as p:
    b = p.chromium.launch()
    def device():
        c = b.new_context(viewport={'width': 390, 'height': 844}, locale='zh-TW', timezone_id='Asia/Taipei'); g = c.new_page(); g.errs = []
        g.on('pageerror', lambda e: g.errs.append(str(e))); g.set_default_timeout(15000); PAGES.append(g); g.goto(URL); return c, g
    def login(g, email):
        g.wait_for_selector('[data-act=sign-in]:not([disabled])')
        g.evaluate("e=>{firebase.auth().signInWithCredential(firebase.auth.GoogleAuthProvider.credential(JSON.stringify({sub:'g-'+e,email:e,email_verified:true})))}", email)
    go = lambda g, t: g.evaluate("t=>{location.hash=t}", t)
    qty = lambda g, name: g.locator('.items li', has_text=name).locator('.qty b').inner_text(timeout=1000)
    def add(g, name, q):
        g.click('#fab') if g.locator('#fab').is_visible() else None
        g.click('label:has(input[value=in])')
        g.fill('#pq', name); g.wait_for_timeout(100)
        hit = g.locator('#pick [data-act=pick]')
        if hit.count(): hit.first.click()
        else: g.click('[data-act=create]'); g.click('[data-act=create-ok]'); g.wait_for_selector('.picked')
        g.fill('#rec [name=qty]', str(q)); g.click('#rec button.main'); g.wait_for_selector('#rec', state='detached')
    synced = lambda g: g.evaluate("import('./js/cloud.js').then(m=>{const s=m.status();return s.ready&&!s.pending&&!s.err})")

    # 1. 沒登入先用，再登入搬進帳號
    c1, g = device(); ok(lambda: g.locator('[data-act=sign-in]').is_visible(), '第一次打開是登入畫面')
    g.click('[data-act=guest]'); g.wait_for_selector('[data-act=new-item]'); g.click('[data-act=new-item]'); g.fill('[name=name]', 'Bur-A'); g.fill('[name=opening]', '5'); g.fill('[name=safe]', '2'); g.click('#item-form button.main')
    g.wait_for_selector('.items li'); g.click('[data-act=use1]'); ok(lambda: qty(g, 'Bur-A') == '4', '訪客模式能記')
    go(g, 'settings'); g.click('[data-act=to-login]'); ok(lambda: '1 個品項' in g.inner_text('.gate'), '登入畫面提到這台原本的紀錄')
    login(g, 'a@example.com'); g.wait_for_selector('[data-act=move-go]'); ok(lambda: not g.locator('.gate').count(), '不用名單，登入就能用'); g.click('[data-act=move-go]'); g.click('[data-act=move-clear]')
    go(g, 'stock'); ok(lambda: qty(g, 'Bur-A') == '4', '搬進帳號後庫存一樣')
    uid = g.evaluate('firebase.auth().currentUser.uid'); ok(lambda: len(docs(uid, 'items')) == 1 and len(docs(uid, 'txs')) == 1, '已經存進雲端自己的資料夾')

    # 2. 第二台裝置
    c2, h = device(); login(h, 'a@example.com'); ok(lambda: qty(h, 'Bur-A') == '4', '第二台登入就看到同一份')
    g.click('#q'); g.keyboard.type('Bur'); h.click('[data-act=use1]'); g.wait_for_timeout(2500); ok(g.evaluate("document.activeElement.id") == 'q' and g.input_value('#q') == 'Bur', '第一台正在打字，同步進來不會打斷')
    g.evaluate("document.activeElement.blur()"); ok(lambda: qty(g, 'Bur-A') == '3', '第二台記消耗，第一台離開欄位就更新'); g.fill('#q', '')
    g.click("#toast button") if g.locator('#toast button').count() else None
    add(g, 'Bur-B', 7); ok(lambda: qty(h, 'Bur-B') == '7', '第一台新增品項，第二台看得到')
    go(h, 'log'); h.locator('.log button', has_text='Bur-B').click(); h.click('[data-act=del-tx]'); ok(lambda: qty(g, 'Bur-B') == '0', '刪除也會同步')
    t = [x for x in docs(uid, 'txs').values() if x.get('deleted')]; ok(len(t) == 1 and set(t[0]) == {'id', 'deleted', 'at', 'updatedAt'}, '雲端只留「已刪除」記號，不留內容')

    # 3. 膠牙與警戒線
    go(h, 'teeth'); h.click('[data-act=tooth-safe]'); h.fill('[name=safe]', '3'); h.click('#tsafe button.main'); h.wait_for_selector('#tsafe', state='detached')
    h.click('[data-act=tmode][data-v=in]'); [h.locator(".t[data-n='36'] .n").click(force=True) for _ in range(2)]; h.click('#cart button.main')
    go(g, 'teeth'); ok(lambda: g.locator(".t[data-n='36'] .n").text_content() == '2' and '1 個牙位要補' in g.inner_text('.mid'), '膠牙和警戒線同步')
    go(h, 'settings'); h.eval_on_selector("#catlist", "e=>e.scrollIntoView({block:'center'})"); h.wait_for_timeout(200); hb = h.locator("#catlist li[data-c='其他'] .drag").bounding_box(); tb = h.locator("#catlist li[data-c='設備']").bounding_box(); h.mouse.move(hb['x'] + hb['width'] / 2, hb['y'] + hb['height'] / 2); h.mouse.down(); h.mouse.move(hb['x'] + hb['width'] / 2, tb['y'] + 4, steps=8); h.mouse.up(); h.wait_for_timeout(600); ok(lambda: h.eval_on_selector_all('#catlist li', 'l=>l.map(x=>x.dataset.c).join()') == '車針,牙模耗材,充填耗材,器械,其他,設備', '拖 ≡ 把「其他」排到「設備」前面'); h.click("#catlist [data-act=cat-ren][data-c='設備']"); h.fill('#cat-ren [name=name]', '機器'); h.click('#cat-ren button.main'); h.wait_for_selector('#cat-ren', state='detached')
    go(g, 'settings'); ok(lambda: g.eval_on_selector_all('#catlist li', 'l=>l.map(x=>x.dataset.c).join()') == '車針,牙模耗材,充填耗材,器械,其他,機器', '類別順序和改名同步到另一台')
    ok(lambda: 'cats' in docs(uid, 'prefs').get('main', {}), '類別清單存在雲端的設定裡')

    # 3b. 手動同步：連線斷了自己不知道（用 disableNetwork 模擬），按了就抓到別台改的，之後照樣自動同步
    go(g, 'stock'); go(h, 'stock'); add(g, 'Bur-C', 5); ok(lambda: qty(h, 'Bur-C') == '5' and synced(g), '兩台一樣'); use = lambda x: x.locator('.items li', has_text='Bur-C').locator('[data-act=use1]').click()
    sync = lambda x: (go(x, 'settings'), x.click('[data-act=sync]'), ok(lambda: '同步好了' in x.inner_text('#toast') and x.inner_text('#sync-line') == '已經全部同步', '手動同步做完會說'), go(x, 'stock'))
    g.evaluate("firebase.firestore().disableNetwork()"); use(h); ok(lambda: synced(h), '另一台記了一筆'); g.wait_for_timeout(2500); ok(qty(g, 'Bur-C') == '5', '連線斷掉的那台看不到')
    sync(g); ok(lambda: qty(g, 'Bur-C') == '4', '手動同步抓到別台記的'); use(h); ok(lambda: qty(g, 'Bur-C') == '3', '手動同步之後照樣自動同步')
    k = len(docs(uid, 'txs')); use(g); sync(g); ok(lambda: qty(h, 'Bur-C') == '2' and len(docs(uid, 'txs')) == k + 1, '剛記完馬上按手動同步，傳得上去、不會變兩筆')

    # 4. 離線
    go(g, 'stock'); go(h, 'stock'); ok(lambda: synced(g) and synced(h), '兩台都同步完成')
    g.evaluate('navigator.serviceWorker.ready.then(()=>1)'); g.wait_for_timeout(1500)
    c1.set_offline(True); g.locator('.items li', has_text='Bur-A').locator('[data-act=use1]').click(); ok(lambda: qty(g, 'Bur-A') == '2', '沒網路也能記')
    go(g, 'settings'); ok(lambda: '還沒上傳' in g.inner_text('#sync-line'), '顯示還沒上傳'); g.click('[data-act=sign-out]'); ok('現在登出會不見' in g.inner_text('#sheet'), '沒上傳就登出會警告'); g.click('#sheet [data-act=close]')
    go(g, 'stock'); g.reload(); ok(lambda: qty(g, 'Bur-A') == '2', '離線重新打開，紀錄還在')
    h.locator('.items li', has_text='Bur-A').locator('[data-act=use1]').click(); ok(lambda: qty(h, 'Bur-A') == '2', '同時另一台也記了一筆')
    c1.set_offline(False); ok(lambda: qty(g, 'Bur-A') == '1' and qty(h, 'Bur-A') == '1', '連上後兩邊的都算進去', 60)

    # 5. 兩台改同一筆，晚改的為準
    ok(lambda: synced(g) and synced(h), '同步完成', 40); c1.set_offline(True)
    def note(x, s): x.click(".items li:has-text('Bur-A') .name"); x.click('text=修改品項'); x.fill('#item-form [name=spec]', s); x.click('#item-form button.main'); x.wait_for_timeout(200); x.click('#sheet [data-act=close]')
    note(g, '早改的'); time.sleep(.3); note(h, '晚改的'); ok(lambda: '晚改的' in h.inner_text('#list'), '另一台晚一點改'); c1.set_offline(False)
    ok(lambda: '晚改的' in g.inner_text('#list') and synced(g), '離線那台連上後，以晚改的為準', 60); h.wait_for_timeout(1500); ok('晚改的' in h.inner_text('#list'), '不會被舊的蓋回去')

    # 6. 只讀有變動的
    ok(lambda: synced(h), '同步完成'); h.wait_for_timeout(6000); h.reload(); ok(lambda: synced(h), '重新打開')
    r = h.evaluate("import('./js/cloud.js').then(m=>m.status().reads)"); print('  重新打開讀取', r); ok(r['txs'] < len(docs(uid, 'txs')), '重新打開只讀最近有變動的')

    # 7. 別人看不到、登出清乾淨
    c3, k = device(); login(k, 'b@example.com'); ok(lambda: '還沒有任何牙材' in k.inner_text('#view'), '別的帳號看不到我的資料')
    go(h, 'settings'); h.click('[data-act=sign-out]'); h.click('[data-act=sign-out-go]'); ok(lambda: h.locator('[data-act=sign-in]').is_visible(), '登出回到登入畫面')
    ok(lambda: h.evaluate("indexedDB.databases().then(l=>!l.some(d=>d.name.startsWith('dental-materials-')))"), '登出會清掉這台的資料')
    login(h, 'a@example.com'); go(h, 'stock'); ok(lambda: qty(h, 'Bur-A') == '1', '再登入資料都回來')
    go(g, 'settings'); g.click('[data-act=wipe]'); g.click('[data-act=wipe-go]'); ok(lambda: '還沒有任何牙材' in h.inner_text('#view'), '清除全部會同步到其他裝置')
    errs = [e for x in PAGES for e in x.errs]; ok(not errs, '沒有程式錯誤 ' + '; '.join(errs[:3])); b.close()
print(f'\n同步測試全部通過，共 {n} 項')
