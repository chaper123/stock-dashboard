// 走勢圖與期間切換（docs/DESIGN.md 5.2、7.2）：總覽的主角卡與「組合對大盤」、資產頁共用。
// 圖用 home_v2_charts.js 的 lineChart；期間起點一律用 assets.js 的 periodStart。所有期間在建圖時一次算好，按下去只換資料、不重算。
import { loadSettings, loadTrades, loadHoldings, loadDaily, loadDca, loadFx, loadIncome, loadCalendar } from "../data.js";
import { assetTrend } from "../cash.js";
import { periodStart } from "../assets.js";
import { el, shortDate, signed, twd, amountsHidden, MASK } from "../fmt.js";
import { notice } from "../ui.js";
import { segmented } from "../motion.js";
import { lineChart } from "./home_v2_charts.js";

// 圖的座標軸用短寫法；帶正負號的金額
export const axisTwd = (v) => (v === 0 ? "0" : amountsHidden() ? MASK : `${v < 0 ? "−" : ""}${Math.abs(v) >= 10000 ? `${+(Math.abs(v) / 10000).toFixed(2)} 萬` : Math.abs(v).toLocaleString("zh-TW")}`);
export const sTwd = (v) => signed(v, twd);
// 說明文字收進圖下面的「看數字與說明」
export function withNote(table, note) {
  table.querySelector("summary").textContent = "看數字與說明";
  table.append(note);
  return table;
}

// ── 期間選擇：一組幾張卡共用，按一顆全部跟著走。keys：[[代號, 顯示文字]]。
// 使用者選的期間留在建立它的頁面模組裡，換頁回來停在原本的選擇 ──
export function periodGroup(keys, initial) {
  let current = initial;
  const listeners = new Set(); // { at: 掛監聽的元素, fn }。重新讀取時舊圖的監聽要留到新圖換上才拿掉，途中按期間才有反應
  const group = {
    keys,
    get key() {
      return current;
    },
    name: (k = current) => keys.find(([x]) => x === k)?.[1],
    set(k) {
      if (k === current) return;
      current = k;
      for (const { fn } of listeners) fn();
    },
    on(at, fn) {
      listeners.add({ at, fn });
    },
    // 一排切換鈕；同一組的其他切換鈕跟著滑過去
    seg(signal) {
      const seg = segmented(keys, current, group.set, "期間", { signal });
      group.on(seg, () => seg.set(current));
      return seg;
    },
    // 卡片要丟掉時拿掉它裡面掛的監聽；skip(元素) 回傳 true 的留著
    drop(root, skip) {
      for (const l of listeners) {
        if (skip?.(l.at)) continue;
        if (root.contains(l.at)) listeners.delete(l);
      }
    },
    clear() {
      listeners.clear();
    },
  };
  return group;
}

// ── 總資產走勢要的資料（算法在 cash.js 的 assetTrend）：交易過、現在還持有的每一檔日線，有美股才讀匯率 ──
export async function loadAssetTrend() {
  try {
    // 其他入帳讀不到＝null：可用資金排不出來，只畫持倉市值（assetTrend 會寫原因）；還沒接上時 loadIncome 回傳 { configured: false }，當 0
    const [settings, trades, holdings, dca, income] = await Promise.all([loadSettings(), loadTrades(), loadHoldings(), loadDca().catch(() => null),
      loadIncome().catch(() => null)]);
    const kinds = new Map();
    for (const h of holdings) kinds.set(`${h.market}:${h.code}`, h);
    for (const t of trades) if (t.side === "買進" || t.side === "賣出") kinds.set(`${t.market}:${t.code}`, t);
    const need = [...kinds.values()];
    const loaded = await Promise.all(need.map((x) => loadDaily(x.market, x.code).catch(() => null)));
    const bars = Object.fromEntries(need.map((x, i) => [x.code, loaded[i]]).filter(([, b]) => b));
    const fxRows = need.some((x) => x.market === "us") ? await loadFx().catch(() => null) : null;
    const unread = need.filter((x, i) => !loaded[i]).map((x) => `${x.code} 的日線`);
    return { a: assetTrend({ settings, trades, holdings, bars, fxRows, dca, income, cal: await loadCalendar().catch(() => null) }), unread };
  } catch (e) {
    return { a: null, unread: [], error: e.message || String(e) };
  }
}

// ── 走勢圖：兩種算法（持倉市值／總資產）＋期間 ──
// 持倉市值：市值線＋真正的投入成本（perf.days 的 invested），從首筆買進起。
// 總資產：總資產線＋cash.js 的 line（基準日的資產＋之後入金，不是投入成本）；基準日才有資料，起點更早的期間停用。
// needCash：可用資金算不出來時總資產就不給選（總覽）；false 時總資產照樣可選，只有持倉市值一條線（資產頁，cashReason 由頁面寫出來）
// 目前的期間在總資產模式沒有資料時：暫時換成可用的最長期間並寫明，使用者原本選的記在 state.keep，切回持倉市值就還原。
// describe()（可省）：換期間時要播報的一句（資產頁：期間與期間損益）。回傳的 said 要由呼叫端放進頁面
let hintSeq = 0; // 重新讀取途中新舊兩張圖同時在，id 不能重複

export function trendView({ perf, trend, periods, state, signal, needCash = true, modeOptions, modeLabel, anchorName, lackText, onApply, describe, chart }) {
  const a = trend.a;
  const totalOk = !!a?.ok && (!needCash || a.hasCash);
  const why = totalOk ? "" : trend.error ? `讀取失敗：${trend.error}` : a?.ok ? a.cashReason : `缺 ${[...trend.unread, ...(a?.missing ?? [])].join("、")}`;
  const base = totalOk ? shortDate(a.first.date) : "";
  // 這個期間的起點早於基準日：總資產模式沒有那一段資料
  const early = (k) => !totalOk || periodStart(k, perf.first, perf.last) < a.first.date;

  const table = Object.fromEntries(periods.keys.map(([k]) => {
    const start = periodStart(k, perf.first, perf.last);
    return [k, {
      hold: perf.days.filter((x) => x.date >= start).map((x) => ({ date: x.date, values: [x.value, x.invested] })),
      total: early(k) ? null : a.days.filter((x) => x.date >= start).map((x) => ({ date: x.date, values: a.hasCash ? [x.total, x.line] : [x.total] })),
    }];
  }));

  let mode = state.mode === "total" && totalOk && !early(periods.key) ? "total" : "hold";
  const forget = () => (state.keep = state.temp = null);
  // 暫時的期間只在總資產模式、而且畫面上還是那個期間時算數
  if (mode !== "total" || periods.key !== state.temp) forget();
  const baseText = () => `總資產從 ${base} 起才有資料`;
  const tempText = () => `${baseText()}，期間暫時改成 ${periods.name()}（切回持倉市值會回到「${periods.name(state.keep)}」）`;
  const rows = () => table[periods.key][mode] ?? table[periods.key].hold;
  const shown = () => (mode === "total" && table[periods.key].total ? "total" : "hold");
  const data = () => {
    const total = shown() === "total";
    const two = !total || a.hasCash;
    return { points: rows(), period: periods.name(), between: two, diffLabel: total ? "兩線差距" : "市值減累計淨投入",
      series: [{ name: total && a.hasCash ? "總資產" : "持倉市值", color: "var(--hero-line)" },
        ...(two ? [{ name: total ? anchorName(base) : "累計淨投入", color: "var(--ink-2)", dashed: true }] : [])] };
  };

  // 金額顯示到元：差距欄用顯示的兩個數相減
  const view = lineChart({ signal, get: data, ...chart, fmt: { ...chart.fmt, round: Math.round } });
  const hintId = `trend-hint-${++hintSeq}`;
  const hint = el("p", { class: "tiny seg-hint", id: hintId, hidden: true }, totalOk ? baseText() : "");
  const said = el("p", { class: "sr-only", role: "status" });
  let announced = periods.key, switching = false;
  // 期間真的換了才播（切算法但期間沒變不重複念）
  const announce = (lead) => {
    const changed = periods.key !== announced;
    announced = periods.key;
    const text = [lead, changed && describe?.()].filter(Boolean).join("。");
    if (text) said.textContent = text;
  };
  const lack = !totalOk && notice("info", lackText(why));
  if (lack) lack.id = `${hintId}-lack`;
  const apply = () => {
    view.update();
    onApply?.();
  };

  const seg = periods.seg(signal);
  // 總資產模式下，起點早於基準日的期間按鈕變灰
  const gate = () => {
    const on = mode === "total";
    let any = false;
    for (const [k] of periods.keys) {
      const off = on && early(k);
      any ||= off;
      seg.disable(k, off ? baseText() : "", hintId);
    }
    hint.hidden = !any;
    if (totalOk) hint.textContent = state.keep ? tempText() : baseText();
  };
  const modeSeg = segmented(modeOptions, mode, (k) => {
    mode = state.mode = k;
    // 目前的期間在總資產模式沒有資料：暫時換到還有資料的最長期間；切回持倉市值時換回原本選的
    const ok = periods.keys.map(([x]) => x).filter((x) => !early(x));
    let jump = null, back = false;
    if (k === "total" && early(periods.key)) {
      jump = ok.at(-1);
      state.keep = periods.key;
      state.temp = jump;
    } else if (k === "hold" && state.keep && periods.key === state.temp) {
      jump = state.keep;
      back = true;
    }
    if (k === "hold") forget();
    if (jump) {
      switching = true; // 這次換期間由下面一次念完
      periods.set(jump); // 監聽裡會 gate() 與重畫
      switching = false;
    } else {
      gate();
      apply();
    }
    announce(jump && (back ? `期間改回「${periods.name()}」` : tempText()));
  }, modeLabel, { signal });
  // 沒有任何期間可看（基準日太近）或缺資料：總資產按鈕停用
  if (!totalOk || periods.keys.every(([k]) => early(k))) {
    modeSeg.disable("total", totalOk ? `總資產從 ${base} 起才有資料` : "缺資料，總資產先不算", totalOk ? hintId : lack.id);
  }
  gate();
  // 別的卡片選了總資產沒有資料的期間：退回持倉市值，保留使用者選的期間
  periods.on(seg, () => {
    // 使用者自己換了期間：不再是暫時的，之後切回持倉市值不用還原
    if (state.temp && periods.key !== state.temp) forget();
    if (mode === "total" && early(periods.key)) {
      mode = state.mode = "hold";
      modeSeg.set(mode);
    }
    gate();
    apply();
  });
  // 排在上面那個監聽後面：畫面與數字換好才播報
  periods.on(seg, () => {
    if (!switching) announce();
  });

  return { chart: view, modeSeg, seg, hint, lack, said, shown, totalOk, base };
}
