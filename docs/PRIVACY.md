# 資料改成不公開（2026-12-15 規劃）

> 使用者 2026-12-12 決定：個人資料改成只有使用者與 Claude 看得到。網站程式本身公開沒關係，之後可以在前端加密碼。market-data 只有行情，維持公開。
> 12/15 盤點（三個 Sonnet 唯讀查證）的結果整理在第 1 節，做法在第 2～4 節。
> 使用者 12/15 的決定：
> - 讀取沿用記帳密鑰，另外保留可選的只讀密鑰。
> - 沒有密鑰時只顯示行情。
> - 公開文件以後不寫金額，舊的先留著。

## 1. 現況

- **對外公開的只有「發布到網路」**：帳本與「投資儀表板資料（排程寫入）」兩份試算表的一般分享都是私人，只有擁有者一個人，沒有「知道連結的任何人」。但兩份都開了「發布到網路」，而且會自動重新發布。
- **發布範圍是整份文件**：所有分頁都讀得到，不只網站用到的那幾個。實測未登入也能讀網站沒用到的 gid 3：帳本是估值資料，儀表板是停買點。
- **發布 ID 寫在公開的地方**：發布 ID（2PACX-1vTkK…、2PACX-1vRhv…）寫在公開 repo 的 `site/js/config.js`、`docs/DATA_SOURCES.md` 和 git 歷史裡。刪檔案沒用，只有在 Google 端取消發布才會讓這些網址失效；之後就算重新發布，也會產生新的 ID。
- **網站沒有擋搜尋引擎**：沒有 noindex。不過資料不在頁面裡，而在發布網址，所以 noindex 擋不到直接下載 CSV。
- **service worker 快取**：`sw.js` 把 docs.google.com 的回應存進 `data-v1` 快取，沒有期限也不會清掉。每台用過網站的裝置都留著帳本 CSV。

**依賴發布連結的地方**（取消發布後會壞）：
| 位置 | 用途 |
|---|---|
| `site/js/config.js`、`data.js` | 網站讀帳本 5 個分頁（gid 0、1、2、10、11）與儀表板 2 個分頁（gid 0 報告存檔、gid 5 新聞），每個分頁各自用未登入的 fetch 抓 CSV |
| `site/js/pages/record.js`、`ledger_write.js` | 記帳頁的最近交易與持倉、沖銷時核對的欄位（日期、代號、股數、交割金額）、「寫入後約 5 分鐘才看得到」的等待 |
| `tools/backup_to_drive.py` | 每天備份這 7 個 CSV；從 git 上的 config.js 解析發布 ID。取消發布後備份會變成 PARTIAL，其他 zip 照常 |
| `tests/test_backup_to_drive.py`、`tests/web/*`、`tests/apps_script/*` | 測試裡寫死了發布網址格式與發布 ID |
| `docs/DATA_SOURCES.md`、`BACKUP.md`、`OTHER_INCOME.md`、`LEDGER_WRITE.md` | 寫著完整發布 ID，或寫著「帳本是公開發布的」 |

**不受影響**：
- 雲端排程用 Google Sheets 連線依試算表 ID 讀寫，私人持股從私人 repo 拿。
- 本機 Claude 也用 Sheets 連線與 gh。
- market-data、market-data-private 都沒有讀試算表。
- 自動配息只讀 market-data，帳本用 SpreadsheetApp 直接讀。
- 備份看門狗只讀雲端硬碟。

## 2. 做法

### 2.1 Apps Script 加唯讀動作（`apps_script/ledger_write.gs`）
- 在 doPost 的動作分派加 `read`，位置在密鑰驗證之後。不走寫入的鎖、請求編號與雜湊路徑，比照 ping、status。
- 請求：`{key, action: "read", tabs: ["ledger:1", "ledger:2", …]}`。回應：`{ok, version, at, tabs: {"ledger:1": "<CSV 文字>", …}}`。
- **分頁白名單**：
  - 帳本：gid 0 設定、1 交易紀錄、2 持倉、10 定投金額、11 其他入帳。
  - 儀表板：gid 0 報告存檔、5 新聞。
  - 用 `getSheetId()` 找分頁，不用名稱，改名也不會壞。白名單以外的一律拒絕，gid 3 估值、停買點都讀不到。
- **CSV 內容**：用 `getDataRange().getDisplayValues()` 轉成 CSV，要和現在的發布 CSV 一模一樣，包括千分位、日期格式與引號規則。這樣網站的 parseTable 與沖銷核對都不用改。測試要拿同一個分頁的發布 CSV 和 read 結果逐字比對。
- **儀表板試算表**：用 `SpreadsheetApp.openById`，ID 放指令碼屬性 `DASH_ID`，不進 repo。
  - 執行身分是「我」，擁有者就是使用者，可以讀。
  - 專案沒有 appsscript.json（範圍是自動推斷的完整 spreadsheets），照理不會多要授權。部署前在編輯器「專案設定 → 顯示 appsscript.json」確認一次。
- **密鑰**：沿用 `WRITE_KEY`，錯 10 次暫停 10 分鐘的限制也共用。另外支援可選的 `READ_KEY`：設了就也接受它讀取，但不能寫入，給只看不記帳的裝置用。
- 部署不變：網頁應用程式、執行身分「我」、存取「所有人」。改版走「管理部署作業 → 新版本」，網址不變。VERSION 字串加一。
- **大小與速度**：讀取前先量測。用 ping 計時冷啟動；在測試帳本量一次報告存檔（約 1,500 列、含報告全文）與新聞的回應大小。帳本 5 個分頁合成一次請求；新聞、報告存檔各自一次。

### 2.2 網站（等 Duet 修正合併後做，同一個網站分支）
- `config.js` 拿掉 `LEDGER_PUB`、`DASH_PUB`。SOURCES 改成分頁代號（例如 `ledger:1`），由 `data.js` 用 POST 呼叫 Apps Script `read`，網址與密鑰用記帳設定裡的那一組。
  - 帳本 5 個分頁合成一次請求，記在記憶體，loader 照舊拿 CSV 文字，parseTable 不動。
  - Content-Type 用 `text/plain`，避開 CORS 預檢。密鑰只放內文，不放網址。
- **過渡期**：還沒取消發布前，沒設帳本連線的裝置先退回讀發布 CSV。取消發布、驗收通過後，再拿掉退回與發布 ID。
- **沒有密鑰時**：要帳本的卡片顯示「需要帳本連線」與「到設定」按鈕。只用 market-data 的部分照常顯示：
  - K 線、分析頁的台積電卡、總經與情緒、行事曆。
  - 機會頁的回撤統計，新聞頁的國安基金、展望、總經。
- **設定**：「記帳連線」改名「帳本連線（讀取與記帳）」。密鑰加一個「只在這個分頁記住」選項，用 sessionStorage，在別人的電腦上用。
- **記帳頁**：讀取變成即時，寫入後直接重讀，拿掉「等發布約 5 分鐘」的流程與說明。
- **sw.js**：
  - DATA_HOSTS 拿掉 docs.google.com。
  - activate 時刪掉 `data-v1`，清掉各裝置存著的帳本 CSV。VERSION 加一。
  - Apps Script 的 POST 本來就不經過快取，維持這樣。
- `index.html` 加 `<meta name="robots" content="noindex">`。
- 測試：tests/web 改成攔截 Apps Script 的 read 請求，刪掉寫死的發布 ID。

### 2.3 備份（`tools/backup_to_drive.py`）
- 改用 Apps Script `read` 下載同樣 7 個分頁，檔名不變，manifest 與看門狗都不用改。
- 網址與密鑰從 `private/ledger_read.json` 讀（`{url, key}`，不進 git，`precommit_guard.py` 會擋）。分頁清單寫在腳本裡，不再解析 config.js。
- 這個檔會跟著 private/ 一起備份到使用者自己的雲端硬碟，可以接受。
- 改 `tests/test_backup_to_drive.py` 與 BACKUP.md。

### 2.4 文件與規則
- 文件裡的完整發布 ID 改成前 6 碼。LEDGER_WRITE.md「帳本是公開發布的」等句子改寫。
- CLAUDE.md 的「帳本數字可公開」改成「帳本數字不公開：金額與股數寫在 private/，公開文件寫比例或代稱」，記憶同步改。
- 公開文件與 git 歷史裡已有的金額：目前約 19 個檔、每檔個位數到二十幾行。先不改寫歷史，之後再決定。

## 3. 順序
1. Apps Script read 動作與本機測試（`tests/apps_script/ledger_write_test.html` 加 read 測試）。同時改備份腳本。這兩件和網站不碰同一批檔案，可以和 Duet 修正平行。
2. 使用者在教學 session 帶領下：
   - 先在測試帳本部署新版、設 `DASH_ID`，用 live_check 與逐字比對驗收。
   - 再在正式帳本更新成新版本，網址不變。
3. 網站改用 read，含過渡期退回，部署。使用者在每台裝置確認帳本連線已設定，資料正常。
   - **第一階段網站部分已上線**（12/16，合併 `1af4cf7`，sw.js `2026-12-16-2`，比第 2 步先上）。Apps Script 的 read 還沒部署，網站目前退回讀發布的 CSV；各裝置的確認還沒做。
4. 備份腳本改版，跑一次手動備份確認 7 個 CSV 都有。
5. 使用者在兩份試算表「檔案 → 分享 → 發布到網路 → 停止發布」。Claude 用 curl 確認舊網址都失效，帳本與儀表板的 gid 0、1、2、3、5、10、11 都要試。
6. 拿掉網站的退回與發布 ID、改文件、改 CLAUDE.md 與記憶。

## 4. 限制
- Claude 看資料走 Sheets 連線，不走網站。Claude 不會在任何瀏覽器輸入真的密鑰，所以線上網站的真實資料畫面要由使用者確認；Claude 用 dev-data 與測試帳本驗證。
- 密鑰存在瀏覽器的 localStorage，同一個網域（chaper123.github.io）下的其他 Pages 網站讀得到。目前只有使用者自己的 bottle-world；以後同網域不要放別人寫的程式。
- Apps Script 端點對全網路開放，防線是密鑰（32 字元亂數）加錯誤次數限制，和現在的記帳一樣。
- 已經被別人讀過、存下來的資料收不回。
