// 資產頁的表格類卡片：個股表現、報酬日曆。個股表現跟著整頁的期間；報酬日曆有自己的月份切換。
import { loadHoldings, loadDaily, loadIndex, loadCalendar } from "../data.js";
import { loadPerformance } from "../perf.js";
import { periodStart, daysFrom, performanceRows, dailyPnl, monthsBetween, calendarMonth } from "../assets.js";
import { el, pct, tone, shortDate, twd, int, signed, taipeiToday, roundYuan } from "../fmt.js";
import { notice } from "../ui.js";
import { NAMES } from "../config.js";
import { swap } from "../motion.js";
import { sortTable, fold } from "./v2_parts.js";

// ── 個股表現（ASSETS_PAGE 2.4）──
// 現在還持有的每一檔：期間報酬（跟著期間選擇）、近 1 日、近一週。台股一組、美股一組，每組下面列對照指數（台股加權指數、美股 S&P 500）。
// 全部是收盤價對收盤價的價格報酬（不含股利，跟對照的價格指數一致），美股用美元價格（不含匯率）
const order = (rows, get, dir) => {
  const empty = (v) => v == null || Number.isNaN(v);
  const by = (a, b) => {
    const x = get(a), y = get(b);
    if (empty(x) || empty(y)) return empty(x) && empty(y) ? 0 : empty(x) ? 1 : -1;
    return typeof x === "string" ? x.localeCompare(String(y), "zh-Hant", { numeric: true }) * dir : (x - y) * dir;
  };
  return ["tw", "us"].flatMap((market) => {
    const group = rows.filter((r) => r.market === market);
    return [...group.filter((r) => r.kind !== "index").sort(by), ...group.filter((r) => r.kind === "index")];
  });
};

export async function stocksCard({ periods, signal }) {
  const [perf, holdings] = await Promise.all([loadPerformance(), loadHoldings()]);
  const [taiex, spx, ...loaded] = await Promise.all([loadIndex("TAIEX").catch((e) => e), loadDaily("macro", "SPX").catch((e) => e),
    ...holdings.map((h) => loadDaily(h.market, h.code).catch((e) => e))]);
  if (signal.aborted) return null;
  const asBars = (rows) => rows.map((r) => ({ time: r.date, close: r.value })); // loadIndex 的列是 { date, value }
  const bars = {};
  const problems = [];
  holdings.forEach((h, i) => {
    if (Array.isArray(loaded[i])) bars[h.code] = loaded[i];
    else problems.push(`${h.code} 的日線，${loaded[i].message}`);
  });
  const indices = {};
  if (holdings.some((h) => h.market === "tw")) {
    if (Array.isArray(taiex)) indices.tw = { code: "TAIEX", name: "加權指數", bars: asBars(taiex) };
    else problems.push(`加權指數，${taiex.message}`);
  }
  if (holdings.some((h) => h.market === "us")) {
    if (Array.isArray(spx)) indices.us = { code: "SPX", name: "S&P 500", bars: spx.map((b) => ({ time: b.time, close: b.close })) };
    else problems.push(`S&P 500，${spx.message}`);
  }
  const table = Object.fromEntries(periods.keys.map(([k]) => {
    const start = periodStart(k, perf.first, perf.last);
    const base = daysFrom(perf.days, start)[0]?.date ?? start;
    return [k, { base, rows: performanceRows({ holdings, bars, indices, last: perf.last, start: base }) }];
  }));

  const nameCell = (r) => (r.kind === "index" ? el("span", { class: "muted idx-name" }, el("span", { class: "nw" }, r.name), el("span", { class: "nw" }, "（價格指數）"))
    : el("span", {}, el("strong", {}, r.code), ` ${NAMES[r.code] || holdings.find((h) => h.code === r.code)?.name || ""}`));
  const value = (key) => (r) => el("span", { class: r.kind === "index" ? "muted" : tone(r[key], 2) }, r[key] == null ? "—" : pct(r[key], 2));
  let sort = { key: "period", dir: -1 };
  const box = el("div");
  const note = el("p", { class: "tiny" });
  const draw = () => {
    const { base, rows } = table[periods.key];
    box.replaceChildren(sortTable({
      label: `個股表現（${periods.name()}）`, rows, sort, sorter: order, onSort: (s) => (sort = s),
      cols: [
        { key: "name", label: "名稱", left: true, dir: 1, get: (r) => r.code, cell: nameCell },
        { key: "period", label: `${periods.name()}報酬`, dir: -1, get: (r) => r.period ?? null, cell: value("period") },
        { key: "day", label: "近 1 日", dir: -1, get: (r) => r.day ?? null, cell: value("day") },
        { key: "week", label: "近 1 週", dir: -1, get: (r) => r.week ?? null, cell: value("week") },
      ],
    }));
    note.textContent = `期間：${periods.name()}（${base.replaceAll("-", "/")}～${perf.last.replaceAll("-", "/")}，跟「資產走勢」的期間選擇一樣）；`
      + `近 1 週是跟 7 天前（含）以前最近的收盤比。只列現在還持有的。最後一根收盤：${[...new Set(rows.filter((r) => r.endDate).map((r) => `${r.market === "us" ? "美股" : "台股"} ${shortDate(r.endDate)}`))].join("、")}。`;
  };
  draw();
  const card = el("section", { class: "card stocks-card" },
    el("h2", {}, "個股表現"),
    note, box,
    problems.length > 0 && notice("warn", `讀不到：${problems.join("；")}，那幾列顯示「—」。`),
    el("p", { class: "tiny" }, "全部用收盤價對收盤價的價格報酬，不含股利（跟對照的加權指數、S&P 500 價格指數一致，所以含配息的 ETF 會比「投資報酬率對比較標的」那張卡低一點）；"
      + "美股用美元價格，不含匯率。這是每一檔自己的報酬，不是你的實際損益（不看你什麼時候買、買多少）。"));
  periods.on(card, draw);
  card._dispose = () => periods.drop(card);
  return card;
}

// ── 報酬日曆（ASSETS_PAGE 2.5）──
// 一個月一頁：週一到週五五欄加「週損益」；每格寫日期、當天損益與當天報酬率（時間加權指數的單日變化），賺的淡紅底、賠的淡綠底。
// 休市或還沒到的日子只留淡淡的日期。有自己的月份切換（從第一筆買進的月份到這個月），不跟整頁的期間；預設顯示有資料的最後一個月
const WEEKDAYS = ["一", "二", "三", "四", "五"];
const money = (x) => (x == null ? "—" : signed(x, int));
const rate = (r) => (r == null ? "" : pct(r * 100, 2));
const rateTone = (r) => tone(r * 100, 2);
const kind = (x) => (roundYuan(x ?? 0) > 0 ? "gain" : roundYuan(x ?? 0) < 0 ? "loss" : ""); // 顯示是 0 的那天不鋪底色
// 週損益、整月損益＝格子上顯示的金額（每天四捨五入到元）相加，所以月＝週欄相加＝格子相加；沒有資料是 null
const shownSum = (cells) => {
  const live = cells.filter((c) => c?.trading);
  return live.length ? live.reduce((a, c) => a + roundYuan(c.pnl), 0) : null;
};
// 看得到的短寫法不念，念的是整句
const both = (spoken, ...visual) => [el("span", { "aria-hidden": "true", class: "cal-v" }, ...visual), el("span", { class: "sr-only" }, spoken)];

// 沒有數字的格子要說是哪一種：休市日曆有的寫休市，其他分成還沒到、收盤資料還沒進來
const offText = (date, ctx) => (ctx.closed.has(date) ? "休市" : date > ctx.today ? "還沒到" : date > ctx.last ? "還沒有收盤資料" : "休市或沒有資料");

function dayCell(c, ctx) {
  if (!c) return el("td", { class: "cal-c none" });
  if (!c.trading) {
    const why = `${shortDate(c.date)} ${offText(c.date, ctx)}`;
    return el("td", { class: "cal-c off", title: why }, both(why, el("span", { class: "cal-d" }, String(c.day))));
  }
  return el("td", { class: `cal-c ${kind(c.pnl)}` },
    both(`${shortDate(c.date)} 損益 ${money(c.pnl)}${c.ret == null ? "" : `，報酬率 ${rate(c.ret)}`}`,
      el("span", { class: "cal-d" }, String(c.day)),
      el("span", { class: `cal-p ${tone(c.pnl, 0)}` }, money(c.pnl)),
      c.ret != null && el("span", { class: `cal-r ${rateTone(c.ret)}` }, rate(c.ret))));
}

function weekCell(w) {
  const pnl = shownSum(w.cells);
  if (pnl == null) return el("td", { class: "cal-c none" });
  return el("td", { class: `cal-c cal-w ${kind(pnl)}` },
    both(`週損益 ${money(pnl)}${w.ret == null ? "" : `，週報酬率 ${rate(w.ret)}`}`,
      el("span", { class: `cal-p ${tone(pnl)}` }, money(pnl)),
      w.ret != null && el("span", { class: `cal-r ${rateTone(w.ret)}` }, rate(w.ret))));
}

export async function calendarCard({ signal }) {
  const [perf, holidays] = await Promise.all([loadPerformance(), loadCalendar().catch(() => null)]);
  if (signal.aborted) return null;
  const daily = dailyPnl(perf.days);
  const ctx = { today: taipeiToday(), last: perf.last, closed: new Set(holidays?.tw_market?.closed || []) };
  const months = monthsBetween(perf.first.slice(0, 7), [perf.last.slice(0, 7), taipeiToday().slice(0, 7)].sort().at(-1));
  let at = months.indexOf(perf.last.slice(0, 7)); // 預設有資料的最後一個月（月初「這個月」還沒有資料）
  const title = el("strong", { class: "cal-title" });
  const body = el("div", { class: "cal-body" });
  const said = el("p", { class: "sr-only", role: "status" });
  const prev = el("button", { class: "cal-btn", type: "button", "aria-label": "上一個月" }, "‹");
  const next = el("button", { class: "cal-btn", type: "button", "aria-label": "下一個月" }, "›");

  const monthPnl = (m) => shownSum(m.weeks.flatMap((w) => w.cells));
  const summary = (m) => (monthPnl(m) == null ? "這個月還沒有資料" : el("span", {}, "整月損益 ", el("strong", { class: tone(monthPnl(m)) }, signed(monthPnl(m), twd)),
    "　整月報酬率 ", m.ret == null ? "—" : el("strong", { class: rateTone(m.ret) }, pct(m.ret * 100, 2))));
  const draw = () => {
    const ym = months[at];
    const m = calendarMonth(daily, ym);
    body.replaceChildren(
      el("div", { class: "cal-sum" }, summary(m)),
      el("table", { class: "cal" },
        el("caption", { class: "sr-only" }, `${ym.replace("-", "/")} 報酬日曆：每週一列，週一到週五與週損益`),
        el("thead", {}, el("tr", {}, WEEKDAYS.map((w) => el("th", { scope: "col", class: "cal-h" }, el("span", { class: "sr-only" }, "週"), w)),
          el("th", { scope: "col", class: "cal-h cal-wh" }, "週損益"))),
        el("tbody", {}, m.weeks.map((w) => el("tr", {}, w.cells.map((c) => dayCell(c, ctx)), weekCell(w))))));
    return m;
  };
  // 標題與按鈕立刻換，月份格子淡換
  const mark = () => {
    title.textContent = `${months[at].replace("-", "/")} 報酬`;
    prev.setAttribute("aria-disabled", String(at === 0));
    next.setAttribute("aria-disabled", String(at === months.length - 1));
  };
  const go = (step) => {
    const to = at + step;
    if (to < 0 || to >= months.length) return;
    at = to;
    mark();
    swap(body, () => {
      const m = draw();
      said.textContent = `${months[at].replace("-", "/")}：${monthPnl(m) == null ? "這個月還沒有資料" : `整月損益 ${signed(monthPnl(m), twd)}`}`;
    });
  };
  prev.addEventListener("click", () => go(-1));
  next.addEventListener("click", () => go(1));
  mark();
  draw();
  return el("section", { class: "card cal-card" },
    el("h2", {}, "報酬日曆"),
    el("div", { class: "cal-nav" }, prev, title, next), body,
    el("p", { class: "tiny cal-foot" }, "金額是每天四捨五入後相加，可能跟期間損益差幾元"), said,
    fold("口徑與說明", [el("p", { class: "tiny" }, "每格是當天的損益（含手續費與匯率變動、台股 ETF 現金股利、美股配息與手續費折抵）與報酬率（時間加權指數的單日變化，扣掉當天買進、賣出的影響）；"
      + "週損益是那一列格子上的金額相加、整月損益是當月格子的金額相加，週報酬率與整月報酬率是每日報酬連乘；跨月的週，每個月只算那個月的日子。"
      + "休市或還沒到的日子只留淡色的日期。第一筆買進那天只有損益、沒有報酬率。這張卡的月份自己切換，不跟上面的期間選擇。")]));
}
