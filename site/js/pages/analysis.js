// 分析頁（docs/INSIGHTS.md 5.1，第 2 批；第 3 段換成新版面）：風險燈號摘要列 → 風險燈號 → 持股體檢 → 機會入口 → 台積電。
// 數字都從 market-data（公開資料）、帳本與私人持股在瀏覽器計算，只描述已發生的事；燈號是「該檢討了」的提醒，不是買賣訊號。
// 算法與口徑沿用：台積電卡的純函式在 js/tsmc.js，持股體檢與燈號在 js/checkup.js，這裡只管版面。
import { loadDaily, loadStockInsti, loadStockMargin, loadHolders, loadRevenue, loadFx, loadHeadlines, loadIndex } from "../data.js";
import { fugleQuote, fugleUsable, fugleClosed, FUGLE_NOTE } from "../fugle.js";
import { fromPeak } from "../market.js";
import { bias } from "../ta.js";
import { loadCheckup, loadRisks, riskList, LIGHT_NOTE } from "../checkup.js";
import { sortItems, timeOf, ago } from "../headlines.js";
import { currentEpisode, TIERS } from "../opportunity.js";
import { NAMES } from "../config.js";
import { el, price, int, pct, shortDate, dateVs, extLink, tone, signMark, zeroed } from "../fmt.js";
import { card, pageHeader, notice } from "../ui.js";
import { loadStatus, statusLine } from "../status.js";
import { beginPage } from "../motion.js";
import { foreignStreak, sumLast, adrPremium, holderStats } from "../tsmc.js";
import { pillRow, fold, dlist, explainToggle, stockCard, section, endPage } from "./v2_parts.js";

export function render(root, ctx = {}) {
  beginPage({ first: ctx.first, reload: ctx.reload });
  const view = new AbortController(), boxes = [], opts = { signal: view.signal };
  root.append(pageHeader("分析", "台積電、風險燈號、持股體檢。數字從公開資料與你的帳本計算，只描述已發生的事；燈號是「該檢討了」的提醒，不是買賣訊號。"));
  const ck = loadCheckup();
  const risks = ck.then((c) => loadRisks(c));
  ck.catch(() => {}); // 每個區塊各自顯示錯誤
  risks.catch(() => {});
  boxes.push(section(root, async () => pillRow(riskPills(await risks), "風險燈號摘要"), { ...opts, lines: 0, label: "讀取風險燈號…", cls: "sec-bare" }));
  const grid = el("div", { class: "pg" });
  root.append(grid);
  const add = (cls, build, label, lines) => boxes.push(section(grid, build, { ...opts, cls, label, lines }));
  add("c4", async () => card("風險燈號", riskList(await risks), el("p", { class: "tiny" }, LIGHT_NOTE)), "讀取風險燈號…", 5);
  add("c8", async () => healthCard(await ck, await loadStatus()), "讀取持股體檢…", 6);
  add("c4", oppEntry, "讀取機會分析…", 3);
  add("c8", tsmcCard, "讀取台積電…", 8);
  return () => endPage(view, boxes);
}

// ── 風險燈號摘要列：一行講完「幾項觸發、幾項資料不足」。R10：綠燈只代表評估過、沒觸發，不寫成「安全」「正常」 ──
export function riskPills(risks) {
  const n = (l) => risks.filter((r) => r.light === l).length;
  const red = n("red"), yellow = n("yellow"), hit = red + yellow;
  const judged = risks.length - n("gray"); // 評估過的項數：資料不足的不算；一項都沒評估到就不出綠膠囊
  return [
    hit > 0
      ? { kind: red ? "crit" : "stale", text: `風險燈號：${hit} 項觸發（${[red && `紅燈 ${red}`, yellow && `黃燈 ${yellow}`].filter(Boolean).join("、")}）` }
      : judged > 0 && { kind: "ok", text: `風險燈號：沒有條件觸發（評估 ${judged} 項）` },
    n("partial") > 0 && { kind: "partial", text: `${n("partial")} 項只評估了部分條件` },
    n("gray") > 0 && { kind: "gray", text: `${n("gray")} 項資料不足或讀不到` },
    n("info") > 0 && { kind: "info", text: `${n("info")} 項提醒` },
  ];
}

// R14：持股體檢每檔算到哪一天；不是正常（沿用、讀不到）時標出來
function checkupStatus(list, S) {
  const ok = list.filter((c) => !c.error);
  const kinds = ok.map((c) => (c.market === "us" ? S.us(c.today) : S.tw(c.today)));
  const items = [];
  const stale = ok.filter((_, i) => kinds[i] === "stale");
  if (stale.length) items.push({ kind: "stale", what: "日線", when: stale.map((c) => `${c.code} ${shortDate(c.today)}`).join("、"), note: "沒有更新到應有的日期，報酬算到這一天" });
  const bad = list.filter((c) => c.error);
  if (bad.length) items.push({ kind: "fail", what: "讀不到", when: bad.map((c) => c.code).join("、") });
  const closed = ok.filter((_, i) => kinds[i] === "closed");
  if (closed.length && !stale.length) items.push({ kind: "closed", what: "日線", when: `算到 ${[...new Set(closed.map((c) => shortDate(c.today)))].join("、")}`, note: "休市日用最近交易日的收盤" });
  return statusLine(items);
}

// ── 持股體檢：每檔一張摘要卡（手機不橫捲）；格式與 checkup.js 的 checkupTable 一致（tests/web/stage3.html 逐一比對數字） ──
const pp = (x) => `${x >= 0 ? "+" : "−"}${Math.abs(x).toFixed(1)}`;
const fullDate = (d) => d.replaceAll("-", "/");
const underText = (c) => (c.under != null ? `${Math.round(c.under * 100)}%${c.underDays < 240 ? `（${c.underDays} 天）` : ""}`
  : c.n < 200 ? `上市才 ${c.n} 個交易日` : `資料不足（${c.underDays} 天）`);
const LIGHT_WORD = { green: "綠燈", yellow: "黃燈", red: "紅燈", partial: "半綠", gray: "資料不足" };
// R10：「綠燈」兩個字容易讀成「沒問題」，讀屏與滑鼠停留時把意思說完整（跟舊版燈號的讀屏名稱相同）
const GREEN_MEANS = "綠燈：評估過、沒觸發";
const lightWord = (light) => el("span", { class: `lt-word lt-word-${light}`, ...(light === "green" && { role: "img", "aria-label": GREEN_MEANS, title: GREEN_MEANS }) }, LIGHT_WORD[light] || light);

export function checkCard(c) {
  const name = NAMES[c.code] || "";
  if (c.error) return stockCard({ code: c.code, name, lead: lightWord("gray"), facts: [["狀態", `讀不到（${c.error}）`]] });
  const facts = c.benches.map((b) => (b.error
    ? [`對 ${b.label}`, `讀不到（${b.error}）`]
    : [`對 ${b.label}`, [`${pp(b.mine)}% 對 ${pp(b.bench)}%，差 `, el("span", { class: b.mine - b.bench < 0 ? "down" : "up" }, pp(b.mine - b.bench))], `${fullDate(b.start)} 起`]));
  facts.push(["離高點", `−${Math.abs(c.dd).toFixed(1)}%`], ["200 日線下", underText(c)]);
  return stockCard({ code: c.code, name, lead: lightWord(c.light), facts });
}

function healthCard(list, S) {
  return card("持股體檢", checkupStatus(list, S), el("div", { class: "scards" }, list.map(checkCard)),
    fold("口徑：報酬怎麼算、燈號規則", el("p", { class: "tiny" }, "報酬：台股 ETF 含息（除息日把現金股利加回），美股只有價格；加權報酬指數含息，標普 500 是價格指數。期間是近 1 年，資料不夠就從兩邊都有資料的第一天起。",
      "燈號：落後第一個基準超過 10 個百分點、近 1 年六成以上交易日在 200 日均線下，各算一項；一項黃燈、兩項紅燈；只評估到一項（例如還沒有 200 日均線）是半綠，不是完整綠燈。離高點的回落幅度只列出來，不在燈號條件裡。200 日均線要上市滿 200 個交易日才有（不夠就寫上市幾個交易日）；算得出來但不到一年的，括號寫實際算了幾天。")));
}

// ── 機會入口：離高點多遠、這一段到過哪個級距，連到機會頁。只描述已發生的事，不是買賣訊號 ──
async function oppEntry() {
  const ep = currentEpisode(await loadIndex("TAIEX"));
  return card("機會分析",
    el("p", {}, "加權指數離高點 ", el("strong", { class: tone(ep.dd) }, pct(ep.dd)), `（${shortDate(ep.last.date)} 收盤）；這一段${ep.top === 0 ? `還沒有跌到 −${TIERS[0]}%` : `到過 −${ep.top}% 級距`}。`),
    el("a", { class: "go-card", href: "#/opportunity" }, "機會分析：大盤跌到 −10%／−20%／−30% 之後的歷史與三種做法（擇時，只當參考）→"),
    el("p", { class: "tiny" }, "只描述已經發生的事；這頁不建議金額，也不寫該選哪一種做法。"));
}

// ── 台積電 ──
const lots = (shares) => shares / 1000;
const sgn = (v, f = (x) => int(Math.round(x))) => `${signMark(v, 0)}${f(Math.abs(v))}`;
const sinceNote = (first) => `資料從 ${shortDate(first)} 起`;

async function tsmcCard() {
  const [barsR, instR, marR, holdR, revR, adrR, fxR, fqR, hR] = await Promise.allSettled([
    loadDaily("tw", "2330"), loadStockInsti("2330"), loadStockMargin("2330"), loadHolders("2330"), loadRevenue("2330"),
    loadDaily("macro", "TSM"), loadFx(), fugleQuote("2330"), loadHeadlines()]);
  const S = await loadStatus();
  const title = "台積電（2330）";
  if (barsR.status !== "fulfilled") return card(title, notice("warn", `讀不到台積電日線（${barsR.reason?.message || "未知原因"}）`));
  const failed = [];

  // 股價：market-data 日線，加上比它新的富果報價
  let bars = barsR.value, qNote = null;
  const q = fqR.status === "fulfilled" ? fqR.value : null;
  if (fugleUsable(q, bars.at(-1).time) && q.date > bars.at(-1).time) {
    bars = [...bars, { time: q.date, open: q.open, high: q.high, low: q.low, close: q.price }];
    qNote = fugleClosed(q) ? "收盤（富果）" : "盤中（富果）";
  }
  const last = bars.at(-1), prev = bars.at(-2);
  const chg = (last.close / prev.close - 1) * 100;
  const pk = fromPeak(bars.slice(-250).map((b) => ({ date: b.time, value: b.close }))); // 近一年（約 250 個交易日）
  const b20 = bias(bars, 20).get(last.time), b60 = bias(bars, 60).get(last.time);
  const rows = [["股價", [price(last.close), " ", el("span", { class: tone(zeroed(chg, 2)) }, `（${signMark(chg, 2)}${Math.abs(chg).toFixed(2)}%）`)],
    `${shortDate(last.time)} ${qNote || "收盤"}；近一年高點 ${dateVs(pk.peak.date, last.time)} ${price(pk.peak.value)}，離高點 ${pk.dd < 0 ? "−" : ""}${Math.abs(pk.dd).toFixed(1)}%`
    + (b20 != null ? `；比 MA20 ${b20 >= 0 ? "高" : "低"} ${Math.abs(b20).toFixed(1)}%、MA60 ${b60 >= 0 ? "高" : "低"} ${Math.abs(b60 ?? 0).toFixed(1)}%` : "")]];

  // ADR 溢價
  if (adrR.status === "fulfilled" && fxR.status === "fulfilled") {
    const a = adrPremium(adrR.value, fxR.value, barsR.value);
    if (a) {
      rows.push(["ADR 溢價", `${signMark(a.prem, 1)}${Math.abs(a.prem).toFixed(1)}%`,
        `TSM ${shortDate(a.adr.time)} 紐約收盤 ${a.adr.close.toFixed(2)} 美元 × ${a.fx.value.toFixed(2)} ÷ 5 ＝ ${price(a.converted)}，對台股 ${shortDate(a.tw.time)} 收盤 ${price(a.tw.close)}；紐約比台股晚 13 小時收盤，常常先反映隔夜消息`, tone(zeroed(a.prem, 1))]);
    }
  } else failed.push("ADR");

  // 三大法人（張）
  let who = [];
  if (instR.status === "fulfilled" && instR.value.length) {
    const xs = instR.value, l = xs.at(-1);
    const { sell, streak, capped } = foreignStreak(xs);
    who.push(`外資${sell ? "賣超" : "買超"}連 ${streak}${capped ? " 天以上" : " 天"}`);
    rows.push(["三大法人", `外資 ${sgn(lots(l.foreign))} 張`,
      `${shortDate(l.date)}：投信 ${sgn(lots(l.trust))}、自營商 ${sgn(lots(l.dealer))} 張。外資${sell ? "賣超" : "買超"}連 ${streak} 天${capped ? `（${sinceNote(xs[0].date)}，可能更久）` : ""}；`
      + `近 5 個交易日外資 ${sgn(lots(sumLast(xs, 5, "foreign")))}、投信 ${sgn(lots(sumLast(xs, 5, "trust")))} 張`
      + (xs.length >= 20 ? `；近 20 個交易日外資 ${sgn(lots(sumLast(xs, 20, "foreign")))} 張` : ""), tone(l.foreign)]);
  } else failed.push("三大法人");

  // 融資融券（張）
  if (marR.status === "fulfilled" && marR.value.length) {
    const m = marR.value, l = m.at(-1), p5 = m.at(-6);
    rows.push(["融資融券", `融資 ${int(l.margin)} 張`,
      `${shortDate(l.date)}；融券 ${int(l.short)} 張` + (p5 ? `；融資近 5 個交易日 ${sgn(l.margin - p5.margin)} 張` : "")]);
    if (p5) who.push(`融資 5 日 ${sgn(l.margin - p5.margin)} 張`);
  } else failed.push("融資融券");

  // 集保股權分散：千張大戶、50 張以下散戶
  if (holdR.status === "fulfilled" && holdR.value.length) {
    const { latest, now, before } = holderStats(holdR.value);
    const d = (a, b) => (b == null ? "" : `（比上週 ${signMark(a - b, 2)}${Math.abs(a - b).toFixed(2)} 個百分點）`);
    rows.push(["大戶與散戶", `千張大戶 ${now.big?.toFixed(2)}%`,
      `${shortDate(latest)} 集保：千張以上大戶 ${int(now.bigN)} 人持有 ${now.big?.toFixed(2)}%${d(now.big, before?.big)}；50 張以下散戶 ${int(now.smallN)} 人持有 ${now.small.toFixed(2)}%${d(now.small, before?.small)}`
      + (before ? "" : "。每週一份，從 2026-11 起累積，下週起才有變化")]);
    if (before) who.push(`千張大戶 ${signMark(now.big - before.big, 2)}${Math.abs(now.big - before.big).toFixed(2)} 個百分點`);
  } else failed.push("集保股權分散");

  // 月營收
  if (revR.status === "fulfilled" && revR.value.length) {
    const r = [...revR.value].sort((a, b) => a.month.localeCompare(b.month));
    const l = r.at(-1), p = r.at(-2);
    const ly = r.find((x) => x.month === `${Number(l.month.slice(0, 4)) - 1}${l.month.slice(4)}`);
    const yi = (v) => `${(v / 1e8).toLocaleString("zh-TW", { maximumFractionDigits: 0 })} 億`;
    const g = (a, b) => (b ? `${signMark((a / b - 1) * 100, 1)}${Math.abs((a / b - 1) * 100).toFixed(1)}%` : "—");
    rows.push(["月營收", `${l.month.replace("-", "/")} ${yi(l.revenue)}`, `比上月 ${g(l.revenue, p?.revenue)}、比去年同月 ${g(l.revenue, ly?.revenue)}（每月 10 日前公布上個月）`]);
  } else failed.push("月營收");

  // 最近兩天主要媒體（Tier 1～2）標題提到台積電的
  let news = null;
  if (hR.status === "fulfilled") {
    const now = Date.now();
    const items = sortItems(hR.value.items || []).filter((x) => x.tier <= 2 && /台積電|TSMC|Taiwan Semiconductor/i.test(x.title)
      && now - timeOf(x) < 48 * 3600e3).slice(0, 5);
    if (items.length) {
      news = el("details", { class: "more" }, el("summary", {}, `主要媒體最近 48 小時（${items.length} 則）`),
        el("ul", { class: "small news-links" }, items.map((x) => el("li", {}, extLink(x.url || x.link, x.title), el("span", { class: "tiny" }, `　${x.source}・${ago(timeOf(x), now)}`)))));
    }
  }

  // R14：股價日期與讀不到的項目，標在卡片上方
  const kind = S.tw(last.time);
  const status = statusLine([{ kind, what: "股價", when: `${shortDate(last.time)} ${qNote || "收盤"}`,
    note: kind === "stale" ? `應該已經有 ${shortDate(S.expect.tw)} 的收盤，先用舊的` : kind === "closed" ? "今天台股休市，用最近交易日的收盤" : null },
  failed.length > 0 && { kind: "fail", what: "讀不到", when: failed.join("、"), note: "這幾項先不顯示" }]);
  const c = card(title);
  // 原生的 append 會把 null／false 印成字，沒有的項目要先濾掉
  c.append(...[status,
    who.length > 0 && el("p", { class: "small" }, el("strong", {}, "誰在買賣："), who.join("；"), "。"),
    explainToggle(c, "各項說明"), dlist(rows), news,
    fold("資料來源與口徑", el("p", { class: "tiny" }, `資料：日線、三大法人、融資融券、月營收來自證交所與公開資訊觀測站（經 FinMind）；大戶與散戶來自集保結算所開放資料（金管會證期局，政府資料開放授權條款第 1 版）；ADR 來自 Yahoo、匯率是美元兌台幣市場中間價（Yahoo）。${qNote ? `${FUGLE_NOTE}。` : ""}只描述已發生的事，法人與大戶的「看法」讀不到，只看實際買賣與持股變化。`))].filter(Boolean));
  return c;
}
