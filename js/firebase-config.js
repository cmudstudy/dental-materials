/* Firebase 網頁設定碼：Firebase 主控台「專案設定 > 你的應用程式」的 firebaseConfig（不放 measurementId，不開 Analytics）。
   這段本來就會公開在網頁裡，不是密碼；誰能讀寫由 firebase/firestore.rules 決定。
   改回 null 就沒有登入功能，資料只存在這台裝置。 */
window.FIREBASE_CONFIG = {
  apiKey: 'AIzaSyDgXEP6tnEDm-3POvin-Zl_wQRPLIZrxN8',
  authDomain: 'cmud-study.firebaseapp.com',
  projectId: 'cmud-study',
  storageBucket: 'cmud-study.firebasestorage.app',
  messagingSenderId: '810413832083',
  appId: '1:810413832083:web:3a3ff25b732d202bca9a66',
};
