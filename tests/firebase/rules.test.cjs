/* Firestore 規則測試，要在模擬器裡跑（用法見 tests/firebase/run.sh）。 */
const { test, before, after, beforeEach } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { initializeTestEnvironment, assertSucceeds, assertFails } = require('@firebase/rules-unit-testing');
const { doc, getDoc, setDoc, deleteDoc, collection, getDocs, serverTimestamp, query, where, Timestamp } = require('firebase/firestore');

let env;
const A = { uid: 'ua', email: 'a@example.com' }, B = { uid: 'ub', email: 'b@example.com' };
const as = u => env.authenticatedContext(u.uid, { email: u.email, email_verified: true }).firestore();

before(async () => {
  env = await initializeTestEnvironment({ projectId: 'demo-dm', firestore: { rules: fs.readFileSync(path.join(__dirname, '../../firebase/firestore.rules'), 'utf8'), host: '127.0.0.1', port: 8080 } });
});
after(() => env.cleanup());
beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async c => {
    const d = c.firestore();
    await setDoc(doc(d, 'dental/ub/txs/r1'), { itemId: 'v1', amount: 100, updatedAt: Timestamp.now() });
    await setDoc(doc(d, 'users/ub/sites/quiz-1151'), { done: 3 });
  });
});

test('任何登入的人都能讀寫自己的品項和紀錄（要帶伺服器時間），不用名單', async () => {
  const d = as(A);
  await assertSucceeds(setDoc(doc(d, 'dental/ua/items/v1'), { name: 'Bur', updatedAt: serverTimestamp() }));
  await assertSucceeds(setDoc(doc(d, 'dental/ua/txs/r1'), { itemId: 'v1', updatedAt: serverTimestamp() }));
  await assertSucceeds(setDoc(doc(d, 'dental/ua/txs/r1'), { deleted: true, updatedAt: serverTimestamp() }));
  await assertSucceeds(getDocs(query(collection(d, 'dental/ua/txs'), where('updatedAt', '>=', Timestamp.fromMillis(0)))));
});

test('沒帶伺服器時間、真的刪除都不行', async () => {
  const d = as(A);
  await assertFails(setDoc(doc(d, 'dental/ua/txs/r2'), { itemId: 'v1' }));
  await assertFails(setDoc(doc(d, 'dental/ua/txs/r2'), { itemId: 'v1', updatedAt: Timestamp.fromMillis(1) }));
  await assertSucceeds(setDoc(doc(d, 'dental/ua/txs/r2'), { itemId: 'v1', updatedAt: serverTimestamp() }));
  await assertFails(deleteDoc(doc(d, 'dental/ua/txs/r2')));
});

test('看不到也改不到別人的牙材資料', async () => {
  const d = as(A);
  await assertFails(getDoc(doc(d, 'dental/ub/txs/r1')));
  await assertFails(getDocs(collection(d, 'dental/ub/txs')));
  await assertFails(setDoc(doc(d, 'dental/ub/txs/r1'), { amount: 1, updatedAt: serverTimestamp() }));
  await assertSucceeds(getDoc(doc(as(B), 'dental/ub/txs/r1')));
});

test('沒登入什麼都不能做', async () => {
  const n = env.unauthenticatedContext().firestore();
  await assertFails(getDocs(collection(n, 'dental/ua/txs')));
  await assertFails(setDoc(doc(n, 'dental/ua/txs/r9'), { updatedAt: serverTimestamp() }));
  await assertFails(getDoc(doc(n, 'users/ub/sites/quiz-1151')));
});

test('牙材只開放 items、txs、prefs 三個資料夾', async () => {
  const d = as(A);
  await assertSucceeds(setDoc(doc(d, 'dental/ua/prefs/main'), { toothSafe: 2, updatedAt: serverTimestamp() }));
  await assertFails(setDoc(doc(d, 'dental/ua/other/x'), { updatedAt: serverTimestamp() }));
  await assertFails(setDoc(doc(d, 'public/x'), { updatedAt: serverTimestamp() }));
});

test('讀書網站的紀錄照舊：本人能讀寫刪，別人不行', async () => {
  const d = as(B);
  await assertSucceeds(getDoc(doc(d, 'users/ub/sites/quiz-1151')));
  await assertSucceeds(setDoc(doc(d, 'users/ub/sites/quiz-1151'), { done: 4 }));
  await assertSucceeds(setDoc(doc(d, 'users/ub/sites/big-1151/chunks/0'), { q: [] }));
  await assertSucceeds(deleteDoc(doc(d, 'users/ub/sites/big-1151/chunks/0')));
  await assertFails(getDoc(doc(as(A), 'users/ub/sites/quiz-1151')));
  await assertFails(setDoc(doc(as(A), 'users/ub/sites/quiz-1151'), { done: 0 }));
});
