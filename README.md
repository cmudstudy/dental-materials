# 牙材庫存

記錄牙材與膠牙的購買、消耗和庫存的網頁 app（PWA），可以裝到手機主畫面，沒有網路也能用。

網址：https://mayshowgunsmore.github.io/dental-materials/

## 功能

- **庫存**：依狀態（急需補貨、需補貨、庫存充足）看全部品項，要補的排在最上面；按「用 1」馬上記今天消耗一個
- **膠牙**：牙位圖，32 個牙位分開計數；一次點好幾顆一起記
- **紀錄**：依日期看每一筆新增、消耗、盤點，可以改、可以刪
- **統計**：每月花費、用最多的品項、花在哪一類
- **Excel**：匯出、匯入 `.xlsx`，匯入前先預覽，可以復原

## 資料放在哪

只存在使用者自己裝置的瀏覽器（IndexedDB），不會傳到任何地方，這個 repo 也沒有任何庫存資料。換裝置用 Excel 匯出匯入。

## 庫存怎麼算

庫存＝期初＋已到貨的新增－消耗＋盤點調整。庫存為 0 是「急需補貨」，等於或低於警戒線是「需補貨」，警戒線空白就不提醒。

## 開發

沒有建置步驟，靜態檔直接放上 GitHub Pages（`main` 分支根目錄）。

| 檔案 | 內容 |
|---|---|
| `js/model.js` | 庫存計算、狀態、統計 |
| `js/store.js` | IndexedDB 儲存；`onWrite()`、`applyRemote()` 是預留給雲端同步的接口 |
| `js/excel.js` | Excel 匯出、讀檔、匯入比對 |
| `js/arch.js` | 牙位圖 |
| `js/app.js` | 畫面 |
| `vendor/` | [ExcelJS](https://github.com/exceljs/exceljs) 4.4.0（MIT） |

改完任何網站檔案都要跑：

```
python3 tools/build_sw.py     # 更新離線快取版本，沒跑使用者會停在舊版
python3 tests/e2e.py          # 瀏覽器實測（需要 playwright、openpyxl）
```
