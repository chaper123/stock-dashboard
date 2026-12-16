// 總覽（home_v2.js）沿用的資訊卡：台股盤中、隔夜美股與總經、行事曆、近期除權息、市場背景、資料狀態。
// 資料狀態卡外框的資料狀態面板（shell.js）也用。每張卡自己讀資料，失敗由呼叫端處理。
import {
  loadSettings, loadDca, loadMeta, loadFearGreed, loadNavHistory, loadIndex, loadDaily, loadCalendar, loadFx, loadHoldings, loadDividends, loadUsDividends, DataError, ledgerLive,
} from "../data.js";
import { nearbyDividendEvents } from "../dividends.js";
import { loadFugle, getKey, fugleUsable, quoteTime, FUGLE_NOTE } from "../fugle.js";
import { dcaFor, nextDepositDate, nextCheckDate } from "../discipline.js";
import { loadNewsView, sentimentParts, newsWhen } from "../news.js";
import { cnnReading, gaugeBlock, pocketBlock } from "../gauge.js";
import { el, twd, pct, price, taipeiTime, shortDate, taipeiToday, daysBetween, tone, signed, isNum, wordNum, slashDates } from "../fmt.js";
import { card, kv, notice, errorBox, needKey, NEED_KEY } from "../ui.js";
import { NAMES, TRACK, NO_DIVIDEND } from "../config.js";
import { loadStatus, statusLine, datasetKind, newsKind, worst, STATUS } from "../status.js";

// 富果金鑰在「設定 → 資料連線」填寫（shell.js 處理 data-open="settings"）；卡片上只寫目前有沒有設定
function fugleLink() {
  const key = getKey();
  return el("div", { class: "row fugle-link" },
    el("span", { class: "tiny" }, `富果金鑰：${key ? `已設定（…${key.slice(-4)}）` : "未設定"}`),
    el("button", { type: "button", class: "linkish", "data-open": "settings", "data-field": "fugle", "aria-haspopup": "dialog" }, key ? "到設定更換" : "到設定填寫"));
}

// 台股盤中：有富果金鑰而且有今天的報價就用富果（使用者自己的瀏覽器查）；沒有就退回 market-data 前一交易日收盤
export async function twCard() {
  const [S, f, v, navs, ix, ...bars] = await Promise.all([loadStatus(),
    loadFugle().then((x) => ({ x }), (e) => ({ e })), loadNewsView().catch(() => null), loadNavHistory().catch(() => null),
    loadIndex("TAIEX").catch(() => null), ...TRACK.tw.map((c) => loadDaily("tw", c).catch(() => null))]);
  // 富果今天的報價，或比 market-data 最後收盤新的那天（收盤後到隔天早上、週末）
  const fq = (sym, closes) => {
    const q = f.x?.quotes?.[sym];
    return fugleUsable(q, closes?.at(-1)?.date) ? q : null;
  };
  const used = [], closeDates = [];
  // 每一列：富果今天的報價，或前一交易日收盤（標日期）
  const line = (label, q, closes) => {
    let val = "—", chg = null, chgPct = null, when = "";
    if (q) {
      val = price(q.price);
      chg = q.change;
      chgPct = q.changePct;
      when = quoteTime(q);
      used.push(q);
    } else if (closes?.length >= 2) {
      const a = closes.at(-2), b = closes.at(-1);
      val = price(+b.value.toFixed(2));
      chg = b.value - a.value;
      chgPct = (chg / a.value) * 100;
      when = `${shortDate(b.date)} 收盤`;
      closeDates.push(b.date);
    }
    return el("div", { class: "kv" },
      el("span", { class: "k" }, label, el("div", { class: "tiny" }, when)),
      el("span", { class: "v" }, val, " ", isNum(chg) ? el("span", { class: tone(chg, 2) }, `${signed(chg, (n) => price(+n.toFixed(2)))}（${pct(chgPct, 2)}）`) : ""));
  };
  const closesOf = (b) => b?.map((x) => ({ date: x.time, value: x.close }));
  const rows = [line("加權指數", fq("IX0001", ix), ix),
    ...TRACK.tw.map((c, i) => line(`${c} ${NAMES[c] || ""}`, fq(c, closesOf(bars[i])), closesOf(bars[i])))];

  // 為什麼沒有用富果
  let why = null, fugleFail = null;
  if (!getKey()) why = "沒有富果金鑰：顯示前一交易日收盤。";
  else if (f.e || (f.x && Object.keys(f.x.quotes).length === 0)) {
    fugleFail = Object.values(f.x?.errors || {})[0] || f.e?.message || "未知原因";
    why = "富果查詢失敗：顯示前一交易日收盤。";
  } else if (!used.length) why = "現在不是交易時間：顯示前一交易日收盤。";

  // 折溢價：淨值資料停止更新，最新日期落後最近兩個交易日就不顯示
  const ref = bars[0]?.at(-2)?.time;
  const latestNav = navs?.length ? navs.reduce((m, x) => (x.date > m ? x.date : m), "") : null;
  const navFresh = latestNav && ref && latestNav >= ref;
  const prem = navFresh ? TRACK.tw.map((c) => {
    const n = navs.filter((x) => x.code === c).at(-1);
    return n ? `${c} ${pct(n.premium, 2)}` : null;
  }).filter(Boolean).join("、") : null;

  // R14：收盤日期、富果、淨值的狀態（淨值是照計畫停用，不是故障）
  const minClose = closeDates.sort()[0];
  const navKind = datasetKind(S.meta, "tw/nav");
  const status = statusLine([
    minClose && { kind: S.tw(minClose), what: "台股收盤", when: [...new Set(closeDates)].map(shortDate).join("、"),
      note: S.tw(minClose) === "closed" ? "今天休市，用最近交易日的收盤" : S.tw(minClose) === "stale" ? `應該已經有 ${shortDate(S.expect.tw)} 的收盤，先用舊的` : null },
    fugleFail && { kind: "fail", what: "富果盤中報價", note: `${fugleFail}，改用前一交易日收盤` },
    !navFresh && { kind: navKind === "disabled" ? "disabled" : "stale", what: "ETF 淨值",
      when: latestNav ? `最後 ${shortDate(latestNav)}` : null,
      note: navKind === "disabled" ? "2026/11/03 起照計畫停用（找不到可公開使用的即時來源），所以不顯示折溢價" : "淨值沒有更新，不顯示折溢價" }]);
  const refreshBtn = el("button", { class: "btn small", type: "button" }, "↻ 更新");
  refreshBtn.addEventListener("click", () => document.dispatchEvent(new Event("refresh-request")));
  return card("台股盤中",
    el("div", { class: "spread" },
      el("span", { class: "small muted" }, used.length ? `${FUGLE_NOTE}` : why),
      getKey() && refreshBtn),
    status,
    S.twLag(minClose) && el("p", { class: "tiny tw-lag" }, S.twLag(minClose)),
    rows,
    prem && el("p", { class: "tiny" }, `收盤折溢價（${shortDate(latestNav)}）：${prem}`),
    // 晨報的盤中摘要只在今天的晨報顯示；舊的盤中快照（例如週六看到週五的「今早盤中」）放在新聞頁
    v?.intradayRows?.length > 0 && newsWhen(v)?.fresh && el("div", { class: "small", style: { marginTop: "8px" } },
      el("strong", {}, `新聞晨報（${newsWhen(v).at}）：`), v.intradayRows.map((r) => el("div", {}, r.fact))),
    fugleLink());
}

const MACRO = [["macro/SPX", "S&P 500"], ["macro/IXIC", "Nasdaq"], ["macro/SOX", "費城半導體"], ["macro/VIX", "VIX"],
  ["macro/TNX", "美 10 年債殖利率"], ["macro/DXY", "美元指數"], ["macro/GOLD", "黃金"], ["macro/WTI", "WTI 原油"], ["macro/TSM", "台積電 ADR"]];

export async function usMacroCard() {
  const [meta, fx, holdings] = await Promise.all([loadMeta(), loadFx().catch(() => null), loadHoldings().catch(() => [])]);
  const ds = meta.datasets || {};
  const held = new Set(holdings.map((h) => h.code));
  const line = (name, d, isYield) => {
    if (!d || !isNum(d.last_close)) return el("tr", {}, el("td", {}, name), el("td", { class: "r" }, "—"), el("td", { class: "r" }, "—"));
    const chg = isNum(d.prev_close) ? (isYield ? d.last_close - d.prev_close : (d.last_close / d.prev_close - 1) * 100) : null;
    return el("tr", {}, el("td", {}, name),
      el("td", { class: "r" }, isYield ? `${d.last_close.toFixed(2)}%` : price(+d.last_close.toFixed(2))),
      el("td", { class: `r ${tone(chg, 2)}` }, chg == null ? "—" : isYield ? signed(chg, (n) => n.toFixed(2)) : pct(chg, 2)));
  };
  const fxRow = fx && fx.length >= 2 ? (() => {
    const a = fx.at(-2).value, b = fx.at(-1).value;
    return el("tr", {}, el("td", {}, "美元兌台幣"), el("td", { class: "r" }, b.toFixed(3)), el("td", { class: `r ${tone(b - a, 3)}` }, signed(b - a, (n) => n.toFixed(3))));
  })() : null;
  const last = ds["macro/SPX"]?.last;
  return card("隔夜美股與總經",
    el("div", { class: "small muted" }, last ? `美國 ${shortDate(last)} 收盤` : ""),
    el("div", { class: "table-wrap" }, el("table", {}, el("caption", { class: "sr-only" }, "指數、殖利率與匯率"),
      el("tbody", {}, MACRO.map(([k, name]) => line(name, ds[k], k === "macro/TNX")), fxRow))),
    el("h3", {}, "美股持股與追蹤"),
    el("div", { class: "table-wrap" }, el("table", {}, el("caption", { class: "sr-only" }, "美股持股與追蹤"),
      el("tbody", {}, TRACK.us.map((c) => line(`${c}${held.has(c) ? "（持有）" : ""}`, ds[`us/${c}`]))))),
    el("p", { class: "tiny" }, "殖利率的漲跌是百分點差；其他是漲跌幅。"));
}

export async function calendarCard() {
  const [cal, dca] = await Promise.all([loadCalendar(), loadDca().catch(() => null)]);
  const today = taipeiToday();
  const until = new Date(Date.parse(today) + 60 * 86400000).toISOString().slice(0, 10);
  const ev = [];
  const add = (date, text) => date >= today && date <= until && ev.push([date, text]);
  for (const c of TRACK.us) {
    const e = cal.earnings?.symbols?.[c];
    for (const d of e?.dates || []) add(d, `${c} 財報${e.is_estimate ? "（預估）" : ""}`);
  }
  for (const f of cal.fomc || []) if (f.end >= today) add(f.start < today ? today : f.start, `FOMC 會議 ${shortDate(f.start)}～${shortDate(f.end)}${f.sep ? "（含經濟預測）" : ""}`);
  const names = new Map((cal.tw_market?.entries || []).map((x) => [x.date, x.name]));
  for (const d of cal.tw_market?.closed || []) add(d, `台股休市（${names.get(d) || "休市"}）`);
  const nd = nextDepositDate(today, cal);
  add(nd, `入金 ${twd(dcaFor(dca, nd.slice(0, 7)))}`);
  add(nextCheckDate(today, cal), "配置檢查（核心：衛星）");
  ev.sort((a, b) => a[0].localeCompare(b[0]));
  return card("行事曆（60 天內）",
    ev.length ? el("ul", { class: "health" }, ev.slice(0, 10).map(([d, t]) =>
      el("li", {}, el("span", {}, t), el("span", { class: "muted nums" }, `${shortDate(d)}（${daysBetween(today, d)} 天後）`))))
      : el("p", { class: "muted" }, "60 天內沒有排定的事件。"),
    el("p", { class: "tiny" }, `CPI：${cal.cpi?.status === "未取得" ? "日期未取得" : "見行事曆"}。`));
}

// 近期除權息（60 天內，docs/AUTO_DIVIDENDS.md 第 8 節）：追蹤的台股與美股，每個事件一列。
// 台股用官方除權除息預告（沒公告的用過去的間隔推估）、美股一律推估；持有的台股另外列發放日。金額估算在「資產」頁的配息卡，這裡不寫
export async function dividendEventsCard() {
  const today = taipeiToday();
  const [tw, us, holdings] = await Promise.all([loadDividends().catch(() => null), loadUsDividends().catch(() => null), loadHoldings().catch(() => [])]);
  const held = new Set(holdings.map((h) => h.code));
  const r = nearbyDividendEvents({ tw, us, held, noDividend: NO_DIVIDEND, tracks: TRACK, today });
  const label = (code) => `${code}${NAMES[code] ? ` ${NAMES[code]}` : ""}${held.has(code) ? "（持有）" : ""}`;
  const money = (x) => (x.market === "us" ? (x.perShare == null ? null : `US$${x.perShare}`) : x.perUnit == null ? null : `${x.perUnit} 元`);
  const text = (x) => {
    if (x.kind === "pay") return `${x.code} 發放`;
    const who = label(x.code) + (x.held ? "" : " "); // 「（持有）」後面不加空格
    const amount = money(x);
    if (x.approx) return `${who}除息（推估${x.overdue ? "，還沒公告" : ""}）・${amount ? `上次${x.market === "us" ? "每股" : "每單位"} ${amount}` : "上次金額還沒公布"}`;
    return `${who}除息・${amount ? `每單位 ${amount}` : "每單位還沒公布"}`;
  };
  const when = (x) => {
    const n = daysBetween(today, x.date);
    if (x.overdue) return `推估 ${shortDate(x.date)} 前後`;
    return `${x.approx ? "約 " : ""}${shortDate(x.date)}（${n === 0 ? "今天" : `${n} 天後`}）`;
  };
  const notes = [
    "台股來自證交所除權除息預告表與 FinMind；美股沒有公布未來除息日，用過去的間隔推估，實際以公告為準。",
    r.noDividend.length ? `不配息：${r.noDividend.join("、")}。` : "",
    r.noRecord.length ? `沒有配息紀錄：${r.noRecord.join("、")}。` : "",
    r.tooFew.length ? `配息紀錄不到 3 次，沒推估：${r.tooFew.join("、")}。` : "",
    "預估金額見「資產」頁的配息卡。"].filter(Boolean).join("");
  return card("近期除權息（60 天內）",
    r.rows.length ? el("ul", { class: "health wrap" }, r.rows.map((x) =>
      el("li", {}, el("span", {}, text(x)), el("span", { class: "muted nums" }, when(x)))))
      : el("p", { class: "muted" }, "60 天內沒有除權息。"),
    (r.twMissing || r.usMissing) && el("p", { class: "tiny" }, `${[r.twMissing && "台股", r.usMissing && "美股"].filter(Boolean).join("、")}配息資料讀不到。`),
    el("p", { class: "tiny" }, notes));
}

// 兩個恐懼貪婪量表（CNN、口袋晨報）：總覽的市場背景與新聞頁的情緒卡共用。fg 沒讀到、v（晨報）沒讀到各自寫出來。
// fgErr：CNN 那份讀不到的錯誤（DataError），照共用的錯誤框寫來源與原因，重試＝整頁重新讀取
const reread = () => document.dispatchEvent(new Event("refresh-request"));
export const sentimentBlock = (fg, v, fgErr, vErr = null) => el("div", { class: "fg-pair" },
  fg ? gaugeBlock("CNN 恐懼貪婪（美股）", `更新 ${taipeiTime(fg.time_utc)}`, cnnReading(fg), "沒有分數")
    : errorBox(fgErr ?? new DataError("CNN 恐懼貪婪", "沒有資料"), reread),
  pocketBlock(v?.pocket, v ? null : "新聞分頁沒有資料", !v && needKey(vErr)));

// 景氣燈號的色點用跟量表同一套中性色階（藍＝低迷最淺 → 紅＝熱絡最深）；燈號名稱用文字寫
const LIGHT = { 藍: [1, "低迷"], 黃藍: [2, "轉向"], 綠: [3, "穩定"], 黃紅: [4, "轉向"], 紅: [5, "熱絡"] };

export async function backgroundCard() {
  let fgErr = null, vErr = null;
  const [meta, fg, v] = await Promise.all([loadMeta().catch(() => null), loadFearGreed().catch((e) => (fgErr = e, null)), loadNewsView().catch((e) => (vErr = e, null))]);
  const ds = meta?.datasets || {};
  const bc = ds["longterm/tw_business_cycle"], bf = ds["longterm/buffett_indicator"];
  const parts = (await sentimentParts(v)).filter((p) => !p.startsWith("恐懼貪婪") && !p.startsWith("口袋"));
  const light = bc && LIGHT[bc.last_light];
  const lack = (d) => (!meta || d?.status === "fail" ? "讀不到" : "資料準備中"); // 讀不到的時候不說「準備中」
  return card("市場背景（參考）",
    bc && isNum(bc.last_score) ? kv("景氣燈號",
      el("span", {}, light && el("i", { class: `fg-dot fg-b${light[0]}`, "aria-hidden": "true" }),
        `${Number(bc.last.slice(5))} 月 ${bc.last_score} 分 ${bc.last_light}燈${light ? `（${light[1]}）` : ""}`),
      el("div", { class: "tiny" }, bc.next_release_est ? `下次公布約 ${shortDate(bc.next_release_est)}` : ""))
      : kv("景氣燈號", lack(bc)),
    bf && isNum(bf.last_ratio_pct) ? kv("巴菲特指標（美國）",
      `${bf.last_ratio_pct.toFixed(0)}%（趨勢 ${bf.last_trend_pct.toFixed(0)}%，${wordNum(bf.last_dev_sigma, 1, "高於趨勢", "低於趨勢", "跟趨勢持平")} 個標準差）`,
      el("div", { class: "tiny" }, `${bf.last}，股市總市值／GDP`))
      : kv("巴菲特指標", lack(bf)),
    sentimentBlock(fg, v, fgErr, vErr),
    el("p", { class: "small" }, parts.join("・")),
    el("p", { class: "tiny" }, "這些只是背景參考，不改變每月投入與配置紀律。"));
}

// 每天收盤後更新的行情檔：用日期判斷沿用（台股、美股各照自己的交易日）；其他照 meta 記的狀態
const dailyMarket = (k) => (/^(us|macro)\//.test(k) && !/^macro\/(DXY|GOLD|WTI|KOSPI)$/.test(k) ? "us"
  : /^(tw\/(?!quotes|nav)|tw_watch\/|index\/|fx\/usdtwd_mid)/.test(k) ? "tw" : null);

// 資料狀態面板用中文名稱；對照不到的才顯示原本的檔案代號
const DATASET = {
  "tw/quotes": "台股報價", "tw/nav": "ETF 淨值", "intraday/tw": "台股盤中價", "tv/snapshot": "TradingView 快照",
  "fx/usdtwd_mid": "美元兌台幣（中間價）", "fx/usdtwd_bot_sell": "美元兌台幣（臺銀賣出價）",
  "macro/SPX": "S&P 500", "macro/IXIC": "那斯達克指數", "macro/SOX": "費城半導體指數", "macro/VIX": "VIX 指數", "macro/TNX": "美國 10 年期公債殖利率",
  "macro/DXY": "美元指數", "macro/GOLD": "黃金", "macro/WTI": "西德州原油", "macro/TSM": "台積電 ADR", "macro/KOSPI": "韓國綜合指數",
  "sentiment/cnn_fear_greed": "CNN 恐懼貪婪", "sentiment/taifex_vix": "台指 VIX",
  "calendar/tw_holidays": "台股休市日曆", "calendar/fomc": "聯準會會議日期", "valuation/earnings": "美股財報日期",
  "index/TAIEX": "加權指數", "index/TAIEX_TR": "加權報酬指數", "dividends/tw_etf": "台股 ETF 配息", "dividends/us": "美股配息",
  "chips/tw_market_insti": "台股三大法人（大盤）", "chips/tw_margin": "台股融資融券（大盤）", "chips/tw_insti": "個股三大法人",
  "chips/tw_stock_margin": "個股融資融券", "chips/tw_holders": "集保股權分散", "fundamentals/tw_revenue": "台股月營收",
  "candidates/universe": "候選 ETF 名單", "candidates/closes": "候選 ETF 收盤",
  "news/headlines": "持股新聞標題", "news/fed": "聯準會新聞", "news/cna": "中央社新聞", "news/topics": "新聞話題統計", "news/nsf": "國安基金新聞稿",
  "longterm/tw_business_cycle": "景氣燈號", "longterm/buffett_indicator": "巴菲特指標",
};
const BY_GROUP = { us: (c) => `美股 ${c} 日線`, tw: (c) => `台股 ${c} 日線`, tw_watch: (c) => `台股 ${c} 日線`, valuation: (c) => `${c} 估值`, holdings: (c) => `${c} 持股名單` };
export function datasetName(key) {
  if (DATASET[key]) return DATASET[key];
  const [group, code] = key.split("/");
  return BY_GROUP[group] && code ? BY_GROUP[group](code) : key;
}

// 資料狀態（R14）：正常、休市正常、沿用、缺失、失敗、刻意停用分開（分類在 status.js，各卡片也就地標示）；
// 「重新讀取」只是重讀檔案，資料時間以各檔為準
export async function healthCard() {
  const [metaR, newsR, setR, S] = await Promise.allSettled([loadMeta(), loadNewsView(), loadSettings(), loadStatus()]).then((rs) => [...rs.slice(0, 3), rs[3].value]);
  const items = [];
  const li = (kind, name, val) => el("li", {}, el("span", { class: STATUS[kind].cls }, name), el("span", { class: "muted nums" }, val));
  if (metaR.status === "fulfilled") {
    const meta = metaR.value, ds = meta.datasets || {};
    const kinds = Object.fromEntries(Object.keys(ds).map((k) => [k, S.dataset(k, dailyMarket(k))]));
    const count = (kind) => Object.values(kinds).filter((x) => x === kind).length;
    const order = ["ok", "closed", "stale", "missing", "fail", "disabled"];
    items.push(li(worst(Object.values(kinds).filter((x) => x !== "disabled")), "行情資料",
      `${slashDates(meta.generated_at_taipei)} 抓取・${order.filter((k) => count(k)).map((k) => `${STATUS[k].label} ${count(k)}`).join("／")}`));
    const bad = Object.entries(kinds).filter(([, x]) => ["stale", "missing", "fail"].includes(x));
    if (bad.length) items.push(li(worst(bad.map(([, x]) => x)), "沿用、缺失或失敗",
      bad.map(([k, x]) => {
        const last = ds[k]?.last;
        // 休市日曆的「沿用」是只編到某一天，不是壞掉：把意思寫出來
        if (k === "calendar/tw_holidays" && x === "stale" && last) {
          return `台股休市日曆：沿用舊檔，日期只編到 ${shortDate(last)}，之後的休市日還沒更新${last >= taipeiToday() ? "（不影響今天）" : ""}`;
        }
        return `${datasetName(k)}（${STATUS[x].label}${last ? `，停在 ${shortDate(last)}` : ""}）`;
      }).join("；")));
    if (count("closed")) items.push(li("closed", "休市正常", `${count("closed")} 項停在最近交易日（${[!S.twOpenToday && `台股 ${shortDate(S.expect.tw)}`, S.closedUs && `美股 ${shortDate(S.expect.us)}`].filter(Boolean).join("、")}），這是正常的`));
    const off = Object.entries(ds).filter(([k]) => kinds[k] === "disabled");
    // 照計畫停用的跟沿用、失敗分開，原因與替代用 market-data meta 記的
    if (off.length) items.push(el("li", {}, el("details", { class: "more" }, el("summary", { class: "st-off" }, `刻意停用 ${off.length} 項（不影響其他資料）`),
      el("ul", { class: "small" }, off.map(([k, d]) => el("li", {}, `${datasetName(k)}：${slashDates(d.reason || "停用")}`))))));
  } else items.push(li("fail", "行情資料", metaR.reason.message));
  if (newsR.status === "fulfilled" && newsR.value.generatedAt) {
    const n = newsR.value, w = newsWhen(n), kind = newsKind(S, n);
    items.push(li(kind, "新聞晨報", `${w.name} ${w.at} 產生${n.label === "新聞" ? "" : `（${n.label}）`}`
      + (kind === "closed" ? "・晨報只在平日產生，今天休市是正常的" : kind === "stale" ? "・不是最新的" : "")));
  } else items.push(needKey(newsR.reason) ? li("disabled", "新聞晨報", NEED_KEY)
    : li(newsR.status === "fulfilled" ? "missing" : "fail", "新聞晨報", newsR.reason?.message || "沒有資料"));
  items.push(setR.status === "fulfilled" ? li("ok", "共用帳本", ledgerLive() ? "讀取成功（帳本連線，直接讀）" : "讀取成功（Google 試算表發布版，約 5 分鐘延遲）") : needKey(setR.reason) ? li("disabled", "共用帳本", NEED_KEY) : li("fail", "共用帳本", setR.reason.message));
  return el("details", { class: "card more" }, el("summary", {}, "資料狀態"), el("ul", { class: "health" }, items),
    el("p", { class: "tiny" }, "● 正常、休市正常（休市日用最近交易日收盤）　▲ 沿用舊資料或缺失　✕ 失敗　◌ 刻意停用（照計畫不再更新）。",
      `「應該已經有」的日期：台股 ${shortDate(S.expect.tw)}、美股 ${shortDate(S.expect.us)} 收盤（台北早上 9 點後算前一個交易日）。「重新讀取」只是重新讀取檔案，不會讓上游產生新資料。`));
}
