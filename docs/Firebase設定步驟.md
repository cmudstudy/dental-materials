# Firebase 設定步驟

做完這些，網站就會出現「用 Google 帳號登入」，手機和電腦看到同一份庫存。只有擁有者能做，用電腦比較方便。費用用免費的 Spark 方案，不用綁信用卡。

## 一、建專案

1. 到 https://console.firebase.google.com 登入，按「建立專案」，名稱填 `dental-materials`。Google Analytics 可以關掉。
2. 專案首頁按 **</>**（網頁）圖示，暱稱隨意，**不用**勾 Firebase Hosting，按「註冊應用程式」。
3. 畫面出現的 `const firebaseConfig = { apiKey: ... }` 整段複製起來（之後在「專案設定」最下面也找得到）。

## 二、開 Google 登入

1. 左側 **Authentication** →「開始使用」→「登入方式」選 **Google** → 啟用 → 選自己的信箱當支援電子郵件 → 儲存。
2. Authentication 的「設定」分頁 →「已授權網域」→ 新增 `mayshowgunsmore.github.io`。

## 三、建資料庫

1. 左側 **Firestore Database** →「建立資料庫」，位置選 **asia-east1（台灣）**，模式選**正式版模式**。位置建好後不能改。
2. 「規則」分頁，把原本的內容全部換成下面這段，按「發布」。正本在 `firebase/firestore.rules`。

```
rules_version = '2';
// 牙材庫存的 Firestore 規則。改了要整段貼到 Firebase 主控台「Firestore Database > 規則」並按發布。
// 1. 只有 allowedUsers 名單裡的 Gmail 能用（文件 ID 是小寫的 Gmail 地址）。
// 2. 每個人只能讀寫 users/<自己的登入編號>/ 底下的 items、txs、prefs。
// 3. 每次寫入都要帶伺服器時間 updatedAt，網站才能只讀有變動的；不能真的刪除。
service cloud.firestore {
  match /databases/{database}/documents {
    function listed() {
      return request.auth != null
        && request.auth.token.email_verified == true
        && exists(/databases/$(database)/documents/allowedUsers/$(request.auth.token.email));
    }

    // 名單：只能查自己在不在名單裡，不能列出別人，也不能自己加
    match /allowedUsers/{email} {
      allow get: if request.auth != null && request.auth.token.email == email;
    }

    match /users/{uid}/{col}/{id} {
      allow read: if listed() && request.auth.uid == uid && col in ['items', 'txs', 'prefs'];
      allow create, update: if listed() && request.auth.uid == uid && col in ['items', 'txs', 'prefs']
        && request.resource.data.updatedAt == request.time;
    }
  }
}
```

## 四、把自己加進名單

Firestore Database →「資料」分頁：

1. 按「開始集合」，集合 ID 填 `allowedUsers`（大小寫要一樣）。
2. 文件 ID 填登入用的 Gmail，**全部小寫**，不要按自動產生。
3. 欄位加一個 `name`（string），值填名字，儲存。

要給別人用，就再新增一份文件，文件 ID 填對方的 Gmail；每個人只看得到自己的資料。要停用就刪掉那份文件。

## 五、設定碼填進網站

把第一部分第 3 步複製的那段貼給 AI 處理；或自己打開 `js/firebase-config.js`，把 `null` 換成大括號那段，再跑 `python3 tools/build_sw.py` 後推上 `main`。

這段設定本來就會公開在網頁裡，不是密碼，GitHub 若寄「偵測到金鑰」通知可以忽略；誰能讀寫由上面的規則和名單決定。
