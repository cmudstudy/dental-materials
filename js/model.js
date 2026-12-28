// 純資料邏輯：不碰畫面、不碰儲存，方便測試。
export const DEFAULT_CATS = ['車針', '牙模耗材', '充填耗材', '器械', '設備', '其他'];
export const USES = ['練習', '考試', '報廢', '賣出', '其他'];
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
  return { id: toothId(n, m), kind: 'tooth', tooth: n, maker: m, code: `T-${m}${n}`, cat: '膠牙', name: `膠牙 ${m}${n}`, unit: '顆', opening: 0, safe, note: '' };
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

// 庫存＝期初＋已到貨的新增－消耗＋盤點調整；還沒到貨的另外算在 coming。
export function stockMap(items, txs) {
  const m = new Map(live(items).map(i => [i.id, { stock: Number(i.opening) || 0, coming: 0, used: 0 }]));
  for (const t of live(txs)) {
    const s = m.get(t.itemId);
    if (!s) continue;
    const q = Number(t.qty) || 0;
    if (t.type === 'in') { if ((t.arrived || '已到貨') === '已到貨') s.stock += q; else s.coming += q; }
    else if (t.type === 'out') { s.stock -= q; s.used += q; }
    else s.stock += q;
  }
  for (const s of m.values()) { s.stock = round(s.stock); s.coming = round(s.coming); s.used = round(s.used); }
  return m;
}

// 規則沿用試算表：0 → 急需補貨；小於等於警戒線 → 需補貨。警戒線空白 → 不提醒。
export function statusOf(item, stock) {
  const has = item.safe !== null && item.safe !== undefined && item.safe !== '';
  if (!has) return stock > 0 ? 'ok' : 'idle';
  if (stock <= 0) return 'out';
  return stock <= Number(item.safe) ? 'low' : 'ok';
}
export const STATUS_LABEL = { out: '急需補貨', low: '需補貨', ok: '庫存充足', idle: '目前沒有' };

export const txTotal = t => round((Number(t.qty) || 0) * (Number(t.price) || 0) + (Number(t.fee) || 0));

export function nextCode(items) {
  let max = 0;
  for (const i of live(items)) { const m = /^D-(\d+)$/.exec(i.code || ''); if (m) max = Math.max(max, +m[1]); }
  return 'D-' + String(max + 1).padStart(3, '0');
}
export const normName = s => String(s ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();

export function uid() {
  return globalThis.crypto?.randomUUID?.() ?? 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}

export function sortTx(a, b) {
  return b.date.localeCompare(a.date) || (b.createdAt || 0) - (a.createdAt || 0) || String(a.id).localeCompare(String(b.id));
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

export function stats(items, txs, from) {
  const byId = new Map(items.map(i => [i.id, i]));
  const months = new Map(), used = new Map(), cat = new Map();
  let spend = 0, usedTotal = 0, unpaid = 0;
  for (const t of live(txs)) {
    if (from && t.date.slice(0, 7) < from) continue;
    const it = byId.get(t.itemId); if (!it || it.deleted) continue;
    if (t.type === 'in') {
      const v = txTotal(t), ym = t.date.slice(0, 7);
      spend += v; if (t.paid === '未付款') unpaid += v;
      months.set(ym, (months.get(ym) || 0) + v);
      const c = it.cat || '其他'; cat.set(c, (cat.get(c) || 0) + v);
    } else if (t.type === 'out') {
      usedTotal += Number(t.qty) || 0;
      used.set(it.id, (used.get(it.id) || 0) + (Number(t.qty) || 0));
    }
  }
  const desc = m => [...m].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
  return { spend: round(spend), unpaid: round(unpaid), usedTotal: round(usedTotal), months, used: desc(used), cat: desc(cat) };
}
