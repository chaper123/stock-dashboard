# 進度

> 新 session 先讀這份（現況、待辦、注意事項）。舊決定與測試細節在 [HISTORY.md](HISTORY.md)，要查時用搜尋找相關段落，不要整份讀。
> 每次 commit 一起更新。這份保持精簡：做完的事在這裡只留一兩句，細節寫進主題文件（見文件地圖）或接在 HISTORY.md 最後面。程式註解裡的「PROGRESS.md 第 N 項」指 HISTORY.md 的編號。

最後更新：2026-12-11

## 網址
- repo：https://github.com/chaper123/stock-dashboard
- 網站：https://chaper123.github.io/stock-dashboard/
- 行情資料：https://github.com/chaper123/market-data（本機 `C:\market-data`）

## 現在在跑的東西
- **新聞晨報 v4.2a**（claude.ai 雲端排程，平日 08:40 晨間、11:30 午間）：讀 market-data 的標題清單與資料、共用帳本（只讀）、私人持股 repo（只讀），寫「儀表板資料」試算表的「新聞」分頁並推播。2026-11-16 換成 v4.2（大波動日重點第 1 條多一句機會觀察），2026-11-21 換成 v4.2a（連 N 天數法、allowed_domains 說明、engine 釘選更新）。規劃、測試與上線結果見 [NEWS_ROUTINE.md](NEWS_ROUTINE.md) 第 14、16 節；排程 ID、提示詞、退回上一版的設定在 `private/routines/v42/README.md`、`v42a/`。engine 釘選 stock-dashboard 0876bf0（`engine/news_select.py`、`discipline.py`、`fund_moves.py`、`opportunity.py`）。
- 舊的美股、台股兩個買點晨報 2026-11-03 停用（轉型，見 [PIVOT.md](PIVOT.md)）。
- **market-data**（公開）：GitHub Actions 抓行情、新聞標題、總經、法人、行事曆，cron-job.org 觸發（fetch 06:15、news 08:20、11:10 等），狀態看 `data/meta.json`。台股不再程式抓證交所／櫃買網站（改 FinMind＋OpenAPI）；盤中價由網站在使用者瀏覽器用富果查（金鑰只在使用者裝置）。
- **market-data-private**（私人，本機 `C:\market-data-private`）：00981A、009816 每日持股。投信網站不得轉載，所以不放公開 repo；公開的「新聞」分頁不能寫股數、權重、排名、檔數。
- **網站**（GitHub Pages，純靜態，九頁：總覽、持倉、資產、K 線、記帳、分析、新聞、報告、試算）：記帳透過帳本綁定的 Apps Script 寫入（[LEDGER_WRITE.md](LEDGER_WRITE.md)、[LEDGER_CONSISTENCY.md](LEDGER_CONSISTENCY.md)）。第三方改進報告第 A、B、C 批與 R02 已上線（[IMPROVE.md](IMPROVE.md)）。線上 sw.js 2026-12-10-1（全站換皮，見待辦第 3 項）。
- **試算表**：「儀表板資料」（排程寫入；正式「新聞」gid 5、「測試_新聞」gid 4）；共用帳本（網站記帳透過 Apps Script 寫入；使用者 2026-11-18 同意 Claude 也可以用連接器直接寫，寫前先說、寫完核對；晨報仍只讀）。ID 在提示詞裡。
- **使用者的投資規則**：每月 6 日照帳本「定投金額」投入台股 009816 80%、00981A 20%；4、10 月檢查，偏離超過 5 個百分點才整筆補偏低的一檔；美股 VOO、GOOGL 保留、不加碼。所有輸出都是依規則的訊號，不是投資建議。

## 待辦
1. **v4.2／v4.2a 後續**（[NEWS_ROUTINE.md](NEWS_ROUTINE.md) 第 14、16 節）：11/17 第一次正式執行通過（剛好是大波動日，格式與數字都對）。
   - 費半漲跌在 3%～5% 之間的日子：11/30 第一次遇到（11/27 費半 +4.69%、加權 +0.40%），晨間正確判斷不是大波動日。
   - v4.2a 的「近 N 個交易日」寫法還沒實際出現過（外資或投信一路同方向到檔案第一列才會用到），遇到時看一次執行紀錄。v4.2a 前四次正式執行（11/23、11/24）檢查過了，都正常；6 個小問題記在 NEWS_ROUTINE.md 第 16 節，留給 v4.2b 一起改。
   - **v4.2b 已上線**（使用者 12/11「開始做 v4.2b」，規格在 NEWS_ROUTINE 第 19 節）：「要做什麼」固定說法、第 16 節小問題、Duet 測出的五點（ANT 已上市、台指期夜盤、ETF 外資買賣超、除息日扣息後漲跌、排定事件含央行）。順序：market-data 補資料（md-ops）→ engine 改版（routine-ops）→ 提示詞 → 一次性測試 → 使用者同意後換正式排程。12/11 進度：market-data 與 engine（`9b50827`）已上線；第一次測試後修了三處，晨間重測通過；12/11 晚兩個正式排程已換成 v4.2b 並讀回核對，12/14 08:40 第一次正式執行，12/17 晨間看 00981A 除息列（第 19.6 節）。
   - 12/10 用 Meta Muse 平行測試同一份提示詞，結論維持 v4.2a、不再測（NEWS_ROUTINE 第 17 節）。
   - 12/11 用 Claude Duet 測寬鬆題目：數字都對，台股面比 v4.2a 完整，但被擋的網站一樣讀不到；建議維持 v4.2a，好的部分併進 v4.2b（第 18 節）。
2. **已完成**：Sonnet 晨報測試（2026-11-19）維持 Opus（[NEWS_ROUTINE.md](NEWS_ROUTINE.md) 第 15 節）；v4.2a 2026-11-21 上線（第 16 節）。
3. **設計改版**（[DESIGN.md](DESIGN.md)）：使用者 2026-11-30 選了紫藍＋石墨灰、頁首光暈慢呼吸、手機底部「總覽、新聞｜記帳圓鈕｜資產、更多」。新首頁示意 12/01 上線（`62aa9bd`）。
   - **全站換皮 2026-12-11 上線**（分支 `claude/design-v2-site`，合併 `5118b48`，sw.js `2026-12-10-1`，tag v0.3）。內容包括九頁新外觀、總覽換成新首頁、手機下拉重新整理、記帳與 GitHub token 的連線設定搬進「設定→資料連線」，另外加了 CSP（DESIGN 第 10.6 節）。七段各自核對過，紀錄在 DESIGN 第 9 節。總回歸 44 張截圖正常，數字和舊版比對沒有遺失。
   - 上線後要確認：使用者第一次記帳後按「對帳」，確認 CSP 沒有擋到寫入 script.google.com。
   - 之後再說：刪 app.css（T1）、買賣對話框關掉後焦點回 body、記帳頁讀不到交易紀錄時沒有錯誤框。
   - 舊方案在本機分支 `claude/fervent-merkle-1607ac`（`cacbefe`）與備份分支 `archive/design-preview-2026-11-10`。
4. **檢查後繼續補足**（PIVOT 第 12 節）與**資金頁「總資產走勢」**（[ASSET_TREND.md](ASSET_TREND.md)）：2026-11-17 上線（`bde1da1`，sw.js `2026-11-17-3`）。補足從 2027-04 的檢查才開始算；晨報的 engine 釘選已隨 v4.2a 換成 0876bf0，會用到這個功能。
5. **「資產」新頁與「試算」頁整頓**：2026-11-17 上線（`f1ff46d` 合併、`08d91d5` 導覽列，sw.js `2026-11-17-4`），規格與紀錄在 [ASSETS_PAGE.md](ASSETS_PAGE.md)。導覽列照使用者指定：總覽、持倉、資產、K 線、記帳、分析、新聞、報告、試算（記帳在正中間）。
6. **帳本補兩組已賣出的買賣與已實現損益**（[REALIZED_PNL.md](REALIZED_PNL.md)）：2026-11-18 上線（sw.js `2026-11-18-1`）。帳本補了 00679B、00735 兩組買賣與 VOO、GOOGL、009816 的實際金額；持倉頁與總覽顯示已實現損益 +175。
7. **配息自動記帳已全部上線**（2026-11-18；[OTHER_INCOME.md](OTHER_INCOME.md)、[AUTO_DIVIDENDS.md](AUTO_DIVIDENDS.md)）：網站（合併 `fa82ff1`，sw.js `2026-11-18-2`）、market-data `us.json`、Apps Script 與每日觸發器都好了。每天台北 09:00～10:00 自動檢查，使用者 11/25 確認配息卡「上次自動檢查」是當天早上。第一筆真正自動記帳預計是 GOOGL（12 月中）或 00981A。
8. **備份到 Google 雲端硬碟**（[BACKUP.md](BACKUP.md)、[RESTORE.md](RESTORE.md)）：**2026-11-24 已上線**（合併 `5821a21`）。排程 `StockDashboardBackup` 每天 22:00（只在登入時跑）把三個 repo 的 origin/main、`private/`、Claude 記憶、7 個發布 CSV 寫進 `G:\我的雲端硬碟\stock-dashboard 備份\`（每日約 5 MB；每 7 天一份完整歷史約 19 MB）；第一次備份與排程試跑都 OK，sha256 全部一致、沒有視窗閃過，細節在 BACKUP.md 第 12 節。雲端看門狗（另一個 Apps Script 專案，每天 9～10 點檢查，有問題才寄信）也在 11/24 裝好，dryRun 全部正常。11/25 第一次自動執行都正常：22:00 電腦沒開，隔天登入後 09:08 補跑 OK；看門狗 09:00 跑過，錯誤率 0%。
9. **縮小 market-data 的 headlines.json 成長**（[HEADLINES_SIZE.md](HEADLINES_SIZE.md)）：使用者 2026-11-24 說「要，今天做」。repo 每月約長 21 MB，主因是每則新標題的 Google News 轉址 link；做法是已解出 url 的不再存 link（每月少約 30%，讀取端與排程都不改），分兩階段上線（第一階段 11/24 `473009c`、第二階段 11/25 09:21 `267e7b8`，上線後頭 3 次排程都通過，每則小約 23%）。11/26 隔天的晨午間排程檢查通過：NVDA 件數變少是新聞量自然變少，舊項目消失與 id 改變的機制都跟改動前一樣。12/09 兩週量測通過（每版 delta 91 KB、repo 每月約 15 MB）。歷史不改寫，**每年 10 月**看一次 repo 大小，超過 500 MB 再排改寫。交給 market-data 維護 session 做。
10. **Duet 網站檢查的修正**（[IMPROVE.md](IMPROVE.md) 第二份報告 U01～U14、D1～D4）：12/16 上線（合併 `d65a277`，sw.js `2026-12-16-1`）。入金日與檢查日遇週末或台股休市日順延到下一個上班日，同日稍後上線（合併 `9168c89`，sw.js `2026-12-16-2`）。
11. **資料改成不公開**（使用者 12/12 訂；12/15 盤點並寫好規格 [PRIVACY.md](PRIVACY.md)，使用者已決定密鑰、沒密鑰時的畫面、舊文件三點）：
    - 12/16 網站讀取改版已上線（合併 `1af4cf7`，sw.js `2026-12-16-2`）：先經 Apps Script read 讀，讀不到退回發布的 CSV，並加了 noindex。**Apps Script 的 read 還沒部署，網站目前仍讀發布的 CSV**；網站已不再快取帳本與儀表板資料，所以離線看不到帳本與新聞晨報。
    - 網站改用密鑰讀帳本與「儀表板資料」，可以沿用記帳的 Apps Script 和密鑰。之後取消兩個試算表的「發布到網路」，現在連結寫在公開的 `config.js` 裡。
    - 網站加 noindex。以後的金額寫在 `private/`。
    - 網站本身公開沒關係，之後可以在前端加密碼。
    - Claude 與排程本來就用試算表連線讀資料，不受影響。stock-dashboard 維持公開，排程才能照舊下載 engine。
    - 做完要把 CLAUDE.md 與記憶裡的「帳本數字可公開」改掉。

## 注意事項
- 分工（使用者 2026-11-12、11-13 訂）：主 session 的高階模型只做規劃、規格、審查與較難的製作；部署、例行檢查、照規格實作交給常駐的便宜模型 session（部署與例行檢查、網站實作、market-data 維護、排程維護；教學要用時開新的；id 在記憶 `delegate-routine-work`）。模型（使用者 2026-11-16 訂）：交辦預設 Sonnet，看新聞、讀執行紀錄這類簡單檢查用 Haiku，只有 Sonnet 做不到才用 Opus；主 session 以前開的 Opus session 已全部封存。同類工作用同一個 session，不要每件事開新的；主對話只講結論與要使用者決定的事。會對外生效的動作（push、部署、改排程）要使用者本人在執行的那個 session 裡同意。使用者 2026-11-18 再次強調：主 session 當管理者，部署（合併、改版本號、測試、push、線上確認）與例行檢查一律交給分支 session 做，做完呈交給主 session 核對批改，主 session 不自己動手部署。
- 改 claude.ai 排程前先取得同意、先用一次性測試 run 比對。RemoteTrigger update 要送完整 job_config（含 environment_id、events 的 uuid），不給 mcp_connections 就不會動到連接器；改完讀回，用程式比對提示詞（回應很大，存成檔案時直接讀檔，沒存成檔案就從 session 的對話紀錄 jsonl 取出）。
- 排程裡 WebFetch 只開這次 WebSearch 結果裡的網址，直接開檔案或清單裡的網址可能要使用者核准、5 分鐘後被收回；allowed_domains 不放 reuters.com、apnews.com（整次搜尋會被拒）。
- 排程被使用者的每週額度擋下時會中途停止，不是程式問題。
- 本機 Git Bash 沒有時區資料：`TZ=Asia/Taipei date` 會被當成 UTC；台北時間用 `py -3.14` 搭 zoneinfo。
- 投信網站的憑證在 Python 3.13 以上會被擋，抓持股固定用 3.12。
- 機會頁（`#/opportunity`，第一、二版 2026-11-12、11-13 上線；晨報的機會觀察 11-16 隨 v4.2 上線）只當參考分析：不設預備金、不放 00735，−10% 只提醒、−20%／−30% 才展開，「積極」可以打破 80／20 但只當分析呈現（[INSIGHTS.md](INSIGHTS.md) 5.2、[OPPORTUNITY.md](OPPORTUNITY.md)）。
- 資金頁「未來會有多少」的推估一律用歷史回測、不用固定報酬率；小豬撲滿不改（[FUNDS_BACKTEST.md](FUNDS_BACKTEST.md)）。使用者決定先不做：英文標題翻譯。
- 本機預覽：`.claude/launch.json` 的 `site`（網站，網址加 `?nosw` 不用 service worker）與 `tests`（測試頁，`/tests/web/*.html`，標題顯示「通過 N／N」）。`tests` 的指令寫死 8771 埠，被別的 session 的伺服器占用時，預覽工具換的埠不會真的啟動；先確認占用的伺服器是不是同一份程式再用它。
- CSP 在 `site/index.html` 的 meta。改政策要同步改 `tests/web/shell.html`（逐字比對）與 DESIGN 第 10.6 節；升級 lightweight-charts 要重算 style-src 的雜湊（`tests/web/stage4.html` 會抓）。`tests/web/shell.html` 要跑 7～9 分鐘，測試工具的等待上限要放到 10 分鐘。
- push 到 main 時，只有 `site/**` 有改才會部署 Pages（docs 不會）；網站改動要使用者確認後才部署，改 site 檔案時一起更新 `site/sw.js` 的 `VERSION`。

## 文件地圖
- [PLAN.md](PLAN.md)：原始規劃（Phase 0～6）。[PIVOT.md](PIVOT.md)：2026-10-30 轉型（只管台股 80／20）。[INSIGHTS.md](INSIGHTS.md)：長期投資人資訊改版（4 批，第 1～3 批已做）。
- [IMPROVE.md](IMPROVE.md)：第三方改進報告 R01～R20、D01～D08 與批次狀態。[NEWS_ROUTINE.md](NEWS_ROUTINE.md)：新聞排程 v1～v4.2。
- [FUNDS_BACKTEST.md](FUNDS_BACKTEST.md)：資金頁回測試算的規格（N 年後、財富自由、生命週期、本金／獲利）。
- [LEDGER_WRITE.md](LEDGER_WRITE.md)、[LEDGER_CONSISTENCY.md](LEDGER_CONSISTENCY.md)：網站記帳。[DATA_SOURCES.md](DATA_SOURCES.md)：資料來源。[BACKTEST.md](BACKTEST.md)：買點規則回測。[ROUTINE_V2.md](ROUTINE_V2.md)：舊晨報 v2（已停用）。
- [ASSETS_PAGE.md](ASSETS_PAGE.md)：資產新頁與試算頁整頓的規格。
- [ASSET_TREND.md](ASSET_TREND.md)：資金頁總資產走勢的規格。
- [REALIZED_PNL.md](REALIZED_PNL.md)：已實現損益的規格與要補進帳本的兩組買賣。
- [OTHER_INCOME.md](OTHER_INCOME.md)：配息與手續費折抵（「其他入帳」分頁）的規格。
- [HEADLINES_SIZE.md](HEADLINES_SIZE.md)：縮小 market-data headlines.json 成長的規格（研究數字、E1m 做法、兩階段上線）。
- [BACKUP.md](BACKUP.md)：備份到 Google 雲端硬碟的規格；還原說明見 [RESTORE.md](RESTORE.md)。
- [DESIGN.md](DESIGN.md)：設計改版第二版方案（範本調查、色票、動態、導覽、新首頁示意的規格與驗收）。
- [HISTORY.md](HISTORY.md)：2026-10-16～11-10 完整進度紀錄（Phase 0～4 的勾選清單也在裡面）；最後面是 11/11 起的大事記。
- 私人（不進 git）：`private/routines/`——各版提示詞、`routines.json`、每版一個資料夾（v3、v4、v41、v42）的 README 記排程 ID、測試與上線紀錄；更新與核對的腳本在 `tools/`。

## Phase 狀態
- Phase 0 基礎建設（tag v0.1）、Phase 1 強化資料、Phase 2 排程結構化輸出：勾選項目都已完成。
- Phase 4 網站：2026-10-27 上線，持續改版中；2026-11-17 打 tag `v0.2`（使用者同意；Phase 1、2 當時沒打 tag，一起算在內）。
- Phase 3、5、6：使用者 2026-11-17 決定結案（Phase 3 是轉型前買點晨報用的配置器；Phase 5 只缺總資產走勢，另外做；Phase 6 的 CI 與資料狀態頁已經有了）。
