// K 線：日 K、均線（美股 MA50／MA200、台股 MA20／MA60）、交易紀錄的成交標記；副圖一次一種（成交量、MACD、DMI、乖離率、RSI，
// 預設收起）。技術面白話與最近 20 個交易日的數字收在「看數字」。KDJ 2026-11-07 拿掉（使用者：太敏感）。
// 一次顯示一檔；換標的留在同一頁（網址跟著換成 #/charts/代號）。Lightweight Charts 只在這頁才載入。
// 2026-10-30 轉型後拿掉買區色帶（PIVOT 第 7 節）。畫圖在 charts_draw.js。
import { loadDaily, loadTrades, DataError } from "../data.js";
import { fugleQuote, fugleUsable, fugleClosed, fugleBar, FUGLE_NOTE } from "../fugle.js";
import { el, price, shortDate, tone, sfix, wordNum } from "../fmt.js";
import { sma, rsi14, macd, dmi, bias, volAvg, fmtVol, describe } from "../ta.js";
import { pageHeader, notice, needKey, keyNotice } from "../ui.js";
import { MA, NAMES, MARKET_LABEL, TRACK } from "../config.js";
import { loadStatus, statusLine } from "../status.js";
import { loadLW } from "../lw.js";
import { periodStart } from "../assets.js";
import { beginPage, segmented, swap } from "../motion.js";
import { endPage, fold, retryBox, skeleton, tableRegion } from "./v2_parts.js";
import { speaker } from "./home_v2_charts.js";
import { createKChart, PHONE } from "./charts_draw.js";

const VISIBLE_BARS = 130; // 「6 個月」：最後 130 根（改版前的預設範圍），均線用全部資料算
const PERIODS = [["1m", "1 個月"], ["3m", "3 個月"], ["6m", "6 個月"], ["1y", "1 年"], ["all", "全部"]];
const periodName = (k) => PERIODS.find(([x]) => x === k)[1];
let period = "6m"; // 換頁回來停在原本的選擇

// 這個期間從第幾根開始
export function startIndex(bars, key) {
  if (key === "6m") return Math.max(0, bars.length - VISIBLE_BARS);
  const from = periodStart(key, bars[0].time, bars.at(-1).time);
  return Math.max(0, bars.findIndex((b) => b.time >= from));
}

const IND_KEY = "charts.indicators";
const IND = [["off", "關"], ["vol", "成交量"], ["macd", "MACD"], ["dmi", "DMI"], ["bias", "乖離率"], ["rsi", "RSI"]];
function store(k, v) {
  try {
    if (v === undefined) return localStorage.getItem(k);
    localStorage.setItem(k, v);
  } catch {
    return null;
  }
}
// 舊版存的是 on／off（RSI＋KDJ 副圖）：on 改成 RSI
function indPref() {
  const v = store(IND_KEY);
  if (v === "on") return "rsi";
  return IND.some(([k]) => k === v) ? v : "off";
}

const slash = (d) => d.replaceAll("-", "/");
const monthDay = (d) => d.slice(5).replace("-", "/");
// 漲跌幅顯示到兩位小數；到兩位還是 0 就是「平盤 +0.00%」
const moveText = (v) => `${wordNum(v, 2, "上漲", "下跌", "平盤")}%`;
// 副圖裡帶正負的指標（MACD、乖離率）一律帶號；顯示是 0 寫「+0」，不寫「−0」
const indNum = (x, d = 1) => (x == null ? "—" : sfix(x, d));

// 游標那天的副圖讀數
export function readText(ind, calc, bar, [n1, n2], market) {
  const f = (x, d = 1) => (x == null ? "—" : x.toFixed(d).replace("-", "−"));
  const t = bar.time;
  if (ind === "vol") return `20 日均量 ${fmtVol(calc.vavg.get(t), market)}`;
  if (ind === "macd") {
    const m = calc.macd.get(t), d = bar.close < 50 ? 3 : 2;
    return m ? `DIF ${indNum(m.dif, d)}　DEA ${indNum(m.dea, d)}　柱 ${indNum(m.hist, d)}` : "MACD 資料不足";
  }
  if (ind === "dmi") {
    const m = calc.dmi.get(t);
    return m ? `+DI ${f(m.pdi)}　−DI ${f(m.mdi)}　ADX ${f(m.adx)}` : "DMI 資料不足";
  }
  if (ind === "bias") return `乖離 MA${n1} ${indNum(calc.bias1.get(t))}%　MA${n2} ${indNum(calc.bias2.get(t))}%`;
  if (ind === "rsi") return `RSI14 ${f(calc.rsi.get(t))}`;
  return "";
}

// 這個期間的起訖收盤與漲跌
function spanOf(bars, key) {
  const a = bars[startIndex(bars, key)], b = bars.at(-1);
  const chg = ((b.close - a.close) / a.close) * 100;
  return { a, b, move: `收盤 ${price(a.close)} 到 ${price(b.close)}，${moveText(chg)}` };
}
// 圖給讀屏軟體的一句話：標的、期間、起訖日與收盤
export function summaryText(pick, bars, key) {
  const { a, b, move } = spanOf(bars, key);
  return `${pick.code} ${NAMES[pick.code] || ""} 日 K 線圖，期間 ${periodName(key)}：${slash(a.time)} 到 ${slash(b.time)}，${move}。`;
}

// 一檔要用的資料與算好的指標。日線讀不到就丟例外；交易紀錄讀不到只是沒有成交標記
async function loadModel(pick) {
  const [daily, tradesR, fq, S] = await Promise.all([
    loadDaily(pick.market, pick.code),
    loadTrades().then((v) => ({ v }), (e) => ({ e })),
    pick.market === "tw" ? fugleQuote(pick.code) : null,
    loadStatus(),
  ]);
  // 富果比 market-data 新的那天：收盤了就補一根 K 棒（market-data 隔天早上更新後換成正式資料），盤中只畫虛線
  const lastDate = daily.at(-1)?.time;
  const fresh = fugleUsable(fq, lastDate) ? fq : null;
  const extra = fresh && fresh.date > lastDate && fugleClosed(fresh) ? fugleBar(fresh) : null;
  const bars = extra ? [...daily, extra] : daily;
  const intraday = fresh && !extra ? fresh : null;
  // R14：最後一根 K 棒的日期不是正常時標在圖上方（休市用最近交易日是正常的）
  const lastBar = bars.at(-1).time;
  const kind = pick.market === "us" ? S.us(lastBar) : S.tw(lastBar);
  const exp = pick.market === "us" ? S.expect.us : S.expect.tw;
  const status = { kind, what: "日線", when: `最後一根 ${shortDate(lastBar)}${extra ? "（富果）" : ""}`,
    note: kind === "stale" ? `應該已經有 ${shortDate(exp)} 的收盤，market-data 還沒更新` : kind === "closed" ? (pick.market === "us" ? "美股週末或假日休市" : "今天台股休市") : null };
  const mas = MA[pick.market], [n1, n2] = mas;
  const days = new Set(bars.map((b) => b.time));
  const trades = tradesR.v ? tradesR.v.filter((t) => t.code === pick.code && days.has(t.date)).sort((a, b) => a.date.localeCompare(b.date)) : [];
  return {
    pick, bars, extra, intraday, status, mas, trades, tradesError: tradesR.e,
    calc: { rsi: rsi14(bars), macd: macd(bars), dmi: dmi(bars), bias1: bias(bars, n1), bias2: bias(bars, n2), vavg: volAvg(bars, 20) },
    ma: [sma(bars, n1), sma(bars, n2)],
    lines: describe(bars, pick.market, mas),
  };
}

// 數據表（最近 20 個交易日），給不方便看圖的情況
function dataTable({ pick, bars, mas: [n1, n2], ma: [ma1, ma2], calc }) {
  const rows = bars.slice(-20).reverse();
  const at = (list) => new Map(list.map((x) => [x.time, x.value]));
  const m1 = at(ma1), m2 = at(ma2);
  const f1 = (x) => (x == null ? "—" : x.toFixed(1).replace("-", "−"));
  const r = (content) => el("td", { class: "r" }, content);
  const label = `${pick.code} 最近 20 個交易日`;
  return tableRegion(el("table", { class: "nowrap" },
    el("caption", { class: "sr-only" }, `${label}：開高低收、成交量、均線、乖離率與 RSI14`),
    el("thead", {}, el("tr", {}, ["日期", "開", "高", "低", "收", "量", `MA${n1}`, `MA${n2}`, `乖離 MA${n1}`, "RSI14"]
      .map((h, i) => el("th", { scope: "col", class: i ? "r" : "" }, h)))),
    el("tbody", {}, rows.map((b) => el("tr", {}, el("th", { scope: "row" }, slash(b.time)),
      [b.open, b.high, b.low, b.close].map((x) => r(price(x))),
      r(fmtVol(b.volume, pick.market)),
      [m1.get(b.time), m2.get(b.time)].map((x) => r(x == null ? "—" : price(+x.toFixed(2)))),
      r(calc.bias1.has(b.time) ? `${indNum(calc.bias1.get(b.time))}%` : "—"),
      r(f1(calc.rsi.get(b.time))))))), `${label}數字表`);
}

export function render(root, ctx = {}) {
  beginPage({ first: ctx.first, reload: ctx.reload });
  const view = new AbortController(), signal = view.signal;
  const list = ["tw", "us"].flatMap((market) => TRACK[market].map((code) => ({ code, market })));
  let pick = list.find((t) => t.code === ctx.arg) || list[0];

  root.append(pageHeader("K 線", "各標的日 K＋均線（箭頭是交易紀錄的成交；副圖可以選成交量、MACD、DMI、乖離率、RSI）。組合對大盤已搬到「資產」頁。"));
  const grid = el("div", { class: "pg charts-pg" });
  const said = el("p", { class: "sr-only", role: "status" });
  root.append(grid, said);

  // ── 標的：台股、美股各一組切換鈕。手機排成一排、寬一點分兩排，放不下就橫捲（同一個橫捲區） ──
  const phone = window.matchMedia(PHONE);
  const pickers = ["tw", "us"].map((market) => {
    const seg = segmented(TRACK[market].map((code) => [code, code]), pick.code, (code) => choose(code), `${MARKET_LABEL[market]}標的`, { signal });
    return { seg, row: el("div", { class: "k-row" }, el("span", { class: "k-mkt" }, MARKET_LABEL[market]), seg) };
  });
  const scroller = el("div", { class: "k-scroll" }, el("div", { class: "k-rows" }, pickers.map((p) => p.row)));
  // 右邊還有沒露出的標的：右緣淡出提示
  const hint = () => scroller.classList.toggle("more-right", scroller.scrollWidth - scroller.clientWidth - scroller.scrollLeft > 1);
  scroller.addEventListener("scroll", hint, { passive: true, signal });
  window.addEventListener("resize", hint, { signal });
  // 深連結指到排在後面的標的：橫捲到看得到
  const timer = setTimeout(() => {
    const on = scroller.querySelector('button[aria-pressed="true"]');
    if (on) {
      const a = on.getBoundingClientRect(), b = scroller.getBoundingClientRect();
      if (a.right > b.right || a.left < b.left) scroller.scrollLeft += a.left - b.left - (b.width - a.width) / 2;
    }
    hint();
  }, 0);
  signal.addEventListener("abort", () => clearTimeout(timer), { once: true });

  const host = el("div", { class: "c12 k-host" });
  const warn = el("div", { class: "c12 k-warn" });
  grid.append(el("section", { class: "card c12 k-pick", "aria-label": "選擇標的" }, scroller), host, warn);

  // ── 圖卡：建一次，換標的只換內容 ──
  let kc = null, model = null, ind = indPref();
  let cursor = null, hover = null; // cursor：鍵盤或觸控停在第幾根；hover：滑鼠停在第幾根
  const title = el("h2", { class: "kc-title" });
  const status = el("div");
  const ohlc = el("div", { class: "ohlc" });
  const keys = el("p", { class: "sr-only", id: "k-keys" }, "左右鍵看每一天，Home、End 到這段期間的頭尾，Esc 收起。");
  const box = el("div", { class: "chart-box k-chart", role: "img", tabindex: "0", "aria-describedby": "k-keys" });
  box.classList.toggle("with-ind", ind !== "off");
  const live = el("div", { class: "sr-only", "aria-live": "polite" });
  const say = speaker(live);
  const legend = el("div", { class: "chart-legend" });
  const fugleNote = el("p", { class: "tiny", hidden: true });
  const numbers = el("div");

  const periodSeg = segmented(PERIODS, period, (k) => {
    period = k;
    swap(box, () => {
      if (signal.aborted || !model) return;
      drop();
      frame();
      said.textContent = `期間：${periodName(k)}，${spanOf(model.bars, k).move}`;
    });
  }, "期間", { signal });
  const indSeg = segmented(IND, ind, (k) => {
    ind = k;
    store(IND_KEY, k);
    box.classList.toggle("with-ind", k !== "off");
    kc?.setIndicator(k);
    readout();
  }, "副圖", { signal });
  indSeg.classList.add("ind-seg");

  const card = el("section", { class: "card k-card" }, title, status, ohlc,
    el("div", { class: "k-period" }, periodSeg), keys, box, live, legend, fugleNote,
    el("div", { class: "k-ind" }, el("span", { class: "tiny" }, "副圖"), indSeg),
    fold("看數字（技術面、最近 20 個交易日）", [numbers], { cls: "k-numbers" }),
    el("p", { class: "tiny" }, "技術指標只描述現況，不預測；10/29 回測顯示用技術指標挑買點不比定期定額好，不是配置紀律的一部分。"));

  // 期間：圖的可見範圍與摘要句一起換
  function frame() {
    const n = model.bars.length, from = startIndex(model.bars, period);
    if (period === "6m") kc.show(from, n + 3);
    else kc.show(from - 0.5, n + 1);
    box.setAttribute("aria-label", summaryText(model.pick, model.bars, period));
  }

  // 圖上方的讀數：鍵盤或觸控停的那天，其次是滑鼠停的那天，都沒有就是最後一天。
  // 鍵盤的排前面：十字線把畫面推過去時，函式庫會回報游標下的那根（滑鼠沒有動）；滑鼠真的移動才換回滑鼠
  function readout() {
    if (!model) return;
    const { bars, calc, mas, pick: { market } } = model;
    const i = cursor ?? hover ?? bars.length - 1;
    const bar = bars[i], prev = bars[i - 1]?.close;
    const chg = prev ? ((bar.close - prev) / prev) * 100 : null;
    ohlc.replaceChildren(el("span", {}, `${slash(bar.time)}　開 ${price(bar.open)}　高 ${price(bar.high)}　低 ${price(bar.low)}　收 `,
      el("strong", {}, price(bar.close)),
      chg == null ? "" : el("span", { class: tone(chg, 2) }, `（${sfix(chg, 2)}%）`),
      `　量 ${fmtVol(bar.volume, market)}`),
      el("span", { class: "ind-read" }, readText(ind, calc, bar, mas, market)));
  }

  function sentence(i) {
    const { bars, calc, mas, pick: { market } } = model;
    const bar = bars[i], prev = bars[i - 1]?.close;
    const chg = prev ? ((bar.close - prev) / prev) * 100 : null;
    const extra = readText(ind, calc, bar, mas, market);
    return `${slash(bar.time)}，開 ${price(bar.open)}，高 ${price(bar.high)}，低 ${price(bar.low)}，收 ${price(bar.close)}`
      + `${chg == null ? "" : `，${moveText(chg)}`}，量 ${fmtVol(bar.volume, market)}${extra ? `。${extra}` : ""}`;
  }

  function move(i) {
    if (!model || i == null) return;
    cursor = Math.max(0, Math.min(model.bars.length - 1, i));
    kc.setCursor(cursor);
    readout();
    say(sentence(cursor));
  }
  function drop() {
    if (cursor == null && hover == null) return;
    cursor = hover = null;
    kc?.clearCursor();
    readout();
  }

  // 鍵盤：←／→ 逐根、Home／End 到看得到的頭尾、Esc 收起。帶 Alt／Ctrl 的組合鍵留給瀏覽器（Alt+← 是上一頁）
  box.addEventListener("keydown", (e) => {
    if (!model || e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === "Escape") return drop();
    const { first, last } = kc.visible();
    const to = e.key === "ArrowLeft" ? (cursor ?? last) - 1 : e.key === "ArrowRight" ? (cursor ?? last) + 1 : e.key === "Home" ? first : e.key === "End" ? last : null;
    if (to == null) return;
    e.preventDefault();
    move(to);
  });
  box.addEventListener("focus", () => {
    if (model && cursor == null && box.matches(":focus-visible")) move(kc.visible().last);
  });
  box.addEventListener("blur", drop);
  // 手機：點一下或水平拖曳移動十字線；垂直滑動是捲頁（touch-action: pan-y）
  let touch = null;
  const tapTimer = { id: 0 };
  const moveAt = (x) => {
    clearTimeout(tapTimer.id);
    tapTimer.id = setTimeout(() => !signal.aborted && model && move(kc.indexAt(x)), 0); // 等函式庫自己的觸控處理做完
  };
  box.addEventListener("pointerdown", (e) => {
    touch = e.pointerType === "touch" && phone.matches ? { x: e.clientX, y: e.clientY, drag: false } : null;
  });
  box.addEventListener("pointermove", (e) => {
    if (e.pointerType === "mouse" && cursor != null) {
      cursor = null;
      readout();
    }
    if (!touch || e.pointerType !== "touch") return;
    const dx = Math.abs(e.clientX - touch.x), dy = Math.abs(e.clientY - touch.y);
    if (touch.drag || (dx > 8 && dx > dy)) {
      touch.drag = true;
      moveAt(e.clientX);
    }
  });
  box.addEventListener("pointerup", (e) => {
    if (touch && !touch.drag && Math.hypot(e.clientX - touch.x, e.clientY - touch.y) < 10) moveAt(e.clientX);
    touch = null;
  });
  box.addEventListener("pointercancel", () => { touch = null; });
  document.addEventListener("pointerdown", (e) => !box.contains(e.target) && drop(), { signal });
  signal.addEventListener("abort", () => clearTimeout(tapTimer.id), { once: true });

  function fill(next) {
    model = next;
    cursor = hover = null;
    const { pick: t, extra, status: st, mas: [n1, n2], ma, trades, bars, lines, tradesError } = model;
    title.replaceChildren(el("strong", { class: "tk-code" }, t.code), " ", el("span", { class: "tk-name" }, NAMES[t.code] || ""));
    status.replaceChildren(...[statusLine([st])].filter(Boolean));
    fugleNote.hidden = !extra;
    fugleNote.textContent = extra ? `${monthDay(extra.time)} 這根來自富果（${FUGLE_NOTE}）；market-data 隔天早上更新後換成正式資料。` : "";
    const last = bars.at(-1).time;
    const fmtMa = (rows) => {
      const x = rows.at(-1)?.time === last ? rows.at(-1).value : null;
      return x == null ? "資料不足" : price(+x.toFixed(2));
    };
    legend.replaceChildren(...[
      el("span", {}, el("i", { class: "sw", "aria-hidden": "true" }), `MA${n1} ${fmtMa(ma[0])}`),
      el("span", {}, el("i", { class: "sw dashed", "aria-hidden": "true" }), `MA${n2} ${fmtMa(ma[1])}`),
      trades.length ? el("span", {}, el("span", { class: "k-mark", "aria-hidden": "true" }, "▲ "), `成交 ${trades.length} 筆`) : null,
    ].filter(Boolean));
    numbers.replaceChildren(...[
      lines.length ? el("div", { class: "ta-read" }, el("h3", {}, `技術面（${monthDay(last)}）`),
        el("dl", { class: "hl-why" }, lines.map(({ k, t: text }) => el("div", {}, el("dt", {}, k), el("dd", {}, text))))) : null,
      el("h3", {}, "數據表（最近 20 個交易日）"),
      dataTable(model),
    ].filter(Boolean));
    warn.replaceChildren(...[tradesError && (needKey(tradesError) ? keyNotice("圖上的成交標記") : notice("warn", `讀不到交易紀錄：${tradesError.message}。圖上沒有成交標記。`))].filter(Boolean));
    kc.setModel(model, ind);
    frame();
    readout();
  }

  // ── 讀資料：第一次放骨架；換標的時舊圖留著，新資料到了才換 ──
  let seq = 0;
  async function load({ announce = false } = {}) {
    const token = ++seq, t = pick;
    const current = () => token === seq && !signal.aborted;
    if (card.isConnected) card.setAttribute("aria-busy", "true");
    else host.replaceChildren(skeleton(8, "讀取 K 線…"));
    try {
      const [LW, next] = await Promise.all([loadLW(), loadModel(t)]);
      if (!current()) return;
      if (!card.isConnected) host.replaceChildren(card); // 圖要放進頁面才量得到大小
      kc ??= createKChart(LW, box, { signal, onHover: (i) => {
        if (i === hover) return;
        hover = i;
        readout();
      } });
      fill(next);
      if (announce) said.textContent = `已換成 ${t.code} ${NAMES[t.code] || ""}`;
    } catch (e) {
      if (!current()) return;
      if (!(e instanceof DataError)) console.error(e);
      model = null; // 舊標的的圖不能留在新選的標的底下
      warn.replaceChildren();
      host.replaceChildren(retryBox(e, () => load(), `${t.code} 的 K 線`));
    } finally {
      if (current()) {
        card.removeAttribute("aria-busy");
        document.dispatchEvent(new Event("data-settled")); // 外框（shell.js）聽這個更新資料狀態橫幅
      }
    }
  }

  function choose(code) {
    if (code === pick.code) return;
    pick = list.find((t) => t.code === code);
    for (const p of pickers) p.seg.set(code);
    // 網址跟著換（重新讀取、分享網址停在同一檔），但不整頁重畫、焦點留在按鈕上
    history.replaceState(history.state, "", `#/charts/${encodeURIComponent(code)}`);
    load({ announce: true });
  }

  load();
  return () => endPage(view, []);
}
