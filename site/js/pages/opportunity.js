// 機會頁（docs/INSIGHTS.md 5.2；第 3 段換成新版面）：擇時分析，只當參考，跟每月 80／20 定投的核心規則分開。
// 現在在哪（加權指數這一段回落到過哪些級距）→ 歷史上跌到同樣級距之後 → 三種做法並列 → 加碼試算 → 新標的候選（第二版，docs/OPPORTUNITY.md）。
// 使用者 2026-11-11 決定：不設預備金、不照級距加碼；這頁不建議金額、不寫建議選哪一種，只描述已經發生的事。
// 措辭只描述已發生的事（離高點多遠、到過哪個級距、歷史上之後怎樣），不寫成買進或賣出的訊號。
import { loadIndex, loadDaily, loadSettings, loadCalendar, loadCandidateUniverse, loadCandidateCloses, DataError } from "../data.js";
import { loadPortfolio } from "../portfolio.js";
import { loadStatus, statusLine, worst, datasetKind } from "../status.js";
import { nextDepositDate } from "../discipline.js";
import { DISCIPLINE as D, NAMES, IS_DEV_CAND } from "../config.js";
import { el, price, twd, int, pct, tone, shortDate, dateVs, taipeiToday, isNum, sfix, wordNum, zeroed, slashDates, shares } from "../fmt.js";
import { card, pageHeader, notice } from "../ui.js";
import { beginPage, segmented, lifetime, retireLife } from "../motion.js";
import { TIERS, EXPAND_FROM, HORIZONS, tierCrossings, tierReport, baseline, currentEpisode } from "../opportunity.js";
import { whatIf, WINDOW_DAYS, MIN_DAYS, MIN_DOWN_DAYS, SPLIT_LIMIT, TOP_N, alignCloses, evaluateCandidates, sortRows, rankDiversifiers, rankAggressive, verdict } from "../opportunity.js";
import { pillRow, fold, dlist, stockCard, sortTable, tableRegion, section, endPage, openOnWide } from "./v2_parts.js";

const TARGET_TEXT = `${Math.round(D.target[D.core] * 100)}／${Math.round(D.target[D.satellite] * 100)}`;

export function render(root, ctx = {}) {
  beginPage({ first: ctx.first, reload: ctx.reload });
  const view = new AbortController(), boxes = [], opts = { signal: view.signal };
  root.append(pageHeader("機會", `擇時分析，只當參考。研究與 10/29 的回測都顯示，擇時長期很難贏紀律定投；每月 ${TARGET_TEXT} 定投的核心規則不受這頁影響。這頁不建議金額，也不寫該選哪一種做法。`));
  root.append(el("a", { class: "back-link", href: "#/analysis" }, el("span", { "aria-hidden": "true" }, "← "), "回分析頁"));
  const base = loadBase();
  base.catch(() => {}); // 每個區塊各自顯示錯誤
  const grid = el("div", { class: "pg" });
  root.append(grid);
  const add = (cls, build, label, lines) => boxes.push(section(grid, build, { ...opts, cls, label, lines }));
  // 手機的順序：現在在哪 → 歷史 → 三種做法 → 加碼試算（最實用，提前）→ 候選（預設收合）
  add("c12", async () => whereCard(await base), "讀取現在在哪…", 6);
  add("c12", async () => historyCard(await base), "讀取歷史統計…", 8);
  add("c12", async () => approachesCard(await base, view.signal), "讀取三種做法…", 8);
  add("c12", () => whatIfCard(view.signal), "讀取加碼試算…", 4);
  add("c12", async () => candidatesCard(await base), "讀取新標的候選…", 8);
  return () => endPage(view, boxes);
}

// 加權指數 2003 年起的收盤 → 現在這一段、每個級距的歷史、對照基準
async function loadBase() {
  const ix = await loadIndex("TAIEX");
  const cross = tierCrossings(ix);
  return {
    ix,
    ep: currentEpisode(ix),
    reports: new Map(TIERS.map((t) => [t, tierReport(ix, cross.get(t))])),
    base: HORIZONS.map(([label, n]) => ({ label, s: baseline(ix, n) })),
    years: (Date.parse(ix.at(-1).date) - Date.parse(ix[0].date)) / (365.25 * 864e5),
  };
}

// ETF 自己離高點多遠（高點從上市起算）；讀不到是 null
const etfEpisode = (code) => loadDaily("tw", code)
  .then((bars) => currentEpisode(bars.map((x) => ({ date: x.time, value: x.close }))), () => null);

// ── 現在在哪 ───────────────────────────────────────────
async function whereCard({ ep }) {
  const [S, core, sat] = await Promise.all([loadStatus().catch(() => null), etfEpisode(D.core), etfEpisode(D.satellite)]);
  const near = (d) => dateVs(d, ep.last.date);
  const hits = ep.hits.filter((h) => h.hit);
  const lead = ep.top === 0
    ? `加權指數離高點 ${pct(ep.dd)}（${shortDate(ep.last.date)} 收盤），這一段還沒到任何級距（第一級是 −${TIERS[0]}%）。`
    : `這一段從 ${near(ep.peak.date)} 的高點 ${price(ep.peak.value)} 回落，${hits.map((h, i) => `${near(h.hit.date)} ${i ? "" : "收盤第一次"}跌到 −${h.tier}%`).join("、")}；`
      + `最深 ${pct(ep.lowDd)}（${near(ep.low.date)}），現在 ${pct(ep.dd)}（${shortDate(ep.last.date)} 收盤）。`;

  // 級距：到過的是實心圓點「●」、沒到的是虛線圓「◌」，文字寫清楚；沒有顏色語意，也不是買賣訊號
  const levels = pillRow(ep.hits.map((h) => (h.hit
    ? { kind: "info", text: `到過 −${h.tier}%（${near(h.hit.date)}${h.tier >= EXPAND_FROM ? "" : "，只提醒"}）` }
    : { kind: "gray", text: `還沒到 −${h.tier}%` })), "這一段到過的級距");

  const line = (label, e) => [label, el("strong", { class: zeroed(e.dd, 1) < 0 ? "down" : "" }, pct(e.dd)),
    `${shortDate(e.last.date)} 收盤 ${price(e.last.value)}；高點 ${dateVs(e.peak.date, e.last.date)} ${price(e.peak.value)}；這一段最低 ${dateVs(e.low.date, e.last.date)}（${pct(e.lowDd)}）`];
  const missing = [[D.core, core], [D.satellite, sat]].filter(([, e]) => !e).map(([c]) => c);

  const kind = S ? S.tw(ep.last.date) : null;
  const status = kind && statusLine([{ kind, what: "加權指數", when: `${shortDate(ep.last.date)} 收盤`,
    note: kind === "stale" ? `應該已經有 ${shortDate(S.expect.tw)} 的收盤，先用舊的` : kind === "closed" ? "今天台股休市，用最近交易日的收盤" : null }]);

  return card("現在在哪", status,
    el("p", { class: "where-lead" }, el("strong", {}, lead)),
    levels,
    dlist([line("加權指數", ep), core && line(`${D.core} ${NAMES[D.core] || ""}`, core), sat && line(`${D.satellite} ${NAMES[D.satellite] || ""}`, sat)]),
    missing.length > 0 && el("p", { class: "tiny" }, `讀不到：${missing.join("、")}。`),
    fold("口徑：級距怎麼算", el("p", { class: "tiny" }, `級距只看加權指數（2003 年起有資料）：從這一段的高點回落 ${TIERS.map((t) => `${t}%`).join("、")}，用收盤價，盤中不算；收盤創新高後才算下一段。`
      + `−${TIERS[0]}% 很常見，只當提醒；−${EXPAND_FROM}% 起才展開下面的三種做法。兩檔 ETF 上市時間短，只列現況，高點從上市起算。`)));
}

// ── 歷史上跌到這個級距之後：每個級距一張摘要卡（手機不橫捲），12 個月後放最前面，其餘收在「更多」；每一次的明細另外收合 ──
const tinyPair = (a, b) => [a, "，", b];
// 「再跌 x%」：跌幅顯示是 0 就寫沒有再跌
const fall = (x) => (zeroed(x, 1) === 0 ? `沒有再跌（${sfix(x, 1)}%）` : `再跌 ${Math.abs(x).toFixed(1)}%`);
const statRow = (label, s) => [label, s ? el("strong", { class: tone(s.median, 1) }, pct(s.median)) : "—",
  s ? tinyPair(`${s.n} 次裡 ${s.up} 次上漲`, `最差 ${pct(s.min)}`) : null];
const baseRow = (label, s) => [label, s ? el("strong", { class: tone(s.median, 1) }, pct(s.median)) : "—",
  s ? tinyPair(`${Math.round((s.up / s.n) * 100)}% 的日子上漲`, `最差 ${pct(s.min)}`) : null];

function historyCard({ ix, ep, reports, base, years }) {
  const wide = openOnWide();
  const tierCards = TIERS.map((t) => {
    const r = reports.get(t), n = r.rows.length;
    const facts = [...r.stats.map((x, i) => [i, x]).reverse()].slice(0, 1).map(([i, x]) => statRow(`${HORIZONS[i][0]}後`, x.s));
    const more = [...r.stats.slice(0, -1).map((x, i) => statRow(`${HORIZONS[i][0]}後`, x.s)),
      r.further
        ? ["觸發後還多跌", el("strong", { class: zeroed(r.further.median, 1) < 0 ? "down" : "" }, pct(r.further.median)), tinyPair(`最多 ${pct(r.further.min)}`, `已回到高點的 ${r.further.n} 次`)]
        : ["觸發後還多跌", "—"]];
    return stockCard({
      code: `−${t}%`, name: ep.top === t ? "這一段到過" : "", marker: false, level: 3,
      lead: [`${n} 次`, n > 0 && el("small", {}, `平均約 ${(years / n).toFixed(1)} 年一次`)],
      facts, more, moreLabel: "1、3、6 個月與觸發後還多跌", moreOpen: wide });
  });
  const baseCard = stockCard({
    code: "任一交易日買進", name: "對照", marker: false, level: 3, lead: "—",
    facts: [baseRow(`${HORIZONS.at(-1)[0]}後`, base.at(-1).s)],
    more: base.slice(0, -1).map((x) => baseRow(`${x.label}後`, x.s)), moreLabel: "1、3、6 個月", moreOpen: wide });

  // 每一次的清單（新的在前）；這一段到過的最深級距預設打開
  const lists = TIERS.map((t) => {
    const r = reports.get(t);
    if (!r.rows.length) return null;
    const fwd = (v) => el("td", { class: `r ${v == null ? "" : tone(v, 1)}` }, v == null ? "還沒滿" : pct(v));
    const table = el("table", { class: "nowrap" },
      el("caption", { class: "sr-only" }, `−${t}% 的每一次`),
      el("thead", {}, el("tr", {}, ["觸發日", "當天離高點", ...HORIZONS.map(([l]) => `${l}後`), "之後還多跌", "回到高點"].map((h, i) => el("th", { scope: "col", class: i ? "r" : "" }, h)))),
      el("tbody", {}, [...r.rows].reverse().map((x) => el("tr", {},
        el("td", {}, slashDates(x.date), x.peak.date === ep.peak.date && " ", x.peak.date === ep.peak.date && el("span", { class: "tag" }, "這一段")),
        el("td", { class: "r" }, pct(x.dd)),
        x.fwd.map(fwd),
        el("td", { class: "r" }, x.further.pct === 0 ? "沒有再跌" : pct(x.further.pct), !x.further.recovered && el("span", { class: "tiny" }, "（到目前）")),
        el("td", { class: "r" }, x.further.recovered ? slashDates(x.further.recovered) : "尚未回到")))));
    return el("details", { class: "more", open: ep.top === t },
      el("summary", {}, `−${t}% 的每一次（${r.rows.length} 次）`), tableRegion(table, `−${t}% 的每一次`));
  });

  return card("歷史上跌到這個級距之後",
    el("p", { class: "small" }, `加權指數 ${ix[0].date.slice(0, 4)} 年起，每一段回落第一次收盤跌到該級距的那天起算，之後的漲跌。粗體是中位數。`),
    el("div", { class: "scards four" }, [...tierCards, baseCard]), lists,
    fold("口徑：這些數字怎麼算", el("p", { class: "tiny" }, `1、3、6、12 個月用 ${HORIZONS.map(([, n]) => n).join("、")} 個交易日；時間還沒到的那幾次不算進統計。「觸發後還多跌」是觸發那天之後、回到這一段高點之前的最低收盤，比觸發那天再低多少；統計只算已經回到高點的那幾段。`
      + `加權指數是價格指數，不含股利。資料從 ${ix[0].date.slice(0, 4)} 年起（之前的高點不算在內），樣本很少；只列已經發生的事，不代表之後會一樣。`)));
}

// ── 三種做法並列：同一份 DOM。手機用切換鈕一次看一種（只有一個面板顯示），桌面三欄並列、切換鈕不顯示 ──
async function approachesCard({ ep, reports }, signal) {
  const [core, sat, settings] = await Promise.all([etfEpisode(D.core), etfEpisode(D.satellite), loadSettings().catch(() => null)]);
  const T = Math.max(ep.top, EXPAND_FROM);        // 還沒到 −20% 時，用 −20% 的歷史當例子
  const rep = reports.get(T);
  const s1 = rep.stats[0].s, s12 = rep.stats.at(-1).s, fu = rep.further;
  const reachedNow = ep.top >= EXPAND_FROM;
  const hitDate = ep.hits.find((h) => h.tier === T)?.hit?.date;
  const hist12 = s12 ? `歷史上跌到 −${T}% 之後 12 個月，${s12.n} 次裡 ${s12.up} 次上漲，中位數 ${pct(s12.median)}、最差 ${pct(s12.min)}` : `歷史上還沒有跌到 −${T}% 滿 12 個月的例子`;

  const panels = new Map();
  const block = (key, title, sub, rows) => {
    const node = el("article", { class: "ap", id: `ap-${key}` },
      el("h3", {}, title, el("small", {}, sub)),
      dlist(rows.filter(Boolean)));
    panels.set(key, node);
    return node;
  };
  const cal = await loadCalendar().catch(() => null); // 下次入金日遇假日順延要用
  const conservative = block("cons", "保守", "照規則不動", [
    ["做法", `每月 ${D.depositDay} 日（遇假日順延）照 ${TARGET_TEXT} 定投，不另外加碼。下次入金 ${shortDate(nextDepositDate(taipeiToday(), cal))}。`],
    ["根據", "定投在跌的月份，同樣的錢會買到比較多股。10/29 的回測裡，等回檔或等止跌才買的規則，報酬和定期定額差不多或更差（docs/BACKTEST.md）。"],
    ["好處", "不用判斷時點，也不用另外準備錢。"],
    ["代價", `如果之後反彈，沒有多買。${hist12}。`],
  ]);
  const neutral = block("neutral", "中性", `另外拿一筆錢照 ${TARGET_TEXT} 加碼`, [
    ["做法", `金額自己決定（這頁不設預備金、不建議金額），照 ${TARGET_TEXT} 買；記帳時會歸在「自主加碼」。下面可以試算。`],
    ["根據", (reachedNow && hitDate ? `這一段 ${dateVs(hitDate, ep.last.date)} 收盤跌到 −${T}%，現在離高點 ${pct(ep.dd)}。` : `這一段還沒跌到 −${T}%，以下用 −${T}% 的歷史當例子。`)
      + (s1 ? `歷史上之後 1 個月 ${s1.n} 次裡 ${s1.up} 次上漲（中位數 ${pct(s1.median)}）；` : "") + `${hist12}。`],
    ["好處", "比例照規則，不用改任何設定。"],
    ["代價", (fu ? `觸發後通常還會再跌：已經回到高點的 ${fu.n} 次裡，中位數${fall(fu.median)}、最多${fall(fu.min)}。` : "")
      + `錢要從別的地方來${settings && isNum(settings.pool) ? `：帳本可用資金目前 ${twd(settings.pool)}` : ""}。`],
  ]);
  const gap = core && sat ? sat.lowDd - core.lowDd : null;
  const aggressive = block("aggr", "積極", "加碼並調整衛星比例或加入新標的", [
    ["做法", `加碼之外，調整核心與衛星的比例，或加入新的標的。這是因應少見情況的做法，可以不照 ${TARGET_TEXT}。`],
    ["根據", core && sat
      ? `這一段最深：${D.satellite} ${pct(sat.lowDd)}、${D.core} ${pct(core.lowDd)}、加權 ${pct(ep.lowDd)}。衛星比核心${wordNum(gap, 1, "少跌", "多跌", "跌幅持平")} 個百分點。`
      : "讀不到兩檔 ETF 的日線，先不列。"],
    ["候選篩選", [candPointer(), `：分散型（跟現有兩檔連動低）、進攻型（這一段跌得深）各列前 ${TOP_N} 名，每一檔寫理由與代價，不寫買哪一檔。`]],
    ["要想清楚", "新標的如果和現有兩檔連動高，等於加碼同一個風險；改比例等於改核心規則，要另外決定。"],
  ]);

  // 切換鈕（只在手機顯示）：一次顯示一個面板。預設選保守（照規則不動）
  const wrap = el("div", { class: "approach" });
  const show = (key) => {
    for (const [k, node] of panels) node.classList.toggle("on", k === key);
  };
  const seg = segmented([["cons", "保守"], ["neutral", "中性"], ["aggr", "積極"]], "cons", show, "三種做法，一次看一種", { signal });
  seg.classList.add("ap-seg");
  show("cons");
  wrap.append(seg, el("div", { class: "ap-grid" }, conservative, neutral, aggressive));

  const body = [wrap, el("p", { class: "tiny" }, "三種做法只列做法、根據、好處、代價，不寫建議選哪一種；決定之後照常到記帳頁記錄。歷史數字來自上面的表，樣本很少。")];
  if (reachedNow) return card("三種做法（並列）", body);
  return card("三種做法（並列）",
    notice("info", ep.top === 0 ? `目前還沒到 −${TIERS[0]}%（離高點 ${pct(ep.dd)}）。` : `這一段只到 −${TIERS[0]}%：很常見，這裡只提醒，不展開。`),
    el("details", { class: "more" }, el("summary", {}, `先看三種做法（用 −${T}% 的歷史當例子）`), body));
}

// ── 新標的候選（第二版，docs/OPPORTUNITY.md 第 4、5 節）─────────────────────
// 照固定條件排名：分散型（跟現有組合連動低）、進攻型（這一段跌得深）。每一檔只寫數字、理由與代價，不寫「買哪一檔」。
// 名單與日線來自 market-data 的 data/candidates/；還沒有時這張卡顯示「候選資料還沒有」，其他區塊照常。
const CAND_ID = "cand-card";
const CAT = { tw: "台股", overseas: "海外", ref: "對照" };

// 「積極」那一欄指到這張卡：頁面用 hash 路由，所以用捲動，不改網址；焦點也跟著過去（鍵盤與讀屏使用者才會到那裡）
const candPointer = () => el("a", {
  href: "#/opportunity",
  onclick: (e) => {
    e.preventDefault();
    const target = document.getElementById(CAND_ID);
    if (!target) return;
    target.scrollIntoView({ block: "start" });
    target.focus({ preventScroll: true });
  },
}, "往下看「新標的候選」那張卡");

const c2 = (v) => {
  const s = Math.abs(v).toFixed(2);
  return (v < 0 && s !== "0.00" ? "−" : "") + s;
};
const valueText = (v) => (isNum(v) ? `${v >= 1e10 ? int(v / 1e8) : (v / 1e8).toFixed(1)} 億` : "—");
const strongPct = (v) => el("strong", { class: tone(v, 1) }, pct(v));

async function candidatesCard({ ep }) {
  const title = "新標的候選（照條件排名，不是建議）";
  // 錨點：卡片本身可以收焦點（tabindex=-1），「往下看」連過來時鍵盤焦點跟著到這裡
  const withId = (node) => {
    node.id = CAND_ID;
    node.tabIndex = -1;
    return node;
  };
  const [uni, clo] = await Promise.allSettled([loadCandidateUniverse(), loadCandidateCloses()]);
  if (uni.status === "rejected" || clo.status === "rejected") {
    const why = [uni, clo].filter((r) => r.status === "rejected")
      .map((r) => (r.reason instanceof DataError ? `${r.reason.source}：${r.reason.message}` : String(r.reason?.message || r.reason)));
    return withId(card(title, notice("info", "候選資料還沒有。"),
      el("p", { class: "tiny" }, `候選名單與日線由 market-data 每月整理一次，有資料之後這裡才會排名；其他區塊不受影響。（${why.join("；")}）`)));
  }
  const [coreBars, satBars, S] = await Promise.all([
    loadDaily("tw", D.core).catch(() => null), loadDaily("tw", D.satellite).catch(() => null), loadStatus().catch(() => null)]);
  if (!coreBars || !satBars) return withId(card(title, notice("warn", `讀不到 ${D.core}、${D.satellite} 的日線，沒辦法算和現有組合的連動。`)));

  const u = uni.value, c = clo.value, w = D.target[D.core];
  const ev = evaluateCandidates({
    dates: c.dates, closes: c.close, items: u.items,
    core: { code: D.core, name: NAMES[D.core] || D.core, closes: alignCloses(c.dates, coreBars) },
    sat: { code: D.satellite, name: NAMES[D.satellite] || D.satellite, closes: alignCloses(c.dates, satBars) },
    target: w, peakDate: ep.peak.date,
  });
  const wText = `${Math.round(w * 100)}％ ${D.core}＋${Math.round((1 - w) * 100)}％ ${D.satellite}`;

  // 資料狀態（R14）：收盤合併檔的最後一天，加上 meta 記的抓取狀態（meta 沒有這一項就只看日期）
  const meta = S?.meta?.datasets?.["candidates/closes"];
  const kind = S ? worst([S.tw(ev.lastDate), meta ? datasetKind(S.meta, "candidates/closes") : null]) : null;
  const status = kind && statusLine([{ kind, what: "候選 ETF 收盤", when: `${shortDate(ev.lastDate)} 收盤`,
    note: kind === "stale" ? `應該已經有 ${shortDate(S.expect.tw)} 的收盤，先用舊的` : kind === "closed" ? "今天台股休市，用最近交易日的收盤" : null }]);
  const behind = ev.rows.filter((r) => r.lastDate !== ev.lastDate);

  const intro = [
    IS_DEV_CAND && notice("warn", "本機預覽（網址有 ?devcand）：候選資料讀自 site/dev-data/candidates/，不是線上的 market-data。"),
    el("p", { class: "small" }, `名單：${u.rule}。排名日 ${slashDates(u.ranked_on)}，用近 ${u.window_days} 個交易日的日均成交金額排；名單 ${u.items.length} 檔`
      + `${ev.skipped.length ? `，其中 ${ev.skipped.join("、")} 是現有持股，不參加排名` : ""}${ev.missing.length ? `；${ev.missing.join("、")} 在收盤檔裡沒有欄位，先不列` : ""}。`),
    el("p", { class: "small" }, `連動、漲跌、波動用最近 ${WINDOW_DAYS} 個交易日裡，現有組合（${wText}）有報酬的日子：共 ${ev.window.n} 天（${slashDates(ev.window.from)}～${slashDates(ev.window.to)}）`
      + `${ev.window.n < WINDOW_DAYS ? `，組合的資料還不到 ${WINDOW_DAYS} 天` : ""}；每一檔實際用到的天數寫在數字後面。`),
    el("p", { class: "small" }, `收盤資料到 ${slashDates(ev.lastDate)}`
      + `${behind.length ? `（${behind.map((r) => r.code).join("、")} 那天還沒有收盤，用它們自己最後一個有收盤的日子，日期寫在代號下面）` : ""}。`
      + `這一段＝加權指數 ${dateVs(ep.peak.date, ev.lastDate)} 的高點起，到 ${slashDates(ev.lastDate)} 共 ${ev.episode.days} 個交易日。`),
  ];

  // 兩個前 5 名清單：每檔一張摘要卡（四個數字＋一句理由與代價）
  const corrRow = (k, v, enough, n) => [k, el("strong", {}, v != null ? c2(v) : enough ? "—" : "資料不足"), `${n} 天`];
  const divNums = (r) => [
    corrRow("整體連動", r.corr, r.corrEnough, r.n),
    corrRow("下跌日連動", r.downCorr, r.downEnough, r.nDown),
    ["組合下跌日，該檔平均", r.downAvg == null ? "—" : strongPct(r.downAvg), r.downAvg == null ? null : `組合 ${pct(r.downAvgP)}`],
    ["這一段跌幅", strongPct(r.episodeDd), `現在離高點 ${pct(r.nowDd)}`],
  ];
  const aggNums = (r) => [
    ["這一段最深", strongPct(r.episodeDd)],
    ["現在離高點", strongPct(r.nowDd)],
    ["從最低點反彈", strongPct(r.rebound)],
    corrRow("整體連動", r.corr, r.corrEnough, r.n),
  ];
  const item = (r, i, k) => stockCard({
    code: r.code, name: r.name, rank: i + 1, marker: false, level: 4,
    lead: el("span", { class: "tag" }, CAT[r.category]),
    facts: k === "aggressive" ? aggNums(r) : divNums(r),
    note: el("div", {}, el("p", { class: "small" }, `${verdict(r, k).join("。")}。`),
      el("p", { class: "tiny" }, `${shortDate(r.lastDate)} 收盤 ${price(r.lastClose)}；日均成交金額 ${valueText(r.avgValue)}`)) });

  const divRows = rankDiversifiers(ev.rows).filter((r) => r.corr != null).slice(0, TOP_N);
  const aggRows = ev.episode.ok ? rankAggressive(ev.rows).filter((r) => r.episodeDd != null).slice(0, TOP_N) : [];
  const short = ev.rows.filter((r) => r.corr == null).length;
  const wide = openOnWide();
  const list = (title, sub, body) => el("details", { class: "cand-list", open: wide },
    el("summary", {}, el("h3", {}, title, el("small", {}, sub))), el("div", { class: "scards one" }, body));
  const lists = el("div", { class: "cand-lists" },
    list("分散型", `和現有組合的整體連動由低到高，前 ${TOP_N} 名`, [
      divRows.length ? divRows.map((r, i) => item(r, i, "diversify")) : el("p", { class: "tiny" }, `目前沒有一檔的連動資料夠長（整體連動至少 ${MIN_DAYS} 天）。`),
      short > 0 && el("p", { class: "tiny" }, `另有 ${short} 檔資料不足，排在下面的表格最後。`)]),
    list("進攻型", `這一段自高點的跌幅由深到淺，前 ${TOP_N} 名`,
      ev.episode.ok
        ? aggRows.map((r, i) => item(r, i, "aggressive"))
        : notice("info", `這一段只有 ${ev.episode.days} 個交易日（加權指數 ${dateVs(ep.peak.date, ev.lastDate)} 才創高，還沒有回落），進攻型先不排名。`)));

  return withId(card(title, status, ...intro, lists,
    el("details", { class: "more" },
      el("summary", {}, `看全部（${ev.rows.length} 檔，加上 3 列對照；點欄位標題排序）`),
      candTable(ev, wText)),
    fold("口徑與資料來源", [
      el("p", { class: "tiny" }, `價格沒有還原配息：高股息 ETF 除息時價格會掉，跌幅與漲跌會被放大。分割由網站濾掉：單日漲跌超過 ${SPLIT_LIMIT * 100}% 視為分割或資料異常，那一天不算。`
        + (ev.filtered.length ? `目前被濾掉的有 ${ev.filtered.map((f) => `${f.code} ${slashDates(f.date)}（${pct(f.r)}）`).join("、")}。` : "目前沒有被濾掉的日子。")
        + "停牌或空白（上市前、當天還沒有收盤）前後的漲跌也不算。"),
      el("p", { class: "tiny" }, `連動是日資料的皮爾森相關係數（−1～1，1 是每天同方向同幅度）；整體連動至少 ${MIN_DAYS} 天、下跌日連動（只看現有組合下跌的日子）至少 ${MIN_DOWN_DAYS} 天，不足寫「資料不足」。`
        + `「期間漲跌」「年化波動」的期間，就是算連動用的同一段交易日：目前從 ${D.core} 上市後第一個有報酬的日子（${slashDates(ev.window.from)}）起、共 ${ev.window.n} 天，滿 ${WINDOW_DAYS} 個交易日後就是近 1 年。「這一段跌幅」是這一段裡最高到其後最低的最大跌幅（還原後的價格），「現在離高點」是離這一段裡的最高。`
        + `日均成交金額是排名日往前 ${u.window_days} 個交易日的平均。`),
      el("p", { class: "tiny" }, `對照列（現有組合、${D.core}、${D.satellite}）不參加排名，放在表格最上面；現有組合的日報酬＝${wText}。`
        + `資料來源：${u.source}。其中 FinMind 的條款只寫「教育、非商業用途」。名單 ${slashDates(u.generated_at_taipei)} 產生，每月重排。`)])));
}

// 全部候選的表格：欄位標題可以點來排序（再點一次反向）；空值一律排最後；三列對照固定在最上面
function candTable(ev, wText) {
  const noLink = (r) => r.code === "portfolio";   // 現有組合對自己的連動是 1，不列
  const corrCell = (v, enough, n) => (v != null ? [el("strong", {}, c2(v)), el("div", { class: "tiny" }, `${n} 天`)]
    : enough ? "—" : ["資料不足", el("div", { class: "tiny" }, `${n} 天`)]);
  const pctCell = (v, d = 1) => (v == null ? "—" : el("strong", { class: tone(v, d) }, pct(v, d)));
  // dir：第一次點這一欄時的方向（1 由小到大、−1 由大到小）
  const cols = [
    { key: "code", label: "代號與名稱", left: true, dir: 1, get: (r) => r.code,
      cell: (r) => (r.code === "portfolio"
        ? [el("strong", {}, r.name), el("div", { class: "tiny" }, wText)]
        : [el("strong", {}, r.code), " ", r.name, el("div", { class: "tiny" }, r.lastDate ? `${shortDate(r.lastDate)} 收盤 ${price(r.lastClose)}` : "沒有收盤")]) },
    { key: "category", label: "類別", left: true, dir: 1, get: (r) => CAT[r.category] ?? null, cell: (r) => CAT[r.category] }, // 照畫面上的文字排
    { key: "corr", label: "整體連動", dir: 1, get: (r) => r.corr, cell: (r) => (noLink(r) ? "—" : corrCell(r.corr, r.corrEnough, r.n)) },
    { key: "downCorr", label: "下跌日連動", dir: 1, get: (r) => r.downCorr, cell: (r) => (noLink(r) ? "—" : corrCell(r.downCorr, r.downEnough, r.nDown)) },
    { key: "downAvg", label: "組合下跌日的平均漲跌", dir: -1, get: (r) => r.downAvg,
      cell: (r) => (r.downAvg == null ? "—" : [pctCell(r.downAvg), el("div", { class: "tiny" }, noLink(r) ? `${r.nDown} 天` : `組合 ${pct(r.downAvgP)}，${r.nDown} 天`)]) },
    { key: "episodeDd", label: "這一段跌幅", dir: 1, get: (r) => r.episodeDd, cell: (r) => pctCell(r.episodeDd) },
    { key: "nowDd", label: "現在離高點", dir: 1, get: (r) => r.nowDd, cell: (r) => pctCell(r.nowDd) },
    { key: "ret", label: "期間漲跌", dir: -1, get: (r) => r.ret, cell: (r) => pctCell(r.ret) },
    { key: "vol", label: "年化波動", dir: 1, get: (r) => r.vol, cell: (r) => (r.vol == null ? "—" : pct(r.vol, 1, false)) },
    { key: "avgValue", label: "日均成交金額", dir: -1, get: (r) => r.avgValue, cell: (r) => valueText(r.avgValue) },
  ];
  return sortTable({ label: "全部候選", cols, rows: ev.rows, pinned: ev.refs, sort: { key: "corr", dir: 1 }, sorter: sortRows });
}

// ── 加碼試算（中性：照目標比例）──────────────────────────
// 提前（手機最實用）。輸入時結果即時更新；讀屏朗讀等停手 0.7 秒才報一次，不會每打一個字念一遍
async function whatIfCard(signal) {
  const title = `加碼試算（照 ${TARGET_TEXT}）`;
  const pf = await loadPortfolio();
  const pos = (code) => pf.positions.find((p) => p.code === code && !p.error);
  const core = pos(D.core), sat = pos(D.satellite);
  if (!core || !sat || !isNum(core.mvTwd) || !isNum(sat.mvTwd)) {
    return card(title, notice("warn", `讀不到 ${D.core}、${D.satellite} 的持倉或價格，先不能試算。`));
  }
  const total = core.mvTwd + sat.mvTwd;
  const ratio = (c) => `${c.toFixed(1)}：${(100 - c).toFixed(1)}`;
  const pts = (v) => sfix(v, 2);
  const asOf = (p) => p.asOf || shortDate(p.priceDate);

  const out = el("div", { class: "whatif-out" });
  const say = el("p", { class: "sr-only", role: "status", "aria-live": "polite" });
  const input = el("input", { type: "number", inputmode: "numeric", min: 1, step: 1, placeholder: "例如 3,000", "aria-describedby": "whatif-note" });
  const life = lifetime(signal);
  let timer = 0;
  const announce = (text) => {
    clearTimeout(timer);
    say.textContent = ""; // 先清空：算出來的句子跟上次一樣也要念
    timer = setTimeout(() => say.replaceChildren(text), 700);
  };
  life.signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
  const update = () => {
    if (input.value === "") {
      out.replaceChildren(el("p", { class: "tiny" }, "輸入金額後，這裡會算兩檔各買多少、買完的比例。"));
      announce("");
      return;
    }
    const amount = Number(input.value);
    if (!(amount > 0) || amount > 1e9) {
      const bad = amount > 1e9 ? "金額很大，請確認單位是新台幣元。" : "金額要大於 0。";
      out.replaceChildren(notice("warn", bad));
      announce(bad);
      return;
    }
    const w = whatIf({ coreMv: core.mvTwd, satMv: sat.mvTwd, amount, target: D.target[D.core], corePrice: core.price, satPrice: sat.price });
    // 分完之後買不到 1 股的那一檔要講出來，不然只看到「約 0 股」
    const none = [[D.core, w.sharesCore, core], [D.satellite, w.sharesSat, sat]].filter(([, n]) => n < 1);
    const unable = none.length === 2 ? `照 ${TARGET_TEXT} 分完，兩檔都買不到 1 股（1 股約 ${none.map(([c, , p]) => `${c} NT$${price(p.price)}`).join("、")}）。`
      : none.length ? `照 ${TARGET_TEXT} 分完，${none[0][0]} 買不到 1 股（1 股約 NT$${price(none[0][2].price)}）。` : "";
    out.replaceChildren(...[dlist([
      [`${D.core} ${NAMES[D.core] || ""}`, twd(w.addCore), `約 ${shares(w.sharesCore)} 股（照 ${asOf(core)} ${price(core.price)} 元估）`],
      [`${D.satellite} ${NAMES[D.satellite] || ""}`, twd(w.addSat), `約 ${shares(w.sharesSat)} 股（照 ${asOf(sat)} ${price(sat.price)} 元估）`],
      [`買完的比例（${D.core}：${D.satellite}）`, ratio(w.after.core),
        `現在 ${ratio(w.before.core)}，目標 ${TARGET_TEXT.replace("／", "：")}；偏離 ${pts(w.before.dev)} → ${pts(w.after.dev)} 個百分點`],
      ["台股部位變大", pct(w.growth), `現在兩檔合計 ${twd(total)}，買完 ${twd(total + amount)}`]]), unable && notice("info", unable)].filter(Boolean));
    announce(`${D.core} 買 ${twd(w.addCore)}，${D.satellite} 買 ${twd(w.addSat)}，買完的比例 ${ratio(w.after.core)}。${unable}`);
  };
  input.addEventListener("input", update);
  update();

  const c = card(title,
    el("label", { class: "field", style: { maxWidth: "260px" } }, el("span", {}, "另外投入的金額（台幣）"), input),
    out, say,
    el("p", { class: "tiny", id: "whatif-note" }, `只是算術：把你輸入的金額照 ${TARGET_TEXT} 分，不是建議金額，也不會寫進帳本。股數用上面標的價格估（零股、無條件捨去），實際成交價與手續費會不同。`
      + `偏離超過 ±${D.bandPts} 個百分點時，規則是在 4、10 月檢查用新資金補偏低的一檔；這裡一律照 ${TARGET_TEXT} 分。`));
  c._dispose = () => retireLife(life);
  return c;
}
