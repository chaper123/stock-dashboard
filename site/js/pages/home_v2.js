// 首頁改版示意（docs/DESIGN.md 第 7 節）。只有 preview-home.html 載入；正式總覽仍是 pages/overview.js。
// 資料與口徑全部沿用現有模組（portfolio、discipline、perf、cash、assets、status、news，行事曆等直接用總覽頁的卡片函式），
// 這裡只換版型與呈現。保留的口徑：R01 晨報日期、R04 單一比例、R07 部分資產、R08 已投入部位、R09 含匯差分開寫、R10、R14 就地資料狀態。
// 網路來的文字（新聞、帳本）一律經 el() 以文字節點放進畫面，不解析 HTML。
import {
  loadSettings, loadTrades, loadDca, loadMeta, loadFx, loadDaily, loadIndex, clearCache, offlineSources, DataError,
} from "../data.js";
import { loadPortfolio, loadRealized, FX_KIND_LABEL } from "../portfolio.js";
import { loadPerformance, clearPerformance } from "../perf.js";
import { discipline, dcaFor } from "../discipline.js";
import { PERIODS, periodStart, periodPnl, dailyPnl, valuesAt, rebase } from "../assets.js";
import { loadAssetTrend } from "./assets_charts.js";
import { twCard, usMacroCard, calendarCard, dividendEventsCard, backgroundCard, healthCard } from "./overview.js";
import { loadNewsView, newsWhen, laterNsf } from "../news.js";
import { loadStatus, marketItem, statusLine, newsKind, datasetKind, worst } from "../status.js";
import { marketCard } from "../market.js";
import { riskCard, loadRisks, loadCheckup } from "../checkup.js";
import { clearFugle } from "../fugle.js";
import { clearPrivate } from "../private.js";
import { el, twd, usd, price, pct, shortDate, taipeiToday, daysBetween, tone, signed, isNum, taipeiTime, shares as fmtShares } from "../fmt.js";
import { errorBox, notice } from "../ui.js";
import { DISCIPLINE as D, NAMES, IS_DEV } from "../config.js";
import { number, roll, reveal, segmented, swap, playOnVisible, reduced, markReloaded } from "../motion.js";
import { lineChart, barChart, ring, gauge } from "./home_v2_charts.js";
import { initShell } from "./home_v2_shell.js";
import { noAction, actionable, tally } from "../todo.js";

const home = document.getElementById("home");
// 分類色的固定順序：顏色跟著標的走，不跟排名；其他標的用灰
const CAT = ["009816", "00981A", "VOO", "GOOGL"];
const catVar = (code) => (CAT.includes(code) ? `var(--c-${code})` : "var(--c-other)");
const sw = (code) => el("i", { class: "sw", style: { background: catVar(code) }, "aria-hidden": "true" });
const byCat = (a, b) => (CAT.includes(a.code) ? CAT.indexOf(a.code) : 99) - (CAT.includes(b.code) ? CAT.indexOf(b.code) : 99) || (b.mvTwd || 0) - (a.mvTwd || 0);
const pp = (x, d = 2) => `${x >= 0 ? "+" : "−"}${Math.abs(x).toFixed(d)}`;
const ymd = (d) => (d || "—").replaceAll("-", "/");
const uniq = (xs) => [...new Set(xs.filter(Boolean))];
// 圖的座標軸用短寫法
const axisTwd = (v) => (v === 0 ? "0" : `${v < 0 ? "−" : ""}${Math.abs(v) >= 10000 ? `${+(Math.abs(v) / 10000).toFixed(2)} 萬` : Math.abs(v).toLocaleString("zh-TW")}`);
const sTwd = (v) => signed(v, twd);

// ── 共用的跳數字寫法 ──
const money = (key, v, opts) => number(key, [v], ([x]) => twd(x), opts);
const delta = (key, v, opts) => number(key, [v], ([x]) => sTwd(x), { ...opts, className: tone(v) });
// 金額和百分比分兩行（金額大、百分比小），整格的文字合起來跟正式總覽的寫法一樣
const stacked = (key, v, p) => [delta(key, v), el("span", { class: "pct" },
  number(`${key}.pct`, [p], ([y]) => `（${pct(y)}）`, { className: tone(v) }))];
// 連到正式頁一律先寫成 #/頁面（沿用的總覽卡片也是這樣）：示意頁沒有路由，這裡改指到正式頁。
// 不能直接寫 index.html#/…：共用的 el() 只收 # 開頭或 http(s) 網址，相對網址會被丟掉
const fixLinks = (node) => {
  const q = new URLSearchParams(location.search).has("nosw") ? "?nosw" : "";
  for (const a of node.querySelectorAll('a[href^="#/"]')) a.setAttribute("href", `index.html${q}${a.getAttribute("href")}`);
};

// 失敗框的「重試」：讀屏要聽得出是重試哪一塊
const nameOf = (label) => label.replace(/^(讀取|計算)/, "").replace(/…$/, "");
function retryBox(e, retry, what) {
  const box = errorBox(e, retry);
  box.querySelector("button")?.setAttribute("aria-label", `重試：${what}`);
  return box;
}

// ── 區塊：第一次先放骨架（跟完成後差不多高），完成換內容；重新讀取時舊內容留到新的算好；失敗只影響這一塊 ──
const skeleton = (lines, label, cls = "") => el("div", { class: `skel ${cls}`, role: "status", "aria-label": label },
  el("i"), el("i", { class: "big" }), Array.from({ length: lines }, (_, k) => el("i", { class: k % 2 ? "short" : "" })),
  el("span", { class: "skel-label" }, label));

const blocks = [];
function block(area, build, { lines = 3, label = "讀取中…", after, bare = false } = {}) {
  const box = el("div", { class: `cell a-${area}` });
  home.append(box);
  let seq = 0, loaded = false;
  const run = async () => {
    const token = ++seq;
    if (!loaded) box.replaceChildren(skeleton(lines, label, `${bare ? "" : "card "}sk-${area}`));
    else box.setAttribute("aria-busy", "true");
    try {
      const made = [await build()].flat().filter(Boolean);
      if (token !== seq) return made.forEach(retire); // 比較舊的結果晚回來：丟掉，不能蓋掉新的
      for (const old of box.children) retire(old);
      box.replaceChildren(...made);
      if (!loaded) for (const card of box.children) reveal(card);
      loaded = true;
      fixLinks(box);
      after?.(box);
    } catch (e) {
      if (token !== seq) return;
      if (!(e instanceof DataError)) console.error(e);
      loaded = false;
      for (const old of box.children) retire(old);
      box.replaceChildren(el("section", { class: "card" }, retryBox(e, run, nameOf(label))));
    } finally {
      if (token === seq) {
        box.removeAttribute("aria-busy");
        updateOffline();
      }
    }
  };
  blocks.push(run);
  run();
  return box;
}

// 卡片裡的一部分另外讀（走勢圖要很多日線，不擋主角卡的數字）
function part(build, { lines = 3, label = "讀取中…", cls = "" } = {}) {
  const box = el("div", { class: `part ${cls}` }, skeleton(lines, label));
  const run = async () => {
    try {
      const node = await build();
      box.replaceChildren(...[node].flat().filter(Boolean));
    } catch (e) {
      if (!(e instanceof DataError)) console.error(e);
      box.replaceChildren(retryBox(e, () => {
        box.replaceChildren(skeleton(lines, label));
        run();
      }, nameOf(label)));
    }
  };
  box.ready = run(); // run 自己接住錯誤，ready 不會 reject
  return box;
}

const head = (title, ...right) => el("div", { class: "k-head" }, el("h2", {}, title), ...right);
const more = (href, label) => el("a", { class: "more-link", href }, label, el("span", { "aria-hidden": "true" }, " →"));
const stat = (kind, label, attrs = {}) => el(attrs.href ? "a" : "span", { class: `stat s-${kind}`, ...attrs }, label);

// ── 期間（主角卡與「組合對大盤」共用一個選擇）：起點用資產頁同一個函式 periodStart ──
const PERIOD_KEYS = [["1m", "1 個月"], ["3m", "3 個月"], ["1y", "1 年"], ["all", "全部"]];
const periodName = (k) => PERIOD_KEYS.find(([x]) => x === k)?.[1] ?? PERIODS.find(([x]) => x === k)?.[1];
let period = "3m";
// { at: 掛監聽的元素, fn }。重新讀取時舊圖的監聽要留到新圖換上才拿掉，途中按期間才有反應
const listeners = new Set();
const onPeriod = (at, fn) => listeners.add({ at, fn });
// 卡片要丟掉時拿掉它掛的監聽。走勢圖會在主角卡與手機卡之間搬家，只跟著它自己一起拿掉
function retire(root) {
  for (const l of listeners) {
    if (root !== trendNode && trendNode?.contains(l.at)) continue;
    if (root.contains(l.at)) listeners.delete(l);
  }
}
// 每個膠囊列都跟著同一個期間走
function periodSeg() {
  const seg = segmented(PERIOD_KEYS, period, setPeriod, "期間");
  onPeriod(seg, () => seg.set(period));
  return seg;
}
function setPeriod(k) {
  if (k === period) return;
  period = k;
  for (const { fn } of listeners) fn();
}

// ── 頂列：問候縮成小字；全站資料狀態（最差的一項＋資料時間） ──
function hello() {
  const h = Number(new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Taipei", hour: "numeric", hourCycle: "h23" }).format(new Date()));
  const word = h >= 5 && h < 11 ? "早安" : h >= 11 && h < 18 ? "午安" : "晚安";
  const wd = new Intl.DateTimeFormat("zh-TW", { timeZone: "Asia/Taipei", weekday: "short" }).format(new Date());
  document.getElementById("hello").textContent = `${word}・${ymd(taipeiToday())}（${wd.replace("週", "")}）`;
}

const WORST_LABEL = { ok: "資料正常", closed: "休市正常", disabled: "資料正常", stale: "有資料沿用", missing: "有資料缺失", fail: "有資料讀不到" };

let topSeq = 0;
async function topStatus() {
  const token = ++topSeq;
  const box = document.getElementById("tb-status");
  const [S, pfR, newsR, setR] = await Promise.all([loadStatus(),
    ...[loadPortfolio(), loadNewsView(), loadSettings()].map((p) => p.then((x) => ({ x }), (e) => ({ e })))]);
  const kinds = [], items = [];
  if (pfR.x) {
    const tw = marketItem(S, pfR.x.positions, "tw", "台股"), us = marketItem(S, pfR.x.positions, "us", "美股");
    kinds.push(tw?.kind, us?.kind);
    const day = (m) => uniq(pfR.x.positions.filter((p) => p.market === m && !p.error).map((p) => shortDate(p.priceDate))).join("、") || "—";
    items.push(el("span", { class: "tb-item", title: [tw && `台股 ${tw.when}`, us && `美股 ${us.when}`].filter(Boolean).join("；") },
      el("b", {}, [tw && `台股 ${day("tw")}`, us && `美股 ${day("us")}（美國）`].filter(Boolean).join("・")), " 收盤"));
  } else {
    kinds.push("fail");
    items.push(el("span", { class: "tb-item" }, "行情 ", el("b", {}, "讀不到")));
  }
  if (newsR.x?.generatedAt) {
    const w = newsWhen(newsR.x);
    kinds.push(newsKind(S, newsR.x));
    items.push(el("span", { class: "tb-item opt" }, "晨報 ", el("b", {}, w.fresh ? `今天${w.edition} ${w.at.slice(6)}` : `${w.name} ${w.at}`)));
  } else kinds.push(newsR.e ? "fail" : "missing");
  kinds.push(setR.x ? "ok" : "fail");
  if (!setR.x) items.push(el("span", { class: "tb-item" }, "帳本 ", el("b", {}, "讀不到")));
  const k = worst(kinds.filter(Boolean));
  if (token !== topSeq) return k; // 舊的一次晚回來
  box.replaceChildren(el("button", { type: "button", class: "tb-state", "data-open": "data-status", "aria-label": `資料狀態：${WORST_LABEL[k]}，點一下看每一項`, title: "看每一項資料的時間與狀態" },
    stat(k, WORST_LABEL[k])), ...items);
  markData(k);
  return k;
}

// 「更多」裡的資料狀態膠囊；注意或失敗時「更多」圖示右上角加小圓點
function markData(k) {
  const bad = ["stale", "missing", "fail"].includes(k);
  const pill = document.getElementById("more-status");
  pill.className = `stat s-${k}`;
  pill.textContent = WORST_LABEL[k];
  const dot = document.querySelector(".more-dot");
  dot.hidden = !bad;
  dot.dataset.kind = k;
  document.querySelector(".more-warn").textContent = bad ? `（${WORST_LABEL[k]}）` : "";
}

function updateOffline() {
  const bar = document.getElementById("banner");
  const parts = [];
  if (IS_DEV) parts.push("本機測試：儀表板資料讀 site/dev-data/（不是線上資料）");
  if (!navigator.onLine) parts.push("目前離線");
  const off = offlineSources();
  if (off.length) {
    const at = off.map(([, t]) => t).filter(Boolean).sort()[0];
    parts.push(`顯示上次成功讀取的資料${at ? `（${taipeiTime(at)}）` : ""}：${off.map(([s]) => s).join("、")}`);
  }
  bar.hidden = !parts.length;
  bar.replaceChildren(...parts.map((p) => el("div", {}, p)));
}

// ── 今日結論列（DESIGN 7.1）：資料可信嗎、本月定投做了沒、今天有沒有要做的事；圖示＋文字，不靠顏色分 ──
let statusKind = Promise.resolve("disabled"); // 頂列算好的「最差的資料狀態」
const DATA_LEAD = { ok: "資料正常", closed: "資料正常", disabled: "資料正常", stale: "部分資料沿用", missing: "部分資料缺失", fail: "部分資料讀不到" };
// 重點列的「要做什麼」不是「不用動作」，或帶建議旗標，才算今天要看的事
function eventsLead(v, S) {
  if (!v) return ["fail", "晨報讀不到"];
  const w = newsWhen(v), kind = newsKind(S, v);
  if (!w || kind === "missing" || kind === "fail") return ["missing", "還沒有晨報"];
  if (kind === "stale") return ["stale", `晨報停在 ${w.day}`];
  const items = v.highlights.all; // 首頁只列前三則，但判斷要看全部
  const { n, blank, labelled } = tally(items, v.flagged);
  const when = w.fresh ? "今天" : `${w.day} 晨報：`;
  if (n) return ["todo", `${when}有 ${n} 件事要看${blank && labelled ? `，另有 ${blank} 則沒標` : ""}`];
  // 舊格式的重點沒有「要做什麼」，不能替它說沒事
  if (items.length && !labelled) return ["disabled", "晨報沒有標要不要動作"];
  // 有幾則缺「要做什麼」：同樣不能說沒事
  if (blank) return ["stale", `${w.fresh ? "" : when}${blank} 則晨報沒標要不要動作`];
  return ["done", `${when}沒有要做的事`];
}

async function leadRow() {
  const [k, S, v, d] = await Promise.all([statusKind, loadStatus(), loadNewsView().catch(() => null),
    Promise.all([loadTrades(), loadPortfolio(), loadDca().catch(() => null)])
      .then(([trades, pf, dca]) => discipline({ trades, positions: pf.positions, today: taipeiToday(), dca })).catch(() => null)]);
  const month = d ? Number(d.month.slice(5)) : null;
  const dca = !d ? ["fail", "定投進度讀不到"]
    : d.done ? ["done", `${month} 月定投已完成`]
      : ["todo", `${month} 月還差 ${twd(d.investedMin - d.invested)}${d.depositArrived ? "" : `（${shortDate(d.depositDate)} 入金）`}`];
  const events = eventsLead(v, S);
  const item = (tag, attrs, [kind, label]) => el("li", {}, el(tag, { class: "lead-btn", ...attrs }, stat(kind, label)));
  return el("section", { class: "lead", "aria-label": "今日結論" },
    el("h2", { class: "sr-only" }, "今日結論"),
    el("ul", { class: "lead-list" },
      item("button", { type: "button", "data-open": "data-status" }, [k, DATA_LEAD[k]]),
      item("a", { href: "#dca" }, dca),
      item("a", { href: "#news" }, events)));
}

// ── 主角卡：投資帳戶、最近交易日變動、三種損益、總資產走勢 ──
let trendNode = null; // 桌面、平板放在主角卡裡；手機自成一張卡
let heroRest = Promise.resolve(); // 主角卡裡比數字晚到的部分（重新讀取要等它們才算完成）
let heroSeq = 0;
async function heroCard() {
  const token = ++heroSeq;
  const [pf, st] = await Promise.all([loadPortfolio(), loadSettings().catch((e) => e)]);
  if (token !== heroSeq) return []; // 舊的一次晚回來：block 也會丟掉，這裡不能動到走勢圖
  const pool = st instanceof Error ? null : st.pool;
  const t = pf.totals;
  const missing = [...pf.missing, ...(pool == null ? ["可用資金（帳本讀不到）"] : [])];
  const partial = missing.length > 0;
  const hasUs = pf.positions.some((p) => p.market === "us");
  // 狀態列要等資料時間表（meta），到了再放進來
  const status = el("div", { class: "hero-status" });
  const statusReady = loadStatus().then((S) => {
    const list = statusLine([marketItem(S, pf.positions, "tw", "台股"), marketItem(S, pf.positions, "us", "美股"),
      hasUs && (pf.fx ? { kind: S.fx(pf.fx.date), what: "匯率", when: shortDate(pf.fx.date) }
        : { kind: "fail", what: "匯率", note: "讀不到，美股沒有換算成台幣" }),
      pool == null && { kind: "fail", what: "可用資金", note: "帳本讀不到" }]);
    if (list) status.replaceChildren(closedOnly(list));
  }).catch((e) => status.replaceChildren(stat("fail", `資料時間讀不到：${e.message}`)));
  const w = t.withFx;

  // 已實現：跟總覽頁同樣的狀態（讀不到、算不出來、沒有賣出）。要另外算，先放「讀取中」
  const realized = el("span", { class: "v muted" }, "讀取中…");
  const realizedNote = el("p", { class: "tiny" }, "已實現只算已經賣出的部分。");
  const realizedReady = loadRealized().catch((e) => e).then((rz) => {
    const bad = rz instanceof Error ? "讀不到" : rz.errors.length ? "算不出來" : !rz.rows.length ? "還沒有賣出" : "";
    if (bad) realized.textContent = bad;
    else {
      realized.className = "v";
      realized.dataset.check = "realized";
      realized.replaceChildren(...stacked("hero.realized", rz.total, rz.pct));
    }
    if (rz instanceof Error || rz.errors?.length) realizedNote.textContent = "已實現算不出來的原因見持倉頁。";
  });
  const fact = (k, v) => el("div", { class: "fact" }, el("span", { class: "k" }, k), v);
  const facts = el("div", { class: "hero-facts" },
    fact([el("span", {}, "未實現"), el("span", {}, "（不含匯差）")], el("span", { class: "v", "data-check": "unrealized" }, stacked("hero.unrealized", t.pnlTwd, t.pnlPct))),
    fact("已實現", realized),
    hasUs && (w?.complete
      ? fact([el("span", {}, "含匯差"), w.kind !== "actual" && el("span", {}, "（參考）")], el("span", { class: "v", "data-check": "fx" }, stacked("hero.fx", w.pnl, w.pnlPct)))
      : fact("含匯差", el("span", { class: "v muted" }, `缺台幣成本：${w?.lack?.map((x) => x.code).join("、") || "資料"}`))));

  const when = [pf.fx && `匯率 ${price(pf.fx.rate)}（${shortDate(pf.fx.date)}，市場中間價）`,
    w?.complete && `含匯差：${FX_KIND_LABEL[w.kind]}`].filter(Boolean).join("；");
  // 走勢圖另外讀，圖自己留骨架；重新讀取時舊圖留著，新的算好才換上
  const next = part(trendPart, { lines: 4, label: "讀取總資產走勢…", cls: "trend" });
  if (!trendNode) trendNode = next;
  next.ready.then(() => {
    if (token !== heroSeq) {
      if (trendNode !== next) retire(next);
    } else if (trendNode !== next) {
      retire(trendNode);
      trendNode.replaceWith(next);
      trendNode = next;
    }
  });
  heroRest = Promise.all([statusReady, realizedReady, next.ready]);

  return el("section", { class: "card hero" },
    el("h2", { class: "sr-only" }, "投資帳戶"),
    el("div", { class: "hero-top" },
      el("div", { class: "hero-main" },
        el("div", { class: "hero-label" }, partial ? "部分資產：有資料讀不到，這不是完整總額" : "投資帳戶（持倉市值＋可用資金）"),
        el("div", { class: `hero-value${partial ? " partial" : ""}`, "data-check": "total" }, money("hero.total", t.mvTwd + (pool || 0))),
        el("div", { class: "hero-day" }, "最近交易日 ", el("b", {}, delta("hero.day", t.dayChgTwd)))),
      el("a", { class: "pill-link", href: "#/holdings" }, "持倉明細", el("span", { "aria-hidden": "true" }, " →"))),
    partial && notice("warn", `讀不到：${missing.join("、")}。合計、漲跌與損益都只算讀得到的部分。`),
    facts,
    status,
    el("details", { class: "fold-inline hero-split" }, el("summary", {}, "ⓘ 市值、匯率與口徑"),
      el("p", { class: "tiny" }, `持倉市值 ${twd(t.mvTwd)}（台股 ${twd(t.tw.mvTwd)}・美股 ${twd(t.us.mvTwd)}）・可用資金 ${pool == null ? "讀不到" : twd(pool)}${when ? `。${when}` : ""}。`),
      el("p", { class: "tiny" }, "未實現損益的美股成本與市值用同一個匯率換算，所以不含匯差；含匯差＝現在的台幣市值 − 當初的台幣成本。"),
      w?.complete && el("p", { class: "tiny" }, "含匯差裡，匯率的影響 ", delta("hero.fxEffect", w.fxEffect, { still: true }), "。"),
      realizedNote));
}

// 手機版面
const narrow = () => window.matchMedia("(max-width: 767px)").matches;
const trendCell = el("div", { class: "cell a-trend" });
const trendCard = el("section", { class: "card hov trend-card" });
// 走勢圖跟著寬度搬家：手機是本月定投後面的一張卡，其他寬度在主角卡裡
function placeTrend() {
  const hero = home.querySelector(".card.hero");
  if (!trendNode || !hero) return;
  const mobile = narrow();
  if (mobile) {
    trendCard.replaceChildren(head("總資產走勢"), trendNode);
    if (!trendCell.contains(trendCard)) {
      trendCell.replaceChildren(trendCard);
      reveal(trendCard);
    }
  } else {
    hero.append(trendNode);
    trendCell.replaceChildren();
  }
  trendCell.hidden = !mobile;
}

// 總資產走勢（DESIGN 7.2）：兩種模式，預設「持倉市值」。
// 持倉市值：市值線＋真正的投入成本（perf.days 的 invested，跟資產頁的走勢卡同一份），從首筆買進起。
// 總資產：總資產線＋cash.js 的 line（基準日的資產＋之後入金，不是投入成本）；基準日才有資料，起點更早的期間停用。
// 右上角的期間損益跟資產頁「累計損益與每日損益」同一期間完全相同（periodStart＋periodPnl），兩種模式都用它
let trendMode = "hold"; // 重新讀取後停在原本的算法
let hintSeq = 0; // 重新讀取途中新舊兩張圖同時在，id 不能重複
async function trendPart() {
  const [perf, trend] = await Promise.all([loadPerformance(), loadAssetTrend()]);
  const a = trend.a;
  const totalOk = !!a?.ok && a.hasCash;
  const why = totalOk ? "" : trend.error ? `讀取失敗：${trend.error}` : a?.ok ? a.cashReason : `缺 ${[...trend.unread, ...(a?.missing ?? [])].join("、")}`;
  const base = totalOk ? shortDate(a.first.date) : "";
  const anchorName = `${base} 資產＋之後入金`;
  // 這個期間的起點早於基準日：總資產模式沒有那一段資料
  const early = (k) => !totalOk || periodStart(k, perf.first, perf.last) < a.first.date;

  // 期間損益：金額＝資產頁同一個算法；百分比＝金額 ÷（期間起點市值＋之後淨買進），全部＝金額 ÷ 累計淨投入
  const gain = (start) => {
    const rows = periodPnl(perf.days, start);
    const cum = rows.at(-1)?.cum;
    const i0 = perf.days.findIndex((x) => x.date >= start);
    if (!isNum(cum) || i0 < 0) return [NaN, NaN];
    const from = perf.days[i0], last = perf.days.at(-1);
    const cost = i0 === 0 ? last.invested : from.value + (last.invested - from.invested);
    return [cum, cost > 0 ? (cum / cost) * 100 : NaN];
  };
  // 所有期間在載入時一次算好，按下去不用再算
  const table = Object.fromEntries(PERIOD_KEYS.map(([k]) => {
    const start = periodStart(k, perf.first, perf.last);
    return [k, {
      gain: gain(start),
      hold: perf.days.filter((x) => x.date >= start).map((x) => ({ date: x.date, values: [x.value, x.invested] })),
      total: early(k) ? null : a.days.filter((x) => x.date >= start).map((x) => ({ date: x.date, values: [x.total, x.line] })),
    }];
  }));

  let mode = trendMode === "total" && totalOk && !early(period) ? "total" : "hold";
  const rows = () => table[period][mode] ?? table[period].hold;
  const shown = () => (mode === "total" && table[period].total ? "total" : "hold");
  const data = () => ({ points: rows(), period: periodName(period), between: true,
    diffLabel: shown() === "total" ? "兩線差距" : "市值減投入成本",
    series: [{ name: shown() === "total" ? "總資產" : "持倉市值", color: "var(--hero-line)" },
      { name: shown() === "total" ? anchorName : "投入成本", color: "var(--ink-2)", dashed: true }] });

  const chart = lineChart({ get: data, label: "總資產走勢折線圖", height: narrow() ? 120 : 180, fmt: { axis: axisTwd, value: twd, diff: sTwd } });
  const note = el("p", { class: "tiny" });
  const gainFmt = ([g, p]) => (isNum(g) ? `${sTwd(g)}${isNum(p) ? `（${pct(p)}）` : ""}` : "—");
  const first = table[period].gain;
  const gapNum = number("trend.gap", first, gainFmt, { className: tone(first[0]) });
  const hintId = `trend-hint-${++hintSeq}`;
  const hint = el("p", { class: "tiny seg-hint", id: hintId, hidden: true }, totalOk ? `總資產從 ${base} 起才有資料` : "");
  const lack = !totalOk && notice("info", `總資產先不畫：${why}。缺的資料不補 0。`);
  if (lack) lack.id = `${hintId}-lack`;
  const text = () => {
    note.textContent = [
      shown() === "total" ? `實線是持倉市值＋可用資金；虛線是 ${base} 的總資產加上之後的入金，不是投入成本。`
        : "實線是持倉市值（不含可用資金）；虛線是投入成本（累計買進減賣出的台幣金額）。",
      "兩線之間的淡色：實線在虛線上面填漲色、在下面填跌色。",
      "期間損益跟資產頁「累計損益與每日損益」同一期間的數字相同（含已實現與股利，從期間第一個交易日收盤起算），不是兩線的差距；",
      "百分比是期間損益除以期間起點市值加之後的淨買進（全部期間除以累計淨投入）。",
      `算到 ${ymd(perf.last)} 收盤，跟上面的即時價可能有一點差。`,
    ].join("");
  };
  const apply = () => {
    chart.update();
    const v = table[period].gain;
    gapNum.className = `n ${tone(v[0])}`;
    roll(gapNum, "trend.gap", v, gainFmt);
    text();
  };

  const seg = periodSeg();
  // 總資產模式下，起點早於基準日的期間按鈕變灰
  const gate = () => {
    const on = mode === "total";
    let any = false;
    for (const [k] of PERIOD_KEYS) {
      const off = on && early(k);
      any ||= off;
      seg.disable(k, off ? `總資產從 ${base} 起才有資料` : "", hintId);
    }
    hint.hidden = !any;
  };
  const modeSeg = segmented([["hold", "持倉市值"], ["total", "總資產"]], mode, (k) => {
    mode = trendMode = k;
    // 目前的期間在總資產模式沒有資料：換到還有資料的最長期間
    const ok = PERIOD_KEYS.map(([x]) => x).filter((x) => !early(x));
    const jump = k === "total" && early(period) ? ok.at(-1) : null;
    gate();
    if (jump) setPeriod(jump);
    else apply();
  }, "走勢的算法");
  // 沒有任何期間可看（基準日太近）或缺資料：總資產按鈕停用
  if (!totalOk || PERIOD_KEYS.every(([k]) => early(k))) {
    modeSeg.disable("total", totalOk ? `總資產從 ${base} 起才有資料` : "缺資料，總資產先不算", totalOk ? hintId : lack.id);
  }
  gate();
  text();
  // 別的卡片（組合對大盤）選了總資產沒有資料的期間：退回持倉市值，保留使用者選的期間
  onPeriod(seg, () => {
    if (mode === "total" && early(period)) {
      mode = trendMode = "hold";
      modeSeg.set(mode);
    }
    gate();
    apply();
  });

  return [
    el("h3", { class: "sr-only" }, "總資產走勢"),
    el("div", { class: "chart-head" },
      el("div", { class: "chart-ctl" }, modeSeg, seg),
      el("div", { class: "chart-title" }, el("span", {}, "期間損益"), el("b", { "data-check": "period-pnl" }, gapNum))),
    hint,
    lack,
    chart.legend, chart.node, withNote(chart.table, note),
  ];
}

// 只有「休市正常」的狀態列：手機的主角卡不重複佔位（頂列已經寫了），其他狀態照樣顯示
function closedOnly(list) {
  if (!list.querySelector(".st-stale, .st-fail, .st-off")) list.classList.add("closed-only");
  return list;
}
// 說明文字收進「看數字與說明」
function withNote(table, note) {
  table.querySelector("summary").textContent = "看數字與說明";
  table.append(note);
  return table;
}

// ── 核心／衛星配置（R04：只留現在價格算的一個答案；門檻用沒有四捨五入的數字） ──
async function allocCard() {
  const [trades, pf, dca, S, ...pairBars] = await Promise.all([loadTrades(), loadPortfolio(), loadDca().catch(() => null), loadStatus(),
    loadDaily("tw", D.core).catch(() => null), loadDaily("tw", D.satellite).catch(() => null)]);
  const today = taipeiToday();
  const bars = pairBars.every(Boolean) ? { [D.core]: pairBars[0], [D.satellite]: pairBars[1] } : null;
  const d = discipline({ trades, positions: pf.positions, today, dca, bars });
  const w = d.weights;
  const pair = pf.positions.filter((p) => p.code === D.core || p.code === D.satellite);
  const status = statusLine([marketItem(S, pair, "tw", "核心與衛星"),
    !bars && { kind: "missing", what: "核心與衛星的日線", note: "讀不到，檢查後繼續補足先不判斷" },
    ...d.warnings.map((x) => ({ kind: "missing", what: "之前的偏離", note: x }))], { closed: false });
  const tgt = (c) => Math.round(D.target[c] * 100);
  const top = head("核心／衛星配置", el("span", { class: "pill" }, `目標 ${tgt(D.core)}／${tgt(D.satellite)}`));
  if (!w) return el("section", { class: "card silver hov" }, top, status, el("div", { class: "empty" }, "讀不到兩檔的市值，這次不算比例。"));
  const over = Math.abs(w.devPts) > D.bandPts;
  const checkMonth = D.checkMonths.includes(Number(d.month.slice(5)));
  const verdictNote = !over ? `離門檻 ±${D.bandPts} 還有 ${(D.bandPts - Math.abs(w.devPts)).toFixed(2)} 個百分點`
    : d.plan.mode === "rebalance" ? `本月入金先補 ${d.plan.items[0][0]}（不賣出）`
      : checkMonth ? "" : `不在檢查月，${ymd(d.nextCheck)} 檢查時用新資金補回（不賣出）`;
  const planText = d.plan.continued ? `繼續補 ${d.plan.items[0][0]}（${twd(d.plan.items[0][1])}）`
    : d.plan.mode === "rebalance" ? `入金整筆補 ${d.plan.items[0][0]}（${twd(d.plan.items[0][1])}）`
      : d.plan.items.map(([c, a]) => `${c} ${twd(a)}`).join("、");
  const asOf = [D.core, D.satellite].map((c) => `${c} ${pf.positions.find((p) => p.code === c)?.asOf || "—"}`).join("、");
  const dev = `${w.devPts >= 0 ? "+" : "−"}${Math.abs(w.devPts).toFixed(2)}`;

  const stack = el("div", { class: "stackbar", role: "img", "aria-label": `${D.core} ${(w.core * 100).toFixed(1)}%、${D.satellite} ${(w.sat * 100).toFixed(1)}%，目標 ${tgt(D.core)}%` },
    el("div", { class: "bar" },
      el("span", { style: { width: `${w.core * 100}%`, background: catVar(D.core) }, title: `${D.core} ${(w.core * 100).toFixed(1)}%` }),
      el("span", { style: { width: `${w.sat * 100}%`, background: catVar(D.satellite) }, title: `${D.satellite} ${(w.sat * 100).toFixed(1)}%` })),
    el("div", { class: "target", style: { left: `${D.target[D.core] * 100}%` } }, el("span", {}, `目標 ${tgt(D.core)}%`)));
  playOnVisible(stack);

  return el("section", { class: "card silver hov" }, top, status,
    el("div", { class: "alloc-nums" },
      el("div", { class: "alloc-big" }, number("alloc.ratio", [w.core * 100, w.sat * 100], ([a, b]) => `${a.toFixed(1)}：${b.toFixed(1)}`)),
      el("div", { class: "tiny" }, "核心：衛星（市值 %）")),
    stack,
    el("div", { class: "alloc-legend" },
      [[D.core, "核心", w.coreMv, w.core], [D.satellite, "衛星", w.satMv, w.sat]].map(([c, role, mv, x]) => el("div", {},
        el("span", { class: "nm" }, sw(c), el("b", {}, c), el("small", {}, `${role}・${NAMES[c] || ""}`)),
        el("span", { class: "num" }, `${twd(mv)}・${(x * 100).toFixed(1)}%`)))),
    el("div", { class: "dev" },
      gauge({ value: w.devPts, band: D.bandPts, label: `偏離 ${dev} 個百分點，門檻正負 ${D.bandPts}` }),
      el("div", { class: "dev-text" },
        el("div", { class: "dev-num" }, number("alloc.dev", [w.devPts], ([v]) => `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(2)}`)),
        el("div", { class: "tiny" }, "偏離（個百分點）"),
        stat(over ? "stale" : "done", over ? "超過門檻" : "在門檻內"))),
    verdictNote && el("p", { class: "verdict" }, verdictNote),
    el("div", { class: "kv" }, el("span", { class: "k" }, "本月建議"), el("span", { class: "v" }, planText)),
    el("div", { class: "kv" }, el("span", { class: "k" }, "下次檢查"), el("span", { class: "v" }, `${ymd(d.nextCheck)}（${daysBetween(today, d.nextCheck)} 天後）`)),
    el("details", { class: "fold-inline" }, el("summary", {}, "規則說明"),
      el("p", { class: "tiny" }, `比例用現在的價格算：${asOf}。美股 VOO、GOOGL 不算進比例。`),
      el("p", { class: "tiny" }, `當月台股買進合計（含手續費）達定投金額 9 成算已投入，超過定投金額的部分算自主加碼，不影響下個月的定投；檢查月（${D.checkMonths.join("、")} 月）偏離超過 ${D.bandPts} 個百分點時，當月入金整筆補偏低的一檔；之後每個月月底偏離還超過 ${D.bandPts} 個百分點而且偏低的還是同一檔，就繼續整筆補，回到 ±${D.bandPts} 內就停、等下次檢查月；其他情況照目標比例，不賣出。`)));
}

// ── 短卡：本月定投 ──
async function dcaTile() {
  const [trades, pf, dca] = await Promise.all([loadTrades(), loadPortfolio(), loadDca().catch(() => null)]);
  const d = discipline({ trades, positions: pf.positions, today: taipeiToday(), dca });
  const chip = d.done ? stat("done", "已達成")
    : !d.depositArrived && !d.invested ? stat("todo", `${shortDate(d.depositDate)} 入金後開始`)
      : stat("todo", `還差 ${twd(d.investedMin - d.invested)}`);
  const share = d.deposit ? Math.round((d.invested / d.deposit) * 100) : 0;
  const soft = "color-mix(in srgb, var(--brand) 45%, var(--card))";
  return el("section", { class: "card kpi hov", id: "dca" },
    el("div", { class: "label" }, el("span", {}, `本月定投（${Number(d.month.slice(5))} 月）`), chip),
    el("div", { class: "kpi-row" },
      el("div", { class: "kpi-main" },
        el("div", { class: "value", "data-check": "invested" }, money("dca.invested", d.invested)),
        el("div", { class: "sub" }, `定投金額 ${twd(d.deposit)}`)),
      ring({ total: d.deposit, parts: [{ value: d.dcaPart, color: "var(--brand)" }, { value: d.extra, color: soft }],
        center: number("dca.share", [share], ([v]) => `${Math.round(v)}%`), label: `已投入 ${twd(d.invested)}，定投 ${twd(d.deposit)}` })),
    d.extra > 0 && el("div", { class: "mini-legend" },
      el("span", {}, el("i", { class: "sw", style: { background: "var(--brand)" } }), `定投 ${twd(d.dcaPart)}`),
      el("span", {}, el("i", { class: "sw", style: { background: soft } }), `自主加碼 ${twd(d.extra)}`)),
    el("div", { class: "sub" }, `連續投入 ${d.streak} 個月・9 成門檻 ${twd(d.investedMin)}`),
    !dca && el("div", { class: "sub" }, stat("fail", "定投金額讀不到"), ` 先用計畫的 ${twd(D.deposit)}`));
}

// ── 短卡：可用資金 ──
async function cashTile() {
  const [st, dca] = await Promise.all([loadSettings(), loadDca().catch(() => null)]);
  const today = taipeiToday();
  const nd = st.nextDeposit;
  return el("section", { class: "card kpi hov" },
    el("div", { class: "label" }, el("span", {}, "可用資金"), el("span", { class: "tiny" }, "帳本")),
    el("div", { class: "value", "data-check": "pool" }, money("cash.pool", st.pool)),
    nd ? [el("div", { class: "kv" }, el("span", { class: "k" }, "下次入金"), el("span", { class: "v" }, `${shortDate(nd)}（${daysBetween(today, nd)} 天後）`)),
      el("div", { class: "kv" }, el("span", { class: "k" }, "金額"), el("span", { class: "v" }, twd(dcaFor(dca, nd.slice(0, 7)))))]
      : el("div", { class: "sub" }, "下次入金：帳本沒有填"),
    el("div", { class: "sub" }, "帳本記的投資用資金，不是生活預備金"));
}

// 組合資料不是最新時就地標出來（R14）
function perfStatus(perf, S, extra = []) {
  const asOf = perf.asOf || {};
  return statusLine([
    { kind: S.tw(perf.last), what: "組合算到", when: ymd(perf.last) },
    asOf.us && { kind: S.us(asOf.us), what: "美股收盤", when: shortDate(asOf.us), note: S.us(asOf.us) === "stale" ? "之後的日子沿用這天的價格" : null },
    asOf.fx && { kind: S.fx(asOf.fx), what: "匯率", when: shortDate(asOf.fx) },
    ...extra], { closed: false });
}

// ── 短卡：近 30 日每日損益（資產頁的 dailyPnl） ──
async function dayTile() {
  const [perf, S] = await Promise.all([loadPerformance(), loadStatus()]);
  const rows = dailyPnl(perf.days).slice(-30).map((r) => ({ date: r.date, pnl: r.pnl }));
  const sum = rows.reduce((a, r) => a + (isNum(r.pnl) ? r.pnl : 0), 0);
  const title = el("span", {}, `近 ${rows.length} 日合計`);
  const value = el("div", { class: "value" }, delta("day.sum", sum));
  const hover = el("div", { class: "value", hidden: true });
  const chart = barChart({ rows, fmt: sTwd, label: `近 ${rows.length} 個交易日的每日損益長條圖`, onActive: (r) => {
    title.textContent = r ? `${ymd(r.date)} ${r.pnl > 0 ? "上漲" : r.pnl < 0 ? "下跌" : "持平"}` : `近 ${rows.length} 日合計`;
    value.hidden = !!r;
    hover.hidden = !r;
    if (r) hover.replaceChildren(el("span", { class: tone(r.pnl) }, sTwd(r.pnl)));
  } });
  return el("section", { class: "card kpi hov" },
    el("div", { class: "label" }, el("span", {}, "每日損益"), title),
    value, hover, perfStatus(perf, S), chart.node,
    rows.length < 30 && el("div", { class: "sub" }, `帳本目前只有 ${rows.length} 個交易日，先畫現有的天數。`),
    withNote(chart.table, el("p", { class: "tiny" }, "已投入部位（不含可用資金），含匯率變動與股利；紅是賺、綠是賠。算法同資產頁的每日損益。")));
}

// ── 短卡：組合對大盤（時間加權報酬對加權報酬指數；算法同資產頁的比較卡） ──
async function vsTile() {
  const [perf, tr, S] = await Promise.all([loadPerformance(), loadIndex("TAIEX_TR").catch((e) => e), loadStatus()]);
  const dates = perf.days.map((x) => x.date);
  const mine = perf.days.map((x) => x.index);
  const trOk = Array.isArray(tr);
  const bench = trOk ? valuesAt(tr, dates) : null;
  const table = Object.fromEntries(PERIOD_KEYS.map(([k]) => {
    const i0 = Math.max(0, dates.findIndex((d) => d >= periodStart(k, perf.first, perf.last)));
    const a = rebase(mine, i0).slice(i0);
    const b = bench ? rebase(bench, i0).slice(i0) : null;
    return [k, { a, b, points: a.map((v, i) => ({ date: dates[i0 + i], values: b ? [v, b[i]] : [v] })) }];
  }));
  const calc = () => table[period];
  const series = [{ name: "我的組合", color: "var(--ink)" }, ...(trOk ? [{ name: "加權報酬指數", color: "var(--series-bench)" }] : [])];
  const diffFmt = (v) => `${pp(v, 1)} 個百分點`;
  const chart = lineChart({ get: () => ({ points: calc().points, series, diffLabel: "差距", period: periodName(period) }), label: "組合與加權報酬指數的累積報酬折線圖",
    height: narrow() ? 88 : 104, compact: true, fmt: { axis: (v) => pct(v, 0), value: (v) => pct(v), end: (v) => pct(v), diff: diffFmt } });

  const first = calc();
  const mineNum = number("vs.mine", [first.a.at(-1)], ([v]) => pct(v), { className: tone(first.a.at(-1)) });
  const benchNum = trOk ? number("vs.bench", [first.b.at(-1)], ([v]) => pct(v), { className: tone(first.b.at(-1)) }) : null;
  const diffNum = trOk ? number("vs.diff", [first.a.at(-1) - first.b.at(-1)], ([v]) => diffFmt(v)) : null;
  const title = el("span", {}, periodName(period));
  const apply = () => {
    const c = calc();
    title.textContent = periodName(period);
    mineNum.className = `n ${tone(c.a.at(-1))}`;
    roll(mineNum, "vs.mine", [c.a.at(-1)], ([v]) => pct(v));
    if (benchNum) {
      benchNum.className = `n ${tone(c.b.at(-1))}`;
      roll(benchNum, "vs.bench", [c.b.at(-1)], ([v]) => pct(v));
      roll(diffNum, "vs.diff", [c.a.at(-1) - c.b.at(-1)], ([v]) => diffFmt(v));
    }
    chart.update();
  };
  const seg = periodSeg();
  onPeriod(seg, apply);

  const xirr = el("p", { class: "tiny" }, "時間加權、已投入部位、不含現金。", isNum(perf.xirr) ? `XIRR（固定從首筆 ${ymd(perf.first)} 起、年化）${pct(perf.xirr * 100)}。` : "");
  return el("section", { class: "card kpi hov" },
    el("div", { class: "label" }, el("span", {}, "組合對大盤"), title),
    el("div", { class: "value" }, mineNum),
    trOk ? el("div", { class: "sub" }, "加權報酬指數 ", benchNum, "・差距 ", diffNum)
      : el("div", { class: "sub" }, stat("fail", "加權報酬指數讀不到"), ` ${tr.message}`),
    perfStatus(perf, S, [trOk && { kind: S.tw(tr.at(-1).date), what: "加權報酬指數", when: shortDate(tr.at(-1).date) }]),
    seg, chart.legend, chart.node,
    !perf.divsKnown && notice("warn", "讀不到配息資料：台股 ETF 的現金股利這次沒有算進來，報酬可能少算。"),
    isNum(perf.xirr) && el("div", { class: "sub" }, `XIRR（首筆起、年化）${pct(perf.xirr * 100)}・已投入部位、不含現金`),
    withNote(chart.table, xirr));
}

// ── 持倉摘要＋最近成交：顏色跟著標的走；桌面對齊的列、手機每檔一張卡 ──
async function holdCard() {
  const [pf, S, trades] = await Promise.all([loadPortfolio(), loadStatus(), loadTrades().catch(() => null)]);
  const list = [...pf.positions].sort(byCat);
  // 沖銷的一對 loadTrades() 已經拿掉
  const recent = (trades || []).slice().sort((a, b) => b.date.localeCompare(a.date) || (b.row || 0) - (a.row || 0)).slice(0, 3);
  const amount = (t) => (isNum(t.twd) ? twd(t.twd) : t.market === "us" ? usd(t.settle ?? t.shares * t.price) : twd(t.settle ?? t.shares * t.price));
  const total = list.reduce((a, p) => a + (isNum(p.mvTwd) ? p.mvTwd : 0), 0);
  const share = (p) => (total && isNum(p.mvTwd) ? (p.mvTwd / total) * 100 : null);
  const kindOf = (p) => (p.error ? "fail" : p.market === "us" ? S.us(p.priceDate) : S.tw(p.priceDate));
  const comp = el("div", { class: "compbar", role: "img", "aria-label": `持倉組成：${list.map((p) => `${p.code} ${share(p)?.toFixed(1) ?? "—"}%`).join("、")}` },
    list.filter((p) => share(p) > 0).map((p) => el("span", { style: { width: `${share(p)}%`, background: catVar(p.code) }, title: `${p.code} ${share(p).toFixed(1)}%` })));
  playOnVisible(comp);
  const label = (t) => el("span", { class: "k" }, t);
  return el("section", { class: "card hov" },
    head("持倉", el("a", { class: "more-link", href: "#/holdings" }, "看全部持倉", el("span", { "aria-hidden": "true" }, " ›"))),
    comp,
    list.length ? [el("div", { class: "hold-head", "aria-hidden": "true" }, el("span", {}, "標的"), el("span", {}, "股數"), el("span", {}, "市值（台幣）"), el("span", {}, "未實現損益"), el("span", {}, "價格日期")),
      list.map((p) => el("a", { class: "hold-row", href: "#/holdings" },
        el("span", { class: "who" }, sw(p.code), el("span", {}, el("b", {}, p.code), el("small", {}, NAMES[p.code] || p.name || ""))),
        el("span", { class: "c" }, label("股數"), `${fmtShares(p.shares)} 股`),
        el("span", { class: "c" }, label("市值"), p.error ? "—" : twd(p.mvTwd), !p.error && el("small", {}, `${share(p)?.toFixed(1)}%`)),
        el("span", { class: `c ${tone(p.pnlTwd)}` }, label("未實現"), p.error ? "—" : sTwd(p.pnlTwd), !p.error && el("small", {}, pct(p.pnlPct))),
        el("span", { class: "c" }, label("價格日期"), p.error ? stat("fail", "讀不到") : shortDate(p.priceDate),
          !p.error && kindOf(p) !== "ok" && kindOf(p) !== "closed" && el("small", {}, stat(kindOf(p), kindOf(p) === "stale" ? "沿用" : "缺失")))))]
      : el("div", { class: "empty" }, "帳本目前沒有持股。"),
    el("h3", { class: "sub-h" }, "最近成交（帳本）"),
    trades == null ? el("p", { class: "small" }, stat("fail", "交易紀錄讀不到"))
      : recent.length ? recent.map((t) => el("div", { class: "act" },
        el("span", { class: "d" }, shortDate(t.date)),
        el("span", { class: "t" }, el("span", { class: "act-side" }, t.side), `${t.code} ${fmtShares(t.shares)} 股`),
        el("span", { class: "a" }, amount(t))))
        : el("div", { class: "empty" }, "帳本還沒有成交紀錄。"),
    el("p", { class: "tiny" }, "未實現損益不含匯差；比例是市值占持倉合計、不含可用資金。帳本發布版約 5 分鐘延遲。"));
}

// ── 今天的重點（最多三項＋「對你」，R01） ──
async function eventsCard() {
  const [v, S] = await Promise.all([loadNewsView(), loadStatus()]);
  const later = await laterNsf(v).catch(() => null);
  const w = newsWhen(v);
  const kind = newsKind(S, v);
  const held = v.ctx?.held ?? new Set(CAT);
  const all = v.highlights.all;
  const items = v.highlights.items;
  const { labelled } = tally(all);
  const unmarked = (h) => labelled && !h.parts?.todo && !actionable(h);
  // 首頁沒列出來的第 4 則以後：要做事的、沒標的各寫一句
  const rest = all.slice(items.length).filter(actionable).length;
  const restBlank = all.slice(items.length).filter(unmarked).length;
  // 全部都標了「要做什麼」而且都是不用動作：卡片第一行直接說，各則那一行收起來
  const quiet = all.length > 0 && all.every((h) => h.parts?.todo && !actionable(h)) && !(v.flagged?.length);
  const old = !!w && !w.fresh; // 還沒有今天的晨報：卡片標題寫是哪一天的，下面各行不再重複
  const flagText = (f) => (f === "block" ? "⛔ block" : `▲ ${f}`);
  // 收起時最多三行：標題（兩行截斷）、對你、要做什麼；要動作的那則把「▲ 要做什麼」放最前面，並預設展開
  const item = (h) => {
    const act = actionable(h), todo = h.parts?.todo;
    const line = (name, textValue, cls = "") => el("span", { class: `ev-for ${cls}` }, el("b", {}, name), el("span", {}, textValue));
    const after = later && later.re.test(`${h.text} ${h.why || ""}`) ? later.text : null;
    const why = h.parts ? h.parts.why : h.why;
    return el("li", { class: "ev-item" }, el("details", { class: "ev-d", open: act },
      el("summary", {},
        act && el("span", { class: "ev-act" }, stat("stale", todo && !noAction(todo) ? todo : `建議旗標 ${h.flag}`)),
        // 三行的第一行：代號標籤＋標題一起做兩行截斷
        el("span", { class: "ev-title" },
          el("span", { class: "ev-codes" }, h.codes.map((c) => el("span", { class: "ev-code" }, held.has(c) && sw(c), c, held.has(c) && el("small", {}, "持有"))),
            h.flag !== "none" && stat("stale", h.flag)),
          el("span", { class: "ev-text" }, h.text)),
        h.parts?.forYou && line("對你", h.parts.forYou, "one"),
        unmarked(h) && line("要做什麼", "晨報沒有標", "one"),
        after && line("後續", after)),
      todo && !act && line("要做什麼", todo, "full"),
      why ? line("為什麼", why, "full") : el("span", { class: "ev-for full" }, "晨報沒有另外寫原因。")));
  };
  return el("section", { class: "card hov", id: "news" },
    head(old ? `${w.name}的重點` : "今天的重點", more("#/news", "全部新聞")),
    old && el("p", { class: "ev-old" }, `${w.at} 寫的，「今天」指 ${shortDate(v.dataDate)}，不是現在。`),
    quiet && el("p", { class: "ev-lead ev-quiet" }, `${old ? "" : "今天 "}${all.length} 則都不用動作`),
    rest > 0 && el("p", { class: "ev-lead" }, `另有 ${rest} 則要做事，在新聞頁`),
    restBlank > 0 && el("p", { class: "ev-lead" }, `另有 ${restBlank} 則沒標要不要動作，在新聞頁`),
    v.todayLine && el("p", { class: "ev-lead" }, v.todayLine),
    statusLine([{ kind, what: "新聞晨報", when: w ? `${w.name}，${w.at} 產生` : null,
      note: kind === "stale" ? "還沒有最新一份" : kind === "missing" ? "還沒有資料" : null }], { closed: false }),
    v.flagged?.length > 0 && el("div", { class: "flag-alert", role: "alert" }, el("strong", {}, `⚠ 有 ${v.flagged.length} 件建議旗標不是 none`),
      v.flagged.map((e) => el("div", {}, `${e.codes.join("、")} ${flagText(e.flag)}`))),
    items.length ? el("ol", { class: "ev-list" }, items.map(item))
      : el("div", { class: "empty" }, w && !w.fresh ? `${w.name}沒有需要特別注意的事件。` : "今天沒有需要特別注意的事件。"),
    w && !old && el("p", { class: "tiny" }, `新聞晨報 ${w.at} 產生・資料日 ${w.day}`)); // 舊晨報的時間寫在上面那行
}

// ── 行事曆與近期除權息：用總覽頁的兩張卡，合成一張分兩個分頁 ──
let calKey = "cal", calOpen = false; // 重新讀取後停在原本的分頁
async function calendarTabs() {
  const grab = (fn, what) => fn().then((node) => [...node.children].filter((c) => c.tagName !== "H2"),
    (e) => [retryBox(e, () => reloadAll(), what)]);
  const [cal, div] = await Promise.all([grab(calendarCard, "行事曆"), grab(dividendEventsCard, "近期除權息")]);
  const panels = { cal: el("div", { class: "tab-panel", role: "tabpanel", "aria-label": "行事曆（60 天內）", hidden: calKey !== "cal" }, cal),
    div: el("div", { class: "tab-panel", role: "tabpanel", "aria-label": "近期除權息（60 天內）", hidden: calKey !== "div" }, div) };
  const body = el("div", { class: "tab-body" }, panels.cal, panels.div);
  const seg = segmented([["cal", "行事曆"], ["div", "除權息"]], calKey, (k) => swap(body, () => {
    calKey = k;
    for (const [key, p] of Object.entries(panels)) p.hidden = key !== k;
    fit();
  }), "行事曆與除權息");
  // 先列幾筆（桌面 5、手機 3，首頁不要太長），其他按了再展開
  const all = el("button", { type: "button", class: "show-all", "aria-expanded": "false" });
  const section = el("section", { class: `card hov tabs-card${calOpen ? " open" : ""}` }, head("行事曆與除權息", el("span", { class: "tiny" }, "60 天內")), seg, body, all);
  const rows = () => body.querySelector(".tab-panel:not([hidden])")?.querySelectorAll("li").length ?? 0;
  const fit = () => {
    const n = rows();
    all.hidden = n <= (narrow() ? 3 : 5);
    all.textContent = section.classList.contains("open") ? "收起" : `顯示全部 ${n} 筆`;
  };
  all.setAttribute("aria-expanded", String(calOpen));
  all.addEventListener("click", () => {
    calOpen = section.classList.toggle("open");
    all.setAttribute("aria-expanded", String(calOpen));
    fit();
  });
  fit();
  return section;
}

// ── 隔夜美股與總經：內容用總覽頁的卡片，只換外觀（CSS 把表格排成格子） ──
async function macroCard() {
  const node = await usMacroCard();
  node.classList.add("hov", "macro");
  // 總覽頁的兩張表沒有表頭：在這裡補給讀屏軟體（畫面排成格子，不顯示）
  const heads = [["指數、殖利率與匯率", "名稱", "收盤", "漲跌"], ["美股持股與追蹤", "代號", "收盤", "漲跌"]];
  node.querySelectorAll("table").forEach((table, i) => {
    const [caption, ...cols] = heads[i] ?? heads[1];
    table.prepend(el("caption", { class: "sr-only" }, caption),
      el("thead", { class: "sr-only" }, el("tr", {}, cols.map((c) => el("th", { scope: "col" }, c)))));
  });
  return node;
}

// ── 其他資訊：預設收合，內容打開才讀；標題旁固定顯示摘要膠囊，不是正常的預設展開 ──
const PAGE = { analysis: "分析", charts: "K 線" };
const dataPill = (kind) => [kind, { ok: "資料正常", closed: "資料正常", disabled: "資料正常", stale: "資料沿用", missing: "資料缺失", fail: "讀不到" }[kind]];
// 台股收盤檔停在哪一天
async function twSummary() {
  const [S, ix] = await Promise.all([loadStatus(), loadIndex("TAIEX")]);
  return dataPill(S.tw(ix.at(-1).date));
}
// 風險燈號卡：這頁不用綠色（綠色在台股代表跌），圓點只靠顏色會分不出來，改成圖示（CSS）＋文字（正式頁照舊）
const LIGHT_WORD = { green: "沒觸發", partial: "部分評估", gray: "資料不足", info: "提醒", yellow: "黃燈", red: "紅燈" };
async function riskFold() {
  const node = await riskCard();
  for (const li of node.querySelectorAll(".risk-list li")) {
    const mark = li.querySelector(".lt");
    const kind = Object.keys(LIGHT_WORD).find((k) => mark?.classList.contains(`lt-${k}`));
    if (!kind) continue;
    // 旁邊有看得到的文字了，圖示不用再念一次
    mark.removeAttribute("role");
    mark.removeAttribute("aria-label");
    mark.setAttribute("aria-hidden", "true");
    li.querySelector("strong")?.after(" ", el("span", { class: `lt-word lt-word-${kind}` }, LIGHT_WORD[kind]));
  }
  const note = node.querySelector(".risk-list + .tiny");
  if (note) note.textContent = "燈號只代表這幾條自訂條件有沒有觸發：✓ 沒觸發是評估過、沒觸發，不等於沒有風險；"
    + "◐ 部分評估是沒觸發但只評估了部分條件；◌ 資料不足是資料不夠或讀不到。門檻是預設值，可以再調。";
  return node;
}
async function riskSummary() {
  const risks = await loadRisks(await loadCheckup());
  const lit = risks.filter((r) => r.light === "red" || r.light === "yellow").length;
  if (lit) return ["stale", `${lit} 盞燈亮起`];
  const unknown = risks.filter((r) => r.light === "gray" || r.light === "partial").length;
  return unknown ? ["disabled", `沒有燈亮起，${unknown} 項沒評估完`] : ["ok", "正常"];
}
async function backgroundSummary() {
  const meta = await loadMeta();
  return dataPill(worst(["longterm/tw_business_cycle", "longterm/buffett_indicator"].map((k) => datasetKind(meta, k))));
}
const FOLDS = [
  { id: "risk", title: "風險燈號", build: riskFold, summary: riskSummary, page: "analysis" },
  { id: "market", title: "市場狀態", build: marketCard, summary: twSummary, page: "analysis" },
  { id: "tw-intraday", title: "台股盤中", build: twCard, summary: twSummary, page: "charts" },
  { id: "background", title: "市場背景（參考）", build: backgroundCard, summary: backgroundSummary, page: "analysis" },
  { id: "data-status", title: "資料狀態", summary: async () => dataPill(await statusKind), build: async () => {
    const node = await healthCard();
    node.open = true;
    return [el("p", { class: "tiny read-at-line" }, readAt), node];
  } },
];

function moreBlock() {
  // 標題列的總結：全部摘要回來之後才下結論
  const sum = el("span", { class: "fold-sum" });
  const kinds = new Map();
  const overall = (id, kind) => {
    kinds.set(id, kind);
    if (kinds.size < FOLDS.length) return;
    const all = [...kinds.values()];
    const bad = all.filter((k) => ["stale", "missing", "fail"].includes(k)).length;
    // 圖示：✕ 讀不到、▲ 有要看的或燈號沒評估完、✓ 都正常（刻意停用的資料不算異常）
    sum.replaceChildren(bad ? stat(all.includes("fail") ? "fail" : "stale", `${bad} 項要看`)
      : kinds.get("risk") === "disabled" ? stat("stale", "有項目沒評估完") : stat("done", "都正常"));
  };
  const folds = FOLDS.map(({ id, title, build, summary, page }) => {
    const body = el("div", { class: "fold-body" });
    const pill = el("span", { class: "fold-pill" });
    const d = el("details", { class: "fold", id }, el("summary", {}, el("span", {}, title), pill), body);
    let state = "", seq = 0, briefSeq = 0;
    const load = async () => {
      if (!d.open || state) return;
      state = "loading";
      const token = ++seq;
      // 重新讀取時舊內容留著，新的算好才換；第一次（或上次失敗）才放骨架
      if (body.firstChild && !body.querySelector(":scope > .notice.err")) body.setAttribute("aria-busy", "true");
      else body.replaceChildren(skeleton(2, `讀取${title}…`));
      try {
        const made = [await build()].flat().filter(Boolean);
        if (token !== seq) return;
        body.replaceChildren(...made, page ? el("p", { class: "fold-go" }, more(`#/${page}`, `前往${PAGE[page]}頁`)) : "");
        fixLinks(body);
        state = "done";
      } catch (e) {
        if (token !== seq) return;
        if (!(e instanceof DataError)) console.error(e);
        state = "";
        body.replaceChildren(retryBox(e, load, title));
      } finally {
        if (token === seq) body.removeAttribute("aria-busy");
      }
    };
    d.addEventListener("toggle", load);
    // 摘要膠囊：打開之前就看得到有沒有事
    let touched = false;
    d.querySelector("summary").addEventListener("click", () => { touched = true; });
    const brief = async () => {
      const token = ++briefSeq;
      let result;
      try {
        result = await summary();
      } catch (e) {
        if (!(e instanceof DataError)) console.error(e);
        result = ["fail", "讀不到"];
      }
      if (token !== briefSeq) return;
      pill.replaceChildren(stat(...result));
      overall(id, result[0]);
      if (!touched && ["stale", "missing", "fail"].includes(result[0])) d.open = true;
    };
    blocks.push(() => {
      state = "";
      return Promise.all([load(), brief()]);
    });
    brief();
    return d;
  });
  const section = el("section", { class: "cell a-more" }, head("其他資訊", sum), el("div", { class: "fold-list" }, folds));
  const links = el("nav", { class: "cell a-links", "aria-label": "前往其他頁" }, el("span", {}, "前往："),
    [["holdings", "持倉"], ["analysis", "分析"], ["charts", "K 線"]].map(([page, name]) => el("a", { class: "go", href: `#/${page}` }, name)));
  home.append(section, links);
  fixLinks(links);
  reveal(section);
}

function openDataStatus() {
  const d = document.getElementById("data-status");
  if (!d) return;
  d.open = true;
  d.scrollIntoView({ block: "start", behavior: reduced() ? "auto" : "smooth" });
  d.querySelector("summary")?.focus({ preventScroll: true });
}

// ── 狀態示意（?states）：只有外觀示範，沒有真實數字 ──
function statesBlock() {
  const demo = (title, ...children) => el("section", { class: "card" }, head(title), ...children);
  const section = el("section", { class: "cell a-states" },
    head("狀態示意（只在 ?states 顯示）", el("span", { class: "tiny" }, "不是真的資料，示範外觀")),
    el("div", { class: "states-grid" },
      demo("載入中", skeleton(3, "骨架高度接近完成後的樣子")),
      demo("沿用、缺失", stat("stale", "沿用"), el("p", { class: "small" }, "停在 MM/DD（示意）：應該已經有更新的收盤，先用舊的。"), stat("missing", "缺失")),
      demo("失敗", errorBox(new DataError("帳本「持倉」", "連線逾時（示意）"), () => {})),
      demo("刻意停用", stat("disabled", "刻意停用"), el("p", { class: "small" }, "照計畫不再更新，不算異常（示意）。")),
      el("section", { class: "card hero" }, el("div", { class: "hero-label" }, "部分資產：有資料讀不到，這不是完整總額"),
        el("div", { class: "hero-value partial" }, "NT$—"), notice("warn", "讀不到：XXXX 價格（示意）。合計只算讀得到的部分。")),
      demo("空狀態", el("div", { class: "empty" }, "沒有需要特別注意的事件。（示意）")),
      demo("離線", el("div", { class: "banner static" }, "目前離線・顯示上次成功讀取的資料（MM/DD hh:mm）（示意）"))));
  home.append(section);
}

// ── 組起來：手機、平板、桌面的順序不同，DOM 順序照看到的順序排（Tab 才不會跳來跳去） ──
const ORDER = {
  narrow: ["lead", "hero", "dca", "trend", "alloc", "news", "day", "hold", "cash", "vs", "cal", "macro", "more", "links", "states"],
  tablet: ["lead", "hero", "alloc", "dca", "cash", "day", "vs", "hold", "news", "cal", "macro", "more", "links", "states"],
  desktop: ["lead", "hero", "alloc", "dca", "cash", "day", "hold", "news", "vs", "cal", "macro", "more", "links", "states"],
};
const wideQuery = () => window.matchMedia("(min-width: 1200px)");
function arrange() {
  for (const k of ORDER[narrow() ? "narrow" : wideQuery().matches ? "desktop" : "tablet"]) {
    const cell = home.querySelector(`:scope > .a-${k}`);
    if (cell) home.append(cell);
  }
  placeTrend();
}

function render() {
  refreshStatus();
  home.append(trendCell);
  trendCell.hidden = true;
  block("lead", leadRow, { lines: 0, bare: true, label: "讀取今日結論…" });
  block("hero", heroCard, { lines: 8, label: "讀取投資帳戶…", after: placeTrend });
  block("dca", dcaTile, { lines: 3, label: "讀取本月定投…" });
  block("alloc", allocCard, { lines: 8, label: "讀取配置…" });
  block("news", eventsCard, { lines: 6, label: "讀取重點…" });
  block("day", dayTile, { lines: 3, label: "計算每日損益…" });
  block("hold", holdCard, { lines: 8, label: "讀取持倉…" });
  block("cash", cashTile, { lines: 3, label: "讀取可用資金…" });
  block("vs", vsTile, { lines: 4, label: "計算組合報酬…" });
  block("cal", calendarTabs, { lines: 5, label: "讀取行事曆…" });
  block("macro", macroCard, { lines: 8, label: "讀取美股與總經…" });
  moreBlock();
  if (new URLSearchParams(location.search).has("states")) statesBlock();
  arrange();
  window.matchMedia("(max-width: 767px)").addEventListener?.("change", arrange);
  wideQuery().addEventListener?.("change", arrange);
}

function refreshStatus() {
  const running = topStatus(), token = topSeq;
  statusKind = running.catch((e) => {
    if (token === topSeq) {
      document.getElementById("tb-status").replaceChildren(stat("fail", `資料狀態讀不到：${e.message}`));
      markData("fail");
    }
    return "fail";
  });
}

// 「讀取於 hh:mm」平常不占頂列：放在 ↻ 的 title、說明文字，以及資料狀態面板
let readAt = "";
const clock = (at) => taipeiTime(at.toISOString()).slice(6);
function setReadAt(at) {
  readAt = `讀取於 ${clock(at)}`;
  document.getElementById("refresh").title = readAt;
  document.getElementById("read-at").textContent = readAt;
  for (const n of document.querySelectorAll(".read-at-line")) n.textContent = readAt;
}

// ↻ 旁邊只有重讀途中與剛完成時才有字（空字串＝收掉）
function stamp(text, { flash = false, at = null } = {}) {
  const r = document.getElementById("reloaded");
  r.textContent = at ? `${text} ${clock(at)}` : text;
  // 手機頂列沒有位置另放一行：暫時蓋掉收盤日期那行（CSS 讀 --stamp）
  const box = document.getElementById("tb-status");
  box.toggleAttribute("data-stamp", !!text);
  box.style.setProperty("--stamp", JSON.stringify(r.textContent));
  r.classList.remove("flash");
  if (flash) {
    void r.offsetWidth;
    r.classList.add("flash");
  }
}

// ↻ 重新讀取：清掉快取後各區塊重算；舊畫面留著，新的算好才換上，數字從舊值滾到新值。
// 進行中圖示轉動、不能重複按；完成後顯示約 2 秒結果（數字沒變也要看得出按到了）
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let reloading = false, stampTimer = 0;
async function reloadAll() {
  if (reloading) return;
  const btn = document.getElementById("refresh"), say = document.getElementById("announce");
  let finished = false, broke = false;
  reloading = true;
  try {
    btn.setAttribute("aria-busy", "true");
    btn.setAttribute("aria-disabled", "true");
    clearTimeout(stampTimer);
    stamp("重新讀取中…");
    const started = performance.now();
    markReloaded(); // 重新讀取不重播進場
    clearCache();
    clearFugle();
    clearPrivate();
    clearPerformance();
    say.textContent = "";
    refreshStatus(); // 先算狀態，結論列要用
    const runs = blocks.map((run) => run());
    finished = await Promise.race([
      Promise.allSettled([statusKind, ...runs]).then(() => heroRest).then(() => true),
      wait(20000).then(() => false),
    ]);
    await wait(Math.max(0, 600 - (performance.now() - started)));
  } catch (e) {
    broke = true;
    console.error(e);
  } finally {
    btn.removeAttribute("aria-busy");
    btn.removeAttribute("aria-disabled");
    reloading = false;
  }
  const at = new Date();
  // 讀不到不一定是整塊錯誤框：卡片裡的失敗膠囊、提示、已實現的「讀不到」也算
  const failed = [...home.querySelectorAll(".notice, .stat.s-fail, .st-fail, .hero-facts .muted")]
    .some((n) => !n.closest(".a-states") && (n.matches(".err, .s-fail, .st-fail") || n.textContent.includes("讀不到")));
  const partly = broke || !finished || failed || offlineSources().length > 0;
  setReadAt(at);
  stamp(!finished && !broke ? "▲ 還在讀取" : partly ? "▲ 部分讀不到" : "✓ 已更新", { flash: true, at });
  stampTimer = setTimeout(() => stamp(""), 2200);
  const total = document.querySelector('[data-check="total"] .sr-only')?.textContent;
  say.textContent = !total ? "重新讀取完成，投資帳戶讀不到。" : `${partly ? "部分資料讀不到。" : "已更新："}投資帳戶 ${total}`;
}

initShell({ reload: reloadAll, openDataStatus });
document.addEventListener("refresh-request", reloadAll); // 台股盤中卡的「↻ 更新」
window.addEventListener("online", updateOffline);
window.addEventListener("offline", updateOffline);
hello();
render();
setReadAt(new Date());
if (location.hash === "#data-status") setTimeout(openDataStatus, 0);
