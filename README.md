# 牙材管理

記錄牙材與膠牙的購買、消耗和庫存的網頁 app（PWA），可以裝到手機主畫面，沒有網路也能用。

網址：https://cmudstudy.github.io/dental-materials/

## 功能

- **庫存**：依狀態（急需補貨、需補貨、庫存充足）看全部品項，要補的排在最上面、已經訂的會標出來；按「用 1」馬上記今天消耗一個，帳面不夠會先提醒
- **補貨清單**：把要補的品項和牙位列成文字，數量先抓補到警戒線的兩倍，可以改完再複製或分享
- **膠牙**：牙位圖，分原廠 O、副廠 T（牙位寫成 O11、T11），兩廠 32 個牙位都分開計數、各設警戒線；一次點好幾顆一起記，兩廠可以混著記、單價各填各的，副廠的圖是藍色；在紀錄裡收成一列，可以整批改、整批到貨、整批刪。「記一筆」裡按「膠牙」按鈕也能直接點牙位記新增或消耗，雜費只算一次
- **紀錄**：依日期看每一筆新增、消耗、盤點，可以改、可以刪；新增可以另外填到貨日
- **賣出**：用途選「賣出」時可以填整筆賣出金額，統計會列賣出收入和扣掉賣出後的淨花費
- **類別**：在「設定」統一新增、改名（底下品項一起改）、刪除（品項搬到別類），拖右邊的 ≡ 或按箭頭排順序，庫存分頁、選單和 Excel 都照這個順序；品項的類別用下拉選，也能當場新增
- **統計**：每月花費、用最多的品項（賣出另外算）、花在哪一類
- **Excel**：匯出、匯入 `.xlsx`，匯入前先預覽，可以復原；以前刪掉的紀錄可以選要不要一起加回來

## 資料放在哪

- **不登入**：只存在自己裝置的瀏覽器（IndexedDB），換裝置用 Excel 匯出匯入。
- **用 Google 帳號登入**：先存在裝置上，再同步到擁有者的 Firebase（Firestore）。沒網路照樣能記，連上後自動上傳；兩台改到同一筆時以晚改的為準。任何 Google 帳號都能登入，每個人只看得到自己的那一份。

這個 repo 沒有任何庫存資料。登入用的 Firebase 是牙材專用的專案（`dental-materials-manager`），規則要發布到主控台，見 [`docs/Firebase設定步驟.md`](docs/Firebase設定步驟.md)；`js/firebase-config.js` 改回 `null` 就沒有登入功能。

## 庫存怎麼算

庫存照日期順序算：從期初開始，加上已到貨的新增（用到貨日）、扣掉消耗，遇到盤點就重設成那次實際數到的數量；同一天照記下的先後。所以盤點之後補記更早日期的紀錄，不會改變現在的庫存。庫存為 0 是「急需補貨」，等於或低於警戒線是「需補貨」，警戒線空白就不提醒，填 0 是用完才提醒。帳面變成負的會標「帳面負數」，表示有新增沒記到。

## 開發

沒有建置步驟，靜態檔直接放上 GitHub Pages（`main` 分支根目錄）。

| 檔案 | 內容 |
|---|---|
| `js/model.js` | 庫存計算、狀態、統計 |
| `js/store.js` | IndexedDB 儲存；訪客和每個帳號各一個資料庫，`outbox` 記還沒上傳的 |
| `js/cloud.js` | Google 登入與 Firestore 同步 |
| `js/firebase-config.js` | Firebase 設定碼 |
| `firebase/firestore.rules` | 安全規則，改了要貼到 Firebase 主控台發布 |
| `js/excel.js` | Excel 匯出、讀檔、匯入比對 |
| `js/arch.js` | 牙位圖 |
| `js/app.js` | 畫面 |
| `vendor/` | [ExcelJS](https://github.com/exceljs/exceljs) 4.4.0（MIT）、[Firebase JS SDK](https://github.com/firebase/firebase-js-sdk) 13.5.1（Apache-2.0） |

改完任何網站檔案都要跑：

```
python3 tools/build_sw.py     # 更新離線快取版本，沒跑使用者會停在舊版
python3 tests/e2e.py          # 瀏覽器實測（需要 playwright、openpyxl）
BROWSER=webkit python3 tests/e2e.py   # 同一套測試用 Safari 的核心跑（GitHub Actions 會自動跑）
```

改到登入、同步或安全規則時，還要看 `tests/firebase/`（在 Firebase 模擬器裡用兩台裝置實測，推送後 GitHub Actions 會自動跑；先推到別的分支，綠燈再合併進 `main`）。
