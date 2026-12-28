# Firebase 設定步驟

牙材管理和讀書網站共用同一個 Firebase 專案（`cmud-study`）。Google 登入、已授權網域 `cmudstudy.github.io`、Firestore 資料庫都已經設好，設定碼也已經填進 `js/firebase-config.js`，擁有者只要把規則發布一次。用電腦比較方便。

任何 Google 帳號都能登入，每個人只讀寫得到自己的那一份（`dental/<自己的登入編號>/`），看不到別人的。登入過的帳號可以在主控台「Authentication > 使用者」看到。免費額度和讀書網站共用。

## 一、發布規則

1. 到 https://console.firebase.google.com 用擁有者帳號登入，點 `cmud-study`。
2. 左側 **Firestore Database** →「規則」分頁。先看現在的內容：應該只有讀書網站那一段（`match /users/{uid}/{document=**}`，本人讀寫）。**內容不一樣就先不要發布**，把現在的內容交給 AI 合併。
3. 一樣的話，把原本的內容全部換成下面這段，按「發布」。正本在 `firebase/firestore.rules`，讀書網站那段一字沒改。

```
rules_version = '2';
// 這個 Firebase 專案的 Firestore 規則，讀書網站和牙材管理共用這一份。
// 改了要整段貼到 Firebase 主控台「Firestore Database > 規則」並按發布。
service cloud.firestore {
  match /databases/{database}/documents {
    // 讀書網站（刷題、複習、認圖片）：只有本人能讀寫 users/<自己的登入編號>/ 底下
    match /users/{uid}/{document=**} {
      allow read, write: if request.auth != null && request.auth.uid == uid;
    }

    // 牙材管理：任何 Google 帳號都能登入，但只能讀寫 dental/<自己的登入編號>/ 底下的 items、txs、prefs。
    // 每次寫入都要帶伺服器時間 updatedAt，網站才能只讀有變動的；不能真的刪除。
    match /dental/{uid}/{col}/{id} {
      allow read: if request.auth != null && request.auth.uid == uid && col in ['items', 'txs', 'prefs'];
      allow create, update: if request.auth != null && request.auth.uid == uid && col in ['items', 'txs', 'prefs']
        && request.resource.data.updatedAt == request.time;
    }
  }
}
```

4. （選做）同一頁上方「規則遊樂場（Rules Playground）」選「未經驗證」、路徑填 `dental/abc/txs/x` 按「執行」，應該顯示被拒絕。

## 二、登入

打開網站，到「設定」按「用 Google 帳號登入」，手機和電腦各登入一次。規則還沒發布時，登入後會顯示同步失敗，紀錄先留在裝置上，發布後會自動補上傳。

同一個瀏覽器登入讀書網站，就等於也登入了牙材管理；在任一邊登出，另一邊也會登出。

## 之後要改規則

改 `firebase/firestore.rules` 時，讀書網站那段要原樣保留；改完同步改這份文件的規則，再請擁有者整段貼到主控台發布。要換回牙材專用的 Firebase 專案，就建新專案、開 Google 登入、加已授權網域 `cmudstudy.github.io`、建 Firestore（asia-east1、正式版模式），再把新的設定碼換進 `js/firebase-config.js`。
