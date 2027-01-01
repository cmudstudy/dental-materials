import * as M from './model.js';
import * as Store from './store.js';
import * as Cloud from './cloud.js';
import { archSVG } from './arch.js';
import { buildWorkbook, parseWorkbook, planImport } from './excel.js';

const { state, put, setMeta, replaceAll, onChange } = Store;
const APP_VERSION = '1.13.0', APP_DATE = '2027-01-02', APP_TIME = '04:08'; // 上架的日期和時間（台灣時間），跑 tools/build_sw.py 會自動填。時間分開放：1.8.0 的頁面問新版時只看得懂年-月-日
const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = n => 'NT$' + M.round(n).toLocaleString('en-US');
const nf = n => M.round(n).toLocaleString('en-US');
const WD = '日一二三四五六';
const dayLabel = s => { const [y, m, d] = s.split('-').map(Number); const w = WD[new Date(y, m - 1, d).getDay()]; return `${y === new Date().getFullYear() ? '' : y + '/'}${m}/${d}（${w}）`; };
const verText = (v = { version: APP_VERSION, date: APP_DATE, time: APP_TIME }) => `${v.version}（${v.date.split('-').map(Number).join('/')}${v.time ? ' ' + v.time : ''} 上架）`;
const newText = v => '新版本' + (v.version ? ' ' + verText(v) : ''); // 問不到是第幾版就不寫
const sheet = $('#sheet'), view = $('#view');

/* ---------- 衍生資料 ---------- */
let D;
function derive() {
  const items = M.live(state.items).map(i => M.isTooth(i) ? { ...i, maker: M.makerOf(i), name: '膠牙 ' + M.toothLabel(i) } : i), txs = M.live(state.txs), sm = M.stockMap(items, txs);
  const byId = new Map(items.map(i => [i.id, i]));
  const stock = id => sm.get(id) || { stock: 0, coming: 0, used: 0, sold: 0 };
  const status = i => M.statusOf(i, stock(i.id).stock);
  const goods = items.filter(i => !M.isTooth(i)).sort((a, b) => String(a.code).localeCompare(String(b.code), 'en', { numeric: true }));
  D = { items, txs, byId, stock, status, goods, teeth: items.filter(M.isTooth), needs: i => M.needsBuy(i, stock(i.id).stock) };
}
// 類別：allCats＝設定裡排好的整份清單；cats＝有品項的那些（庫存分頁的標籤和分組用）
const catOf = i => i.cat || M.OTHER;
const allCats = () => M.catList(Store.pref('cats'), D.goods);
const cats = () => { const used = new Set(D.goods.map(catOf)); return allCats().filter(c => used.has(c)); };
const saveCats = l => Store.setPref('cats', l);
// 類別裡品項的順序（v1.13.0）：拖過的類別才存，存在設定的 order，跟類別順序同一筆
const itemOrder = () => Store.pref('order') || [];
const sorted = l => M.byCat(l, allCats(), itemOrder());
const catSelect = (name, v) => { const l = allCats(); if (!l.includes(v)) v = M.OTHER; return `<select name="${name}" data-cat aria-label="類別">${l.map(c => `<option value="${esc(c)}"${c === v ? ' selected' : ''}>${esc(c)}</option>`).join('')}<option value="__new">＋新增類別…</option></select><input name="${name}-new" class="newcat" placeholder="新類別的名稱" maxlength="20" autocomplete="off" aria-label="新類別的名稱" hidden>`; };
// 類別名稱檢查：空白、膠牙、跟別的類別撞名
function catErr(v, self) {
  if (!v) return '要填類別名稱。';
  if (M.normName(v) === M.normName(M.TOOTH_CAT)) return '「膠牙」是固定的分頁，換個名稱。';
  const same = allCats().find(c => c !== self && M.normName(c) === M.normName(v));
  return same ? `已經有「${same}」了。` : '';
}
// 讀下拉選單；選「＋新增類別」時讀旁邊的輸入框，已經有同名的就直接用那個
function readCat(box, name) {
  const s = $(`[name="${name}"]`, box); if (s.value !== '__new') return { cat: s.value || M.OTHER };
  const v = $(`[name="${name}-new"]`, box).value.trim().replace(/\s+/g, ' '), same = allCats().find(c => M.normName(c) === M.normName(v));
  if (same) return { cat: same };
  const err = catErr(v); return err ? { err } : { cat: v, add: true };
}
const addCat = c => saveCats([...allCats(), c]);
const vendors = () => [...new Set(D.txs.filter(t => t.vendor).sort(M.sortTx).map(t => t.vendor))].slice(0, 20);
const tooth = (n, m = ui.maker) => D.byId.get(M.toothId(n, m)) || M.makeTooth(n, m);
const getItem = id => D.byId.get(id) || M.toothFromId(id);
const tName = i => M.isTooth(i) ? `膠牙 ${M.toothLabel(i)} ${M.toothName(i.tooth)}` : i.name;
const tTitle = i => `${M.MAKERS[M.makerOf(i)]} ${M.toothLabel(i)} ${M.toothName(i.tooth)}`;
const newTooth = i => ({ ...i, safe: i.safe ?? Store.pref(M.safeKey(M.makerOf(i))) }); // 第一次記到的牙位才套用該廠的警戒線
const sumOf = cart => [...cart.values()].reduce((a, b) => a + b, 0);
// 點的牙位有哪幾廠（還沒點就用現在看的那廠）；同一廠上次買的單價；和某筆一起記的那幾顆
const makersOf = (cart, m) => { const l = Object.keys(M.MAKERS).filter(k => [...cart.keys()].some(x => x[0] === k)); return l.length ? l : [m]; };
const lastPrice = ok => D.txs.filter(t => t.type === 'in' && t.price != null && ok(t)).sort(M.sortTx)[0]?.price ?? '';
const lastToothPrice = m => lastPrice(t => D.byId.get(t.itemId)?.maker === m);
const batchOf = id => { const t = D.txs.find(x => x.id === id); return t ? D.txs.filter(x => x === t || M.sameBatch(x, t)).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0)) : []; };

/* ---------- 分頁 ---------- */
const TABS = [
  ['stock', '庫存', '<path d="M4 8l8-4 8 4v8l-8 4-8-4z"/><path d="M4 8l8 4 8-4M12 12v8"/>'],
  ['teeth', '膠牙', '<path d="M12 6.500C10 4 5.500 4 5 8.500c-.4 3.500 1.500 5 2 8.500.3 2 .8 3.500 2 3.500 1.600 0 1.200-5 3-5s1.400 5 3 5c1.200 0 1.700-1.500 2-3.500.5-3.500 2.400-5 2-8.500C18.500 4 14 4 12 6.500z"/>'],
  ['log', '紀錄', '<path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"/>'],
  ['stats', '統計', '<path d="M5 20v-7M12 20V5M19 20v-11"/>'],
  ['settings', '設定', '<path d="M4 7h9M19 7h1M4 17h1M11 17h9"/><circle cx="16" cy="7" r="2.500"/><circle cx="8" cy="17" r="2.500"/>'],
];
const ui = { sortCat: null, q: '', cat: '', st: '', mode: 'view', last: 'in', cart: new Map(), cf: {}, logType: '', logQ: '', logLimit: 80, period: '6', sel: null, maker: 'O', newVer: false };
const tab = () => { const h = location.hash.slice(1); return TABS.some(t => t[0] === h) ? h : 'stock'; };
let lastTab, stale = false;
function render() {
  stale = false;
  document.body.classList.toggle('gated', !!gate);
  if (gate) { view.innerHTML = vGate(); lastTab = 'gate'; return; }
  derive();
  const t = tab();
  $('#tabs').innerHTML = TABS.map(([k, n, p]) => `<a href="#${k}"${k === t ? ' aria-current="page"' : ''}><svg viewBox="0 0 24 24" aria-hidden="true">${p}</svg>${n}${k !== 'settings' ? '' : acct && Cloud.status().err ? '<i class="dot bad" aria-label="同步有問題"></i>' : ui.newVer ? '<i class="dot new" aria-label="有新版本"></i>' : ''}</a>`).join('');
  view.innerHTML = (ui.newVer ? '<button class="newbar" data-act="reload">有新版，點這裡更新</button>' : '') + { stock: vStock, teeth: vTeeth, log: vLog, stats: vStats, settings: vSettings }[t]();
  $('#fab').hidden = t === 'teeth' || t === 'settings';
  if (t !== 'stock') ui.sortCat = null;
  if (lastTab !== t) { scrollTo(0, 0); lastTab = t; }
  if (ui.toCats && t === 'settings') { ui.toCats = false; $('#cats').scrollIntoView(); }
  if ($('#cart')) syncCart();
  kb();
}
// 同步進來的更新（別台改的、剛連上雲端）：正在打字或拖拉就先不重畫，免得游標跳掉、打到一半的字不見，離開欄位再補畫
const typing = () => !!drag || !!press || !!document.activeElement?.matches?.('#view :is(input, select, textarea, .drag)');
function softRender() { if (gate) return; if (typing()) { stale = true; return; } keepCart(); render(); }
// 手機打字時讓位（樣式在 app.css 的 .kb）：分頁列收起來、儲存鍵回到表單最後面，鍵盤彈出來才不會蓋住正在填的欄位。
// 離開欄位晚一點才恢復，按「儲存」時按鍵才不會在手指底下跑掉；鍵盤收起來（畫面變回原本高度）也恢復。
// 只看會叫出鍵盤的文字欄位，選日期和下拉選單不算；沒有觸控的電腦也不用。
const touch = matchMedia('(pointer:coarse)').matches || 'ontouchstart' in window;
const inText = () => touch && !!document.activeElement?.matches?.('input:not([type=radio]):not([type=checkbox]):not([type=file]):not([type=date]), textarea');
const kb = () => { if (!inText()) document.body.classList.remove('kb'); }; // 已經不在打字就恢復
document.addEventListener('focusin', () => { if (inText()) document.body.classList.add('kb'); });
document.addEventListener('focusout', () => setTimeout(() => { kb(); if (stale) softRender(); }, 300));
let tall = window.visualViewport?.height || 0;
window.visualViewport?.addEventListener('resize', () => { const h = visualViewport.height; tall = Math.max(tall, h); document.body.classList.toggle('kb', inText() && h < tall - 80); });

/* ---------- 庫存 ---------- */
const badge = s => `<span class="st ${s}">${M.STATUS_LABEL[s]}</span>`;
function gauge(i, s) {
  const n = D.stock(i.id).stock, safe = Number(i.safe) || 0, max = Math.max(safe * 2, n, 1);
  return `<div class="gauge ${s}" aria-hidden="true"><i style="width:${Math.max(0, Math.min(100, n / max * 100))}%"></i>${safe ? `<u style="left:${safe / max * 100}%"></u>` : ''}</div>`;
}
const subOf = i => [i.brand, i.spec].filter(Boolean).map(esc).join('，');
function itemRow(i, sorting) {
  const s = D.status(i), { stock, coming } = D.stock(i.id), sub = subOf(i);
  return `<li data-id="${esc(i.id)}"><button class="name" data-act="item" data-id="${esc(i.id)}">${esc(i.name)}${sub ? `<span class="sub">${sub}</span>` : ''}</button>
<div class="qty ${s}"><b>${nf(stock)}</b></div>
<div class="meter">${badge(s)}${gauge(i, s)}${coming ? `<span class="small muted">還有 ${nf(coming)} 未到貨</span>` : ''}</div>
<div class="acts">${sorting ? `<span class="drag" role="button" tabindex="0" aria-label="調整「${esc(i.name)}」的順序，按上下鍵移動" title="拖拉排序，或按上下鍵">≡</span>` : `<button class="btn sm" data-act="use1" data-id="${esc(i.id)}" aria-label="${esc(i.name)} 消耗 1">用 1</button><button class="btn sm" data-act="record" data-type="in" data-id="${esc(i.id)}" aria-label="${esc(i.name)} 新增">新增</button>`}</div></li>`;
}
function vStock() {
  if (acct && !D.goods.length && !D.teeth.length && !Cloud.status().ready && Cloud.status().online) return '<div class="top"><h1>庫存</h1></div><p class="muted">正在從雲端讀取…</p>';
  if (!D.goods.length && !D.teeth.length) return `<div class="top"><h1>庫存</h1></div>
<div class="panel empty"><h2>還沒有任何牙材</h2><p>記第一筆時可以直接打品名建立品項；已經有 Excel 或原本的試算表，也可以整份匯入。</p>
<div class="row"><button class="btn main" data-act="new-item">新增品項</button><button class="btn" data-act="import">匯入 Excel</button></div></div>`;
  const KS = ['neg', 'out', 'low', 'ok', 'idle'], n = Object.fromEntries(KS.map(k => [k, 0])); D.goods.forEach(i => n[D.status(i)]++);
  const on = i => D.stock(i.id).coming > 0; // 已經訂了、還沒到
  const need = D.goods.filter(D.needs).sort((a, b) => on(a) - on(b) || D.stock(a.id).stock - D.stock(b.id).stock || (b.safe - a.safe));
  const at = i => (i.maker === 'T' ? 100 : 0) + M.TEETH.indexOf(i.tooth), tn = D.teeth.filter(D.needs).sort((a, b) => at(a) - at(b)), to = tn.filter(on).length, coming = D.items.filter(on).length;
  return `<div class="top"><h1>庫存</h1><button class="link" data-act="new-item">新增品項</button></div>${backupHint()}
${D.goods.length || coming ? `<div class="panel pad">${D.goods.length ? `<div class="dist" aria-hidden="true">${KS.map(k => n[k] ? `<i class="${k}" style="flex:${n[k]}"></i>` : '').join('')}</div>
<div class="chips" role="group" aria-label="依狀態篩選">${KS.map(k => (k === 'idle' || k === 'neg') && !n[k] ? '' : `<button data-act="st" data-v="${k}" aria-pressed="${ui.st === k}">${badge(k)}<b>${n[k]}</b></button>`).join('')}</div>` : ''}
${coming ? `<p class="small coming"><button class="link" data-act="coming">${coming} 項還沒到貨</button></p>` : ''}</div>` : ''}
${need.length || tn.length ? `<section><div class="hd"><h2>要補貨</h2><button class="link" data-act="buy-list">補貨清單</button></div><ul class="panel need">${need.slice(0, 5).map(i => { const s = D.stock(i.id); return `<li><button class="name" style="text-align:left;font-weight:600" data-act="item" data-id="${esc(i.id)}">${esc(i.name)}${s.coming ? ` <span class="tag">已訂 ${nf(s.coming)}</span>` : ''}</button><span class="small">剩 <b class="${s.stock <= 0 ? 'neg' : ''}">${nf(s.stock)}</b>，警戒線 ${nf(i.safe)}</span><button class="btn sm" data-act="record" data-type="in" data-id="${esc(i.id)}" aria-label="${esc(i.name)} 新增">新增</button></li>`; }).join('')}${need.length > 5 ? `<li><button class="link" style="text-align:left" data-act="need-all">看全部 ${need.length} 項</button></li>` : ''}${tn.length ? `<li class="tl"><span><a class="link" href="#teeth">膠牙 ${tn.length} 個牙位</a>${to ? ` <span class="tag">${to} 個已訂</span>` : ''}</span><span class="small">${tn.slice(0, 8).map(M.toothLabel).join('、')}${tn.length > 8 ? '…' : ''}</span></li>` : ''}</ul></section>` : ''}
<section id="all"><h2 style="margin-bottom:8px">全部品項</h2><input type="search" id="q" placeholder="找品名、品牌、規格" aria-label="搜尋品項" value="${esc(ui.q)}">
<div class="chips scroll" style="margin-top:10px" role="group" aria-label="依類別篩選"><button data-act="cat" data-v="" aria-pressed="${!ui.cat}">全部</button>${cats().map(c => `<button data-act="cat" data-v="${esc(c)}" aria-pressed="${ui.cat === c}">${esc(c)}</button>`).join('')}<button data-act="cat-edit" class="edit">編輯</button></div>
<div id="list">${stockList()}</div></section>`;
}
const hit = (i, q) => !q || M.normName([i.code, i.name, i.brand, i.spec, i.note, i.cat].join(' ')).includes(M.normName(q));
function stockList() {
  const l = D.goods.filter(i => (!ui.cat || catOf(i) === ui.cat) && (!ui.st || (ui.st === 'need' ? D.needs(i) : D.status(i) === ui.st)) && hit(i, ui.q));
  if (!l.length) return `<p class="muted" style="padding:22px 2px">${D.goods.length ? '沒有符合的品項。<button class="link" data-act="clear-f">清除篩選</button>' : '還沒有品項。'}</p>`;
  const only = ui.st ? `<p class="only"><span>只看${ui.st === 'need' ? '要補的' : `「${M.STATUS_LABEL[ui.st]}」`}，${l.length} 項</span><button class="link" data-act="st" data-v="${ui.st}">看全部</button></p>` : '';
  // 「排列」：有篩狀態或搜尋時只看得到一部分，不給排；排列中那類每列換成 ≡，一次只排一類
  const part = !!(ui.st || ui.q.trim()); if (part || !l.some(i => catOf(i) === ui.sortCat)) ui.sortCat = null;
  return only + cats().filter(c => l.some(i => catOf(i) === c)).map(c => { const x = sorted(l.filter(i => catOf(i) === c)), on = ui.sortCat === c;
    return `<div class="cat"><h3 style="font-size:1rem">${esc(c)}</h3><span class="small muted">${x.length} 項</span>${!part && x.length > 1 ? `<button class="link sortbtn${on ? ' on' : ''}" data-act="sort-cat" data-c="${esc(c)}" aria-pressed="${on}">${on ? '完成' : '排列'}</button>` : ''}</div>${on ? '<p class="small muted sorthint">按住右邊的 ≡ 一下再拖，調整這一類的順序，好了按「完成」。</p>' : ''}<ul class="panel items${on ? ' sortable' : ''}" data-c="${esc(c)}">${x.map(i => itemRow(i, on)).join('')}</ul>`; }).join('');
}
function backupHint() {
  const last = state.meta.lastExport, first = Math.min(...D.txs.map(t => t.createdAt || Date.now()), Date.now());
  if (acct || D.txs.length < 5 || Date.now() - (last || first) < 30 * 864e5 || sessionStorage.hint) return '';
  return `<div class="after warn" style="margin-bottom:14px">超過 30 天沒有匯出備份了。資料只存在這台裝置，建議匯出一份 Excel。 <button class="link" data-act="export">匯出</button>　<button class="link" data-act="hide-hint">先不用</button></div>`;
}

/* ---------- 膠牙 ---------- */
function vTeeth() {
  const m = ui.maker, sum = k => M.TEETH.reduce((a, n) => a + D.stock(M.toothId(n, k)).stock, 0);
  const list = M.TEETH.map(n => tooth(n)), total = sum(m), other = m === 'O' ? 'T' : 'O';
  const needOf = k => M.TEETH.map(n => tooth(n, k)).filter(i => D.byId.has(i.id) && D.needs(i));
  const need = needOf(m), rec = ui.mode !== 'view', pend = sumOf(ui.cart);
  const shown = list.filter(i => D.byId.has(i.id) && (Object.values(D.stock(i.id)).some(Boolean) || i.safe != null));
  return `<div class="top"><h1>膠牙</h1><button class="link" data-act="tooth-safe">設定警戒線</button></div>
<div class="seg maker" role="group" aria-label="廠別" style="max-width:420px;margin-bottom:10px">${Object.entries(M.MAKERS).map(([k, n]) => `<button class="mk-${k}" data-act="tmaker" data-v="${k}" aria-pressed="${m === k}">${n} ${k}${needOf(k).length ? `<i class="dot" aria-label="${n}有牙位要補"></i>` : ''}</button>`).join('')}</div>
<div class="seg" role="group" aria-label="模式" style="max-width:420px;margin-bottom:16px">${[['view', '看庫存'], ['out', '記消耗'], ['in', '記新增']].map(([k, n]) => `<button data-act="tmode" data-v="${k}" aria-pressed="${ui.mode === k}">${n}</button>`).join('')}</div>
${!rec && pend ? `<p class="after" style="margin-bottom:14px">剛剛點的 ${pend} 顆還沒存。<button class="link" data-act="tmode" data-v="${ui.last}">繼續記</button>　<button class="link" data-act="cart-clear">清掉</button></p>` : ''}
<div class="teethgrid"><div><div class="arch mk-${m}">${archSVG(n => { const i = tooth(n); return { stock: D.stock(i.id).stock, status: D.status(i), pending: ui.cart.get(m + n) }; }, ui.sel, m)}
<div class="mid">${rec ? `<span class="muted small">點牙位，點一下加 1</span><b>${pend}</b><span class="muted small">這次要${ui.mode === 'in' ? '新增' : '消耗'}的顆數</span>` : `<span class="muted small">${M.MAKERS[m]} ${m} 庫存共</span><b>${nf(total)}</b><span class="muted small">顆，${M.MAKERS[other]} ${other} 有 ${nf(sum(other))} 顆</span>${need.length ? `<span class="st ${need.some(i => D.stock(i.id).stock <= 0) ? 'out' : 'low'}" style="margin-top:4px">${need.length} 個牙位要補</span>` : ''}`}</div>
<span class="side" style="left:0">右</span><span class="side" style="right:0">左</span></div></div>
<div>${rec ? cartForm() : `<h2 style="margin-bottom:8px">${M.MAKERS[m]}各牙位</h2>${shown.length ? `<div class="panel" style="overflow-x:auto"><table><tr><th>牙位</th><th class="r">庫存</th><th class="r">已用</th><th class="r">警戒線</th><th>狀態</th></tr>${shown.map(i => { const s = D.stock(i.id); return `<tr><td><button class="link" data-act="tooth" data-n="${i.tooth}">${M.toothLabel(i)}</button> <span class="small muted tn">${M.toothName(i.tooth)}</span></td><td class="r"><b>${nf(s.stock)}</b>${s.coming ? `<br><span class="small muted">未到 ${nf(s.coming)}</span>` : ''}</td><td class="r">${nf(s.used)}${s.sold ? `<br><span class="small muted">賣 ${nf(s.sold)}</span>` : ''}</td><td class="r">${i.safe ?? '無'}</td><td>${badge(D.status(i))}</td></tr>`; }).join('')}</table></div>` : `<div class="panel empty"><h2>還沒有${M.MAKERS[m]}膠牙紀錄</h2><p>買了膠牙就按「記新增」，在圖上點牙位，一次可以記好幾顆。上面可以切換原廠 O、副廠 T，同一次可以兩廠混著記。</p><div class="row"><button class="btn main" data-act="tmode" data-v="in">記新增</button></div></div>`}`}</div></div>`;
}
const cartChips = (cart, act, key) => [...cart].map(([k, v]) => `<button type="button" class="mk-${k[0]}" data-act="${act}" data-${key}="${k}" aria-label="${k} 減 1 顆">${k} × ${v} <span aria-hidden="true">−</span></button>`).join('');
function cartForm() {
  const buy = ui.mode === 'in', n = sumOf(ui.cart), c = ui.cf, day = c.date ?? M.today(), arr = c.arrived ?? '已到貨', ms = makersOf(ui.cart, ui.maker);
  const v = (k, d = '') => `value="${esc(c[k] ?? d)}"${c[k] == null ? ' data-auto="1"' : ''}`, opt = (a, s) => a.map(o => `<option${o === s ? ' selected' : ''}>${o}</option>`).join('');
  const date = `<label class="f"><span>日期</span><input type="date" name="date" required ${v('date', day)}></label>`;
  return `<form id="cart" class="panel pad cart"><div class="chips">${ui.cart.size ? cartChips(ui.cart, 'cart-less', 'n') : `<span class="muted">先在圖上點要記${buy ? '新增' : '消耗'}的牙位。</span>`}</div>
<div class="grid2">${buy
    ? `${ms.map(m => `<label class="f"><span>${ms.length > 1 ? `${M.MAKERS[m]} ${m} 單價` : '單價'}</span><input name="price${m}" inputmode="decimal" ${v('price' + m, lastToothPrice(m))} placeholder="可不填" autocomplete="off"></label>`).join('')}<label class="f"><span>雜費（整筆）</span><input name="fee" inputmode="decimal" ${v('fee')} placeholder="0" autocomplete="off"></label><label class="f"><span>購買通路</span><input name="vendor" list="vendors" ${v('vendor')} autocomplete="off"></label>${date}<label class="f"><span>到貨</span><select name="arrived">${opt(M.ARRIVED, arr)}</select></label><label class="f" data-arr${arr === '已到貨' ? '' : ' hidden'}><span>到貨日</span><input type="date" name="arrivedOn" ${v('arrivedOn', day)}></label><label class="f"><span>付款</span><select name="paid">${opt(M.PAID, c.paid ?? '已付款')}</select></label>`
    : `${date}<label class="f"><span>用途</span><select name="use"><option value="">不填</option>${opt(M.USES, c.use)}</select></label><label class="f" data-sale${c.use === M.SALE ? '' : ' hidden'}><span>賣出金額（整筆，可不填）</span><input name="sale" inputmode="decimal" ${v('sale')} autocomplete="off"></label>`}</div>
<label class="f"><span>說明（可不填）</span><input name="note" ${v('note')} autocomplete="off"></label>${vendorList()}
<div class="savebar"><p class="err" hidden></p><div class="after" id="cnote" hidden></div><div class="row"><button type="button" class="btn" data-act="cart-clear">取消</button><button type="button" class="btn more" data-act="cart-more">${buy ? '填單價、日期' : '填用途、日期'}</button><button class="btn main grow" ${n ? '' : 'disabled'}>${n ? `儲存 ${n} 顆` : '先點牙位'}</button></div></div></form>`;
}
const vendorList = () => `<datalist id="vendors">${vendors().map(v => `<option value="${esc(v)}">`).join('')}</datalist>`;
// 每點一顆就會重畫表單，先把填到一半的記著。自動帶的（今天、上次單價）沒動過就不記，隔天再記才不會停在舊日期
function keepCart() { const f = $('#cart'); if (f) for (const e of f.elements) if (e.name && !(e.dataset.auto && e.value === e.defaultValue)) ui.cf[e.name] = e.value; }
const clearCart = () => { ui.cart.clear(); ui.cf = {}; ui.mode = 'view'; };
function syncCart() { const f = $('#cart'); syncArr(f); $('[data-sale]', f)?.toggleAttribute('hidden', f.elements.use.value !== M.SALE); syncTeeth(f, ui.mode, ui.cart, $('#cnote')); }

/* ---------- 紀錄 ---------- */
const signed = t => t.type === 'in' ? '+' + nf(t.qty) : t.type === 'out' ? '−' + nf(t.qty) : M.isCount(t) ? '＝' + nf(t.count) : (t.qty < 0 ? '−' : '+') + nf(Math.abs(t.qty));
const shortDay = s => { const [, m, d] = s.split('-').map(Number); return `${m}/${d}`; };
function txRow(t, withName = true) {
  const i = D.byId.get(t.itemId); if (!i) return '';
  const wait = t.type === 'in' && (t.arrived || '已到貨') !== '已到貨';
  const bits = [withName ? '' : dayLabel(t.date), M.isCount(t) ? '盤點數到' : M.TX_LABEL[t.type], t.use, t.vendor, t.type === 'in' && t.price != null ? money(M.txTotal(t)) : '', t.type === 'out' && t.sale != null ? '賣 ' + money(t.sale) : '', t.type === 'in' && t.arrivedOn && t.arrivedOn !== t.date ? shortDay(t.arrivedOn) + ' 到貨' : '', t.note].filter(Boolean).map(esc).join('，');
  return `<li><button data-act="edit-tx" data-id="${esc(t.id)}"><span>${withName ? `<b>${esc(i.name)}</b><br>` : ''}<span class="d">${bits}</span> ${wait ? `<span class="tag">${esc(t.arrived)}</span>` : ''} ${t.paid === '未付款' ? '<span class="tag">未付款</span>' : ''}</span><span class="q">${signed(t)}</span></button></li>`;
}
// 一次記的好幾顆膠牙收成一列，按下去改整批
function groupRow(g) {
  if (g.length < 2) return txRow(g[0]);
  const t = g[0], sum = fn => M.round(g.reduce((a, x) => a + (Number(fn(x)) || 0), 0)), names = g.map(x => `${M.toothLabel(D.byId.get(x.itemId))} × ${nf(x.qty)}`), sale = sum(x => x.sale), n = sum(x => x.qty);
  const bits = [M.TX_LABEL[t.type], t.use, t.vendor, t.type === 'in' && g.some(x => x.price != null) ? money(sum(M.txTotal)) : '', sale ? '賣 ' + money(sale) : '', t.type === 'in' && t.arrivedOn && t.arrivedOn !== t.date ? shortDay(t.arrivedOn) + ' 到貨' : '', t.note].filter(Boolean).map(esc).join('，');
  return `<li><button data-act="edit-batch" data-id="${esc(t.id)}"><span><b>膠牙 ${names.slice(0, 8).join('、')}${names.length > 8 ? ` 等 ${names.length} 個牙位` : ''}</b><br><span class="d">${bits}</span> ${M.arrivedIn(t) ? '' : `<span class="tag">${esc(t.arrived)}</span>`} ${t.paid === '未付款' ? '<span class="tag">未付款</span>' : ''}</span><span class="q">${t.type === 'in' ? '+' : '−'}${nf(n)}</span></button></li>`;
}
function vLog() {
  return `<div class="top"><h1>紀錄</h1></div><div class="seg" role="group" aria-label="類型" style="max-width:460px">${[['', '全部'], ['out', '消耗'], ['in', '新增'], ['adjust', '盤點']].map(([k, n]) => `<button data-act="ltype" data-v="${k}" aria-pressed="${ui.logType === k}">${n}</button>`).join('')}</div>
<input type="search" id="lq" style="margin-top:10px" placeholder="找品名、通路、窗口、說明，或 ${M.today().slice(0, 7)}" aria-label="搜尋紀錄" value="${esc(ui.logQ)}"><div id="loglist">${logList()}</div>`;
}
function logList() {
  const q = M.normName(ui.logQ), all = D.txs.filter(t => { const it = D.byId.get(t.itemId); return it && (!ui.logType || t.type === ui.logType) && (!q || M.normName([it.name, it.code, it.brand, it.spec, t.vendor, t.contact, t.note, t.use, t.date, t.date.replaceAll('-', '/'), t.arrived, t.paid].join(' ')).includes(q)); }).sort(M.sortTx);
  if (!all.length) return `<p class="muted" style="padding:24px 2px">${D.txs.length ? `沒有符合的紀錄。${ui.logType || ui.logQ ? '<button class="link" data-act="clear-log">清除篩選</button>' : ''}` : '還沒有紀錄。按「記一筆」開始。'}</p>`;
  const gs = M.groupTx(all); let day = '', h = ui.logQ ? `<p class="only"><span>找到 ${gs.length} 筆</span><button class="link" data-act="clear-log">清除篩選</button></p>` : '';
  for (const g of gs.slice(0, ui.logLimit)) { const t = g[0]; if (t.date !== day) { h += `${day ? '</ul>' : ''}<h2 class="day">${dayLabel(t.date)}</h2><ul class="panel log">`; day = t.date; } h += groupRow(g); }
  return h + '</ul>' + (gs.length > ui.logLimit ? `<p style="margin-top:14px"><button class="btn" data-act="more">再看 80 筆（共 ${gs.length} 筆）</button></p>` : '');
}

/* ---------- 統計 ---------- */
function vStats() {
  const now = M.today().slice(0, 7), n = Number(ui.period), from = n ? M.addMonths(now, 1 - n) : '';
  const s = M.stats(D.items, D.txs, from, n ? now : '');
  const head = `<div class="top"><h1>統計</h1></div><div class="seg" role="group" aria-label="期間" style="max-width:460px">${[['1', '本月'], ['6', '6 個月'], ['12', '12 個月'], ['0', '全部']].map(([k, l]) => `<button data-act="period" data-v="${k}" aria-pressed="${ui.period === k}">${l}</button>`).join('')}</div>`;
  if (!D.txs.length) return head + `<div class="panel empty" style="margin-top:18px"><h2>還沒有資料可以統計</h2><p>記了購買或消耗之後，這裡會算出花費和用量。</p></div>`;
  let ms = [];
  if (n !== 1) { if (n) for (let k = 1 - n; k <= 0; k++) ms.push(M.addMonths(now, k)); else { const ks = [...s.months.keys()].sort(); if (ks.length) for (let m = ks[0]; m <= (ks.at(-1) > now ? ks.at(-1) : now); m = M.addMonths(m, 1)) ms.push(m); ms = ms.slice(-24); } }
  const vals = ms.map(m => s.months.get(m) || 0), mx = Math.max(...vals, 1);
  const bars = (l, name, unit, attr) => { const m = l[0]?.[1] || 1; return `<ul class="bars">${l.map(([k, v]) => `<li><button type="button" ${attr(k)}><span>${esc(name(k))}</span><b>${unit(k, v)}</b><i style="width:${v / m * 100}%"></i></button></li>`).join('')}</ul>`; };
  const nm = k => tName(D.byId.get(k));
  const skip = Math.ceil(ms.length / 12);
  return head + `<section class="panel pad"><dl class="figs" style="margin:0"><div><dt>花費</dt><dd>${money(s.spend)}</dd></div>${s.unpaid ? `<div><dt>其中還沒付款</dt><dd class="neg">${money(s.unpaid)}</dd></div>` : ''}${s.sales ? `<div><dt>賣出收入</dt><dd>${money(s.sales)}</dd></div><div><dt>扣掉賣出後淨花費</dt><dd>${money(s.net)}</dd></div>` : ''}<div><dt>消耗數量</dt><dd>${nf(s.usedTotal)}</dd></div>${s.sold ? `<div><dt>賣出數量</dt><dd>${nf(s.sold)}</dd></div>` : ''}</dl></section>
${ms.length > 1 ? `<section class="panel pad"><h2>每月花費</h2><div class="cols">${ms.map((m, k) => `<div tabindex="0" class="${vals[k] && (ms.length <= 6 || vals[k] === mx) ? '' : 'tip'}" aria-label="${m} ${money(vals[k])}"><i style="height:${vals[k] / mx * 100}%"><em>${money(vals[k])}</em></i></div>`).join('')}</div><div class="xl" aria-hidden="true">${ms.map((m, k) => `<span>${k % skip ? '' : `${+m.slice(5)}月${m.endsWith('-01') || !k ? `<br>${m.slice(0, 4)}` : ''}`}</span>`).join('')}</div>
<details><summary>看表格</summary><table><tr><th>月份</th><th class="r">花費</th></tr>${ms.map((m, k) => `<tr><td>${m}</td><td class="r">${money(vals[k])}</td></tr>`).join('')}</table></details></section>` : ''}
<div class="two"><section class="panel pad"><h2 style="margin-bottom:6px">用最多的</h2>${s.used.length ? bars(s.used.slice(0, 10), nm, (k, v) => nf(v), k => `data-act="item" data-id="${esc(k)}"`) : '<p class="muted">這段期間沒有消耗紀錄。</p>'}</section>
<section class="panel pad"><h2 style="margin-bottom:6px">花在哪一類</h2>${s.cat.length ? bars(s.cat, k => k, (k, v) => money(v), k => `data-act="stat-cat" data-v="${esc(k)}"`) : '<p class="muted">這段期間沒有購買紀錄。</p>'}</section></div>`;
}

/* ---------- 設定 ---------- */
function vSettings() {
  const last = state.meta.lastExport, th = document.documentElement.dataset.theme || '', sn = state.meta.snapshot;
  return `<div class="top"><h1>設定</h1></div>${vAccount()}
<section class="panel pad"><h2>Excel</h2><p class="muted small" style="margin:4px 0 12px">${acct ? '匯出一份留底，或把原本的試算表搬進來。' : '資料只存在這台裝置的瀏覽器裡。換手機、換電腦，或怕清掉瀏覽器資料時，用 Excel 帶著走。'}${last ? `上次匯出：${dayLabel(M.today(new Date(last)))}` : '還沒有匯出過。'}</p>
<div class="row"><button class="btn main" data-act="export">匯出 Excel</button><button class="btn" data-act="import">匯入 Excel</button></div>
${sn ? `<p style="margin-top:12px"><button class="link" data-act="undo-ask">復原上次匯入（${dayLabel(M.today(new Date(sn.at)))}）</button></p>` : ''}</section>
${vCats()}
<section class="panel pad"><h2 style="margin-bottom:8px">外觀</h2><div class="seg" role="group" aria-label="外觀" style="max-width:360px">${[['', '跟系統'], ['light', '淺色'], ['dark', '深色']].map(([k, n]) => `<button data-act="theme" data-v="${k}" aria-pressed="${th === k}">${n}</button>`).join('')}</div></section>
<section class="panel pad"><h2>裝到手機</h2><p class="muted small" style="margin-top:4px">${matchMedia('(display-mode: standalone)').matches ? '已經用 app 的方式開啟。' : 'iPhone：用 Safari 開啟，按分享，選「加入主畫面」。Android：用 Chrome 開啟，按右上選單，選「安裝應用程式」。沒有網路也能用。iPhone 的主畫面版和 Safari 是分開的，安裝後要在主畫面版再登入一次；沒登入的話，請先安裝再開始記。'}</p>${ui.install ? '<button class="btn" style="margin-top:10px" data-act="install">安裝到這台裝置</button>' : ''}</section>
${vVersion()}
<section class="panel pad"><h2>清除資料</h2><p class="muted small" style="margin:4px 0 12px">刪掉${acct ? '帳號裡' : '這台裝置上'}的 ${D.goods.length} 個品項、${D.txs.length} 筆紀錄。</p><button class="btn danger" data-act="wipe">清除全部資料</button></section>`;
}
// 版本與更新：上次檢查記在這台裝置（開 App、隔一小時回到畫面、按檢查更新都會記）；記的時候是哪一版，換版後舊的「有新版」就不算
const lastCheck = () => { try { return JSON.parse(ls.get('dm-check')); } catch { return null; } };
const clock = t => { const d = new Date(t), p = n => String(n).padStart(2, '0'); return `${d.getFullYear() === new Date().getFullYear() ? '' : d.getFullYear() + '/'}${d.getMonth() + 1}/${d.getDate()} ${p(d.getHours())}:${p(d.getMinutes())}`; };
function vVersion() {
  const c = lastCheck(), nv = ui.newVer || (c?.v && c.from === APP_VERSION ? c.v : null);
  const seen = c?.at ? `${clock(c.at)} · ${nv ? `有新版${nv.version ? ' v' + esc(nv.version) : ''}` : '已經是最新'}` : '還沒檢查過';
  return `<section class="panel pad" id="ver"><h2 style="margin-bottom:8px">版本與更新</h2><dl class="info">
<dt>目前版本</dt><dd>v${APP_VERSION}</dd><dt>上架時間</dt><dd>${APP_DATE} ${APP_TIME}</dd><dt>上次檢查</dt><dd id="ver-seen">${seen}</dd></dl>
<div class="row" style="margin-top:12px"><button class="btn" data-act="update"${upBusy ? ' disabled' : ''}>${upBusy === 'update' ? '檢查中…' : '檢查更新'}</button><button class="btn main" data-act="refresh"${upBusy ? ' disabled' : ''}>${upBusy === 'refresh' ? '更新中…' : '手動更新'}</button></div>
<p class="muted small" style="margin-top:12px">打開 App 時會自動檢查，有新版會在最上面出現「有新版，點這裡更新」。手動更新：有新版就馬上換；沒有新版也會重新下載網站檔案，畫面怪怪的或一直是舊版時可以按。記的資料不會受影響。</p></section>`;
}

/* ---------- 類別 ---------- */
function vCats() {
  const l = allCats(), n = c => D.goods.filter(i => catOf(i) === c).length;
  return `<section class="panel pad" id="cats"><h2>類別</h2><p class="muted small" style="margin:4px 0 12px">按住右邊的 ≡ 一下再拖，調整順序（電腦也可以按 Tab 移到 ≡，再按上下鍵），庫存分頁、選單和 Excel 都照這個順序。按「更改」可以改名或刪除，改名時底下的品項會一起改。</p>
<ul class="catlist sortable" id="catlist">${l.map(c => `<li data-c="${esc(c)}"><span class="cn"><b>${esc(c)}</b><span class="small muted">${n(c)} 項</span></span><span class="ops">
${c === M.OTHER ? '<span class="small muted fx">固定</span>' : `<button class="btn sm" data-act="cat-ren" data-c="${esc(c)}">更改</button>`}<span class="drag" role="button" tabindex="0" aria-label="調整「${esc(c)}」的順序，按上下鍵移動" title="拖拉排序，或按上下鍵">≡</span></span></li>`).join('')}</ul>
<form id="cat-add" style="margin-top:12px"><div class="row"><input name="name" class="grow" placeholder="新類別的名稱" maxlength="20" autocomplete="off" aria-label="新類別的名稱"><button class="btn">新增</button></div><p class="err" hidden></p></form></section>`;
}
// 改名、刪除都可以復原：記下原本的清單和品項。刪除鈕在「類別更改」視窗裡，比「更改」小，防誤觸（v1.10.3）
const catUndo = (l, items, order) => () => run(async () => { await Store.setPrefs({ cats: l, order }); if (items.length) await put({ items }); });
// 改名：排好的順序跟著新名稱；刪除搬到別類：接在那一類後面
async function moveCat(from, to, list) {
  const old = allCats(), items = D.goods.filter(i => catOf(i) === from), order = Store.pref('order'), mine = M.orderOf(order, from);
  const next = mine ? M.setOrder(M.setOrder(order, from, null), to, [...(M.orderOf(order, to) || M.byCat(D.goods.filter(i => catOf(i) === to), [to], order).map(i => i.id)), ...mine]) : order;
  if (items.length) await put({ items: items.map(i => ({ ...i, cat: to })) });
  await Store.setPrefs({ cats: list, order: next }); if (ui.cat === from) ui.cat = list.includes(to) ? to : '';
  return catUndo(old, items, order);
}
// 存一類品項的順序：跟現在一樣就不寫
function saveItems(c, ids, after) {
  const cur = sorted(D.goods.filter(i => catOf(i) === c)).map(i => i.id);
  if (ids.join('\n') === cur.join('\n')) return;
  run(async () => { await Store.setPref('order', M.setOrder(itemOrder(), c, ids)); if (after) after(); else toast(`已調整「${c}」的順序`); });
}
// 拖 ≡ 排序：那列浮起來跟著手指走，其他列滑開讓位，放開時滑回空位再真的換順序。拖的時候不動 DOM，只用 translate，手機也順
// 拖到畫面上下邊緣會自動捲動（手指停著也一直捲，捲到清單頭或尾為止），越靠邊越快；手機下面的分頁列和「記一筆」先扣掉
let drag = null;
const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const EDGE = 60, FAST = 0.9; // 離邊緣多少 px 開始捲；最靠邊時每毫秒捲幾 px
const edges = () => {
  let bot = innerHeight;
  for (const el of document.querySelectorAll('#tabs, #fab')) { if (el.hidden) continue; const r = el.getBoundingClientRect(); if (r.height && r.top > innerHeight / 2) bot = Math.min(bot, r.top); }
  return { top: 0, bot };
};
const dragMove = d => {
  d.dy = Math.max(d.min, Math.min(d.max, d.cy + scrollY - d.sy - d.y)); d.li.style.translate = `0 ${d.dy}px`;
  const at = d.mid + d.dy; d.to = d.mids.filter(m => m < at).length; // 在其他列裡排第幾（都用拖之前的位置算，捲動的量已經加進 dy）
  d.others.forEach((r, m) => { r.style.translate = m < d.from && m >= d.to ? `0 ${d.h}px` : m >= d.from && m < d.to ? `0 ${-d.h}px` : ''; });
};
const autoScroll = t => {
  const d = drag; if (!d || d.done) return;
  const dt = Math.min(50, t - (d.t || t)); d.t = t; const { top, bot } = edges();
  const v = d.cy < top + EDGE && d.dy > d.min ? -(top + EDGE - d.cy) : d.cy > bot - EDGE && d.dy < d.max ? d.cy - (bot - EDGE) : 0;
  if (v && dt) { const y0 = scrollY; scrollTo({ top: y0 + Math.sign(v) * Math.max(1, Math.min(EDGE, Math.abs(v)) / EDGE * FAST * dt), behavior: 'instant' }); if (scrollY !== y0) dragMove(d); }
  d.raf = requestAnimationFrame(autoScroll);
};
// 手指要按住 ≡ 半秒才浮起來（按著時 ≡ 變主色、那列底色慢慢變深），還沒到就移動超過 8px 或放開都算取消；滑鼠按下就能拖
const HOLD = 500, SLOP = 8;
let press = null;
const unpress = () => { if (!press) return; clearTimeout(press.timer); press.li.classList.remove('pressing'); press = null; if (stale) setTimeout(softRender); };
function lift(h, id, y, cy) {
  const li = h.closest('li'), ul = li.parentNode, rows = [...ul.children], others = rows.filter(r => r !== li);
  const box = li.getBoundingClientRect(), top = ul.getBoundingClientRect().top - box.top, bot = ul.getBoundingClientRect().bottom - box.bottom;
  drag = { li, ul, id, y, cy, sy: scrollY, dy: 0, min: Math.min(0, top) - box.height / 2, max: Math.max(0, bot) + box.height / 2, from: rows.indexOf(li), to: rows.indexOf(li), h: li.offsetHeight, mid: box.top + box.height / 2,
    others, mids: others.map(r => { const b = r.getBoundingClientRect(); return b.top + b.height / 2; }), hs: others.map(r => r.offsetHeight) };
  ul.classList.add('sorting'); li.classList.add('lifted');
  drag.raf = requestAnimationFrame(autoScroll); if (cy !== y) dragMove(drag);
}
document.addEventListener('pointerdown', e => {
  const h = e.target.closest?.('.sortable .drag'); if (!h || drag || press) return;
  e.preventDefault(); try { h.setPointerCapture(e.pointerId); } catch {}
  if (e.pointerType === 'mouse') return lift(h, e.pointerId, e.clientY, e.clientY);
  const li = h.closest('li'); li.classList.add('pressing');
  press = { h, li, id: e.pointerId, x: e.clientX, y: e.clientY, cy: e.clientY };
  press.timer = setTimeout(() => { const p = press; if (!p || !p.h.isConnected) return unpress(); unpress(); lift(p.h, p.id, p.y, p.cy); }, HOLD);
});
document.addEventListener('pointermove', e => {
  if (!press || e.pointerId !== press.id) return;
  press.cy = e.clientY; if (Math.hypot(e.clientX - press.x, e.clientY - press.y) > SLOP) unpress();
});
document.addEventListener('pointerup', e => { if (press && e.pointerId === press.id) unpress(); });
document.addEventListener('pointercancel', e => { if (press && e.pointerId === press.id) unpress(); });
document.addEventListener('contextmenu', e => { if (e.target.closest?.('.sortable .drag')) e.preventDefault(); }); // 長按 ≡ 不跳複製、選字的選單
document.addEventListener('pointermove', e => {
  if (!drag || drag.done || e.pointerId !== drag.id || !drag.li.isConnected) return;
  drag.cy = e.clientY; dragMove(drag);
});
const dragEnd = e => {
  if (!drag || drag.done || e.pointerId !== drag.id) return;
  const d = drag; d.done = true; cancelAnimationFrame(d.raf); if (e.type === 'pointercancel') d.to = d.from; // 被系統手勢打斷就放回原位
  const sum = (a, b) => d.hs.slice(a, b).reduce((x, y) => x + y, 0), y = d.to < d.from ? -sum(d.to, d.from) : sum(d.from, d.to);
  if (e.type === 'pointercancel') d.others.forEach(r => r.style.translate = '');
  const fin = () => {
    if (drag !== d) return; drag = null; const { li, ul } = d; ul.classList.remove('sorting'); li.classList.remove('lifted', 'drop'); [li, ...d.others].forEach(r => r.style.translate = '');
    if (li.isConnected && d.to !== d.from) ul.insertBefore(li, d.others[d.to] || null);
    if (stale) setTimeout(softRender); if (!li.isConnected) return;
    if (ul.id !== 'catlist') return saveItems(ul.dataset.c, [...ul.children].map(x => x.dataset.id));
    const l = [...ul.children].map(x => x.dataset.c);
    if (l.join('\n') !== allCats().join('\n')) run(async () => { await saveCats(l); toast('已調整類別順序'); });
  };
  d.li.classList.add('drop'); d.li.style.translate = `0 ${y}px`;
  if (still()) return fin();
  d.li.addEventListener('transitionend', ev => /^(translate|scale)$/.test(ev.propertyName) && fin()); setTimeout(fin, 300);
};
document.addEventListener('pointerup', dragEnd); document.addEventListener('pointercancel', dragEnd);
// 鍵盤排序：Tab 移到 ≡，按上下鍵移一格（Home、End 移到最前、最後），存好後游標留在同一個類別的 ≡ 上
document.addEventListener('keydown', e => {
  const h = e.target.closest?.('.sortable .drag'); if (!h || drag || busy || e.altKey || e.ctrlKey || e.metaKey) return;
  const ul = h.closest('ul'), cat = ul.id === 'catlist', key = cat ? 'c' : 'id', l = [...ul.children].map(x => x.dataset[key]), c = h.closest('li').dataset[key], i = l.indexOf(c);
  const j = { ArrowUp: i - 1, ArrowDown: i + 1, Home: 0, End: l.length - 1 }[e.key]; if (j == null) return;
  e.preventDefault(); if (j < 0 || j >= l.length || j === i) return;
  l.splice(i, 1); l.splice(j, 0, c);
  if (!cat) return saveItems(ul.dataset.c, l, () => { $(`#list li[data-id="${CSS.escape(c)}"] .drag`)?.focus(); toast(`「${D.byId.get(c)?.name}」移到第 ${j + 1} 個`); });
  run(async () => { await saveCats(l); $(`#catlist li[data-c="${CSS.escape(c)}"] .drag`)?.focus(); toast(`「${c}」移到第 ${j + 1} 個`); });
});

/* ---------- 帳號 ---------- */
// 沒填 Firebase 設定時沒有登入功能，直接當訪客。gate 有值時整頁只顯示登入畫面。
const CFG = window.FIREBASE_CONFIG;
const ls = { get: k => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch {} }, del: k => { try { localStorage.removeItem(k); } catch {} } };
let gate = null, acct = null, sdkUp = false, guestInfo = null;
const homeURL = new URL('./?openExternalBrowser=1', location.href).href; // 分享和換瀏覽器都用這個網址：從 LINE 點開會直接用 Safari 或 Chrome 開，別的地方打開沒有影響
// 在別的 app 裡面打開：Google 不讓 app 內建的瀏覽器登入，登入畫面換成「用瀏覽器打開」。只認得出這幾個，其他的照平常顯示。
const IN_APP = [['LINE', /\bLine\//i], ['IG', /Instagram/i], ['Threads', /Barcelona/i], ['Messenger', /\bMessenger|Orca-Android/i], ['FB', /FBAN|FBAV|FB_IAB/i]].find(([, r]) => r.test(navigator.userAgent))?.[0];
// 換到外部瀏覽器的網址。LINE 是官方參數，Android 用 intent 交給預設瀏覽器；iPhone 上的 IG、FB 這幾個沒有官方做法，之後可能失效，所以畫面上一定要同時寫自己換過去的方法。
// 要用連結讓人自己點，不能用程式自動跳，IG 和 FB 只認手指點的。
function outURL() {
  const [scheme, rest] = homeURL.split('://'), q = encodeURIComponent(homeURL);
  if (IN_APP === 'LINE') return homeURL;
  if (/Android/i.test(navigator.userAgent)) return `intent://${rest}#Intent;scheme=${scheme};action=android.intent.action.VIEW;S.browser_fallback_url=${q};end`;
  return { IG: 'instagram://extbrowser/?url=' + q, Threads: 'barcelona://extbrowser/?url=' + q }[IN_APP] || 'x-safari-' + homeURL;
}
const guestBtn = where => `<button class="btn" data-act="guest">先不登入，只存在${where}</button>`;
function vGate() {
  const g = gate, head = (h, p) => `<h1>${h}</h1><p>${p}</p>`, home = () => head('牙材管理', '用 Google 帳號登入，手機和電腦會看到同一份庫存。');
  const had = guestInfo?.txs || guestInfo?.items ? `${guestInfo.items} 個品項、${guestInfo.txs} 筆紀錄` : '', small = t => had && `<p class="small">${t}</p>`;
  return `<div class="gate"><img src="icons/icon.svg" alt="" width="88" height="88">${{
    app: () => home() + `<p class="err">現在是在 ${IN_APP} 裡面打開的，Google 不讓這裡登入。</p><a class="btn main" href="${esc(outURL())}">用瀏覽器打開</a><p class="small">沒有換過去的話，按${IN_APP === 'LINE' ? ' LINE 的選單，選有「預設瀏覽器」的那一項' : '畫面角落的「⋯」，選有「瀏覽器」或「Safari」的那一項'}；或是<button class="link" data-act="copy-url">複製網址</button>，貼到 Safari 或 Chrome。</p>${guestBtn(` ${IN_APP} 裡`)}${small(`${IN_APP} 裡記過的 ${had}只留在 ${IN_APP} 裡，不會跟過去。`)}`,
    out: () => home() + `<p class="err"${g.msg ? '' : ' hidden'}>${esc(g.msg)}</p><button class="btn main" data-act="sign-in"${sdkUp ? '' : ' disabled'}>${sdkUp ? '用 Google 帳號登入' : '準備登入中…'}</button>${guestBtn('這台裝置')}${small(`這台裝置原本有 ${had}，登入後會問你要不要搬進帳號。`)}`,
    loading: () => head('登入中', '正在確認帳號…'),
    error: () => head('現在不能登入', esc(g.msg)) + `<button class="btn main" data-act="reload">重新整理</button>${guestBtn('這台裝置')}`,
  }[IN_APP && g.st !== 'loading' ? 'app' : g.st]()}</div>`;
}
const setGate = (st, o = {}) => { gate = { st, ...o }; close(); render(); };
function vAccount() {
  if (!CFG) return '';
  const share = '<button class="btn" data-act="share-url">分享網址</button>';
  if (!acct) return `<section class="panel pad" style="margin-top:0"><h2>帳號</h2><p class="muted small" style="margin:4px 0 12px">現在沒有登入，資料只存在這台裝置。登入後手機和電腦會看到同一份。</p><div class="row"><button class="btn main" data-act="to-login">用 Google 帳號登入</button>${share}</div></section>`;
  return `<section class="panel pad" style="margin-top:0"><h2>帳號</h2><p style="margin:4px 0">${esc(acct.email)}</p><p class="small" id="sync-line">${syncLine()}</p><div class="row" style="margin-top:12px"><button class="btn" data-act="sync" aria-disabled="${syncing}">${syncText()}</button>${share}<button class="btn" data-act="sign-out">登出</button>${guestInfo?.items || guestInfo?.txs ? '<button class="btn" data-act="move-ask">搬這台裝置的舊紀錄</button>' : ''}</div></section>`;
}
function syncLine() {
  const s = Cloud.status(), p = s.pending ? `有 ${s.pending} 筆還沒上傳` : '';
  if (s.err) return `<span class="err">${esc(s.err)}${p ? '，' + p : ''}</span>`;
  if (!s.online) return `沒有網路，${p ? p + '，' : ''}連上後會自動同步`;
  return p ? `正在上傳，${p}` : s.ready ? '已經全部同步' : '正在連線…';
}
// 手動同步：做完、沒網路、出錯都要說一聲
let syncing = false;
const syncText = () => syncing ? '同步中…' : '手動同步';
function drawSync() {
  const l = $('#sync-line'), b = $('#view [data-act=sync]'); if (!l || !b) return;
  l.innerHTML = syncLine(); b.textContent = syncText(); b.setAttribute('aria-disabled', syncing);
}
async function syncNow() {
  if (syncing) return;
  const key = document.activeElement?.dataset.act === 'sync'; syncing = true; drawSync();
  let ok = false; try { ok = sdkUp && await Cloud.sync(); } catch (e) { console.error(e); }
  syncing = false; if (!acct || gate) return; // 等的時候登出了
  drawSync(); const s = Cloud.status();
  if (key && document.activeElement === document.body) $('#view [data-act=sync]')?.focus({ preventScroll: true }); // 同步進來會重畫整頁，用鍵盤的人焦點放回按鈕
  if (ok) toast('同步好了，已經是最新的');
  else if (!s.online) toast('現在沒有網路，連上後會自動同步');
  else if (!sdkUp) toast('登入元件還沒載好，重新整理再試一次', ['重新整理', () => location.reload()]);
  else toast(s.err || '還沒同步完，可能是網路不穩，會自動再試');
}
// 分享網址：手機開系統的分享選單，電腦直接複製。只給首頁網址，不帶任何資料。
async function shareURL() {
  if (navigator.share && matchMedia('(pointer:coarse)').matches) {
    try { return await navigator.share({ title: '牙材管理', url: homeURL }); } catch (e) { if (e.name === 'AbortError') return; } // AbortError：自己關掉分享選單
  }
  await copyURL('已複製網址，直接貼上就可以');
}
// 複製網址：app 內建的瀏覽器常常不給用新的複製方式，改用舊的；還是不行就把網址列出來
async function copyURL(msg) {
  try { await navigator.clipboard.writeText(homeURL); return toast(msg); } catch {}
  show('複製網址', `<p>這裡不能自動複製，選取下面的網址再複製。</p><textarea id="share-box" readonly rows="3" aria-label="網址">${esc(homeURL)}</textarea>`); $('#share-box').select();
  if (document.execCommand('copy')) { close(); toast(msg); }
}
const uidDB = uid => Store.GUEST + '-' + uid;
async function peekGuest() {
  const r = await Store.peek(Store.GUEST), i = M.live(r.items), t = M.live(r.txs);
  guestInfo = { items: i.length, txs: t.length, data: r, sig: `${i.length}.${t.length}.${Math.max(0, ...[...i, ...t].map(x => x.updatedAt || 0))}` };
}
async function useGuest() { acct = null; gate = null; await Store.open(Store.GUEST); render(); }
async function useAccount(u) { await Store.open(uidDB(u.uid), { cloud: true }); acct = u; gate = null; ls.set('dm-mode', 'account'); ls.set('dm-user', JSON.stringify(u)); await peekGuest(); render(); }
let userTurn = 0;
const hooks = {
  async user(u) {
    const me = ++userTurn;
    if (!u) { const was = acct; acct = null; return setGate('out', was ? { msg: '登入已經過期，請再登入一次。還沒上傳的紀錄都留著。' } : { msg: gate?.msg }); }
    if (acct && acct.uid !== u.uid) acct = null;
    if (!acct) setGate('loading');
    if (!acct) await useAccount(u);
    if (me === userTurn) Cloud.start();
  },
  status() { drawSync(); const d = !!Cloud.status().err !== !!$('#tabs .dot.bad'); if (d && !gate && !sheet.open) softRender(); },
  ready() { softRender(); if (guestInfo && (guestInfo.items || guestInfo.txs) && ls.get('dm-moved:' + acct.uid) !== guestInfo.sig && !sheet.open) acts['move-ask'](); },
};
async function connect() {
  try { await Cloud.init(CFG, hooks); sdkUp = true; if (gate?.st === 'out') render(); }
  catch (e) { console.error(e); if (!acct) setGate('error', { msg: '登入元件載入失敗，檢查網路後重新整理。' }); }
}

/* ---------- 對話框 ---------- */
// 對話框開著時，外面的東西會被蓋住也點不到，所以提示要跟著搬進對話框，放在儲存鍵上面
let opener = null, pendingExport = null;
const toastEl = $('#toast'), dock = () => { const h = sheet.open ? $('.foot', sheet) || sheet : document.body; if (toastEl.parentNode !== h) h.append(toastEl); };
function show(title, body, focus) {
  if (!sheet.open) opener = document.activeElement;
  document.body.append(toastEl); delete sheet.dataset.item; delete sheet.dataset.limit; pendingExport = null; dirty = false;
  sheet.innerHTML = `<div class="sh"><h2 id="sheet-t" tabindex="-1">${esc(title)}</h2><button type="button" class="x" data-act="close">關閉</button></div><div class="sb">${body}</div>`;
  sheet.setAttribute('aria-labelledby', 'sheet-t');
  if (!sheet.open) sheet.showModal();
  sheet.scrollTop = 0; kb();
  (focus ? $(focus, sheet) : $('#sheet-t', sheet))?.focus({ preventScroll: true });
}
const close = () => sheet.open && sheet.close();
// 點到視窗外面不會關（v1.9.1）。只有按「關閉」、電腦按 Esc、Android 返回才關；填過、選過東西還沒存，先問一次
let dirty = false;
const EDITS = new Set(['pick', 'unpick', 'create-ok', 'step', 'rt-tooth', 'rt-less']); // 這些按鈕會改到表單內容
// 還沒存就要關：在原視窗上再蓋一個網站自己的小框（v1.9.2），預設選中「繼續填」，Esc、Android 返回也等於繼續填
const askEl = $('#ask');
const tryClose = () => {
  if (!dirty) return close();
  askEl.innerHTML = `<h2 id="ask-t">還沒儲存</h2><p>剛剛填的內容還沒存，關掉就不見了。</p><div class="row"><button type="button" class="btn danger grow" data-act="ask-close">不存，關閉</button><button type="button" class="btn main grow" data-act="ask-stay">繼續填</button></div>`;
  askEl.setAttribute('aria-labelledby', 'ask-t');
  if (!askEl.open) askEl.showModal();
  $('[data-act=ask-stay]', askEl).focus();
};
askEl.addEventListener('cancel', e => { e.preventDefault(); askEl.close(); });
// 搜尋品名、只切換消耗／新增／盤點都不算改過（v1.9.2）
const touched = e => { const t = e.target; if (t.closest?.('#sheet form') && t.id !== 'pq' && !(t.name === 'type' && t.closest('#rec'))) dirty = true; };
sheet.addEventListener('input', touched); sheet.addEventListener('change', touched);
sheet.addEventListener('cancel', e => { e.preventDefault(); tryClose(); }); // Esc、Android 返回
sheet.addEventListener('close', () => { if (!sheet.open) { if (askEl.open) askEl.close(); dirty = false; pendingExport = null; dock(); sheet.innerHTML = ''; kb(); if (opener?.isConnected && !opener.hidden) opener.focus({ preventScroll: true }); opener = null; } });
let toastT;
function toast(msg, ...acts) {
  const el = toastEl; clearTimeout(toastT); dock();
  el.innerHTML = `<div><span>${esc(msg)}</span>${acts.map((a, k) => `<button data-k="${k}">${esc(a[0])}</button>`).join('')}</div>`;
  $$('button', el).forEach(b => b.onclick = () => { el.innerHTML = ''; acts[b.dataset.k][1](); });
  toastT = setTimeout(() => el.innerHTML = '', acts.length ? 9000 : 3500);
}
const hush = () => { clearTimeout(toastT); toastEl.innerHTML = ''; };
const undoTx = l => () => put({ txs: l.map(t => ({ ...t, deleted: true })) });

function itemSheet(id, limit = 30) {
  const i = getItem(id); if (!i) return;
  const s = D.stock(i.id), st = D.status(i), T = M.isTooth(i), hist = D.txs.filter(t => t.itemId === i.id).sort(M.sortTx);
  const wait = hist.filter(t => t.type === 'in' && (t.arrived || '已到貨') !== '已到貨');
  const info = [['廠別', T ? M.MAKERS[M.makerOf(i)] : ''], ['編號', T ? '' : i.code], ['類別', T ? '' : i.cat], ['品牌', i.brand], ['規格', i.spec], ['警戒線', i.safe ?? '不提醒'], ['備註', i.note]].filter(x => x[1] !== '' && x[1] != null);
  show(T ? tTitle(i) : i.name, `<div><div class="big"><div><b class="${st === 'out' || st === 'neg' ? 'neg' : ''}">${nf(s.stock)}</b></div>${badge(st)}</div><div style="margin-top:12px">${gauge(i, st)}</div>${s.stock < 0 ? '<p class="err" style="margin-top:10px">帳面變成負的，表示有新增沒記到。數一下實際數量再按「盤點」。</p>' : ''}</div>
<div class="row"><button class="btn main grow" data-act="record" data-type="out" data-id="${esc(i.id)}">消耗</button><button class="btn main grow" data-act="record" data-type="in" data-id="${esc(i.id)}">新增</button><button class="btn grow" data-act="record" data-type="adjust" data-id="${esc(i.id)}">盤點</button></div>
${wait.length ? `<div><h3 class="lab">還沒到貨</h3><ul class="panel need" style="border-color:var(--line)">${wait.map(t => `<li><span>${dayLabel(t.date)}，${nf(t.qty)}，${esc(t.arrived)}</span><span></span><button class="btn sm" data-act="arrive" data-from="item" data-ids="${esc(t.id)}">到貨了</button></li>`).join('')}</ul></div>` : ''}
<dl class="info">${info.map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join('')}</dl><div><button class="link" data-act="edit-item" data-id="${esc(i.id)}">${T ? '修改警戒線與備註' : '修改品項'}</button></div>
<div><h3 class="lab">紀錄${hist.length ? `（${hist.length} 筆）` : ''}</h3>${hist.length ? `<ul class="panel log">${hist.slice(0, limit).map(t => txRow(t, false)).join('')}</ul>${hist.length > limit ? `<p style="margin-top:10px"><button type="button" class="btn sm" data-act="item-more" data-id="${esc(i.id)}" data-limit="${limit + 30}">再看 30 筆（共 ${hist.length} 筆）</button></p>` : ''}` : '<p class="muted">還沒有紀錄。</p>'}</div>`);
  sheet.dataset.item = i.id; sheet.dataset.limit = limit;
}

function itemForm(id) {
  const i = id ? getItem(id) : { cat: ui.cat || '', opening: '', safe: '' }, T = M.isTooth(i);
  const f = (n, l, v, x = '') => `<label class="f"><span>${l}</span><input name="${n}" value="${esc(v ?? '')}" ${x} autocomplete="off"></label>`;
  show(T ? tTitle(i) : id ? '修改品項' : '新增品項', `<form id="item-form" data-id="${esc(id || '')}" style="display:grid;gap:14px">
${T ? '' : f('name', '品名', i.name, 'required maxlength="80"') + `<div class="f"><span>類別</span>${catSelect('cat', i.cat || M.OTHER)}</div>`}
<div class="grid2">${f('opening', id ? '期初庫存' : '目前有幾個', i.opening, 'inputmode="decimal" placeholder="0"')}${f('safe', '警戒線', i.safe, 'inputmode="decimal" placeholder="空白就不提醒"')}${T ? '' : f('brand', '品牌', i.brand) + f('spec', '規格', i.spec)}</div>
<p class="muted small" style="margin-top:-6px">庫存等於或低於警戒線時，會列在「要補貨」。只有一件的器械可以填 0，用完才提醒。${id ? '期初庫存是開始記錄前就有的數量，要改現在的數量請用盤點。' : ''}</p>
<label class="f"><span>備註、保養禁忌</span><textarea name="note">${esc(i.note ?? '')}</textarea></label>
<div class="foot"><p class="err" hidden></p><div class="row"><button class="btn main grow">儲存</button>${id && !T ? `<button type="button" class="btn danger" data-act="del-item" data-id="${esc(id)}">刪除</button>` : ''}</div></div></form>`, id ? '' : '[name=name]');
}
const parseNum = v => { const s = String(v ?? '').normalize('NFKC').replace(/[,\s]/g, ''); return s === '' ? null : /^-?\d*\.?\d+$/.test(s) ? Number(s) : NaN; };
const fail = (form, msg, name) => { const e = $('.foot .err, .savebar .err', form) || $('.err', form); e.textContent = msg; e.hidden = false; form.elements[name]?.focus(); };
async function saveItem(form) {
  const v = n => form.elements[n]?.value.trim() ?? '', id = form.dataset.id;
  const old = id ? getItem(id) : {}, T = M.isTooth(old);
  const opening = parseNum(v('opening')) ?? 0, safe = parseNum(v('safe'));
  if (!(opening >= 0)) return fail(form, '數量要填 0 以上的數字。', 'opening');
  if (safe !== null && !(safe >= 0)) return fail(form, '警戒線要填 0 以上的數字，不提醒就留空白。', 'safe');
  const next = { ...old, opening, safe, note: v('note') };
  if (!T) {
    const name = v('name'); if (!name) return fail(form, '要填品名。', 'name');
    if (D.goods.some(i => i.id !== id && M.normName(i.name) === M.normName(name))) return fail(form, `已經有「${name}」了，換個名稱，或直接在那個品項記新增。`, 'name');
    const c = readCat(form, 'cat'); if (c.err) return fail(form, c.err, 'cat-new');
    if (c.add) await addCat(c.cat);
    Object.assign(next, { name, cat: c.cat, brand: v('brand'), spec: v('spec') });
    if (!id) Object.assign(next, { id: M.uid(), code: M.nextCode(D.goods) });
  }
  await put({ items: [next] });
  const was = id && !T ? catOf(old) : null, ol = was && was !== next.cat ? M.orderOf(itemOrder(), was) : null; // 換類別：從舊類別的順序拿掉，排到新類別最後
  if (ol?.includes(id)) await Store.setPref('order', M.setOrder(itemOrder(), was, ol.filter(x => x !== id)));
  if (id) itemSheet(next.id); else close();
  toast(id ? '已儲存' : `已新增「${next.name}」`);
}

/* ---------- 記一筆 ---------- */
let pickId = null, rTeeth = false, rMaker = 'O', rOld = [], rWas = {};
const rCart = new Map(); // 記一筆裡點的膠牙：O11 → 顆數。改整批時 rOld＝原本那幾筆、rWas＝原本兩廠的單價
const rMulti = f => rTeeth && !pickId && !f.dataset.tx && f.dataset.type !== 'adjust';
// 新的盤點、或打開有存「實際數到」的盤點，都填實際數量；只有舊版記的盤點才是填加減幾個
const rAbs = f => f.dataset.type === 'adjust' && (!f.dataset.tx || M.isCount(state.txs.find(x => x.id === f.dataset.tx)));
const lastOf = id => { const p = lastPrice(t => t.itemId === id), i = getItem(id); return p === '' && M.isTooth(i) ? lastToothPrice(M.makerOf(i)) : p; };
// batchId：要改整批時給其中一筆的編號
function recordSheet({ type = 'out', itemId = null, txId = null, batchId = null, date, vendor = '', teeth = false } = {}) {
  rOld = batchId ? batchOf(batchId).filter(x => D.byId.has(x.itemId)) : [];
  const many = rOld.length > 0, t = many ? rOld[0] : txId ? state.txs.find(x => x.id === txId) : null, it = x => D.byId.get(x.itemId);
  if (t) { type = t.type; itemId = many ? null : t.itemId; }
  pickId = itemId; rTeeth = teeth || many; rCart.clear(); rMaker = many ? it(t).maker : ui.maker; rWas = {};
  for (const x of rOld) { const k = M.toothLabel(it(x)), m = it(x).maker; rCart.set(k, M.round((rCart.get(k) || 0) + Number(x.qty))); if (!(m in rWas)) rWas[m] = x.price ?? null; }
  const all = k => { const l = rOld.filter(x => x[k] != null); return l.length ? M.round(l.reduce((a, x) => a + Number(x[k]), 0)) : null; }; // 雜費、賣出金額是整筆的
  const v = t ? { ...t, qty: M.isCount(t) ? t.count : t.qty, ...(many ? { fee: all('fee'), sale: all('sale') } : {}) } : { date: date || M.today(), qty: 1, vendor, paid: '已付款', arrived: '已到貨' };
  const opt = (a, s) => a.map(o => `<option${o === s ? ' selected' : ''}>${o}</option>`).join(''), sib = t && !many ? batchOf(t.id).length - 1 : 0;
  show(many ? `修改這 ${rOld.length} 個牙位` : t ? '修改紀錄' : '記一筆', `<form id="rec" data-tx="${esc(txId || '')}" data-type="${type}"${many ? ' data-many="1"' : ''}${t && !M.arrivedIn(t) ? ' data-wait="1"' : ''} style="display:grid;gap:15px">
${t ? `<p class="muted">${M.TX_LABEL[type]}${sib > 0 ? `。和另外 ${sib} 個牙位一起記的，這裡只改這一顆。<button type="button" class="link" data-act="edit-batch" data-id="${esc(t.id)}">改整批</button>` : ''}</p>` : `<div class="seg">${['out', 'in', 'adjust'].map(k => `<label><input type="radio" name="type" value="${k}"${k === type ? ' checked' : ''}>${M.TX_LABEL[k]}</label>`).join('')}</div>`}
<div><span class="lab">品項</span><div class="pick" id="pick"></div></div>
<div class="grid2"><label class="f"><span>日期</span><input type="date" name="date" required value="${v.date}"></label>
<div class="f" id="qbox"><span id="qlab">數量</span><div class="step"><button type="button" data-act="step" data-v="-1" aria-label="減 1">−</button><input name="qty" inputmode="${t && type === 'adjust' && !M.isCount(t) ? 'text' : 'decimal'}" aria-labelledby="qlab" value="${v.qty}" autocomplete="off"><button type="button" data-act="step" data-v="1" aria-label="加 1">＋</button></div></div></div>
<div data-for="out" style="display:grid;gap:12px"><div><span class="lab">用途</span><div class="chips">${[...new Set([...M.USES, ...(v.use ? [v.use] : [])])].map(u => `<label><input type="radio" name="use" value="${esc(u)}"${v.use === u ? ' checked' : ''}>${esc(u)}</label>`).join('')}</div></div>
<label class="f" data-sale${v.use === M.SALE ? '' : ' hidden'}><span>賣出金額（整筆，可不填）</span><input name="sale" inputmode="decimal" value="${v.sale ?? ''}" placeholder="可不填" autocomplete="off"></label></div>
<div data-for="in" style="display:grid;gap:12px"><div class="grid2"><label class="f" data-p1><span>單價</span><input name="price" inputmode="decimal" value="${t && !many ? v.price ?? '' : itemId ? lastOf(itemId) : ''}"${t ? '' : ' data-auto="1"'} placeholder="可不填" autocomplete="off"></label>${Object.keys(M.MAKERS).map(m => `<label class="f" data-pm="${m}" hidden><span>單價</span><input name="price${m}" inputmode="decimal" value="${m in rWas ? rWas[m] ?? '' : lastToothPrice(m)}" placeholder="可不填" autocomplete="off"></label>`).join('')}<label class="f"><span>雜費（整筆）</span><input name="fee" inputmode="decimal" value="${v.fee ?? ''}" placeholder="0" autocomplete="off"></label><label class="f"><span>到貨</span><select name="arrived">${opt([...new Set([...M.ARRIVED, v.arrived || '已到貨'])], v.arrived || '已到貨')}</select></label><label class="f" data-arr><span>到貨日</span><input type="date" name="arrivedOn" value="${v.arrivedOn || v.date}"${v.arrivedOn ? '' : ' data-auto="1"'}></label><label class="f"><span>購買通路</span><input name="vendor" list="vendors" value="${esc(v.vendor ?? '')}" autocomplete="off"></label><label class="f"><span>窗口</span><input name="contact" value="${esc(v.contact ?? '')}" autocomplete="off"></label><label class="f"><span>付款</span><select name="paid">${opt([...new Set([...M.PAID, v.paid || '已付款'])], v.paid || '已付款')}</select></label></div>${vendorList()}</div>
<label class="f"><span>說明</span><input name="note" value="${esc(v.note ?? '')}" placeholder="可不填" autocomplete="off"></label>
<div class="foot"><div class="after" id="after" hidden></div><p class="err" hidden></p>
<div class="row"><button class="btn main grow">儲存</button>${many ? `<button type="button" class="btn danger" data-act="del-batch" data-id="${esc(t.id)}">整批刪除</button>` : t ? `<button type="button" class="btn danger" data-act="del-tx" data-id="${esc(txId)}">刪除</button>` : '<button type="button" class="btn grow" data-act="save-next">存檔並再記一筆</button>'}</div></div></form>`);
  drawPick(''); syncRec();
}
function searchPool(q) {
  const n = M.normName(q);
  const g = D.goods.filter(i => hit(i, q));
  if (!n) { const recent = [...new Set(D.txs.slice().sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)).map(t => t.itemId))]; g.sort((a, b) => (recent.indexOf(a.id) + 1 || 1e9) - (recent.indexOf(b.id) + 1 || 1e9)); }
  const x = /^(?:膠牙\s*)?([ot])?\s*(\d{0,2})$/.exec(n), T = x && (x[2] || n.startsWith('膠牙')) ? (x[1] ? [x[1].toUpperCase()] : ['O', 'T']).flatMap(m => M.TEETH.filter(k => String(k).startsWith(x[2])).map(k => tooth(k, m))) : [];
  return [...g, ...T];
}
function drawPick(q, focus) {
  const box = $('#pick'); if (!box) return;
  if (pickId) {
    const i = getItem(pickId);
    box.innerHTML = `<div class="picked"><span><b>${esc(tName(i))}</b> <span class="small muted">庫存 ${nf(D.stock(i.id).stock)}</span></span><button type="button" class="link" data-act="unpick">換一個</button></div>`;
    return;
  }
  if (rTeeth) { box.innerHTML = teethPick(); return; }
  box.innerHTML = `<div class="pqrow"><input id="pq" type="search" placeholder="打品名找，沒有就直接建立" aria-label="品項" autocomplete="off" value="${esc(q)}"><button type="button" class="btn" data-act="rt-open">膠牙</button></div><ul></ul>`;
  fillPick(q); if (focus) $('#pq').focus();
}
function teethPick() {
  // 盤點、只改一筆時都只能選一顆（點了就換成那一顆）；新的消耗、新增和改整批才能點好幾顆
  const f = $('#rec'), adj = f?.dataset.type === 'adjust' || !!f?.dataset.tx, m = rMaker;
  const rows = [['右上', M.UPPER.slice(0, 8)], ['左上', M.UPPER.slice(8)], ['右下', M.LOWER.slice(0, 8)], ['左下', M.LOWER.slice(8)]];
  return `<div class="tpick mk-${m}"><div class="row" style="align-items:center;justify-content:space-between"><div class="seg" role="group" aria-label="廠別" style="flex:1;max-width:260px">${Object.entries(M.MAKERS).map(([k, n]) => `<button type="button" class="mk-${k}" data-act="rt-maker" data-v="${k}" aria-pressed="${m === k}">${n} ${k}</button>`).join('')}</div>${f?.dataset.many ? '' : '<button type="button" class="link" data-act="rt-close">改找其他品項</button>'}</div>
<p class="small muted">${adj ? (f?.dataset.tx ? '點要換成的牙位。' : '點要盤點的牙位。') : '點牙位，點一下加 1 顆，可以點好幾顆，原廠副廠也能一起記。'}</p>
<div class="tgrid">${rows.map(([q, l]) => `<span class="small muted">${q}</span>${l.map(n => { const c = adj ? 0 : rCart.get(m + n) || 0; return `<button type="button" data-act="rt-tooth" data-n="${n}" aria-label="${m}${n} ${M.toothName(n)}${adj ? '' : ' 加 1 顆'}"${c ? ' aria-pressed="true"' : ''}>${n}${c ? `<i>${c}</i>` : ''}</button>`; }).join('')}`).join('')}</div>
${adj ? '' : `<div class="chips">${rCart.size ? cartChips(rCart, 'rt-less', 'k') : '<span class="muted small">還沒點牙位。</span>'}</div>`}</div>`;
}
function fillPick(q) {
  const l = searchPool(q), exact = l.some(i => M.normName(i.name) === M.normName(q));
  $('#pick ul').innerHTML = l.slice(0, 40).map(i => `<li><button type="button" data-act="pick" data-id="${esc(i.id)}"><span>${esc(tName(i))}</span><span class="muted small">${nf(D.stock(i.id).stock)}</span></button></li>`).join('')
    + (q.trim() && !exact ? `<li><button type="button" data-act="create" data-name="${esc(q.trim())}"><b>建立「${esc(q.trim())}」</b></button></li>` : '')
    || '<li style="padding:10px 12px" class="muted small">還沒有品項，打品名就能建立。</li>';
}
// 打完品名按 Enter：同名的優先，不然選第一個，都沒有就建立
function pickFirst(q) { const l = searchPool(q), i = l.find(x => M.normName(x.name) === M.normName(q)) || l[0]; i ? acts.pick({ id: i.id }) : createInline(q); }
// 到貨日：已到貨才出現。沒動過就跟著購買日；從預訂中改成已到貨的先填今天。跟購買日同一天就不另外記
function syncArr(f) { const a = f.elements.arrivedOn; if (!a) return; $('[data-arr]', f).hidden = f.elements.arrived.value !== '已到貨'; if (a.dataset.auto) a.value = a.defaultValue = f.dataset.wait ? M.today() : f.elements.date.value; }
const arrOf = f => { const a = f.elements.arrivedOn.value; return f.elements.arrived.value === '已到貨' && a && a !== f.elements.date.value ? a : null; };
function syncRec() {
  const f = $('#rec'); if (!f) return;
  const type = f.elements.type?.value || f.dataset.type; f.dataset.type = type;
  $$('[data-for]', f).forEach(e => e.hidden = e.dataset.for !== type);
  const edit = f.dataset.tx, abs = rAbs(f), multi = rMulti(f), ms = makersOf(rCart, rMaker);
  $('[data-sale]', f).hidden = !(type === 'out' && f.elements.use?.value === M.SALE);
  $('[data-p1]', f).hidden = multi;
  $$('[data-pm]', f).forEach(e => { const m = e.dataset.pm; e.hidden = !multi || !ms.includes(m); $('span', e).textContent = ms.length > 1 ? `${M.MAKERS[m]} ${m} 單價` : '單價'; });
  syncArr(f);
  $('#qbox').hidden = multi;
  if (multi) return syncTeeth(f, type, rCart, $('#after'));
  $('#qlab').textContent = abs ? '實際數到' : type === 'adjust' ? '調整數量' : type === 'in' ? '新增數量' : '消耗數量';
  const box = $('#after'), q = parseNum(f.elements.qty.value);
  if (!pickId || q === null || Number.isNaN(q)) { box.hidden = true; return; }
  const i = getItem(pickId), old = edit ? state.txs.find(x => x.id === edit) : null, others = D.txs.filter(x => x.id !== edit);
  const arr = f.elements.arrived.value, at = l => M.stockMap([i], l).get(i.id).stock;
  const c = { ...(old || { id: '_new', createdAt: Date.now() }), type, itemId: i.id, date: f.elements.date.value || M.today(), qty: q, arrived: type === 'in' ? arr : undefined, arrivedOn: type === 'in' ? arrOf(f) : undefined };
  if (abs) c.count = q;
  const now = at(others), next = at([...others, c]), later = M.countAfter(others, c);
  const st = M.statusOf(i, next), total = type === 'in' ? M.txTotal({ qty: q, price: parseNum(f.elements.price.value), fee: parseNum(f.elements.fee.value) }) : 0;
  box.hidden = false; box.className = 'after' + (next < 0 ? ' bad' : later ? '' : st === 'low' || st === 'out' ? ' warn' : '');
  box.textContent = `庫存 ${nf(now)} → ${nf(next)}` + (later ? (type === 'in' ? '，到貨之後有盤點，不會改變現在的庫存' : '，這天之後有盤點，不會改變現在的庫存') : next < 0 ? '，會變成負的，確認一下數量' : st === 'out' ? '，用完了' : st === 'low' ? `，到警戒線 ${nf(i.safe)} 了` : '') + (type === 'in' && arr !== '已到貨' ? '（到貨後才加進庫存）' : '') + (total ? `。這筆 ${money(total)}` : '');
}
/* 一次記好幾顆膠牙：膠牙分頁（#cart）和記一筆（#rec）共用下面這幾個 */
function syncTeeth(f, type, cart, box) {
  const n = sumOf(cart); if (!n) { box.hidden = true; return; }
  const num = k => parseNum(f.elements[k]?.value) || 0, arr = f.elements.arrived?.value, olds = f.dataset.many ? rOld : [], gone = new Set(olds.map(t => t.id)), rest = D.txs.filter(t => !gone.has(t.id));
  const neg = [], later = []; let total = type === 'in' ? num('fee') : 0;
  for (const [k, q] of cart) {
    const p = M.parseToothKey(k), id = M.toothId(p.n, p.m), mine = rest.filter(t => t.itemId === id);
    const c = { id: '_new', createdAt: Date.now(), ...olds.find(t => t.itemId === id), type, itemId: id, date: f.elements.date.value || M.today(), qty: q, arrived: arr, arrivedOn: type === 'in' ? arrOf(f) : null };
    if (M.stockMap([tooth(p.n, p.m)], [...mine, c]).get(id).stock < 0) neg.push(k);
    if (M.countAfter(mine, c)) later.push(k);
    if (type === 'in') total += q * num('price' + p.m);
  }
  if (f.id === 'cart' && !neg.length && !later.length && !total && (!arr || arr === '已到貨')) { box.hidden = true; return; } // 儲存鍵上已經有顆數，沒別的事就不佔位置
  box.hidden = false; box.className = 'after' + (neg.length ? ' bad' : '');
  box.textContent = `${olds.length ? '改成' : '這次'}${M.TX_LABEL[type]}膠牙 ${nf(n)} 顆` + (neg.length ? `，${neg.join('、')} 庫存會變成負的，確認一下數量` : '') + (later.length ? `，${later.join('、')} ${type === 'in' ? '到貨' : '這天'}之後有盤點，不會改變現在的庫存` : '') + (type === 'in' && arr !== '已到貨' ? '（到貨後才加進庫存）' : '') + (total ? `。這筆 ${money(total)}` : '');
}
// 讀共同欄位；填錯就顯示錯誤並回傳空的
function readTeeth(form, type, cart) {
  const g = n => form.elements[n]?.value?.trim?.() ?? '', no = (msg, name) => { fail(form, msg, name); return null; }, bad = n => Number.isNaN(n) || n < 0;
  if (!cart.size) return no('先點要記的牙位。');
  if (!g('date')) return no('要選日期。', 'date');
  const v = { date: g('date'), note: g('note') };
  if (type === 'out') {
    v.use = form.elements.use?.value || ''; v.sale = v.use === M.SALE ? parseNum(g('sale')) : null;
    return bad(v.sale) ? no('賣出金額要填數字，不知道就留空白。', 'sale') : v;
  }
  v.price = {}; v.fee = parseNum(g('fee'));
  for (const m of makersOf(cart, 'O')) if (bad(v.price[m] = parseNum(g('price' + m)))) return no('單價要填數字，不知道就留空白。', 'price' + m);
  if (bad(v.fee)) return no('雜費要填數字，沒有就留空白。', 'fee');
  return Object.assign(v, { vendor: g('vendor'), contact: g('contact'), arrived: g('arrived'), paid: g('paid'), arrivedOn: arrOf(form) });
}
// 每顆一筆，共用一個 batch。雜費、賣出金額是整筆的，只記在第一顆，總金額才不會重複算
function teethTxs(cart, type, v, batch = cart.size > 1 ? M.uid() : null, olds = [], was = {}) {
  return [...cart].map(([k, qty], n) => {
    const p = M.parseToothKey(k), id = M.toothId(p.n, p.m), old = olds.find(t => t.itemId === id), t = { ...(old || { id: M.uid() }), type, itemId: id, date: v.date, qty, note: v.note, batch };
    return type === 'in' ? { ...t, price: old && was[p.m] === v.price[p.m] ? old.price ?? null : v.price[p.m], fee: n ? null : v.fee, vendor: v.vendor, contact: v.contact, arrived: v.arrived, paid: v.paid, arrivedOn: v.arrivedOn } : { ...t, use: v.use, sale: n ? null : v.sale };
  });
}
const newTeeth = txs => txs.filter(t => !D.byId.has(t.itemId)).map(t => newTooth(M.toothFromId(t.itemId)));
async function saveCart(form) {
  keepCart(); const type = ui.mode, v = readTeeth(form, type, ui.cart); if (!v) return;
  const txs = teethTxs(ui.cart, type, v), n = sumOf(ui.cart);
  await put({ items: newTeeth(txs), txs }); clearCart(); render(); scrollTo(0, 0);
  toast(`已記：膠牙${M.TX_LABEL[type]} ${n} 顆`, ['復原', undoTx(txs)]);
}
async function saveTeeth(form, again) {
  const type = form.dataset.type, v = readTeeth(form, type, rCart); if (!v) return;
  const olds = rOld.map(t => state.txs.find(x => x.id === t.id) || t), had = new Set(olds.map(t => t.id)), n = sumOf(rCart);
  const txs = olds.length ? teethTxs(rCart, type, v, olds[0].batch || M.uid(), olds, rWas) : teethTxs(rCart, type, v), kept = new Set(txs.map(t => t.id));
  await put({ items: newTeeth(txs), txs: [...txs, ...olds.filter(t => !kept.has(t.id)).map(t => ({ ...t, deleted: true }))] });
  if (again) recordSheet({ type, date: v.date, vendor: v.vendor || '', teeth: true }); else close();
  const added = txs.filter(t => !had.has(t.id)).map(t => ({ ...t, deleted: true }));
  olds.length ? toast('已儲存', ['復原', () => put({ txs: [...olds, ...added] })]) : toast(`已記：膠牙${M.TX_LABEL[type]} ${n} 顆`, ['復原', undoTx(txs)]);
}
async function saveRec(form, again) {
  const g = n => form.elements[n]?.value?.trim?.() ?? '', type = form.dataset.type, edit = form.dataset.tx;
  if (rMulti(form)) return saveTeeth(form, again);
  if (!pickId) { fail(form, $('#newitem') ? '先按「建立品項」。' : '先選一個品項。'); $('#pq')?.focus(); return; }
  if (!g('date')) return fail(form, '要選日期。', 'date');
  let qty = parseNum(g('qty')); const abs = rAbs(form);
  if (qty === null || Number.isNaN(qty) || (type !== 'adjust' && qty <= 0) || (abs && qty < 0)) return fail(form, abs ? '填實際數到的數量，0 也可以。' : '數量要填大於 0 的數字。', 'qty');
  const isNew = !D.byId.has(pickId), it = getItem(pickId);
  const old = edit ? state.txs.find(x => x.id === edit) : null;
  const t = { ...(old || { id: M.uid() }), type, itemId: it.id, date: g('date'), qty, note: g('note') };
  // 盤點存實際數到的數量；qty 另外存當時差幾個，給還沒更新的裝置和 Excel 用
  if (abs) { t.count = qty; t.qty = M.round(qty - M.stockBefore(it, state.txs, { ...t, createdAt: old?.createdAt ?? Date.now() }, t.id)); }
  if (type === 'out') {
    t.use = form.elements.use?.value || '';
    const sale = t.use === M.SALE ? parseNum(g('sale')) : null;
    if (Number.isNaN(sale) || sale < 0) return fail(form, '賣出金額要填數字，不知道就留空白。', 'sale');
    t.sale = sale;
  }
  if (type === 'in') {
    const price = parseNum(g('price')), fee = parseNum(g('fee'));
    if (Number.isNaN(price) || price < 0) return fail(form, '單價要填數字，不知道就留空白。', 'price');
    if (Number.isNaN(fee) || fee < 0) return fail(form, '雜費要填數字，沒有就留空白。', 'fee');
    Object.assign(t, { price, fee, vendor: g('vendor'), contact: g('contact'), arrived: g('arrived'), paid: g('paid'), arrivedOn: arrOf(form) });
  }
  await put({ items: isNew ? [newTooth(it)] : [], txs: [t] });
  const msg = old ? '已儲存' : `已記：${it.name} ${abs ? '盤點數到 ' + nf(t.count) : M.TX_LABEL[type] + ' ' + nf(qty)}`;
  if (again) recordSheet({ type, date: t.date, vendor: t.vendor }); else close();
  toast(msg, ['復原', old ? () => put({ txs: [old] }) : undoTx([t])]);
}
function createInline(name) {
  const cat = /^(bur\b|bur-|fg)/i.test(name) && allCats().includes('車針') ? '車針' : ui.cat || M.OTHER;
  $('#pick').innerHTML = `<div class="new" id="newitem"><b>建立「${esc(name)}」</b><div class="grid2"><div class="f"><span>類別</span>${catSelect('ncat', cat)}</div><label class="f"><span>警戒線</span><input name="nsafe" inputmode="decimal" placeholder="空白就不提醒" autocomplete="off"></label></div><p class="err" id="nerr" hidden></p><div class="row"><button type="button" class="btn main" data-act="create-ok" data-name="${esc(name)}">建立品項</button><button type="button" class="btn" data-act="unpick">取消</button></div></div>`;
}
function buyText(list) {
  const l = [`補貨清單 ${M.today().replaceAll('-', '/')}`, ...list.filter(x => !M.isTooth(x.item)).map(({ item: i, n }) => `${i.name}${i.spec ? `（${i.spec}）` : ''} × ${n}`)];
  for (const [m, name] of Object.entries(M.MAKERS)) { const t = list.filter(x => x.item.maker === m).sort((a, b) => M.TEETH.indexOf(a.item.tooth) - M.TEETH.indexOf(b.item.tooth)); if (t.length) l.push(`膠牙 ${name}：` + t.map(x => `${x.item.tooth} × ${x.n}`).join('、')); }
  return l.join('\n');
}

/* ---------- Excel ---------- */
let xl;
const loadXL = () => xl ||= new Promise((ok, no) => { const s = document.createElement('script'); s.src = 'vendor/exceljs.min.js'; s.onload = () => ok(window.ExcelJS); s.onerror = () => { xl = null; no(new Error('Excel 元件載入失敗，檢查網路後再試一次')); }; document.head.append(s); });
const dlFile = (file, name) => { const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); };
async function doExport(force = false) {
  if (IN_APP && !force) {
    show('匯出 Excel', `<p>${IN_APP} 內建瀏覽器可能無法存檔，建議換用 Safari 或 Chrome 打開再匯出。</p><div class="row"><a class="btn main grow" href="${esc(outURL())}">用瀏覽器打開</a><button type="button" class="btn grow" data-act="export-force">還是試試下載</button></div>`);
    return;
  }
  try {
    const X = await loadXL(), buf = await buildWorkbook(X, state).xlsx.writeBuffer();
    const name = `牙材管理_${M.today().replaceAll('-', '')}.xlsx`, type = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    const file = new File([buf], name, { type });
    if (navigator.standalone && navigator.canShare?.({ files: [file] })) { // iPhone 主畫面版用分享選單存檔
      try { await navigator.share({ files: [file] }); }
      catch (e) {
        if (e.name === 'AbortError') return;
        show('匯出 Excel', `<p>檔案已經準備好（${esc(name)}），再點一次按鈕就可以儲存或分享。</p><div class="row"><button type="button" class="btn main grow" data-act="export-share">儲存／分享檔案</button><button type="button" class="btn grow" data-act="export-dl">直接下載</button></div>`);
        pendingExport = { file, name };
        return;
      }
    } else {
      dlFile(file, name);
      if (IN_APP) { close(); toast(`已嘗試下載 ${name}；如果沒存到，請改用 Safari 或 Chrome 匯出`); return; }
    }
    await setMeta('lastExport', Date.now()); render(); toast(`已匯出 ${name}`);
  } catch (e) { console.error(e); toast('匯出失敗：' + e.message); }
}
function doImport() { const i = document.createElement('input'); i.type = 'file'; i.accept = '.xlsx'; i.onchange = () => i.files[0] && readFile(i.files[0]); i.click(); }
let imp;
async function readFile(file) {
  show('匯入 Excel', '<p>正在讀取檔案…</p>');
  try {
    const X = await loadXL(), wb = new X.Workbook(); await wb.xlsx.load(await file.arrayBuffer());
    imp = { name: file.name, parsed: parseWorkbook(wb), mode: 'merge', back: true }; drawImport();
  } catch (e) { console.error(e); show('匯入 Excel', `<p class="err">讀不到這個檔案。要是 .xlsx 格式；Google 試算表請先用「檔案 → 下載 → Microsoft Excel」存成 .xlsx。</p><button class="btn main" data-act="import">換一個檔案</button>`); }
}
// Excel「排序」欄讀回來的順序：檔案裡有寫的排前面，原本排過、檔案沒寫到的照原本先後接在後面
const importOrder = p => (p.order || []).map(({ c, ids }) => ({ c, ids: [...ids, ...(M.orderOf(itemOrder(), c) || []).filter(x => !ids.includes(x))] })).filter(({ c, ids }) => ids.join('\n') !== (M.orderOf(itemOrder(), c) || []).join('\n'));
function drawImport() {
  const p = imp.plan = planImport(state, imp.parsed, imp.mode, imp.back), ord = importOrder(p), nothing = !p.items.length && !p.txs.length && !p.removed && !(p.goneItems?.length) && !ord.length, has = D.items.length || D.txs.length, dl = (k, v) => `<dt>${k}</dt><dd><b>${v}</b></dd>`;
  show('匯入 Excel', `<p class="muted">${esc(imp.name)}</p>
${has && imp.parsed.sheets.length ? `<div class="seg"><label><input type="radio" name="imode" value="merge"${imp.mode === 'merge' ? ' checked' : ''}>合併進來</label><label><input type="radio" name="imode" value="replace"${imp.mode === 'replace' ? ' checked' : ''}>整份取代</label></div><p class="small muted" style="margin-top:-8px">${imp.mode === 'merge' ? '新的加進來，改過的更新，匯入過的不會重複。你在 Excel 刪掉的列，這裡不會跟著刪。' : '以檔案內容為準，檔案裡沒有的品項和紀錄都會移除。'}</p>` : ''}
${imp.parsed.sheets.length ? `<dl class="info">${dl('新品項', p.newItems)}${p.updItems ? dl('更新品項', p.updItems) : ''}${dl('新紀錄', p.newTxs)}${p.updTxs ? dl('更新紀錄', p.updTxs) : ''}${p.dup ? dl('已經有、不重複匯入', p.dup) : ''}${p.removedItems ? dl('移除品項', p.removedItems) : ''}${p.removed ? dl('移除紀錄', p.removed) : ''}${ord.length ? dl('照「排序」欄排', ord.length + ' 類') : ''}</dl>` : ''}
${p.gone ? `<label class="ck"><input type="checkbox" name="iback"${imp.back ? ' checked' : ''}><span>以前刪掉的 ${p.gone} 筆也加回來</span></label>` : ''}
${p.created.length ? `<p class="after">主檔裡沒有、會自動補建：${p.created.map(esc).join('、')}</p>` : ''}
${p.warnings.length ? `<div><h3 class="lab">要注意 ${p.warnings.length} 處</h3><ul class="warnlist">${p.warnings.map(w => `<li>${esc(w)}</li>`).join('')}</ul></div>` : ''}
<div class="foot"><div class="row"><button class="btn main grow" data-act="import-go" ${nothing ? 'disabled' : ''}>${nothing ? '沒有要匯入的內容' : imp.mode === 'replace' ? '整份取代' : '匯入'}</button><button class="btn" data-act="import">換一個檔案</button></div></div>`);
}
async function goImport() {
  const p = imp.plan, ord = importOrder(p); await setMeta('snapshot', { at: Date.now(), items: state.items, txs: state.txs, order: Store.pref('order') });
  await put({ items: [...p.items, ...(p.goneItems || [])], txs: [...p.txs, ...(p.goneTxs || [])] });
  if (ord.length) await Store.setPref('order', ord.reduce((o, { c, ids }) => M.setOrder(o, c, ids), itemOrder()));
  close(); toast(`匯入完成：品項 ${p.newItems + p.updItems}、紀錄 ${p.newTxs + p.updTxs}`, ['復原', undoImport]);
}
async function undoImport() { const s = state.meta.snapshot; close(); if (!s) return; await setMeta('snapshot', undefined); await replaceAll(s); if ('order' in s) await Store.setPref('order', s.order); toast('已回到匯入前'); }

/* ---------- 事件 ---------- */
const acts = {
  close: tryClose,
  'ask-stay': () => askEl.close(),
  'ask-close': () => { askEl.close(); close(); },
  record: d => recordSheet({ type: d.type || 'out', itemId: d.id || null }),
  item: d => itemSheet(d.id), 'item-more': d => { const y = sheet.scrollTop; itemSheet(d.id, +d.limit); sheet.scrollTop = y; }, 'new-item': () => itemForm(), 'edit-item': d => itemForm(d.id), 'edit-tx': d => recordSheet({ txId: d.id }), 'edit-batch': d => recordSheet({ batchId: d.id }),
  async use1(d) {
    if (D.stock(d.id).stock < 1) { recordSheet({ type: 'out', itemId: d.id }); return toast('帳面上已經沒有了，確認數量再存'); }
    const t = { id: M.uid(), type: 'out', itemId: d.id, date: M.today(), qty: 1, use: '', note: '' }, i = D.byId.get(d.id); await put({ txs: [t] }); toast(`已記：${i.name} 今天消耗 1，剩 ${nf(D.stock(i.id).stock)}`, ['復原', undoTx([t])], ['補細節', () => recordSheet({ txId: t.id })]);
  },
  // ids：一起訂的可以一次到貨
  async arrive(d) {
    const l = d.ids.split(' ').map(id => state.txs.find(x => x.id === id)).filter(Boolean);
    await put({ txs: l.map(t => ({ ...t, arrived: '已到貨', arrivedOn: M.today() })) });
    if (d.from !== 'item') D.txs.some(t => !M.arrivedIn(t) && D.byId.has(t.itemId)) ? acts.coming() : close();
    toast('已加進庫存，到貨日記今天', ['復原', () => put({ txs: l })], ['改日期', () => recordSheet(l.length > 1 ? { batchId: l[0].id } : { txId: l[0].id })]);
  },
  async 'del-batch'(d) { const l = batchOf(d.id); await put({ txs: l.map(t => ({ ...t, deleted: true })) }); close(); toast(`已刪除這 ${l.length} 個牙位的紀錄`, ['復原', () => put({ txs: l })]); },
  async 'del-tx'(d) {
    const t = state.txs.find(x => x.id === d.id), next = t.fee != null || t.sale != null ? batchOf(t.id).filter(x => x.id !== t.id).slice(0, 1) : []; // 整筆的雜費、賣出金額記在這顆的話，移給同一批的下一顆
    await put({ txs: [{ ...t, deleted: true }, ...next.map(x => ({ ...x, fee: t.fee ?? x.fee ?? null, sale: t.sale ?? x.sale ?? null }))] }); close(); toast('已刪除這筆紀錄', ['復原', () => put({ txs: [t, ...next] })]);
  },
  'del-item': d => { const i = D.byId.get(d.id), n = D.txs.filter(t => t.itemId === d.id).length; show('刪除品項', `<p>要刪除「${esc(i.name)}」${n ? `和它的 ${n} 筆紀錄` : ''}嗎？${n ? '統計裡的花費和用量也會少掉這些。' : ''}</p><div class="row"><button class="btn danger grow" data-act="del-item-go" data-id="${esc(d.id)}">刪除</button><button class="btn grow" data-act="item" data-id="${esc(d.id)}">不刪</button></div>`); },
  async 'del-item-go'(d) { const i = D.byId.get(d.id), l = D.txs.filter(t => t.itemId === d.id); await put({ items: [{ ...i, deleted: true }], txs: l.map(t => ({ ...t, deleted: true })) }); close(); toast(`已刪除「${i.name}」`, ['復原', () => put({ items: [i], txs: l })]); },
  'sort-cat': d => { ui.sortCat = ui.sortCat === d.c ? null : d.c; render(); $(`#list [data-act=sort-cat][data-c="${CSS.escape(d.c)}"]`)?.focus(); },
  st: d => { ui.st = ui.st === d.v ? '' : d.v; render(); }, cat: d => { ui.cat = d.v; render(); }, 'clear-f': () => { ui.st = ui.cat = ui.q = ''; render(); },
  'need-all': () => { ui.st = 'need'; ui.cat = ui.q = ''; render(); $('#all').scrollIntoView(); },
  coming: () => {
    const l = M.groupTx(D.txs.filter(t => !M.arrivedIn(t) && D.byId.has(t.itemId)).sort(M.sortTx)), name = t => D.byId.get(t.itemId);
    show('還沒到貨', `<ul class="panel need" style="border-color:var(--line)">${l.map(g => { const t = g[0]; return `<li><button class="name" style="text-align:left" data-act="${g.length > 1 ? 'edit-batch' : 'edit-tx'}" data-id="${esc(t.id)}"><b>${g.length > 1 ? '膠牙 ' + g.map(x => `${M.toothLabel(name(x))} × ${nf(x.qty)}`).join('、') : esc(name(t).name)}</b><br><span class="small muted">${dayLabel(t.date)}，${nf(g.reduce((a, x) => a + Number(x.qty), 0))}，${esc(t.arrived)}</span></button><span></span><button class="btn sm" data-act="arrive" data-ids="${g.map(x => esc(x.id)).join(' ')}">到貨了</button></li>`; }).join('')}</ul>`);
  },
  'buy-list': () => {
    const r = M.restock(D.items, D.stock), more = r.ordered ? `已經訂夠的 ${r.ordered} 項沒列進來。` : '';
    if (!r.list.length) return show('補貨清單', `<p>要補的都已經訂了。</p>`);
    show('補貨清單', `<p class="small muted">數量先抓補到警戒線的兩倍，可以直接改再複製。${more}</p><textarea id="buy-text" rows="${Math.min(12, r.list.length + 3)}" aria-label="補貨清單">${esc(buyText(r.list))}</textarea><div class="foot"><div class="row"><button class="btn main grow" data-act="copy-buy">複製</button>${navigator.share ? '<button class="btn grow" data-act="share-buy">分享</button>' : ''}</div></div>`);
  },
  async 'copy-buy'() { const t = $('#buy-text'); try { await navigator.clipboard.writeText(t.value); } catch { t.select(); document.execCommand('copy'); } toast('已複製，直接貼上就可以'); },
  'share-buy': () => { navigator.share({ text: $('#buy-text').value }).catch(() => {}); },
  'cat-edit': () => { ui.toCats = true; if (tab() === 'settings') render(); else location.hash = 'settings'; },
  'cat-ren': d => show('類別更改', `<form id="cat-ren" data-c="${esc(d.c)}" style="display:grid;gap:14px"><label class="f"><span>新的名稱</span><input name="name" value="${esc(d.c)}" maxlength="20" autocomplete="off"></label><p class="muted small">「${esc(d.c)}」底下的 ${D.goods.filter(i => catOf(i) === d.c).length} 個品項會一起改。</p><p class="err" hidden></p><div class="row catren"><button class="btn main grow">更改</button><button type="button" class="btn danger sm mini" data-act="cat-del" data-c="${esc(d.c)}" aria-label="刪除類別「${esc(d.c)}」">刪除</button></div></form>`, '[name=name]'),
  async 'cat-del'(d) {
    const n = D.goods.filter(i => catOf(i) === d.c).length, rest = allCats().filter(c => c !== d.c);
    if (!n) { const u = await moveCat(d.c, M.OTHER, rest); close(); return toast(`已刪除類別「${d.c}」`, ['復原', u]); }
    show('刪除類別', `<p>「${esc(d.c)}」還有 ${n} 個品項，要搬到哪一類？</p><label class="f"><span>搬到</span><select id="cat-to">${rest.map(c => `<option value="${esc(c)}"${c === M.OTHER ? ' selected' : ''}>${esc(c)}</option>`).join('')}</select></label><div class="row"><button class="btn danger grow" data-act="cat-del-go" data-c="${esc(d.c)}">搬過去並刪除</button><button class="btn grow" data-act="cat-ren" data-c="${esc(d.c)}">不刪</button></div>`);
  },
  async 'cat-del-go'(d) { const to = $('#cat-to').value, u = await moveCat(d.c, to, allCats().filter(c => c !== d.c)); close(); toast(`已刪除類別「${d.c}」，品項搬到「${to}」`, ['復原', u]); },
  'hide-hint': () => { sessionStorage.hint = 1; render(); },
  tmode: d => { hush(); keepCart(); ui.mode = d.v; if (d.v !== 'view') ui.last = d.v; ui.sel = null; render(); },
  'cart-clear': () => {
    keepCart();
    const n = sumOf(ui.cart), had = ui.cart.size || Object.keys(ui.cf).length;
    const snap = had ? { cart: new Map(ui.cart), cf: { ...ui.cf }, mode: ui.mode === 'view' ? ui.last : ui.mode } : null;
    clearCart(); render();
    if (snap) toast(n ? `已清掉剛剛點的 ${n} 顆` : '已取消填寫', ['復原', () => { ui.cart = snap.cart; ui.cf = snap.cf; ui.mode = snap.mode; render(); }]);
  },
  'cart-more': () => { const c = $('#cart'), p = $('[name^=price]', c); c.scrollIntoView({ block: 'start' }); if (p) { p.focus(); p.select(); } }, // 欄位在牙位圖下面，直接帶過去
  tooth: d => { const n = +d.n, k = ui.maker + n; if (ui.mode === 'view') return itemSheet(M.toothId(n, ui.maker)); keepCart(); ui.cart.set(k, (ui.cart.get(k) || 0) + 1); render(); $(`.t[data-n="${n}"]`)?.focus({ preventScroll: true }); },
  tmaker: d => { hush(); keepCart(); ui.maker = d.v; ui.sel = null; render(); },
  'cart-less': d => { const k = d.n, v = ui.cart.get(k) - 1; keepCart(); v > 0 ? ui.cart.set(k, v) : ui.cart.delete(k); render(); },
  'tooth-safe': () => { const m = ui.maker, n = M.MAKERS[m]; show(`${n} ${m} 膠牙警戒線`, `<form id="tsafe" data-m="${m}" style="display:grid;gap:14px"><label class="f"><span>${n}每個牙位低於幾顆要提醒</span><input name="safe" inputmode="decimal" value="${esc(Store.pref(M.safeKey(m)) ?? '')}" placeholder="空白就不提醒"></label><div class="chips"><label><input type="radio" name="scope" value="used" checked>${n}記過的牙位，之後新記的也套用</label><label><input type="radio" name="scope" value="all">${n}全部 32 個牙位</label></div><p class="muted small">只改${n}，${M.MAKERS[m === 'O' ? 'T' : 'O']}要在上面切過去另外設定。個別牙位要不一樣，點牙位後按「修改警戒線與備註」。</p><p class="err" hidden></p><button class="btn main">套用</button></form>`, '[name=safe]'); },
  ltype: d => { ui.logType = d.v; ui.logLimit = 80; render(); }, 'clear-log': () => { ui.logType = ''; ui.logQ = ''; ui.logLimit = 80; render(); }, more: () => { ui.logLimit += 80; render(); }, period: d => { ui.period = d.v; render(); }, 'stat-cat': d => { if (d.v === M.TOOTH_CAT) { location.hash = 'teeth'; return; } ui.cat = d.v; ui.st = ''; ui.q = ''; location.hash = 'stock'; },
  step: d => { const i = $('#rec').elements.qty, v = parseNum(i.value) || 0; const neg = $('#rec').dataset.type === 'adjust' && !rAbs($('#rec')); i.value = neg ? M.round(v + +d.v) : Math.max($('#rec').dataset.type === 'adjust' ? 0 : 1, M.round(v + +d.v)); syncRec(); },
  // 單價：自己填過的不動，只有空白或自動帶出來的才換成這個品項上次的單價
  pick: d => { pickId = d.id; drawPick(); const f = $('#rec'), p = f.elements.price; if (!f.dataset.tx && (p.dataset.auto || !p.value)) { p.value = lastOf(d.id); p.dataset.auto = '1'; } if (f.dataset.type === 'adjust' && !f.dataset.tx) f.elements.qty.value = D.stock(d.id).stock; syncRec(); },
  unpick: () => { const i = pickId && getItem(pickId); if ($('#rec')?.dataset.tx && M.isTooth(i)) { rTeeth = true; rMaker = M.makerOf(i); } pickId = null; drawPick('', true); syncRec(); }, create: d => createInline(d.name),
  'rt-open': () => { rTeeth = true; drawPick(); syncRec(); },
  'rt-close': () => { rTeeth = false; rCart.clear(); drawPick('', true); syncRec(); },
  'rt-maker': d => { rMaker = d.v; drawPick(); syncRec(); },
  'rt-tooth': d => { const n = +d.n, k = rMaker + n, f = $('#rec'); if (f.dataset.type === 'adjust' || f.dataset.tx) return acts.pick({ id: M.toothId(n, rMaker) }); rCart.set(k, (rCart.get(k) || 0) + 1); drawPick(); syncRec(); $(`[data-act="rt-tooth"][data-n="${n}"]`)?.focus(); },
  'rt-less': d => { const v = rCart.get(d.k) - 1; v > 0 ? rCart.set(d.k, v) : rCart.delete(d.k); drawPick(); syncRec(); },
  async 'create-ok'(d) {
    const b = $('#newitem'), g = n => $(`[name=${n}]`, b).value.trim(), safe = parseNum(g('nsafe')), no = (msg, n) => { const e = $('#nerr'); e.textContent = msg; e.hidden = false; $(`[name="${n}"]`, b).focus(); };
    if (Number.isNaN(safe) || safe < 0) return no('警戒線要填 0 以上的數字，不提醒就留空白。', 'nsafe');
    const c = readCat(b, 'ncat'); if (c.err) return no(c.err, 'ncat-new'); if (c.add) await addCat(c.cat);
    const i = { id: M.uid(), code: M.nextCode(D.goods), name: d.name, cat: c.cat, safe, opening: 0, note: '' }; await put({ items: [i] }); pickId = i.id; drawPick(); syncRec();
  },
  'save-next': () => saveRec($('#rec'), true),
  'undo-ask': () => { const at = state.meta.snapshot.at, n = D.txs.filter(t => (t.updatedAt || 0) > at + 60000).length; show('復原上次匯入', `<p>會回到匯入前的樣子。${n ? `匯入之後又新增或修改過的 ${n} 筆紀錄也會一起消失，` : ''}復原後不能再改回來。</p><div class="row"><button class="btn danger grow" data-act="undo-import">復原</button><button class="btn grow" data-act="close">不要復原</button></div>`); },
  export: () => doExport(), 'export-force': () => { close(); return doExport(true); },
  'export-share'() {
    const p = pendingExport; if (!p) return;
    // 同步呼叫 navigator.share 才能保留 Safari 的點擊手勢
    navigator.share({ files: [p.file] }).then(async () => {
      pendingExport = null; await setMeta('lastExport', Date.now()); close(); render(); toast(`已匯出 ${p.name}`);
    }, async e => {
      if (e?.name === 'AbortError') return;
      try { dlFile(p.file, p.name); pendingExport = null; await setMeta('lastExport', Date.now()); close(); render(); toast(`已匯出 ${p.name}`); }
      catch (err) { toast('匯出失敗：' + err.message); }
    });
  },
  async 'export-dl'() { const p = pendingExport; if (!p) return; dlFile(p.file, p.name); pendingExport = null; await setMeta('lastExport', Date.now()); close(); render(); toast(`已匯出 ${p.name}`); },
  import: doImport, 'import-go': goImport, 'undo-import': undoImport,
  theme: d => { try { d.v ? localStorage.setItem('dm-theme', d.v) : localStorage.removeItem('dm-theme'); } catch {} window.applyTheme ? window.applyTheme(d.v) : (d.v ? document.documentElement.dataset.theme = d.v : delete document.documentElement.dataset.theme); render(); },
  wipe: () => show('清除全部資料', `<p>會刪掉${acct ? '帳號裡的所有品項、膠牙和紀錄，其他登入的裝置也會一起清掉' : '這台裝置上的所有品項、膠牙和紀錄'}，刪了就救不回來。建議先匯出一份 Excel。</p><div class="row"><button class="btn grow" data-act="export">先匯出 Excel</button><button class="btn danger grow" data-act="wipe-go">全部刪除</button></div>`),
  async 'wipe-go'() { await setMeta('snapshot', undefined); if (acct) { await replaceAll({ items: [], txs: [] }); await Store.setPrefs({ toothSafe: null, toothSafeT: null, cats: null, order: null }); } else await Store.empty(Store.GUEST); clearCart(); close(); render(); toast('已清除全部資料'); },
  reload: () => location.reload(), update: () => { checkUpdate(); }, refresh: () => { refresh(); },
  'sign-in': () => { Cloud.signIn().then(m => { if (m) setGate('out', { msg: m }); }).catch(e => { console.error(e); setGate('out', { msg: '登入沒有成功，請再試一次。' }); }); },
  guest: () => { ls.set('dm-mode', 'guest'); location.reload(); }, 'to-login': () => { ls.del('dm-mode'); location.reload(); },
  sync: () => { syncNow(); }, 'share-url': () => { shareURL(); }, 'copy-url': () => { copyURL('已複製網址，打開 Safari 或 Chrome 貼上'); }, // 不等它做完，這段時間別的按鈕照樣能按
  'sign-out': () => { const n = Cloud.status().pending; show('登出', `<p>${n ? `<b class="neg">還有 ${n} 筆沒有上傳，現在登出會不見。</b>請先連上網路，等設定頁顯示「已經全部同步」再登出。` : '這台裝置上的資料會清掉，雲端的還在，再登入就會回來。'}</p><div class="row"><button class="btn ${n ? 'danger' : 'main'} grow" data-act="sign-out-go">${n ? '還是要登出' : '登出'}</button><button class="btn grow" data-act="close">取消</button></div>`); },
  async 'sign-out-go'() { const had = Store.isAccount(); userTurn = Infinity; acct = null; ls.del('dm-mode'); ls.del('dm-user'); await Cloud.signOut(); if (had) await Store.destroy(); location.reload(); },
  'move-ask': () => show('搬進帳號', `<p>這台裝置上有沒登入時記的 ${guestInfo.items} 個品項、${guestInfo.txs} 筆紀錄，要搬進 ${esc(acct.email)} 嗎？</p><p class="muted small">帳號裡有同名的品項會合成一項，期初庫存以帳號裡的為準。</p><div class="row"><button class="btn main grow" data-act="move-go">搬進帳號</button><button class="btn grow" data-act="move-no">先不要</button></div>`),
  'move-no': () => { ls.set('dm-moved:' + acct.uid, guestInfo.sig); close(); },
  async 'move-go'() { const r = M.mergeGuest(state, guestInfo.data); for (const k of ['toothSafe', 'toothSafeT', 'cats', 'order']) if (Store.pref(k) == null) { const v = guestInfo.data.prefs.find(p => p.id === 'main')?.[k] ?? guestInfo.data.meta.find(x => x.k === k)?.v; if (v != null) await Store.setPref(k, v); } await put(r); ls.set('dm-moved:' + acct.uid, guestInfo.sig); show('搬好了', `<p>搬進 ${r.items.length} 個新品項、${r.txs.length} 筆紀錄。要清掉沒登入時存在這台裝置的那份嗎？帳號裡的不受影響。</p><div class="row"><button class="btn main grow" data-act="move-clear">清掉舊的那份</button><button class="btn grow" data-act="close">先留著</button></div>`); },
  async 'move-clear'() { await Store.empty(Store.GUEST); await peekGuest(); close(); render(); toast('已清掉舊的那份'); },
  async install() { const p = ui.install; ui.install = null; p.prompt(); await p.userChoice; render(); },
};
let busy = false;
const lost = () => toast('資料庫斷線了，剛剛那筆還沒存。重新開啟後再記一次。', ['重新開啟', () => location.reload()]);
async function run(fn, ...a) { if (busy) return; busy = true; try { await fn(...a); } catch (e) { console.error(e); e?.lost ? lost() : toast('沒有存成功：' + (e?.message || e)); } finally { busy = false; } }
let upBusy = ''; // 正在檢查或手動更新，按鈕先停用
const redrawSet = () => { if (tab() === 'settings') softRender(); };
// 檢查一次並記下來；連不到網路就丟錯
async function look(r) {
  if (navigator.onLine === false) throw new Error('offline'); // 明知道沒網路就不用等
  await r.update();
  const w = r.installing || r.waiting, v = w ? await askVer(w) : null;
  ls.set('dm-check', JSON.stringify({ at: Date.now(), from: APP_VERSION, v })); redrawSet();
  return { w, v };
}
async function checkUpdate() {
  if (ui.newVer) return location.reload();
  const r = await navigator.serviceWorker?.getRegistration(); if (!r) return location.reload();
  if (upBusy) return; upBusy = 'update'; redrawSet();
  try {
    const { w, v } = await look(r);
    if (!w) toast(`已經是最新版 ${verText()}`); else if (!ui.newVer) toast(`找到${newText(v)}，下載好會在最上面提示。`); // 等回答的時候可能已經下載好、出現提示了
  } catch { toast('現在連不到網路，晚點再檢查。'); }
  finally { upBusy = ''; redrawSet(); }
}
// 手動更新：有新版就等它下載好換過去；沒有新版就請 sw.js 整份重新下載，全部下載好才換掉，沒網路什麼都不動
async function refresh() {
  if (ui.newVer) return location.reload();
  const r = await navigator.serviceWorker?.getRegistration(); if (!r?.active) return location.reload();
  if (upBusy) return; upBusy = 'refresh'; redrawSet();
  try {
    let w; try { ({ w } = await look(r)); } catch { return toast('現在連不到網路，晚點再更新。'); }
    if (ui.newVer) return location.reload();
    if (w ? await ready(w) : await redownload(r.active)) { if (!w) ls.set('dm-fresh', '1'); return location.reload(); }
    toast(w ? '新版還沒下載完，晚點再試一次。' : '網站檔案沒有下載完，晚點再試一次。現在的版本照樣能用。');
  } finally { upBusy = ''; redrawSet(); }
}
const ready = w => new Promise(ok => { const f = () => { if (w.state === 'activated') ok(true); else if (w.state === 'redundant') ok(false); }; w.addEventListener('statechange', f); f(); setTimeout(() => ok(false), 60000); });
const redownload = sw => new Promise(ok => { const c = new MessageChannel(); c.port1.onmessage = e => ok(e.data === true); setTimeout(() => ok(false), 60000); sw.postMessage('refresh', [c.port2]); });
// 問新版的 sw.js 它是第幾版、什麼時候上架；1.5 秒沒回答就不寫
const askVer = w => new Promise(ok => { const c = new MessageChannel(); c.port1.onmessage = e => ok(e.data); setTimeout(() => ok({}), 1500); w?.postMessage('version', [c.port2]); });
document.addEventListener('click', e => {
  if (e.target === sheet || e.target === askEl) return; // 點到視窗外面不關，要按「關閉」或小框裡的按鈕
  const b = e.target.closest('[data-act]'); if (b && EDITS.has(b.dataset.act) && b.closest('#sheet form')) dirty = true;
  if (b && acts[b.dataset.act]) run(acts[b.dataset.act], b.dataset);
});
document.addEventListener('keydown', e => {
  if (e.isComposing || e.keyCode === 229) return; // 注音、拼音選字按的 Enter 不算
  const t = e.target;
  if ((e.key === 'Enter' || e.key === ' ') && t.matches?.('.t')) { e.preventDefault(); run(acts.tooth, t.dataset); }
  else if (e.key === 'Enter' && t.id === 'pq') { e.preventDefault(); if (t.value.trim()) pickFirst(t.value.trim()); }
  else if (e.key === 'Enter' && t.matches?.('#newitem input')) { e.preventDefault(); $('#newitem [data-act=create-ok]').click(); }
});
document.addEventListener('input', e => {
  const t = e.target;
  if (t.id === 'q') { ui.q = t.value; $('#list').innerHTML = stockList(); }
  else if (t.id === 'lq') { ui.logQ = t.value; ui.logLimit = 80; $('#loglist').innerHTML = logList(); }
  else if (t.id === 'pq') fillPick(t.value);
  else if (t.name === 'imode') { imp.mode = t.value; drawImport(); }
  else if (t.name === 'iback') { imp.back = t.checked; drawImport(); }
  else if (t.matches('select[data-cat]')) { const n = t.nextElementSibling; n.hidden = t.value !== '__new'; if (!n.hidden) n.focus(); }
  else if (t.closest('#cart')) { if (/^(price|arrivedOn)/.test(t.name)) delete t.dataset.auto; syncCart(); }
  else if (t.closest('#rec')) { if (/^(price|arrivedOn)/.test(t.name)) delete t.dataset.auto; if (t.name === 'type') { const f = $('#rec'); f.elements.qty.value = t.value === 'adjust' && pickId ? D.stock(pickId).stock : f.dataset.type === 'adjust' ? 1 : f.elements.qty.value; } syncRec(); if (t.name === 'type' && rTeeth && !pickId) { if (t.value === 'adjust') rCart.clear(); drawPick(); } }
});
document.addEventListener('submit', e => {
  e.preventDefault(); const f = e.target;
  if (f.id === 'rec') run(saveRec, f); else if (f.id === 'item-form') run(saveItem, f);
  else if (f.id === 'cart') run(saveCart, f);
  else if (f.id === 'cat-add') run(async () => {
    const v = f.elements.name.value.trim().replace(/\s+/g, ' '), err = catErr(v); if (err) return fail(f, err, 'name');
    await addCat(v); f.elements.name.value = ''; $('.err', f).hidden = true; toast(`已新增類別「${v}」`); $('#cat-add [name=name]')?.focus();
  });
  else if (f.id === 'cat-ren') run(async () => {
    const old = f.dataset.c, v = f.elements.name.value.trim().replace(/\s+/g, ' '); if (v === old) return close();
    const err = catErr(v, old); if (err) return fail(f, err, 'name');
    const u = await moveCat(old, v, allCats().map(c => c === old ? v : c)); close(); toast(`已更改為「${v}」`, ['復原', u]);
  });
  else if (f.id === 'tsafe') run(async () => {
    const v = parseNum(f.elements.safe.value); if (Number.isNaN(v) || v < 0) return fail(f, '要填 0 以上的數字，不提醒就留空白。', 'safe');
    const m = f.dataset.m, l = f.elements.scope.value === 'all' ? M.TEETH.map(n => tooth(n, m)) : D.teeth.filter(i => M.makerOf(i) === m); await Store.setPref(M.safeKey(m), v); await put({ items: l.map(i => ({ ...i, safe: v })) }); close(); toast('已套用警戒線');
  });
});
addEventListener('hashchange', () => { if (gate) return; close(); keepCart(); if (!ui.cart.size) clearCart(); render(); }); // 點到一半的牙位換分頁也留著
addEventListener('beforeinstallprompt', e => { e.preventDefault(); ui.install = e; if (tab() === 'settings') render(); });
onChange(src => {
  if (gate) return;
  if (src === 'remote') softRender(); else { keepCart(); render(); }
  if (sheet.open && sheet.dataset.item) { derive(); const y = sheet.scrollTop; itemSheet(sheet.dataset.item, +(sheet.dataset.limit || 30)); sheet.scrollTop = y; } // 開著的品項頁跟著更新
});
// app 常常開著好幾天：回到畫面時換成今天的日期、確認資料庫還連著、順便看有沒有新版
let day = M.today(), looked = Date.now();
function newDay() {
  const t = M.today(); if (t === day) return;
  const f = $('#rec'); if (f && !f.dataset.tx && !f.dataset.many && f.elements.date.value === day) { f.elements.date.value = t; syncRec(); }
  day = t; softRender();
}
setInterval(newDay, 60000);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  newDay();
  if (!gate) Store.ping().catch(e => { if (!e.lost) return; sheet.open || ui.cart.size || typing() ? lost() : location.reload(); });
  if (Date.now() - looked > 36e5) { looked = Date.now(); navigator.serviceWorker?.getRegistration().then(r => r && look(r)).catch(() => {}); }
});

/* ---------- 啟動 ---------- */
try {
  const mode = ls.get('dm-mode'); let who = null; try { who = JSON.parse(ls.get('dm-user')); } catch {}
  if (!CFG || mode === 'guest') await useGuest();
  else {
    if (mode === 'account' && who?.uid) await useAccount(who); // 先用這台裝置存著的，沒網路也能馬上用
    else { gate = { st: 'out' }; await peekGuest(); render(); }
    connect();
  }
  if (!gate && new URLSearchParams(location.search).has('new')) { history.replaceState(null, '', location.pathname + '#stock'); recordSheet(); }
  navigator.storage?.persist?.();
} catch (e) { console.error(e); view.innerHTML = `<div class="panel empty"><h2>開不了資料庫</h2><p>這個瀏覽器不讓網頁存資料，常見原因是無痕模式。請用一般視窗開啟。</p></div>`; }
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  let had = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('sw.js').then(r => { if (had) return look(r).catch(() => {}); ls.set('dm-check', JSON.stringify({ at: Date.now(), from: APP_VERSION, v: null })); }).catch(console.error); // 打開就檢查一次；第一次打開剛下載好，本來就是最新
  navigator.serviceWorker.addEventListener('controllerchange', async () => { if (!had) { had = true; return; } ui.newVer = await askVer(navigator.serviceWorker.controller); softRender(); }); // 最上面出現「有新版，點這裡更新」，設定分頁亮點
}
// 換成新版後第一次打開，說一聲現在是哪一版；第一次用的人不用說
const ver = ls.get('dm-ver');
if (ver !== APP_VERSION) { ls.set('dm-ver', APP_VERSION); if (ver || ls.get('dm-mode')) toast(`已更新到 ${verText()}`); }
else if (ls.get('dm-fresh')) toast(`已重新下載網站檔案，現在是 ${verText()}`);
ls.del('dm-fresh');
