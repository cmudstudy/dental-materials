// 雲端：Google 登入＋Firestore。資料在 users/<登入編號>/{items,txs,prefs}/<編號>。
// 名單 allowedUsers/<小寫 Gmail> 裡的帳號才能用（在 Firebase 主控台加）。
// 只讀上次之後有變動的（updatedAt 是伺服器時間）；at 是修改那台裝置的時間，用來決定誰比較新。
import * as Store from './store.js';
let auth, fs, user = null, offs = [], turn = 0, pushing = false, err = '', timer, H = {}, queue = Promise.resolve();
const ready = {}, reads = {}; // reads：這次打開各讀了幾份，測試用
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
  auth.getRedirectResult().catch(e => H.signInError?.(why(e)));
  auth.onAuthStateChanged(u => { stop(); user = u; H.user(u && { uid: u.uid, email: (u.email || '').toLowerCase() }); });
  Store.onWrite(push);
  addEventListener('online', () => { push(); tell(); }); addEventListener('offline', tell);
}
// 'yes'｜'no'｜'offline'
export async function allowed() {
  try { return (await fs.doc('allowedUsers/' + (user.email || '').toLowerCase()).get({ source: 'server' })).exists ? 'yes' : 'no'; }
  catch (e) { return e?.code === 'permission-denied' ? 'no' : 'offline'; }
}

const col = c => fs.collection(`users/${user.uid}/${c}`);
export function start() {
  stop(); const me = turn; err = '';
  for (const c of Store.COLS) listen(c, me);
  push();
}
function listen(c, me) {
  const from = Math.max(0, (Store.state.meta['cursor:' + c] || 0) - 5000); // 往回多讀 5 秒，避免同時寫入時漏掉
  const off = col(c).where('updatedAt', '>=', firebase.firestore.Timestamp.fromMillis(from)).onSnapshot({ includeMetadataChanges: true }, s => {
    if (me !== turn) return;
    if (!s.metadata.fromCache && !(c in reads)) reads[c] = s.size;
    const recs = []; let top = Store.state.meta['cursor:' + c] || 0;
    s.docChanges().forEach(ch => {
      if (ch.type === 'removed' || ch.doc.metadata.hasPendingWrites) return;
      const { at, updatedAt, ...v } = ch.doc.data();
      recs.push({ ...v, id: ch.doc.id, updatedAt: at || updatedAt.toMillis() });
      top = Math.max(top, updatedAt.toMillis());
    });
    const live = !s.metadata.fromCache;
    queue = queue.then(async () => {
      if (me !== turn) return;
      if (recs.length) await Store.applyRemote({ [c]: recs }, live ? { ['cursor:' + c]: top } : {});
      if (live && !ready[c]) { ready[c] = true; if (status().ready) H.ready?.(); }
      tell();
    }).catch(e => { err = '同步的資料存不進這台裝置'; console.error(e); tell(); });
  }, e => fail(e, me, () => listen(c, me)));
  offs.push(off);
}
function fail(e, me, again) {
  if (me !== turn) return;
  if (e?.code === 'permission-denied') return H.denied?.();
  err = e?.code === 'resource-exhausted' ? '今天的免費雲端用量用完了，明天會自動繼續' : '同步暫時失敗，會自動再試';
  console.error(e); tell();
  setTimeout(() => { if (me === turn) again(); }, 30000);
}
async function push() {
  if (pushing || !user || !offs.length) return;
  pushing = true; const me = turn; let bad = false;
  try {
    for (let l; me === turn && (l = Store.pending().slice(0, 400)).length;) {
      tell();
      const b = fs.batch(), now = firebase.firestore.FieldValue.serverTimestamp();
      for (const { c, id, rec } of l) {
        const { updatedAt, ...v } = JSON.parse(JSON.stringify(rec));
        b.set(col(c).doc(id), v.deleted ? { id, deleted: true, at: updatedAt, updatedAt: now } : { ...v, at: updatedAt, updatedAt: now });
      }
      await b.commit(); // 沒網路時會等到連上才完成
      if (me === turn) await Store.uploaded(l);
      err = '';
    }
  } catch (e) { bad = true; fail(e, me, push); }
  pushing = false; tell();
  if (!bad && user && offs.length && Store.state.outbox.size) push();
}
export function stop() { turn++; offs.forEach(f => f()); offs = []; for (const c in ready) delete ready[c]; }

function why(e) {
  const c = e?.code || '';
  if (/popup-closed|cancelled-popup|user-cancelled/.test(c)) return '';
  if (/unauthorized-domain/.test(c)) return '這個網址還沒加進 Firebase 的「已授權網域」。';
  if (/operation-not-allowed/.test(c)) return 'Firebase 還沒開啟 Google 登入。';
  if (/network/.test(c)) return '連不到 Google，檢查網路後再試一次。';
  return '登入沒有成功，請再試一次。';
}
// 要在點按的當下直接呼叫，手機瀏覽器才不會擋掉登入視窗
export async function signIn() {
  const p = new firebase.auth.GoogleAuthProvider(); p.setCustomParameters({ prompt: 'select_account' });
  try { await auth.signInWithPopup(p); return ''; }
  catch (e) {
    if (/popup-blocked|operation-not-supported/.test(e?.code || '')) { await auth.signInWithRedirect(p); return ''; }
    return why(e);
  }
}
export async function signOut() { stop(); user = null; await auth.signOut(); }
