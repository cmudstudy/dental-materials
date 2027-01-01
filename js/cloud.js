// 雲端：Google 登入＋Firestore。資料在 dental/<登入編號>/{items,txs,prefs}/<編號>。
// 任何 Google 帳號都能登入，每個人只讀寫得到自己的那一份（規則在 firebase/firestore.rules）。
// 只讀上次之後有變動的（updatedAt 是伺服器時間）；at 是修改那台裝置的時間，用來決定誰比較新。
import * as Store from './store.js';
let auth, fs, user = null, offs = [], turn = 0, pushing = false, err = '', H = {}, queue = Promise.resolve();
const ready = {}, reads = {}, errs = {}, retries = new Map(), broken = new Set(); // reads：這次打開各讀了幾份，測試用
const setErr = (k, msg) => { if (msg) errs[k] = msg; else delete errs[k]; err = Object.values(errs)[0] || ''; };
const clearErrs = () => { for (const k in errs) delete errs[k]; err = ''; };
export const status = () => ({ pending: Store.state.outbox.size, err, ready: Store.COLS.every(c => ready[c]), online: navigator.onLine !== false, reads });
const tell = () => H.status?.();
const script = src => new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => no(new Error('登入元件載入失敗')); document.head.append(s); });

export async function init(cfg, hooks) {
  H = hooks;
  if (!window.firebase) for (const f of ['app', 'auth', 'firestore']) await script(`vendor/firebase/${f}.js`);
  firebase.initializeApp(cfg);
  auth = firebase.auth(); fs = firebase.firestore();
  const emu = window.FIREBASE_EMULATOR;
  if (emu) { fs.useEmulator(...emu.firestore); auth.useEmulator(emu.auth, { disableWarnings: true }); }
  auth.onAuthStateChanged(u => { stop(); clearErrs(); user = u; H.user(u && { uid: u.uid, email: (u.email || '').toLowerCase() }); });
  Store.onWrite(push);
  addEventListener('online', () => {
    if (user && broken.size) { const me = turn; [...broken].forEach(c => listen(c, me)); }
    push(); tell();
  });
  addEventListener('offline', tell);
}
const col = c => fs.collection(`dental/${user.uid}/${c}`);
export function start() {
  stop(); const me = turn; clearErrs();
  for (const c of Store.COLS) listen(c, me);
  push();
}
// 手動同步：手機把 app 放到背景再回來，連線常常已經斷了自己還不知道，所以先斷開再重連，重新讀最近的變動，也把還沒傳的傳上去。
// 全部做完回傳 true；沒網路、出錯或等太久回傳 false（原因看 status()），背景的自動同步照樣繼續。
export async function sync(ms = 15000) {
  if (navigator.onLine === false) return false;
  const who = user, end = Date.now() + ms, nap = t => new Promise(r => setTimeout(r, t));
  if (who) {
    stop(); tell();
    try { await Promise.race([fs.disableNetwork().then(() => fs.enableNetwork()), nap(5000)]); } catch (e) { console.error(e); }
    if (who === user) start(); // 重連順不順都要接回去，不然自動同步會停掉
  }
  while ((!who || who === user) && Date.now() < end) { // 還沒確認完帳號（剛打開）就等它自己連上
    const s = status();
    if (s.err || !s.online) return false;
    if (s.ready && !s.pending) return true;
    await nap(150);
  }
  return false;
}
function listen(c, me) {
  broken.delete(c); clearTimeout(retries.get(c)); retries.delete(c);
  const from = Math.max(0, (Store.state.meta['cursor:' + c] || 0) - 5000); // 往回多讀 5 秒，避免同時寫入時漏掉
  let top = Store.state.meta['cursor:' + c] || 0;
  const off = col(c).where('updatedAt', '>=', firebase.firestore.Timestamp.fromMillis(from)).onSnapshot({ includeMetadataChanges: true }, s => {
    if (me !== turn) return;
    if (!s.metadata.fromCache && !(c in reads)) reads[c] = s.size;
    const recs = [];
    s.docChanges().forEach(ch => {
      if (ch.type === 'removed' || ch.doc.metadata.hasPendingWrites) return;
      const { at, updatedAt, ...v } = ch.doc.data();
      recs.push({ ...v, id: ch.doc.id, updatedAt: at || updatedAt.toMillis() });
      top = Math.max(top, updatedAt.toMillis());
    });
    const live = !s.metadata.fromCache, curTop = top;
    queue = queue.then(async () => {
      if (me !== turn) return;
      const saveCursor = live && curTop > (Store.state.meta['cursor:' + c] || 0) ? { ['cursor:' + c]: curTop } : {};
      if (recs.length) await Store.applyRemote({ [c]: recs }, saveCursor);
      else if (Object.keys(saveCursor).length) await Store.setMeta('cursor:' + c, curTop);
      if (live) {
        setErr(c, '');
        if (!ready[c]) { ready[c] = true; if (status().ready) H.ready?.(); }
      }
      tell();
    }).catch(e => { setErr(c, '同步的資料存不進這台裝置'); console.error(e); tell(); });
  }, e => { broken.add(c); fail(c, e, me, () => listen(c, me)); });
  offs.push(off);
}
function fail(k, e, me, again) {
  if (me !== turn) return;
  setErr(k, e?.code === 'resource-exhausted' ? '今天的免費雲端用量用完了，明天會自動繼續'
    : e?.code === 'permission-denied' ? '雲端還不讓這個帳號存取（Firebase 規則可能還沒發布），紀錄先留在這台，會自動再試'
    : '同步暫時失敗，會自動再試');
  console.error(e); tell();
  clearTimeout(retries.get(k));
  retries.set(k, setTimeout(() => { retries.delete(k); if (me === turn) again(); }, 30000));
}
// 上傳前先看雲端那份：別台改得比較晚就以它為準，不拿舊的蓋掉（用交易，看和寫之間不會被插隊）
async function push() {
  if (pushing || !user || !offs.length || navigator.onLine === false) return;
  clearTimeout(retries.get('push')); retries.delete('push');
  pushing = true; const me = turn, who = user; let bad = false;
  try {
    for (let l; me === turn && (l = Store.pending().slice(0, 200)).length;) {
      tell();
      const lost = await fs.runTransaction(async tx => {
        const cur = await Promise.all(l.map(o => o.fresh ? null : tx.get(col(o.c).doc(o.id)))), now = firebase.firestore.FieldValue.serverTimestamp(), late = [];
        l.forEach(({ c, id, rec }, i) => {
          const d = cur[i]?.exists && cur[i].data();
          if (d && d.at > rec.updatedAt) { const { at, updatedAt, ...v } = d; return late.push([c, { ...v, id, updatedAt: at }]); }
          const { updatedAt, ...v } = JSON.parse(JSON.stringify(rec));
          tx.set(col(c).doc(id), v.deleted ? { id, deleted: true, at: updatedAt, updatedAt: now } : { ...v, at: updatedAt, updatedAt: now });
        });
        return late;
      });
      if (who === user) { // 看帳號不看 turn：傳到一半按了手動同步，傳完的照樣算數，不用重傳
        const lose = new Set(lost.map(([c, r]) => c + '|' + r.id));
        await Store.uploaded(l.filter(o => !lose.has(o.k)));
        for (const [c, r] of lost) await Store.applyRemote({ [c]: [r] });
      }
      setErr('push', '');
    }
  } catch (e) {
    bad = me === turn; // 傳到一半重新連線過，失敗的是舊連線，下面馬上再傳一次
    if (!bad) console.error(e);
    else if (e?.code === 'unavailable' || navigator.onLine === false) {
      clearTimeout(retries.get('push'));
      retries.set('push', setTimeout(() => { retries.delete('push'); if (me === turn) push(); }, 3000)); // 網路還沒接好，等一下再傳
    } else fail('push', e, me, push);
  }
  pushing = false; tell();
  if (!bad && user && offs.length && Store.pending().length) push();
}
export function stop() {
  turn++; offs.forEach(f => f()); offs = [];
  retries.forEach(clearTimeout); retries.clear(); broken.clear();
  for (const c in ready) delete ready[c];
}

function why(e) {
  const c = e?.code || '';
  if (/popup-closed|cancelled-popup|user-cancelled/.test(c)) return '';
  if (/popup-blocked/.test(c)) return '瀏覽器擋掉了登入視窗。允許這個網站開彈出式視窗，再按一次登入。iPhone 是到「設定」的 Safari，關掉「阻擋彈出式視窗」。';
  if (/operation-not-supported|web-storage-unsupported/.test(c)) return '這裡開不了登入視窗，常見原因是在 LINE 或 IG 裡面直接打開。改用 Safari 或 Chrome 打開這個網站再登入。';
  if (/unauthorized-domain/.test(c)) return '這個網址還沒加進 Firebase 的「已授權網域」。';
  if (/operation-allowed/.test(c)) return 'Firebase 還沒開啟 Google 登入。';
  if (/network/.test(c)) return '連不到 Google，檢查網路後再試一次。';
  return '登入沒有成功，請再試一次。';
}
// 要在點按的當下直接呼叫，手機瀏覽器才不會擋掉登入視窗。
// 只用彈出視窗：整頁跳轉登入（signInWithRedirect）放在 GitHub Pages 上，多數瀏覽器會擋第三方儲存，跳回來等於沒登入。
export async function signIn() {
  const p = new firebase.auth.GoogleAuthProvider(); p.setCustomParameters({ prompt: 'select_account' });
  try { await auth.signInWithPopup(p); return ''; } catch (e) { return why(e); }
}
export async function signOut() { stop(); clearErrs(); user = null; await auth.signOut(); }
