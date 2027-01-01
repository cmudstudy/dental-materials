// 純資料邏輯：不碰畫面、不碰儲存，方便測試。
export const DEFAULT_CATS = ['車針', '牙模耗材', '充填耗材', '器械', '設備', '其他'];
export const USES = ['練習', '考試', '報廢', '賣出', '其他'];
export const SALE = '賣出';
export const PAID = ['已付款', '未付款'];
export const ARRIVED = ['已到貨', '預訂中', '待出貨'];
export const TX_LABEL = { in: '新增', out: '消耗', adjust: '盤點' };

// 牙位（FDI）。順序就是面對患者時由左到右。
export const UPPER = [18, 17, 16, 15, 14, 13, 12, 11, 21, 22, 23, 24, 25, 26, 27, 28];
export const LOWER = [48, 47, 46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36, 37, 38];
export const TEETH = [...UPPER, ...LOWER];
const QUAD = { 1: '右上', 2: '左上', 3: '左下', 4: '右下' };
const TOOTH = ['', '正中門齒', '側門齒', '犬齒', '第一小臼齒', '第二小臼齒', '第一大臼齒', '第二大臼齒', '第三大臼齒'];
export const toothName = n => QUAD[Math.floor(n / 10)] + TOOTH[n % 10];
export const isTooth = it => it?.kind === 'tooth';
// 膠牙分原廠 O、副廠 T，牙位號碼前面冠代號（O11、T11），兩廠各自計數。
export const MAKERS = { O: '原廠', T: '副廠' };
export const toothId = (n, m = 'O') => (m === 'T' ? 'TT' : 'T') + n;
export const makerOf = it => it?.maker === 'T' ? 'T' : 'O';
export const toothLabel = it => makerOf(it) + it.tooth;
export const safeKey = m => m === 'T' ? 'toothSafeT' : 'toothSafe';
// 「O11」「T11」「t 36」都認得；只寫號碼的當原廠。
export function parseToothKey(v) {
  const x = /^([OT])?\s*(\d\d)$/i.exec(String(v ?? '').normalize('NFKC').trim());
  return x && TEETH.includes(+x[2]) ? { n: +x[2], m: (x[1] || 'O').toUpperCase() } : null;
}
export function toothFromId(id) {
  const x = /^T(T?)(\d\d)$/.exec(id || '');
  return x && TEETH.includes(+x[2]) ? makeTooth(+x[2], x[1] ? 'T' : 'O') : null;
}

export function makeTooth(n, m = 'O', safe = null) {
  return { id: toothId(n, m), kind: 'tooth', tooth: n, maker: m, code: `T-${m}${n}`, cat: '膠牙', name: `膠牙 ${m}${n}`, opening: 0, safe, note: '' };
}

export const round = n => Math.round((Number(n) || 0) * 100) / 100;
export const live = arr => arr.filter(x => !x.deleted);

export function today(d = new Date()) {
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
export function addMonths(ym, k) {
  const [y, m] = ym.split('-').map(Number);
  const t = y * 12 + (m - 1) + k;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`;
}

// 盤點存「實際數到」(count)；舊版記的盤點沒有 count，照舊當加減幾個 (qty)。
export const isCount = t => t?.type === 'adjust' && t.count !== null && t.count !== undefined && t.count !== '';
export const isSale = t => t.type === 'out' && (t.use === SALE || Number(t.sale) > 0); // 賣出不算用掉
export const arrivedIn = t => t.type !== 'in' || (t.arrived || '已到貨') === '已到貨';
// 排序依據：新增用到貨日（按「到貨了」才有），其他用日期；同一天照記下的先後。
export const whenOf = t => (t.type === 'in' && t.arrivedOn) || t.date;
export const byWhen = (a, b) => whenOf(a).localeCompare(whenOf(b)) || (a.createdAt || 0) - (b.createdAt || 0) || String(a.id).localeCompare(String(b.id));
// 庫存照日期順序算：期初＋已到貨的新增－消耗，遇到盤點就重設成那天數到的數量。
// 還沒到貨的另外算在 coming；used 是用掉的、sold 是賣出的。delta 是每筆盤點實際改了多少（給 Excel 和舊版用）。
export function stockMap(items, txs) {
  const m = new Map(live(items).map(i => [i.id, { stock: Number(i.opening) || 0, coming: 0, used: 0, sold: 0 }]));
  const delta = new Map();
  for (const t of live(txs).filter(t => m.has(t.itemId)).sort(byWhen)) {
    const s = m.get(t.itemId);
    const q = Number(t.qty) || 0;
    if (t.type === 'in') { if (arrivedIn(t)) s.stock += q; else s.coming += q; }
    else if (t.type === 'out') { s.stock -= q; if (isSale(t)) s.sold += q; else s.used += q; }
    else if (isCount(t)) { const c = Number(t.count) || 0; delta.set(t.id, round(c - s.stock)); s.stock = c; }
    else { s.stock += q; delta.set(t.id, round(q)); }
  }
  for (const s of m.values()) { s.stock = round(s.stock); s.coming = round(s.coming); s.used = round(s.used); s.sold = round(s.sold); }
  m.delta = delta;
  return m;
}
// 一個品項在某筆紀錄之前的帳面數量（不含 skip 那筆）。
export function stockBefore(item, txs, t, skip) {
  const l = live(txs).filter(x => x.itemId === item.id && x.id !== skip && byWhen(x, t) < 0);
  return stockMap([item], l).get(item.id).stock;
}
// 這筆之後還有沒有盤點（有的話，這筆不會改變現在的庫存）。
export const countAfter = (txs, t, skip) => live(txs).some(x => x.itemId === t.itemId && x.id !== skip && isCount(x) && byWhen(x, t) > 0);

// 規則沿用試算表：0 → 急需補貨；小於等於警戒線 → 需補貨。警戒線空白 → 不提醒。
// 帳面變成負的另外標出來，表示有新增沒記到，要盤點。
const hasSafe = i => i.safe !== null && i.safe !== undefined && i.safe !== '';
export function statusOf(item, stock) {
  if (stock < 0) return 'neg';
  if (!hasSafe(item)) return stock > 0 ? 'ok' : 'idle';
  if (stock <= 0) return 'out';
  return stock <= Number(item.safe) ? 'low' : 'ok';
}
export const STATUS_LABEL = { neg: '帳面負數', out: '急需補貨', low: '需補貨', ok: '庫存充足', idle: '目前沒有' };
export const needsBuy = (item, stock) => hasSafe(item) && stock <= Number(item.safe);
// 補貨清單：先抓補到警戒線的兩倍（至少 1 個）；已經訂了還沒到的先扣掉，訂夠的不列。stock(id) → { stock, coming }
export function restock(items, stock) {
  const list = []; let ordered = 0;
  for (const item of live(items)) {
    const s = stock(item.id); if (!needsBuy(item, s.stock)) continue;
    const have = Math.max(0, s.stock) + s.coming;
    if (s.coming > 0 && !needsBuy(item, have)) { ordered++; continue; }
    list.push({ item, n: Math.max(1, Math.ceil(Number(item.safe) * 2 - have)) });
  }
  return { list, ordered };
}

export const txTotal = t => round((Number(t.qty) || 0) * (Number(t.price) || 0) + (Number(t.fee) || 0));

export function nextCode(items) {
  let max = 0;
  for (const i of live(items)) { const m = /^D-(\d+)$/.exec(i.code || ''); if (m) max = Math.max(max, +m[1]); }
  return 'D-' + String(max + 1).padStart(3, '0');
}
// 類別清單：使用者排好的順序（存在 prefs 的 cats）在前，品項用到但清單沒有的接在最後（匯入、別台新增的不會不見）。
// 還沒排過時用內建 6 個；「其他」一定在，沒類別的品項都放這裡；膠牙不在清單裡。
export const OTHER = '其他', TOOTH_CAT = '膠牙';
export function catList(saved, items = []) {
  const out = [], add = c => { c = String(c ?? '').trim(); if (c && c !== TOOTH_CAT && !out.includes(c)) out.push(c); };
  (Array.isArray(saved) ? saved : DEFAULT_CATS).forEach(add);
  for (const i of live(items)) if (!isTooth(i)) add(i.cat || OTHER);
  add(OTHER);
  return out;
}
// 依類別順序排品項；同類別照使用者拖的順序（order＝[{ c: 類別, ids: [品項 id…] }]，存在設定的 order），沒排過的、後來才加的照編號接在後面
export function byCat(goods, list, order) {
  const at = new Map(list.map((c, k) => [c, k])), pos = new Map();
  for (const o of order || []) (o?.ids || []).forEach((id, k) => pos.set(o.c + '\n' + id, k));
  const p = i => pos.get((i.cat || OTHER) + '\n' + i.id) ?? 1e9;
  return goods.slice().sort((a, b) => (at.get(a.cat || OTHER) ?? 1e9) - (at.get(b.cat || OTHER) ?? 1e9) || p(a) - p(b) || String(a.code).localeCompare(String(b.code), 'en', { numeric: true }));
}
// 換掉某一類的順序（ids 空的就拿掉那一類），回傳新的整份 order
export function setOrder(order, c, ids) {
  const rest = (order || []).filter(o => o && o.c !== c);
  return ids && ids.length ? [...rest, { c, ids: [...ids] }] : rest;
}
export const orderOf = (order, c) => (order || []).find(o => o && o.c === c)?.ids || null;

export const normName = s => String(s ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();

export function uid() {
  return globalThis.crypto?.randomUUID?.() ?? 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}

export function sortTx(a, b) {
  return b.date.localeCompare(a.date) || (b.createdAt || 0) - (a.createdAt || 0) || String(a.id).localeCompare(String(b.id));
}

// 一次記好幾顆膠牙時共用同一個 batch。同一批而且日期、到貨、付款這些共同欄位都一樣的收成一組（要先排好序），單獨改過的會自己一組。
const batchKey = t => t.batch ? [t.batch, t.type, t.date, t.arrived || '已到貨', t.arrivedOn, t.paid, t.vendor, t.contact, t.use, t.note].map(x => x ?? '').join('\n') : '';
export const sameBatch = (a, b) => !!a.batch && batchKey(a) === batchKey(b);
export function groupTx(list) {
  const out = [], at = new Map();
  for (const t of list) {
    const k = batchKey(t);
    if (k && at.has(k)) { at.get(k).push(t); continue; }
    const g = [t]; if (k) at.set(k, g); out.push(g);
  }
  for (const g of out) g.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  return out;
}

// 把訪客資料併進帳號：同名品項和同一牙位合成一項（期初庫存以帳號的為準），紀錄改掛過去；已經有的紀錄不重複。
export function mergeGuest(acct, guest) {
  const pool = live(acct.items), ids = new Set(acct.txs.map(t => t.id)), to = new Map(), items = [], out = [];
  for (const g of live(guest.items)) {
    const same = pool.find(i => i.id === g.id || (!isTooth(i) && !isTooth(g) && normName(i.name) === normName(g.name)));
    if (same) { to.set(g.id, same.id); continue; }
    const n = { ...g }; if (!isTooth(n) && pool.some(i => i.code === n.code)) n.code = nextCode(pool);
    pool.push(n); items.push(n); to.set(g.id, n.id);
  }
  for (const t of live(guest.txs)) if (!ids.has(t.id) && to.has(t.itemId)) out.push({ ...t, itemId: to.get(t.itemId) });
  return { items, txs: out };
}

// from、to 是「年-月」，空白就不限。賣出另外算，不算進用量。
export function stats(items, txs, from, to) {
  const byId = new Map(items.map(i => [i.id, i]));
  const months = new Map(), used = new Map(), cat = new Map();
  let spend = 0, usedTotal = 0, unpaid = 0, sales = 0, sold = 0;
  for (const t of live(txs)) {
    const ym = t.date.slice(0, 7), q = Number(t.qty) || 0;
    if ((from && ym < from) || (to && ym > to)) continue;
    const it = byId.get(t.itemId); if (!it || it.deleted) continue;
    if (t.type === 'in') {
      const v = txTotal(t);
      spend += v; if (t.paid === '未付款') unpaid += v;
      months.set(ym, (months.get(ym) || 0) + v);
      const c = it.cat || '其他'; cat.set(c, (cat.get(c) || 0) + v);
    } else if (t.type === 'out') {
      if (isSale(t)) { sold += q; sales += Number(t.sale) || 0; }
      else { usedTotal += q; used.set(it.id, (used.get(it.id) || 0) + q); }
    }
  }
  const desc = m => [...m].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
  return { spend: round(spend), unpaid: round(unpaid), sales: round(sales), net: round(spend - sales), usedTotal: round(usedTotal), sold: round(sold), months, used: desc(used), cat: desc(cat) };
}
