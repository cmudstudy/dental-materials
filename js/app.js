import * as M from './model.js';
import * as Store from './store.js';
import * as Cloud from './cloud.js';
import { archSVG } from './arch.js';
import { buildWorkbook, parseWorkbook, planImport } from './excel.js';

const { state, put, setMeta, replaceAll, onChange } = Store;
const APP_VERSION = '1.6.2';
const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = n => 'NT$' + M.round(n).toLocaleString('en-US');
const nf = n => M.round(n).toLocaleString('en-US');
const WD = '日一二三四五六';
const dayLabel = s => { const [y, m, d] = s.split('-').map(Number); const w = WD[new Date(y, m - 1, d).getDay()]; return `${y === new Date().getFullYear() ? '' : y + '/'}${m}/${d}（${w}）`; };
const sheet = $('#sheet'), view = $('#view');

/* ---------- 衍生資料 ---------- */
let D;
function derive() {
  const items = M.live(state.items).map(i => M.isTooth(i) ? { ...i, maker: M.makerOf(i), name: '膠牙 ' + M.toothLabel(i) } : i), txs = M.live(state.txs), sm = M.stockMap(items, txs);
  const byId = new Map(items.map(i => [i.id, i]));
  const stock = id => sm.get(id) || { stock: 0, coming: 0, used: 0 };
  const status = i => M.statusOf(i, stock(i.id).stock);
  const goods = items.filter(i => !M.isTooth(i)).sort((a, b) => String(a.code).localeCompare(String(b.code), 'en', { numeric: true }));
  D = { items, txs, byId, stock, status, goods, teeth: items.filter(M.isTooth) };
}
// 類別：allCats＝設定裡排好的整份清單；cats＝有品項的那些（庫存分頁的標籤和分組用）
const catOf = i => i.cat || M.OTHER;
const allCats = () => M.catList(Store.pref('cats'), D.goods);
const cats = () => { const used = new Set(D.goods.map(catOf)); return allCats().filter(c => used.has(c)); };
const saveCats = l => Store.setPref('cats', l);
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

/* ---------- 分頁 ---------- */
const TABS = [
  ['stock', '庫存', '<path d="M4 8l8-4 8 4v8l-8 4-8-4z"/><path d="M4 8l8 4 8-4M12 12v8"/>'],
  ['teeth', '膠牙', '<path d="M12 6.500C10 4 5.500 4 5 8.500c-.4 3.500 1.500 5 2 8.500.3 2 .8 3.500 2 3.500 1.600 0 1.200-5 3-5s1.400 5 3 5c1.200 0 1.700-1.500 2-3.500.5-3.500 2.400-5 2-8.500C18.500 4 14 4 12 6.500z"/>'],
  ['log', '紀錄', '<path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"/>'],
  ['stats', '統計', '<path d="M5 20v-7M12 20V5M19 20v-11"/>'],
  ['settings', '設定', '<path d="M4 7h9M19 7h1M4 17h1M11 17h9"/><circle cx="16" cy="7" r="2.500"/><circle cx="8" cy="17" r="2.500"/>'],
];
const ui = { q: '', cat: '', st: '', mode: 'view', cart: new Map(), cartDate: '', logType: '', logQ: '', logLimit: 80, period: '6', sel: null, maker: 'O' };
const tab = () => { const h = location.hash.slice(1); return TABS.some(t => t[0] === h) ? h : 'stock'; };
let lastTab;
function render() {
  document.body.classList.toggle('gated', !!gate);
  if (gate) { view.innerHTML = vGate(); lastTab = 'gate'; return; }
  derive();
  const t = tab();
  $('#tabs').innerHTML = TABS.map(([k, n, p]) => `<a href="#${k}"${k === t ? ' aria-current="page"' : ''}><svg viewBox="0 0 24 24" aria-hidden="true">${p}</svg>${n}${k === 'settings' && acct && Cloud.status().err ? '<i class="dot" aria-label="同步有問題"></i>' : ''}</a>`).join('');
  view.innerHTML = { stock: vStock, teeth: vTeeth, log: vLog, stats: vStats, settings: vSettings }[t]();
  $('#fab').hidden = t === 'teeth' || t === 'settings';
  if (lastTab !== t) { scrollTo(0, 0); lastTab = t; }
  if (ui.toCats && t === 'settings') { ui.toCats = false; $('#cats').scrollIntoView(); }
}

/* ---------- 庫存 ---------- */
const badge = s => `<span class="st ${s}">${M.STATUS_LABEL[s]}</span>`;
function gauge(i, s) {
  const n = D.stock(i.id).stock, safe = Number(i.safe) || 0, max = Math.max(safe * 2, n, 1);
  return `<div class="gauge ${s}" aria-hidden="true"><i style="width:${Math.max(0, Math.min(100, n / max * 100))}%"></i>${safe ? `<u style="left:${safe / max * 100}%"></u>` : ''}</div>`;
}
const subOf = i => [i.brand, i.spec].filter(Boolean).map(esc).join('，');
function itemRow(i) {
  const s = D.status(i), { stock, coming } = D.stock(i.id), sub = subOf(i);
  return `<li><button class="name" data-act="item" data-id="${esc(i.id)}">${esc(i.name)}${sub ? `<span class="sub">${sub}</span>` : ''}</button>
<div class="qty ${s}"><b>${nf(stock)}</b></div>
<div class="meter">${badge(s)}${gauge(i, s)}${coming ? `<span class="small muted">還有 ${nf(coming)} 未到貨</span>` : ''}</div>
<div class="acts"><button class="btn sm" data-act="use1" data-id="${esc(i.id)}" aria-label="${esc(i.name)} 消耗 1">用 1</button><button class="btn sm" data-act="record" data-type="in" data-id="${esc(i.id)}" aria-label="${esc(i.name)} 新增">新增</button></div></li>`;
}
function vStock() {
  if (acct && !D.goods.length && !D.teeth.length && !Cloud.status().ready && Cloud.status().online) return '<div class="top"><h1>庫存</h1></div><p class="muted">正在從雲端讀取…</p>';
  if (!D.goods.length && !D.teeth.length) return `<div class="top"><h1>庫存</h1></div>
<div class="panel empty"><h2>還沒有任何牙材</h2><p>記第一筆時可以直接打品名建立品項；已經有 Excel 或原本的試算表，也可以整份匯入。</p>
<div class="row"><button class="btn main" data-act="new-item">新增品項</button><button class="btn" data-act="import">匯入 Excel</button></div></div>`;
  const n = { out: 0, low: 0, ok: 0, idle: 0 }; D.goods.forEach(i => n[D.status(i)]++);
  const need = D.goods.filter(i => ['out', 'low'].includes(D.status(i))).sort((a, b) => D.stock(a.id).stock - D.stock(b.id).stock || (b.safe - a.safe));
  const tn = D.teeth.filter(i => ['out', 'low'].includes(D.status(i)));
  const coming = D.items.filter(i => D.stock(i.id).coming > 0).length;
  return `<div class="top"><h1>庫存</h1><button class="link" data-act="new-item">新增品項</button></div>${backupHint()}
<div class="panel pad"><div class="dist" aria-hidden="true">${['out', 'low', 'ok', 'idle'].map(k => n[k] ? `<i class="${k}" style="flex:${n[k]}"></i>` : '').join('')}</div>
<div class="chips" role="group" aria-label="依狀態篩選">${['out', 'low', 'ok', 'idle'].map(k => k === 'idle' && !n[k] ? '' : `<button data-act="st" data-v="${k}" aria-pressed="${ui.st === k}">${badge(k)}<b>${n[k]}</b></button>`).join('')}</div>
${tn.length || coming ? `<p class="small" style="margin-top:12px">${tn.length ? `膠牙有 ${tn.length} 個牙位要補：<a class="link" href="#teeth">${tn.slice(0, 6).map(M.toothLabel).join('、')}${tn.length > 6 ? '…' : ''}</a>　` : ''}${coming ? `<button class="link" data-act="coming">${coming} 項還沒到貨</button>` : ''}</p>` : ''}</div>
${need.length ? `<section><h2 style="margin-bottom:8px">要補貨</h2><ul class="panel need">${need.slice(0, 5).map(i => `<li><button class="name" style="text-align:left;font-weight:600" data-act="item" data-id="${esc(i.id)}">${esc(i.name)}</button><span class="small">剩 <b class="${D.stock(i.id).stock <= 0 ? 'neg' : ''}">${nf(D.stock(i.id).stock)}</b>，警戒線 ${nf(i.safe)}</span><button class="btn sm" data-act="record" data-type="in" data-id="${esc(i.id)}" aria-label="${esc(i.name)} 新增">新增</button></li>`).join('')}${need.length > 5 ? `<li><button class="link" style="text-align:left" data-act="need-all">看全部 ${need.length} 項</button></li>` : ''}</ul></section>` : ''}
<section id="all"><h2 style="margin-bottom:8px">全部品項</h2><input type="search" id="q" placeholder="找品名、品牌、規格" aria-label="搜尋品項" value="${esc(ui.q)}">
<div class="chips scroll" style="margin-top:10px" role="group" aria-label="依類別篩選"><button data-act="cat" data-v="" aria-pressed="${!ui.cat}">全部</button>${cats().map(c => `<button data-act="cat" data-v="${esc(c)}" aria-pressed="${ui.cat === c}">${esc(c)}</button>`).join('')}<button data-act="cat-edit" class="edit">編輯</button></div>
<div id="list">${stockList()}</div></section>`;
}
const hit = (i, q) => !q || M.normName([i.code, i.name, i.brand, i.spec, i.note, i.cat].join(' ')).includes(M.normName(q));
function stockList() {
  const l = D.goods.filter(i => (!ui.cat || catOf(i) === ui.cat) && (!ui.st || D.status(i) === ui.st || (ui.st === 'need' && ['out', 'low'].includes(D.status(i)))) && hit(i, ui.q));
  if (!l.length) return `<p class="muted" style="padding:22px 2px">${D.goods.length ? '沒有符合的品項。<button class="link" data-act="clear-f">清除篩選</button>' : '還沒有品項。'}</p>`;
  return cats().filter(c => l.some(i => catOf(i) === c)).map(c => { const x = l.filter(i => catOf(i) === c); return `<div class="cat"><h3 style="font-size:1rem">${esc(c)}</h3><span class="small muted">${x.length} 項</span></div><ul class="panel items">${x.map(itemRow).join('')}</ul>`; }).join('');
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
  const needOf = k => M.TEETH.map(n => tooth(n, k)).filter(i => D.byId.has(i.id) && ['out', 'low'].includes(D.status(i)));
  const need = needOf(m), rec = ui.mode !== 'view';
  const pend = [...ui.cart.values()].reduce((a, b) => a + b, 0);
  const shown = list.filter(i => D.byId.has(i.id) && (D.stock(i.id).stock || D.stock(i.id).used || D.stock(i.id).coming || i.safe != null));
  return `<div class="top"><h1>膠牙</h1><button class="link" data-act="tooth-safe">設定警戒線</button></div>
<div class="seg maker" role="group" aria-label="廠別" style="max-width:420px;margin-bottom:10px">${Object.entries(M.MAKERS).map(([k, n]) => `<button data-act="tmaker" data-v="${k}" aria-pressed="${m === k}">${n} ${k}${needOf(k).length ? `<i class="dot" aria-label="${n}有牙位要補"></i>` : ''}</button>`).join('')}</div>
<div class="seg" role="group" aria-label="模式" style="max-width:420px;margin-bottom:16px">${[['view', '看庫存'], ['out', '記消耗'], ['in', '記新增']].map(([k, n]) => `<button data-act="tmode" data-v="${k}" aria-pressed="${ui.mode === k}">${n}</button>`).join('')}</div>
<div class="teethgrid"><div><div class="arch">${archSVG(n => { const i = tooth(n); return { stock: D.stock(i.id).stock, status: D.status(i), pending: ui.cart.get(m + n) }; }, ui.sel, m)}
<div class="mid">${rec ? `<span class="muted small">點牙位，點一下加 1</span><b>${pend}</b><span class="muted small">這次要${ui.mode === 'in' ? '新增' : '消耗'}的顆數</span>` : `<span class="muted small">${M.MAKERS[m]} ${m} 庫存共</span><b>${nf(total)}</b><span class="muted small">顆，${M.MAKERS[other]} ${other} 有 ${nf(sum(other))} 顆</span>${need.length ? `<span class="st ${need.some(i => D.status(i) === 'out') ? 'out' : 'low'}" style="margin-top:4px">${need.length} 個牙位要補</span>` : ''}`}</div>
<span class="side" style="left:0">右</span><span class="side" style="right:0">左</span></div></div>
<div>${rec ? cartForm() : `<h2 style="margin-bottom:8px">${M.MAKERS[m]}各牙位</h2>${shown.length ? `<div class="panel" style="overflow-x:auto"><table><tr><th>牙位</th><th class="r">庫存</th><th class="r">已用</th><th class="r">警戒線</th><th>狀態</th></tr>${shown.map(i => { const s = D.stock(i.id); return `<tr><td><button class="link" data-act="tooth" data-n="${i.tooth}">${M.toothLabel(i)}</button> <span class="small muted tn">${M.toothName(i.tooth)}</span></td><td class="r"><b>${nf(s.stock)}</b>${s.coming ? `<br><span class="small muted">未到 ${nf(s.coming)}</span>` : ''}</td><td class="r">${nf(s.used)}</td><td class="r">${i.safe ?? '無'}</td><td>${badge(D.status(i))}</td></tr>`; }).join('')}</table></div>` : `<div class="panel empty"><h2>還沒有${M.MAKERS[m]}膠牙紀錄</h2><p>買了膠牙就按「記新增」，在圖上點牙位，一次可以記好幾顆。上面可以切換原廠 O、副廠 T，同一次可以兩廠混著記。</p><div class="row"><button class="btn main" data-act="tmode" data-v="in">記新增</button></div></div>`}`}</div></div>`;
}
function cartForm() {
  const buy = ui.mode === 'in', n = [...ui.cart.values()].reduce((a, b) => a + b, 0);
  return `<form id="cart" class="panel pad cart"><div class="chips">${ui.cart.size ? [...ui.cart].map(([k, v]) => `<button type="button" data-act="cart-less" data-n="${k}" aria-label="${k} 減 1 顆">${k} × ${v} <span aria-hidden="true">−</span></button>`).join('') : `<span class="muted">先在圖上點要記${buy ? '新增' : '消耗'}的牙位。</span>`}</div>
<div class="grid2"><label class="f"><span>日期</span><input type="date" name="date" required value="${ui.cartDate || M.today()}"></label>${buy
    ? `<label class="f"><span>單價（可不填）</span><input name="price" inputmode="decimal" value="${esc(ui.cartPrice ?? '')}"></label><label class="f"><span>購買通路</span><input name="vendor" list="vendors" value="${esc(ui.cartVendor ?? '')}"></label><label class="f"><span>到貨</span><select name="arrived">${M.ARRIVED.map(a => `<option${a === ui.cartArr ? ' selected' : ''}>${a}</option>`).join('')}</select></label>`
    : `<label class="f"><span>用途</span><select name="use"><option value="">不填</option>${M.USES.map(a => `<option${a === ui.cartUse ? ' selected' : ''}>${a}</option>`).join('')}</select></label><label class="f" data-sale${ui.cartUse === M.SALE ? '' : ' hidden'}><span>賣出金額（整筆，可不填）</span><input name="sale" inputmode="decimal" value="${esc(ui.cartSale ?? '')}" autocomplete="off"></label>`}</div>
<label class="f"><span>說明（可不填）</span><input name="note" value="${esc(ui.cartNote ?? '')}"></label>${vendorList()}<p class="err" hidden></p>
<div class="row"><button class="btn main grow" ${n ? '' : 'disabled'}>儲存${n ? ` ${n} 顆` : ''}</button><button type="button" class="btn" data-act="tmode" data-v="view">取消</button></div></form>`;
}
const vendorList = () => `<datalist id="vendors">${vendors().map(v => `<option value="${esc(v)}">`).join('')}</datalist>`;
function keepCart() { const f = $('#cart'); if (!f) return; const g = k => f.elements[k]?.value; ui.cartDate = g('date'); ui.cartNote = g('note'); if (f.elements.price) { ui.cartPrice = g('price'); ui.cartVendor = g('vendor'); ui.cartArr = g('arrived'); } else { ui.cartUse = g('use'); ui.cartSale = g('sale'); } }

/* ---------- 紀錄 ---------- */
const signed = t => t.type === 'in' ? '+' + nf(t.qty) : t.type === 'out' ? '−' + nf(t.qty) : M.isCount(t) ? '＝' + nf(t.count) : (t.qty < 0 ? '−' : '+') + nf(Math.abs(t.qty));
const shortDay = s => { const [, m, d] = s.split('-').map(Number); return `${m}/${d}`; };
function txRow(t, withName = true) {
  const i = D.byId.get(t.itemId); if (!i) return '';
  const wait = t.type === 'in' && (t.arrived || '已到貨') !== '已到貨';
  const bits = [withName ? '' : dayLabel(t.date), M.isCount(t) ? '盤點數到' : M.TX_LABEL[t.type], t.use, t.vendor, t.type === 'in' && t.price != null ? money(M.txTotal(t)) : '', t.type === 'out' && t.sale != null ? '賣 ' + money(t.sale) : '', t.type === 'in' && t.arrivedOn && t.arrivedOn !== t.date ? shortDay(t.arrivedOn) + ' 到貨' : '', t.note].filter(Boolean).map(esc).join('，');
  return `<li><button data-act="edit-tx" data-id="${esc(t.id)}"><span>${withName ? `<b>${esc(i.name)}</b><br>` : ''}<span class="d">${bits}</span> ${wait ? `<span class="tag">${esc(t.arrived)}</span>` : ''} ${t.paid === '未付款' ? '<span class="tag">未付款</span>' : ''}</span><span class="q">${signed(t)}<small class="muted" style="font-weight:400;margin-left:2px">${esc(i.unit || '')}</small></span></button></li>`;
}
function vLog() {
  return `<div class="top"><h1>紀錄</h1></div><div class="seg" role="group" aria-label="類型" style="max-width:460px">${[['', '全部'], ['out', '消耗'], ['in', '新增'], ['adjust', '盤點']].map(([k, n]) => `<button data-act="ltype" data-v="${k}" aria-pressed="${ui.logType === k}">${n}</button>`).join('')}</div>
<input type="search" id="lq" style="margin-top:10px" placeholder="找品名、通路、說明，或 2026-12" aria-label="搜尋紀錄" value="${esc(ui.logQ)}"><div id="loglist">${logList()}</div>`;
}
function logList() {
  const q = M.normName(ui.logQ), all = D.txs.filter(t => (!ui.logType || t.type === ui.logType) && (!q || M.normName([D.byId.get(t.itemId)?.name, t.vendor, t.note, t.use, t.date, t.date.replaceAll('-', '/'), t.arrived, t.paid].join(' ')).includes(q))).filter(t => D.byId.has(t.itemId)).sort(M.sortTx);
  if (!all.length) return `<p class="muted" style="padding:24px 2px">${D.txs.length ? '沒有符合的紀錄。' : '還沒有紀錄。按「記一筆」開始。'}</p>`;
  let day = '', h = '';
  for (const t of all.slice(0, ui.logLimit)) { if (t.date !== day) { h += `${day ? '</ul>' : ''}<h2 class="day">${dayLabel(t.date)}</h2><ul class="panel log">`; day = t.date; } h += txRow(t); }
  return h + '</ul>' + (all.length > ui.logLimit ? `<p style="margin-top:14px"><button class="btn" data-act="more">再看 80 筆（共 ${all.length} 筆）</button></p>` : '');
}

/* ---------- 統計 ---------- */
function vStats() {
  const now = M.today().slice(0, 7), n = Number(ui.period), from = n ? M.addMonths(now, 1 - n) : '';
  const s = M.stats(D.items, D.txs, from);
  const head = `<div class="top"><h1>統計</h1></div><div class="seg" role="group" aria-label="期間" style="max-width:460px">${[['1', '本月'], ['6', '6 個月'], ['12', '12 個月'], ['0', '全部']].map(([k, l]) => `<button data-act="period" data-v="${k}" aria-pressed="${ui.period === k}">${l}</button>`).join('')}</div>`;
  if (!D.txs.length) return head + `<div class="panel empty" style="margin-top:18px"><h2>還沒有資料可以統計</h2><p>記了購買或消耗之後，這裡會算出花費和用量。</p></div>`;
  let ms = [];
  if (n !== 1) { if (n) for (let k = 1 - n; k <= 0; k++) ms.push(M.addMonths(now, k)); else { const ks = [...s.months.keys()].sort(); if (ks.length) for (let m = ks[0]; m <= (ks.at(-1) > now ? ks.at(-1) : now); m = M.addMonths(m, 1)) ms.push(m); ms = ms.slice(-24); } }
  const vals = ms.map(m => s.months.get(m) || 0), mx = Math.max(...vals, 1);
  const bars = (l, name, unit) => { const m = l[0]?.[1] || 1; return `<ul class="bars">${l.map(([k, v]) => `<li><span>${esc(name(k))}</span><b>${unit(k, v)}</b><i style="width:${v / m * 100}%"></i></li>`).join('')}</ul>`; };
  const nm = k => tName(D.byId.get(k));
  const skip = Math.ceil(ms.length / 12);
  return head + `<section class="panel pad"><dl class="figs" style="margin:0"><div><dt>花費</dt><dd>${money(s.spend)}</dd></div>${s.unpaid ? `<div><dt>其中還沒付款</dt><dd class="neg">${money(s.unpaid)}</dd></div>` : ''}${s.sales ? `<div><dt>賣出收入</dt><dd>${money(s.sales)}</dd></div><div><dt>扣掉賣出後淨花費</dt><dd>${money(s.net)}</dd></div>` : ''}<div><dt>消耗數量</dt><dd>${nf(s.usedTotal)}</dd></div></dl></section>
${ms.length > 1 ? `<section class="panel pad"><h2>每月花費</h2><div class="cols">${ms.map((m, k) => `<div tabindex="0" class="${vals[k] && (ms.length <= 6 || vals[k] === mx) ? '' : 'tip'}" aria-label="${m} ${money(vals[k])}"><i style="height:${vals[k] / mx * 100}%"><em>${money(vals[k])}</em></i></div>`).join('')}</div><div class="xl" aria-hidden="true">${ms.map((m, k) => `<span>${k % skip ? '' : `${+m.slice(5)}月${m.endsWith('-01') || !k ? `<br>${m.slice(0, 4)}` : ''}`}</span>`).join('')}</div>
<details><summary>看表格</summary><table><tr><th>月份</th><th class="r">花費</th></tr>${ms.map((m, k) => `<tr><td>${m}</td><td class="r">${money(vals[k])}</td></tr>`).join('')}</table></details></section>` : ''}
<div class="two"><section class="panel pad"><h2 style="margin-bottom:6px">用最多的</h2>${s.used.length ? bars(s.used.slice(0, 10), nm, (k, v) => nf(v)) : '<p class="muted">這段期間沒有消耗紀錄。</p>'}</section>
<section class="panel pad"><h2 style="margin-bottom:6px">花在哪一類</h2>${s.cat.length ? bars(s.cat, k => k, (k, v) => money(v)) : '<p class="muted">這段期間沒有購買紀錄。</p>'}</section></div>`;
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
<section class="panel pad"><h2>清除資料</h2><p class="muted small" style="margin:4px 0 12px">刪掉${acct ? '帳號裡' : '這台裝置上'}的 ${D.goods.length} 個品項、${D.txs.length} 筆紀錄。</p><button class="btn danger" data-act="wipe">清除全部資料</button></section>
<p class="muted small" style="margin-top:20px">版本 ${APP_VERSION}</p>`;
}

/* ---------- 類別 ---------- */
function vCats() {
  const l = allCats(), n = c => D.goods.filter(i => catOf(i) === c).length;
  return `<section class="panel pad" id="cats"><h2>類別</h2><p class="muted small" style="margin:4px 0 12px">拖右邊的 ≡ 或按箭頭調整順序，庫存分頁、選單和 Excel 都照這個順序。改名時底下的品項會一起改。</p>
<ul class="catlist" id="catlist">${l.map((c, k) => `<li data-c="${esc(c)}"><span class="cn"><b>${esc(c)}</b><span class="small muted">${n(c)} 項</span></span><span class="ops">
<button class="btn sm ar" data-act="cat-move" data-c="${esc(c)}" data-d="-1" aria-label="${esc(c)} 往上"${k ? '' : ' disabled'}>↑</button><button class="btn sm ar" data-act="cat-move" data-c="${esc(c)}" data-d="1" aria-label="${esc(c)} 往下"${k < l.length - 1 ? '' : ' disabled'}>↓</button>
${c === M.OTHER ? '<span class="small muted fx">固定</span>' : `<button class="btn sm" data-act="cat-ren" data-c="${esc(c)}">改名</button><button class="btn sm" data-act="cat-del" data-c="${esc(c)}">刪除</button>`}<span class="drag" role="presentation" title="拖拉排序">≡</span></span></li>`).join('')}</ul>
<form id="cat-add" style="margin-top:12px"><div class="row"><input name="name" class="grow" placeholder="新類別的名稱" maxlength="20" autocomplete="off" aria-label="新類別的名稱"><button class="btn">新增</button></div><p class="err" hidden></p></form></section>`;
}
// 改名、刪除都可以復原：記下原本的清單和品項
const catUndo = (l, items) => () => run(async () => { await saveCats(l); if (items.length) await put({ items }); });
async function moveCat(from, to, list) {
  const old = allCats(), items = D.goods.filter(i => catOf(i) === from);
  if (items.length) await put({ items: items.map(i => ({ ...i, cat: to })) });
  await saveCats(list); if (ui.cat === from) ui.cat = list.includes(to) ? to : '';
  return catUndo(old, items);
}
let drag = null;
document.addEventListener('pointerdown', e => {
  const h = e.target.closest?.('#catlist .drag'); if (!h) return;
  e.preventDefault(); const li = h.closest('li'); drag = { li, ul: li.parentNode, id: e.pointerId }; li.classList.add('dragging'); try { h.setPointerCapture(e.pointerId); } catch {}
});
document.addEventListener('pointermove', e => {
  if (!drag || e.pointerId !== drag.id || !drag.li.isConnected) return;
  const after = [...drag.ul.children].find(r => r !== drag.li && e.clientY < r.getBoundingClientRect().top + r.offsetHeight / 2);
  if ((after || null) !== drag.li.nextElementSibling) drag.ul.insertBefore(drag.li, after || null);
});
const dragEnd = e => {
  if (!drag || e.pointerId !== drag.id) return;
  const { li, ul } = drag; drag = null; li.classList.remove('dragging'); if (!li.isConnected) return;
  const l = [...ul.children].map(x => x.dataset.c);
  if (l.join('\n') !== allCats().join('\n')) run(async () => { await saveCats(l); toast('已調整類別順序'); });
};
document.addEventListener('pointerup', dragEnd); document.addEventListener('pointercancel', dragEnd);

/* ---------- 帳號 ---------- */
// 沒填 Firebase 設定時沒有登入功能，直接當訪客。gate 有值時整頁只顯示登入畫面。
const CFG = window.FIREBASE_CONFIG;
const ls = { get: k => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch {} }, del: k => { try { localStorage.removeItem(k); } catch {} } };
let gate = null, acct = null, sdkUp = false, guestInfo = null;
const G_BTN = '<button class="btn" data-act="guest">先不登入，只存在這台裝置</button>';
function vGate() {
  const g = gate, head = (h, p) => `<h1>${h}</h1><p>${p}</p>`;
  const had = guestInfo?.txs || guestInfo?.items ? `<p class="small">這台裝置原本有 ${guestInfo.items} 個品項、${guestInfo.txs} 筆紀錄，登入後會問你要不要搬進帳號。</p>` : '';
  return `<div class="gate"><img src="icons/icon.svg" alt="" width="88" height="88">${{
    out: () => head('牙材管理', '用 Google 帳號登入，手機和電腦會看到同一份庫存。') + `<p class="err"${g.msg ? '' : ' hidden'}>${esc(g.msg)}</p><button class="btn main" data-act="sign-in"${sdkUp ? '' : ' disabled'}>${sdkUp ? '用 Google 帳號登入' : '準備登入中…'}</button>${G_BTN}${had}`,
    loading: () => head('登入中', '正在確認帳號…'),
    error: () => head('現在不能登入', esc(g.msg)) + `<button class="btn main" data-act="reload">重新整理</button>${G_BTN}`,
  }[g.st]()}</div>`;
}
const setGate = (st, o = {}) => { gate = { st, ...o }; close(); render(); };
function vAccount() {
  if (!CFG) return '';
  if (!acct) return `<section class="panel pad" style="margin-top:0"><h2>帳號</h2><p class="muted small" style="margin:4px 0 12px">現在沒有登入，資料只存在這台裝置。登入後手機和電腦會看到同一份。</p><button class="btn main" data-act="to-login">用 Google 帳號登入</button></section>`;
  return `<section class="panel pad" style="margin-top:0"><h2>帳號</h2><p style="margin:4px 0">${esc(acct.email)}</p><p class="small" id="sync-line">${syncLine()}</p><div class="row" style="margin-top:12px"><button class="btn" data-act="sign-out">登出</button>${guestInfo?.items || guestInfo?.txs ? '<button class="btn" data-act="move-ask">搬這台裝置的舊紀錄</button>' : ''}</div></section>`;
}
function syncLine() {
  const s = Cloud.status(), p = s.pending ? `有 ${s.pending} 筆還沒上傳` : '';
  if (s.err) return `<span class="err">${esc(s.err)}${p ? '，' + p : ''}</span>`;
  if (!s.online) return `沒有網路，${p ? p + '，' : ''}連上後會自動同步`;
  return p ? `正在上傳，${p}` : s.ready ? '已經全部同步' : '正在連線…';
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
  signInError(m) { if (m && gate) setGate('out', { msg: m }); },
  status() { const l = $('#sync-line'); if (l) l.innerHTML = syncLine(); const d = !!Cloud.status().err !== !!$('#tabs .dot'); if (d && !gate && !sheet.open) { keepCart(); render(); } },
  ready() { if (!gate) { keepCart(); render(); } if (guestInfo && (guestInfo.items || guestInfo.txs) && ls.get('dm-moved:' + acct.uid) !== guestInfo.sig && !sheet.open) acts['move-ask'](); },
};
async function connect() {
  try { await Cloud.init(CFG, hooks); sdkUp = true; if (gate?.st === 'out') render(); }
  catch (e) { console.error(e); if (!acct) setGate('error', { msg: '登入元件載入失敗，檢查網路後重新整理。' }); }
}

/* ---------- 對話框 ---------- */
function show(title, body, focus) {
  sheet.innerHTML = `<div class="sh"><h2 id="sheet-t">${esc(title)}</h2><button type="button" class="x" data-act="close">關閉</button></div><div class="sb">${body}</div>`;
  sheet.setAttribute('aria-labelledby', 'sheet-t');
  if (!sheet.open) sheet.showModal();
  sheet.scrollTop = 0;
  if (focus) $(focus, sheet)?.focus();
}
const close = () => sheet.open && sheet.close();
sheet.addEventListener('close', () => { if (!sheet.open) sheet.innerHTML = ''; });
let toastT;
function toast(msg, ...acts) {
  const el = $('#toast'); clearTimeout(toastT);
  el.innerHTML = `<div><span>${esc(msg)}</span>${acts.map((a, k) => `<button data-k="${k}">${esc(a[0])}</button>`).join('')}</div>`;
  $$('button', el).forEach(b => b.onclick = () => { el.innerHTML = ''; acts[b.dataset.k][1](); });
  toastT = setTimeout(() => el.innerHTML = '', acts.length ? 9000 : 3500);
}
const hush = () => { clearTimeout(toastT); $('#toast').innerHTML = ''; };
const undoTx = l => () => put({ txs: l.map(t => ({ ...t, deleted: true })) });

function itemSheet(id) {
  const i = getItem(id); if (!i) return;
  const s = D.stock(i.id), st = D.status(i), T = M.isTooth(i), hist = D.txs.filter(t => t.itemId === i.id).sort(M.sortTx);
  const wait = hist.filter(t => t.type === 'in' && (t.arrived || '已到貨') !== '已到貨');
  const info = [['廠別', T ? M.MAKERS[M.makerOf(i)] : ''], ['編號', T ? '' : i.code], ['類別', T ? '' : i.cat], ['品牌', i.brand], ['規格', i.spec], ['警戒線', i.safe ?? '不提醒'], ['備註', i.note]].filter(x => x[1] !== '' && x[1] != null);
  show(T ? tTitle(i) : i.name, `<div><div class="big"><div><b class="${s.stock <= 0 && st === 'out' ? 'neg' : ''}">${nf(s.stock)}</b></div>${badge(st)}</div><div style="margin-top:12px">${gauge(i, st)}</div>${s.stock < 0 ? '<p class="err" style="margin-top:10px">帳面變成負的，表示有新增沒記到。數一下實際數量再按「盤點」。</p>' : ''}</div>
<div class="row"><button class="btn main grow" data-act="record" data-type="out" data-id="${esc(i.id)}">消耗</button><button class="btn main grow" data-act="record" data-type="in" data-id="${esc(i.id)}">新增</button><button class="btn grow" data-act="record" data-type="adjust" data-id="${esc(i.id)}">盤點</button></div>
${wait.length ? `<div><h3 class="lab">還沒到貨</h3><ul class="panel need" style="border-color:var(--line)">${wait.map(t => `<li><span>${dayLabel(t.date)}，${nf(t.qty)}，${esc(t.arrived)}</span><span></span><button class="btn sm" data-act="arrive" data-id="${esc(t.id)}">到貨了</button></li>`).join('')}</ul></div>` : ''}
<dl class="info">${info.map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join('')}</dl><div><button class="link" data-act="edit-item" data-id="${esc(i.id)}">${T ? '修改警戒線與備註' : '修改品項'}</button></div>
<div><h3 class="lab">紀錄</h3>${hist.length ? `<ul class="panel log">${hist.slice(0, 30).map(t => txRow(t, false)).join('')}</ul>` : '<p class="muted">還沒有紀錄。</p>'}</div>`);
}

function itemForm(id) {
  const i = id ? getItem(id) : { cat: ui.cat || '', opening: '', safe: '' }, T = M.isTooth(i);
  const f = (n, l, v, x = '') => `<label class="f"><span>${l}</span><input name="${n}" value="${esc(v ?? '')}" ${x} autocomplete="off"></label>`;
  show(T ? tTitle(i) : id ? '修改品項' : '新增品項', `<form id="item-form" data-id="${esc(id || '')}" style="display:grid;gap:14px">
${T ? '' : f('name', '品名', i.name, 'required maxlength="80"') + `<div class="f"><span>類別</span>${catSelect('cat', i.cat || M.OTHER)}</div>`}
<div class="grid2">${f('opening', id ? '期初庫存' : '目前有幾個', i.opening, 'inputmode="decimal" placeholder="0"')}${f('safe', '警戒線', i.safe, 'inputmode="decimal" placeholder="空白就不提醒"')}${T ? '' : f('brand', '品牌', i.brand) + f('spec', '規格', i.spec)}</div>
<p class="muted small" style="margin-top:-6px">庫存等於或低於警戒線時，會列在「要補貨」。${id ? '期初庫存是開始記錄前就有的數量，要改現在的數量請用盤點。' : ''}</p>
<label class="f"><span>備註、保養禁忌</span><textarea name="note">${esc(i.note ?? '')}</textarea></label><p class="err" hidden></p>
<div class="row"><button class="btn main grow">儲存</button>${id && !T ? `<button type="button" class="btn danger" data-act="del-item" data-id="${esc(id)}">刪除</button>` : ''}</div></form>`, id ? '' : '[name=name]');
}
const parseNum = v => { const s = String(v ?? '').normalize('NFKC').replace(/[,\s]/g, ''); return s === '' ? null : /^-?\d*\.?\d+$/.test(s) ? Number(s) : NaN; };
const fail = (form, msg, name) => { const e = $('.err', form); e.textContent = msg; e.hidden = false; form.elements[name]?.focus(); };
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
  if (id) itemSheet(next.id); else close();
  toast(id ? '已儲存' : `已新增「${next.name}」`);
}

/* ---------- 記一筆 ---------- */
let pickId = null, rTeeth = false, rMaker = 'O';
const rCart = new Map(); // 記一筆裡點的膠牙：O11 → 顆數
const rCount = () => [...rCart.values()].reduce((a, b) => a + b, 0);
const rMulti = f => rTeeth && !pickId && !f.dataset.tx && f.dataset.type !== 'adjust';
// 新的盤點、或打開有存「實際數到」的盤點，都填實際數量；只有舊版記的盤點才是填加減幾個
const rAbs = f => f.dataset.type === 'adjust' && (!f.dataset.tx || M.isCount(state.txs.find(x => x.id === f.dataset.tx)));
function recordSheet({ type = 'out', itemId = null, txId = null, date, vendor = '', teeth = false } = {}) {
  const t = txId ? state.txs.find(x => x.id === txId) : null;
  if (t) { type = t.type; itemId = t.itemId; }
  pickId = itemId; rTeeth = teeth; rCart.clear(); rMaker = ui.maker;
  const v = t ? { ...t, qty: M.isCount(t) ? t.count : t.qty } : { date: date || M.today(), qty: 1, vendor, paid: '已付款', arrived: '已到貨' };
  const lastPrice = itemId && !t ? D.txs.filter(x => x.itemId === itemId && x.type === 'in' && x.price != null).sort(M.sortTx)[0]?.price : null;
  const opt = (a, s) => a.map(o => `<option${o === s ? ' selected' : ''}>${o}</option>`).join('');
  show(t ? '修改紀錄' : '記一筆', `<form id="rec" data-tx="${esc(txId || '')}" data-type="${type}" style="display:grid;gap:15px">
${t ? `<p class="muted">${M.TX_LABEL[type]}</p>` : `<div class="seg">${['out', 'in', 'adjust'].map(k => `<label><input type="radio" name="type" value="${k}"${k === type ? ' checked' : ''}>${M.TX_LABEL[k]}</label>`).join('')}</div>`}
<div><span class="lab">品項</span><div class="pick" id="pick"></div></div>
<div class="grid2"><label class="f"><span>日期</span><input type="date" name="date" required value="${v.date}"></label>
<div class="f" id="qbox"><span id="qlab">數量</span><div class="step"><button type="button" data-act="step" data-v="-1" aria-label="減 1">−</button><input name="qty" inputmode="${t && type === 'adjust' && !M.isCount(t) ? 'text' : 'decimal'}" aria-labelledby="qlab" value="${v.qty}" autocomplete="off"><button type="button" data-act="step" data-v="1" aria-label="加 1">＋</button></div></div></div>
<div data-for="out" style="display:grid;gap:12px"><div><span class="lab">用途</span><div class="chips">${[...new Set([...M.USES, ...(v.use ? [v.use] : [])])].map(u => `<label><input type="radio" name="use" value="${esc(u)}"${v.use === u ? ' checked' : ''}>${esc(u)}</label>`).join('')}</div></div>
<label class="f" data-sale${v.use === M.SALE ? '' : ' hidden'}><span>賣出金額（整筆，可不填）</span><input name="sale" inputmode="decimal" value="${v.sale ?? ''}" placeholder="可不填" autocomplete="off"></label></div>
<div data-for="in" style="display:grid;gap:12px"><div class="grid2"><label class="f"><span>單價</span><input name="price" inputmode="decimal" value="${v.price ?? lastPrice ?? ''}" placeholder="可不填" autocomplete="off"></label><label class="f"><span>雜費（整筆）</span><input name="fee" inputmode="decimal" value="${v.fee ?? ''}" placeholder="0" autocomplete="off"></label><label class="f"><span>購買通路</span><input name="vendor" list="vendors" value="${esc(v.vendor ?? '')}" autocomplete="off"></label><label class="f"><span>窗口</span><input name="contact" value="${esc(v.contact ?? '')}" autocomplete="off"></label><label class="f"><span>到貨</span><select name="arrived">${opt([...new Set([...M.ARRIVED, v.arrived || '已到貨'])], v.arrived || '已到貨')}</select></label><label class="f"><span>付款</span><select name="paid">${opt([...new Set([...M.PAID, v.paid || '已付款'])], v.paid || '已付款')}</select></label></div>${vendorList()}</div>
<label class="f"><span>說明</span><input name="note" value="${esc(v.note ?? '')}" placeholder="可不填" autocomplete="off"></label>
<div class="after" id="after" hidden></div><p class="err" hidden></p>
<div class="row"><button class="btn main grow">儲存</button>${t ? `<button type="button" class="btn danger" data-act="del-tx" data-id="${esc(txId)}">刪除</button>` : '<button type="button" class="btn grow" data-act="save-next">存檔並再記一筆</button>'}</div></form>`);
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
  // 盤點、修改紀錄都只能選一顆（點了就換成那一顆），新的消耗、新增才能點好幾顆
  const f = $('#rec'), adj = f?.dataset.type === 'adjust' || !!f?.dataset.tx, m = rMaker;
  const rows = [['右上', M.UPPER.slice(0, 8)], ['左上', M.UPPER.slice(8)], ['右下', M.LOWER.slice(0, 8)], ['左下', M.LOWER.slice(8)]];
  return `<div class="tpick"><div class="row" style="align-items:center;justify-content:space-between"><div class="seg" role="group" aria-label="廠別" style="flex:1;max-width:260px">${Object.entries(M.MAKERS).map(([k, n]) => `<button type="button" data-act="rt-maker" data-v="${k}" aria-pressed="${m === k}">${n} ${k}</button>`).join('')}</div><button type="button" class="link" data-act="rt-close">改找其他品項</button></div>
<p class="small muted">${adj ? (f?.dataset.tx ? '點要換成的牙位。' : '點要盤點的牙位。') : '點牙位，點一下加 1 顆，可以點好幾顆，原廠副廠也能一起記。'}</p>
<div class="tgrid">${rows.map(([q, l]) => `<span class="small muted">${q}</span>${l.map(n => { const c = adj ? 0 : rCart.get(m + n) || 0; return `<button type="button" data-act="rt-tooth" data-n="${n}" aria-label="${m}${n} ${M.toothName(n)}${adj ? '' : ' 加 1 顆'}"${c ? ' aria-pressed="true"' : ''}>${n}${c ? `<i>${c}</i>` : ''}</button>`; }).join('')}`).join('')}</div>
${adj ? '' : `<div class="chips">${rCart.size ? [...rCart].map(([k, v]) => `<button type="button" data-act="rt-less" data-k="${k}" aria-label="${k} 減 1 顆">${k} × ${v} <span aria-hidden="true">−</span></button>`).join('') : '<span class="muted small">還沒點牙位。</span>'}</div>`}</div>`;
}
function fillPick(q) {
  const l = searchPool(q), exact = l.some(i => M.normName(i.name) === M.normName(q));
  $('#pick ul').innerHTML = l.slice(0, 40).map(i => `<li><button type="button" data-act="pick" data-id="${esc(i.id)}"><span>${esc(tName(i))}</span><span class="muted small">${nf(D.stock(i.id).stock)}</span></button></li>`).join('')
    + (q.trim() && !exact ? `<li><button type="button" data-act="create" data-name="${esc(q.trim())}"><b>建立「${esc(q.trim())}」</b></button></li>` : '')
    || '<li style="padding:10px 12px" class="muted small">還沒有品項，打品名就能建立。</li>';
}
function syncRec() {
  const f = $('#rec'); if (!f) return;
  const type = f.elements.type?.value || f.dataset.type; f.dataset.type = type;
  $$('[data-for]', f).forEach(e => e.hidden = e.dataset.for !== type);
  const edit = f.dataset.tx, abs = rAbs(f), multi = rMulti(f);
  $('[data-sale]', f).hidden = !(type === 'out' && f.elements.use?.value === M.SALE);
  $('#qbox').hidden = multi;
  if (multi) return syncTeeth(f, type);
  $('#qlab').textContent = abs ? '實際數到' : type === 'adjust' ? '調整數量' : type === 'in' ? '新增數量' : '消耗數量';
  const box = $('#after'), q = parseNum(f.elements.qty.value);
  if (!pickId || q === null || Number.isNaN(q)) { box.hidden = true; return; }
  const i = getItem(pickId), old = edit ? state.txs.find(x => x.id === edit) : null, others = D.txs.filter(x => x.id !== edit);
  const arr = f.elements.arrived.value, at = l => M.stockMap([i], l).get(i.id).stock;
  const c = { ...(old || { id: '_new', createdAt: Date.now() }), type, itemId: i.id, date: f.elements.date.value || M.today(), qty: q, arrived: type === 'in' ? arr : undefined, arrivedOn: type === 'in' ? arrOn(old, arr) : undefined };
  if (abs) c.count = q;
  const now = at(others), next = at([...others, c]), later = M.countAfter(others, c);
  const st = M.statusOf(i, next), total = type === 'in' ? M.txTotal({ qty: q, price: parseNum(f.elements.price.value), fee: parseNum(f.elements.fee.value) }) : 0;
  box.hidden = false; box.className = 'after' + (next < 0 ? ' bad' : later ? '' : st === 'low' || st === 'out' ? ' warn' : '');
  box.textContent = `庫存 ${nf(now)} → ${nf(next)}` + (later ? '，這天之後有盤點，不會改變現在的庫存' : next < 0 ? '，會變成負的，確認一下數量' : st === 'out' ? '，用完了' : st === 'low' ? `，到警戒線 ${nf(i.safe)} 了` : '') + (type === 'in' && arr !== '已到貨' ? '（到貨後才加進庫存）' : '') + (total ? `。這筆 ${money(total)}` : '');
}
// 到貨日：建立時就到貨的不用另外記（用購買日）；從預訂中改成已到貨的記今天
function arrOn(old, arr) {
  if (arr !== '已到貨') return null;
  if (old?.type === 'in' && !M.arrivedIn(old)) return old.arrivedOn || M.today();
  return old?.arrivedOn ?? null;
}
function syncTeeth(f, type) {
  const box = $('#after'), n = rCount();
  if (!n) { box.hidden = true; return; }
  const neg = type === 'out' ? [...rCart].filter(([k, q]) => { const p = M.parseToothKey(k); return D.stock(M.toothId(p.n, p.m)).stock - q < 0; }).map(([k]) => k) : [];
  const price = parseNum(f.elements.price.value), fee = parseNum(f.elements.fee.value), arr = f.elements.arrived.value;
  const total = type === 'in' ? M.txTotal({ qty: n, price, fee }) : 0;
  box.hidden = false; box.className = 'after' + (neg.length ? ' bad' : '');
  const when = { date: f.elements.date.value || M.today(), createdAt: Date.now(), id: '_new' }, later = [...rCart.keys()].filter(k => { const p = M.parseToothKey(k); return M.countAfter(D.txs, { ...when, itemId: M.toothId(p.n, p.m) }); });
  box.textContent = `這次${M.TX_LABEL[type]}膠牙 ${n} 顆` + (neg.length ? `，${neg.join('、')} 庫存會變成負的，確認一下數量` : '') + (later.length ? `，${later.join('、')} 這天之後有盤點，不會改變現在的庫存` : '') + (type === 'in' && arr !== '已到貨' ? '（到貨後才加進庫存）' : '') + (total ? `。這筆 ${money(total)}` : '');
}
async function saveTeeth(form, again) {
  const g = n => form.elements[n]?.value?.trim?.() ?? '', type = form.dataset.type;
  if (!rCart.size) return fail(form, '先點要記的牙位。');
  if (!g('date')) return fail(form, '要選日期。', 'date');
  let extra = { use: form.elements.use?.value || '' };
  const sale = type === 'out' && extra.use === M.SALE ? parseNum(g('sale')) : null;
  if (Number.isNaN(sale) || sale < 0) return fail(form, '賣出金額要填數字，不知道就留空白。', 'sale');
  if (type === 'in') {
    const price = parseNum(g('price')), fee = parseNum(g('fee'));
    if (Number.isNaN(price) || price < 0) return fail(form, '單價要填數字，不知道就留空白。', 'price');
    if (Number.isNaN(fee) || fee < 0) return fail(form, '雜費要填數字，沒有就留空白。', 'fee');
    extra = { price, fee, vendor: g('vendor'), contact: g('contact'), arrived: g('arrived'), paid: g('paid') };
  }
  const c = [...rCart].map(([k, qty]) => { const p = M.parseToothKey(k); return { id: M.toothId(p.n, p.m), qty, p }; });
  const items = c.filter(x => !D.byId.has(x.id)).map(x => newTooth(tooth(x.p.n, x.p.m)));
  // 雜費、賣出金額是整筆的，只記在第一顆，總金額才不會重複算
  const txs = c.map((x, k) => ({ id: M.uid(), type, itemId: x.id, date: g('date'), qty: x.qty, note: g('note'), ...extra, ...(type === 'in' && k ? { fee: null } : {}), ...(type === 'out' ? { sale: k ? null : sale } : {}) }));
  const n = rCount();
  await put({ items, txs });
  if (again) recordSheet({ type, date: g('date'), vendor: extra.vendor || '', teeth: true }); else close();
  toast(`已記：膠牙${M.TX_LABEL[type]} ${n} 顆`, ['復原', undoTx(txs)]);
}
async function saveRec(form, again) {
  const g = n => form.elements[n]?.value?.trim?.() ?? '', type = form.dataset.type, edit = form.dataset.tx;
  if (rMulti(form)) return saveTeeth(form, again);
  if (!pickId) { fail(form, '先選一個品項。'); $('#pq')?.focus(); return; }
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
    Object.assign(t, { price, fee, vendor: g('vendor'), contact: g('contact'), arrived: g('arrived'), paid: g('paid'), arrivedOn: arrOn(old, g('arrived')) });
  }
  await put({ items: isNew ? [newTooth(it)] : [], txs: [t] });
  const msg = old ? '已儲存' : `已記：${it.name} ${abs ? '盤點數到 ' + nf(t.count) : M.TX_LABEL[type] + ' ' + nf(qty)}`;
  if (again) recordSheet({ type, date: t.date, vendor: t.vendor }); else close();
  toast(msg, ['復原', old ? () => put({ txs: [old] }) : undoTx([t])]);
}
function createInline(name) {
  const cat = /^(bur\b|bur-|fg)/i.test(name) && allCats().includes('車針') ? '車針' : ui.cat || M.OTHER;
  $('#pick').innerHTML = `<div class="new" id="newitem"><b>建立「${esc(name)}」</b><div class="grid2"><div class="f"><span>類別</span>${catSelect('ncat', cat)}</div><label class="f"><span>警戒線</span><input name="nsafe" inputmode="decimal" placeholder="空白就不提醒" autocomplete="off"></label></div><div class="row"><button type="button" class="btn main" data-act="create-ok" data-name="${esc(name)}">建立品項</button><button type="button" class="btn" data-act="unpick">取消</button></div></div>`;
}

/* ---------- Excel ---------- */
let xl;
const loadXL = () => xl ||= new Promise((ok, no) => { const s = document.createElement('script'); s.src = 'vendor/exceljs.min.js'; s.onload = () => ok(window.ExcelJS); s.onerror = () => { xl = null; no(new Error('Excel 元件載入失敗，檢查網路後再試一次')); }; document.head.append(s); });
async function doExport() {
  try {
    const X = await loadXL(), buf = await buildWorkbook(X, state).xlsx.writeBuffer();
    const name = `牙材管理_${M.today().replaceAll('-', '')}.xlsx`, type = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    const file = new File([buf], name, { type });
    if (navigator.standalone && navigator.canShare?.({ files: [file] })) { // iPhone 主畫面版用分享選單存檔
      try { await navigator.share({ files: [file] }); } catch (e) { if (e.name === 'AbortError') return; throw e; }
    } else {
      const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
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
    imp = { name: file.name, parsed: parseWorkbook(wb), mode: 'merge' }; drawImport();
  } catch (e) { console.error(e); show('匯入 Excel', `<p class="err">讀不到這個檔案。要是 .xlsx 格式；Google 試算表請先用「檔案 → 下載 → Microsoft Excel」存成 .xlsx。</p><button class="btn main" data-act="import">換一個檔案</button>`); }
}
function drawImport() {
  const p = imp.plan = planImport(state, imp.parsed, imp.mode), none = !p.items.length && !p.txs.length, has = D.items.length || D.txs.length, dl = (k, v) => `<dt>${k}</dt><dd><b>${v}</b></dd>`;
  show('匯入 Excel', `<p class="muted">${esc(imp.name)}</p>
${has && imp.parsed.sheets.length ? `<div class="seg"><label><input type="radio" name="imode" value="merge"${imp.mode === 'merge' ? ' checked' : ''}>合併進來</label><label><input type="radio" name="imode" value="replace"${imp.mode === 'replace' ? ' checked' : ''}>整份取代</label></div><p class="small muted" style="margin-top:-8px">${imp.mode === 'merge' ? '新的加進來，改過的更新，匯入過的不會重複。你在 Excel 刪掉的列，這裡不會跟著刪。' : '以檔案內容為準，檔案裡沒有的品項和紀錄都會移除。'}</p>` : ''}
${imp.parsed.sheets.length ? `<dl class="info">${dl('新品項', p.newItems)}${p.updItems ? dl('更新品項', p.updItems) : ''}${dl('新紀錄', p.newTxs)}${p.updTxs ? dl('更新紀錄', p.updTxs) : ''}${p.dup ? dl('已經有、不重複匯入', p.dup) : ''}${p.removed ? dl('移除紀錄', p.removed) : ''}</dl>` : ''}
${p.created.length ? `<p class="after">主檔裡沒有、會自動補建：${p.created.map(esc).join('、')}</p>` : ''}
${p.warnings.length ? `<div><h3 class="lab">要注意 ${p.warnings.length} 處</h3><ul class="warnlist">${p.warnings.map(w => `<li>${esc(w)}</li>`).join('')}</ul></div>` : ''}
<div class="row"><button class="btn main grow" data-act="import-go" ${none && !p.removed ? 'disabled' : ''}>${none && !p.removed ? '沒有要匯入的內容' : imp.mode === 'replace' ? '整份取代' : '匯入'}</button><button class="btn" data-act="import">換一個檔案</button></div>`);
}
async function goImport() {
  const p = imp.plan; await setMeta('snapshot', { at: Date.now(), items: state.items, txs: state.txs });
  await put({ items: [...p.items, ...(p.goneItems || [])], txs: [...p.txs, ...(p.goneTxs || [])] });
  close(); toast(`匯入完成：品項 ${p.newItems + p.updItems}、紀錄 ${p.newTxs + p.updTxs}`, ['復原', undoImport]);
}
async function undoImport() { const s = state.meta.snapshot; close(); if (!s) return; await setMeta('snapshot', undefined); await replaceAll(s); toast('已回到匯入前'); }

/* ---------- 事件 ---------- */
const acts = {
  close,
  record: d => recordSheet({ type: d.type || 'out', itemId: d.id || null }),
  item: d => itemSheet(d.id), 'new-item': () => itemForm(), 'edit-item': d => itemForm(d.id), 'edit-tx': d => recordSheet({ txId: d.id }),
  async use1(d) { const t = { id: M.uid(), type: 'out', itemId: d.id, date: M.today(), qty: 1, use: '', note: '' }, i = D.byId.get(d.id); await put({ txs: [t] }); toast(`已記：${i.name} 今天消耗 1，剩 ${nf(D.stock(i.id).stock)}`, ['復原', undoTx([t])], ['補細節', () => recordSheet({ txId: t.id })]); },
  async arrive(d) { const t = state.txs.find(x => x.id === d.id); await put({ txs: [{ ...t, arrived: '已到貨', arrivedOn: M.today() }] }); itemSheet(t.itemId); toast('已加進庫存', ['復原', () => put({ txs: [t] })]); },
  async 'del-tx'(d) { const t = state.txs.find(x => x.id === d.id); await put({ txs: [{ ...t, deleted: true }] }); close(); toast('已刪除這筆紀錄', ['復原', () => put({ txs: [t] })]); },
  'del-item': d => { const i = D.byId.get(d.id), n = D.txs.filter(t => t.itemId === d.id).length; show('刪除品項', `<p>要刪除「${esc(i.name)}」${n ? `和它的 ${n} 筆紀錄` : ''}嗎？${n ? '統計裡的花費和用量也會少掉這些。' : ''}</p><div class="row"><button class="btn danger grow" data-act="del-item-go" data-id="${esc(d.id)}">刪除</button><button class="btn grow" data-act="item" data-id="${esc(d.id)}">不刪</button></div>`); },
  async 'del-item-go'(d) { const i = D.byId.get(d.id), l = D.txs.filter(t => t.itemId === d.id); await put({ items: [{ ...i, deleted: true }], txs: l.map(t => ({ ...t, deleted: true })) }); close(); toast(`已刪除「${i.name}」`, ['復原', () => put({ items: [i], txs: l })]); },
  st: d => { ui.st = ui.st === d.v ? '' : d.v; render(); }, cat: d => { ui.cat = d.v; render(); }, 'clear-f': () => { ui.st = ui.cat = ui.q = ''; render(); },
  'need-all': () => { ui.st = 'need'; ui.cat = ui.q = ''; render(); $('#all').scrollIntoView(); },
  coming: () => { const l = D.txs.filter(t => t.type === 'in' && (t.arrived || '已到貨') !== '已到貨' && D.byId.has(t.itemId)).sort(M.sortTx); show('還沒到貨', `<ul class="panel need" style="border-color:var(--line)">${l.map(t => `<li><button class="name" style="text-align:left" data-act="edit-tx" data-id="${esc(t.id)}"><b>${esc(D.byId.get(t.itemId).name)}</b><br><span class="small muted">${dayLabel(t.date)}，${nf(t.qty)}，${esc(t.arrived)}</span></button><span></span><button class="btn sm" data-act="arrive" data-id="${esc(t.id)}">到貨了</button></li>`).join('')}</ul>`); },
  'cat-edit': () => { ui.toCats = true; if (tab() === 'settings') render(); else location.hash = 'settings'; },
  async 'cat-move'(d) { const l = allCats(), k = l.indexOf(d.c), j = k + +d.d; if (k < 0 || j < 0 || j >= l.length) return; [l[k], l[j]] = [l[j], l[k]]; await saveCats(l); ($(`#catlist button[data-act="cat-move"][data-d="${d.d}"][data-c="${CSS.escape(d.c)}"]:not(:disabled)`) || $(`#catlist button[data-c="${CSS.escape(d.c)}"]:not(:disabled)`))?.focus(); },
  'cat-ren': d => show('類別改名', `<form id="cat-ren" data-c="${esc(d.c)}" style="display:grid;gap:14px"><label class="f"><span>新的名稱</span><input name="name" value="${esc(d.c)}" maxlength="20" autocomplete="off"></label><p class="muted small">「${esc(d.c)}」底下的 ${D.goods.filter(i => catOf(i) === d.c).length} 個品項會一起改。</p><p class="err" hidden></p><button class="btn main">改名</button></form>`, '[name=name]'),
  async 'cat-del'(d) {
    const n = D.goods.filter(i => catOf(i) === d.c).length, rest = allCats().filter(c => c !== d.c);
    if (!n) { const u = await moveCat(d.c, M.OTHER, rest); return toast(`已刪除類別「${d.c}」`, ['復原', u]); }
    show('刪除類別', `<p>「${esc(d.c)}」還有 ${n} 個品項，要搬到哪一類？</p><label class="f"><span>搬到</span><select id="cat-to">${rest.map(c => `<option value="${esc(c)}"${c === M.OTHER ? ' selected' : ''}>${esc(c)}</option>`).join('')}</select></label><div class="row"><button class="btn danger grow" data-act="cat-del-go" data-c="${esc(d.c)}">搬過去並刪除</button><button class="btn grow" data-act="close">不刪</button></div>`);
  },
  async 'cat-del-go'(d) { const to = $('#cat-to').value, u = await moveCat(d.c, to, allCats().filter(c => c !== d.c)); close(); toast(`已刪除類別「${d.c}」，品項搬到「${to}」`, ['復原', u]); },
  'hide-hint': () => { sessionStorage.hint = 1; render(); },
  tmode: d => { hush(); if (ui.mode !== d.v) ui.cart.clear(); keepCart(); ui.mode = d.v; ui.sel = null; render(); },
  tooth: d => { const n = +d.n, k = ui.maker + n; if (ui.mode === 'view') return itemSheet(M.toothId(n, ui.maker)); keepCart(); ui.cart.set(k, (ui.cart.get(k) || 0) + 1); render(); $(`.t[data-n="${n}"]`)?.focus({ preventScroll: true }); },
  tmaker: d => { hush(); keepCart(); ui.maker = d.v; ui.sel = null; render(); },
  'cart-less': d => { const k = d.n, v = ui.cart.get(k) - 1; keepCart(); v > 0 ? ui.cart.set(k, v) : ui.cart.delete(k); render(); },
  'tooth-safe': () => { const m = ui.maker, n = M.MAKERS[m]; show(`${n} ${m} 膠牙警戒線`, `<form id="tsafe" data-m="${m}" style="display:grid;gap:14px"><label class="f"><span>${n}每個牙位低於幾顆要提醒</span><input name="safe" inputmode="decimal" value="${esc(Store.pref(M.safeKey(m)) ?? '')}" placeholder="空白就不提醒"></label><div class="chips"><label><input type="radio" name="scope" value="used" checked>${n}記過的牙位，之後新記的也套用</label><label><input type="radio" name="scope" value="all">${n}全部 32 個牙位</label></div><p class="muted small">只改${n}，${M.MAKERS[m === 'O' ? 'T' : 'O']}要在上面切過去另外設定。個別牙位要不一樣，點牙位後按「修改警戒線與備註」。</p><p class="err" hidden></p><button class="btn main">套用</button></form>`, '[name=safe]'); },
  ltype: d => { ui.logType = d.v; ui.logLimit = 80; render(); }, more: () => { ui.logLimit += 80; render(); }, period: d => { ui.period = d.v; render(); },
  step: d => { const i = $('#rec').elements.qty, v = parseNum(i.value) || 0; const neg = $('#rec').dataset.type === 'adjust' && !rAbs($('#rec')); i.value = neg ? M.round(v + +d.v) : Math.max($('#rec').dataset.type === 'adjust' ? 0 : 1, M.round(v + +d.v)); syncRec(); },
  pick: d => { pickId = d.id; drawPick(); const f = $('#rec'), p = D.txs.filter(x => x.itemId === d.id && x.type === 'in' && x.price != null).sort(M.sortTx)[0]; if (!f.dataset.tx) f.elements.price.value = p?.price ?? ''; if (f.dataset.type === 'adjust' && !f.dataset.tx) f.elements.qty.value = D.stock(d.id).stock; syncRec(); },
  unpick: () => { const i = pickId && getItem(pickId); if ($('#rec')?.dataset.tx && M.isTooth(i)) { rTeeth = true; rMaker = M.makerOf(i); } pickId = null; drawPick('', true); syncRec(); }, create: d => createInline(d.name),
  'rt-open': () => { rTeeth = true; drawPick(); syncRec(); },
  'rt-close': () => { rTeeth = false; rCart.clear(); drawPick('', true); syncRec(); },
  'rt-maker': d => { rMaker = d.v; drawPick(); },
  'rt-tooth': d => { const n = +d.n, k = rMaker + n, f = $('#rec'); if (f.dataset.type === 'adjust' || f.dataset.tx) return acts.pick({ id: M.toothId(n, rMaker) }); rCart.set(k, (rCart.get(k) || 0) + 1); drawPick(); syncRec(); $(`[data-act="rt-tooth"][data-n="${n}"]`)?.focus(); },
  'rt-less': d => { const v = rCart.get(d.k) - 1; v > 0 ? rCart.set(d.k, v) : rCart.delete(d.k); drawPick(); syncRec(); },
  async 'create-ok'(d) { const b = $('#newitem'), g = n => $(`[name=${n}]`, b).value.trim(), safe = parseNum(g('nsafe')); if (Number.isNaN(safe) || safe < 0) { $('[name=nsafe]', b).focus(); return toast('警戒線要填 0 以上的數字'); } const c = readCat(b, 'ncat'); if (c.err) { $('[name="ncat-new"]', b).focus(); return toast(c.err); } if (c.add) await addCat(c.cat); const i = { id: M.uid(), code: M.nextCode(D.goods), name: d.name, cat: c.cat, safe, opening: 0, note: '' }; await put({ items: [i] }); pickId = i.id; drawPick(); syncRec(); },
  'save-next': () => saveRec($('#rec'), true),
  'undo-ask': () => { const at = state.meta.snapshot.at, n = D.txs.filter(t => (t.updatedAt || 0) > at + 60000).length; show('復原上次匯入', `<p>會回到匯入前的樣子。${n ? `匯入之後又新增或修改過的 ${n} 筆紀錄也會一起消失，` : ''}復原後不能再改回來。</p><div class="row"><button class="btn danger grow" data-act="undo-import">復原</button><button class="btn grow" data-act="close">不要復原</button></div>`); },
  export: doExport, import: doImport, 'import-go': goImport, 'undo-import': undoImport,
  theme: d => { try { d.v ? localStorage.setItem('dm-theme', d.v) : localStorage.removeItem('dm-theme'); } catch {} d.v ? document.documentElement.dataset.theme = d.v : delete document.documentElement.dataset.theme; render(); },
  wipe: () => show('清除全部資料', `<p>會刪掉${acct ? '帳號裡的所有品項、膠牙和紀錄，其他登入的裝置也會一起清掉' : '這台裝置上的所有品項、膠牙和紀錄'}，刪了就救不回來。建議先匯出一份 Excel。</p><div class="row"><button class="btn grow" data-act="export">先匯出 Excel</button><button class="btn danger grow" data-act="wipe-go">全部刪除</button></div>`),
  async 'wipe-go'() { await setMeta('snapshot', undefined); if (acct) { await replaceAll({ items: [], txs: [] }); await Store.setPref('toothSafe', null); await Store.setPref('toothSafeT', null); await Store.setPref('cats', null); } else await Store.empty(Store.GUEST); close(); toast('已清除全部資料'); },
  reload: () => location.reload(),
  'sign-in': () => { Cloud.signIn().then(m => { if (m) setGate('out', { msg: m }); }).catch(e => { console.error(e); setGate('out', { msg: '登入沒有成功，請再試一次。' }); }); },
  guest: () => { ls.set('dm-mode', 'guest'); location.reload(); }, 'to-login': () => { ls.del('dm-mode'); location.reload(); },
  'sign-out': () => { const n = Cloud.status().pending; show('登出', `<p>${n ? `<b class="neg">還有 ${n} 筆沒有上傳，現在登出會不見。</b>請先連上網路，等設定頁顯示「已經全部同步」再登出。` : '這台裝置上的資料會清掉，雲端的還在，再登入就會回來。'}</p><div class="row"><button class="btn ${n ? 'danger' : 'main'} grow" data-act="sign-out-go">${n ? '還是要登出' : '登出'}</button><button class="btn grow" data-act="close">取消</button></div>`); },
  async 'sign-out-go'() { const had = Store.isAccount(); userTurn = Infinity; acct = null; ls.del('dm-mode'); ls.del('dm-user'); await Cloud.signOut(); if (had) await Store.destroy(); location.reload(); },
  'move-ask': () => show('搬進帳號', `<p>這台裝置上有沒登入時記的 ${guestInfo.items} 個品項、${guestInfo.txs} 筆紀錄，要搬進 ${esc(acct.email)} 嗎？</p><p class="muted small">帳號裡有同名的品項會合成一項，期初庫存以帳號裡的為準。</p><div class="row"><button class="btn main grow" data-act="move-go">搬進帳號</button><button class="btn grow" data-act="move-no">先不要</button></div>`),
  'move-no': () => { ls.set('dm-moved:' + acct.uid, guestInfo.sig); close(); },
  async 'move-go'() { const r = M.mergeGuest(state, guestInfo.data); for (const k of ['toothSafe', 'toothSafeT', 'cats']) if (Store.pref(k) == null) { const v = guestInfo.data.prefs.find(p => p.id === 'main')?.[k] ?? guestInfo.data.meta.find(x => x.k === k)?.v; if (v != null) await Store.setPref(k, v); } await put(r); ls.set('dm-moved:' + acct.uid, guestInfo.sig); show('搬好了', `<p>搬進 ${r.items.length} 個新品項、${r.txs.length} 筆紀錄。要清掉沒登入時存在這台裝置的那份嗎？帳號裡的不受影響。</p><div class="row"><button class="btn main grow" data-act="move-clear">清掉舊的那份</button><button class="btn grow" data-act="close">先留著</button></div>`); },
  async 'move-clear'() { await Store.empty(Store.GUEST); await peekGuest(); close(); render(); toast('已清掉舊的那份'); },
  async install() { const p = ui.install; ui.install = null; p.prompt(); await p.userChoice; render(); },
};
let busy = false;
async function run(fn, ...a) { if (busy) return; busy = true; try { await fn(...a); } catch (e) { console.error(e); toast('沒有存成功：' + (e?.message || e)); } finally { busy = false; } }
document.addEventListener('click', e => {
  if (e.target === sheet) { const r = sheet.getBoundingClientRect(); if (e.clientY < r.top || e.clientY > r.bottom || e.clientX < r.left || e.clientX > r.right) close(); return; }
  const b = e.target.closest('[data-act]'); if (b && acts[b.dataset.act]) run(acts[b.dataset.act], b.dataset);
});
document.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches?.('.t')) { e.preventDefault(); run(acts.tooth, e.target.dataset); } });
document.addEventListener('input', e => {
  const t = e.target;
  if (t.id === 'q') { ui.q = t.value; $('#list').innerHTML = stockList(); }
  else if (t.id === 'lq') { ui.logQ = t.value; ui.logLimit = 80; $('#loglist').innerHTML = logList(); }
  else if (t.id === 'pq') fillPick(t.value);
  else if (t.name === 'imode') { imp.mode = t.value; drawImport(); }
  else if (t.matches('select[data-cat]')) { const n = t.nextElementSibling; n.hidden = t.value !== '__new'; if (!n.hidden) n.focus(); }
  else if (t.closest('#cart') && t.name === 'use') $('#cart [data-sale]').hidden = t.value !== M.SALE;
  else if (t.closest('#rec')) { if (t.name === 'type') { const f = $('#rec'); f.elements.qty.value = t.value === 'adjust' && pickId ? D.stock(pickId).stock : f.dataset.type === 'adjust' ? 1 : f.elements.qty.value; } syncRec(); if (t.name === 'type' && rTeeth && !pickId) { if (t.value === 'adjust') rCart.clear(); drawPick(); } }
});
document.addEventListener('submit', e => {
  e.preventDefault(); const f = e.target;
  if (f.id === 'rec') run(saveRec, f); else if (f.id === 'item-form') run(saveItem, f);
  else if (f.id === 'cart') run(async () => {
    keepCart(); const buy = ui.mode === 'in', price = buy ? parseNum(ui.cartPrice) : null, sale = !buy && ui.cartUse === M.SALE ? parseNum(ui.cartSale) : null;
    if (Number.isNaN(price) || price < 0) return fail(f, '單價要填數字，不知道就留空白。', 'price');
    if (Number.isNaN(sale) || sale < 0) return fail(f, '賣出金額要填數字，不知道就留空白。', 'sale');
    const c = [...ui.cart].map(([k, qty]) => { const p = M.parseToothKey(k); return [M.toothId(p.n, p.m), qty, p]; }), items = c.filter(([id]) => !D.byId.has(id)).map(([, , p]) => newTooth(tooth(p.n, p.m)));
    // 賣出金額是整筆的，跟雜費一樣只記在第一顆
    const txs = c.map(([id, qty], k) => ({ id: M.uid(), type: ui.mode, itemId: id, date: ui.cartDate, qty, note: ui.cartNote || '', ...(buy ? { price, fee: null, vendor: ui.cartVendor || '', contact: '', arrived: ui.cartArr, paid: '已付款' } : { use: ui.cartUse || '', sale: k ? null : sale }) }));
    const n = c.reduce((a, x) => a + x[1], 0); ui.cart.clear(); ui.mode = 'view'; ui.cartNote = ''; ui.cartSale = '';
    await put({ items, txs }); scrollTo(0, 0); toast(`已記：膠牙${buy ? '新增' : '消耗'} ${n} 顆`, ['復原', undoTx(txs)]);
  });
  else if (f.id === 'cat-add') run(async () => {
    const v = f.elements.name.value.trim().replace(/\s+/g, ' '), err = catErr(v); if (err) return fail(f, err, 'name');
    await addCat(v); f.elements.name.value = ''; $('.err', f).hidden = true; toast(`已新增類別「${v}」`); $('#cat-add [name=name]')?.focus();
  });
  else if (f.id === 'cat-ren') run(async () => {
    const old = f.dataset.c, v = f.elements.name.value.trim().replace(/\s+/g, ' '); if (v === old) return close();
    const err = catErr(v, old); if (err) return fail(f, err, 'name');
    const u = await moveCat(old, v, allCats().map(c => c === old ? v : c)); close(); toast(`已改名為「${v}」`, ['復原', u]);
  });
  else if (f.id === 'tsafe') run(async () => {
    const v = parseNum(f.elements.safe.value); if (Number.isNaN(v) || v < 0) return fail(f, '要填 0 以上的數字，不提醒就留空白。', 'safe');
    const m = f.dataset.m, l = f.elements.scope.value === 'all' ? M.TEETH.map(n => tooth(n, m)) : D.teeth.filter(i => M.makerOf(i) === m); await Store.setPref(M.safeKey(m), v); await put({ items: l.map(i => ({ ...i, safe: v })) }); close(); toast('已套用警戒線');
  });
});
addEventListener('hashchange', () => { if (gate) return; close(); ui.cart.clear(); ui.mode = 'view'; render(); });
addEventListener('beforeinstallprompt', e => { e.preventDefault(); ui.install = e; if (tab() === 'settings') render(); });
onChange(() => { if (!gate) { keepCart(); render(); } });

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
  const had = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('sw.js').catch(console.error);
  let once; navigator.serviceWorker.addEventListener('controllerchange', () => { if (had && !once) { once = 1; toast('有新版本', ['重新整理', () => location.reload()]); } });
}
