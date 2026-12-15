// 資產頁的走勢圖（自己畫的 SVG，跟總覽同一套，docs/DESIGN.md 5.3、10.1）：資產走勢、累計損益與每日損益、投資報酬率對比較標的。
// 整頁共用一組期間（pages/assets.js 的 page.periods），換期間時各卡登記的函式會被呼叫；所有期間在建卡時就算好。
import { loadDaily, loadIndex, loadDividends } from "../data.js";
import { loadPerformance, attribution, xirrShort, XIRR_SHORT } from "../perf.js";
import { periodStart, periodPnl, daysFrom, valuesAt, etfIndex, rebase } from "../assets.js";
import { el, twd, pct, signed, tone, shortDate, shares, isNum, zeroed, sfix, roundYuan } from "../fmt.js";
import { notice } from "../ui.js";
import { NAMES, NO_DIVIDEND } from "../config.js";
import { loadStatus, statusLine } from "../status.js";
import { number, roll, segmented } from "../motion.js";
import { fold } from "./v2_parts.js";
import { loadAssetTrend, trendView, axisTwd, sTwd, withNote } from "./trend.js";
import { lineChart, barChart } from "./home_v2_charts.js";

const md = (d) => shortDate(d);
const ymd = (d) => d.replaceAll("-", "/");
const narrow = () => window.matchMedia("(max-width: 767px)").matches;
const pp = (x, d = 1) => sfix(x, d);
const diffPoints = (v) => `${pp(v)} 個百分點`;
// 卡片上寫目前的期間：「期間：3 個月（2026/09/01～2026/12/01）」
const baseDay = (perf, periods) => daysFrom(perf.days, periodStart(periods.key, perf.first, perf.last))[0]?.date;
const rangeText = (perf, periods) => {
  const base = baseDay(perf, periods);
  return base ? `期間：${periods.name()}（${ymd(base)}～${ymd(perf.last)}）` : `期間：${periods.name()}`;
};
// 主卡的圖例旁邊放短的（期間名稱就是上面按下去的那顆）；跨年才寫年份
const spanText = (perf, periods) => {
  const base = baseDay(perf, periods);
  if (!base) return "";
  const day = base.slice(0, 4) === perf.last.slice(0, 4) ? md : ymd;
  return `期間 ${day(base)}～${day(perf.last)}`;
};

// ── 資產走勢（ASSETS_PAGE 2.1）──
// 持倉市值（實線）加投入成本（灰色虛線）；切到「總資產」換成持倉市值＋可用資金（assetTrend，從基準日起算），虛線是對照線
const trendState = { mode: "hold" }; // 重新讀取後停在原本的算法

export async function trendCard({ periods, signal }) {
  const [perf, trend] = await Promise.all([loadPerformance(), loadAssetTrend()]);
  if (signal.aborted) return null;
  const { a, unread, error } = trend;
  const byDate = new Map((a?.ok ? a.days : []).map((x) => [x.date, x]));
  const perfByDate = new Map(perf.days.map((x) => [x.date, x]));
  const missing = () => (error ? `讀取失敗：${error}` : `缺 ${[...unread, ...(a?.missing ?? [])].join("、")}`);

  // 圖下面一行：MM/DD 收盤：持倉 X；可用資金 Y；總資產 Z（游標停在哪天就寫哪天，離開回到最後一天）
  const info = el("p", { class: "small asset-info" });
  const show = (date) => {
    const t = byDate.get(date), p = perfByDate.get(date);
    let text = "";
    if (t) {
      text = a.hasCash ? `${md(date)} 收盤：持倉 ${twd(t.hold)}；可用資金 ${twd(t.cash)}；總資產 ${twd(t.total)}`
        : `${md(date)} 收盤：持倉 ${twd(t.hold)}；可用資金、總資產先不算（${a.cashReason}）`;
    } else if (p) {
      text = a?.ok ? `${md(date)} 收盤：持倉 ${twd(p.value)}；可用資金與總資產從基準日 ${md(a.first.date)} 才有`
        : `${md(date)} 收盤：持倉 ${twd(p.value)}；可用資金與總資產先不算（${missing()}）`;
    }
    info.textContent = text;
  };

  // 期間損益＝下面「累計損益與每日損益」同一期間的累計（periodPnl）
  const gains = Object.fromEntries(periods.keys.map(([k]) => [k, periodPnl(perf.days, periodStart(k, perf.first, perf.last)).at(-1)?.cum]));
  const gainText = ([v]) => (isNum(v) ? sTwd(v) : "—");
  const gapNum = number("assets.gain", [gains[periods.key]], gainText, { className: tone(gains[periods.key], 0) });

  const label = el("div", { class: "hero-label" });
  const range = el("p", { class: "tiny asset-range" });
  const how = el("p", { class: "tiny" });
  const notes = el("div", { class: "asset-notes" });
  let valueNum = null;
  const head = el("div", { class: "hero-value" });

  const isTotal = () => t.shown() === "total" && !!a.hasCash;
  const apply = () => {
    const kind = t.shown();
    const value = isTotal() ? a.last.total : perf.value;
    label.textContent = isTotal() ? "總資產（持倉市值＋可用資金）" : "持倉市值";
    if (valueNum) roll(valueNum, "assets.value", [value], ([x]) => twd(x));
    else head.append(valueNum = number("assets.value", [value], ([x]) => twd(x)));
    const gain = gains[periods.key];
    gapNum.className = `n ${tone(gain, 0)}`;
    roll(gapNum, "assets.gain", [gain], gainText);
    range.textContent = spanText(perf, periods);
    const start = periodStart(periods.key, perf.first, perf.last);
    const count = kind === "total" ? a.days.filter((x) => x.date >= start).length : daysFrom(perf.days, start).length;
    notes.replaceChildren(...[
      kind === "total" && el("p", { class: "tiny" }, `總資產只從基準日 ${md(a.first.date)} 起算（起點更早的期間停用）。`),
      kind === "total" && !a.hasCash && el("p", { class: "tiny" }, `可用資金先不畫：${a.cashReason}。這張圖只有持倉市值。`),
      kind === "total" && unread.length > 0 && notice("info", `有 ${unread.length} 檔的日線讀不到：${unread.join("、")}（沒有持股的日子不影響）。`),
      count < 2 && el("p", { class: "small" }, "這個期間只有一個交易日，等有更多資料再看走勢。"),
    ].filter(Boolean));
    how.textContent = [
      kind === "total" ? (a.hasCash ? "實線是總資產（持倉市值＋可用資金），灰色虛線是對照線（基準日的總資產加上之後已入帳的入金），兩條線的差就是投資損益。" : "")
        : "實線是持倉市值（台股收盤、美股換台幣，不含可用資金），灰色虛線是累計淨投入（累計買進減掉賣出拿回的錢，賣出會減少；和持倉頁的「持股成本」不同，差約等於已實現損益）。",
      "兩線之間的淡色：實線在虛線上面填漲色、在下面填跌色。",
      "期間損益跟下面「累計損益與每日損益」同一期間的累計相同（含已實現與股利，從期間第一個交易日收盤起算），不是兩線的差距。",
      "最後一天用收盤價算，跟其他卡用的即時價可能有一點差。",
    ].join("");
    show(perf.last);
  };

  const t = trendView({
    perf, trend, periods, signal, state: trendState, needCash: false,
    modeOptions: [["hold", "持倉市值"], ["total", "總資產（含可用資金）"]], modeLabel: "資產走勢的算法",
    anchorName: () => "對照線",
    lackText: () => `總資產先不畫：${missing()}。缺的資料不補 0，補上後會自動出現。`,
    onApply: apply,
    describe: () => `期間：${periods.name()}，期間損益 ${gainText([gains[periods.key]])}`,
    chart: { label: "資產走勢折線圖", height: narrow() ? 200 : 280, fmt: { axis: axisTwd, value: twd, diff: sTwd }, onActive: (p) => show(p?.date ?? perf.last) },
  });
  apply();

  // 手機上圖要早點出現：標題跟期間損益一列、標籤跟金額一列、期間跟圖例一列
  const card = el("section", { class: "card hero asset-hero" },
    el("div", { class: "asset-top" },
      el("h2", {}, "資產走勢"),
      el("div", { class: "chart-title" }, el("span", {}, "期間損益"), el("b", { "data-check": "period-pnl" }, gapNum))),
    el("div", { class: "asset-now" }, label, head),
    el("div", { class: "chart-head" }, el("div", { class: "chart-ctl" }, t.modeSeg, t.seg)),
    t.hint,
    t.said,
    t.lack,
    el("div", { class: "asset-key" }, t.chart.legend, range),
    t.chart.node,
    info,
    notes,
    withNote(t.chart.table, how));
  card._dispose = () => periods.drop(card); // 重新讀取換掉這張卡時，掛在期間上的監聽跟著拿掉
  return card;
}

// ── 累計損益與每日損益（ASSETS_PAGE 2.2）──
// 每根長條窄於 2px（一格寬不到 4px）時改成每週加總：同一週（週一到週五）的每日損益加起來，日期寫那週的第一個交易日。
// 加的是顯示出來的每日金額（四捨五入到元），使用者拿日曆的格子加起來會一樣
export function groupBars(rows, width) {
  if (!rows.length || width / rows.length >= 4) return { rows: rows.map((r) => ({ date: r.date, pnl: r.pnl })), unit: "天" };
  const weeks = new Map();
  for (const r of rows) {
    const day = new Date(`${r.date}T00:00:00Z`);
    const monday = new Date(day.getTime() - ((day.getUTCDay() + 6) % 7) * 86400000).toISOString().slice(0, 10);
    const w = weeks.get(monday) || { date: r.date, pnl: null };
    if (isNum(r.pnl)) w.pnl = (w.pnl ?? 0) + roundYuan(r.pnl);
    weeks.set(monday, w);
  }
  return { rows: [...weeks.values()], unit: "週" };
}

export async function pnlCard({ periods, signal }) {
  const perf = await loadPerformance();
  if (signal.aborted) return null;
  const table = Object.fromEntries(periods.keys.map(([k]) => [k, periodPnl(perf.days, periodStart(k, perf.first, perf.last))]));
  const rows = () => table[periods.key];
  const total = () => rows().at(-1)?.cum;
  const byDate = () => new Map(rows().map((r) => [r.date, r]));

  const title = el("span", {}, periods.name());
  const sumText = ([v]) => (isNum(v) ? sTwd(v) : "—");
  const sum = number("assets.pnl", [total()], sumText, { className: tone(total(), 0) });

  // 圖下面一行：MM/DD 當天損益 X 累計 Y（兩張圖共用；週加總時寫那一週）
  const info = el("p", { class: "small asset-info" });
  const showDay = (date) => {
    const r = byDate().get(date ?? rows().at(-1)?.date);
    if (!r) {
      info.textContent = "";
      return;
    }
    info.replaceChildren(`${md(r.date)}　當天損益 `, r.pnl == null ? "—" : el("strong", { class: tone(r.pnl, 0) }, signed(r.pnl, twd)),
      "　累計 ", el("strong", { class: tone(r.cum, 0) }, signed(r.cum, twd)));
  };
  const showWeek = (r) => info.replaceChildren(`${md(r.date)} 起那週　當週損益 `, r.pnl == null ? "—" : el("strong", { class: tone(r.pnl, 0) }, signed(r.pnl, twd)));

  const cum = lineChart({
    signal, label: "累計損益折線圖", height: narrow() ? 160 : 200,
    get: () => ({ points: rows().map((r) => ({ date: r.date, values: [r.cum] })), series: [{ name: "累計損益", color: "var(--ink)" }], baseline: 0, period: periods.name() }),
    fmt: { axis: axisTwd, value: sTwd, diff: sTwd },
    onActive: (p) => showDay(p?.date),
  });

  const barTitle = el("h3", {}, "每日損益");
  const weekNote = el("p", { class: "tiny", hidden: true }, "期間太長，一天一根會細到看不清楚，這裡把同一週的每日損益加總。");
  let unit = "天";
  const daily = barChart({
    signal, height: narrow() ? 104 : 128, fmt: sTwd, label: "損益長條圖",
    note: "各列四捨五入到元，加總可能跟期間損益差幾元。",
    get: (width) => groupBars(rows(), width),
    onGroup: (u) => {
      unit = u;
      barTitle.textContent = u === "週" ? "每週損益" : "每日損益";
      weekNote.hidden = u !== "週";
    },
    onActive: (r) => (r ? (unit === "週" ? showWeek(r) : showDay(r.date)) : showDay(null)),
  });

  const range = el("p", { class: "tiny" });
  const apply = () => {
    title.textContent = periods.name();
    sum.className = `n ${tone(total(), 0)}`;
    roll(sum, "assets.pnl", [total()], sumText);
    range.textContent = rangeText(perf, periods);
    cum.update();
    daily.update();
    showDay(null);
  };
  range.textContent = rangeText(perf, periods);
  showDay(null);

  const card = el("section", { class: "card pnl-card" },
    el("div", { class: "spread" }, el("h2", {}, "累計損益與每日損益"), el("div", { class: "chart-title" }, title, el("b", { "data-check": "pnl-total" }, sum))),
    range,
    el("h3", {}, "累計損益"), cum.node, cum.table,
    barTitle, weekNote, daily.node, daily.table,
    info,
    fold("口徑：損益怎麼算", [el("p", { class: "tiny" }, "損益含手續費與匯率變動、含已領的台股 ETF 現金股利（稅前）、美股配息（扣稅後實收）與手續費折抵。每日損益＝當天收盤市值 − 前一天收盤市值 − 當天投入（賣出算負的）＋ 當天股利與其他入帳；"
      + "累計損益從期間的第一天歸 0（選「全部」時第一天買進當天的損益也算），所以全部期間的累計損益＝持倉市值 − 累計投入 ＋ 已領股利與其他入帳。")]));
  periods.on(card, apply);
  card._dispose = () => periods.drop(card);
  return card;
}

// ── 投資報酬率對比較標的（ASSETS_PAGE 2.3，原 K 線頁的「組合對大盤」）──
// 組合的時間加權報酬（扣掉投入的影響，期間起點＝0%）一條線，加一條比較線：加權報酬指數（含股利）、0050、009816、00981A 四選一，
// 每個選項顯示那個標的同一期間的報酬。ETF 的比較線是收盤價加除息的現金股利（算法同 perf.js 對持股的處理）；沒有配息資料的只用價格
const BENCH = [["tr", "加權報酬指數"], ["0050", "0050"], ["009816", "009816"], ["00981A", "00981A"]];

export async function compareCard({ periods, signal }) {
  const codes = BENCH.filter(([k]) => k !== "tr").map(([k]) => k);
  const [perf, tr, divs, S, ...etfBars] = await Promise.all([loadPerformance(), loadIndex("TAIEX_TR").catch((e) => e),
    loadDividends().catch(() => null), loadStatus(), ...codes.map((c) => loadDaily("tw", c).catch((e) => e))]);
  if (signal.aborted) return null;
  const trOk = Array.isArray(tr);
  const dates = perf.days.map((d) => d.date);
  const mineIdx = perf.days.map((d) => d.index);
  const series = {}; // 每個標的在 perf 每一天的指數（任意基準，用 rebase 換成期間起點 0%）
  const lastDay = {}; // 每個標的資料的最後一天
  const problems = []; // 讀不到的標的
  if (trOk) {
    series.tr = valuesAt(tr, dates);
    lastDay.tr = tr.at(-1).date;
  } else problems.push(`加權報酬指數，${tr.message}`);
  const hasDiv = {};
  codes.forEach((c, i) => {
    const bars = etfBars[i];
    if (!Array.isArray(bars)) {
      problems.push(`${c} 的日線，${bars.message}`);
      return;
    }
    const events = divs?.etfs?.[c]?.events || [];
    hasDiv[c] = events.length > 0;
    const idx = etfIndex(bars, events.map((e) => ({ date: e.ex_date, cash: e.cash })), dates);
    if (!idx) {
      problems.push(`${c} 的日線在 ${ymd(dates[0])} 之前沒有資料`);
      return;
    }
    series[c] = idx;
    lastDay[c] = bars.at(-1).time;
  });
  const trAt = (d) => (trOk ? valuesAt(tr, [d])[0] : null);
  // 不配息的標的（009816）價格報酬就是總報酬，不標「（不含股利）」；其他沒有配息資料的才標
  const noDiv = (k) => k !== "tr" && !NO_DIVIDEND.has(k) && !hasDiv[k];
  const avail = BENCH.filter(([k]) => series[k]);
  let pick = avail[0]?.[0] ?? null;
  const nameOf = (k) => BENCH.find(([x]) => x === k)?.[1];
  const label = (k) => `${nameOf(k)}${noDiv(k) ? "（不含股利）" : ""}`;

  const table = Object.fromEntries(periods.keys.map(([key]) => {
    const i0 = Math.max(0, dates.findIndex((d) => d >= periodStart(key, perf.first, perf.last)));
    const mine = rebase(mineIdx, i0).slice(i0);
    const bench = Object.fromEntries(avail.map(([k]) => [k, rebase(series[k], i0).slice(i0)]));
    return [key, { i0, mine, bench, at: attribution(perf, dates[i0], trAt) }];
  }));
  const now = () => table[periods.key];
  const optionText = (k) => (series[k] ? `${label(k)} ${pct(now().bench[k].at(-1))}` : `${nameOf(k)}：資料讀不到`);

  const seg = segmented(BENCH.map(([k]) => [k, optionText(k)]), pick, (k) => {
    pick = k;
    apply();
  }, "比較標的", { signal });
  seg.classList.add("bench-seg");
  for (const [k] of BENCH) if (!series[k]) seg.disable(k, "資料讀不到");

  const chart = lineChart({
    signal, label: "組合與比較標的的累積報酬折線圖", height: narrow() ? 160 : 220,
    get: () => {
      const t = now();
      return {
        points: dates.slice(t.i0).map((date, j) => ({ date, values: pick ? [t.mine[j], t.bench[pick][j]] : [t.mine[j]] })),
        series: [{ name: "我的組合", color: "var(--ink)" }, ...(pick ? [{ name: label(pick), color: "var(--series-bench)", dashed: true }] : [])],
        diffLabel: "差距", period: periods.name(),
      };
    },
    fmt: { axis: (v) => pct(v, 0), value: (v) => pct(v), end: (v) => pct(v), diff: diffPoints },
  });

  // 圖下面的數字：我的組合、比較標的、差距、資料只到哪天、XIRR
  const values = () => {
    const t = now();
    const a = t.mine.at(-1), b = pick ? t.bench[pick].at(-1) : null;
    return { a, b };
  };
  const first = values();
  const mineNum = number("cmp.mine", [first.a], ([v]) => pct(v), { className: tone(first.a, 1) });
  const benchNum = number("cmp.bench", [first.b ?? 0], ([v]) => pct(v), { className: tone(first.b, 1) });
  const diffNum = number("cmp.diff", [first.a - (first.b ?? 0)], ([v]) => diffPoints(v));
  const benchName = el("dt", {});
  const lateRow = el("div", { class: "dl-row" });
  const row = (dt, dd) => el("div", { class: "dl-row" }, typeof dt === "string" ? el("dt", {}, dt) : dt, el("dd", { class: "val" }, dd));
  const stats = el("dl", { class: "dlist" },
    row("我的組合（已投入部位）", mineNum),
    pick && row(benchName, benchNum),
    pick && row("差距", diffNum),
    lateRow,
    perf.xirr != null && row("XIRR（首筆起、年化）", xirrShort(perf) ? `${pct(perf.xirr * 100)}（${XIRR_SHORT}）` : pct(perf.xirr * 100)));

  // 為什麼輸（贏）大盤：摺疊，跟著期間切換重算（docs/INSIGHTS.md 4.2），固定用加權報酬指數
  const why = el("details", { class: "more" });
  const whyView = (at) => {
    why.hidden = !at;
    if (!at) {
      why.replaceChildren();
      return;
    }
    const lose = at.diff < 0, even = zeroed(at.diff, 1) === 0;
    const gap = at.value - at.same;
    why.replaceChildren(el("summary", {}, even ? "跟大盤差在哪裡" : lose ? "為什麼輸大盤" : "為什麼贏大盤"),
      el("p", { class: "small" }, `這段期間${even ? `跟大盤（加權報酬指數）持平，差 ${sfix(at.diff, 1)}` : `${lose ? "落後" : "領先"}大盤（加權報酬指數）${Math.abs(at.diff).toFixed(1)}`} 個百分點（時間加權）。各檔的影響（個百分點）：`),
      el("ul", { class: "small" }, at.by.map((x) => el("li", {},
        `${x.code} ${NAMES[x.code] || ""}${x.market === "us" ? "（含匯率）" : ""}：`,
        el("strong", { class: tone(x.pp, 1) }, pp(x.pp)))),
        Math.abs(at.other) >= 0.05 && el("li", {}, "其他（買進當天成交價與收盤價的差、手續費）：", el("strong", { class: tone(at.other, 1) }, pp(at.other)))),
      el("p", { class: "small" }, `同樣的錢在同樣的日子改買加權報酬指數，現在約 ${twd(at.same)}；你的組合是 ${twd(at.value)}，${zeroed(gap, 0) === 0 ? `持平 ${signed(gap, twd)}` : `${gap > 0 ? "多" : "少"} ${twd(Math.abs(gap))}`}（這個差距也包含投入時點的影響）。`),
      el("p", { class: "tiny" }, "每一檔＝它每天占組合的比重 ×（它當天的報酬 − 大盤當天的報酬），整段期間加總；負數是把你拉離大盤、正數是幫你超前。加總等於上面的差距。美股的報酬含美元兌台幣的變化。"));
  };

  const range = el("p", { class: "tiny" });
  const fill = () => {
    const { a, b } = values();
    range.textContent = rangeText(perf, periods);
    for (const [k] of BENCH) seg.label(k, optionText(k));
    benchName.textContent = pick ? label(pick) : "";
    lateRow.hidden = !(pick && lastDay[pick] < perf.last);
    lateRow.replaceChildren(el("dt", {}, `${nameOf(pick)} 資料只到`), el("dd", { class: "val" }, pick ? md(lastDay[pick]) : "—"));
    whyView(now().at);
    return { a, b };
  };
  const apply = () => {
    const { a, b } = fill();
    mineNum.className = `n ${tone(a, 1)}`;
    roll(mineNum, "cmp.mine", [a], ([v]) => pct(v));
    if (pick) {
      benchNum.className = `n ${tone(b, 1)}`;
      roll(benchNum, "cmp.bench", [b], ([v]) => pct(v));
      roll(diffNum, "cmp.diff", [a - b], ([v]) => diffPoints(v));
    }
    chart.update();
  };
  fill();

  // R14：組合算到哪一天、美股收盤與匯率停在哪一天（不是正常才顯示）
  const asOf = perf.asOf || {};
  const perfStatus = statusLine([
    { kind: S.tw(perf.last), what: "組合算到", when: ymd(perf.last) },
    asOf.us && { kind: S.us(asOf.us), what: "美股收盤", when: shortDate(asOf.us), note: S.us(asOf.us) === "stale" ? "之後的日子沿用這天的價格" : null },
    asOf.fx && { kind: S.fx(asOf.fx), what: "匯率", when: shortDate(asOf.fx) },
    trOk && { kind: S.tw(tr.at(-1).date), what: "加權報酬指數", when: shortDate(tr.at(-1).date) }], { closed: false });
  const noDivList = BENCH.filter(([k]) => series[k] && noDiv(k)).map(([k]) => k);
  const noPayList = BENCH.filter(([k]) => series[k] && NO_DIVIDEND.has(k)).map(([k]) => k); // 不配息：價格報酬就是總報酬

  const card = el("section", { class: "card compare-card" },
    el("h2", {}, "投資報酬率對比較標的"), range, seg, perfStatus, chart.legend, chart.node, stats, chart.table, why,
    problems.length > 0 && notice("warn", `讀不到比較標的：${problems.join("；")}。`),
    !perf.divsKnown && notice("warn", "讀不到配息資料：台股 ETF 的現金股利這次沒有算進來，報酬可能少算。"),
    fold("口徑與範圍", [el("p", { class: "tiny" }, `範圍：已投入部位（帳本交易紀錄還原的持股），不含可用資金與其他現金。曲線是時間加權報酬：扣掉每次買進、賣出的影響，只看持股本身的漲跌與股利。`
      + `比較線可以選：加權報酬指數（含股利）、0050、009816、00981A；ETF 用收盤價加除息的現金股利逐日連乘（稅前），跟組合同一個算法。`
      + (noPayList.length ? `${noPayList.join("、")} 不配息，價格報酬就是總報酬。` : "")
      + (noDivList.length ? `${noDivList.join("、")} 沒有配息資料，只用價格，所以選項上標「（不含股利）」；之後有配息資料會自動算進來。` : "")
      + `組合裡有美股，跟台股比較的差距也包含台美配置與匯率，不等於選股能力。算到 ${ymd(perf.last)}。`)]),
    perfMethod(perf));
  periods.on(card, apply);
  card._dispose = () => periods.drop(card);
  return card;
}

// 算法與假設（R08）：寫具體做法，不寫「符合某某標準」
export function perfMethod(perf) {
  const divLine = perf.divTotal > 0
    ? `這段期間計入 ${perf.dividends.map((x) => `${x.code} ${shortDate(x.exDate)} 除息 ${x.cash} 元 × ${shares(x.shares)} 股`).join("、")}，合計 ${twd(perf.divTotal)}。`
    : `你持有的期間還沒有遇到台股 ETF 除息（${Object.entries(perf.exInfo || {}).map(([c, x]) => (!x.count ? `${c} 沒有配息紀錄`
      : `${c} 最近一次除息 ${shortDate(x.last)}${x.last < x.firstBuy ? `，在你 ${shortDate(x.firstBuy)} 第一次買進之前` : ""}`)).join("；")}），所以目前的數字不受影響；之後除息會自動算進來。`;
  return el("details", { class: "more" }, el("summary", {}, "算法與假設"),
    el("ul", { class: "small" },
      el("li", {}, "每天＝一個台股交易日的收盤。單日報酬＝（收盤市值 − 當天買進金額 ＋ 當天賣出金額 ＋ 當天除息的現金股利）÷ 前一天收盤市值，逐日連乘就是時間加權報酬。"),
      el("li", {}, "買進、賣出都當作在當天收盤發生：買進當天成交價到收盤價的差與手續費算在那一天；第一筆買進那天只建立部位，從那天收盤起算。賣出拿回的錢與股利都算離開這個部位（回到可用資金），所以只投入、價格不動時報酬是 0。"),
      el("li", {}, "台股 ETF 股利：帳本「交易紀錄」只有買進、賣出，沒有記股利；這裡用 market-data 的配息資料（每單位現金）× 除息日前一天收盤時的持股，在除息日計入，稅前、未扣二代健保補充保費。", divLine),
      el("li", {}, "美股股利：market-data 的美股日線是 Yahoo 與 MoneyDJ 的收盤（只調整分割，不含股利），所以美股配息改看帳本「其他入帳」分頁——記了的配息（扣稅後實收的台幣）與手續費折抵算進報酬、損益與 XIRR，沒記的那幾天報酬會少算一點。"),
      el("li", {}, "估值時點：美股用不晚於當天日期的最後一個美國收盤（美國收盤在台北隔天清晨），乘當天（或之前最近一天）的美元兌台幣市場中間價；同一個日期的台股與美股收盤相差約 15 小時。帳本沒有台幣金額的美股買進，投入金額用買進當天的參考匯率換算。"),
      el("li", {}, "XIRR：照每筆投入、拿回、股利的日期與金額，加上最後的收盤市值，算出的年化報酬；投資未滿 1 年時，年化會放大短期的漲跌。"),
      el("li", {}, "這是照上面的假設在瀏覽器算的，不是任何績效標準的符合聲明，也不是投資建議。")));
}
