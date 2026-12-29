/* Firebase 網頁設定碼：Firebase 主控台「專案設定 > 你的應用程式」的 firebaseConfig（不放 measurementId，不開 Analytics）。
   這段本來就會公開在網頁裡，不是密碼；誰能讀寫由 firebase/firestore.rules 決定。
   改回 null 就沒有登入功能，資料只存在這台裝置。 */
window.FIREBASE_CONFIG = {
  apiKey: 'AIzaSyDzZqohHNSbe6ZX0EBJcOl4uk9DJqYHwUE',
  authDomain: 'dental-materials-manager.firebaseapp.com',
  projectId: 'dental-materials-manager',
  storageBucket: 'dental-materials-manager.firebasestorage.app',
  messagingSenderId: '862427090503',
  appId: '1:862427090503:web:64662a42676db216cc2b62',
};
