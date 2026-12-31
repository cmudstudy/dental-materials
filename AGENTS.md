# AGENTS.md

給所有 AI 的說明。用台灣繁體中文。功能與檔案說明見 `README.md`。

- 這個 repo 是**公開**的：不放庫存資料、買賣對象姓名、交接紀錄、密碼或 token，也不寫其他私人 repo 的名稱。測試用的 Excel 由 `tests/e2e.py` 產生，不要放真的匯出檔。
- 改完網站檔案必跑 `python3 tools/build_sw.py` 與 `python3 tests/e2e.py`，都過才推 `main`（推了就等於上架）。
- 改版時同時改 `js/app.js` 的 `APP_VERSION`；旁邊的上架日期 `APP_DATE`、時間 `APP_TIME` 由 `tools/build_sw.py` 自動填成現在（台灣時間），不用自己改。測試都綠燈、要推 `main` 時，先跑 `python3 tools/build_sw.py --release` 把時間改成現在，commit 後馬上推，網站寫的上架時間才準。日期和時間要分開兩欄，合成一欄的話，還停在 1.8.0 的頁面會顯示錯。
- Excel 工作表名稱與欄名要和既有匯出檔相容；要改欄名時，讀檔端保留舊欄名的對應。
- 資料每筆都有 `id`、`createdAt`、`updatedAt`，刪除是標記 `deleted`，雲端同步靠這些合併，不要改成直接刪掉。
- 改到 `js/store.js`、`js/cloud.js` 或 `firebase/` 時，先推到分支，等 GitHub Actions 的 `sync` 測試綠燈再合併進 `main`。
- 改了 `firebase/firestore.rules`，要同時改 `docs/Firebase設定步驟.md` 那段，並請擁有者貼到主控台發布。
