#!/usr/bin/env python3
"""瀏覽器實測。用法：python3 tests/e2e.py [截圖資料夾]（需要 playwright、openpyxl）"""
import functools, http.server, pathlib, re, sys, tempfile, threading
from playwright.sync_api import sync_playwright
import openpyxl
ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else pathlib.Path(tempfile.mkdtemp()); OUT.mkdir(exist_ok=True)
NOCFG = b"window.FIREBASE_CONFIG=null;"  # 這裡只測訪客模式，不連真的 Firebase；登入同步在 tests/firebase 用模擬器測
class H(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_GET(self):
        if self.path.split('?')[0].endswith('/js/firebase-config.js'):
            self.send_response(200); self.send_header('Content-Type', 'text/javascript'); self.send_header('Content-Length', str(len(NOCFG))); self.end_headers(); self.wfile.write(NOCFG); return
        super().do_GET()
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
    b = p.chromium.launch()
    cx = b.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, has_touch=True, is_mobile=True, locale="zh-TW", timezone_id="Asia/Taipei", accept_downloads=True)
    g = cx.new_page(); errs = []
    g.on("pageerror", lambda e: errs.append(str(e))); g.on("console", lambda m: m.type == "error" and errs.append(m.text))
    g.set_default_timeout(6000)
    shot = lambda k: g.screenshot(path=str(OUT / f"{k}.png"))
    go = lambda t: (g.click(f"#tabs a[href='#{t}']"), g.wait_for_timeout(120))
    act = lambda a, x="": g.click(f"[data-act='{a}']{x}")
    qty = lambda name: g.locator(".items li", has_text=name).locator(".qty b").inner_text()
    wait_txt = lambda t: g.wait_for_selector(f"text={t}")
    noover = lambda k: ok(g.evaluate("document.documentElement.scrollWidth<=innerWidth"), f"{k} 沒有橫向溢出")
    g.goto(URL); wait_txt("還沒有任何牙材"); shot("01-empty"); ok(True, "空白開始")

    # 記一筆：順便建立品項
    act("record"); g.fill("#pq", "Bur-FG271"); act("create"); ok(g.locator("#newitem [name=nunit]").count() == 0, "建立品項不用填單位"); g.fill("[name=nsafe]", "2"); act("create-ok")
    g.click("label:has(input[value=in])"); g.fill("[name=qty]", "3"); g.fill("[name=price]", "50"); g.fill("[name=vendor]", "中和"); g.fill("#rec [name=date]", "2026-12-16")
    ok("庫存 0 → 3" in g.inner_text("#after") and "NT$150" in g.inner_text("#after"), "即時顯示庫存與金額"); shot("02-record")
    g.click("#rec button.main"); wait_txt("已記：Bur-FG271 新增 3"); ok(qty("Bur-FG271") == "3", "新增後庫存 3")
    act("use1"); wait_txt("剩 2"); ok(qty("Bur-FG271") == "2", "用 1 後庫存 2"); g.click("#toast button >> text=復原"); g.wait_for_timeout(150); ok(qty("Bur-FG271") == "3", "復原後 3")
    g.locator(".items .name").first.click(); act("record", "[data-type=adjust]"); g.fill("[name=qty]", "1"); ok("3 → 1" in g.inner_text("#after"), "盤點預覽"); g.click("#rec button.main"); g.wait_for_timeout(200); ok(qty("Bur-FG271") == "1", "盤點後 1")
    # 盤點之後補記更早日期的紀錄：照日期算，不改變現在的庫存
    g.click("#fab"); g.click("#pick [data-act=pick]"); g.fill("#rec [name=date]", "2026-12-16"); ok("這天之後有盤點" in g.inner_text("#after"), "補記到盤點之前會提示"); g.click("#rec button.main"); g.wait_for_timeout(200); ok(qty("Bur-FG271") == "1", "盤點前補記的消耗不改變現在的庫存")
    go("log"); g.locator(".log button", has_text="盤點數到").first.click(); ok(g.inner_text("#qlab") == "實際數到" and g.input_value("#rec [name=qty]") == "1", "打開盤點顯示實際數到"); act("close"); go("stock")
    g.click("#fab"); g.click("#pick [data-act=pick]"); g.fill("[name=qty]", "5"); ok("變成負的" in g.inner_text("#after"), "超用會提醒"); g.fill("[name=qty]", "abc"); g.click("#rec button.main"); ok("大於 0" in g.inner_text("#rec .err"), "擋下亂填的數量"); act("close")

    # 匯入原表
    go("settings")
    def imp(f, go=True):
        with g.expect_file_chooser() as fc: g.click("#view [data-act=import]")
        fc.value.set_files(str(f)); g.wait_for_selector("[data-act=import-go]")
        t = g.inner_text("#sheet")
        if go: g.click("[data-act=import-go]"); g.wait_for_timeout(300)
        return t
    t = imp(src, False); shot("03-import"); ok("Bur-SF41" in t and "看不懂" in t, "匯入預覽：補建品項、列出看不懂的列"); act("import-go"); g.wait_for_timeout(300)
    go("stock"); ok((qty("Bur-FG330"), qty("Bur-FG245"), qty("Bur-SF41"), qty("下顎固位彈片")) == ("2", "3", "3", "0"), "漏填編號也算對庫存"); shot("04-stock"); g.screenshot(path=str(OUT/"04b-stock-full.png"), full_page=True); noover("庫存")
    ok("未到貨" in g.inner_text("#list"), "未到貨不算進庫存"); act("coming"); act("arrive"); g.wait_for_timeout(200); shot("05-item"); act("close"); ok(qty("下顎固位彈片") == "3", "到貨後加進庫存")
    go("settings"); t = imp(src, False); ok("沒有要匯入的內容" in t, "同一份檔案重複匯入不會重複"); act("close")

    # 膠牙
    go("teeth"); shot("06-teeth0"); act("tmode", "[data-v=in]")
    for k, c in ((36, 5), (46, 5), (16, 3), (11, 2), (21, 2)):
        for _ in range(c): g.click(f".t[data-n='{k}'] .n", force=True)
    g.fill("#cart [name=price]", "75"); g.fill("#cart [name=vendor]", "諾保科"); act("cart-less", "[data-n='O21']"); ok(g.input_value("#cart [name=price]") == "75", "點牙位不會清掉已填欄位"); shot("07-teeth-cart")
    g.click("#cart button.main"); wait_txt("新增 16 顆"); act("tmode", "[data-v=out]")
    for k in (36, 36, 36, 36, 46, 21): g.click(f".t[data-n='{k}'] .n", force=True)
    ok(g.locator("#cart [name=sale]").is_hidden(), "膠牙沒選賣出不顯示金額"); g.select_option("#cart [name=use]", "賣出"); ok(g.locator("#cart [name=sale]").is_visible(), "膠牙選賣出才出現金額"); g.fill("#cart [name=sale]", "300")
    g.click("#cart button.main"); wait_txt("消耗 6 顆")
    sales = g.evaluate("async()=>{const s=await import('./js/store.js'),m=await import('./js/model.js');return m.live(s.state.txs).filter(t=>t.sale!=null).map(t=>t.sale)}")
    ok(sales == [300], f"膠牙一起賣出，金額只記在第一顆 {sales}"); ok([g.text_content(f".t[data-n='{k}'] .n") for k in (36, 46, 16, 11, 21)] == ["1", "4", "3", "2", "0"], "每顆牙分開計數")
    act("tooth-safe"); g.fill("[name=safe]", "2"); g.click("#tsafe button.main"); g.wait_for_timeout(400); shot("08-teeth"); ok("3 個牙位要補" in g.inner_text(".mid"), "膠牙警戒線"); g.evaluate("scrollTo(0,0)"); shot("08-teeth"); noover("膠牙")
    g.screenshot(path=str(OUT/"08b-teeth-full.png"), full_page=True)
    g.click(".t[data-n='36'] .n", force=True); shot("09-tooth"); ok("左下第一大臼齒" in g.inner_text("#sheet"), "牙位名稱"); act("close")
    # 原廠 O、副廠 T：牙位冠代號、各自計數、各自的警戒線，同一次可以混著記
    tid = lambda k: g.text_content(f".t[data-n='{k}'] .id"); tn = lambda k: g.text_content(f".t[data-n='{k}'] .n")
    ok(tid(36) == "O36", "原廠牙位冠 O"); act("tmaker", "[data-v=T]"); ok(tid(36) == "T36" and tn(36) == "0", "切到副廠，牙位冠 T")
    act("tmode", "[data-v=in]"); g.click(".t[data-n='36'] .n", force=True); g.click(".t[data-n='36'] .n", force=True); act("tmaker", "[data-v=O]"); g.click(".t[data-n='11'] .n", force=True)
    ok("T36 × 2" in g.inner_text("#cart") and "O11 × 1" in g.inner_text("#cart"), "同一次兩廠混著記"); shot("09b-mixed-cart")
    g.fill("#cart [name=price]", ""); g.fill("#cart [name=vendor]", ""); g.click("#cart button.main"); wait_txt("新增 3 顆")
    ok((tn(36), tn(11)) == ("1", "3"), "原廠不受副廠影響"); act("tmaker", "[data-v=T]"); ok(tn(36) == "2" and "要補" not in g.inner_text(".mid"), "副廠分開計數，警戒線和原廠分開")
    act("tooth-safe"); g.fill("[name=safe]", "2"); g.click("#tsafe button.main"); g.wait_for_timeout(400); ok("1 個牙位要補" in g.inner_text(".mid"), "副廠自己的警戒線"); shot("09c-teeth-T"); noover("膠牙副廠")
    act("tmaker", "[data-v=O]"); ok("2 個牙位要補" in g.inner_text(".mid"), "原廠警戒線沒被改到")
    go("stock"); ok("O36" in g.inner_text("#view") and "T36" in g.inner_text("#view"), "首頁列出兩廠要補的牙位")
    g.click("#fab"); g.fill("#pq", "t36"); t = g.inner_text("#pick"); ok("膠牙 T36" in t and "O36" not in t, "搜尋 T36 只找副廠"); g.fill("#pq", "36"); t = g.inner_text("#pick"); ok("膠牙 O36" in t and "膠牙 T36" in t, "搜尋 36 兩廠都找到"); act("close")
    go("log"); shot("10-log"); noover("紀錄"); g.fill("#lq", "諾保科"); shot("10b-log"); ok(g.locator(".log li").count() == 5, "搜尋紀錄")
    g.fill("#lq", ""); g.locator(".log button", has_text="Bur-SF41").click(); g.fill("[name=qty]", "4"); g.click("#rec button.main"); g.wait_for_timeout(200); go("stock"); ok(qty("Bur-SF41") == "4", "修改紀錄會重算庫存")
    go("stats"); g.screenshot(path=str(OUT/"11-stats.png"), full_page=True); noover("統計"); spend = g.inner_text(".figs dd >> nth=0")
    ok(spend == "NT$" + f"{150+100+100+180+870+75*16:,}", f"花費總額正確 {spend}")
    t = g.inner_text(".figs"); ok("賣出收入" in t and "NT$300" in t and "NT$" + f"{150+100+100+180+870+75*16-300:,}" in t, "統計有賣出收入和淨花費")
    go("stock"); g.click("#fab"); g.fill("#pq", "Bur-FG330"); g.locator("#pick [data-act=pick]").first.click(); ok(g.locator("#rec [data-sale]").is_hidden(), "沒選賣出不顯示賣出金額")
    g.click("#rec label:has(input[value=賣出])"); g.fill("#rec [name=sale]", "200"); g.click("#rec button.main"); wait_txt("已記：Bur-FG330 消耗 1")
    go("log"); ok("賣 NT$200" in g.inner_text("#loglist"), "紀錄列表顯示賣出金額")
    go("stock"); act("new-item"); t = g.inner_text("#sheet"); ok("單位" not in t and "存放位置" not in t, "新增品項不用填單位、存放位置"); act("close")

    # 類別：設定裡統一管理，可排序、改名、刪除；品項表單用下拉選
    chips = lambda: g.eval_on_selector_all("[aria-label=依類別篩選] [data-act=cat]", "l=>l.slice(1).map(b=>b.textContent)")
    order = lambda: g.eval_on_selector_all("#catlist li", "l=>l.map(x=>x.dataset.c)")
    catof = lambda name: g.evaluate("async n=>{const s=await import('./js/store.js'),m=await import('./js/model.js');return m.live(s.state.items).find(i=>i.name===n)?.cat}", name)
    go("stock"); ok(chips() == ["車針", "牙模耗材", "設備"], f"篩選標籤只列有品項的類別 {chips()}"); act("cat-edit"); g.wait_for_timeout(200)
    ok(g.evaluate("location.hash") == "#settings" and order() == ["車針", "牙模耗材", "充填耗材", "器械", "設備", "其他"], f"「編輯」開到設定的類別，第一次是內建 6 個 {order()}")
    ok(g.locator("#catlist li[data-c='其他'] [data-act=cat-del]").count() == 0, "「其他」不能刪")
    act("cat-move", "[data-c='設備'][data-d='-1']"); g.wait_for_timeout(150); ok(order()[3:5] == ["設備", "器械"], f"按箭頭往上 {order()}")
    hb = g.locator("#catlist li[data-c='牙模耗材'] .drag").bounding_box(); tb = g.locator("#catlist li[data-c='車針']").bounding_box()
    g.mouse.move(hb["x"] + hb["width"] / 2, hb["y"] + hb["height"] / 2); g.mouse.down(); g.mouse.move(hb["x"] + hb["width"] / 2, tb["y"] + 4, steps=8); g.mouse.up(); g.wait_for_timeout(250)
    ok(order()[:2] == ["牙模耗材", "車針"], f"拖拉 ≡ 排序 {order()}"); shot("16-cats"); noover("設定類別")
    go("stock"); ok(chips() == ["牙模耗材", "車針", "設備"], f"庫存分頁照新順序 {chips()}"); ok(g.locator("#list .cat h3").first.inner_text() == "牙模耗材", "分組也照新順序"); go("settings")
    g.fill("#cat-add [name=name]", "車針"); g.click("#cat-add button"); ok("已經有「車針」" in g.inner_text("#cat-add .err"), "新增類別擋同名")
    g.fill("#cat-add [name=name]", "印模材"); g.click("#cat-add button"); g.wait_for_timeout(150); ok(order()[-1] == "印模材", "新增類別加到最後")
    act("cat-ren", "[data-c='牙模耗材']"); g.fill("#cat-ren [name=name]", "牙模"); g.click("#cat-ren button.main"); g.wait_for_timeout(200)
    ok(order()[0] == "牙模" and catof("上顎固位彈片 (OK)") == "牙模", "改名時底下品項一起改")
    act("cat-del", "[data-c='印模材']"); g.wait_for_timeout(150); ok("印模材" not in order(), "沒有品項的類別直接刪")
    act("cat-del", "[data-c='牙模']"); ok(g.input_value("#cat-to") == "其他", "有品項的類別刪除時預選搬到「其他」"); act("cat-del-go"); g.wait_for_timeout(200)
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
    g.fill("[name=price]", "80"); g.fill("[name=fee]", "30"); g.fill("#rec [name=date]", "2026-12-21")
    t = g.inner_text("#after"); ok("膠牙 3 顆" in t and "NT$270" in t, f"膠牙預覽顆數與金額 {t}"); shot("15-rec-teeth"); noover("記一筆膠牙")
    g.click("#rec button.main"); wait_txt("已記：膠牙新增 3 顆")
    fees = g.evaluate("""async()=>{const s=await import('./js/store.js'),m=await import('./js/model.js');return m.live(s.state.txs).filter(t=>t.date==='2026-12-21').map(t=>t.fee??null)}""")
    ok(sorted(fees, key=lambda v: v is None) == [30, None], f"雜費只記在第一顆 {fees}")
    g.click("#fab"); act("rt-open"); act("rt-tooth", "[data-n='47']"); act("rt-tooth", "[data-n='47']"); act("rt-tooth", "[data-n='47']"); ok("變成負的" in g.inner_text("#after"), "記一筆消耗膠牙超用會提醒")
    act("rt-less", "[data-k='O47']"); g.click("#rec button.main"); wait_txt("已記：膠牙消耗 2 顆")
    g.click("#fab"); g.click("label:has(input[value=adjust])"); act("rt-open"); act("rt-tooth", "[data-n='47']"); ok("膠牙 O47" in g.inner_text("#pick") and g.locator("#qbox").is_visible(), "盤點膠牙一次選一顆"); act("close")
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
    g.evaluate("navigator.serviceWorker.ready"); g.wait_for_timeout(800); cx.set_offline(True); srv_off = True; g.reload(); g.wait_for_selector(".items li"); ok(snap() == before, "離線重新整理資料還在")
    go("settings")
    with g.expect_download() as d: g.click("#view [data-act=export]")
    d.value.save_as(OUT/"off.xlsx"); ok(True, "離線也能匯出"); cx.set_offline(False)
    ms = []; g.evaluate("location.hash='stock'"); g.click("#fab"); g.click("#rec [data-act=save-next]"); ok("先選一個品項" in g.inner_text("#rec .err"), "沒選品項會提示"); act("close")
    act("theme", "[data-v=dark]") if g.locator("[data-act=theme]").count() else (go("settings"), act("theme", "[data-v=dark]")); go("teeth"); shot("13-dark-teeth"); go("stock"); shot("14-dark-stock")
    g.evaluate("localStorage.removeItem('dm-theme');delete document.documentElement.dataset.theme"); g.set_viewport_size({"width": 1280, "height": 860})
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
    ok(not errs, "沒有程式錯誤 " + "; ".join(errs[:3])); b.close()
print(f"\n全部通過，共 {n} 項")
