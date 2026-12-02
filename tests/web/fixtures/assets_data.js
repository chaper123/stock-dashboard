// 資產頁與 K 線頁測試用的固定資料：帳本（假的）、日線、指數、匯率、配息。全部由公式算出來，不讀網路，每次跑結果一樣。
// 用法：iframe 裡的網站把 fetch 換成 fixtureFetch(win)，再清掉資料快取（見 stage4.html）。
export const FIRST = "2026-04-06";
export const LAST = "2026-11-30";
export const BASIS = "2026-10-06";

export const DATES = (() => {
  const out = [];
  for (let t = Date.parse(`${FIRST}T00:00:00Z`); t <= Date.parse(`${LAST}T00:00:00Z`); t += 86400000) {
    const d = new Date(t);
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) out.push(d.toISOString().slice(0, 10));
  }
  return out;
})();

const r2 = (x) => Math.round(x * 100) / 100;
// 有漲有跌的價格：緩升加一個週期波動
const price = (base, slope, amp, phase = 0) => DATES.map((_, i) => r2(base * (1 + slope * i + amp * Math.sin(i / 9 + phase) + amp / 3 * Math.sin(i / 2.3))));
export const CLOSE = {
  "009816": price(10, 0.0012, 0.05),
  "00981A": price(14, 0.0008, 0.08, 1.2),
  "0050": price(180, 0.001, 0.04, 0.5),
  VOO: price(560, 0.0007, 0.04, 2),
  GOOGL: price(280, 0.0005, 0.09, 3),
  SPX: price(6300, 0.0006, 0.035, 2),
  TAIEX: price(22000, 0.001, 0.045, 0.4),
  TAIEX_TR: price(48000, 0.0011, 0.045, 0.4),
};
export const FX = DATES.map((_, i) => r2(31.5 + 0.4 * Math.sin(i / 20)));

const at = (code, date) => CLOSE[code][DATES.indexOf(date)];
const twdOf = (code, date, shares, us) => Math.round(at(code, date) * shares * (us ? FX[DATES.indexOf(date)] : 1));
// [日期, 市場, 代號, 股數]：加起來等於現在的持股
const BUYS = [
  ["2026-04-08", "台股", "009816", 60], ["2026-04-20", "台股", "00981A", 100], ["2026-05-12", "美股", "VOO", 2],
  ["2026-07-01", "美股", "GOOGL", 3], ["2026-08-03", "台股", "00981A", 100], ["2026-10-13", "台股", "009816", 20], ["2026-11-05", "台股", "009816", 20],
];
export const HOLD = { "009816": 100, "00981A": 200, VOO: 2, GOOGL: 3 };
export const TRADES = BUYS.map(([date, market, code, shares]) => {
  const us = market === "美股";
  return { date, market, code, shares, price: at(code, date), currency: us ? "USD" : "TWD", twd: twdOf(code, date, shares, us), us };
});
const afterBasis = TRADES.filter((t) => t.date >= BASIS);
export const BUYS_SINCE = afterBasis.reduce((s, t) => s + t.twd, 0);
export const INCOME_SINCE = 5;
export const OPENING = 6000 + 80;
export const DEPOSITS = 3000;
export const POOL = OPENING + DEPOSITS - BUYS_SINCE + INCOME_SINCE;

const csv = (rows) => rows.map((r) => r.map((v) => (/[",\n]/.test(String(v)) ? `"${String(v).replaceAll('"', '""')}"` : v)).join(",")).join("\n");

const LEDGER = {
  0: () => csv([["項目", "值"], ["可用資金", POOL], ["每月入金", 3000], ["下月定投", 3000], ["下一次入金日", "2026-12-06"], ["最近一次買入日", "2026-11-05"],
    ["台股單次上限", ""], ["美股單次上限", ""], ["基準日", BASIS], ["基準日未投入資金", 6000], ["記帳前錢包零頭", 80], ["已入金月數", 1], ["累計入金", DEPOSITS],
    ["基準日後買入合計", BUYS_SINCE], ["基準日後賣出回收", 0], ["基準日後其他入帳", INCOME_SINCE]]),
  1: () => csv([["日期", "市場", "代號", "買賣", "股數", "成交價", "幣別", "台幣金額", "匯率", "台幣金額來源", "交割金額", "計入資金池", "備註", "成交時間", "交易稅", "手續費", "請求編號", "更正"],
    ...TRADES.map((t) => [t.date, t.market, t.code, "買進", t.shares, t.price, t.currency, t.twd, t.us ? FX[DATES.indexOf(t.date)] : "", "手動", r2(t.price * t.shares),
      t.date >= BASIS ? "是" : "否", "", "", "", "", "", ""])]), // 基準日以前買的不動資金池
  2: () => csv([["市場", "代號", "名稱", "股數（券商確認）", "總成本", "幣別", "平均成本", "確認日"],
    ...Object.entries(HOLD).map(([code, n]) => {
      const mine = TRADES.filter((t) => t.code === code);
      const us = mine[0].us;
      const cost = mine.reduce((s, t) => s + (us ? t.price * t.shares : t.twd), 0);
      return [us ? "美股" : "台股", code, code, n, r2(cost), us ? "USD" : "TWD", r2(cost / n), LAST];
    })]),
  10: () => csv([["生效月份", "每月定投"], ["2026-04", 3000]]),
  11: () => csv([["入帳日", "市場", "代號", "類型", "原幣金額", "幣別", "台幣金額", "計入資金池", "來源", "備註", "除息日"],
    ["2026-07-06", "美股", "VOO", "配息", 0.16, "USD", 5, "否", "手動", "", "2026-06-26"],
    ["2026-10-20", "美股", "VOO", "配息", 0.16, "USD", INCOME_SINCE, "是", "自動估算", "", "2026-09-28"]]),
};

const bars = (closes) => csv(DATES.map((d, i) => {
  const c = closes[i], o = r2(closes[Math.max(0, i - 1)]), hi = r2(Math.max(o, c) * 1.01), lo = r2(Math.min(o, c) * 0.99);
  return [d, 100000 + i * 100, o, hi, lo, c];
}));
const ev = (list) => ({ events: list.map(([ex_date, cash]) => ({ ex_date, cash })) });
const DATA = {
  "calendar/calendar.json": () => JSON.stringify({ tw_market: { closed: [] }, us_market: { closed: [] }, events: [] }),
  "meta.json": () => JSON.stringify({ datasets: {} }),
  "dividends/tw_etf.json": () => JSON.stringify({ etfs: { "00981A": ev([["2026-03-17", 0.4], ["2026-06-16", 0.45], ["2026-09-16", 0.5]]) } }),
  "dividends/us.json": () => JSON.stringify({ symbols: { VOO: ev([["2026-03-27", 1.78], ["2026-06-26", 1.8], ["2026-09-28", 1.82]]), GOOGL: ev([["2026-03-09", 0.2], ["2026-06-08", 0.21], ["2026-09-04", 0.22]]) } }),
  "fx/usdtwd_mid.csv": () => csv(DATES.map((d, i) => [d, FX[i]])),
  "index/TAIEX.csv": () => csv(DATES.map((d, i) => { const c = CLOSE.TAIEX[i]; return [d, c, c, c, c, 1, 1]; })),
  "index/TAIEX_TR.csv": () => csv(DATES.map((d, i) => [d, CLOSE.TAIEX_TR[i]])),
  "tw/009816_norm.csv": () => bars(CLOSE["009816"]),
  "tw/00981A_norm.csv": () => bars(CLOSE["00981A"]),
  "tw/0050_norm.csv": () => bars(CLOSE["0050"]),
  "us/VOO.csv": () => bars(CLOSE.VOO),
  "us/GOOGL.csv": () => bars(CLOSE.GOOGL),
  "macro/SPX.csv": () => bars(CLOSE.SPX),
};

// 網址 → 內容；沒有的回 404（新聞、報告等這兩頁用不到的資料）。回傳的 Response 要用受測視窗自己的建構子
export function fixtureFetch(win) {
  return (url) => {
    const u = String(url);
    let body = null;
    if (u.startsWith("https://docs.google.com/spreadsheets/")) {
      const gid = Number(new URL(u).searchParams.get("gid"));
      if (u.includes("2PACX-1vTkKjwqp4RAA2kJ6YPKCHVZCdv8fkUJOS8_S4elsyFQB6nnLs1_oA5S_CHJXbKNc7yJiYlmu0tRcAnH") && LEDGER[gid]) body = LEDGER[gid]();
    } else {
      const path = u.split("/market-data/main/data/")[1];
      if (path && DATA[path]) body = DATA[path]();
    }
    return Promise.resolve(new win.Response(body ?? "", { status: body == null ? 404 : 200 }));
  };
}
