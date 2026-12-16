// K 線圖（lightweight-charts 5.2.1）：一頁建一次圖，換標的、換副圖、換主題都在同一個實例上增減序列，不整張重建。
// 顏色讀 tokens.css 的語意色（值都是 #rrggbb）。蠟燭紅漲綠跌；成交量柱不是零軸上下的長條，用中性灰（docs/DESIGN.md 第 4.3 節 A）。
// 手機（<768px）不拖曳、不縮放，用頁面上的期間鈕；十字線改由頁面的觸控與鍵盤處理（setCursor／indexAt）。
import { cssVar } from "../lw.js";
import { sma } from "../ta.js";
import { shares, price } from "../fmt.js";
import { quoteTime } from "../fugle.js";

export const PHONE = "(max-width: 767px)";

// 成交標記：同一天同方向的幾筆合成一個箭頭，寫總股數與加權平均價（Duet 檢查 U09：以前同一天的兩筆各畫一個，箭頭疊在一起看不出誰是誰）
export function mergeTrades(trades) {
  const by = new Map();
  for (const t of trades) {
    const side = t.side === "賣出" ? "賣" : "買";
    const key = `${t.date}|${side}`;
    const m = by.get(key) ?? { date: t.date, side, shares: 0, cost: 0, priced: 0 };
    m.shares += t.shares;
    if (Number.isFinite(t.price)) {
      m.cost += t.shares * t.price;
      m.priced += t.shares;
    }
    by.set(key, m);
  }
  return [...by.values()].map((m) => ({ date: m.date, side: m.side, shares: m.shares, avg: m.priced ? m.cost / m.priced : null }))
    .sort((a, b) => a.date.localeCompare(b.date) || (a.side === "買" ? -1 : 1));
}
export const markText = (m) => `${m.side} ${shares(m.shares)} 股${m.avg != null ? ` @${price(+m.avg.toFixed(2))}` : ""}`;

const palette = () => {
  const v = cssVar();
  return { card: v("--card"), ink: v("--ink"), ink2: v("--ink-2"), grid: v("--line"), axis: v("--line-2"), ref: v("--muted-ink"),
    up: v("--up"), down: v("--down"), brand: v("--brand"), vol: v("--control-line"), mark: v("--warn-ink") };
};

// signal：頁面收尾時圖表整個移除（chart.remove()），themechange 與寬度的監聽一起拿掉。
// onHover(索引或 null)：滑鼠在圖上停在第幾根（離開是 null）
export function createKChart(LW, box, { signal, onHover }) {
  const chart = LW.createChart(box, { autoSize: true });
  const main = [], sub = [];
  let model = null, ind = "off", candles = null, at = new Map(), c = palette();
  const phone = window.matchMedia(PHONE);

  const look = () => {
    c = palette();
    chart.applyOptions({
      layout: { background: { type: LW.ColorType.Solid, color: c.card }, textColor: c.ink2, fontSize: 12,
        fontFamily: getComputedStyle(document.body).fontFamily },
      grid: { vertLines: { visible: false }, horzLines: { color: c.grid } },
      rightPriceScale: { borderColor: c.axis },
      // minBarSpacing：「全部」期間的 K 棒很多，預設的下限會讓最舊的那段擠到畫面外
      timeScale: { borderColor: c.axis, minBarSpacing: 0.02, lockVisibleTimeRangeOnResize: true },
      crosshair: { mode: LW.CrosshairMode.Normal },
      localization: { locale: "zh-TW", dateFormat: "yyyy/MM/dd" },
    });
  };
  // 手機：整張圖不拖曳、不縮放（兩指、滾輪、拖座標軸），垂直滑動就是捲頁。電腦版照舊
  const gestures = () => chart.applyOptions(phone.matches ? { handleScroll: false, handleScale: false } : { handleScroll: true, handleScale: true });

  const clear = (list) => {
    while (list.length) chart.removeSeries(list.pop());
  };
  const add = (list, definition, options, data, pane = 0) => {
    const s = chart.addSeries(definition, options, pane);
    s.setData(data);
    list.push(s);
    return s;
  };

  const lineOpts = { lineWidth: 2, priceLineVisible: false, crosshairMarkerVisible: false };

  function paintMain() {
    const { bars, mas, intraday, trades } = model;
    candles = add(main, LW.CandlestickSeries, { upColor: c.up, downColor: c.down, wickUpColor: c.up, wickDownColor: c.down, borderVisible: false }, bars);
    // 兩條均線除了顏色，線型也不同（實線／虛線）
    const quiet = { ...lineOpts, lastValueVisible: false };
    add(main, LW.LineSeries, { ...quiet, color: c.ink }, sma(bars, mas[0]));
    const long = sma(bars, mas[1]);
    if (long.length) add(main, LW.LineSeries, { ...quiet, color: c.brand, lineStyle: LW.LineStyle.Dashed }, long);
    if (intraday && Number.isFinite(intraday.price)) {
      candles.createPriceLine({ price: intraday.price, color: c.ink2, lineWidth: 1, lineStyle: LW.LineStyle.Dotted,
        axisLabelVisible: true, title: `富果 ${quoteTime(intraday).replace("今天", "").trim()}` });
    }
    // 成交標記：只標在有 K 棒的日子
    const marks = mergeTrades(trades).map((m) => {
      const buy = m.side === "買";
      return { time: m.date, position: buy ? "belowBar" : "aboveBar", shape: buy ? "arrowUp" : "arrowDown", color: c.mark, text: markText(m) };
    });
    if (marks.length) LW.createSeriesMarkers(candles, marks);
  }

  // 副圖（主圖：副圖＝3：1）：成交量＋20 日均量、MACD、DMI（ADX 25 參考線）、乖離率（0 軸）、RSI14（30／70）
  function paintSub() {
    if (ind === "off") return;
    const { bars, calc, mas: [n1, n2], pick: { market } } = model;
    const p1 = { type: "price", precision: 1, minMove: 0.1 };
    const atLeast = (lo, hi) => (orig) => {
      const r = orig();
      return { priceRange: { minValue: Math.min(lo, r?.priceRange?.minValue ?? lo), maxValue: Math.max(hi, r?.priceRange?.maxValue ?? hi) } };
    };
    const ref = (s, price, title) => s.createPriceLine({ price, color: c.ref, lineWidth: 1, lineStyle: LW.LineStyle.Solid, axisLabelVisible: false, title });
    const line = (data, color, title, extra = {}) =>
      add(sub, LW.LineSeries, { ...lineOpts, lastValueVisible: true, priceFormat: p1, color, title, ...extra }, data, 1);
    const histogram = (data, priceFormat) => add(sub, LW.HistogramSeries, { priceFormat, priceLineVisible: false, lastValueVisible: false }, data, 1);
    const of = (m, get) => [...m].map(([time, x]) => ({ time, value: get(x) })).filter((x) => x.value != null);
    const dashed = { lineStyle: LW.LineStyle.Dashed };
    let first;
    if (ind === "vol") {
      const unit = market === "tw" ? 1000 : 1, volFmt = { type: "volume" };
      first = histogram(bars.filter((b) => b.volume > 0).map((b) => ({ time: b.time, value: b.volume / unit, color: c.vol })), volFmt);
      line(of(calc.vavg, (x) => x / unit), c.brand, "20 日均量", { priceFormat: volFmt, lastValueVisible: false });
    } else if (ind === "macd") {
      const small = bars.at(-1).close < 50;
      const pf = { type: "price", precision: small ? 3 : 2, minMove: small ? 0.001 : 0.01 };
      first = histogram(of(calc.macd, (x) => x.hist).map((x) => ({ ...x, color: x.value >= 0 ? c.up : c.down })), pf);
      line(of(calc.macd, (x) => x.dif), c.ink, "DIF", { priceFormat: pf });
      line(of(calc.macd, (x) => x.dea), c.brand, "DEA", { priceFormat: pf, ...dashed });
      ref(first, 0, "");
    } else if (ind === "dmi") {
      // +DI／−DI 不是漲跌數字，不用紅綠：靠線型分
      first = line(of(calc.dmi, (x) => x.adx), c.brand, "ADX", { autoscaleInfoProvider: atLeast(0, 50) });
      line(of(calc.dmi, (x) => x.pdi), c.ink, "+DI");
      line(of(calc.dmi, (x) => x.mdi), c.ink, "−DI", dashed);
      ref(first, 25, "25");
    } else if (ind === "bias") {
      first = line(of(calc.bias1, (x) => x), c.ink, `MA${n1}`);
      line(of(calc.bias2, (x) => x), c.brand, `MA${n2}`, dashed);
      ref(first, 0, "");
    } else {
      first = line(of(calc.rsi, (x) => x), c.brand, "RSI14", { autoscaleInfoProvider: atLeast(0, 100) });
      ref(first, 30, "30");
      ref(first, 70, "70");
    }
    first.priceScale().applyOptions({ scaleMargins: { top: 0.08, bottom: 0.06 } });
    chart.panes().forEach((pane, i) => pane.setStretchFactor(i === 0 ? 3 : 1));
  }

  // 先拿掉副圖、再拿掉主圖：反過來的話主圖那一格空了會先被收掉，副圖變成第一格
  const repaint = () => {
    clear(sub);
    clear(main);
    if (!model) return;
    paintMain();
    paintSub();
  };

  const ts = () => chart.timeScale();
  const range = () => ts().getVisibleLogicalRange();
  const clamp = (i) => Math.max(0, Math.min(model.bars.length - 1, i));

  look();
  gestures();
  chart.subscribeCrosshairMove((p) => {
    if (model) onHover(p.time ? at.get(p.time) ?? null : null);
  });
  phone.addEventListener("change", gestures, { signal });
  // 換深淺色：同一張圖換顏色，看的範圍不變
  document.addEventListener("themechange", () => {
    const keep = range();
    look();
    repaint();
    if (keep) ts().setVisibleLogicalRange(keep);
  }, { signal });
  signal.addEventListener("abort", () => {
    model = null;
    chart.remove();
  }, { once: true });

  return {
    setModel(next, indicator) {
      clear(sub);
      clear(main);
      model = next;
      ind = indicator;
      at = new Map(model.bars.map((b, i) => [b.time, i]));
      paintMain();
      paintSub();
    },
    // 只增減副圖那一格，主圖與看的範圍都不動
    setIndicator(indicator) {
      ind = indicator;
      if (!model) return;
      clear(sub);
      paintSub();
    },
    // from、to 是 K 棒的序號（可以是小數，右邊多留的空白靠 to 超過最後一根）
    show(from, to) {
      ts().setVisibleLogicalRange({ from, to });
    },
    // 畫面上看得到的第一根與最後一根
    visible() {
      const r = range();
      return r ? { first: clamp(Math.ceil(r.from)), last: clamp(Math.floor(r.to)) } : { first: 0, last: model.bars.length - 1 };
    },
    // 十字線移到第 i 根；那一根在畫面外就把畫面推過去（寬度不變）
    setCursor(i) {
      const bar = model.bars[clamp(i)];
      const r = range();
      if (r && (i < r.from || i > r.to)) {
        const width = r.to - r.from;
        const from = i < r.from ? i - 0.5 : i + 0.5 - width;
        ts().setVisibleLogicalRange({ from, to: from + width });
      }
      chart.setCrosshairPosition(bar.close, bar.time, candles);
    },
    clearCursor() {
      chart.clearCrosshairPosition();
    },
    indexAt(clientX) {
      const logical = ts().coordinateToLogical(clientX - box.getBoundingClientRect().left);
      return logical == null || !model ? null : clamp(Math.round(logical));
    },
  };
}
