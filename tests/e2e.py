#!/usr/bin/env python3
"""瀏覽器實測。用法：python3 tests/e2e.py [截圖資料夾]（需要 playwright、openpyxl）。環境變數 BROWSER=webkit 改用 Safari 的核心跑。"""
import datetime, functools, http.server, json, os, pathlib, re, sys, tempfile, threading, urllib.parse
from playwright.sync_api import sync_playwright
import openpyxl
ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else pathlib.Path(tempfile.mkdtemp()); OUT.mkdir(exist_ok=True)
KIND = os.environ.get("BROWSER", "chromium")
SWAP = {"/js/firebase-config.js": b"window.FIREBASE_CONFIG=null;"}  # 測試時換掉的檔案。這裡主要測訪客模式，不連真的 Firebase；登入同步在 tests/firebase 用模擬器測
class H(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_GET(self):
        body = SWAP.get(self.path.split('?')[0])
        if body is None: return super().do_GET()
        self.send_response(200); self.send_header('Content-Type', 'text/javascript'); self.send_header('Content-Length', str(len(body))); self.end_headers(); self.wfile.write(body)
# 假的雲端：只夠測設定頁帳號方塊的按鈕。net＝連線通不通，wait＝重新連線卡住，dead＝怎麼連都連不上，hold＝上傳卡住，fail＝接下來幾次上傳的錯誤，put＝別台寫進來的
FAKE = """window.FIREBASE_CONFIG={};(()=>{
const ts=ms=>({toMillis:()=>ms}),F=window.F={net:true,wait:false,dead:false,hold:false,fail:[],writes:0,docs:{},subs:[],free:[]},col=p=>F.docs[p]||={},stuck=()=>new Promise(ok=>F.free.push(ok));
F.go=()=>F.free.splice(0).forEach(f=>f());
F.send=s=>F.net&&setTimeout(()=>{if(!F.net||!F.subs.includes(s))return;const l=Object.entries(col(s.p)).filter(([id,d])=>d.updatedAt.toMillis()>=s.from&&s.seen[id]!==d);l.forEach(([id,d])=>s.seen[id]=d);
 s.ok({size:l.length,metadata:{fromCache:false},docChanges:()=>l.map(([id,d])=>({type:'added',doc:{id,metadata:{hasPendingWrites:false},data:()=>d}}))})},30);
F.put=(p,id,d)=>{col(p)[id]={...d,updatedAt:ts(Date.now())};F.subs.filter(s=>s.p===p).forEach(F.send)};
F.drop=(p,code='unavailable')=>{F.subs.filter(s=>s.p===p).forEach(s=>{F.subs=F.subs.filter(x=>x!==s);s.no?.(Object.assign(new Error(code),{code}))})};
const fs={collection:p=>({doc:id=>({p,id}),where:(f,o,t)=>({onSnapshot:(opt,ok,no)=>{const s={p,from:t.toMillis(),ok,no,seen:{}};F.subs.push(s);F.send(s);return()=>{F.subs=F.subs.filter(x=>x!==s)}}})}),
 disableNetwork:async()=>{F.net=false},enableNetwork:async()=>{if(F.wait)await stuck();F.net=!F.dead;F.subs.forEach(F.send)},
 runTransaction:async fn=>{const w=[],r=await fn({get:async d=>{const v=col(d.p)[d.id];return{exists:!!v,data:()=>v}},set:(d,v)=>w.push([d,v])});if(F.hold)await stuck();const e=F.fail.shift();if(e)throw Object.assign(new Error(e),{code:e});w.forEach(([d,v])=>{F.writes++;F.put(d.p,d.id,v)});return r}};
const au={onAuthStateChanged:f=>setTimeout(()=>f({uid:'u1',email:'Me@example.com'})),signOut:async()=>{}};
window.firebase={initializeApp(){},auth:()=>au,firestore:Object.assign(()=>fs,{Timestamp:{fromMillis:ts},FieldValue:{serverTimestamp:()=>0}})}})();"""
# 分享選單和剪貼簿也換成假的，記下拿到什麼
STUB = """window.got=[];window.coarse=true;window.shareErr='';window.noclip=false;
Object.defineProperty(navigator,'share',{configurable:true,value:async d=>{got.push(d);if(shareErr)throw new DOMException('x',shareErr)}});
Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async t=>{if(noclip)throw new Error('x');got.push(t)}}});
window.oldcopy=false;document.execCommand=()=>{if(oldcopy)got.push(document.activeElement.value);return oldcopy};
{const mm=matchMedia.bind(window);window.matchMedia=q=>q==='(pointer:coarse)'?{matches:coarse}:mm(q)}"""
VER = (lambda v, d, t: f"{v}（{'/'.join(str(int(k)) for k in d.split('-'))} {t} 上架）")(*re.search(r"APP_VERSION = '([^']+)', APP_DATE = '([^']+)', APP_TIME = '([^']+)'", (ROOT / "js/app.js").read_text()).groups())
srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(H, directory=str(ROOT)))
threading.Thread(target=srv.serve_forever, daemon=True).start()
URL = f"http://127.0.0.1:{srv.server_port}/"

# 用原本試算表的格式做一份測試檔（含漏填編號、主檔沒有的品項）
src = OUT / "src.xlsx"; wb = openpyxl.Workbook(); w = wb.active; w.title = "庫存總覽與耗材主檔"
for r in [["編號","類別","品名","期初庫存","目前庫存","安全庫存警戒線","庫存狀態","存放位置","備註 / 保養禁忌"],
          ["D-001","車針","Bur-FG330",0,0,3,"","A區 C1-R2","主力開擴用"],["D-002","車針","Bur-FG245",2,2,2,"","A區 C1-R4",""],
          ["D-004","牙模耗材","上顎固位彈片 (OK)",2,2,2,"","工具箱夾層",""],["D-005","牙模耗材","下顎固位彈片 (UK)",0,0,2,"","工具箱夾層",""],["D-010","設備","全調節咬合器",1,1,None,"","手提收納箱",""]]: w.append(r)
w = wb.create_sheet("購買與叫貨紀錄表")
for r in [["購買日期","編號","品名","購買數量","單價 (TWD)","雜費","總金額 (TWD)","購買通路","窗口","付款狀態","到貨狀態","發票 / 收據備註"],[None]*12,
          ["2026/12/16",None,"Bur-FG330",2,50,0,100,"中和",None,"已付款","已到貨",None],["2026/12/16",None,"Bur-FG245",2,50,0,100,"中和",None,"已付款","已到貨",None],
          ["2026/11/02",None,"Bur-SF41",3,45,0,135,"中和",None,"已付款","已到貨",None],["2026/12/20","D-005","下顎固位彈片 (UK)",3,270,60,870,"團購",None,"未付款","預訂中",None]]: w.append(r)
w = wb.create_sheet("日常領用與消耗紀錄表")
for r in [["日期","編號","品名","消耗數量","操作項目說明"],["2026/12/16",None,"Bur-FG245",1,"練習"],["看不懂",None,"Bur-FG245",1,"壞日期"]]: w.append(r)
wb.save(src)

n = 0
def ok(c, m):
    global n
    assert c, "✗ " + m
    n += 1; print("✓", m)
with sync_playwright() as p:
    b = getattr(p, KIND).launch()
    cx = b.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, has_touch=True, is_mobile=True, locale="zh-TW", timezone_id="Asia/Taipei", accept_downloads=True)
    g = cx.new_page(); errs = []
    g.on("pageerror", lambda e: errs.append(str(e))); g.on("console", lambda m: m.type == "error" and errs.append(m.text))
    asked = []  # 瀏覽器內建的確定／取消視窗不該再跳出來（v1.9.2 起改用網站自己的小框），跳了就記下來
    ask = lambda d: (asked.append(d.message), d.accept()); g.on("dialog", ask)
    g.set_default_timeout(6000)
    shot = lambda k: g.screenshot(path=str(OUT / f"{k}.png"))
    go = lambda t: (g.evaluate("document.activeElement?.blur?.()"), g.click(f"#tabs a[href='#{t}']"), g.wait_for_timeout(120))  # 打字時分頁列會收起來，先離開欄位
    act = lambda a, x="": g.click(f"[data-act='{a}']{x}")
    shut = lambda: (act("close"), g.wait_for_timeout(100), g.evaluate("document.querySelector('#ask').open") and act("ask-close"))  # 改過的表單會跳「還沒儲存」小框，這時按「不存，關閉」
    qty = lambda name: g.locator(".items li", has_text=name).locator(".qty b").inner_text()
    wait_txt = lambda t: g.wait_for_selector(f"text={t}", timeout=15000)  # 等某句字出現最多 15 秒：GitHub 機器慢時 6 秒會誤報，真的沒出現還是會失敗
    noover = lambda k: ok(g.evaluate("document.documentElement.scrollWidth<=innerWidth"), f"{k} 沒有橫向溢出")
    g.goto(URL); wait_txt("還沒有任何牙材"); shot("01-empty"); ok(True, "空白開始")

    # 記一筆：順便建立品項
    act("record"); g.fill("#pq", "Bur-FG271"); act("create"); ok(g.locator("#newitem [name=nunit]").count() == 0, "建立品項不用填單位"); g.fill("[name=nsafe]", "2"); act("create-ok")
    g.click("label:has(input[value=in])"); g.fill("[name=qty]", "3"); g.fill("[name=price]", "50"); g.fill("[name=vendor]", "中和"); g.fill("#rec [name=date]", "2026-12-16")
    ok("庫存 0 → 3" in g.inner_text("#after") and "NT$150" in g.inner_text("#after"), "即時顯示庫存與金額"); shot("02-record")
    g.click("#rec button.main"); wait_txt("已記：Bur-FG271 新增 3"); ok(qty("Bur-FG271") == "3", "新增後庫存 3")
    act("use1"); wait_txt("剩 2"); ok(qty("Bur-FG271") == "2", "用 1 後庫存 2"); g.click("#toast button >> text=復原"); g.wait_for_timeout(150); ok(qty("Bur-FG271") == "3", "復原後 3")
    g.locator(".items .name").first.click(); act("record", "[data-type=adjust]"); g.fill("[name=qty]", "1"); ok("3 → 1" in g.inner_text("#after"), "盤點預覽"); g.click("#rec button.main"); g.wait_for_timeout(200); ok(qty("Bur-FG271") == "1", "盤點後 1")
    # 點到視窗外面不會關，要按「關閉」；改過才先問（v1.9.1）
    isopen = lambda: g.evaluate("document.querySelector('#sheet').open")
    g.focus("#fab"); g.keyboard.press("Enter"); g.wait_for_timeout(100); ok(g.evaluate("document.activeElement?.id") == "sheet-t", "開視窗時焦點不在「關閉」，而在標題")
    g.mouse.click(195, 12); g.wait_for_timeout(150); ok(isopen(), "點到視窗外面不會關掉")
    g.evaluate("document.activeElement?.blur?.()"); g.keyboard.press("Escape"); g.wait_for_timeout(150); ok(not isopen() and not asked and g.evaluate("document.activeElement?.id") == "fab", "沒改過按 Esc 直接關，焦點回到開啟的按鈕")
    g.click("#fab"); g.click("#pick [data-act=pick]"); g.mouse.click(195, 12); g.wait_for_timeout(150); ok(isopen(), "選了品項點外面也不會關")
    askopen = lambda: g.evaluate("document.querySelector('#ask').open")
    act("close"); g.wait_for_timeout(150); ok(askopen() and isopen() and "還沒儲存" in g.inner_text("#ask") and not asked, "改過按關閉跳網站自己的小框，不是手機內建視窗")
    ok(g.evaluate("document.activeElement?.dataset?.act") == "ask-stay", "小框預設選中「繼續填」"); shot("02b-ask")
    g.mouse.click(195, 12); g.wait_for_timeout(150); ok(askopen(), "點小框外面沒有反應")
    g.keyboard.press("Escape"); g.wait_for_timeout(150); ok(not askopen() and isopen() and "Bur-FG271" in g.inner_text("#rec"), "小框開著按 Esc 等於繼續填，內容都還在")
    g.evaluate("document.activeElement?.blur?.()"); g.keyboard.press("Escape"); g.wait_for_timeout(150); ok(askopen() and isopen(), "改過按 Esc 也會跳小框")
    act("ask-stay"); g.wait_for_timeout(150); ok(not askopen() and isopen() and "Bur-FG271" in g.inner_text("#rec"), "按繼續填回到表單")
    act("close"); act("ask-close"); g.wait_for_timeout(150); ok(not askopen() and not isopen(), "按「不存，關閉」才關掉")
    g.click("#fab"); g.click("#rec label:has(input[value=in])"); g.click("#rec label:has(input[value=adjust])"); act("close"); g.wait_for_timeout(150); ok(not isopen() and not askopen(), "只切換消耗／新增／盤點不算改過，直接關")
    g.click("#fab"); g.fill("#pq", "Bur"); act("close"); g.wait_for_timeout(150); ok(not isopen() and not askopen(), "只打搜尋字不算改過，直接關")
    g.locator(".items .name").first.click(); shut(); g.wait_for_timeout(150); ok(not isopen() and not asked, "只看的視窗按關閉直接關")
    # 盤點之後補記更早日期的紀錄：照日期算，不改變現在的庫存
    g.click("#fab"); g.click("#pick [data-act=pick]"); g.fill("#rec [name=date]", "2026-12-16"); ok("這天之後有盤點" in g.inner_text("#after"), "補記到盤點之前會提示"); g.click("#rec button.main"); g.wait_for_timeout(200); ok(qty("Bur-FG271") == "1", "盤點前補記的消耗不改變現在的庫存")
    go("log"); g.locator(".log button", has_text="盤點數到").first.click(); ok(g.inner_text("#qlab") == "實際數到" and g.input_value("#rec [name=qty]") == "1", "打開盤點顯示實際數到"); shut(); go("stock")
    g.click("#fab"); g.click("#pick [data-act=pick]"); g.fill("[name=qty]", "5"); ok("變成負的" in g.inner_text("#after"), "超用會提醒"); g.fill("[name=qty]", "abc"); g.click("#rec button.main"); ok("大於 0" in g.inner_text("#rec .err"), "擋下亂填的數量"); shut()

    # 匯入原表
    go("settings")
    def imp(f, go=True):
        with g.expect_file_chooser() as fc: g.click("#view [data-act=import]")
        fc.value.set_files(str(f)); g.wait_for_selector("[data-act=import-go]")
        t = g.inner_text("#sheet")
        if go: g.click("[data-act=import-go]"); g.wait_for_timeout(300)
        return t
    t = imp(src, False); shot("03-import"); ok("Bur-SF41" in t and "看不懂" in t, "匯入預覽：補建品項、列出看不懂的列"); act("import-go"); g.wait_for_timeout(300)
    go("stock"); four = lambda: (qty("Bur-FG330"), qty("Bur-FG245"), qty("Bur-SF41"), qty("下顎固位彈片")); ok(four() == ("2", "3", "3", "0"), "漏填編號也算對庫存")
    g.click("#toast button >> text=復原"); wait_txt("已回到匯入前"); go("settings"); t = imp(src, False); ok("以前刪掉的 5 筆也加回來" in t and re.search(r"新紀錄\s*5", t), "復原後再匯入，會問以前刪掉的要不要加回來")
    g.uncheck("[name=iback]"); ok(re.search(r"新紀錄\s*0", g.inner_text("#sheet")), "不勾就不加回來"); g.check("[name=iback]"); act("import-go"); g.wait_for_timeout(300); go("stock"); ok(four() == ("2", "3", "3", "0"), "復原後再匯入，庫存一樣算對")
    shot("04-stock"); g.screenshot(path=str(OUT/"04b-stock-full.png"), full_page=True); noover("庫存")
    ok("未到貨" in g.inner_text("#list"), "未到貨不算進庫存"); ok("已訂 3" in g.locator(".need li", has_text="下顎固位彈片").inner_text(), "要補貨標出已經訂了"); act("coming"); act("arrive"); wait_txt("到貨日記今天"); ok(not g.evaluate("document.querySelector('#sheet').open"), "都到貨了就關掉清單"); ok(qty("下顎固位彈片") == "3", "到貨後加進庫存"); g.locator(".items .name", has_text="下顎固位彈片").click(); shot("05-item"); shut()
    go("settings"); t = imp(src, False); ok("沒有要匯入的內容" in t, "同一份檔案重複匯入不會重複"); shut()

    # 膠牙
    go("teeth"); shot("06-teeth0"); act("tmode", "[data-v=in]")
    for k, c in ((36, 5), (46, 5), (16, 3), (11, 2), (21, 2)):
        for _ in range(c): g.click(f".t[data-n='{k}'] .n", force=True)
    g.fill("#cart [name=priceO]", "75"); g.fill("#cart [name=vendor]", "諾保科"); act("cart-less", "[data-n='O21']"); ok(g.input_value("#cart [name=priceO]") == "75", "點牙位不會清掉已填欄位"); shot("07-teeth-cart")
    g.click("#cart button.main"); wait_txt("新增 16 顆"); act("tmode", "[data-v=out]")
    for k in (36, 36, 36, 36, 46, 21): g.click(f".t[data-n='{k}'] .n", force=True)
    ok(g.locator("#cart [name=sale]").is_hidden(), "膠牙沒選賣出不顯示金額"); g.select_option("#cart [name=use]", "賣出"); ok(g.locator("#cart [name=sale]").is_visible(), "膠牙選賣出才出現金額"); g.fill("#cart [name=sale]", "300")
    g.click("#cart button.main"); wait_txt("消耗 6 顆")
    sales = g.evaluate("async()=>{const s=await import('./js/store.js'),m=await import('./js/model.js');return m.live(s.state.txs).filter(t=>t.sale!=null).map(t=>t.sale)}")
    ok(sales == [300], f"膠牙一起賣出，金額只記在第一顆 {sales}"); ok([g.text_content(f".t[data-n='{k}'] .n") for k in (36, 46, 16, 11, 21)] == ["1", "4", "3", "2", "0"], "每顆牙分開計數")
    act("tooth-safe"); g.fill("[name=safe]", "2"); g.click("#tsafe button.main"); g.wait_for_timeout(400); shot("08-teeth"); ok("3 個牙位要補" in g.inner_text(".mid"), "膠牙警戒線"); g.evaluate("scrollTo(0,0)"); shot("08-teeth"); noover("膠牙")
    g.screenshot(path=str(OUT/"08b-teeth-full.png"), full_page=True)
    g.click(".t[data-n='36'] .n", force=True); shot("09-tooth"); ok("左下第一大臼齒" in g.inner_text("#sheet"), "牙位名稱"); shut()
    # 原廠 O、副廠 T：牙位冠代號、各自計數、各自的警戒線，同一次可以混著記
    tid = lambda k: g.text_content(f".t[data-n='{k}'] .id"); tn = lambda k: g.text_content(f".t[data-n='{k}'] .n")
    ok(tid(36) == "O36", "原廠牙位冠 O"); act("tmaker", "[data-v=T]"); ok(tid(36) == "T36" and tn(36) == "0", "切到副廠，牙位冠 T")
    act("tmode", "[data-v=in]"); g.click(".t[data-n='36'] .n", force=True); g.click(".t[data-n='36'] .n", force=True); act("tmaker", "[data-v=O]"); g.click(".t[data-n='11'] .n", force=True)
    ok("T36 × 2" in g.inner_text("#cart") and "O11 × 1" in g.inner_text("#cart"), "同一次兩廠混著記"); shot("09b-mixed-cart")
    ok(g.input_value("#cart [name=priceO]") == "75" and g.input_value("#cart [name=priceT]") == "", "兩廠各一欄單價，原廠先帶上次的"); g.fill("#cart [name=priceO]", ""); g.click("#cart button.main"); wait_txt("新增 3 顆")
    ok((tn(36), tn(11)) == ("1", "3"), "原廠不受副廠影響"); act("tmaker", "[data-v=T]"); ok(tn(36) == "2" and "要補" not in g.inner_text(".mid"), "副廠分開計數，警戒線和原廠分開")
    act("tooth-safe"); g.fill("[name=safe]", "2"); g.click("#tsafe button.main"); g.wait_for_timeout(400); ok("1 個牙位要補" in g.inner_text(".mid"), "副廠自己的警戒線"); shot("09c-teeth-T"); noover("膠牙副廠")
    act("tmaker", "[data-v=O]"); ok("2 個牙位要補" in g.inner_text(".mid"), "原廠警戒線沒被改到")
    go("stock"); ok("O36" in g.inner_text("#view") and "T36" in g.inner_text("#view"), "首頁列出兩廠要補的牙位")
    g.click("#fab"); g.fill("#pq", "t36"); t = g.inner_text("#pick"); ok("膠牙 T36" in t and "O36" not in t, "搜尋 T36 只找副廠"); g.fill("#pq", "36"); t = g.inner_text("#pick"); ok("膠牙 O36" in t and "膠牙 T36" in t, "搜尋 36 兩廠都找到"); shut()
    go("log"); shot("10-log"); noover("紀錄"); g.fill("#lq", "諾保科"); shot("10b-log"); ok(g.locator(".log li").count() == 1 and "O36 × 5" in g.inner_text(".log li") and "+16" in g.inner_text(".log li"), "搜尋紀錄；一次記的好幾顆收成一列")
    g.fill("#lq", ""); g.locator(".log button", has_text="Bur-SF41").click(); g.fill("[name=qty]", "4"); g.click("#rec button.main"); g.wait_for_timeout(200); go("stock"); ok(qty("Bur-SF41") == "4", "修改紀錄會重算庫存")
    go("stats"); g.screenshot(path=str(OUT/"11-stats.png"), full_page=True); noover("統計"); spend = g.inner_text(".figs dd >> nth=0")
    ok(spend == "NT$" + f"{150+100+100+180+870+75*16:,}", f"花費總額正確 {spend}")
    t = g.inner_text(".figs"); ok("賣出收入" in t and "NT$300" in t and "NT$" + f"{150+100+100+180+870+75*16-300:,}" in t, "統計有賣出收入和淨花費")
    g.locator(".bars button[data-act=item]").first.click(); ok(isopen() and g.locator("#sheet .big").count() == 1, "統計「用最多的」點了開品項頁"); shut(); g.evaluate("document.querySelector('#toast').innerHTML=''")
    g.locator(".bars button[data-act=stat-cat][data-v='車針']").scroll_into_view_if_needed(); g.locator(".bars button[data-act=stat-cat][data-v='車針']").click(); g.wait_for_timeout(150); ok(g.evaluate("location.hash") == "#stock" and g.get_attribute("[aria-label=依類別篩選] [data-act=cat][data-v='車針']", "aria-pressed") == "true", "統計「花在哪一類」點車針會篩出車針")
    go("stats"); g.locator(".bars button[data-act=stat-cat][data-v='膠牙']").scroll_into_view_if_needed(); g.locator(".bars button[data-act=stat-cat][data-v='膠牙']").click(); g.wait_for_timeout(150); ok(g.evaluate("location.hash") == "#teeth", "統計「花在哪一類」點膠牙會切到膠牙頁")
    go("stock"); act("cat", "[data-v='']")
    go("stock"); g.click("#fab"); g.fill("#pq", "Bur-FG330"); g.locator("#pick [data-act=pick]").first.click(); ok(g.locator("#rec [data-sale]").is_hidden(), "沒選賣出不顯示賣出金額")
    g.click("#rec label:has(input[value=賣出])"); g.fill("#rec [name=sale]", "200"); g.click("#rec button.main"); wait_txt("已記：Bur-FG330 消耗 1")
    go("log"); ok("賣 NT$200" in g.inner_text("#loglist"), "紀錄列表顯示賣出金額")
    go("stock"); act("new-item"); t = g.inner_text("#sheet"); ok("單位" not in t and "存放位置" not in t, "新增品項不用填單位、存放位置"); shut()

    # 類別：設定裡統一管理，可排序、改名、刪除；品項表單用下拉選
    chips = lambda: g.eval_on_selector_all("[aria-label=依類別篩選] [data-act=cat]", "l=>l.slice(1).map(b=>b.textContent)")
    order = lambda: g.eval_on_selector_all("#catlist li", "l=>l.map(x=>x.dataset.c)")
    catof = lambda name: g.evaluate("async n=>{const s=await import('./js/store.js'),m=await import('./js/model.js');return m.live(s.state.items).find(i=>i.name===n)?.cat}", name)
    go("stock"); ok(chips() == ["車針", "牙模耗材", "設備"], f"篩選標籤只列有品項的類別 {chips()}"); act("cat-edit"); g.wait_for_timeout(200)
    ok(g.evaluate("location.hash") == "#settings" and order() == ["車針", "牙模耗材", "充填耗材", "器械", "設備", "其他"], f"「編輯」開到設定的類別，第一次是內建 6 個 {order()}")
    ok(g.locator("#catlist li[data-c='其他'] [data-act=cat-ren]").count() == 0 and "固定" in g.inner_text("#catlist li[data-c='其他']"), "「其他」不能改也不能刪，顯示固定")
    ok(g.locator("#catlist [data-act=cat-del]").count() == 0 and g.locator("#catlist [data-act=cat-ren]").first.inner_text() == "更改" and "改名" not in g.eval_on_selector_all("#catlist button", "l=>l.map(b=>b.textContent).join()"), "類別清單只有「更改」，刪除鈕不在清單上")
    ok(g.locator("#catlist [data-act=cat-move]").count() == 0 and "箭頭" not in g.inner_text("#cats"), "類別沒有上下箭頭，只能拖 ≡")
    # 模擬手指拖 ≡：要按住半秒才浮起來；拖的時候那列浮起來、經過的列滑開讓位，放開滑回空位才換順序
    tdrag = lambda c, t: g.evaluate("""async([c,t])=>{const h=document.querySelector(`#catlist li[data-c="${c}"] .drag`),hb=h.getBoundingClientRect(),tr=document.querySelector(`#catlist li[data-c="${t}"]`),y1=tr.getBoundingClientRect().y+4;
const ev=(type,y)=>h.dispatchEvent(new PointerEvent(type,{bubbles:true,cancelable:true,pointerId:9,pointerType:'touch',isPrimary:true,clientX:hb.x+hb.width/2,clientY:y})),y0=hb.y+hb.height/2;
ev('pointerdown',y0);await new Promise(r=>setTimeout(r,600));for(let k=1;k<=6;k++)ev('pointermove',y0+(y1-y0)*k/6);const li=h.closest('li'),m={lift:li.classList.contains('lifted'),slid:tr.style.translate,sh:getComputedStyle(li).boxShadow};ev('pointerup',y1);m.drop=li.classList.contains('drop');m.ord=[...li.parentNode.children].map(x=>x.dataset.c);return m}""", [c, t])
    # 手指按住 ≡ 半秒才浮起來：按著時有提示，不到半秒放開、等待中移動都取消；滑鼠按下就能拖
    press = lambda c, js: g.evaluate("""async([c,js])=>{const h=document.querySelector(`#catlist li[data-c="${c}"] .drag`),hb=h.getBoundingClientRect(),li=h.closest('li'),sl=ms=>new Promise(r=>setTimeout(r,ms));
const ev=(type,dy=0)=>h.dispatchEvent(new PointerEvent(type,{bubbles:true,cancelable:true,pointerId:8,pointerType:'touch',isPrimary:true,clientX:hb.x+hb.width/2,clientY:hb.y+hb.height/2+dy})),st=()=>li.classList.contains('lifted')?'lifted':li.classList.contains('pressing')?'pressing':'';
const m={};ev('pointerdown');await sl(200);m.wait=st();m.dragColor=getComputedStyle(h).color;if(js==='move'){ev('pointermove',30);await sl(50);m.moved=st();await sl(500);m.after=st()}else{ev('pointerup');await sl(50);m.after=st()}ev('pointerup',js==='move'?30:0);await sl(400);m.end=st();m.ord=[...li.parentNode.children].map(x=>x.dataset.c);return m}""", [c, js])
    o0 = order(); m = press("設備", "up"); ok(m["wait"] == "pressing" and m["after"] == "" and m["ord"] == o0, f"手指按住 ≡ 會先變色提示，不到半秒放開不會浮起來、順序不變 {m}")
    m = press("設備", "move"); ok(m["wait"] == "pressing" and m["moved"] == "" and m["after"] == "" and m["end"] == "" and m["ord"] == o0, f"還沒滿半秒手指就移動算取消 {m}")
    ok(g.evaluate("(()=>{const e=new MouseEvent('contextmenu',{bubbles:true,cancelable:true});document.querySelector('#catlist .drag').dispatchEvent(e);return e.defaultPrevented})()"), "長按 ≡ 不跳複製、選字的選單")
    hb = g.locator("#catlist li[data-c='設備'] .drag").bounding_box(); g.mouse.move(hb["x"] + hb["width"] / 2, hb["y"] + hb["height"] / 2); g.mouse.down(); g.wait_for_timeout(50)
    ok(g.locator("#catlist li[data-c='設備'].lifted").count() == 1, "滑鼠按下 ≡ 馬上浮起來，不用等"); g.mouse.up(); g.wait_for_timeout(450); ok(order() == o0, "滑鼠按了沒移動，順序不變")
    m = tdrag("設備", "器械"); ok(m["lift"] and m["slid"] not in ("", "0px", "0px 0px"), f"手指拖 ≡ 那列浮起來、經過的列滑開 {m}")
    ok(m["drop"] and m["ord"][3:5] == ["器械", "設備"], f"放開先滑回空位，動畫跑完才換順序 {m['ord']}"); g.wait_for_timeout(450)
    ok(order()[3:5] == ["設備", "器械"] and g.locator("#catlist li.lifted, #catlist li[style*=translate]").count() == 0, f"手指拖 ≡ 排序，放下後回到平常樣子 {order()}")
    g.emulate_media(reduced_motion="reduce"); tdrag("器械", "設備"); ok(order()[3:5] == ["器械", "設備"], f"手機開減少動態效果時照樣排序、不跑動畫 {order()}")
    g.wait_for_timeout(150); tdrag("設備", "器械"); g.emulate_media(reduced_motion="no-preference"); g.wait_for_timeout(150); ok(order()[3:5] == ["設備", "器械"], f"減少動態效果時再拖回來 {order()}")
    hb = g.locator("#catlist li[data-c='牙模耗材'] .drag").bounding_box(); tb = g.locator("#catlist li[data-c='車針']").bounding_box()
    g.mouse.move(hb["x"] + hb["width"] / 2, hb["y"] + hb["height"] / 2); g.mouse.down(); g.mouse.move(hb["x"] + hb["width"] / 2, tb["y"] + 4, steps=8); g.mouse.up(); g.wait_for_timeout(450)
    ok(order()[:2] == ["牙模耗材", "車針"], f"拖拉 ≡ 排序 {order()}"); shot("16-cats"); noover("設定類別")
    # 拖到畫面上下邊緣會自動捲動：手指停在邊緣不動也一直捲，捲到清單頭或尾。畫面調矮，讓類別清單超過一個畫面
    def hold(c, edge):
        g.evaluate("""async([c,edge])=>{const h=document.querySelector(`#catlist li[data-c="${c}"] .drag`);h.scrollIntoView({block:'center'});const hb=h.getBoundingClientRect(),t=document.querySelector('#tabs').getBoundingClientRect().top;
window.ev9=(type,y)=>h.dispatchEvent(new PointerEvent(type,{bubbles:true,cancelable:true,pointerId:9,pointerType:'touch',isPrimary:true,clientX:hb.x+hb.width/2,clientY:y}));const y0=hb.y+hb.height/2,y1=edge==='bot'?t-8:8;
window.ev9y=y1;ev9('pointerdown',y0);await new Promise(r=>setTimeout(r,600));window.sy0=scrollY;for(let k=1;k<=4;k++)ev9('pointermove',y0+(y1-y0)*k/4)}""", [c, edge])
        g.wait_for_timeout(1500); mv = g.evaluate("scrollY-sy0"); g.evaluate("ev9('pointerup',ev9y)"); g.wait_for_timeout(450); return mv
    g.set_viewport_size({"width": 390, "height": 320}); first = order()[0]; ok(g.evaluate("document.querySelector('#catlist').offsetHeight") > 320 - 60, "畫面調矮後類別清單超過一個畫面")
    mv = hold(first, "bot"); ok(mv > 0 and order()[-1] == first, f"拖到畫面下緣會自動捲動，手指停著也一直捲到清單最後 捲了 {mv} {order()}")
    mv = hold(first, "top"); ok(mv < 0 and order()[0] == first, f"拖到畫面上緣會往回捲到清單最前面 捲了 {mv} {order()}")
    g.emulate_media(reduced_motion="reduce"); mv = hold(first, "bot"); ok(mv > 0 and order()[-1] == first, f"手機開減少動態效果時照樣自動捲動 捲了 {mv} {order()}")
    mv = hold(first, "top"); g.emulate_media(reduced_motion="no-preference"); ok(mv < 0 and order()[0] == first, f"減少動態效果時往回捲 捲了 {mv} {order()}")
    ok(g.locator("#catlist li.lifted, #catlist li[style*=translate]").count() == 0, "自動捲動拖完回到平常樣子"); g.set_viewport_size({"width": 390, "height": 844})
    # 鍵盤排序：Tab 移到 ≡，上下鍵移一格，Home、End 移到最前、最後，存好後游標還在同一個 ≡
    focused = lambda: g.evaluate("(a=>a.matches('#catlist .drag')?a.closest('li').dataset.c:'')(document.activeElement)")
    g.focus(f"#catlist li[data-c='{first}'] .drag"); g.keyboard.press("ArrowDown"); g.wait_for_timeout(200)
    ok(order()[1] == first and focused() == first, f"按下鍵往下移一格，游標留在同一個 ≡ {order()} {focused()}")
    g.keyboard.press("End"); g.wait_for_timeout(200); ok(order()[-1] == first and focused() == first, f"按 End 移到最後 {order()}")
    g.keyboard.press("ArrowDown"); g.wait_for_timeout(200); ok(order()[-1] == first, "最後一個再按下鍵不動")
    g.keyboard.press("Home"); g.wait_for_timeout(200); ok(order()[0] == first and focused() == first, f"按 Home 移到最前 {order()}")
    g.keyboard.press("ArrowDown"); g.wait_for_timeout(200); g.keyboard.press("ArrowUp"); g.wait_for_timeout(200); ok(order()[0] == first and focused() == first, f"按上鍵移回來 {order()}")
    ok(g.get_attribute(f"#catlist li[data-c='{first}'] .drag", "role") == "button" and "上下鍵" in (g.get_attribute(f"#catlist li[data-c='{first}'] .drag", "aria-label") or ""), "≡ 是按鈕，報讀會說按上下鍵移動")
    go("stock"); ok(chips() == ["牙模耗材", "車針", "設備"], f"庫存分頁照新順序 {chips()}"); ok(g.locator("#list .cat h3").first.inner_text() == "牙模耗材", "分組也照新順序"); go("settings")
    g.fill("#cat-add [name=name]", "車針"); g.click("#cat-add button"); ok("已經有「車針」" in g.inner_text("#cat-add .err"), "新增類別擋同名")
    g.fill("#cat-add [name=name]", "印模材"); g.click("#cat-add button"); g.wait_for_timeout(150); ok(order()[-1] == "印模材", "新增類別加到最後")
    act("cat-ren", "[data-c='牙模耗材']"); ok(g.inner_text("#sheet-t") == "類別更改" and g.inner_text("#cat-ren button.main") == "更改", "按「更改」跳出「類別更改」視窗，按鈕寫「更改」")
    bm, bd = g.locator("#cat-ren button.main").bounding_box(), g.locator("#cat-ren [data-act=cat-del]").bounding_box()
    ok(bd["x"] > bm["x"] + bm["width"] + 8 and abs(bd["y"] + bd["height"] / 2 - (bm["y"] + bm["height"] / 2)) < 4 and bd["width"] * 3 < bm["width"] and bd["height"] < bm["height"], f"刪除鈕在「更改」右邊、比較小、中間有空 {bm} {bd}")
    shot("17-cat-edit"); g.fill("#cat-ren [name=name]", "牙模"); g.click("#cat-ren button.main"); g.wait_for_timeout(200); ok("已更改為「牙模」" in g.inner_text("#toast"), "改好提示「已更改為」")
    ok(order()[0] == "牙模" and catof("上顎固位彈片 (OK)") == "牙模", "改名時底下品項一起改")
    act("cat-ren", "[data-c='印模材']"); act("cat-del", "[data-c='印模材']"); g.wait_for_timeout(150); ok("印模材" not in order() and not isopen(), "沒有品項的類別在視窗裡按刪除直接刪、視窗關掉")
    act("cat-ren", "[data-c='牙模']"); g.fill("#cat-ren [name=name]", "牙模改一半"); act("cat-del", "[data-c='牙模']"); g.wait_for_timeout(100)
    ok(not askopen() and not asked and g.input_value("#cat-to") == "其他", "名字改一半就按刪除，照原本名字刪、不問還沒儲存，預選搬到「其他」")
    g.click("#sheet button >> text=不刪"); g.wait_for_timeout(100); ok(isopen() and g.inner_text("#sheet-t") == "類別更改" and g.input_value("#cat-ren [name=name]") == "牙模", "「不刪」回到類別更改視窗")
    act("cat-del", "[data-c='牙模']"); act("cat-del-go"); g.wait_for_timeout(200)
    ok("牙模" not in order() and catof("下顎固位彈片 (UK)") == "其他", "刪除類別，品項搬過去")
    g.click("#toast button >> text=復原"); g.wait_for_timeout(300); ok(order()[0] == "牙模" and catof("下顎固位彈片 (UK)") == "牙模", f"刪除類別可以復原 {order()}")
    go("stock"); act("new-item"); ok(g.locator("#item-form select[name=cat] option[value=__new]").count() == 1 and g.locator("#item-form [name=cat-new]").is_hidden(), "品項表單的類別是下拉選單")
    g.fill("#item-form [name=name]", "拋光輪"); g.select_option("#item-form [name=cat]", "__new"); ok(g.locator("#item-form [name=cat-new]").is_visible(), "選「＋新增類別」才出現輸入框")
    g.click("#item-form button.main"); ok("要填類別名稱" in g.inner_text("#item-form .err"), "新類別沒填名稱會擋")
    g.fill("#item-form [name=cat-new]", "拋光"); g.click("#item-form button.main"); wait_txt("已新增「拋光輪」"); ok(catof("拋光輪") == "拋光", "下拉當場新增類別")
    go("settings"); ok(order()[-1] == "拋光", "當場新增的類別加進清單"); cat_order = order(); go("stock")

    # 記一筆裡也能記膠牙：一次點好幾顆、兩廠混記，雜費只算一次
    go("stock"); g.click("#fab"); g.click("label:has(input[value=in])"); act("rt-open"); ok(g.locator("#qbox").is_hidden(), "點膠牙後不用另外填數量")
    act("rt-tooth", "[data-n='47']"); act("rt-tooth", "[data-n='47']"); act("rt-tooth", "[data-n='47']"); act("rt-maker", "[data-v=T]"); act("rt-tooth", "[data-n='47']")
    t = g.inner_text("#pick"); ok("O47 × 3" in t and "T47 × 1" in t, "記一筆裡兩廠混記膠牙")
    act("rt-less", "[data-k='O47']"); ok("O47 × 2" in g.inner_text("#pick"), "記一筆裡膠牙減 1 顆")
    g.fill("[name=priceO]", "80"); g.fill("[name=priceT]", "60"); g.fill("[name=fee]", "30"); g.fill("#rec [name=date]", "2026-12-21")
    t = g.inner_text("#after"); ok("膠牙 3 顆" in t and "NT$250" in t, f"膠牙預覽顆數與金額 {t}"); shot("15-rec-teeth"); noover("記一筆膠牙")
    g.click("#rec button.main"); wait_txt("已記：膠牙新增 3 顆")
    fees = g.evaluate("""async()=>{const s=await import('./js/store.js'),m=await import('./js/model.js');return m.live(s.state.txs).filter(t=>t.date==='2026-12-21').map(t=>t.fee??null)}""")
    ok(sorted(fees, key=lambda v: v is None) == [30, None], f"雜費只記在第一顆 {fees}")
    pr = g.evaluate("""async()=>{const s=await import('./js/store.js'),m=await import('./js/model.js');return m.live(s.state.txs).filter(t=>t.date==='2026-12-21').map(t=>[t.itemId,t.price])}"""); ok(sorted(pr) == [["T47", 80], ["TT47", 60]], f"原廠副廠單價各記各的 {pr}")
    g.click("#fab"); act("rt-open"); act("rt-tooth", "[data-n='47']"); act("rt-tooth", "[data-n='47']"); act("rt-tooth", "[data-n='47']"); ok("變成負的" in g.inner_text("#after"), "記一筆消耗膠牙超用會提醒")
    act("rt-less", "[data-k='O47']"); g.click("#rec button.main"); wait_txt("已記：膠牙消耗 2 顆")
    g.click("#fab"); g.click("label:has(input[value=adjust])"); act("rt-open"); act("rt-tooth", "[data-n='47']"); ok("膠牙 O47" in g.inner_text("#pick") and g.locator("#qbox").is_visible(), "盤點膠牙一次選一顆"); shut()
    go("teeth"); ok(tn(47) == "0", "記一筆記的原廠膠牙有算進庫存"); act("tmaker", "[data-v=T]"); ok(tn(47) == "1", "記一筆記的副廠膠牙有算進庫存"); act("tmaker", "[data-v=O]")
    # 修改膠牙紀錄換牙位：按「換一個」直接開牙位圖，點了就換成那一顆，數量照原本，按儲存要存得起來
    num = lambda k: int(tn(k).replace("−", "-")); b47, b46 = num(47), num(46)
    g.click(".t[data-n='47'] .n", force=True); g.locator(".log button", has_text="−2").first.click(); ok(g.inner_text("#qlab") == "消耗數量", "打開膠牙消耗紀錄")
    act("unpick"); ok(g.locator("#pick .tpick").is_visible() and g.locator("#pq").count() == 0, "修改膠牙紀錄按換一個直接開牙位圖")
    act("rt-tooth", "[data-n='46']"); ok("膠牙 O46" in g.inner_text("#pick") and g.locator("#qbox").is_visible() and g.input_value("#rec [name=qty]") == "2", "修改時點牙位直接換成那一顆、數量照原本")
    g.click("#rec button.main"); wait_txt("已儲存"); g.wait_for_timeout(200); ok(num(47) == b47 + 2 and num(46) == b46 - 2, f"修改膠牙紀錄換牙位存得起來 {num(47)} {num(46)}")

    # 匯出 → 清除 → 匯入，要完全一樣
    go("settings"); shot("12-settings"); snap = lambda: g.evaluate("""async()=>{const s=await import('./js/store.js'),m=await import('./js/model.js');const i=m.live(s.state.items),t=m.live(s.state.txs),k=m.stockMap(i,t);
      const n=o=>Object.fromEntries(Object.entries(o.count!=null?{...o,qty:null}:o).filter(([k,v])=>v!==''&&v!=null&&!['createdAt','updatedAt','deleted'].includes(k)).sort());
      return JSON.stringify([i.map(x=>[n(x),k.get(x.id)]).sort((a,b)=>a[0].id<b[0].id?-1:1),t.map(n).sort((a,b)=>a.id<b.id?-1:1)])}""")
    before = snap()
    with g.expect_download() as d: g.click("#view [data-act=export]")
    exp = OUT / "export.xlsx"; d.value.save_as(exp); ok(re.match(r"牙材管理_\d{8}\.xlsx", d.value.suggested_filename), "匯出檔名")
    act("wipe"); act("wipe-go"); g.wait_for_timeout(200); go("stock"); ok("還沒有任何牙材" in g.inner_text("#view"), "清除全部")
    go("settings"); imp(exp); after = snap(); (OUT/"a.json").write_text(before); (OUT/"b.json").write_text(after); ok(before == after, "匯出再匯入完全一致")
    # 在 Excel 裡改：複製一列、改一個數量
    wb = openpyxl.load_workbook(exp); w = wb["日常領用與消耗紀錄表"]; row = [c.value for c in w[2]]; w.append(row); w = wb["庫存總覽與耗材主檔"]
    head = [c.value for c in w[1]]; ok("單位" not in head and "存放位置" not in head and head[7] == "安全庫存警戒線", "匯出沒有單位、存放位置欄")
    xc = [r[1].value for r in w.iter_rows(min_row=2) if r[1].value]; ok(xc == sorted(xc, key=cat_order.index), f"Excel 品項表照類別順序 {xc}")
    for r in w.iter_rows(min_row=2):
        if r[2].value == "Bur-FG330": r[7].value = 1
    wb.save(OUT/"edit.xlsx"); t = imp(OUT/"edit.xlsx"); ok(re.search(r"更新品項\s*1", t) and re.search(r"新紀錄\s*1", t), "Excel 改過再匯入：更新 1、新增 1"); act("undo-ask"); act("undo-import"); g.wait_for_timeout(200); ok(snap() == before, "復原上次匯入")
    # 整份取代
    with g.expect_file_chooser() as fc: g.click("#view [data-act=import]")
    fc.value.set_files(str(src)); g.wait_for_selector("[data-act=import-go]"); g.click("label:has(input[value=replace])"); act("import-go"); g.wait_for_timeout(300); go("stock"); ok(g.locator(".items li").count() == 6 and "FG271" not in g.inner_text("#view"), "整份取代"); g.click("#toast button >> text=復原"); g.wait_for_timeout(200); ok(snap() == before, "取代後復原")
    # 重新整理、離線
    if KIND == "chromium":
        g.evaluate("navigator.serviceWorker.ready"); g.wait_for_timeout(800)
        ck = g.evaluate("caches.keys()"); ok(any(k.startswith("dental-materials-app-") for k in ck) and any(k.startswith("dental-materials-vendor-") for k in ck), f"離線快取分成 app 與 vendor 兩桶 {ck}")
        cx.set_offline(True); g.reload(); g.wait_for_selector(".items li"); ok(snap() == before, "離線重新整理資料還在")
        go("settings")
        with g.expect_download() as d: g.click("#view [data-act=export]")
        d.value.save_as(OUT/"off.xlsx"); ok(True, "離線也能匯出"); cx.set_offline(False)
        go("settings"); act("update"); wait_txt("已經是最新版"); ok(True, "檢查更新")
    g.evaluate("location.hash='stock'"); g.click("#fab"); g.click("#rec [data-act=save-next]"); ok("先選一個品項" in g.inner_text("#rec .err"), "沒選品項會提示"); shut()
    act("theme", "[data-v=dark]") if g.locator("[data-act=theme]").count() else (go("settings"), act("theme", "[data-v=dark]"))
    tcs = lambda: g.eval_on_selector_all("meta[name=theme-color]", "l=>l.map(m=>[m.content,m.getAttribute('media')])")
    ok(tcs() == [["#0f1c1b", None], ["#0f1c1b", None]], f"深色主題同步狀態列顏色 {tcs()}")
    act("theme", "[data-v=light]"); ok(tcs() == [["#e7eeec", None], ["#e7eeec", None]], f"淺色主題同步狀態列顏色 {tcs()}")
    act("theme", "[data-v=dark]"); go("teeth"); shot("13-dark-teeth"); go("stock"); shot("14-dark-stock")
    go("settings"); act("theme", "[data-v='']"); ok(tcs() == [["#e7eeec", "(prefers-color-scheme: light)"], ["#0f1c1b", "(prefers-color-scheme: dark)"]], f"跟系統恢復兩組 theme-color {tcs()}"); g.set_viewport_size({"width": 1280, "height": 860})
    for t in ("stock", "teeth", "stats"): go(t); shot("20-desk-" + t); noover("桌機 " + t)
    g.set_viewport_size({"width": 340, "height": 700})
    for t in ("stock", "teeth", "log", "stats", "settings"): go(t); noover("小手機 " + t)
    # 庫存照日期算：盤點重設、同一天照記下的先後、盤點前訂盤點後到貨的照樣加進去、舊版盤點照舊加減
    r = g.evaluate("""async()=>{const m=await import('./js/model.js'),it={id:'z',opening:5};
      const t=[{id:'1',itemId:'z',type:'adjust',date:'2026-12-20',count:10,qty:0,createdAt:5},{id:'2',itemId:'z',type:'out',date:'2026-12-10',qty:2,createdAt:6},
      {id:'3',itemId:'z',type:'in',date:'2026-12-01',qty:4,arrived:'已到貨',arrivedOn:'2026-12-22',createdAt:7},{id:'4',itemId:'z',type:'out',date:'2026-12-20',qty:1,createdAt:4},
      {id:'5',itemId:'z',type:'out',date:'2026-12-20',qty:1,createdAt:8},{id:'6',itemId:'z',type:'adjust',date:'2026-11-01',qty:3,createdAt:9}];
      const s=m.stockMap([it],t);return [s.get('z').stock,s.delta.get('1'),s.delta.get('6')]}""")
    ok(r == [13, 5, 3], f"庫存照日期算 {r}")
    ok(not errs, "沒有程式錯誤 " + "; ".join(errs[:3]))

    # ---------- 用空白的資料庫逐條測規則 ----------
    dev = dict(viewport={"width": 390, "height": 664}, has_touch=True, is_mobile=True, locale="zh-TW", timezone_id="Asia/Taipei")
    def fresh(when=None):
        global g
        c = b.new_context(**dev); g = c.new_page(); g.set_default_timeout(6000); g.on("pageerror", lambda e: errs.append(str(e))); g.on("dialog", ask)
        if when: g.clock.install(time=when)
        g.goto(URL); wait_txt("還沒有任何牙材"); return c
    PUT = "async r=>{const s=await import('./js/store.js');await s.put(r)}"
    item = lambda i, name, **k: {"id": i, "code": "D-0" + i, "name": name, "cat": "車針", "opening": 0, "safe": None, "note": "", **k}
    txs = lambda: g.evaluate("async()=>{const s=await import('./js/store.js'),m=await import('./js/model.js');return m.live(s.state.txs)}")
    seen = lambda: g.evaluate("()=>{const t=document.querySelector('#toast>div');if(!t)return '';const r=t.getBoundingClientRect();return t.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2))?t.innerText:'蓋住了'}")
    tap = lambda *l: [g.evaluate("n=>document.querySelector(`.t[data-n='${n}']`).dispatchEvent(new MouseEvent('click',{bubbles:true}))", k) for k in l]
    calm = lambda: g.evaluate("document.querySelector('#toast').innerHTML=''")  # 提示還在畫面上時會擋到後面的按鈕，先收掉
    inview = lambda s: g.evaluate("s=>{const r=document.querySelector(s).getBoundingClientRect(),e=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);return !!e&&document.querySelector(s).contains(e)}", s)

    # 提示不會被對話框蓋住；存檔失敗看得到；斷線一次會自己重連
    fresh(); g.evaluate(PUT, {"items": [item("1", "Bur-A", opening=3, safe=2), item("2", "Bur-B", opening=1, safe=2), item("3", "咬合器", opening=1, safe=0)]}); g.wait_for_timeout(150)
    g.click("#fab"); g.fill("#pq", "bur-a"); g.press("#pq", "Enter"); ok("Bur-A" in g.inner_text(".picked"), "打品名按 Enter 直接選到"); act("save-next"); g.wait_for_timeout(350); ok("已記：Bur-A 消耗 1" in seen(), f"存檔並再記一筆看得到已記 {seen()}"); shot("30-toast")
    g.click("#toast button >> text=復原"); g.wait_for_timeout(200); ok(len(txs()) == 0, "對話框開著也按得到復原")
    g.fill("#pq", "新東西"); g.press("#pq", "Enter"); g.fill("[name=nsafe]", "兩個"); g.press("[name=nsafe]", "Enter"); ok("0 以上的數字" in g.inner_text("#nerr") and inview("#nerr"), "建立品項填錯，錯誤顯示在旁邊"); shut()
    g.evaluate("()=>{const P=IDBDatabase.prototype;window.T=P.transaction;let n=1;P.transaction=function(...a){if(n-->0)throw new DOMException('Connection to Indexed Database server lost','UnknownError');return T.apply(this,a)}}")
    act("use1", "[data-id='1']"); wait_txt("剩 2"); ok(qty("Bur-A") == "2", "資料庫斷線一次會自己重連再存")
    g.click("#fab"); g.click("#pick [data-act=pick]"); g.evaluate("()=>{IDBDatabase.prototype.transaction=function(){throw new DOMException('Connection to Indexed Database server lost','UnknownError')}}"); g.click("#rec button.main"); g.wait_for_timeout(300); ok("資料庫斷線了" in seen() and "重新開啟" in seen(), f"存不進去看得到訊息 {seen()}"); shot("31-lost")
    g.evaluate("()=>{IDBDatabase.prototype.transaction=T}"); shut(); calm()

    # 庫存不夠先提醒、負數標出來；警戒線填 0 用完才提醒
    ok(g.locator(".items li", has_text="咬合器").locator(".st").inner_text() == "庫存充足", "只有一件、警戒線 0，不提醒"); act("use1", "[data-id='3']"); wait_txt("剩 0"); ok(g.locator(".items li", has_text="咬合器").locator(".st").inner_text() == "急需補貨", "用完才提醒")
    calm(); act("use1", "[data-id='3']"); ok("變成負的" in g.inner_text("#after") and "已經沒有了" in seen(), "庫存 0 按用 1 會先開表單提醒"); g.click("#rec button.main"); g.wait_for_timeout(200); ok("帳面負數" in g.locator(".items li", has_text="咬合器").inner_text(), "負數標成帳面負數"); shot("32-neg")
    g.locator(".items li", has_text="咬合器").locator(".name").click(); ok("neg" in (g.locator("#sheet .big b").get_attribute("class") or ""), "品項頁負數大字標紅"); shut(); calm()

    # 先填單價再選品項不會被清掉；看全部要補的有標示也能取消
    g.click("#fab"); g.click("label:has(input[value=in])"); g.fill("#rec [name=price]", "88"); g.click("#pick [data-act=pick] >> text=Bur-A"); ok(g.input_value("#rec [name=price]") == "88", "先填的單價不會被清掉"); g.wait_for_timeout(450); ok(inview("#rec button.main"), "記一筆不用捲就看得到儲存"); shut()
    g.evaluate(PUT, {"items": [item(str(k), f"要補{k}", safe=2, opening=1) for k in range(10, 16)]}); g.wait_for_timeout(150); act("need-all"); ok("只看要補的" in g.inner_text("#list") and "咬合器" in g.inner_text("#list") and g.locator(".items li").count() == 9, "只看要補的有標示"); shot("33-need")
    g.click(".only button"); ok(g.locator(".items li").count() == 9 or g.locator(".only").count() == 0, "按看全部就取消"); ok(g.locator(".only").count() == 0, "標示跟著消失")

    # 補貨清單：扣掉已經訂的
    g.evaluate(PUT, {"items": [item("20", "訂夠了", safe=2), {"id": "T36", "kind": "tooth", "tooth": 36, "maker": "O", "opening": 0, "safe": 2}, {"id": "TT47", "kind": "tooth", "tooth": 47, "maker": "T", "opening": 1, "safe": 2}], "txs": [{"id": "p1", "type": "in", "itemId": "20", "date": "2026-12-01", "qty": 5, "arrived": "預訂中"}, {"id": "p2", "type": "in", "itemId": "T36", "date": "2026-12-01", "qty": 1, "arrived": "預訂中"}]}); g.wait_for_timeout(150)
    ok("已訂 5" in g.inner_text("#view") or g.locator(".need li").count() > 5, "要補貨"); act("buy-list"); t = g.input_value("#buy-text"); print("  " + t.replace("\n", "｜"))
    ok("Bur-B × 3" in t and "訂夠了" not in t and "膠牙 原廠：36 × 3" in t and "膠牙 副廠：47 × 3" in t and "1 項沒列進來" in g.inner_text("#sheet"), "補貨清單補到警戒線兩倍、扣掉已訂的"); shot("34-buy"); act("copy-buy"); g.wait_for_timeout(200); ok("已複製" in seen(), "複製後有提示"); shut()

    # 膠牙分頁：兩廠顏色不同、儲存列看得到、換模式換分頁都留著、存完回到預設
    fresh(); go("teeth"); gum = lambda: g.evaluate("getComputedStyle(document.querySelector('.gumline')).stroke"); a = gum(); act("tmaker", "[data-v=T]"); ok(gum() != a, "副廠的牙位圖換顏色"); shot("35-teeth-T"); act("tmaker", "[data-v=O]")
    act("tmode", "[data-v=out]"); tap(36, 36, 46); ok(inview("#cart button.main") and "儲存 3 顆" in g.inner_text("#cart button.main"), "點完牙位不用捲就能存"); ok("O36、O46 庫存會變成負的" in g.inner_text("#cnote"), "膠牙分頁超過庫存會提醒"); shot("36-savebar")
    act("tmode", "[data-v=in]"); ok("O36 × 2" in g.inner_text("#cart"), "換成記新增，點好的牙位還在"); g.fill("#cart [name=date]", "2026-12-16"); g.select_option("#cart [name=arrived]", "預訂中"); ok(g.locator("#cart [data-arr]").is_hidden(), "還沒到貨不用填到貨日"); g.fill("#cart [name=priceO]", "75"); g.fill("#cart [name=fee]", "20")
    go("stock"); go("teeth"); ok("O46 × 1" in g.inner_text("#cart") and g.input_value("#cart [name=date]") == "2026-12-16" and g.input_value("#cart [name=fee]") == "20", "換分頁再回來，填到一半的都還在"); noover("記新增")
    act("tmode", "[data-v=view]"); ok("剛剛點的 3 顆還沒存" in g.inner_text("#view"), "切到看庫存會提醒還沒存"); g.click("text=繼續記"); g.click("#cart button.main"); wait_txt("新增 3 顆")
    act("tmode", "[data-v=in]"); tap(11); now = g.evaluate("import('./js/model.js').then(m=>m.today())"); ok((g.input_value("#cart [name=date]"), g.input_value("#cart [name=arrived]"), g.input_value("#cart [name=priceO]"), g.input_value("#cart [name=fee]")) == (now, "已到貨", "75", ""), "存完下一次回到今天、已到貨，單價帶上次的"); g.fill("#cart [name=priceO]", "85"); g.fill("#cart [name=vendor]", "測試廠商"); calm(); act("cart-clear"); ok(g.locator("#cart").count() == 0 and "復原" in seen(), "取消會清掉並跳出復原提示")
    g.click("#toast button >> text=復原"); g.wait_for_timeout(150); ok("O11 × 1" in g.inner_text("#cart") and g.input_value("#cart [name=priceO]") == "85" and g.input_value("#cart [name=vendor]") == "測試廠商", "膠牙取消後按復原，牙位與欄位都回來"); calm(); act("cart-clear"); ok(g.locator("#cart").count() == 0, "再按取消會清掉")

    # 手機打字：欄位找得到、點得到、打得進去；鍵盤彈出來（畫面變矮）也不會被儲存列或分頁列蓋住
    fresh(); g.evaluate(PUT, {"items": [item("1", "Bur-A", opening=3, safe=2)]}); g.wait_for_timeout(150); go("teeth"); act("tmode", "[data-v=in]"); g.wait_for_timeout(100); tap(36); foc = lambda: g.evaluate("document.activeElement.id||document.activeElement.name||''")
    ok(inview("[data-act=cart-more]") and "填單價" in g.inner_text("[data-act=cart-more]"), "點完牙位就看得到「填單價、日期」"); shot("40-more"); g.tap("[data-act=cart-more]"); g.wait_for_timeout(200); ok(foc() == "priceO" and inview("#cart [name=priceO]"), "按下去直接到單價欄"); shot("41-price")
    def kbd(on): g.set_viewport_size({"width": 390, "height": 364 if on else 664}); g.wait_for_timeout(150)
    def typein(sel, v):
        g.tap(sel); kbd(True); g.evaluate("s=>document.querySelector(s).scrollIntoView({block:'nearest'})", sel); g.wait_for_timeout(80); ok(inview(sel), f"鍵盤開著時看得到正在填的欄位 {sel}")
        g.keyboard.type(v); ok(g.input_value(sel) == v, f"打得進去 {sel} {g.input_value(sel)}")
        if sel.endswith("[name=priceO]"): shot("42-kb")
        kbd(False); ok(g.locator("#tabs").is_visible() or g.evaluate("document.querySelector('#sheet').open"), "鍵盤收起來，分頁列就回來")
    for k, v in (("priceO", "75"), ("fee", "30"), ("vendor", "abc"), ("note", "xyz")): typein(f"#cart [name={k}]", v)
    g.tap("#cart button.main"); wait_txt("新增 1 顆"); ok([(t["price"], t["fee"], t["vendor"], t["note"]) for t in txs()] == [(75, 30, "abc", "xyz")], "正在填欄位時直接按儲存，存得進去"); ok(g.locator("#tabs").is_visible(), "存完分頁列還在")
    act("tmode", "[data-v=in]"); g.wait_for_timeout(100); tap(36); g.focus("#cart [name=arrived]"); g.wait_for_timeout(400); ok(g.locator("#tabs").is_visible() and inview("#cart button.main"), "選下拉選單時，儲存列和分頁列都還在"); act("cart-clear"); calm()
    go("stock"); g.tap("#fab"); g.tap("label:has(input[value=in])"); g.tap("#pick [data-act=pick] >> text=Bur-A"); typein("#rec [name=price]", "50"); typein("#rec [name=note]", "abc"); g.tap("#rec button.main"); g.wait_for_timeout(300); ok(len(txs()) == 2 and g.locator("#tabs").is_visible(), "記一筆在手機上也打得進去、存得起來")

    # 整批：紀錄收成一列、整批到貨、整批改、改一顆會分出來、整批刪除都能復原
    fresh(); go("teeth"); act("tmode", "[data-v=in]"); g.wait_for_timeout(100); tap(36, 36, 46); g.fill("#cart [name=date]", "2026-12-16"); g.select_option("#cart [name=arrived]", "預訂中"); g.fill("#cart [name=priceO]", "75"); g.fill("#cart [name=fee]", "20"); g.click("#cart button.main"); wait_txt("新增 3 顆"); calm()
    go("log"); ok(g.locator(".log li").count() == 1 and "O36 × 2、O46 × 1" in g.inner_text(".log li") and "NT$245" in g.inner_text(".log li") and "預訂中" in g.inner_text(".log li"), "一次記的收成一列"); shot("37-batch")
    go("stock"); act("coming"); ok(g.locator("#sheet .need li").count() == 1, "還沒到貨也收成一列"); act("arrive"); g.wait_for_timeout(250); go("teeth"); ok((tn(36), tn(46)) == ("2", "1"), "整批到貨")
    go("log"); g.click(".log button"); ok("修改這 2 個牙位" in g.inner_text("#sheet") and g.input_value("#rec [name=arrivedOn]") == now, "打開整批，到貨日是今天"); act("rt-tooth", "[data-n='11']"); act("rt-less", "[data-k='O46']"); g.fill("#rec [name=priceO]", "80"); g.fill("#rec [name=arrivedOn]", "2026-12-20"); shot("38-batch-edit"); ok("改成新增膠牙 3 顆" in g.inner_text("#after") and "NT$260" in g.inner_text("#after"), f"整批修改預覽 {g.inner_text('#after')}")
    g.click("#rec button.main"); g.wait_for_timeout(250); ok(sorted((t["itemId"], t["qty"], t["price"], t.get("fee"), t["arrivedOn"]) for t in txs()) == [("T11", 1, 80, None, "2026-12-20"), ("T36", 2, 80, 20, "2026-12-20")], f"整批修改 {[(t['itemId'], t['qty'], t['price'], t.get('fee')) for t in txs()]}")
    g.click("#toast button >> text=復原"); g.wait_for_timeout(250); ok(sorted((t["itemId"], t["qty"], t["price"]) for t in txs()) == [("T36", 2, 75), ("T46", 1, 75)], "整批修改可以復原")
    go("teeth"); tap(46); g.click("#sheet .log button"); ok("另外 1 個牙位一起記的" in g.inner_text("#sheet"), "只改一顆會說明"); g.fill("#rec [name=note]", "單獨改"); g.click("#rec button.main"); g.wait_for_timeout(200); go("log"); ok(g.locator(".log li").count() == 2, "單獨改過的自己一列")
    g.click("#toast button >> text=復原"); g.wait_for_timeout(200); g.click(".log button"); act("del-batch"); g.wait_for_timeout(200); ok(len(txs()) == 0, "整批刪除"); g.click("#toast button >> text=復原"); g.wait_for_timeout(200); ok(len(txs()) == 2, "整批刪除可以復原")
    go("teeth"); calm(); tap(36); g.click("#sheet .log button"); act("del-tx"); g.wait_for_timeout(200); ok([(t["itemId"], t.get("fee")) for t in txs()] == [("T46", 20)], "整批裡刪掉第一顆，雜費移給下一顆"); g.click("#toast button >> text=復原"); g.wait_for_timeout(200); ok(sorted((t["itemId"], t.get("fee")) for t in txs()) == [("T36", 20), ("T46", None)], "復原後雜費回到原本那顆")

    # 到貨日：貨到之後才補記，中間盤點過也算得對
    g.evaluate(PUT, {"items": [item("1", "Bur-A")], "txs": [{"id": "c1", "type": "adjust", "itemId": "1", "date": "2026-12-15", "count": 2, "qty": 2}]}); g.wait_for_timeout(150); go("stock")
    g.click("#fab"); g.click("label:has(input[value=in])"); g.click("#pick [data-act=pick] >> text=Bur-A"); g.fill("#rec [name=date]", "2026-12-10"); g.fill("#rec [name=qty]", "5"); ok(g.input_value("#rec [name=arrivedOn]") == "2026-12-10" and "到貨之後有盤點" in g.inner_text("#after"), "到貨日先跟著購買日"); g.fill("#rec [name=arrivedOn]", "2026-12-18"); ok("庫存 2 → 7" in g.inner_text("#after"), "填了到貨日就加進庫存"); shot("39-arrive"); g.click("#rec button.main"); g.wait_for_timeout(200); ok(qty("Bur-A") == "7", "盤點後到貨的有算進去")

    # 正在打字時，別的分頁同步進來不會打斷
    h = g.context.new_page(); h.goto(URL); h.wait_for_selector(".items li"); g.bring_to_front(); foc = lambda: g.evaluate("document.activeElement.id||document.activeElement.name")
    g.click("#q"); g.keyboard.type("東"); h.evaluate(PUT, {"items": [item("8", "東西")]}); g.wait_for_timeout(400); ok(foc() == "q", "同步進來時游標還在搜尋框"); g.keyboard.type("西"); ok(g.input_value("#q") == "東西", "可以接著打"); g.evaluate("document.activeElement.blur()"); g.wait_for_timeout(600); ok("東西" in g.inner_text("#list"), "離開欄位就補上新資料"); g.fill("#q", "")
    go("settings"); g.click("#cat-add [name=name]"); g.keyboard.type("矯正材料"); h.evaluate(PUT, {"items": [item("9", "別的")]}); g.wait_for_timeout(400); ok(g.input_value("#cat-add [name=name]") == "矯正材料", "正在打的新類別名稱不會被清掉"); h.close()

    # 統計：本月不算以後的日期、賣出不算用量；Excel 副廠也上色
    r = g.evaluate("""async()=>{const m=await import('./js/model.js'),ym=m.today().slice(0,7),nx=m.addMonths(ym,1),s=m.stats([{id:'a'}],[{id:'1',itemId:'a',type:'in',date:ym+'-05',qty:1,price:100},{id:'2',itemId:'a',type:'in',date:nx+'-10',qty:1,price:900},{id:'3',itemId:'a',type:'out',date:ym+'-06',qty:2},{id:'4',itemId:'a',type:'out',date:ym+'-06',qty:5,use:'賣出',sale:300}],ym,ym);return [s.spend,s.usedTotal,s.sold,s.used,s.sales]}"""); ok(r == [100, 2, 5, [["a", 2]], 300], f"統計期間和賣出 {r}")
    cf = [str(x.sqref) for x in openpyxl.load_workbook(exp)["膠牙庫存"].conditional_formatting]; ok(cf == ["F2:F65"], f"Excel 兩廠牙位都有上色 {cf}")

    # 版本號和上架的日期、時間：設定頁、換成新版後第一次打開、檢查更新、有新版本
    info = json.loads(re.search(r"const INFO = (.*);", (ROOT / "sw.js").read_text())[1]); ok(re.fullmatch(r"\d{4}-\d\d-\d\d", info["date"]) and re.fullmatch(r"\d\d:\d\d", info["time"]), f"上架的日期和時間分開放，1.8.0 的頁面才看得懂日期 {info}")
    fresh(); ok(g.inner_text("#toast") == "", "第一次用不會說已更新"); go("settings"); t = g.inner_text("#ver"); v, d, tm = re.search(r"APP_VERSION = '([^']+)', APP_DATE = '([^']+)', APP_TIME = '([^']+)'", (ROOT / "js/app.js").read_text()).groups()
    ok(re.search(rf"目前版本\s*v{re.escape(v)}", t) and re.search(rf"上架時間\s*{d} {tm}", t) and "上次檢查" in t, f"設定的「版本與更新」寫出版本號、上架日期和時間 {t!r}")
    ok(g.eval_on_selector_all("#ver .btn", "l=>l.map(b=>b.textContent)") == ["檢查更新", "手動更新"] and "最上面出現「有新版，點這裡更新」" in t, "有檢查更新、手動更新兩顆鈕和說明")
    ok(g.evaluate("[...document.querySelectorAll('#view > section')].at(-1).id") != "ver" and "版本 1" not in g.inner_text("#view"), "版本與更新放在清除資料上面，底下那行小字拿掉")
    g.evaluate("localStorage.setItem('dm-ver','1.7.1')"); g.reload(); wait_txt(f"已更新到 {VER}"); ok(True, "換成新版後第一次打開，說現在是哪一版"); shot("43-updated"); g.reload(); g.wait_for_selector("#tabs a"); g.wait_for_timeout(200); ok(g.inner_text("#toast") == "", "只說一次")
    g.evaluate("localStorage.removeItem('dm-ver');localStorage.setItem('dm-mode','guest')"); g.reload(); wait_txt(f"已更新到 {VER}"); ok(True, "從 1.7.1 以前更新上來也會說")
    if KIND == "chromium":
        vs = lambda: g.inner_text("#ver-seen")
        g.evaluate("navigator.serviceWorker.ready.then(()=>1)"); g.wait_for_timeout(500); g.reload(); go("settings"); g.wait_for_timeout(400); ok(vs().endswith("已經是最新"), f"打開 App 就檢查一次，記下上次檢查 {vs()}")
        g.evaluate("localStorage.removeItem('dm-check')"); go("stock"); go("settings"); ok(vs() == "還沒檢查過", "沒檢查過就寫還沒檢查過")
        act("update"); wait_txt(f"已經是最新版 {VER}"); ok(True, "檢查更新，寫出目前是哪一版"); ok(re.fullmatch(r"\d+/\d+ \d\d:\d\d · 已經是最新", vs()), f"上次檢查寫時間和已經是最新 {vs()}"); calm(); shot("44-ver"); noover("版本與更新")
        # 手動更新，沒有新版：整份重新下載再重新整理，資料不動
        before = snap(); g.evaluate("window.mark=1")
        with g.expect_navigation(): act("refresh")
        wait_txt("已重新下載網站檔案"); ok(g.evaluate("window.mark") is None and snap() == before, "沒有新版時手動更新會重新下載、重新整理，資料不動"); calm()
        g.context.set_offline(True); go("settings"); act("refresh"); wait_txt("現在連不到網路，晚點再更新"); ok(g.locator("#ver [data-act=refresh]").inner_text() == "手動更新", "沒網路時手動更新什麼都不動"); calm()
        act("update"); wait_txt("現在連不到網路，晚點再檢查"); calm(); g.context.set_offline(False)
        # 有新版：找到時寫版本號，下載好最上面出現提示，不另外跳通知
        SWAP["/sw.js"] = (re.sub(r"const INFO = .*", 'const INFO = {"version": "9.9.9", "date": "2027-01-03", "time": "08:05"};', re.sub(r"const CACHE = .*", "const CACHE = 'dental-materials-next';", (ROOT / "sw.js").read_text())) + "self.addEventListener('install',e=>e.waitUntil(new Promise(r=>setTimeout(r,900))));").encode()
        act("update"); wait_txt("找到新版本 9.9.9（2027/1/3 08:05 上架），下載好會在最上面提示"); ok(True, "找到新版本時寫出版本號、上架日期和時間"); calm(); g.wait_for_selector(".newbar >> text=有新版，點這裡更新")
        ok(g.inner_text("#toast") == "" and vs().endswith("有新版 v9.9.9"), f"下載好最上面出現提示、不另外跳通知，上次檢查寫有新版 {vs()}"); ok(g.locator("#tabs .dot.new").bounding_box()["width"] < 12, "設定上的新版本圓點是小圓點")
        go("stock"); ok(g.locator("#view > .newbar").count() == 1, "別的分頁最上面也有提示"); shot("44b-newbar"); noover("有新版本"); g.evaluate("window.mark=1")
        with g.expect_navigation(): g.click(".newbar")
        g.wait_for_selector("#tabs a"); ok(g.evaluate("window.mark") is None and not g.locator(".newbar").count(), "點提示就換新版")
        # 手動更新，有新版：等它下載好直接換
        SWAP["/sw.js"] = SWAP["/sw.js"].replace(b"9.9.9", b"9.9.10").replace(b"dental-materials-next", b"dental-materials-next2"); go("settings"); g.evaluate("window.mark=1")
        with g.expect_navigation(timeout=15000): act("refresh")
        g.wait_for_selector("#tabs a"); g.wait_for_timeout(300); ok(g.evaluate("window.mark") is None, "手動更新有重新整理")
        ok(not g.locator(".newbar").count() and "已重新下載" not in g.inner_text("#toast"), "有新版時手動更新會直接換過去"); SWAP.pop("/sw.js")

    # 帳號方塊：手動同步
    tw = lambda *a: datetime.datetime(*a, tzinfo=datetime.timezone(datetime.timedelta(hours=8)))
    c = b.new_context(**dev, service_workers="block"); c.route("**/js/firebase-config.js", lambda r: r.fulfill(content_type="text/javascript", body=FAKE)); c.add_init_script(STUB)
    g = c.new_page(); g.set_default_timeout(6000); g.on("pageerror", lambda e: errs.append(str(e))); g.on("dialog", ask); g.clock.install(time=tw(2026, 12, 31, 12, 0)); g.goto(URL + "#settings")
    syn = lambda: g.inner_text("#view [data-act=sync]"); line = lambda: g.inner_text("#sync-line"); names = lambda: g.evaluate("import('./js/store.js').then(s=>s.state.items.map(i=>i.name))"); done = lambda: (wait_txt("同步好了"), calm(), syn() == "手動同步" and line() == "已經全部同步")[2]
    far = lambda k, name: g.evaluate("([k,n])=>F.put('dental/u1/items',k,{id:k,code:'D-00'+k,name:n,cat:'車針',opening:3,safe:null,note:'',at:Date.now(),createdAt:Date.now()})", [k, name])
    synced = lambda: g.wait_for_function("document.querySelector('#sync-line')?.textContent==='已經全部同步'"); mine = lambda k, name: (g.evaluate(PUT, {"items": [item(k, name)]}), g.wait_for_timeout(150))
    synced(); ok(g.eval_on_selector_all("#view section:first-of-type .btn", "l=>l.map(b=>b.textContent)") == ["手動同步", "分享網址", "登出"], "帳號方塊有手動同步、分享網址"); shot("45-account"); noover("帳號方塊")
    g.evaluate("()=>{F.net=false;F.wait=true}"); far("1", "別台記的"); g.wait_for_timeout(300); ok(names() == [] and line() == "已經全部同步", "連線斷了，自己不會發現")
    act("sync"); g.click("[data-act=sync]", force=True); ok(syn() == "同步中…" and line() == "正在連線…", "按手動同步會顯示同步中"); shot("46-syncing"); act("sign-out"); ok("登出" in g.inner_text("#sheet"), "同步的時候別的按鈕照樣能按"); g.click("#sheet .x")
    g.evaluate("()=>{F.wait=false;F.go()}"); ok(done() and names() == ["別台記的"], "手動同步會重新連線，抓到別台改的"); far("2", "又記一個"); g.wait_for_timeout(300); ok(names() == ["別台記的", "又記一個"], "之後照樣自動同步")
    g.evaluate("()=>{F.hold=true;F.writes=0}"); mine("5", "剛記的"); ok("1 筆還沒上傳" in line(), "還在上傳"); act("sync"); g.wait_for_timeout(250); g.evaluate("()=>{F.hold=false;F.go()}"); ok(done() and g.evaluate("F.writes") == 1, "傳到一半按手動同步，不會傳兩次")
    g.evaluate("()=>{F.hold=true;F.writes=0}"); mine("6", "又記的"); act("sync"); g.wait_for_timeout(250); g.evaluate("()=>{F.hold=false;F.fail=['deadline-exceeded'];F.go()}"); ok(done() and g.evaluate("F.writes") == 1, "舊連線傳失敗，馬上用新連線再傳")
    g.evaluate("()=>{F.fail=['resource-exhausted']}"); mine("7", "用量滿了"); ok("今天的免費雲端用量用完了" in line() and g.locator("#tabs .dot.bad").count() == 1, "上傳出錯會寫原因"); act("sync"); ok(done() and g.locator("#tabs .dot.bad").count() == 0, "出錯時按手動同步，不用等就再試一次")
    g.evaluate("()=>{F.fail=['permission-denied','permission-denied']}"); mine("8", "規則沒發布"); act("sync"); g.wait_for_timeout(400); ok("雲端還不讓這個帳號存取" in seen() and syn() == "手動同步", "還是失敗就說原因"); calm(); act("sync"); ok(done(), "再按一次就好")
    g.evaluate("()=>{F.dead=true}"); act("sync"); g.wait_for_timeout(300); ok(syn() == "同步中…", "連不上時先等"); g.clock.fast_forward(16000); wait_txt("還沒同步完"); ok(syn() == "手動同步", "15 秒連不上就說還沒同步完，不會一直轉"); calm(); g.evaluate("()=>{F.dead=false}"); act("sync"); ok(done(), "連得上之後再按就好")
    g.evaluate("Object.defineProperty(navigator,'onLine',{configurable:true,get:()=>false})"); act("sync"); g.wait_for_timeout(200); ok("現在沒有網路" in seen() and syn() == "手動同步", "沒有網路會說"); g.evaluate("delete navigator.onLine"); calm()
    g.evaluate("F.drop('dental/u1/items','unavailable')"); g.wait_for_timeout(200); ok("同步暫時失敗" in line() and g.locator("#tabs .dot.bad").count() == 1, "監聽斷線會顯示錯誤與紅點")
    g.evaluate("dispatchEvent(new Event('online'))"); synced(); ok(g.locator("#tabs .dot.bad").count() == 0, "恢復連線後監聽自動重試並消掉紅點")
    g.focus("[data-act=sync]"); g.keyboard.press("Enter"); wait_txt("同步好了"); ok(g.evaluate("document.activeElement.dataset.act") == "sync", "用鍵盤按，做完焦點還在按鈕上"); calm()

    # 帳號方塊：分享網址
    link = URL + "?openExternalBrowser=1"; got = lambda: g.evaluate("got.splice(0)"); act("share-url"); g.wait_for_timeout(100); ok(got() == [{"title": "牙材管理", "url": link}] and seen() == "", "手機按分享網址會開分享選單，只給首頁網址")
    g.evaluate("()=>{shareErr='AbortError'}"); act("share-url"); g.wait_for_timeout(100); ok(len(got()) == 1 and seen() == "" and not g.evaluate("document.querySelector('#sheet').open"), "自己關掉分享選單就不做事")
    g.evaluate("()=>{shareErr='NotAllowedError'}"); act("share-url"); wait_txt("已複製網址"); ok(got()[1:] == [link], "分享選單開不了就改成複製"); calm()
    g.evaluate("()=>{shareErr='';coarse=false}"); act("share-url"); wait_txt("已複製網址"); ok(got() == [link], "電腦按了直接複製"); calm()
    g.evaluate("()=>{noclip=true}"); act("share-url"); ok(g.input_value("#share-box") == link and g.evaluate("(()=>{const i=document.querySelector('#share-box');return i.selectionEnd-i.selectionStart===i.value.length})()"), "不能複製就列出網址、先選好"); shot("47-share-box"); shut()
    g.set_viewport_size({"width": 340, "height": 664}); noover("小手機帳號方塊"); g.set_viewport_size({"width": 390, "height": 664})
    g.evaluate("localStorage.setItem('dm-mode','guest')"); g.goto(link + "#settings"); g.wait_for_selector("[data-act=to-login]"); ok(g.locator("[data-act=share-url]").is_visible() and g.locator("[data-act=sync]").count() == 0, "沒登入也能分享網址，沒有手動同步"); shot("48-guest"); noover("沒登入的帳號方塊"); act("share-url"); g.wait_for_timeout(100); ok(got() == [{"title": "牙材管理", "url": link}], "用分享來的網址打開，再分享也一樣")

    # 登入畫面：在別的 app 裡面打開時不能登入，換成「用瀏覽器打開」，也寫出自己換過去的方法
    IPHONE, DROID, q = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) ", "Mozilla/5.0 (Linux; Android 15; K) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/140.0.0.0 Mobile Safari/537.36 ", urllib.parse.quote(link, safe="")
    INTENT = f"intent://{link.split('://')[1]}#Intent;scheme=http;action=android.intent.action.VIEW;S.browser_fallback_url={q};end"; NOUSER = FAKE.replace("f({uid:'u1',email:'Me@example.com'})", "f(null)"); assert NOUSER != FAKE
    def gated(ua, fb=NOUSER):
        global g
        c = b.new_context(**dev, user_agent=ua, service_workers="block"); c.route("**/js/firebase-config.js", lambda r: r.fulfill(content_type="text/javascript", body=fb)); c.add_init_script(STUB)
        g = c.new_page(); g.set_default_timeout(6000); g.on("pageerror", lambda e: errs.append(str(e))); g.on("dialog", ask); g.goto(URL); g.wait_for_selector(".gate h1"); g.wait_for_timeout(120); return c
    outs = lambda: g.eval_on_selector_all(".gate a", "l=>l.map(a=>[a.textContent,a.getAttribute('href')])"); login = lambda: g.locator(".gate [data-act=sign-in]").count()
    for app, ua, to in (("LINE", IPHONE + "Mobile/15E148 Safari Line/15.9.0", link), ("LINE", DROID + "Line/15.9.0/IAB", link), ("IG", IPHONE + "Mobile/22F76 Instagram 400.0.0.31.65 (iPhone16,1; iOS 18_5; zh_TW) Safari/604.1", "instagram://extbrowser/?url=" + q), ("IG", DROID + "Instagram 400.0.0.46.85 Android (35/15)", INTENT),
                        ("Threads", IPHONE + "Mobile/22F76 Barcelona 400.0.0.31.65 (iPhone16,1; iOS 18_5; zh_TW)", "barcelona://extbrowser/?url=" + q), ("Messenger", IPHONE + "Mobile/22F76 [FBAN/MessengerForiOS;FBAV/500.0;FBLC/zh_TW]", "x-safari-" + link), ("Messenger", DROID + "[FB_IAB/Orca-Android;FBAV/500.0;]", INTENT),
                        ("FB", IPHONE + "Mobile/22F76 [FBAN/FBIOS;FBAV/575.0.0.30.70;FBLC/zh_TW]", "x-safari-" + link), ("FB", DROID + "[FB_IAB/FB4A;FBAV/575.1.0.55.73;IABMV/1;]", INTENT)):
        c = gated(ua); t = g.inner_text(".gate"); ok(outs() == [["用瀏覽器打開", to]] and login() == 0 and f"現在是在 {app} 裡面打開的" in t and f"只存在 {app} 裡" in t and ("選有「預設瀏覽器」的那一項" in t) == (app == "LINE"), f"{app}（{'Android' if 'Android' in ua else 'iPhone'}）的登入畫面換成「用瀏覽器打開」"); noover(f"{app} 的登入畫面")
        if app == "FB": shot("50-gate-fb")
        c.close()
    for name, ua in (("Safari", IPHONE + "Version/18.5 Mobile/15E148 Safari/604.1"), ("iPhone 主畫面版", IPHONE + "Mobile/15E148"), ("iPhone Chrome", IPHONE + "CriOS/140.0.0.0 Mobile/15E148 Safari/604.1"), ("Android Chrome", DROID.replace("Version/4.0 ", "")), ("微信（不會當成 Messenger）", IPHONE + "Mobile/15E148 MicroMessenger/8.0.60 NetType/WIFI Language/zh_TW")):
        c = gated(ua); ok(outs() == [] and login() == 1 and g.is_enabled(".gate [data-act=sign-in]") and "只存在這台裝置" in g.inner_text(".gate"), f"{name} 照常登入"); c.close()
    gated(IPHONE + "Mobile/15E148 Safari Line/15.9.0"); shot("51-gate-line"); act("copy-url"); wait_txt("已複製網址，打開 Safari 或 Chrome 貼上"); ok(got() == [link], "登入畫面可以直接複製網址"); calm()
    g.evaluate("()=>{noclip=oldcopy=true}"); act("copy-url"); wait_txt("已複製網址"); ok(got() == [link] and not g.evaluate("document.querySelector('#sheet').open"), "新的複製方式不能用，改用舊的也複製得到"); calm(); g.evaluate("()=>{oldcopy=false}"); act("copy-url"); ok(g.input_value("#share-box") == link, "都不能複製就列出網址"); shut()
    g.click(".gate a"); g.wait_for_url(link); g.wait_for_selector(".gate h1"); ok(outs() == [["用瀏覽器打開", link]] and "選有「預設瀏覽器」的那一項" in g.inner_text(".gate"), "LINE 沒有換過去的話，留在同一個畫面，看得到自己換的方法")
    act("guest"); wait_txt("還沒有任何牙材"); g.evaluate(PUT, {"items": [item("1", "Bur-A")]}); g.wait_for_timeout(150); go("settings"); act("to-login"); g.wait_for_selector(".gate a"); g.wait_for_timeout(150); ok("LINE 裡記過的 1 個品項、0 筆紀錄只留在 LINE 裡，不會跟過去" in g.inner_text(".gate"), "在 LINE 裡記過的會說不會跟過去"); shot("52-gate-had")
    g.set_viewport_size({"width": 340, "height": 664}); noover("小手機的登入畫面"); ok(inview(".gate a") and inview(".gate [data-act=guest]"), "小手機不用捲就看得到按鈕"); shot("53-gate-340")
    gated(IPHONE + "Mobile/15E148 Safari Line/15.9.0", "window.FIREBASE_CONFIG={};window.firebase={initializeApp(){throw new Error('x')}};"); ok(outs() == [["用瀏覽器打開", link]], "LINE 裡登入元件載不進來，照樣能換到瀏覽器")

    # app 開著跨日：日期跟著換成今天（時間要寫時區，GitHub 的機器是 UTC）
    fresh(tw(2026, 12, 30, 20, 0)); go("teeth"); act("tmode", "[data-v=in]"); tap(36); ok(g.input_value("#cart [name=date]") == "2026-12-30", "當天的日期"); g.clock.set_system_time(tw(2027, 1, 2, 9, 0)); g.evaluate("document.dispatchEvent(new Event('visibilitychange'))"); g.wait_for_timeout(200)
    ok(g.input_value("#cart [name=date]") == "2027-01-02" and "O36 × 1" in g.inner_text("#cart"), "隔天回來，日期換成今天、點好的還在"); g.click("#cart button.main"); g.wait_for_timeout(200); ok([t["date"] for t in txs()] == ["2027-01-02"], "存進去的是今天")
    # v1.12.0：紀錄搜尋強化、品項頁分頁、取代移除品項、Excel 萬用字元跳脫、LINE 匯出提醒、iOS 主畫面版匯出降級、首次開 App 也能收到新版
    fresh(); g.evaluate(PUT, {"items": [item("a", "紗布 2*2", code="D-999", unit="包", opening=1), item("b", "多出來的", opening=0)],
        "txs": [{"id": f"h{k}", "type": "out", "itemId": "a", "date": f"2026-12-{(k % 28) + 1:02d}", "qty": 1, "contact": "王先生" if k == 0 else "", "note": f"n{k}"} for k in range(35)]})
    g.wait_for_timeout(150); g.locator(".items li", has_text="紗布 2*2").locator(".name").click()
    ok("紀錄（35 筆）" in g.inner_text("#sheet") and g.locator("#sheet .log li").count() == 30 and g.locator("[data-act=item-more]").is_visible(), "品項頁超過 30 筆會顯示總數與「再看 30 筆」")
    act("item-more"); ok(g.locator("#sheet .log li").count() == 35 and g.locator("[data-act=item-more]").count() == 0, "按「再看 30 筆」展開全部 35 筆"); shut()
    go("log"); ym = g.evaluate("import('./js/model.js').then(m=>m.today().slice(0,7))")
    ok((g.get_attribute("#lq", "placeholder") or "").endswith(ym), "紀錄搜尋提示字動態帶當月")
    ok(g.locator(".log .q small").count() == 0, "紀錄列不再殘留舊的單位欄位")
    g.fill("#lq", "王先生"); ok(g.locator(".log li").count() == 1 and "找到 1 筆" in g.inner_text("#loglist"), "紀錄搜得到窗口並顯示筆數與清除篩選")
    g.fill("#lq", "D-999"); ok(g.locator(".log li").count() == 35, "紀錄搜得到品項編號")
    g.fill("#lq", "不存在的字xyz"); ok("清除篩選" in g.inner_text("#loglist"), "查無紀錄時也能清除篩選"); act("clear-log"); ok(g.input_value("#lq") == "" and g.locator(".log li").count() == 35, "按清除篩選恢復全部紀錄")
    go("settings")
    with g.expect_download() as d: g.click("#view [data-act=export]")
    star_xl = OUT / "star.xlsx"; d.value.save_as(star_xl); swb = openpyxl.load_workbook(star_xl); sws = swb["庫存總覽與耗材主檔"]
    star_f = next(r[6].value for r in sws.iter_rows(min_row=2) if r[2].value == "紗布 2*2")
    ok("SUBSTITUTE" in star_f and "~*" in star_f, f"品名含 * 時 Excel 公式會跳脫萬用字元 {star_f}")
    # 整份取代：0 筆紀錄但刪掉品項，按鈕仍可按且顯示移除品項
    rep_xl = OUT / "rep.xlsx"; rwb = openpyxl.Workbook(); rws = rwb.active; rws.title = "庫存總覽與耗材主檔"
    rws.append(["編號", "類別", "品名", "期初庫存"]); rws.append(["D-999", "車針", "紗布 2*2", 1]); rwb.save(rep_xl)
    with g.expect_file_chooser() as fc: g.click("#view [data-act=import]")
    fc.value.set_files(str(rep_xl)); g.wait_for_selector("[name=imode]"); g.click("label:has(input[value=replace])"); g.wait_for_timeout(150)
    ok("移除品項" in g.inner_text("#sheet") and g.is_enabled("[data-act=import-go]"), "整份取代只移除品項時，會顯示移除品項且按鈕可按"); shut()
    # v1.13.0：類別裡的品項可以拖拉排序（按「排列」才出現 ≡；篩選、搜尋時不能排；存在設定的 order；Excel「排序」欄匯出、匯入讀回）
    c13 = fresh(); g.evaluate(PUT, {"items": [item("1", "甲"), item("2", "乙"), item("3", "丙"), item("4", "丁", cat="設備")]}); g.wait_for_timeout(200)
    names = lambda c: g.eval_on_selector_all(f"#list ul[data-c='{c}'] li .name", "l=>l.map(b=>b.firstChild.textContent.trim())")
    iorder = lambda: g.evaluate("import('./js/store.js').then(s=>s.pref('order'))")
    ok(names("車針") == ["甲", "乙", "丙"] and iorder() is None, f"還沒排過的類別照編號 {names('車針')}")
    ok(g.locator("#list .drag").count() == 0 and g.locator("#list [data-act=use1]").count() == 4, "平常品項列沒有 ≡，還是「用 1」「新增」")
    ok(g.locator("#list [data-act=sort-cat][data-c='車針']").count() == 1 and g.locator("#list [data-act=sort-cat][data-c='設備']").count() == 0, "兩項以上的類別才有「排列」")
    act("sort-cat", "[data-c='車針']")
    ok(g.locator("#list ul[data-c='車針'] .drag").count() == 3 and g.locator("#list ul[data-c='車針'] [data-act=use1]").count() == 0 and g.inner_text("#list [data-act=sort-cat][data-c='車針']") == "完成", "按「排列」那類每列換成 ≡，按鈕變「完成」")
    ok(g.locator("#list ul[data-c='設備'] [data-act=use1]").count() == 1, "其他類別照常")
    idrag = lambda c, a, t: g.evaluate("""async([c,a,t])=>{const ul=document.querySelector(`#list ul[data-c="${c}"]`),h=ul.querySelector(`li[data-id="${a}"] .drag`);h.scrollIntoView({block:'center'});const hb=h.getBoundingClientRect(),tr=ul.querySelector(`li[data-id="${t}"]`),y1=tr.getBoundingClientRect().y+4;
const ev=(type,y)=>h.dispatchEvent(new PointerEvent(type,{bubbles:true,cancelable:true,pointerId:7,pointerType:'touch',isPrimary:true,clientX:hb.x+hb.width/2,clientY:y})),y0=hb.y+hb.height/2;
ev('pointerdown',y0);await new Promise(r=>setTimeout(r,600));for(let k=1;k<=6;k++)ev('pointermove',y0+(y1-y0)*k/6);const li=h.closest('li'),m={lift:li.classList.contains('lifted'),slid:tr.style.translate};ev('pointerup',y1);return m}""", [c, a, t])
    m = idrag("車針", "3", "1"); ok(m["lift"] and m["slid"] not in ("", "0px", "0px 0px"), f"手指按住 ≡ 半秒浮起來、經過的列滑開 {m}"); g.wait_for_timeout(500)
    ok(names("車針") == ["丙", "甲", "乙"] and iorder() == [{"c": "車針", "ids": ["3", "1", "2"]}], f"拖到最上面，順序存進設定 {names('車針')} {iorder()}")
    ok(g.locator("#list ul[data-c='車針'] .drag").count() == 3 and "已調整「車針」的順序" in g.inner_text("#toast"), "排完還在排列中，提示已調整")
    g.focus("#list li[data-id='1'] .drag"); g.keyboard.press("ArrowUp"); g.wait_for_timeout(250)
    ok(names("車針") == ["甲", "丙", "乙"] and g.evaluate("document.activeElement.closest('li')?.dataset.id") == "1", f"電腦按上鍵移一格，游標留在同一個 ≡ {names('車針')}")
    g.keyboard.press("End"); g.wait_for_timeout(250); ok(names("車針") == ["丙", "乙", "甲"], f"按 End 移到最後 {names('車針')}")
    g.keyboard.press("Home"); g.wait_for_timeout(250); ok(names("車針") == ["甲", "丙", "乙"], f"按 Home 移到最前 {names('車針')}")
    act("sort-cat", "[data-c='車針']"); ok(g.locator("#list .drag").count() == 0 and names("車針") == ["甲", "丙", "乙"], "按「完成」收起 ≡，順序留著")
    g.fill("#q", "甲"); ok(g.locator("#list [data-act=sort-cat]").count() == 0, "搜尋時沒有「排列」"); g.fill("#q", "")
    act("sort-cat", "[data-c='車針']"); stb = g.locator("[aria-label=依狀態篩選] button").first; stb.click(); ok(g.locator("#list .drag, #list [data-act=sort-cat]").count() == 0, "篩狀態時收起排列"); g.locator("[aria-label=依狀態篩選] button").first.click()
    act("cat", "[data-v='車針']"); ok(g.locator("#list [data-act=sort-cat][data-c='車針']").count() == 1, "只看一個類別時照樣能排"); act("cat", "[data-v='']")
    g.evaluate(PUT, {"items": [item("5", "戊")]}); g.wait_for_timeout(200); ok(names("車針") == ["甲", "丙", "乙", "戊"], f"新品項排在那類最後 {names('車針')}")
    g.locator(".items li", has_text="乙").locator(".name").click(); act("edit-item"); g.select_option("#item-form [name=cat]", "設備"); g.click("#item-form button.main"); g.wait_for_timeout(300); shut()
    ok(names("車針") == ["甲", "丙", "戊"] and iorder() == [{"c": "車針", "ids": ["1", "3"]}], f"換類別的品項從舊類別的順序拿掉 {names('車針')} {iorder()}")
    go("settings"); act("cat-ren", "[data-c='車針']"); g.fill("#cat-ren [name=name]", "車針類"); g.click("#cat-ren button.main"); g.wait_for_timeout(300); go("stock")
    ok(names("車針類") == ["甲", "丙", "戊"] and iorder() == [{"c": "車針類", "ids": ["1", "3"]}], f"類別改名，排好的順序跟著 {names('車針類')} {iorder()}")
    g.click("#toast button >> text=復原"); g.wait_for_timeout(300); ok(names("車針") == ["甲", "丙", "戊"] and iorder() == [{"c": "車針", "ids": ["1", "3"]}], f"改名復原，順序也回來 {iorder()}")
    go("settings")
    with g.expect_download() as d: g.click("#view [data-act=export]")
    ox = OUT / "order.xlsx"; d.value.save_as(ox); ows = openpyxl.load_workbook(ox)["庫存總覽與耗材主檔"]; hd = [c.value for c in ows[1]]
    rows = [[r[2].value, r[hd.index("排序")].value] for r in ows.iter_rows(min_row=2)]
    ok(hd[10] == "排序" and rows[:3] == [["甲", 1], ["丙", 2], ["戊", None]], f"Excel 品項表照拖的順序，排過的寫「排序」{rows}")
    owb = openpyxl.load_workbook(ox); ows = owb["庫存總覽與耗材主檔"]
    for r in ows.iter_rows(min_row=2): r[10].value = {"戊": 1, "甲": 2, "丙": 3}.get(r[2].value, r[10].value)
    owb.save(OUT / "order2.xlsx"); t = imp(OUT / "order2.xlsx", False)
    ok("照「排序」欄排" in t and g.is_enabled("[data-act=import-go]"), "只改 Excel 的排序欄也能匯入，預覽寫出來"); act("import-go"); g.wait_for_timeout(300); go("stock")
    ok(names("車針") == ["戊", "甲", "丙"], f"匯入照「排序」欄排 {names('車針')}")
    g.click("#toast button >> text=復原"); wait_txt("已回到匯入前"); g.wait_for_timeout(200); ok(names("車針") == ["甲", "丙", "戊"], f"復原匯入，順序也回來 {names('車針')}")
    go("settings"); act("wipe"); act("wipe-go"); g.wait_for_timeout(200); ok(iorder() is None, "清除資料連排序一起清")
    imp(OUT / "order2.xlsx"); go("stock"); ok(names("車針") == ["戊", "甲", "丙"], f"清除後匯入有「排序」欄的檔，順序還原 {names('車針')}")
    g.evaluate("document.querySelector('#toast').innerHTML=''"); go("settings"); act("wipe"); act("wipe-go"); g.wait_for_timeout(200); imp(src); go("stock"); ok(iorder() is None, "原本的試算表沒有排序欄，照編號、不存順序")
    noover("品項排列"); shot("20-item-sort"); c13.close()
    # iOS 主畫面版首次匯出 NotAllowedError 降級
    ci = b.new_context(**dev, service_workers="block"); ci.route("**/js/firebase-config.js", lambda r: r.fulfill(content_type="text/javascript", body=b"window.FIREBASE_CONFIG=null;"))
    ci.add_init_script(STUB + ";Object.defineProperty(navigator,'standalone',{value:true});navigator.canShare=()=>true;shareErr='NotAllowedError';")
    g = ci.new_page(); g.set_default_timeout(6000); g.on("pageerror", lambda e: errs.append(str(e))); g.on("dialog", ask); g.goto(URL + "#settings"); wait_txt("匯出 Excel")
    g.click("#view [data-act=export]"); g.wait_for_selector("[data-act=export-share]"); ok("檔案已經準備好" in g.inner_text("#sheet"), "iOS 主畫面版分享被擋時跳出再點一次提示")
    g.evaluate("shareErr=''"); g.click("[data-act=export-share]"); wait_txt("已匯出")
    ok(g.evaluate("got.some(x=>x.files&&x.files.length===1)") and g.evaluate("import('./js/store.js').then(s=>!!s.state.meta.lastExport)"), "再點一次成功叫起分享檔案並記下匯出時間"); ci.close()
    # LINE 內建瀏覽器匯出 Excel 提醒
    cl = b.new_context(**dev, user_agent=IPHONE + "Mobile/15E148 Safari Line/15.9.0", service_workers="block", accept_downloads=True)
    cl.route("**/js/firebase-config.js", lambda r: r.fulfill(content_type="text/javascript", body=b"window.FIREBASE_CONFIG=null;"))
    g = cl.new_page(); g.set_default_timeout(6000); g.on("pageerror", lambda e: errs.append(str(e))); g.on("dialog", ask); g.goto(URL + "#settings"); wait_txt("匯出 Excel")
    g.click("#view [data-act=export]"); g.wait_for_selector("[data-act=export-force]"); ok("LINE 內建瀏覽器可能無法存檔" in g.inner_text("#sheet") and "用瀏覽器打開" in g.inner_text("#sheet"), "LINE 內建瀏覽器匯出前先提醒")
    g.click("[data-act=export-force]"); wait_txt("已嘗試下載"); ok(g.evaluate("import('./js/store.js').then(s=>!s.state.meta.lastExport)"), "強制下載後提醒可能沒存到，不更新上次匯出時間"); cl.close()
    # 首次打開 App 一直沒關掉時，之後收到新版也要出現 .newbar
    if KIND == "chromium":
        cf = fresh(); g.wait_for_function("!!navigator.serviceWorker.controller"); go("settings")
        SWAP["/sw.js"] = re.sub(r"const INFO = .*", 'const INFO = {"version": "9.8.7", "date": "2027-01-02", "time": "10:00"};', re.sub(r"const CACHE = .*", "const CACHE = 'dental-materials-app-first';", (ROOT / "sw.js").read_text())).encode()
        act("update"); g.wait_for_selector(".newbar >> text=有新版，點這裡更新", timeout=8000); ok(True, "首次打開沒關掉時，收到新版一樣會出現最上面的更新列"); SWAP.pop("/sw.js"); cf.close()
    ok(not errs, "沒有程式錯誤 " + "; ".join(errs[:3])); b.close()
print(f"\n全部通過，共 {n} 項")
