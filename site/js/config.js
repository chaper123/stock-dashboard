// 資料來源設定。網址與分頁 gid 的說明見 docs/DATA_SOURCES.md。

// Google Sheet「發布到網路」的 CSV，以及它在 Apps Script read 動作裡的分頁代號（種類:gid）。
// data.js 有帳本連線就用代號走 read，讀不到或沒設定才退回發布的 CSV（過渡期，docs/PRIVACY.md 第 3 節第 6 步拿掉）
// sheetCsv(LEDGER_PUB, gid) 這個寫法不要改：tools/backup_to_drive.py 會解析這個檔案找出要備份哪幾個分頁
export const READ_CODES = {};
const sheetCsv = (pub, gid) => {
  const url = `https://docs.google.com/spreadsheets/d/e/${pub}/pub?gid=${gid}&single=true&output=csv`;
  READ_CODES[url] = `${pub === LEDGER_PUB ? "ledger" : "dashboard"}:${gid}`;
  return url;
};

// 共用帳本（2026-10-16 發布）
const LEDGER_PUB = "2PACX-1vTkKjwqp4RAA2kJ6YPKCHVZCdv8fkUJOS8_S4elsyFQB6nnLs1_oA5S_CHJXbKNc7yJiYlmu0tRcAnH";
// 「投資儀表板資料（排程寫入）」（2026-10-27 發布；null 時網站顯示「尚未發布」）
const DASH_PUB = "2PACX-1vRhvnwZeDHTngUJNE92xxFi2cBvrZrBsiCAtrefaDzMfaR268oMF5wmC5b0E77T0yqR6fPEx71PAvlh";
// 新聞：讀正式「新聞」分頁（gid 5，2026-10-28 建立）。「測試_新聞」（gid 4）是排程測試用，2026-11-21 v4.2a 上線後網站不再讀。
// 切換當天正式分頁還空著也不會空白；正式版穩定後把測試那一項拿掉
const NEWS_TABS = [[5, "新聞"]];

// 帳本新分頁「其他入帳」（配息與手續費折抵，docs/OTHER_INCOME.md）的 gid（2026-11-18 建立）。改成 null＝當成還沒接上，網站當成沒有其他入帳、不報錯
const INCOME_GID = 11;

// 本機開發：localhost 加 ?dev 時改讀 site/dev-data/（不進 git）。只在本機有效，線上網址不能被參數換掉
const DEV = ["localhost", "127.0.0.1"].includes(location.hostname) && new URLSearchParams(location.search).has("dev");
// 機會頁的候選 ETF 資料：localhost 加 ?devcand 時改讀 site/dev-data/candidates/（不進 git）。同樣只在本機有效
const DEV_CAND = ["localhost", "127.0.0.1"].includes(location.hostname) && new URLSearchParams(location.search).has("devcand");

export const SOURCES = {
  ledger: {
    settings: sheetCsv(LEDGER_PUB, 0),
    trades: sheetCsv(LEDGER_PUB, 1),
    holdings: sheetCsv(LEDGER_PUB, 2),
    dca: sheetCsv(LEDGER_PUB, 10), // 「定投金額」分頁（2026-11-05 建立）：每月定投金額的變更紀錄
    income: INCOME_GID == null ? null : sheetCsv(LEDGER_PUB, INCOME_GID), // 「其他入帳」分頁：配息與手續費折抵
  },
  dash: {
    archive: DEV ? "dev-data/archive.csv" : DASH_PUB && sheetCsv(DASH_PUB, 0),
    news: DEV ? [{ url: "dev-data/news.csv", label: "本機測試" }]
      : DASH_PUB && NEWS_TABS.map(([gid, label]) => ({ url: sheetCsv(DASH_PUB, gid), label })),
  },
  market: "https://raw.githubusercontent.com/chaper123/market-data/main/data/",
  // universe.json（名單）與 closes.csv（近 300 個交易日的收盤合併檔），格式見 docs/OPPORTUNITY.md 第 3 節
  candidates: DEV_CAND ? "dev-data/candidates/" : "https://raw.githubusercontent.com/chaper123/market-data/main/data/candidates/",
};

export const IS_DEV = DEV;
export const IS_DEV_CAND = DEV_CAND;

// K 線的均線天數
export const MA = { us: [50, 200], tw: [20, 60] };

// 代號中文名稱（只用來顯示）
export const NAMES = {
  VOO: "先鋒標普500 ETF", GOOGL: "Alphabet", NVDA: "輝達", TSLA: "特斯拉", SPCX: "SpaceX", AAPL: "蘋果",
  "009816": "凱基台灣TOP50", "00981A": "主動統一台股增長",
  "0056": "元大高股息", "00878": "國泰永續高股息", "00919": "群益台灣精選高息",
  "00735": "國泰臺韓科技", "00679B": "元大美債20年",
};

// K 線頁與盤中區塊追蹤的標的（2026-10-30 轉型：00411A 移出；美股 VOO、GOOGL 持有，其餘只追蹤）
export const TRACK = { tw: ["009816", "00981A"], us: ["VOO", "GOOGL", "NVDA", "TSLA", "SPCX", "AAPL"] };
// 不配息的標的：收益留在基金裡，價格報酬就是總報酬。配息卡、總覽的近期除權息都不列；比較標的不標「（不含股利）」。
// 美股在 us.json 裡 events 是空陣列的（TSLA、SPCX）當成「沒有配息紀錄」，不用寫進這裡
export const NO_DIVIDEND = new Set(["009816"]);
// 已移出追蹤的代號（新聞資料裡還可能出現，網站的篩選清單不列）
export const DROPPED = new Set(["00411A"]);

export const MARKET_LABEL = { us: "美股", tw: "台股" };

// 配置紀律（docs/PIVOT.md 第 2 節，2026-10-30 使用者核准）。只管台股；美股 VOO、GOOGL 不加碼、不算進比例
export const DISCIPLINE = {
  core: "009816", satellite: "00981A",
  target: { "009816": 0.8, "00981A": 0.2 },
  depositDay: 6, deposit: 3000,      // 每月 6 日入金，遇週末或台股休市日順延到下一個上班日（discipline.js 的 depositDateFor）；金額以帳本「定投金額」分頁為準，讀不到時才用 3,000
  investedMin: 2700,                 // 當月台股買進合計達入金 9 成算已投入（定投金額改了照比例）
  checkMonths: [4, 10], // 每年 4 月、10 月的入金日檢查
  firstCheck: "2027-04",             // 第一個算數的檢查月（轉型 2026-10-30 才決定，2026-10 那次不算）；比它早的檢查月一律當成沒觸發
  bandPts: 5,                        // 偏離超過 5 個百分點，用新資金補回
  start: "2026-10",                  // 從這個月起算連續投入
};

// 大波動日首頁一句話（Duet 檢查 D3）：加權指數最近一個交易日收盤漲跌的絕對值達到這個百分比才出現。和晨報大波動日相同；不看 SOX
export const BIG_MOVE = { pct: 3 };

// 試算頁的常數（docs/PIVOT.md 第 6 節）。都是試算，不是投資建議
export const FUNDS = {
  bucket: 1_000_000,                 // 小豬撲滿每隻 100 萬
  scenarios: [0.04, 0.07, 0.10],     // 20 年後的三種年報酬情境
  // 波克夏 2024 年股東信（2025 年 2 月發布）：1965～2024 每股市值年化 19.9%、S&P 500（含股利）10.4%；每年出新信時更新
  buffett: { brk: 0.199, spx: 0.104, period: "1965～2024", source: "波克夏（Berkshire Hathaway）2024 年股東信" },
  fire: { monthly: 100_000, rule: 0.04, etfs: ["0056", "00878", "00919"] }, // 4% 法則：Bengen（1994）
  nhiThreshold: 20_000, nhiRate: 0.0211, // 二代健保補充保費：單筆股利 2 萬元以上扣 2.11%
};
