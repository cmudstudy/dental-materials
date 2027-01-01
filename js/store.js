// 儲存層：資料一律先存這台裝置的 IndexedDB，畫面只讀這裡。
// 訪客用 GUEST 這個資料庫；每個登入帳號各有一個自己的資料庫。
// 登入時每次寫入會順便記進 outbox（待上傳），由 cloud.js 傳上去；從雲端來的用 applyRemote() 寫回。
// 每筆資料都有 id、updatedAt，刪除只做記號（deleted），其他裝置才同步得到。
export const GUEST = 'dental-materials';
export const COLS = ['items', 'txs', 'prefs'];
const VER = 2;
let db, name, cloud = false, channel;
export const state = { items: [], txs: [], prefs: [], meta: {}, outbox: new Map() };
const listeners = new Set(), writers = new Set();
export const onChange = fn => listeners.add(fn);
export const onWrite = fn => writers.add(fn);
const emit = src => listeners.forEach(f => f(src)); // src 是 'remote' 表示別台或別的分頁改的

const req = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const done = tx => new Promise((ok, no) => { tx.oncomplete = () => ok(); tx.onerror = tx.onabort = () => no(tx.error || new Error('寫入中斷')); });
const ALL = [...COLS, 'meta', 'outbox'];

function openDB(n) {
  const r = indexedDB.open(n, VER);
  r.onupgradeneeded = () => {
    const has = r.result.objectStoreNames;
    for (const s of COLS) if (!has.contains(s)) r.result.createObjectStore(s, { keyPath: 'id' });
    for (const s of ['meta', 'outbox']) if (!has.contains(s)) r.result.createObjectStore(s, { keyPath: 'k' });
  };
  return req(r);
}
export async function open(n = GUEST, opt = {}) {
  close();
  name = n; cloud = !!opt.cloud;
  await link(); await reload();
  if ('BroadcastChannel' in globalThis) { channel = new BroadcastChannel(n); channel.onmessage = async () => { await reload(); emit('remote'); }; }
}
async function link() {
  const d = db = await openDB(name);
  d.onversionchange = () => { close(); location.reload(); }; // 另一個分頁登出或升級
  d.onclose = () => { if (db === d) db = null; };
}
// iPhone 把 app 放到背景再回來，資料庫連線有時會斷，之後每次存都失敗。斷了就重新連一次再做；連不回來要重新載入網頁才會好（錯誤帶 lost）。
const cut = e => /^(InvalidState|Unknown|Abort)Error$/.test(e?.name) || e?.message === '寫入中斷';
async function steady(fn) {
  try { if (!db) await link(); return await fn(); } catch (e) { if (!cut(e)) throw e; }
  try { db?.close(); await link(); return await fn(); } catch (e) { throw cut(e) ? Object.assign(new Error('資料庫斷線了'), { lost: true, cause: e }) : e; }
}
export const ping = () => steady(() => req(db.transaction('meta').objectStore('meta').count()));
function close() { channel?.close(); channel = null; db?.close(); db = null; }
async function read(d) {
  const tx = d.transaction(ALL), out = {};
  await Promise.all(ALL.map(async s => { out[s] = await req(tx.objectStore(s).getAll()); }));
  return out;
}
async function reload() {
  if (!name) return;
  const r = await steady(() => read(db));
  for (const c of COLS) state[c] = r[c];
  state.meta = Object.fromEntries(r.meta.map(x => [x.k, x.v]));
  state.outbox = new Map(r.outbox.map(x => [x.k, x]));
}
// recs：{ items, txs, prefs }。mark＝要上傳
const write = (...a) => steady(() => save(...a));
async function save(recs, mark, meta) {
  const tx = db.transaction(ALL, 'readwrite'), out = tx.objectStore('outbox'), marks = [];
  const had = Object.fromEntries(COLS.map(c => [c, new Set(mark && recs[c]?.length ? state[c].map(x => x.id) : [])]));
  for (const c of COLS) for (const r of recs[c] || []) {
    tx.objectStore(c).put(r);
    const k = c + '|' + r.id;
    if (mark) { const was = state.outbox.get(k); // fresh：這台剛產生、雲端不可能有的（隨機編號），上傳時不用先比對，省讀取次數
      const o = { k, c, id: r.id, at: r.updatedAt, fresh: was ? !!was.fresh : !had[c].has(r.id) && /^[0-9a-f]{8}-[0-9a-f-]{27}$/.test(r.id) }; out.put(o); marks.push(o); } else out.delete(k);
  }
  for (const k in meta || {}) tx.objectStore('meta').put({ k, v: meta[k] });
  await done(tx);
  for (const c of COLS) if (recs[c]?.length) { const m = new Map(state[c].map(x => [x.id, x])); recs[c].forEach(r => { m.set(r.id, r); if (!mark) state.outbox.delete(c + '|' + r.id); }); state[c] = [...m.values()]; }
  marks.forEach(o => state.outbox.set(o.k, o));
  Object.assign(state.meta, meta);
  channel?.postMessage(1);
}
export async function put(recs) {
  const now = Date.now(), rec = {};
  for (const c of COLS) if (recs[c]?.length) {
    const old = new Map(state[c].map(x => [x.id, x]));
    // 同一批保留先後順序；時間一定比舊的那版晚，別台裝置時鐘快也不會蓋掉
    rec[c] = recs[c].map((r, k) => ({ createdAt: now + k, ...r, updatedAt: Math.max(now, (old.get(r.id)?.updatedAt || 0) + 1) }));
  }
  await write(rec, cloud);
  emit();
  if (cloud) writers.forEach(f => f());
}
// 雲端來的：這台還有沒上傳、而且比較新的修改就留著，其他照雲端
export async function applyRemote(recs, meta) {
  const rec = {}; let n = 0;
  for (const c of COLS) if (recs[c]?.length) {
    const cur = new Map(state[c].map(x => [x.id, x]));
    rec[c] = recs[c].filter(r => { const o = state.outbox.get(c + '|' + r.id); if (o) return o.at < r.updatedAt; return cur.get(r.id)?.updatedAt !== r.updatedAt; });
    n += rec[c].length;
  }
  await write(rec, false, meta);
  if (n) emit('remote');
}
export const isAccount = () => cloud;
export const pending = () => [...state.outbox.values()].map(o => ({ ...o, rec: state[o.c].find(r => r.id === o.id) })).filter(o => o.rec);
export async function uploaded(list) {
  const ok = list.filter(o => state.outbox.get(o.k)?.at === o.at); // 上傳途中又改過的，留著下一輪再傳
  await steady(() => { const tx = db.transaction('outbox', 'readwrite'), s = tx.objectStore('outbox'); ok.forEach(o => s.delete(o.k)); return done(tx); });
  ok.forEach(o => state.outbox.delete(o.k));
}
export async function setMeta(k, v) {
  await steady(() => { const tx = db.transaction('meta', 'readwrite'), s = tx.objectStore('meta'); v === undefined ? s.delete(k) : s.put({ k, v }); return done(tx); });
  if (v === undefined) delete state.meta[k]; else state.meta[k] = v;
}
export const pref = k => state.prefs.find(p => p.id === 'main' && !p.deleted)?.[k] ?? state.meta[k] ?? null;
export const setPref = (k, v) => setPrefs({ [k]: v });
// 一次改好幾個設定，只寫一筆
export async function setPrefs(o) {
  for (const k in o) await setMeta(k, undefined);
  const v = Object.fromEntries(Object.entries(o).map(([k, x]) => [k, x ?? null]));
  await put({ prefs: [{ ...(state.prefs.find(p => p.id === 'main') || { id: 'main' }), ...v }] });
}
// 換成另一份內容（清除全部、復原匯入）：多的標記刪除、不一樣的寫回，其他裝置才會跟著變
export async function replaceAll(target) {
  const strip = ({ updatedAt, createdAt, ...r }) => JSON.stringify(Object.entries(r).sort()), rec = {};
  for (const c of ['items', 'txs']) {
    const want = new Map((target[c] || []).filter(r => !r.deleted).map(r => [r.id, r])), cur = new Map(state[c].map(r => [r.id, r]));
    rec[c] = [...state[c].filter(r => !r.deleted && !want.has(r.id)).map(r => ({ ...r, deleted: true })),
      ...[...want.values()].filter(r => !cur.has(r.id) || strip(cur.get(r.id)) !== strip(r))];
  }
  await put(rec);
}
/* ---------- 其他資料庫 ---------- */
export async function peek(n) { const d = await openDB(n); try { return await read(d); } finally { d.close(); } }
export async function empty(n) {
  const d = n === name && db ? db : await openDB(n), tx = d.transaction(ALL, 'readwrite');
  ALL.forEach(s => tx.objectStore(s).clear());
  await done(tx);
  if (d === db) { await reload(); channel?.postMessage(1); emit(); } else d.close();
}
export async function destroy() { const n = name; close(); await new Promise(ok => { const r = indexedDB.deleteDatabase(n); r.onsuccess = r.onerror = r.onblocked = ok; }); }
