// Excel 匯出與匯入。工作表與欄名沿用原本的「牙科工具&耗材使用與購買紀錄表」，
// 所以匯出的檔案、原本的試算表都可以直接匯入。
import { live, stockMap, isCount, statusOf, STATUS_LABEL, isTooth, toothName, toothId, makeTooth, toothLabel, parseToothKey, TEETH, normName, nextCode, uid, sortTx, round, txTotal, DEFAULT_CATS, catList, byCat, ARRIVED, PAID, USES } from './model.js';

export const S = { items: '庫存總覽與耗材主檔', buy: '購買與叫貨紀錄表', use: '日常領用與消耗紀錄表', adj: '盤點調整紀錄', tooth: '膠牙庫存', toothTx: '膠牙紀錄' };
const ID = '系統ID（勿改）', BATCH = '批次（勿改）';
const MAIN = 'FF0D6660', LINE = 'FFC5D4D0';

/* ---------- 匯出 ---------- */
export function buildWorkbook(ExcelJS, st) {
  const wb = new ExcelJS.Workbook();
  wb.creator = '牙材管理'; wb.created = new Date();
  wb.calcProperties.fullCalcOnLoad = true;
  const items = live(st.items), txs = live(st.txs).slice().sort(sortTx).reverse();
  const sm = stockMap(items, txs), byId = new Map(items.map(i => [i.id, i]));
  // 品項表照使用者排的類別順序，同類別照拖的順序（沒排過的照編號）；拖過的類別在「排序」欄寫第幾個，匯入時讀回來
  const main = live(st.prefs || []).find(p => p.id === 'main'), order = main?.order || [];
  const goods = byCat(items.filter(i => !isTooth(i)), catList(main?.cats, items), order);
  const rank = new Map(); for (const o of order) if (o?.c) goods.filter(i => (i.cat || '其他') === o.c && o.ids?.includes(i.id)).forEach((i, k) => rank.set(i.id, k + 1));
  const teeth = ['O', 'T'].flatMap(m => TEETH.map(n => byId.get(toothId(n, m)) || makeTooth(n, m)));
  const pick = (type, tooth) => txs.filter(t => (!type || t.type === type) && byId.has(t.itemId) && isTooth(byId.get(t.itemId)) === tooth);
  const d = s => { const [y, m, dd] = s.split('-').map(Number); return new Date(Date.UTC(y, m - 1, dd)); };
  const num = v => (v === null || v === undefined || v === '' ? null : Number(v));
  const f = (formula, result) => ({ formula, result });
  const col = (name, c) => `'${name}'!$${c}$2:$${c}$5000`;
  // 盤點的「調整數量」照日期順序重算，Excel 的目前庫存公式（期初＋新增－消耗＋調整）才會和網站一樣
  const dq = t => t.type === 'adjust' ? sm.delta.get(t.id) ?? t.qty : t.qty, dd = v => v ? d(v) : null;

  const sheet = (name, cols, rows) => {
    const ws = wb.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] });
    ws.columns = [...cols, [ID, 14]].map(([header, width, fmt]) => ({ header, width, style: fmt ? { numFmt: fmt } : {} }));
    rows.forEach(r => ws.addRow(r));
    const last = cols.length + 1;
    ws.getColumn(last).hidden = true;
    const h = ws.getRow(1); h.height = 24;
    for (let c = 1; c <= last; c++) {
      const cell = h.getCell(c);
      cell.numFmt = 'General';
      cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: MAIN } };
      cell.alignment = { vertical: 'middle' };
    }
    ws.eachRow((row, i) => { if (i > 1) for (let c = 1; c < last; c++) row.getCell(c).border = { bottom: { style: 'hair', color: { argb: LINE } } }; });
    ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: cols.length } };
    return ws;
  };
  const list = (ws, c, formula, n) => { for (let r = 2; r <= n; r++) ws.getCell(r, c).dataValidation = { type: 'list', allowBlank: true, showErrorMessage: false, formulae: [formula] }; };
  const statusF = (stock, safe) => `IF(${stock}<0,"帳面負數",IF(${safe}="",IF(${stock}>0,"庫存充足","目前沒有"),IF(${stock}<=0,"急需補貨",IF(${stock}<=${safe},"需補貨","庫存充足"))))`;
  const colorStatus = (ws, ref) => ws.addConditionalFormatting({ ref, rules: [
    ...['帳面負數', '急需補貨'].map((text, k) => ({ type: 'containsText', operator: 'containsText', text, priority: k + 1, style: { font: { bold: true, color: { argb: 'FFB3261E' } }, fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: 'FFFBE0DD' } } } })),
    { type: 'containsText', operator: 'containsText', text: '需補貨', priority: 3, style: { font: { color: { argb: 'FF7A5200' } }, fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: 'FFFCEBC5' } } } },
  ] });

  // 目前庫存用「品名」對，不用編號：原表就是因為漏填編號才沒算進去
  const w1 = sheet(S.items, [['編號', 9], ['類別', 11], ['品名', 28], ['品牌', 14], ['規格', 20], ['期初庫存', 10], ['目前庫存', 10], ['安全庫存警戒線', 15], ['庫存狀態', 11], ['備註 / 保養禁忌', 40], ['排序', 7]],
    goods.map((i, k) => {
      const r = k + 2, s = sm.get(i.id).stock;
      const crit = /[~*?]|^[<>=]/.test(i.name) ? `"="&SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(C${r},"~","~~"),"*","~*"),"?","~?")` : `C${r}`;
      return [i.code, i.cat, i.name, i.brand || null, i.spec || null, Number(i.opening) || 0,
        f(`F${r}+SUMIFS(${col(S.buy, 'D')},${col(S.buy, 'C')},${crit},${col(S.buy, 'K')},"已到貨")-SUMIFS(${col(S.use, 'D')},${col(S.use, 'C')},${crit})+SUMIFS(${col(S.adj, 'D')},${col(S.adj, 'C')},${crit})`, s),
        num(i.safe), f(statusF(`G${r}`, `H${r}`), STATUS_LABEL[statusOf(i, s)]), i.note || null, rank.get(i.id) ?? null, i.id];
    }));
  colorStatus(w1, 'I2:I1000');

  const buy = pick('in', false);
  const w2 = sheet(S.buy, [['購買日期', 12, 'yyyy/mm/dd'], ['編號', 9], ['品名', 28], ['購買數量', 10], ['單價 (TWD)', 11, '#,##0.##'], ['雜費', 9, '#,##0.##'], ['總金額 (TWD)', 13, '#,##0.##'], ['購買通路', 16], ['窗口', 14], ['付款狀態', 10], ['到貨狀態', 10], ['發票 / 收據備註', 30], ['到貨日期', 12, 'yyyy/mm/dd']],
    buy.map((t, k) => { const i = byId.get(t.itemId), r = k + 2; return [d(t.date), i.code, i.name, t.qty, num(t.price), num(t.fee), f(`D${r}*E${r}+F${r}`, txTotal(t)), t.vendor || null, t.contact || null, t.paid || null, t.arrived || '已到貨', t.note || null, dd(t.arrivedOn), t.id]; }));
  const use = pick('out', false);
  const w3 = sheet(S.use, [['日期', 12, 'yyyy/mm/dd'], ['編號', 9], ['品名', 28], ['消耗數量', 10], ['用途', 10], ['操作項目說明', 40], ['賣出金額 (TWD)', 13, '#,##0.##']],
    use.map(t => { const i = byId.get(t.itemId); return [d(t.date), i.code, i.name, t.qty, t.use || null, t.note || null, num(t.sale), t.id]; }));
  const adj = pick('adjust', false);
  const w4 = sheet(S.adj, [['日期', 12, 'yyyy/mm/dd'], ['編號', 9], ['品名', 28], ['調整數量', 10], ['說明', 40], ['盤點後數量', 11]],
    adj.map(t => { const i = byId.get(t.itemId); return [d(t.date), i.code, i.name, dq(t), t.note || null, isCount(t) ? num(t.count) : null, t.id]; }));

  const w5 = sheet(S.tooth, [['牙位', 7], ['名稱', 18], ['期初庫存', 10], ['目前庫存', 10], ['安全庫存警戒線', 15], ['庫存狀態', 11], ['備註', 30]],
    teeth.map((i, k) => { const r = k + 2, s = sm.get(i.id)?.stock ?? 0; const q = (t, extra = '') => `SUMIFS(${col(S.toothTx, 'D')},${col(S.toothTx, 'B')},A${r},${col(S.toothTx, 'C')},"${t}"${extra})`;
      return [toothLabel(i), toothName(i.tooth), Number(i.opening) || 0, f(`C${r}+${q('新增', `,${col(S.toothTx, 'J')},"已到貨"`)}-${q('消耗')}+${q('盤點')}`, s), num(i.safe), f(statusF(`D${r}`, `E${r}`), STATUS_LABEL[statusOf(i, s)]), i.note || null, i.id]; }));
  colorStatus(w5, `F2:F${teeth.length + 1}`);
  const label = { in: '新增', out: '消耗', adjust: '盤點' };
  // 「窗口」「批次」放最後面，前面欄位的公式位置才不會跑掉；批次＝同一次記的好幾顆，隱藏起來
  const tt = pick(null, true), w6 = sheet(S.toothTx, [['日期', 12, 'yyyy/mm/dd'], ['牙位', 7], ['類型', 8], ['數量', 8], ['單價 (TWD)', 11, '#,##0.##'], ['雜費', 9, '#,##0.##'], ['總金額 (TWD)', 13, '#,##0.##'], ['購買通路', 16], ['付款狀態', 10], ['到貨狀態', 10], ['用途', 10], ['說明', 40], ['賣出金額 (TWD)', 13, '#,##0.##'], ['到貨日期', 12, 'yyyy/mm/dd'], ['盤點後數量', 11], ['窗口', 14], [BATCH, 14]],
    tt.map((t, k) => { const r = k + 2, b = t.type === 'in'; return [d(t.date), toothLabel(byId.get(t.itemId)), label[t.type], dq(t), b ? num(t.price) : null, b ? num(t.fee) : null, b ? f(`D${r}*E${r}+F${r}`, txTotal(t)) : null, t.vendor || null, b ? t.paid || null : null, b ? t.arrived || '已到貨' : null, t.use || null, t.note || null, t.type === 'out' ? num(t.sale) : null, b ? dd(t.arrivedOn) : null, isCount(t) ? num(t.count) : null, b ? t.contact || null : null, t.batch || null, t.id]; }));
  w6.getColumn(17).hidden = true;

  const names = `'${S.items}'!$C$2:$C$1000`, q = a => `"${a.join(',')}"`;
  [w2, w3, w4].forEach((w, k) => list(w, 3, names, [buy, use, adj][k].length + 200));
  list(w2, 10, q(PAID), buy.length + 200); list(w2, 11, q(ARRIVED), buy.length + 200);
  list(w3, 5, q(USES), use.length + 200);
  const nt = tt.length + 200; list(w6, 3, q(['新增', '消耗', '盤點']), nt); list(w6, 9, q(PAID), nt); list(w6, 10, q(ARRIVED), nt); list(w6, 11, q(USES), nt);
  return wb;
}

/* ---------- 讀檔 ---------- */
const norm = s => String(s ?? '').normalize('NFKC').replace(/[\s/()·.]/g, '');
function val(cell) {
  let v = cell?.value;
  if (v && typeof v === 'object' && !(v instanceof Date)) {
    if ('result' in v || 'formula' in v || 'sharedFormula' in v) v = v.result;
    else if (v.richText) v = v.richText.map(r => r.text).join('');
    else if ('text' in v) v = typeof v.text === 'object' ? v.text?.richText?.map(r => r.text).join('') : v.text;
    else if ('error' in v) v = null;
    if (v && typeof v === 'object' && !(v instanceof Date)) v = null;
  }
  return v === undefined ? null : v;
}
export function toNum(v) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const s = String(v).normalize('NFKC').replace(/NT\$|TWD|[$,\s元]/gi, '');
  return /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : null;
}
export function toDate(v) {
  const p = n => String(n).padStart(2, '0');
  if (typeof v === 'number' && v > 20000 && v < 80000) v = new Date(Date.UTC(1899, 11, 30) + Math.floor(v) * 864e5);
  if (v instanceof Date) return isNaN(v) ? null : `${v.getUTCFullYear()}-${p(v.getUTCMonth() + 1)}-${p(v.getUTCDate())}`;
  const m = /^(\d{2,4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?/.exec(String(v ?? '').normalize('NFKC').trim());
  if (!m) return null;
  let y = +m[1]; if (y < 1000) y += 1911; // 民國年
  const t = new Date(Date.UTC(y, m[2] - 1, +m[3]));
  return t.getUTCMonth() === m[2] - 1 && t.getUTCDate() === +m[3] ? `${y}-${p(m[2])}-${p(m[3])}` : null;
}
const text = v => v === null || v === undefined ? '' : v instanceof Date ? toDate(v) : String(v).trim();

const has = (...a) => h => a.some(x => h.startsWith(norm(x)));
const is = (...a) => h => a.some(x => h === norm(x));
// 舊表的「單位」「存放位置」欄只認得、不存，免得被併進備註
const COLS = {
  items: { id: is(ID), code: is('編號'), cat: is('類別'), name: is('品名'), brand: is('品牌'), spec: has('規格'), unit: is('單位'), opening: is('期初庫存'), safe: has('安全庫存', '警戒線'), loc: is('存放位置'), note: has('備註'), sort: is('排序') },
  tx: { id: is(ID), date: is('日期', '購買日期'), code: is('編號'), name: is('品名'), tooth: is('牙位'), kind: is('類型'), qty: has('購買數量', '消耗數量', '領用消耗數量', '調整數量', '數量'), price: has('單價'), fee: h => /雜費/.test(h), total: has('總金額'), vendor: has('購買通路'), contact: has('窗口', '業務'), paid: is('付款狀態'), arrived: is('到貨狀態'), use: has('使用用途', '用途'), note: has('操作項目說明', '發票', '說明', '備註'), sale: has('賣出金額'), arrivedOn: is('到貨日期'), count: has('盤點後數量'), batch: is(BATCH) },
  tooth: { id: is(ID), tooth: is('牙位'), label: is('名稱'), opening: is('期初庫存'), safe: has('安全庫存', '警戒線'), note: has('備註') },
};
const COMPUTED = has('目前庫存', '庫存狀態');

function rowsOf(ws, spec, must) {
  let head = 0, map = {}, extra = [];
  for (let r = 1; r <= Math.min(8, ws.rowCount) && !head; r++) {
    const m = {}, ex = [];
    ws.getRow(r).eachCell((c, i) => {
      const h = norm(val(c)); if (!h) return;
      const k = Object.keys(spec).find(k => m[k] === undefined && spec[k](h));
      if (k) m[k] = i; else if (!COMPUTED(h)) ex.push([i, text(val(c))]);
    });
    if (must.every(k => m[k] !== undefined)) { head = r; map = m; extra = ex; }
  }
  if (!head) return null;
  const out = [];
  for (let r = head + 1; r <= ws.rowCount; r++) {
    const row = ws.getRow(r), o = { _row: r, _sheet: ws.name };
    for (const k in map) o[k] = val(row.getCell(map[k]));
    // 不認得的欄位不丟掉，併進備註
    o._extra = extra.map(([i, h]) => [h, text(val(row.getCell(i)))]).filter(x => x[1]).map(([h, v]) => `${h}：${v}`);
    out.push(o);
  }
  return out;
}
const withExtra = (note, ex) => [text(note), ...ex].filter(Boolean).join('；');
function hash(s) {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (const ch of s) { const c = ch.codePointAt(0); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (b >>> 0).toString(36) + (a >>> 0).toString(36);
}

export function parseWorkbook(wb) {
  const out = { items: [], teeth: [], txs: [], warnings: [], sheets: [] };
  const seen = new Set();
  const cleanId = v => { const s = text(v); if (!/^(?!__)[\w-]{1,80}$/.test(s) || seen.has(s)) return ''; seen.add(s); return s; }; // 在 Excel 複製整列會連 ID 一起複製，第二筆起當新的
  const warn = (r, m) => out.warnings.push(`「${r._sheet}」第 ${r._row} 列：${m}`);
  for (const ws of wb.worksheets) {
    const n = ws.name;
    const type = /膠牙庫存/.test(n) ? 'tooth' : /膠牙/.test(n) ? 'toothTx' : /主檔|庫存總覽/.test(n) ? 'items' : /購買|叫貨/.test(n) ? 'in' : /消耗|領用/.test(n) ? 'out' : /盤點/.test(n) ? 'adjust' : null;
    if (!type) continue;
    if (type === 'items') {
      const rows = rowsOf(ws, COLS.items, ['name']); if (!rows) { out.warnings.push(`「${n}」找不到「品名」欄，整張略過`); continue; }
      out.sheets.push(n);
      for (const r of rows) {
        const name = text(r.name); if (!name) { if (text(r.code) || text(r.cat)) warn(r, '沒有品名，略過'); continue; }
        const safe = toNum(r.safe);
        if (text(r.opening) && toNum(r.opening) === null) warn(r, `期初庫存「${text(r.opening)}」不是數字，當作 0`);
        out.items.push({ id: cleanId(r.id), code: text(r.code), cat: text(r.cat) || '其他', name, brand: text(r.brand), spec: text(r.spec), opening: toNum(r.opening) ?? 0, safe, note: withExtra(r.note, r._extra), _sort: toNum(r.sort) });
      }
    } else if (type === 'tooth') {
      const rows = rowsOf(ws, COLS.tooth, ['tooth']); if (!rows) { out.warnings.push(`「${n}」找不到「牙位」欄，整張略過`); continue; }
      out.sheets.push(n);
      for (const r of rows) {
        if (!text(r.tooth)) continue;
        const k = parseToothKey(text(r.tooth)); if (!k) { warn(r, `沒有牙位 ${text(r.tooth)}，牙位要寫成 O11 或 T11，略過`); continue; }
        out.teeth.push({ tooth: k.n, maker: k.m, opening: toNum(r.opening) ?? 0, safe: toNum(r.safe), note: text(r.note) });
      }
    } else {
      const tooth = type === 'toothTx';
      const rows = rowsOf(ws, COLS.tx, tooth ? ['date', 'tooth', 'kind', 'qty'] : ['date', 'qty', 'name']); if (!rows) { out.warnings.push(`「${n}」找不到日期、數量等必要欄位，整張略過`); continue; }
      out.sheets.push(n);
      for (const r of rows) {
        const name = text(r.name), code = text(r.code), tk = tooth ? parseToothKey(text(r.tooth)) : null, tn = text(r.tooth) || null;
        if (!name && !code && tn === null) { if (toDate(r.date) || toNum(r.qty)) warn(r, '沒有寫是哪個品項，略過'); continue; }
        const date = toDate(r.date), k = tooth ? { 新增: 'in', 購入: 'in', 消耗: 'out', 盤點: 'adjust' }[text(r.kind)] : type;
        const count = k === 'adjust' ? toNum(r.count) : null, qty = toNum(r.qty) ?? (count !== null ? 0 : null);
        if (!date) { warn(r, `日期「${text(r.date) || '空白'}」看不懂，略過`); continue; }
        if (qty === null || (type !== 'adjust' && !tooth && qty <= 0)) { warn(r, `數量「${text(r.qty) || '空白'}」不對，略過`); continue; }
        if (!k) { warn(r, `類型「${text(r.kind)}」要填新增、消耗或盤點，略過`); continue; }
        if (tooth && !tk) { warn(r, `沒有牙位 ${text(r.tooth)}，牙位要寫成 O11 或 T11，略過`); continue; }
        if (tooth && k !== 'adjust' && qty <= 0) { warn(r, `數量「${qty}」不對，略過`); continue; }
        const t = { id: cleanId(r.id), type: k, date, qty, note: withExtra(r.note, r._extra), _name: name, _code: code, _tooth: tk ? tk.m + tk.n : null };
        if (count !== null) { if (count < 0) { warn(r, `盤點後數量「${count}」不能是負的，略過`); continue; } t.count = count; }
        if (k === 'in') {
          t.price = toNum(r.price); t.fee = toNum(r.fee); t.vendor = text(r.vendor); t.contact = text(r.contact);
          t.paid = text(r.paid) || '已付款'; t.arrived = text(r.arrived) || '已到貨';
          const total = toNum(r.total);
          if (t.price === null && total) t.price = round((total - (t.fee || 0)) / qty);
          const on = toDate(r.arrivedOn); if (on && t.arrived === '已到貨') t.arrivedOn = on;
        }
        if (k === 'out') { t.use = text(r.use); const sale = toNum(r.sale); if (sale !== null) t.sale = sale; }
        if (tooth && /^[\w-]{1,80}$/.test(text(r.batch))) t.batch = text(r.batch);
        out.txs.push(t);
      }
    }
  }
  if (!out.sheets.length) out.warnings.push('這個檔案裡沒有認得的工作表。工作表名稱要包含「主檔」「購買」「消耗」「盤點」或「膠牙」。');
  // 沒有 ID 的紀錄用內容算出固定 ID，同一個檔案匯入兩次才不會重複
  // （有 ID 的列也要算進次數，複製出來的列才會被當成新的一筆）
  const key = t => [t.type, t.date, t._tooth ?? normName(t._name || t._code), t.qty, t.price ?? '', t.vendor ?? '', t.note].join('|');
  const count = new Map(), next = k => { const c = (count.get(k) || 0) + 1; count.set(k, c); return c; };
  out.txs.filter(t => t.id).forEach(t => next(key(t)));
  for (const t of out.txs.filter(t => !t.id)) {
    const k = key(t); let id;
    do id = 'x' + hash(k + '|' + next(k)); while (seen.has(id));
    seen.add(id); t.id = id; t._noId = true;
  }
  return out;
}

/* ---------- 比對：算出要寫入什麼，先給使用者看過再寫 ---------- */
const same = (a, b, keys) => keys.every(k => (a[k] ?? '') === (b[k] ?? ''));
const IK = ['code', 'cat', 'name', 'brand', 'spec', 'opening', 'safe', 'note'];
const TK = ['itemId', 'type', 'date', 'qty', 'price', 'fee', 'vendor', 'contact', 'paid', 'arrived', 'use', 'note', 'sale', 'arrivedOn', 'count'];
const TKC = TK.filter(k => k !== 'qty'); // 盤點有實際數到時，差幾個是算出來的，不拿來比

// back：檔案裡有以前刪掉的紀錄（按復原、清除全部、刪品項都會留記號）時，要不要一起加回來
export function planImport(st, parsed, mode = 'merge', back = true) {
  const plan = { mode, items: [], txs: [], newItems: 0, updItems: 0, newTxs: 0, updTxs: 0, dup: 0, gone: 0, created: [], warnings: [...parsed.warnings], removed: 0, removedItems: 0 };
  const replace = mode === 'replace';
  const cur = replace ? [] : live(st.items);
  const pool = new Map(cur.map(i => [i.id, { ...i }]));
  const oldItems = new Map(st.items.map(i => [i.id, i])), oldTxs = new Map(st.txs.map(t => [t.id, t]));
  const goods = () => [...pool.values()].filter(i => !isTooth(i));
  const byName = n => goods().find(i => normName(i.name) === normName(n));
  const fileCode = new Map(), touched = new Set(), isNew = new Set();

  const ranked = []; // [品項 id, 排序欄的數字]
  for (const r of parsed.items) {
    const { id, _sort, ...f } = r;
    let hit = id && pool.get(id), fill = false;
    if (hit && normName(hit.name) !== normName(f.name) && byName(f.name)) { plan.warnings.push(`「${f.name}」和另一個品項同名，已併成同一項`); hit = byName(f.name); fill = true; }
    if (!hit) { hit = byName(f.name); fill = !!hit; }
    if (hit) {
      const next = { ...hit };
      if (fill) { for (const k of ['brand', 'spec', 'note']) if (!next[k] && f[k]) next[k] = f[k]; if (next.safe == null && f.safe != null) next.safe = f.safe; }
      else { Object.assign(next, f); if (!f.code) next.code = hit.code; }
      if (!same(hit, next, IK)) { pool.set(hit.id, next); touched.add(hit.id); }
      if (f.code) fileCode.set(f.code, hit.id);
      if (_sort != null) ranked.push([hit.id, _sort]);
    } else {
      const nid = id || uid();
      const code = f.code && !goods().some(i => i.code === f.code) ? f.code : nextCode(goods());
      pool.set(nid, { id: nid, ...f, code }); touched.add(nid); isNew.add(nid);
      if (f.code) fileCode.set(f.code, nid);
      if (_sort != null) ranked.push([nid, _sort]);
    }
  }
  for (const r of parsed.teeth) {
    const id = toothId(r.tooth, r.maker), hit = pool.get(id);
    if (!hit && !r.opening && r.safe == null && !r.note) continue;
    const next = { ...(hit || makeTooth(r.tooth, r.maker)), opening: r.opening, safe: r.safe, note: r.note };
    if (!hit) isNew.add(id);
    if (!hit || !same(hit, next, IK)) { pool.set(id, next); touched.add(id); }
  }
  const find = t => {
    if (t._tooth) { const k = parseToothKey(t._tooth), id = toothId(k.n, k.m); if (!pool.has(id)) { pool.set(id, makeTooth(k.n, k.m)); touched.add(id); isNew.add(id); } return id; }
    const a = t._name && byName(t._name); if (a) return a.id;
    if (t._code && fileCode.has(t._code) && !t._name) return fileCode.get(t._code);
    if (t._code && !t._name) { const c = goods().find(i => i.code === t._code); if (c) return c.id; }
    if (t._code && t._name && fileCode.has(t._code)) return fileCode.get(t._code); // 名稱寫法不同但編號對得上
    if (!t._name) return null;
    const id = uid(); // 主檔沒有這個品項：自動補建
    pool.set(id, { id, code: nextCode(goods()), cat: /^bur\b|^bur-/i.test(t._name) ? '車針' : '其他', name: t._name, opening: 0, safe: null, note: '' });
    touched.add(id); isNew.add(id); plan.created.push(t._name);
    return id;
  };
  const keep = new Set();
  for (const r of parsed.txs) {
    const old = oldTxs.get(r.id);
    if (old?.deleted && !replace) { plan.gone++; if (!back) continue; }
    const itemId = find(r);
    if (!itemId) { plan.warnings.push(`${r.date} 的紀錄找不到編號 ${r._code}，略過`); continue; }
    const t = Object.fromEntries(Object.entries({ ...r, itemId }).filter(([k]) => !k.startsWith('_')));
    keep.add(t.id);
    if (old && !replace) {
      const next = { ...old, ...t }; delete next.deleted;
      if (old.deleted) { plan.txs.push(next); plan.newTxs++; continue; }
      if (r._noId || same(old, t, isCount(t) ? TKC : TK)) { plan.dup++; continue; }
      plan.txs.push(next); plan.updTxs++;
    } else { plan.txs.push(old ? { createdAt: old.createdAt, ...t } : t); plan.newTxs++; }
  }
  for (const id of touched) { const i = pool.get(id); if (isTooth(i) && isNew.has(id) && !replace) plan.items.push(i); else plan.items.push(oldItems.has(id) ? { createdAt: oldItems.get(id).createdAt, ...i } : i); }
  // 「排序」欄：有填的類別照數字排（一樣的照檔案裡的先後），沒填的品項接在後面；沒有這欄的檔（原本的試算表）不動順序
  const ord = new Map();
  ranked.forEach(([id, k], at) => { const i = pool.get(id); if (!i || isTooth(i)) return; const c = i.cat || '其他'; if (!ord.has(c)) ord.set(c, []); if (!ord.get(c).some(x => x[0] === id)) ord.get(c).push([id, k, at]); });
  plan.order = [...ord].map(([c, l]) => ({ c, ids: l.sort((a, b) => a[1] - b[1] || a[2] - b[2]).map(x => x[0]) }));
  plan.newItems = [...isNew].filter(id => !isTooth(pool.get(id))).length;
  plan.updItems = [...touched].filter(id => !isNew.has(id)).length;
  if (replace) {
    const ids = new Set(plan.items.map(i => i.id));
    plan.goneItems = live(st.items).filter(i => !ids.has(i.id)).map(i => ({ ...i, deleted: true }));
    plan.goneTxs = live(st.txs).filter(t => !keep.has(t.id)).map(t => ({ ...t, deleted: true }));
    plan.removed = plan.goneTxs.length;
    plan.removedItems = plan.goneItems.filter(i => !isTooth(i)).length;
  }
  return plan;
}
export { DEFAULT_CATS };
