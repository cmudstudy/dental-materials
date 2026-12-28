// 儲存層：全部存在這台裝置的 IndexedDB。
// 每筆資料都有 id、updatedAt，刪除只做記號（deleted），之後接雲端同步時
// 只要用 onWrite() 接到變動、再用 applyRemote() 寫回即可，畫面程式不用改。
const DB = 'dental-materials', VER = 1;
let db;
export const state = { items: [], txs: [], meta: {} };
const listeners = new Set(), writers = new Set();
const channel = 'BroadcastChannel' in globalThis ? new BroadcastChannel(DB) : null;

export const onChange = fn => listeners.add(fn);
export const onWrite = fn => writers.add(fn);
const emit = () => listeners.forEach(f => f());

const req = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const done = tx => new Promise((ok, no) => { tx.oncomplete = () => ok(); tx.onerror = tx.onabort = () => no(tx.error || new Error('寫入中斷')); });

export async function open() {
  const r = indexedDB.open(DB, VER);
  r.onupgradeneeded = () => {
    const d = r.result;
    d.createObjectStore('items', { keyPath: 'id' });
    d.createObjectStore('txs', { keyPath: 'id' });
    d.createObjectStore('meta', { keyPath: 'k' });
  };
  db = await req(r);
  await reload();
  if (channel) channel.onmessage = async () => { await reload(); emit(); };
}
async function reload() {
  const tx = db.transaction(['items', 'txs', 'meta']);
  const [i, t, m] = await Promise.all(['items', 'txs', 'meta'].map(s => req(tx.objectStore(s).getAll())));
  state.items = i; state.txs = t; state.meta = Object.fromEntries(m.map(x => [x.k, x.v]));
}
function merge(list, recs) {
  const m = new Map(list.map(x => [x.id, x]));
  recs.forEach(r => m.set(r.id, r));
  return [...m.values()];
}
async function write({ items = [], txs = [] }) {
  const tx = db.transaction(['items', 'txs'], 'readwrite');
  items.forEach(r => tx.objectStore('items').put(r));
  txs.forEach(r => tx.objectStore('txs').put(r));
  await done(tx);
  state.items = merge(state.items, items);
  state.txs = merge(state.txs, txs);
  channel?.postMessage(1);
  emit();
}
export async function put({ items = [], txs = [] }) {
  const now = Date.now();
  const stamp = (r, k) => ({ createdAt: now + k, ...r, updatedAt: now }); // 同一批保留先後順序
  const rec = { items: items.map(stamp), txs: txs.map(stamp) };
  await write(rec);
  writers.forEach(f => f(rec));
}
export const applyRemote = write;

export async function setMeta(k, v) {
  const tx = db.transaction('meta', 'readwrite');
  v === undefined ? tx.objectStore('meta').delete(k) : tx.objectStore('meta').put({ k, v });
  await done(tx);
  if (v === undefined) delete state.meta[k]; else state.meta[k] = v;
}
// 整份換掉（清除全部、復原上次匯入）
export async function replaceAll({ items, txs }) {
  const tx = db.transaction(['items', 'txs'], 'readwrite');
  const a = tx.objectStore('items'), b = tx.objectStore('txs');
  a.clear(); b.clear();
  items.forEach(r => a.put(r)); txs.forEach(r => b.put(r));
  await done(tx);
  state.items = [...items]; state.txs = [...txs];
  channel?.postMessage(1);
  emit();
}
