// 試算（原「資金」頁，2026-11-17 改名；docs/ASSETS_PAGE.md）：小豬撲滿、20 年後、和巴菲特的差距、財富自由計算機、生命週期試算。
// 現金的來去（現金與投入）和實際的資產變化搬到「資產」頁（pages/assets.js）。都在瀏覽器計算，只是試算，不是投資建議。
// 版面與互動照 docs/DESIGN.md 10.4：卡片只建一次，拉滑桿時只改變動的字與數字（句子裡的數字是各自的小節點），圖用總覽那套自畫 SVG。
import { loadTrades, loadDividends, loadDaily, loadIndex, loadDca, loadSettings } from "../data.js";
import { dcaFor } from "../discipline.js";
import { depositNote } from "../cash.js";
import {
  monthlyReturns, describeBacktest, rollingWindows, blockSample, SAMPLE_PATHS, principalLine,
  pathGrowth, requiredMonthly, hitProbability, monthsToTarget, rollingRequired,
  lifecycleSpan, lifecycleSpend, lifecycleRun,
} from "../backtest.js";
import { loadPortfolio } from "../portfolio.js";
import { loadPerformance, XIRR_SHORT } from "../perf.js";
import { el, twd, pct, int, isNum, taipeiToday, extLink, shortDate, tone, slashDates, amt, mask } from "../fmt.js";
import { card, pageHeader, notice } from "../ui.js";
import { beginPage, number, roll, reduced, lifetime, retireLife, segmented } from "../motion.js";
import { section, endPage, fold, dlist } from "./v2_parts.js";
import { lineChart } from "./home_v2_charts.js";
import { FUNDS as F, NAMES } from "../config.js";

// 官方說明（2026-11-07 確認網址有效）
const LINKS = {
  bengen: "https://www.financialplanningassociation.org/sites/default/files/2021-04/MAR04%20Determining%20Withdrawal%20Rates%20Using%20Historical%20Data.pdf",
  twseDividend: "https://www.twse.com.tw/zh/ETFortune/dividendList",
  nhi: "https://www.nhi.gov.tw/ch/cp-3283-34642-2589-1.html",
};

// 滑桿拉到哪裡：重新讀取、換頁回來停在原本的位置（只放記憶體，不寫 localStorage；年齡另外照舊存在瀏覽器）。沒拉過的不記，跟著預設值
const freshKept = () => ({ future: {}, fire: { w: {} }, life: {} });
let kept = freshKept();
export const forgetCalc = () => { kept = freshKept(); }; // 測試用

export function render(root, ctx = {}) {
  beginPage({ first: ctx.first, reload: ctx.reload });
  const view = new AbortController(), boxes = [];
  root.append(pageHeader("試算", "小豬撲滿、20 年後、和巴菲特比、財富自由要多少、一輩子夠不夠花，都是試算，不是預測，也不是投資建議。現金的來去和實際的資產變化在「資產」頁。"));
  const grid = el("div", { class: "pg calc-pg" });
  root.append(grid);
  const env = { signal: view.signal, reload: !!ctx.reload };
  const add = (build, label, lines) => boxes.push(section(grid, () => build(env), { signal: view.signal, cls: "c12", label, lines }));
  add(piggyCard, "讀取小豬撲滿…", 6);
  add(futureCard, "計算 20 年後…", 8);
  add(buffettCard, "計算和巴菲特的差距…", 5);
  add(fireCard, "計算財富自由…", 8);
  add(lifeCard, "計算生命週期…", 8);
  return () => endPage(view, boxes);
}

// ── 試算工具（年報酬換成等值月報酬，每月月底投入）──
const mRate = (r) => Math.pow(1 + r, 1 / 12) - 1;
export function fv(pv, pmt, r, months) {
  const m = mRate(r), g = Math.pow(1 + m, months);
  return pv * g + (m ? pmt * (g - 1) / m : pmt * months);
}
function monthsToReach(target, pv, pmt, r) {
  if (pv >= target) return 0;
  const m = mRate(r);
  let v = pv;
  for (let n = 1; n <= 1200; n++) {
    v = v * (1 + m) + pmt;
    if (v >= target) return n;
  }
  return null;
}
// 年數只寫到整數（R11：不用 18.3 年這種精細數字營造確定感）
const yearsText = (n) => (n == null ? "100 年以上" : n < 12 ? `${n} 個月` : `${Math.round(n / 12)} 年`);
export const wan = (v) => (v >= 1e4 ? mask(v, `${(v / 1e4).toFixed(v >= 1e6 ? 0 : 1)} 萬`) : twd(v));
const percent = (v) => pct(v, 1, false);

function store(k, v) {
  try {
    if (v === undefined) return JSON.parse(localStorage.getItem(k) || "null");
    localStorage.setItem(k, JSON.stringify(v));
  } catch {
    return null;
  }
}

// 每月投入金額：帳本「定投金額」這個月的金額（讀不到用 config 的 3,000，known 是 false）
async function monthlyDeposit() {
  const dca = await loadDca().catch(() => null);
  return { amount: dcaFor(dca, taipeiToday().slice(0, 7)), known: !!dca };
}

// 總資產＝持倉市值＋可用資金。缺匯率、某檔價格或可用資金時 complete 是 false、missing 列出缺什麼，
// value 只加讀得到的部分（部分資產）；只有帳本寫的是 0 才算 0。
// 判斷用 loadPortfolio() 既有的 warnings 與每檔的台幣市值（portfolio.js 之後會另外回傳 complete、missing）
async function totalAssets() {
  const [pf, st] = await Promise.all([loadPortfolio(), loadSettings().then((v) => ({ v }), (e) => ({ e }))]);
  const missing = [];
  const noFx = pf.positions.filter((p) => !p.error && p.market === "us" && !isNum(p.mvTwd));
  if (noFx.length) missing.push(`美元兌台幣匯率（${noFx.map((p) => p.code).join("、")} 沒算進來）`);
  for (const p of pf.positions) {
    if (p.error) missing.push(`${p.code} 的價格`);
    else if (!isNum(p.mvTwd) && !noFx.includes(p)) missing.push(`${p.code} 的市值`);
  }
  if (pf.warnings?.length && !missing.length) missing.push(...pf.warnings);
  const pool = st.v?.pool;
  if (!isNum(pool)) missing.push(st.e ? "可用資金（帳本「設定」讀不到）" : "可用資金（帳本「設定」沒有數字）");
  return { value: pf.totals.mvTwd + (isNum(pool) ? pool : 0), complete: !missing.length, missing };
}
const missingText = (t) => t.missing.join("；");
// 缺資料時的說明：主值標「部分資產」並列出缺什麼，衍生試算停算
const partialNotice = (t, stopped, list = true) => notice("warn",
  list && el("strong", {}, "部分資產"), list && `，缺：${missingText(t)}。`,
  `缺的部分沒有算進來，這不是完整的總資產；${stopped}。重新整理再試一次，資料齊了就會照常計算。`);

// ── 局部更新用的小元件 ──
// 一段會跟著滑桿變的文字。set([字串 | [數值或數值陣列, 格式(…數值)], …])：結構沒變時只改字、數字從畫面上的值滾到新值
function liveText(tag, attrs, key) {
  const node = el(tag, attrs);
  let shape = null, slots = [];
  node.set = (parts) => {
    const next = parts.map((p) => (Array.isArray(p) ? "n" : "t")).join("");
    const spec = (p) => [[].concat(p[0]), (v) => p[1](...v)];
    if (next !== shape) {
      shape = next;
      slots = parts.map((p, i) => (Array.isArray(p) ? number(`${key}.${i}`, ...spec(p), { still: true }) : document.createTextNode(p)));
      node.replaceChildren(...slots);
      return;
    }
    parts.forEach((p, i) => {
      if (Array.isArray(p)) roll(slots[i], `${key}.${i}`, ...spec(p));
      else if (slots[i].nodeValue !== p) slots[i].nodeValue = p;
    });
  };
  return node;
}
// 有條件才出現的段落：插入或移除（不用 hidden，藏著的字不該在頁面文字裡）。
// here() 是放進版面的內容（一個記號，該出現時連段落一起）；show() 之後在記號前面插入或移除
function slotFor(node) {
  const anchor = document.createComment("");
  let on = false;
  return {
    here: () => (on ? [node, anchor] : [anchor]),
    show(next) {
      on = next;
      if (!on) node.remove();
      else if (anchor.parentNode && !node.parentNode) anchor.before(node);
    },
  };
}
// 滑桿旁的字立刻換；結果合併成每一格最多算一次。上一次實際算超過 100ms 的滑桿，拖的時候只換旁邊的字，放開才算
export const SLOW_MS = 100;
function recalc(apply, signal, cost = 0) {
  let raf = 0, timer = 0, dirty = false;
  const cancel = () => {
    cancelAnimationFrame(raf);
    clearTimeout(timer);
    raf = timer = 0;
  };
  const run = () => {
    cancel();
    if (!dirty || signal.aborted) return;
    dirty = false;
    const t = performance.now();
    apply();
    cost = performance.now() - t;
  };
  signal.addEventListener("abort", cancel, { once: true });
  return {
    input() {
      dirty = true;
      if (cost > SLOW_MS || raf || signal.aborted) return;
      raf = requestAnimationFrame(run);
      timer = setTimeout(run, 100); // 背景分頁不跑 requestAnimationFrame
    },
    change: run,
  };
}

// 滑桿＋數值。calc：{ apply, signal, cost }；onInput 只記狀態，重算交給 recalc
function range(label, { min, max, step, value, fmt }, onInput, calc) {
  const out = el("output", { "aria-live": "off" }, fmt(value)); // 滑桿自己會念 aria-valuetext，這裡再念就兩次
  const input = el("input", { type: "range", min, max, step, value, "aria-label": label, "aria-valuetext": fmt(value) });
  const show = (v) => {
    out.textContent = fmt(v);
    input.setAttribute("aria-valuetext", fmt(v));
  };
  const queue = recalc(calc.apply, calc.signal, calc.cost);
  input.addEventListener("input", () => {
    show(Number(input.value));
    onInput(Number(input.value));
    queue.input();
  });
  input.addEventListener("change", queue.change);
  const node = el("label", { class: "rng" }, el("span", {}, label), input, out);
  node.set = (v) => { // 程式帶動的（不觸發 input）
    input.value = v;
    show(v);
  };
  return node;
}

// ── 小豬撲滿 ──
async function piggyCard({ reload }) {
  const dep = await monthlyDeposit();
  const [tot, trades] = await Promise.all([totalAssets(), loadTrades().catch(() => [])]);
  const total = tot.value;
  const B = F.bucket;
  const full = Math.max(0, Math.floor(total / B));
  const fill = Math.min(1, Math.max(0, (total - full * B) / B));
  // 這台裝置上次打開時的交易筆數與撲滿數（第一次打開不播動畫）。
  // 資料不完整時不更新撲滿數，免得補齊後被誤判成「剛裝滿一隻」
  const prev = store("piggy.seen");
  store("piggy.seen", { trades: trades.length, bucket: tot.complete ? full : prev?.bucket ?? null });
  const newTrades = prev ? Math.max(0, trades.length - prev.trades) : 0;
  const crossed = tot.complete && prev?.bucket != null && full > prev.bucket;
  const motion = !reduced();

  const pig = pigSvg(fill);
  if (motion && !reload) pig.classList.add("grow"); // 填色只在換頁進場時長出來，重新讀取不重播
  const stage = el("div", { class: "pig-stage" }, pig);
  if (motion && newTrades) stage.append(...coins(Math.min(newTrades, 5)));
  if (motion && crossed) stage.append(fireworks());
  const eta = F.scenarios.map((r) => `${Math.round(r * 100)}% 約 ${yearsText(monthsToReach((full + 1) * B, total, dep.amount, r))}`);
  const note = (text) => el("div", { class: "pig-note" }, el("span", { "aria-hidden": "true" }, "✓ "), text);
  const trade = newTrades > 0 && note(`上次打開後有 ${newTrades} 筆新交易${motion ? "" : "（已關閉動畫）"}`);
  const hero = (...children) => el("section", { class: "card hero piggy" }, el("h2", {}, "小豬撲滿"), el("div", { class: "pig-lay" }, stage, el("div", { class: "pig-text" }, children)));
  if (!tot.complete) {
    return hero(
      el("div", { class: "hero-value partial" }, twd(total)),
      el("div", {}, el("span", { class: "badge b-warn" }, "部分資產"), ` 缺：${missingText(tot)}`),
      trade,
      partialNotice(tot, "撲滿進度和裝滿要多久先不算", false));
  }
  return hero(
    el("div", { class: "hero-value" }, twd(total)),
    el("div", { class: "small" }, `第 ${full + 1} 隻撲滿：${twd(total - full * B)}／${amt(B)}（${percent(fill * 100)}）${full ? `・已經裝滿 ${full} 隻` : ""}`),
    trade,
    crossed && note(`恭喜裝滿第 ${full} 隻！換下一隻。`),
    el("p", {}, "裝的是總資產（持倉市值＋可用資金），市場跌時撲滿也會變少。"),
    el("p", { class: "small" }, `照每月 ${amt(dep.amount)} 元${depositNote(dep)}裝滿這一隻，用固定年報酬試算：${eta.join("、")}。`));
}

function pigSvg(fill) {
  const NS = "http://www.w3.org/2000/svg";
  const n = (tag, a) => {
    const x = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(a)) x.setAttribute(k, v);
    return x;
  };
  const svg = n("svg", { viewBox: "0 0 220 160", class: "pig", role: "img", "aria-label": `撲滿裝了 ${Math.round(fill * 100)}%` });
  const id = `pigclip${Math.random().toString(36).slice(2, 8)}`;
  const clip = n("clipPath", { id });
  clip.append(n("ellipse", { cx: 105, cy: 88, rx: 72, ry: 52 }));
  const defs = n("defs", {});
  defs.append(clip);
  const top = 36, h = 104; // 身體上下緣
  const level = n("g", { "clip-path": `url(#${id})` });
  level.append(n("rect", { x: 30, y: top + h * (1 - fill), width: 150, height: h * fill + 2, class: "pig-fill" }));
  svg.append(defs,
    n("rect", { x: 55, y: 125, width: 14, height: 22, rx: 4, class: "pig-leg" }), n("rect", { x: 140, y: 125, width: 14, height: 22, rx: 4, class: "pig-leg" }),
    n("path", { d: "M34 82 q-14 -6 -10 -18 q4 -8 12 0", class: "pig-tail" }),
    n("ellipse", { cx: 105, cy: 88, rx: 72, ry: 52, class: "pig-body" }),
    level,
    n("ellipse", { cx: 105, cy: 88, rx: 72, ry: 52, class: "pig-outline" }),
    n("path", { d: "M128 44 l12 -22 l10 26 z", class: "pig-body pig-outline" }),
    n("ellipse", { cx: 180, cy: 92, rx: 16, ry: 13, class: "pig-body pig-outline" }),
    n("circle", { cx: 175, cy: 91, r: 2.5, class: "pig-dark" }), n("circle", { cx: 185, cy: 91, r: 2.5, class: "pig-dark" }),
    n("circle", { cx: 150, cy: 70, r: 4, class: "pig-dark" }),
    n("rect", { x: 88, y: 37, width: 34, height: 6, rx: 3, class: "pig-dark" }));
  return svg;
}

function coins(k) {
  return Array.from({ length: k }, (_, i) => el("span", { class: "coin", "aria-hidden": "true", style: { animationDelay: `${i * 0.35}s`, left: `${44 + (i % 3) * 3}%` } }, "$"));
}
function fireworks() {
  const box = el("div", { class: "fw", "aria-hidden": "true" });
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    box.append(el("i", { style: { "--dx": `${Math.cos(a) * 90}px`, "--dy": `${Math.sin(a) * 70}px`, animationDelay: `${(i % 4) * 0.08}s` } }));
  }
  return box;
}

// ── N 年後（歷史回測推算，docs/FUNDS_BACKTEST.md）──
// 把加權報酬指數歷史上的月報酬，套在現在的總資產與每月定投上：一是歷史上真的發生過（每個月都當起點的滾動區間），
// 二是區塊抽樣（隨機接出 2,000 條路徑，取第 10、50、90 百分位）。算法在 backtest.js，這裡只負責畫面
const ymText = (ym) => ym.replace("-", "/");
const PCT_ROWS = [["p10", "偏差的情況（第 10 百分位）"], ["p50", "中間（中位數）"], ["p90", "偏好的情況（第 90 百分位）"]];

// 圖（DESIGN 10.4）：中間用品牌色實線，第 10、90 百分位石墨灰細線，本金中性灰虛線；不用紅綠
const LOOKS = [{ color: "var(--ink-2)", thin: true }, { color: "var(--brand)" }, { color: "var(--ink-2)", thin: true }];
const axisText = (v) => mask(v, v >= 1e8 ? `${+(v / 1e8).toFixed(1)} 億` : v >= 1e4 ? `${+(v / 1e4).toFixed(1)} 萬` : int(v));
const CHART_FMT = { axis: axisText, value: wan, end: wan };

// 「N 年後」的圖資料（lineChart 的 get() 回傳值）。rows：[{ label, line, v }]（偏差、中間、偏好；line 是第 0 年到第 N 年）；
// principal：投入本金逐年累積
export function futureData(rows, principal) {
  const years = rows[0].line.length - 1;
  return {
    diff: false, every: 1,
    series: [...rows.map((x, i) => ({ name: x.label, ...LOOKS[i] })),
      { name: "投入本金", color: "var(--control-line)", dashed: true, end: (v) => `本金 ${wan(v)}` }],
    points: Array.from({ length: years + 1 }, (_, y) => ({ date: y, values: [...rows.map((x) => x.line[y]), principal[y]] })),
    summary: `今天到 ${years} 年後的總資產推算：${rows.map((x) => `${x.label} ${wan(x.v)}`).join("、")}、投入本金 ${wan(principal[years])}。`,
  };
}
export const FUTURE_X = { x: (p) => (p.date ? `${p.date} 年` : "今天"), xName: "第幾年", xUnit: "年" };

// 生命週期的圖資料：橫軸是年齡、退休那一年畫直線、縱軸上限 max（超過的截掉、末端寫「↑」）
export function lifeData(rows, { now, retire, life, max }) {
  const atRetire = retire - now;
  return {
    diff: false, every: 1, max,
    marks: [{ i: atRetire, label: "退休" }],
    series: rows.map((x, i) => ({ name: x.label, ...LOOKS[i] })),
    points: rows[0].line.map((_, y) => ({ date: now + y, values: rows.map((x) => x.line[y]) })),
    summary: `${now} 歲到 ${life} 歲的資產（今天的購買力），${retire} 歲退休。`
      + `${rows.map((x) => `${x.label}：退休時 ${wan(x.line[atRetire])}、${life} 歲 ${wan(x.v)}`).join("、")}。`,
  };
}
export const LIFE_X = { x: (p) => `${p.date} 歲`, xName: "年齡", xUnit: "年" };

const chartOf = (label, get, x, signal) => lineChart({ get, label, height: 220, signal, fmt: { ...CHART_FMT, ...x } });
const disposeChart = (chart) => chart?.node.querySelector(".ch-wrap")?._dispose();

// 「N 年後」與「財富自由試算」兩張回測卡共用的註腳：回測期間、代表性、不含費用與稅、沒扣通膨、偏樂觀、過去不代表未來。
// samplingNote 是各卡自己對抽樣方式的說明，extra 是各卡自己的補充（字串陣列）；
// realInfl 有值（生命週期試算）時，「沒有扣通膨」那行換成「金額換成今天的購買力」
function backtestNotes(bt, samplingNote, extra = [], { realInfl = null, inflLine = null, optimism = true } = {}) {
  return el("ul", { class: "notes" },
    el("li", { class: "tiny" }, `回測期間 ${ymText(bt.from)}～${ymText(bt.to)}（${bt.months} 個月）：這段期間加權報酬指數年化 ${pct(bt.annualized * 100, 1, false)}、`
      + `最大回落 ${pct(bt.maxDrawdown * 100, 1, false)}${bt.drawdown ? `（${ymText(bt.drawdown.peak)} 高點到 ${ymText(bt.drawdown.trough)}）` : ""}。月報酬取每個月最後一個交易日的收盤。`),
    el("li", { class: "tiny" }, "用加權報酬指數（含股利）代表整個組合：009816、00981A 上市太短沒有足夠的歷史，美股部位也用同一條近似。"),
    el("li", { class: "tiny" }, "指數不含 ETF 的費用與稅（管理費、證交稅、股利所得稅等），實際報酬會比指數低一些。"),
    el("li", { class: "tiny" }, inflLine ?? (realInfl == null ? "沒有扣通膨：金額是名目的，未來的錢購買力比較低。"
      : `金額換成今天的購買力（年通膨假設 ${(realInfl * 100).toFixed(1)}%）：退休後的花費每年跟著通膨調高，每月投入固定不變。`)),
    optimism && el("li", { class: "tiny" }, `這段期間台股表現很好（指數年化 ${pct(bt.annualized * 100, 1, false)}），用它推算偏樂觀。過去不代表未來。`),
    el("li", { class: "tiny" }, samplingNote),
    extra.map((t) => el("li", { class: "tiny" }, t)));
}
const NOTES_TITLE = "回測怎麼做、有哪些限制";
// 年數超過歷史長度時，滾動區間湊不出來，抽樣推估也只是把歷史重新排列延伸出來的
const beyondNote = (bt) => el("p", { class: "tiny" }, `超過歷史長度（約 ${bt.years.toFixed(1)} 年）的年數只有抽樣推估，是把歷史重新排列延伸出來的，參考價值更低。`);

// 每一格的小字：其中獲利（期末低於本金時寫「比本金少」；四捨五入後是 0 的算「其中獲利 NT$0」）與約投入本金的幾倍
export function splitNote(value, principal) {
  const gain = value - principal;
  return `${Math.round(gain) < 0 ? "比本金少" : "其中獲利"} ${wan(Math.abs(Math.round(gain) || 0))}・約投入本金的 ${(value / principal).toFixed(1)} 倍`;
}

// 一格情境：標題、大數字、小字
function scenItem(title, key, sub = true) {
  const value = liveText("div", { class: "scen-v" }, `${key}.v`);
  const note = sub ? liveText("div", { class: "tiny" }, `${key}.n`) : null;
  return { value, note, node: el("div", { class: "scen-item" }, el("div", { class: "tiny" }, title), value, note) };
}

async function futureCard({ signal }) {
  const tot = await totalAssets();
  // 起始本金不完整就不算：拿部分資產算出來的 20 年後看起來完整，其實偏低或偏高
  if (!tot.complete) return card("20 年後", partialNotice(tot, "20 年後的試算要從完整的總資產開始，所以先不算"));
  const pv = tot.value;
  const [dep, series] = await Promise.all([monthlyDeposit(), loadIndex("TAIEX_TR")]);
  const rets = monthlyReturns(series);
  const bt = describeBacktest(series);
  if (!bt || !rets.length) return card("20 年後", notice("warn", "加權報酬指數的歷史資料不夠，這張卡先不算。"));
  const life = lifetime(signal);
  const state = { pmt: kept.future.pmt ?? dep.amount, years: kept.future.years ?? 20, real: kept.future.real ?? true };

  const principal = scenItem("投入本金", "calc.future.principal");
  const scens = PCT_ROWS.map(([k, label]) => scenItem(label, `calc.future.${k}`));
  const beyond = slotFor(beyondNote(bt));
  const total = liveText("p", { class: "small" }, "calc.future.total");
  const history = liveText("p", { class: "small" }, "calc.future.history");
  const smallText = liveText("span", {}, "calc.future.small");
  const small = slotFor(notice("warn", el("strong", {}, "樣本太少"), smallText));

  let model = null;
  // 今天的購買力（預設）：第 t 年的名目金額 ÷ (1 + 年通膨)^t，通膨用財富自由試算同一個假設（FIRE_INFL）。每月投入是固定的名目金額，
  // 所以投入本金也要把每一筆換成當時的購買力。名目金額是原本的算法。百分位數與換算是同一個函式，先換算再排序結果相同
  const defl = (t) => Math.pow(1 + FIRE_INFL, -t);
  const compute = () => {
    const n = state.years * 12, real = state.real;
    const dn = real ? defl(state.years) : 1;
    const realPrincipal = pv + state.pmt * Array.from({ length: n }, (_, m) => defl((m + 1) / 12)).reduce((a, b) => a + b, 0);
    const s0 = blockSample(rets, n, pv, state.pmt, real ? { floor: realPrincipal / dn } : {});
    const past0 = rollingWindows(rets, n, pv, state.pmt);
    const scale = (o, f) => (o ? { ...o, value: o.value * f } : o);
    const s = !real ? s0 : {
      ...s0, principal: realPrincipal,
      final: Object.fromEntries(Object.entries(s0.final).map(([k, v]) => [k, v * dn])),
      yearly: s0.yearly.map((y) => ({ year: y.year, ...Object.fromEntries(["p10", "p50", "p90"].map((k) => [k, y[k] * defl(y.year)])) })),
    };
    model = {
      n, s,
      rows: PCT_ROWS.map(([k, label]) => ({ label, v: s.final[k], line: [pv, ...s.yearly.map((y) => y[k])] })),
      principal: real
        ? Array.from({ length: state.years + 1 }, (_, y) => pv + state.pmt * Array.from({ length: y * 12 }, (_, m) => defl((m + 1) / 12)).reduce((a, b) => a + b, 0))
        : principalLine(pv, state.pmt, state.years),
      past: !real || past0.count === 0 ? past0 : { ...past0, worst: scale(past0.worst, dn), best: scale(past0.best, dn), median: past0.median * dn },
    };
  };
  let heading = null, chart = null;
  const paint = () => {
    const { n, s, rows, past } = model;
    if (heading) heading.textContent = `${state.years} 年後`;
    principal.value.set([[s.principal, wan]]);
    principal.note.set([`現在的總資產 ${twd(pv)} ＋ 每月 ${twd(state.pmt)} × ${n} 個月${state.real ? "，每一筆換成今天的購買力" : ""}`]);
    unit.textContent = state.real
      ? `下面的金額是今天的購買力（年通膨假設 ${(FIRE_INFL * 100).toFixed(1)}%，和財富自由試算相同）：把未來的錢換算成今天買得到的東西。`
      : `下面的金額是 ${state.years} 年後的名目金額，沒有扣通膨：未來的錢購買力比較低。`;
    rows.forEach((x, i) => {
      scens[i].value.set([[x.v, wan]]);
      scens[i].note.set([[[x.v, s.principal], splitNote]]);
    });
    beyond.show(state.years > bt.years);
    total.set([`投入本金合計${state.real ? "（今天的購買力）" : ""} `, [s.principal, twd], `（現在的總資產 ${twd(pv)} ＋ 每月 ${twd(state.pmt)} × ${n} 個月）；期末低於投入本金的機率 `,
      [s.below * 100, percent], `（${int(s.paths)} 條路徑裡有 ${int(Math.round(s.below * s.paths))} 條）。`]);
    history.set(past.count === 0
      ? [`歷史資料只有約 ${bt.years.toFixed(1)} 年，湊不出 ${state.years} 年的連續區間。`]
      : [`每個月都當一次起點、各投 ${state.years} 年，共 ${past.count} 個起點：最差 `, [past.worst.value, wan], `（${ymText(past.worst.start)} 開始）、中位數 `,
        [past.median, wan], "、最好 ", [past.best.value, wan], `（${ymText(past.best.start)} 開始）。`]);
    small.show(past.count > 0 && past.small);
    smallText.set([`：只有 ${past.count} 個起點，而且彼此高度重疊（相鄰起點的 ${state.years} 年幾乎是同一段歷史），只能當參考。`]);
  };
  compute();
  chart = chartOf("總資產推算", () => futureData(model.rows, model.principal), FUTURE_X, life.signal);
  const calc = {
    signal: life.signal,
    apply: () => {
      compute();
      paint();
      chart.update();
    },
  };
  const unit = el("p", { class: "small" });
  const modes = segmented([["real", "今天的購買力"], ["nominal", "名目金額"]], state.real ? "real" : "nominal", (key) => {
    state.real = kept.future.real = key === "real";
    calc.apply();
  }, "金額的表示方式", { signal: life.signal });
  const c = card("20 年後",
    el("p", {}, "用加權報酬指數的歷史回測推算，不是預測。"),
    range("每月投入", { min: 0, max: 30000, step: 500, value: state.pmt, fmt: (v) => twd(v) }, (v) => { state.pmt = kept.future.pmt = v; }, calc),
    range("年數", { min: 5, max: 30, step: 1, value: state.years, fmt: (v) => `${v} 年` }, (v) => { state.years = kept.future.years = v; }, calc),
    el("div", { class: "row calc-modes" }, el("span", { class: "small" }, "金額用："), modes),
    unit,
    // 樣本短、這段期間台股表現好：結論旁邊就要看得到，不收在註腳裡（Duet 檢查 D4）
    el("p", { class: "small" }, `樣本只有台股 ${bt.from.slice(0, 4)} 年後約 ${Math.round(bt.years)} 年，這段期間表現很好，推算偏樂觀；過去不代表未來。`),
    el("div", { class: "scen" }, principal.node, scens.map((x) => x.node)),
    beyond.here(),
    total,
    el("div", { class: "calc-chart" }, chart.legend, chart.node, chart.table),
    el("h3", {}, "歷史上真的發生過"),
    history,
    small.here(),
    el("p", {}, `從目前總資產 ${twd(pv)} 開始、每月月底投入。實際報酬每年不同，有的年份會虧損，結果不保證。`),
    fold(NOTES_TITLE, backtestNotes(bt,
      `「偏差、中間、偏好」是抽樣推估：從這段月報酬隨機接出和你選的年數一樣長的路徑（每次連續取 12 個月、超過結尾就接回開頭），共 ${SAMPLE_PATHS.toLocaleString("en-US")} 條，`
        + "取期末值的第 10、50、90 百分位；亂數種子固定，同樣的輸入每次結果相同。",
      [`每月投入預設是這個月的定投金額${depositNote(dep)}。不用你未滿 1 年的實際報酬推估。`],
      { optimism: false, inflLine: `金額可以切換成今天的購買力或名目金額（年通膨假設 ${(FIRE_INFL * 100).toFixed(1)}%）；每月投入是固定的名目金額，不隨通膨增加。` })));
  heading = c.querySelector("h2");
  paint();
  c._dispose = () => retireLife(life);
  return c;
}

// ── 和巴菲特的差距 ──
async function buffettCard() {
  const perf = await loadPerformance();
  const tr = await loadIndex("TAIEX_TR").catch(() => null);
  const B = F.buffett;
  const months = Math.round(perf.years * 12);
  // 同期加權報酬指數（第一筆投入到最後一個交易日）
  let bench = null;
  if (tr) {
    const at = (d) => [...tr].reverse().find((x) => x.date <= d)?.value;
    const a = at(perf.first), b = at(perf.last);
    if (a && b) bench = b / a - 1;
  }
  const ifRate = (r) => perf.flows.reduce((s, f) => s + f.amount * Math.pow(1 + r, (Date.parse(perf.last) - Date.parse(f.date)) / (365 * 86400000)), 0);
  const brkV = ifRate(B.brk), spxV = ifRate(B.spx);
  const under1 = perf.years < 1;
  const annual = (x) => Math.pow(1 + x, 1 / perf.years) - 1;
  const noBench = tr ? "沒有資料" : "讀不到";
  return card("和巴菲特的差距",
    dlist([
      under1
        ? [`你的累積報酬（已投入部位、${months} 個月，扣掉入金影響）`, pct(perf.twr * 100), null, tone(perf.twr * 100, 1)]
        : ["你的年化報酬（已投入部位，扣掉入金影響）", pct(annual(perf.twr) * 100)],
      under1
        ? ["同期台股加權報酬指數（含股利）", bench == null ? noBench : pct(bench * 100)]
        : ["同期台股加權報酬指數（含股利，年化）", bench == null ? noBench : pct(annual(bench) * 100)],
      [`波克夏 ${B.period} 年化`, pct(B.brk * 100, 1, false)],
      [`S&P 500 ${B.period} 年化`, pct(B.spx * 100, 1, false)],
      perf.xirr != null && ["照每筆錢投入時間與金額算的年化報酬（XIRR）", under1 ? `${pct(perf.xirr * 100)}（${XIRR_SHORT}）` : pct(perf.xirr * 100)],
    ]),
    under1 && el("p", {}, "投資未滿 1 年，上面主要比累積報酬；滿 1 年後改比年化報酬。XIRR 是年化數字，期間太短會被放大，只能參考。"),
    el("h3", {}, "如果每筆錢都有巴菲特的報酬"),
    dlist([
      ["你的持倉現值（台股收盤、美股換台幣，不含可用資金）", twd(perf.value)],
      perf.divTotal > 0 && ["加上已領的台股 ETF 股利（稅前）", twd(perf.value + perf.divTotal)],
      [`每筆都照波克夏 ${pct(B.brk * 100, 1, false)}`, twd(brkV)],
      [`每筆都照 S&P 500 ${pct(B.spx * 100, 1, false)}`, twd(spxV)],
    ]),
    el("p", {}, "巴菲特的數字是 60 年的平均，短期拿來比只是好玩，不代表你該期待這個報酬。"),
    fold("怎麼算與出處", el("p", { class: "tiny" }, `你的報酬只算已投入的持股（不含可用資金）：時間加權報酬，台股 ETF 含現金股利、美股價格之外只算帳本「其他入帳」記的配息與手續費折抵（沒記的那幾天會少算一點）；組合有美股，跟台股大盤的差距也包含台美配置與匯率。`
      + `算法與假設見資產頁「投資報酬率對比較標的」。出處：${B.source}（${B.period} 每股市值年化與 S&P 500 含股利年化）。投入金額 ${twd(perf.invested)}，算到 ${slashDates(perf.last)}。`)));
}

// ── 財富自由試算（改進報告 R11）──
// 兩種問題分開算：「以歷史配息率估算的稅前現金流」（高股息 ETF 近 12 個月配息 ÷ 最新收盤，股價跌時這個比率會變高、
// 配息也會變）與「退休可持續提領」（4% 法則的提領率）。通膨是使用者可調的假設（預設年 2%），金額可以用今天的購買力
// 或未來的名目金額表示。「多久存到」「每月要投」改用加權報酬指數的歷史回測（backtest.js，docs/FUNDS_BACKTEST.md 第二部分），
// 寫成「中間（偏好的情況、偏差的情況）」與達標機率；目標金額與配息率的算法不變。
export const FIRE_INFL = 0.02;
export const FIRE_RULES = [[0.04, "4%", "Bengen：退休 30 年"], [0.035, "3.5%", "退休更久或更保守（情境假設）"], [0.03, "3%", "很保守（情境假設）"]];
export const FIRE_CUTS = [[0, "配息維持近 12 個月的水準"], [0.2, "配息減少 2 成"], [0.4, "配息減少 4 成"]];

// 高股息 ETF 的加權配息率：沒有配息率的不默默排除，回傳 missing 讓畫面標「不是完整組合」
export function weightedYield(etfs, weights) {
  const used = etfs.filter((x) => isNum(x.yield) && x.yield > 0 && (weights[x.code] ?? 0) > 0);
  const missing = etfs.filter((x) => !(isNum(x.yield) && x.yield > 0)).map((x) => x.code);
  const sw = used.reduce((s, x) => s + weights[x.code], 0);
  return { yield: sw ? used.reduce((s, x) => s + (weights[x.code] / sw) * x.yield, 0) : null, used: used.map((x) => x.code), missing };
}

// 需要的本金（名目）：每月想領（今天的錢）照通膨漲到 months 個月後，再除以年提領率／配息率
export const needAt = (monthly, rate, infl, months) => (monthly * 12 * Math.pow(1 + infl, months / 12)) / rate;

// 固定年報酬的舊算法（頁面已改用回測，monthsToNeed 與 yearsRange 只留給 tests/web/fire.html 當對照）。
// 幾個月後存到（目標跟著通膨變大）；每月月底投入固定金額。100 年內到不了回傳 null
export function monthsToNeed(monthly, rate, infl, pv, pmt, r) {
  const m = mRate(r);
  let v = pv;
  for (let n = 0; n <= 1200; n++) {
    if (n) v = v * (1 + m) + pmt;
    if (v >= needAt(monthly, rate, infl, n)) return n;
  }
  return null;
}

// 多情境寫成區間：年數取整數（下限無條件捨去、上限無條件進位），到不了寫「100 年以上」
export function yearsRange(list) {
  const ys = list.filter((n) => n != null).map((n) => n / 12);
  if (!ys.length) return "100 年以上";
  if (ys.length === list.length && Math.max(...ys) === 0) return "已達到";
  const lo = Math.floor(Math.min(...ys)), hi = Math.ceil(Math.max(...ys));
  const top = ys.length < list.length ? "100 年以上" : `${hi} 年`;
  return lo === hi && ys.length === list.length ? `約 ${lo} 年` : `約 ${lo} 年～${top}`;
}

const monthsText = (m) => (m === Infinity ? "100 年以上" : m === 0 ? "已達到" : m < 12 ? `${Math.round(m)} 個月` : `${Math.round(m / 12)} 年`);
// 「中間 X（偏好的情況 Y、偏差的情況 Z）」：第 10 百分位是偏好的情況（投得少、存得快），第 90 是偏差的情況
const spread = (a, f) => ["中間 ", [a.p50, f], "（偏好的情況 ", [a.p10, f], "、偏差的情況 ", [a.p90, f], "）"];

// 一個情境一塊（手機上不用左右捲表格）：需要本金、多久存到、N 年存到每月要投、照現在每月投的達標機率
function fireRow(label, key, none) {
  const sub = el("span", { class: "tiny" });
  const cells = [0, 1, 2, 3].map((i) => ({ k: el("span", { class: "k" }), v: liveText("span", { class: "v" }, `${key}.${i}`) }));
  const grid = el("div", { class: "pos-grid" }, cells.map((c) => el("div", {}, c.k, c.v)));
  const empty = el("div", { class: "small" }, none);
  const past = liveText("p", { class: "tiny" }, `${key}.past`);
  const node = el("div", { class: "pos" }, el("div", {}, el("strong", {}, label), sub));
  return {
    node, cells, past,
    sub: (text) => { sub.textContent = text ? `　${text}` : ""; },
    // on：這一列有沒有比率可算；history：要不要列「歷史上真的發生過」
    mode(on, history) {
      if (on) {
        empty.remove();
        if (!grid.parentNode) node.append(grid);
      } else {
        grid.remove();
        if (!empty.parentNode) node.append(empty);
      }
      if (!history) past.remove();
      else if (!past.parentNode) node.append(past);
    },
  };
}

async function fireCard({ signal }) {
  const tot = await totalAssets();
  // 起始本金不完整時，「需要本金」照算（跟目前資產無關），「多久存到」「每月要投」停算
  const pv = tot.complete ? tot.value : null;
  const dep = await monthlyDeposit();
  const div = await loadDividends().catch(() => null);
  // 高股息 ETF 近 12 個月實際配息 ÷ 最新收盤
  const etfs = await Promise.all(F.fire.etfs.map(async (c) => {
    const e = div?.etfs?.[c];
    const bars = await loadDaily("tw", c).catch(() => null);
    const close = bars?.at(-1)?.close;
    return { code: c, ttm: e?.ttm_cash, n: e?.ttm_count, close, date: bars?.at(-1)?.time, yield: e?.ttm_cash && close ? e.ttm_cash / close : null };
  }));
  // 歷史回測：讀不到指數時，「需要本金」照算，「多久存到」「每月要投」「達標機率」先不算
  const series = await loadIndex("TAIEX_TR").catch(() => null);
  const rets = series ? monthlyReturns(series) : [];
  const bt = series && rets.length ? describeBacktest(series) : null;
  const life = lifetime(signal);
  const k = kept.fire;
  const state = {
    monthly: k.monthly ?? F.fire.monthly, infl: k.infl ?? FIRE_INFL, real: k.real ?? true, pmt: k.pmt ?? dep.amount, years: k.years ?? 20,
    w: Object.fromEntries(etfs.map((x) => [x.code, k.w[x.code] ?? 1])),
  };
  // 路徑的 G、A 只跟年數有關：年數沒變就不重抽。多久存到只跟目標、每月投入、通膨有關，同樣的輸入算過就不再算
  let growth = null;
  const growthFor = (n) => (growth?.months === n ? growth : (growth = pathGrowth(rets, n)));
  const reach = new Map();
  const reachFor = (rate) => {
    const key = `${rate}|${state.monthly}|${state.infl}|${state.pmt}`;
    if (!reach.has(key)) {
      if (reach.size > 60) reach.clear();
      reach.set(key, monthsToTarget(rets, pv, state.pmt, (m) => needAt(state.monthly, rate, state.infl, m)));
    }
    return reach.get(key);
  };

  const none = div ? "沒有資料" : "讀不到";
  const ruleRows = FIRE_RULES.map(([r, label], i) => fireRow(`提領率 ${label}`, `calc.fire.rule${i}`, none));
  const cutRows = FIRE_CUTS.map(([cut, label], i) => fireRow(label, `calc.fire.cut${i}`, none));
  const fill = (row, rate) => {
    if (!isNum(rate) || rate <= 0) return row.mode(false, false);
    const n = state.years * 12;
    const need = needAt(state.monthly, rate, state.real ? 0 : state.infl, state.real ? 0 : n);
    const stop = pv == null ? "缺資料，先不算" : !bt ? "歷史資料讀不到，先不算" : null;
    // N 年後的名目目標（跟原本一樣：每個月跟著通膨長）
    const target = needAt(state.monthly, rate, state.infl, n);
    let reachV = [stop], payV = [stop], hitV = [stop], past = null;
    if (!stop) {
      const ga = growthFor(n);
      reachV = spread(reachFor(rate), monthsText);
      payV = spread(requiredMonthly(ga, pv, target), wan);
      hitV = [[hitProbability(ga, pv, state.pmt, target) * 100, percent]];
      // N 年不超過歷史長度而且起點夠多，才列「歷史上真的發生過」
      const r = state.years <= bt.years ? rollingRequired(rets, n, pv, target) : null;
      if (r && r.count > 0 && !r.small) {
        past = [`歷史上真的發生過（${r.count} 個起點，每個都從某個月開始連續 ${state.years} 年）：每月要投，最差 `, [r.worst.value, wan],
          `（${ymText(r.worst.start)} 開始）、中位數 `, [r.median, wan], "、最好 ", [r.best.value, wan], `（${ymText(r.best.start)} 開始）。`];
      }
    }
    row.mode(true, !!past);
    const labels = [state.real ? "需要本金（今天的購買力）" : `需要本金（${state.years} 年後名目）`, "多久存到",
      `${state.years} 年存到，每月要投`, `照現在每月投 ${twd(state.pmt)}，${state.years} 年內達標的機率`];
    [[[need, wan]], reachV, payV, hitV].forEach((parts, i) => {
      row.cells[i].k.textContent = labels[i];
      row.cells[i].v.set(parts);
    });
    if (past) row.past.set(past);
    return undefined;
  };
  const unit = () => (state.real ? "本金是今天的購買力（實質）" : `本金是 ${state.years} 年後的名目金額（照年通膨 ${(state.infl * 100).toFixed(1)}% 換算）`);

  const inflation = liveText("p", { class: "small" }, "calc.fire.inflation");
  const beyond = bt ? slotFor(beyondNote(bt)) : null;
  const missingNote = el("span");
  const missing = slotFor(notice("warn", missingNote));
  const ruleHow = el("p", { class: "tiny" }), cutHow = el("p", { class: "tiny" });
  const draw = () => {
    const wy = weightedYield(etfs, state.w);
    const later = Math.pow(1 + state.infl, state.years);
    inflation.set([`通膨是假設、不是預測：年 ${(state.infl * 100).toFixed(1)}% 的話，今天每月 ${twd(state.monthly)} 的購買力，${state.years} 年後每月要 `,
      [state.monthly * later, twd], "（名目）。"]);
    beyond?.show(state.years > bt.years);
    FIRE_RULES.forEach(([r, , sub], i) => {
      ruleRows[i].sub(sub);
      fill(ruleRows[i], r);
    });
    missing.show(wy.missing.length > 0);
    missingNote.textContent = `${wy.missing.join("、")} 沒有近 12 個月的配息率，${wy.used.length ? `下面只用 ${wy.used.join("、")} 算，不是三檔的完整組合。` : "先不算。"}`;
    FIRE_CUTS.forEach(([cut], i) => {
      cutRows[i].sub(isNum(wy.yield) ? `配息率 ${pct(wy.yield * (1 - cut) * 100, 2, false)}` : null);
      fill(cutRows[i], isNum(wy.yield) ? wy.yield * (1 - cut) : null);
    });
    ruleHow.textContent = `口徑：每月想領的是稅前金額；${unit()}；每月要投是名目的固定金額。提領率是退休第一年領起始資產的比例，之後每年照通膨調整領的金額。`
      + "「多久存到」「每月要投」用加權報酬指數的歷史回測抽樣推估，寫成「中間（偏好的情況、偏差的情況）」：偏好的情況是 2,000 條路徑裡第 10 百分位（投得少、存得快），"
      + "偏差的情況是第 90 百分位；目標金額每年照通膨變大。";
    cutHow.textContent = `口徑：配息率是稅前、名目（近 12 個月配息 ÷ 最新收盤）；${unit()}；每月要投是名目的固定金額。`
      + "用今天的購買力表示時，等於假設配息會跟著通膨增加；配息金額如果不變，"
      + `${state.years} 年後的購買力只剩約 ${Math.round((1 / later) * 100)}%。股價下跌時，用現價當分母的配息率會變高，看起來需要的本金變少，這不代表比較安全。`;
  };
  const started = performance.now();
  draw();
  const first = performance.now() - started; // 第一次算多久：想領、投入、通膨這三個滑桿跟它差不多重
  const heavy = { signal: life.signal, apply: draw, cost: first }, light = { signal: life.signal, apply: draw };
  const set = (key) => (v) => { state[key] = k[key] = v; };
  const modes = segmented([["real", "今天的購買力"], ["nominal", "未來的名目金額"]], state.real ? "real" : "nominal", (key) => {
    state.real = k.real = key === "real";
    draw();
  }, "本金的表示方式", { signal: life.signal });
  const okEtfs = etfs.filter((x) => isNum(x.yield));
  const c = card("財富自由試算",
    el("p", {}, "用加權報酬指數的歷史回測推算，不是預測。"),
    range("每月想領（今天的錢，稅前）", { min: 30000, max: 300000, step: 10000, value: state.monthly, fmt: (v) => twd(v) }, set("monthly"), heavy),
    range("每月投入", { min: 0, max: 30000, step: 500, value: state.pmt, fmt: (v) => twd(v) }, set("pmt"), heavy),
    range("幾年存到", { min: 5, max: 30, step: 1, value: state.years, fmt: (v) => `${v} 年` }, set("years"), light),
    range("年通膨（假設）", { min: 0, max: 5, step: 0.5, value: state.infl * 100, fmt: (v) => `${v.toFixed(1)}%` }, (v) => set("infl")(v / 100), heavy),
    el("div", { class: "row calc-modes" }, el("span", { class: "small" }, "本金用："), modes),
    !tot.complete && partialNotice(tot, "「需要本金」照算，「多久存到」和「每月要投」要從完整的總資產開始，所以先不算"),
    !bt && notice("warn", "加權報酬指數的歷史資料讀不到，「多久存到」「每月要投」「達標機率」先不算；重新整理再試一次。"),
    inflation,
    beyond?.here(),
    el("h3", {}, "退休可持續提領（4% 法則）"),
    ruleRows.map((r) => r.node),
    fold("這三列怎麼算", ruleHow),
    el("h3", {}, "以歷史配息率估算的稅前現金流（高股息 ETF）"),
    missing.here(),
    cutRows.map((r) => r.node),
    fold("這三列怎麼算", cutHow),
    okEtfs.length ? fold("高股息 ETF 近 12 個月配息（比例可調）", okEtfs.map((x) => el("div", { class: "etf-row" },
      range(`${x.code} ${NAMES[x.code] || ""}：配息率 ${pct(x.yield * 100, 2, false)}`,
        { min: 0, max: 100, step: 10, value: Math.round(state.w[x.code] * 100), fmt: (v) => `比重 ${v}` }, (v) => { state.w[x.code] = k.w[x.code] = v / 100; }, light),
      el("p", { class: "tiny" }, `${x.n} 次 ${x.ttm} 元／${shortDate(x.date)} 收盤 ${x.close}`))))
      : notice("info", div ? "高股息 ETF 沒有配息資料。" : "高股息 ETF 配息資料讀不到。"),
    el("p", { class: "small" }, pv == null ? "這是試算，不是投資建議。"
      : `從目前總資產 ${twd(pv)} 開始試算；每月投入預設是這個月的定投金額${depositNote(dep)}，可用滑桿改。這是試算，不是投資建議。`),
    fold("稅、限制與官方說明", [
      el("ul", { class: "notes" },
        el("li", {}, "這兩種算法回答的是不同問題：配息率是過去 1 年的現金配息 ÷ 現在的股價，不保證會維持，也不等於能長期維持購買力的提領率；兩者不能直接比誰需要的本金少。"),
        el("li", {}, "配息的數字都是稅前。ETF 的收益分配可能來自股利、利息、資本利得或收益平準金等不同組成，要繳多少所得稅和二代健保補充保費，要看每次配息的實際組成和你自己的條件（例如單次金額、投保身分），這裡不精算。"),
        el("li", {}, "配息不是多出來的錢：除息當天股價會扣掉配息金額。"),
        el("li", {}, "4% 法則（Bengen 1994）：退休第一年提領起始資產的 4%，之後每年照通膨調整這個金額（不是每年重新領當時餘額的 4%）。這是用美國股債歷史資料、30 年退休期做的研究，不保證未來，也不是提領建議；3.5%、3% 是退休更久或更保守時的情境假設。")),
      bt && backtestNotes(bt,
        `「偏好、中間、偏差」是抽樣推估：從這段月報酬隨機接出 ${SAMPLE_PATHS.toLocaleString("en-US")} 條路徑（每次連續取 12 個月、超過結尾就接回開頭）。`
          + "每月要投與達標機率看每條路徑在你選的年數結束時的結果；多久存到是每條路徑照現在的每月投入一個月一個月往下跑到達標為止，最長 100 年，到不了記成「100 年以上」；"
          + "取第 10、50、90 百分位。亂數種子固定，同樣的輸入每次結果相同。"),
      el("p", { class: "tiny" }, "官方說明（2026/11/07 查核網址）：",
        extLink(LINKS.twseDividend, "證交所 ETF 配息清單"), "（每檔的收益分配標準與歷次配息）、",
        extLink(LINKS.nhi, "健保署補充保險費計算公式"), "（股利、利息所得的門檻、上限與例外）、",
        extLink(LINKS.bengen, "Bengen 原始研究（重刊）"), "。"),
    ]));
  c._dispose = () => retireLife(life);
  return c;
}

// ── 生命週期試算（docs/FUNDS_BACKTEST.md 第三部分）──
// 現在到退休每月投入、退休後每月提領到預期壽命。路徑與「N 年後」同一套（固定種子的區塊抽樣），
// 算法在 backtest.js（lifecycleSpend、lifecycleRun），這裡只負責畫面。金額都是今天的購買力
const LIFE_AGES = { now: [18, 70, 30], retire: [40, 80, 65], life: [60, 100, 85] }; // 範圍與預設
const lifeSaved = () => {
  const saved = store("life.ages"), out = {};
  for (const [k, [lo, hi, def]] of Object.entries(LIFE_AGES)) out[k] = Number.isInteger(saved?.[k]) ? Math.min(hi, Math.max(lo, saved[k])) : def;
  return out;
};
const SPEND_RANGE = { min: 5000, max: 300000, step: 1000 };
// 圖的縱軸最大值：中間情況（p50）逐年最高點的 1.5 倍；三條線都沒超過時就用三條線的最高點（跟沒設上限的畫法一樣）。
// 偏好的情況常常是中間的好幾倍，不設上限會把偏差和中間兩條線壓扁
export const LIFE_CHART_HEADROOM = 1.5;
export const lifeChartMax = (rows) => Math.min(Math.max(...rows.flatMap((x) => x.line)), Math.max(...rows[1].line) * LIFE_CHART_HEADROOM);
const clampSpend = (v) => Math.min(SPEND_RANGE.max, Math.max(SPEND_RANGE.min, Math.floor(v / SPEND_RANGE.step) * SPEND_RANGE.step));

async function lifeCard({ signal }) {
  const tot = await totalAssets();
  if (!tot.complete) return card("生命週期試算", partialNotice(tot, "生命週期試算要從完整的總資產開始，所以先不算"));
  const pv = tot.value;
  const [dep, series] = await Promise.all([monthlyDeposit(), loadIndex("TAIEX_TR").catch(() => null)]);
  const rets = series ? monthlyReturns(series) : [];
  const bt = series && rets.length ? describeBacktest(series) : null;
  if (!bt) return card("生命週期試算", notice("warn", "加權報酬指數的歷史資料讀不到，這張卡先不算；重新整理再試一次。"));
  const life = lifetime(signal);
  const k = kept.life;
  const state = { ages: lifeSaved(), pmt: k.pmt ?? dep.amount, infl: k.infl ?? FIRE_INFL, spend: k.spend ?? 0, touched: k.spend != null };
  const span = () => lifecycleSpan(state.ages.now, state.ages.retire, state.ages.life);
  // 每月可花只跟年齡、每月投入、通膨有關：拉「退休後每月花費」滑桿時不重抽
  let cache = null;
  const spendFor = (sp) => {
    const key = `${state.ages.now}|${state.ages.retire}|${state.ages.life}|${state.pmt}|${state.infl}`;
    if (cache?.key !== key) cache = { key, res: lifecycleSpend(rets, { pv, pmt: state.pmt, infl: state.infl, S: sp.S, D: sp.D }) };
    return cache.res;
  };
  if (!state.touched) {
    const sp = span();
    state.spend = sp ? clampSpend(spendFor(sp).spend.p50) : 30000;
  }

  // 上半（退休時的資產、每月可花）、下半（撐不撐得到、圖）、說明：節點建一次，之後只改字
  const atRetire = el("h3"), canSpend = el("h3");
  const retireScen = PCT_ROWS.map(([p, label]) => scenItem(label, `calc.life.retire.${p}`, false));
  const spendScen = PCT_ROWS.map(([p, label]) => scenItem(label, `calc.life.spend.${p}`, false));
  const nominal = liveText("p", { class: "small" }, "calc.life.nominal");
  const topNodes = [atRetire, el("div", { class: "scen three" }, retireScen.map((x) => x.node)), nominal,
    canSpend, el("div", { class: "scen three" }, spendScen.map((x) => x.node))];
  const survive = liveText("p", { class: "small" }, "calc.life.survive");
  const depleted = el("p", { class: "small" });
  const chartBox = el("div", { class: "calc-chart" });
  const clipText = el("p", { class: "tiny" });
  const clipNote = slotFor(clipText);
  const top = el("div"), bottom = el("div");
  const warn = el("div", { role: "status" }); // 一直留在版面上：拉滑桿時才冒出來的警告，讀屏念得到
  const notes = fold(NOTES_TITLE, []);
  const notesBody = notes.querySelector(".fold-in");
  const notesSlot = slotFor(notes);

  let chart = null, model = null, valid = null;
  const draw = () => {
    const { now, retire, life: end } = state.ages;
    const sp = span();
    if (!sp) {
      valid = false;
      disposeChart(chart);
      chart = null;
      chartBox.replaceChildren();
      const message = `${retire <= now ? "退休年齡要大於現在年齡。" : "預期壽命要大於退休年齡。"}（已經退休的情況這一版不處理。）`;
      if (warn.textContent !== message) warn.replaceChildren(notice("warn", message)); // 同一句不重念
      top.replaceChildren();
      bottom.replaceChildren();
      notesSlot.show(false);
      return;
    }
    const spend = spendFor(sp);
    if (!state.touched) {
      state.spend = clampSpend(spend.spend.p50); // 還沒動過花費滑桿：跟著每月可花的中間值
      spendRange.set(state.spend);
    }
    const W = state.spend;
    const run = lifecycleRun(rets, { pv, pmt: state.pmt, infl: state.infl, S: sp.S, D: sp.D, W });
    const rows = PCT_ROWS.map(([p, label]) => ({ label, line: run.yearly.map((y) => y[p]), v: run.yearly.at(-1)[p] }));
    const max = lifeChartMax(rows);
    model = { rows, now, retire, life: end, max };
    if (valid !== true) {
      valid = true;
      warn.replaceChildren();
      top.replaceChildren(...topNodes);
      bottom.replaceChildren(survive, depleted, chartBox, ...clipNote.here());
    }
    atRetire.textContent = `退休時（${retire} 歲）的資產（今天的購買力）`;
    canSpend.textContent = `退休後每月可花（花到 ${end} 歲剛好用完，今天的錢）`;
    PCT_ROWS.forEach(([p], i) => {
      retireScen[i].value.set([[spend.retire[p], wan]]);
      spendScen[i].value.set([[spend.spend[p], twd]]);
    });
    nominal.set([`中間情況換成 ${retire} 歲當時的錢約 `, [spend.retireNominal.p50, wan], "。"]);
    survive.set([`照每月花 ${twd(W)}，錢撐到 ${end} 歲的機率 `, [run.survive * 100, percent],
      `（${int(run.paths)} 條路徑裡有 ${int(Math.round(run.survive * run.paths))} 條）。`]);
    const when = (m) => (m == null ? `撐到 ${end} 歲還有剩` : `約 ${now + Math.floor(m / 12)} 歲用完`);
    depleted.textContent = `偏差的情況（第 10 百分位）${when(run.depleted.p10)}、中間${when(run.depleted.p50)}。`;
    if (chart) chart.update();
    else {
      chart = chartOf("一輩子的資產推算", () => lifeData(model.rows, model), LIFE_X, life.signal);
      chartBox.replaceChildren(chart.legend, chart.node, chart.table);
    }
    const high = rows.at(-1); // 偏好的情況
    clipNote.show(Math.max(...high.line) > max);
    clipText.textContent = `圖的高度配合中間的情況；偏好的情況超出的部分沒畫出來，${end} 歲約 ${wan(high.v)}（今天的錢）。`;
    notesSlot.show(true);
    notesBody.replaceChildren(backtestNotes(bt,
      `「偏差、中間、偏好」是抽樣推估：從這段月報酬隨機接出每條都是從現在（${now} 歲）到預期壽命（${end} 歲）、共 ${sp.N} 個月的路徑（每次連續取 12 個月、超過結尾就接回開頭），共 ${SAMPLE_PATHS.toLocaleString("en-US")} 條，`
        + "取第 10、50、90 百分位；亂數種子固定，同樣的輸入每次結果相同。「每月可花」是每條路徑剛好花到預期壽命用完的每月花費；偏差的情況（第 10 百分位）是只能花比較少。",
      ["一輩子的長度遠超過歷史，結果是把約 24 年的歷史重新排列接長，參考價值比「N 年後」更低。",
        "退休後仍假設全部放在股票（加權報酬指數）；實際上多數人退休後會降低股票比重，波動與結果都會不同。",
        "剛退休那幾年遇到大跌影響最大（報酬順序風險）：平均報酬一樣，順序不同結果可能差很多，所以「每月可花」偏差和偏好的差距很大。",
        "預期壽命是假設，活得比預期久時錢可能不夠。",
        "沒算勞保、勞退等退休金與其他收入；有的話每月能花的更多。",
        "投入與提領都假設在月底；沒有算提領時的稅與費用。"],
      { realInfl: state.infl }));
  };
  const started = performance.now();
  const heavy = { signal: life.signal, apply: () => draw(), cost: 0 };
  const light = { signal: life.signal, apply: () => draw() };
  const spendRange = range("退休後每月花費（今天的錢）", { ...SPEND_RANGE, value: state.spend, fmt: (v) => twd(v) },
    (v) => {
      state.spend = k.spend = v;
      state.touched = true;
    }, light);
  draw();
  heavy.cost = performance.now() - started;
  const ageRange = (label, key) => range(label, { min: LIFE_AGES[key][0], max: LIFE_AGES[key][1], step: 1, value: state.ages[key], fmt: (v) => `${v} 歲` },
    (v) => {
      state.ages[key] = v;
      store("life.ages", state.ages);
    }, heavy);
  const c = card("生命週期試算",
    el("p", {}, "用加權報酬指數的歷史回測推算，不是預測。"),
    ageRange("現在年齡", "now"), ageRange("退休年齡", "retire"), ageRange("預期壽命", "life"),
    range("每月投入（到退休為止）", { min: 0, max: 30000, step: 500, value: state.pmt, fmt: (v) => twd(v) }, (v) => { state.pmt = k.pmt = v; }, heavy),
    range("年通膨（假設）", { min: 0, max: 5, step: 0.5, value: state.infl * 100, fmt: (v) => `${v.toFixed(1)}%` }, (v) => { state.infl = k.infl = v / 100; }, heavy),
    el("p", { class: "tiny" }, `年齡只存在這台裝置的瀏覽器，不會送到任何地方。從目前總資產 ${twd(pv)} 開始；每月投入預設是這個月的定投金額${depositNote(dep)}。`),
    warn,
    top,
    spendRange,
    bottom,
    notesSlot.here());
  c._dispose = () => retireLife(life);
  return c;
}
