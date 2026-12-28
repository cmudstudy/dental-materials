/* Firestore 規則測試，要在模擬器裡跑（用法見 tests/firebase/run.sh）。 */
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { initializeTestEnvironment, assertSucceeds, assertFails } = require('@firebase/rules-unit-testing');
const { doc, getDoc, setDoc, deleteDoc, collection, getDocs, serverTimestamp, query, where, Timestamp } = require('firebase/firestore');

let env;
const A = { uid: 'ua', email: 'a@example.com' }, B = { uid: 'ub', email: 'b@example.com' }, C = { uid: 'uc', email: 'c@example.com' };
const as = u => env.authenticatedContext(u.uid, { email: u.email, email_verified: true }).firestore();

before(async () => {
  env = await initializeTestEnvironment({ projectId: 'demo-dm', firestore: { rules: fs.readFileSync(path.join(__dirname, '../../firebase/firestore.rules'), 'utf8'), host: '127.0.0.1', port: 8080 } });
});
after(() => env.cleanup());
beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async c => {
    const d = c.firestore();
    await setDoc(doc(d, 'allowedUsers/a@example.com'), { name: 'A' });
    await setDoc(doc(d, 'allowedUsers/b@example.com'), { name: 'B' });
    await setDoc(doc(d, 'users/ub/txs/r1'), { itemId: 'v1', amount: 100, updatedAt: Timestamp.now() });
  });
});

test('名單裡的人能讀寫自己的品項和紀錄（要帶伺服器時間）', async () => {
  const d = as(A);
  await assertSucceeds(setDoc(doc(d, 'users/ua/items/v1'), { name: 'Bur', updatedAt: serverTimestamp() }));
  await assertSucceeds(setDoc(doc(d, 'users/ua/txs/r1'), { itemId: 'v1', updatedAt: serverTimestamp() }));
  await assertSucceeds(setDoc(doc(d, 'users/ua/txs/r1'), { deleted: true, updatedAt: serverTimestamp() }));
  await assertSucceeds(getDocs(query(collection(d, 'users/ua/txs'), where('updatedAt', '>=', Timestamp.fromMillis(0)))));
});

test('沒帶伺服器時間、真的刪除都不行', async () => {
  const d = as(A);
  await assertFails(setDoc(doc(d, 'users/ua/txs/r2'), { itemId: 'v1' }));
  await assertFails(setDoc(doc(d, 'users/ua/txs/r2'), { itemId: 'v1', updatedAt: Timestamp.fromMillis(1) }));
  await assertSucceeds(setDoc(doc(d, 'users/ua/txs/r2'), { itemId: 'v1', updatedAt: serverTimestamp() }));
  await assertFails(deleteDoc(doc(d, 'users/ua/txs/r2')));
});

test('看不到也改不到別人的資料', async () => {
  const d = as(A);
  await assertFails(getDoc(doc(d, 'users/ub/txs/r1')));
  await assertFails(getDocs(collection(d, 'users/ub/txs')));
  await assertFails(setDoc(doc(d, 'users/ub/txs/r1'), { amount: 1, updatedAt: serverTimestamp() }));
  await assertSucceeds(getDoc(doc(as(B), 'users/ub/txs/r1')));
});

test('不在名單的人什麼都不能做，但能查自己沒開通', async () => {
  const d = as(C);
  await assertFails(setDoc(doc(d, 'users/uc/txs/r1'), { updatedAt: serverTimestamp() }));
  await assertFails(getDocs(collection(d, 'users/uc/txs')));
  const me = await assertSucceeds(getDoc(doc(d, 'allowedUsers/c@example.com')));
  assert.equal(me.exists(), false);
});

test('名單：只能查自己，不能列出、不能自己加', async () => {
  const d = as(A);
  assert.equal((await assertSucceeds(getDoc(doc(d, 'allowedUsers/a@example.com')))).exists(), true);
  await assertFails(getDoc(doc(d, 'allowedUsers/b@example.com')));
  await assertFails(getDocs(collection(d, 'allowedUsers')));
  await assertFails(setDoc(doc(as(C), 'allowedUsers/c@example.com'), { name: 'C' }));
});

test('沒驗證過信箱、沒登入都不行', async () => {
  const d = env.authenticatedContext('ua', { email: 'a@example.com', email_verified: false }).firestore();
  await assertFails(getDocs(collection(d, 'users/ua/txs')));
  const n = env.unauthenticatedContext().firestore();
  await assertFails(getDocs(collection(n, 'users/ua/txs')));
  await assertFails(getDoc(doc(n, 'allowedUsers/a@example.com')));
});

test('只開放 items、txs、prefs 三個資料夾', async () => {
  const d = as(A);
  await assertSucceeds(setDoc(doc(d, 'users/ua/prefs/main'), { toothSafe: 2, updatedAt: serverTimestamp() }));
  await assertFails(setDoc(doc(d, 'users/ua/other/x'), { updatedAt: serverTimestamp() }));
  await assertFails(setDoc(doc(d, 'public/x'), { updatedAt: serverTimestamp() }));
});
