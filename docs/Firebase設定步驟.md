# Firebase 設定步驟

牙材管理用一個自己專用的 Firebase 專案（`dental-materials-manager`），設定碼已經填進 `js/firebase-config.js`。擁有者在主控台要做的事如下，用電腦比較方便。

任何 Google 帳號都能登入，每個人只讀寫得到自己的那一份（`dental/<自己的登入編號>/`），看不到別人的。登入過的帳號可以在主控台「Authentication > 使用者」看到。

## 一、主控台設定（建專案時做一次）

1. 到 https://console.firebase.google.com 用擁有者帳號登入，點 `dental-materials-manager`。
2. 左側 **Authentication** →「登入方式」：Google 要是「已啟用」。
3. 同一頁「設定」→「已授權網域」：要有 `cmudstudy.github.io`。
4. 左側 **Firestore Database**：要已經建好資料庫（標準版、asia-east1、正式版模式）。
5. 網站沒有載入 Google Analytics，也不放 measurementId；主控台的 Analytics 開不開都不影響。

## 二、發布規則

左側 **Firestore Database** →「規則」分頁，把原本的內容全部換成下面這段，按「發布」。正本在 `firebase/firestore.rules`。

```
rules_version = '2';
// 牙材管理專用的 Firebase 專案規則。改了要整段貼到 Firebase 主控台「Firestore Database > 規則」並按發布。
service cloud.firestore {
  match /databases/{database}/documents {
    // 任何 Google 帳號都能登入，但只能讀寫 dental/<自己的登入編號>/ 底下的 items、txs、prefs。
    // 每次寫入都要帶伺服器時間 updatedAt；不能真的刪除。
    match /dental/{uid}/{col}/{id} {
      allow read: if request.auth != null && request.auth.uid == uid && col in ['items', 'txs', 'prefs'];
      allow create, update: if request.auth != null && request.auth.uid == uid && col in ['items', 'txs', 'prefs']
        && request.resource.data.updatedAt == request.time;
    }
  }
}
```

（選做）同一頁上方「規則遊樂場（Rules Playground）」選「未經驗證」、路徑填 `dental/abc/txs/x` 按「執行」，應該顯示被拒絕。

## 三、登入

打開網站，到「設定」按「用 Google 帳號登入」，手機和電腦各登入一次。規則還沒發布時，登入後會顯示同步失敗，紀錄先留在裝置上，發布後會自動補上傳。

從舊版（v1.6.0 以前，用的是另一個 Firebase 專案）更新上來時，會先跳回登入畫面顯示「登入已經過期」，再登入一次就好；換專案後登入編號會變，舊專案裡的那份不會自己跟過來，要搬就在舊版先匯出 Excel，新版登入後再匯入。

## 之後要改規則

改 `firebase/firestore.rules` 時，同步改這份文件的規則，再請擁有者整段貼到主控台發布。要換 Firebase 專案，就建新專案、開 Google 登入、加已授權網域 `cmudstudy.github.io`、建 Firestore（asia-east1、正式版模式）、新增網頁應用程式，再把新的設定碼換進 `js/firebase-config.js`。
