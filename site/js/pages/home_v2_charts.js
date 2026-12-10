// 自己畫的 SVG 圖（才能做畫線、長高、變形、指針這些動態）：總覽（home_v2.js）與資產頁用。
// signal：頁面收尾時 abort，掛在 document 上的監聽與尺寸監看一起拿掉。
// 規則照 docs/DESIGN.md 5.3：一個 y 軸、2px 線、淡格線、零軸稍深、兩條以上有圖例並在末端標數值、十字線＋深色浮層、
// 滑鼠／觸控／鍵盤、缺值斷線不內插；每張圖是 role="img" 加一句摘要，另附「看數字」表。
import { el, isNum, shortDate, tone, zeroed } from "../fmt.js";
import { playOnVisible, reduced, tween, cancelTween, lifetime, retireLife } from "../motion.js";

const NS = "http://www.w3.org/2000/svg";
const svg = (tag, attrs = {}, ...children) => {
  const n = document.createElementNS(NS, tag);
  // style 不能用 setAttribute：CSP 的 style-src 'self' 會擋掉行內 style 屬性；cssText 走 CSSOM，不受限
  for (const [k, v] of Object.entries(attrs)) if (v != null && v !== false) (k === "style" ? (n.style.cssText = v) : n.setAttribute(k, v));
  for (const c of children) if (c != null) n.append(c);
  return n;
};
const text = (attrs, content) => svg("text", attrs, String(content));
const ymd = (d) => (d || "—").replaceAll("-", "/");
const niceStep = (span, parts) => {
  const raw = span / parts || 1, p = 10 ** Math.floor(Math.log10(raw));
  return [1, 2, 2.5, 5, 10].map((m) => m * p).find((s) => s >= raw);
};
// 每日／每週損益（台幣，顯示到元）：顯示是 0 就是平盤
const moveWord = (v) => (zeroed(v, 0) > 0 ? "上漲" : zeroed(v, 0) < 0 ? "下跌" : "平盤");
let uid = 0;

// 給讀屏軟體的朗讀區：至少隔 300ms 才換一次，連按方向鍵時只唸最後停下的那天。
// 先清空、過一下再寫：跟上一句一模一樣（停在頭尾又按一次方向鍵）讀屏也會再念
export function speaker(node) {
  let last = 0, timer = 0;
  return (message) => {
    clearTimeout(timer);
    node.textContent = "";
    timer = setTimeout(() => {
      node.textContent = message;
      last = performance.now();
    }, Math.max(50, 300 - (performance.now() - last)));
  };
}

// 滑鼠移動、點擊、觸控、←／→、Home／End、Esc；點圖以外收起。idxAt(clientX) → 第幾點；show(i)、hide()
// 觸控：垂直滑動交給捲頁（touch-action: pan-y），點一下或水平拖曳才移動十字線
function interact(wrap, tip, { count, idxAt, show, hide, signal }) {
  let active = -1, touch = null;
  const set = (i) => {
    active = Math.max(0, Math.min(count() - 1, i));
    wrap.classList.add("active");
    show(active);
  };
  const off = () => {
    if (active < 0) return;
    active = -1;
    wrap.classList.remove("active");
    hide();
  };
  const at = (e) => count() && set(idxAt(e.clientX));
  // 圖重畫過後，把還選著的那一天畫回去
  const again = () => {
    if (active >= 0 && count()) set(active);
  };
  wrap.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "touch") touch = { x: e.clientX, y: e.clientY, drag: false };
    else at(e);
  });
  wrap.addEventListener("pointermove", (e) => {
    if (e.pointerType !== "touch") return at(e);
    if (!touch) return;
    const dx = Math.abs(e.clientX - touch.x), dy = Math.abs(e.clientY - touch.y);
    if (touch.drag || (dx > 8 && dx > dy)) {
      touch.drag = true;
      at(e);
    }
  });
  wrap.addEventListener("pointerup", (e) => {
    if (e.pointerType === "touch" && touch && !touch.drag && Math.hypot(e.clientX - touch.x, e.clientY - touch.y) < 10) at(e);
    touch = null;
  });
  wrap.addEventListener("pointercancel", () => { touch = null; });
  wrap.addEventListener("pointerleave", (e) => e.pointerType === "mouse" && off());
  // 浮層可以把滑鼠移上去（WCAG 1.4.13）：在浮層上移動不改選到的日期
  for (const type of ["pointermove", "pointerdown", "pointerup"]) tip?.addEventListener(type, (e) => e.stopPropagation());
  // 點別處收起；滑鼠停在圖上（沒有焦點）時 Esc 也能收
  const away = (e) => {
    if (!wrap.isConnected) {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", esc);
    } else if (!wrap.contains(e.target)) off();
  };
  const esc = (e) => e.key === "Escape" && off();
  // signal：頁面收尾時一起拿掉（重新讀取換掉的舊圖靠上面的 isConnected）
  document.addEventListener("pointerdown", away, { signal });
  document.addEventListener("keydown", esc, { signal });
  wrap.addEventListener("focus", () => count() && active < 0 && set(count() - 1));
  wrap.addEventListener("blur", off);
  wrap.addEventListener("keydown", (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return; // Alt+← 是瀏覽器的上一頁，不攔
    const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (step) set((active < 0 ? count() - 1 : active) + step);
    else if (e.key === "Home") set(0);
    else if (e.key === "End") set(count() - 1);
    else return;
    e.preventDefault();
  });
  return { off, again };
}

// 放進頁面後量寬度重畫。不用 requestAnimationFrame（背景分頁不會跑）
// life：這張圖自己的壽命（lifetime）；頁面收尾、圖被換掉、或已經離開頁面才建出來的，ResizeObserver 都不能留著
function responsive(wrap, draw, life) {
  if (life.signal.aborted) return;
  let width = 0, timer = 0, attached = false;
  const check = () => {
    // 接上過頁面又被換掉的（重新讀取）就不再看；剛建好還沒接上的要繼續等
    if (!wrap.isConnected) {
      if (attached) retireLife(life);
      return;
    }
    attached = true;
    const w = Math.round(wrap.clientWidth);
    if (w && w !== width) {
      width = w;
      draw(w);
    }
  };
  const ro = new ResizeObserver(() => {
    clearTimeout(timer);
    timer = setTimeout(check, 0);
  });
  ro.observe(wrap);
  life.signal.addEventListener("abort", () => {
    ro.disconnect();
    clearTimeout(timer);
  }, { once: true });
  setTimeout(check, 0);
}

// 「看數字」表：有標題列與列標題，橫捲的容器可以用鍵盤捲。note：抽樣、加總這類說明，寫在 caption 裡（看得到）
function dataTable(label, columns, rows, { cls = "", note = "" } = {}) {
  return el("div", { class: `table-wrap ${cls}`, tabindex: "0", role: "region", "aria-label": `${label}的數字表` }, el("table", {},
    note ? el("caption", { class: "ch-cap" }, el("span", { class: "sr-only" }, label), note) : el("caption", { class: "sr-only" }, label),
    el("thead", {}, el("tr", {}, columns.map((c, k) => el("th", { scope: "col", class: k ? "r" : "" }, c)))),
    el("tbody", {}, rows.map(([first, ...cells]) => el("tr", {}, el("th", { scope: "row" }, first),
      cells.map((c) => el("td", { class: `r ${c.cls || ""}` }, c.text ?? c)))))));
}

// ── 曲線變形（DESIGN 5.3「切換時」）────────────────────
// 一個「畫面狀態」＝ { L, R, ys: 每條線的像素高度陣列（缺值 NaN，等距分布在繪圖區）, ends: 末端點與標籤 }
const MORPH_MS = 400;
// 把等距陣列重新取樣成 n 點；任一側缺值就維持缺值（不內插過缺口）
function resample(ys, n) {
  const out = new Array(n);
  for (let j = 0; j < n; j++) {
    const f = ys.length > 1 ? (j / (n - 1)) * (ys.length - 1) : 0;
    const i = Math.floor(f), t = f - i;
    const a = ys[i], b = t > 1e-9 ? ys[i + 1] : a;
    out[j] = isNum(a) && isNum(b) ? a + (b - a) * t : NaN;
  }
  return out;
}
const lerp = (a, b, k) => (isNum(a) && isNum(b) ? a + (b - a) * k : b);
function mixFrame(a, b, k) {
  return {
    L: lerp(a.L, b.L, k), R: lerp(a.R, b.R, k), base: lerp(a.base, b.base, k),
    ys: b.ys.map((ys, s) => ys.map((y, j) => (isNum(y) ? lerp(a.ys[s]?.[j], y, k) : NaN))),
    ends: b.ends.map((e, s) => {
      const from = a.ends[s];
      return e && from ? { x: lerp(from.x, e.x, k), y: lerp(from.y, e.y, k), v: lerp(from.v, e.v, k), ly: lerp(from.ly, e.ly, k) } : e;
    }),
  };
}

// ── 折線／面積圖 ───────────────────────────────────────
// get()：{ points: [{ date, values: [..] }], series: [{ name, color, dashed, area }], diffLabel, period, between, baseline }
//   between：兩條線之間填漲跌色；baseline（數字，單一條線時）：線跟這個值之間填漲跌色，縱軸一定含它
// onActive(point | null)：十字線停在哪一天（null＝收起）
// fmt.axis(v)、fmt.value(v)、fmt.diff(d)、fmt.end(v)（線末端的短寫法，沒給就用 axis）
//   fmt.round(v)（可省）：value 顯示時的四捨五入；有給的話差距＝兩個四捨五入後的數相減，同一列自己減得起來
// compact：窄卡的迷你圖，沒有座標軸，只在線的末端標數值
// 以下是試算頁（橫軸不是日期）用的選項，不給就是原本的行為：
//   fmt.x(point)：橫軸、浮層、朗讀、看數字表第一欄的寫法；fmt.xName：那一欄的欄名；fmt.xUnit：「按左右鍵看每一◯」的字
//   series[].thin：細線；series[].end(v)：這條線末端自己的寫法
//   get() 另可給 diff:false（不算第 0、1 條線的差距）、max（縱軸上限：超過的部分截掉，末端標在圖頂寫「↑」）、
//   marks: [{ i, label }]（第 i 點畫一條直線）、every（看數字表每幾點一列）、summary（取代自動產生的 aria 摘要）
export function lineChart({ get, fmt, label, height = 190, compact = false, onActive, signal: page }) {
  // 每張圖自己的壽命：頁面收尾或這張圖被換掉（wrap._dispose，home_v2 的 retire 呼叫）時，document 的監聽、尺寸監看、補間一起拿掉
  const life = lifetime(page), signal = life.signal;
  const holder = el("div", { class: "ch-svgbox" });
  const tip = el("div", { class: "ch-tip", "aria-hidden": "true" });
  const live = el("div", { class: "sr-only", "aria-live": "polite" });
  const wrap = el("div", { class: "ch-wrap", tabindex: "0", role: "img" }, holder, tip);
  wrap._dispose = () => retireLife(life);
  const box = el("div", { class: "ch-box" }, wrap, live);
  const say = speaker(live);
  const legend = el("div", { class: "ch-legend" });
  const table = el("details", { class: "ch-table" });
  const tableBody = el("div");
  table.append(el("summary", {}, "看數字"), tableBody);
  const id = `ch${++uid}`;
  const endFmt = fmt.end || fmt.axis;
  const endText = (series, k, v) => (series[k].end || endFmt)(v);
  const tickText = fmt.x || ((p) => shortDate(p.date));
  const xText = fmt.x || ((p) => ymd(p.date));
  const xName = fmt.xName || "日期", xUnit = fmt.xUnit || "天";
  const round = fmt.round || ((v) => v);
  const gap = (p) => round(p.values[0]) - round(p.values[1]);
  let data = get(), geo = null, tipLeft = null;
  let width = 0, frame = null, parts = null; // frame：畫面上正在顯示的形狀；連按時下一次從這裡變
  let morphing = false; // 變形途中不畫十字線（位置是新圖的，對不上途中的曲線），到位後補畫

  const draw = (W) => {
    const { points, series } = data;
    const H = height, n = points.length;
    const vals = points.flatMap((p) => p.values).filter(isNum);
    if (!vals.length) {
      holder.replaceChildren(el("div", { class: "empty" }, "這段期間沒有資料。"));
      geo = frame = parts = null;
      return;
    }
    // 兩條以上的線，右邊留位置標末端數值
    const ends = series.map((s, k) => {
      const i = points.findLastIndex((p) => isNum(p.values[k]));
      if (i < 0) return null;
      const v = points[i].values[k], over = isNum(data.max) && v > data.max;
      return { k, i, v, over, text: `${over ? "↑" : ""}${endText(series, k, v)}`, dashed: s.dashed };
    }).filter(Boolean);
    const labelled = series.length > 1 || compact;
    const L = compact ? 4 : 52, T = 10, B = compact ? 6 : 24;
    const R = labelled ? Math.max(...ends.map((e) => e.text.length)) * 7 + 12 : 10;
    const base = series.length === 1 && isNum(data.baseline) ? data.baseline : null;
    let lo = Math.min(...vals, ...(base == null ? [] : [base])), hi = Math.max(...vals, ...(base == null ? [] : [base]));
    const capped = isNum(data.max) && hi > data.max; // 有超過上限的值才算截掉
    if (capped) hi = data.max;
    const nonneg = lo >= 0;
    const pad = (hi - lo || Math.abs(hi) || 1) * 0.12;
    lo = nonneg ? Math.max(0, lo - pad) : lo - pad; // 資料全都 ≥0：下限不低於 0
    if (!capped) hi += pad;
    const step = niceStep(hi - lo, compact ? 2 : 4);
    lo = Math.floor(lo / step) * step;
    hi = Math.ceil(hi / step) * step;
    const x = (i) => L + (n > 1 ? (i / (n - 1)) * (W - L - R) : (W - L - R) / 2);
    const y = (v) => T + ((hi - v) / (hi - lo)) * (H - T - B);
    geo = { x, y, W, L, R };
    const root = svg("svg", { class: "ch-svg", viewBox: `0 0 ${W} ${H}`, width: W, height: H, "aria-hidden": "true" });
    const made = { W, H, B, series, root, lines: [], areas: [], dots: [], labels: [], gain: null };
    // 座標軸（格線、刻度字、日期、零軸）自成一組：切換期間時新舊交叉淡入
    const axis = svg("g", { class: "ch-axis" });
    root.append(axis);
    if (!compact) {
      for (let k = 0; k <= Math.round((hi - lo) / step); k++) {
        const v = lo + k * step;
        axis.append(svg("line", { class: "ch-grid", x1: L, x2: W - R, y1: y(v), y2: y(v) }));
        axis.append(text({ class: "ch-axis-t", x: L - 8, y: y(v) + 4, "text-anchor": "end" }, fmt.axis(v, step)));
      }
      for (const i of [...new Set([0, Math.round((n - 1) / 2), n - 1])]) {
        axis.append(text({ class: "ch-axis-t", x: x(i), y: H - 5, "text-anchor": n === 1 ? "middle" : i === 0 ? "start" : i === n - 1 ? "end" : "middle" }, tickText(points[i])));
      }
      for (const m of data.marks || []) {
        axis.append(svg("line", { class: "ch-mark", x1: x(m.i), x2: x(m.i), y1: T, y2: H - B }));
        const left = x(m.i) > (L + W - R) / 2; // 字放在空間比較大的那一邊
        axis.append(text({ class: "ch-axis-t ch-mark-t", x: x(m.i) + (left ? -4 : 4), y: T + 9, "text-anchor": left ? "end" : "start" }, m.label));
      }
    }
    if (lo <= 0 && hi > 0) axis.append(svg("line", { class: "ch-zero", x1: L, x2: W - R, y1: y(0), y2: y(0) }));
    // 缺值不內插：遇到沒有值就斷開
    const path = (k) => points.map((p, i) => (isNum(p.values[k]) ? `${i && isNum(points[i - 1].values[k]) ? "L" : "M"}${x(i).toFixed(1)},${y(p.values[k]).toFixed(1)}` : "")).join("");
    // 兩線之間（或線與基準值之間）的面積：資產線在投入成本上面填漲色（賺）、下面填跌色（賠），不填整條線下面
    const other = data.between && series.length > 1 ? (i) => points[i].values[1] : base == null ? null : () => base;
    if (other) {
      const both = points.map((p, i) => i).filter((i) => isNum(points[i].values[0]) && isNum(other(i)));
      if (both.length > 1) {
        const pt = (i) => `${x(i).toFixed(1)},${y(points[i].values[0]).toFixed(1)}`;
        const under = (i) => `${x(i).toFixed(1)},${y(other(i)).toFixed(1)}`;
        const shape = `M${both.map(pt).join("L")}L${both.slice().reverse().map(under).join("L")}Z`;
        const edge = `${both.map((i) => `L${under(i)}`).join("")}`;
        const x0 = x(both[0]).toFixed(1), x1 = x(both.at(-1)).toFixed(1);
        const clipGain = svg("path", { d: `M${x0},0${edge}L${x1},0Z` }), clipLoss = svg("path", { d: `M${x0},${H}${edge}L${x1},${H}Z` });
        root.append(svg("defs", {}, svg("clipPath", { id: `${id}-gain` }, clipGain), svg("clipPath", { id: `${id}-loss` }, clipLoss)));
        const fills = ["gain", "loss"].map((side) => svg("path", { class: `ch-area ch-${side}`, d: shape, "clip-path": `url(#${id}-${side})` }));
        root.append(...fills);
        made.gain = { clipGain, clipLoss, fills };
      }
    }
    series.forEach((s, k) => {
      if (!s.area) return;
      const idx = points.map((p, i) => (isNum(p.values[k]) ? i : -1)).filter((i) => i >= 0);
      if (idx.length < 2) return;
      const grad = svg("linearGradient", { id: `${id}-g${k}`, x1: 0, y1: 0, x2: 0, y2: 1 },
        svg("stop", { offset: "0", style: `stop-color:${s.color};stop-opacity:.32` }),
        svg("stop", { offset: "1", style: `stop-color:${s.color};stop-opacity:0` }));
      root.append(svg("defs", {}, grad));
      made.areas[k] = svg("path", { class: "ch-area", fill: `url(#${id}-g${k})`,
        d: `M${x(idx[0]).toFixed(1)},${H - B}${path(k).replace(/M/g, "L")}L${x(idx.at(-1)).toFixed(1)},${H - B}Z` });
      root.append(made.areas[k]);
    });
    // 超過上限的線用繪圖區的矩形截掉（線從圖頂穿出去）
    let clip = null;
    if (capped) {
      clip = `url(#${id}-cap)`;
      root.append(svg("defs", {}, svg("clipPath", { id: `${id}-cap` }, svg("rect", { x: 0, y: y(hi), width: W, height: H - B - y(hi) + 2 }))));
    }
    series.slice().reverse().forEach((s) => {
      const k = series.indexOf(s);
      const over = capped && points.some((p) => p.values[k] > hi);
      made.lines[k] = svg("path", { class: `ch-line${s.dashed ? " dashed" : ""}${s.thin ? " thin" : ""}`, d: path(k), pathLength: s.dashed ? null : 1, style: `stroke:${s.color}`, "clip-path": over ? clip : null });
      root.append(made.lines[k]);
    });
    const tips = series.map(() => null); // 每條線的末端：{ x, y, v, ly }
    const endY = (e) => y(e.over ? hi : e.v);
    for (const e of ends) {
      tips[e.k] = { x: x(e.i), y: endY(e), v: e.v, ly: endY(e) + 4 };
      if (e.dashed || e.over) continue;
      made.dots[e.k] = svg("circle", { class: "ch-dot ch-enddot", cx: x(e.i), cy: y(e.v), r: 4, style: `fill:${series[e.k].color}` });
      root.append(made.dots[e.k]);
    }
    if (labelled) {
      // 由上到下排，兩個標籤至少隔 13px
      const placed = ends.map((e) => ({ ...e, ly: endY(e) + 4 })).sort((a, b) => a.ly - b.ly);
      for (let i = 1; i < placed.length; i++) placed[i].ly = Math.max(placed[i].ly, placed[i - 1].ly + 13);
      const over = (placed.at(-1)?.ly ?? 0) - (H - 2);
      if (over > 0) for (const p of placed) p.ly -= over;
      for (const p of placed) {
        tips[p.k].ly = p.ly;
        made.labels[p.k] = text({ class: `ch-end-t${p.dashed ? " dashed" : ""}`, x: x(p.i) + 8, y: p.ly }, p.text);
        root.append(made.labels[p.k]);
      }
    }
    root.append(svg("line", { class: "ch-cross", x1: -10, x2: -10, y1: T, y2: H - B }));
    for (const s of series) root.append(svg("circle", { class: "ch-dot ch-hov", r: 4, cx: -20, cy: -20, style: `fill:${s.color}` }));
    holder.replaceChildren(root);
    parts = made;
    frame = { L, R, base: base == null ? null : y(base), ys: series.map((_, k) => points.map((p) => (isNum(p.values[k]) ? y(p.values[k]) : NaN))), ends: tips };
  };

  // 把畫面狀態寫回 SVG（變形途中用；到位後整張重畫成精確的資料點）
  const paint = (f) => {
    const { W, H, B, lines, areas, dots, labels, gain } = parts;
    const count = f.ys[0].length;
    const X = (j) => f.L + (count > 1 ? (j / (count - 1)) * (W - f.L - f.R) : (W - f.L - f.R) / 2);
    const pt = (s, j) => `${X(j).toFixed(1)},${f.ys[s][j].toFixed(1)}`;
    const line = (s) => f.ys[s].map((v, j) => (isNum(v) ? `${j && isNum(f.ys[s][j - 1]) ? "L" : "M"}${pt(s, j)}` : "")).join("");
    const filled = (s) => f.ys[s].map((v, j) => (isNum(v) ? j : -1)).filter((j) => j >= 0);
    f.ys.forEach((_, s) => {
      lines[s]?.setAttribute("d", line(s));
      const idx = areas[s] ? filled(s) : [];
      if (idx.length > 1) areas[s].setAttribute("d", `M${X(idx[0]).toFixed(1)},${H - B}${line(s).replace(/M/g, "L")}L${X(idx.at(-1)).toFixed(1)},${H - B}Z`);
      const e = f.ends[s];
      if (!e) return;
      dots[s]?.setAttribute("cx", e.x);
      dots[s]?.setAttribute("cy", e.y);
      if (labels[s]) {
        labels[s].setAttribute("x", e.x + 8);
        labels[s].setAttribute("y", e.ly);
        labels[s].textContent = `${isNum(data.max) && e.v > data.max ? "↑" : ""}${endText(data.series, s, e.v)}`;
      }
    });
    const floor = isNum(f.base) ? () => f.base : (j) => f.ys[1][j];
    const under = (j) => `${X(j).toFixed(1)},${floor(j).toFixed(1)}`;
    const both = gain ? filled(0).filter((j) => isNum(floor(j))) : [];
    if (both.length > 1) {
      const edge = both.map((j) => `L${under(j)}`).join("");
      const x0 = X(both[0]).toFixed(1), x1 = X(both.at(-1)).toFixed(1);
      gain.clipGain.setAttribute("d", `M${x0},0${edge}L${x1},0Z`);
      gain.clipLoss.setAttribute("d", `M${x0},${H}${edge}L${x1},${H}Z`);
      const shape = `M${both.map((j) => pt(0, j)).join("L")}L${both.slice().reverse().map(under).join("L")}Z`;
      for (const n of gain.fills) n.setAttribute("d", shape);
    }
  };

  // 到位（或途中被重畫打斷）：整張重畫成精確的資料點，再把還選著的那一天畫回去
  const settle = () => {
    morphing = false;
    draw(width);
    ctl.again();
  };

  // 期間或模式換了：曲線從畫面上正在顯示的形狀變到新形狀（400ms、--ease-out），座標軸交叉淡入
  const morph = () => {
    cancelTween(holder);
    morphing = false;
    const from = frame;
    // 畫面上看得到的每一組座標軸都留著一起淡出（連按時不只一組），總亮度才不會突然掉下去
    const ghosts = [...(parts?.root.querySelectorAll(".ch-axis") || [])]
      .map((g) => ({ g, seen: g.style.opacity === "" ? 1 : Number(g.style.opacity) }))
      .filter((a) => a.seen > 0.02);
    if (!width) return;
    draw(width);
    // 任一邊只有 1 天時沒有線可以變，直接換圖
    if (reduced() || !from || !frame || from.ys[0].length < 2 || frame.ys[0].length < 2) return;
    const to = frame;
    const count = Math.min(300, Math.max(120, from.ys[0].length, to.ys[0].length));
    const even = (f) => ({ ...f, ys: f.ys.map((ys) => resample(ys, count)) });
    const a = even(from), b = even(to);
    const newAxis = parts.root.querySelector(".ch-axis");
    for (const { g } of ghosts) {
      g.classList.add("ch-axis-old");
      newAxis.before(g);
    }
    morphing = true;
    tween(holder, MORPH_MS, (k) => {
      if (k >= 1) return settle();
      frame = mixFrame(a, b, k);
      paint(frame);
      newAxis.style.opacity = k;
      for (const { g, seen } of ghosts) g.style.opacity = seen * (1 - k);
      return undefined;
    });
  };

  responsive(wrap, (W) => {
    cancelTween(holder);
    width = W;
    if (morphing) settle();
    else draw(W);
  }, life);
  signal.addEventListener("abort", () => cancelTween(holder), { once: true });
  const valueText = (v) => (isNum(v) ? fmt.value(v) : "沒有資料");

  const show = (i) => {
    const root = holder.querySelector("svg");
    if (!geo || !root) return;
    if (morphing) {
      wrap.classList.remove("active"); // 浮層也等到位再開
      return;
    }
    const { points, series, diffLabel } = data;
    const p = points[i];
    const xx = geo.x(i);
    const cross = root.querySelector(".ch-cross");
    cross.setAttribute("x1", xx);
    cross.setAttribute("x2", xx);
    root.querySelectorAll(".ch-hov").forEach((dot, k) => {
      const seen = isNum(p.values[k]) && !(isNum(data.max) && p.values[k] > data.max); // 截掉的部分不放點
      dot.setAttribute("cx", seen ? xx : -20);
      dot.setAttribute("cy", seen ? geo.y(p.values[k]) : -20);
    });
    const diff = data.diff !== false && series.length > 1 && isNum(p.values[0]) && isNum(p.values[1]) ? gap(p) : null;
    tip.replaceChildren(el("div", { class: "tip-d" }, xText(p)),
      ...series.map((s, k) => el("div", { class: "tip-r" }, el("span", {}, el("i", { class: "ch-key", style: { background: s.color } }), s.name),
        el("b", {}, isNum(p.values[k]) ? fmt.value(p.values[k]) : "—"))),
      ...(diff != null ? [el("div", { class: "tip-r tip-diff" }, el("span", {}, diffLabel), el("b", {}, fmt.diff(diff)))] : []));
    // 浮層不蓋住選到的那一天：寬圖放在另一側的角落（只有快蓋到時才換邊），窄圖放在圖的上方
    const tw = tip.offsetWidth || 190;
    const above = compact || geo.W < 2 * tw + 24;
    wrap.classList.toggle("tip-above", above);
    if (above) tipLeft = Math.max(0, Math.min(xx - tw / 2, geo.W - tw));
    else if (tipLeft == null || (xx >= tipLeft - 6 && xx <= tipLeft + tw + 6)) tipLeft = xx < geo.W / 2 ? geo.W - tw : geo.L;
    tip.style.transform = `translateX(${tipLeft}px)`;
    say(`${xText(p)}，${series.map((s, k) => `${s.name} ${valueText(p.values[k])}`).join("，")}${diff != null ? `，${diffLabel} ${fmt.diff(diff)}` : ""}`);
    onActive?.(p);
  };
  const hide = () => {
    tipLeft = null;
    onActive?.(null);
    const root = holder.querySelector("svg");
    root?.querySelector(".ch-cross")?.setAttribute("x1", -10);
    root?.querySelector(".ch-cross")?.setAttribute("x2", -10);
    root?.querySelectorAll(".ch-hov").forEach((dot) => dot.setAttribute("cx", -20));
  };
  const idxAt = (clientX) => {
    const r = wrap.getBoundingClientRect();
    const px = ((clientX - r.left) / r.width) * geo.W;
    const n = data.points.length;
    return Math.round(((px - geo.L) / (geo.W - geo.L - geo.R)) * (n - 1));
  };
  const ctl = interact(wrap, tip, { count: () => (geo ? data.points.length : 0), idxAt, show, hide, signal });

  const meta = () => {
    const { points, series, diffLabel, period } = data;
    const first = points[0], last = points.at(-1);
    const keys = `按左右鍵看每一${xUnit}，Home、End 到頭尾，Esc 收起。`;
    wrap.setAttribute("aria-label", first
      ? data.summary ? `${data.summary}${keys}`
        : `${label}${period ? `，${period}` : ""}，${xText(first)} 到 ${xText(last)}：${series.map((s, k) => `${s.name}從 ${valueText(first.values[k])} 到 ${valueText(last.values[k])}`).join("；")}。${keys}`
      : `${label}：這段期間沒有資料。`);
    legend.replaceChildren(...(series.length > 1 ? series.map((s) => el("span", {},
      el("i", { class: `ch-key${s.dashed ? " dashed" : ""}`, style: s.dashed ? { borderColor: s.color } : { background: s.color } }), s.name)) : []));
    const every = data.every || (points.length > 24 ? 5 : 1);
    const rows = points.filter((_, i) => i % every === 0 || i === points.length - 1);
    if (!fmt.x) rows.reverse(); // 日期由新到舊；年、年齡由小到大
    const withDiff = data.diff !== false && series.length > 1;
    tableBody.replaceChildren(
      dataTable(label, [xName, ...series.map((s) => s.name), ...(withDiff ? [diffLabel] : [])],
        rows.map((p) => [xText(p), ...series.map((_, k) => (isNum(p.values[k]) ? fmt.value(p.values[k]) : "—")),
          ...(withDiff ? [isNum(p.values[0]) && isNum(p.values[1]) ? fmt.diff(gap(p)) : "—"] : [])]),
        { note: every > 1 ? "（每 5 個交易日一列，含最後一天）" : "" }));
  };
  meta();
  playOnVisible(wrap);

  return {
    node: box,
    legend,
    table,
    // 期間或模式換了：曲線變形（動態關掉時直接換成新圖）
    update() {
      data = get();
      ctl.off();
      wrap.classList.remove("play");
      morph();
      meta();
    },
  };
}

// 長條只有資料端是圓角：往上長的圓上緣，往下長的圓下緣
function barPath(x, y0, w, h, up) {
  const r = Math.min(2, w / 2, h);
  const end = up ? y0 - h : y0 + h, back = up ? end + r : end - r;
  return `M${x},${y0}V${back}Q${x},${end} ${x + r},${end}H${x + w - r}Q${x + w},${end} ${x + w},${back}V${y0}Z`;
}

// ── 每日損益長條：由零軸長出來（負的往下），滑過時其他變暗、onActive 換標題 ──
// rows：[{ date, pnl }]；或 get(寬度) → { rows, unit: "天"|"週" }（資料跟著寬度換，onGroup(unit) 讓外面改標題），update() 重新取資料
// note：數字表 caption 的附註（例如四捨五入的說明）
export function barChart({ rows: fixed, get, fmt, label, height = 104, onActive, onGroup, note = "", signal: page }) {
  const life = lifetime(page), signal = life.signal; // 見 lineChart
  const holder = el("div", { class: "ch-svgbox" });
  const live = el("div", { class: "sr-only", "aria-live": "polite" });
  const wrap = el("div", { class: "ch-wrap bars", tabindex: "0", role: "img" }, holder);
  wrap._dispose = () => retireLife(life);
  const box = el("div", { class: "ch-box" }, wrap, live);
  const say = speaker(live);
  let rows = fixed ?? [], unit = "天", width = 0;
  const day = (r) => (isNum(r.pnl) ? `${moveWord(r.pnl)} ${fmt(r.pnl)}` : "沒有資料");
  const numbers = () => dataTable(label, unit === "週" ? ["週（第一個交易日）", "當週損益"] : ["日期", "當天損益"],
    rows.slice().reverse().map((r) => [ymd(r.date), { text: isNum(r.pnl) ? fmt(r.pnl) : "—", cls: tone(r.pnl, 0) }]),
    { cls: "short", note: `${unit === "週" ? "（每週加總）" : ""}${note}` });
  const describe = () => {
    const ups = rows.filter((r) => r.pnl > 0).length, downs = rows.filter((r) => r.pnl < 0).length;
    const one = unit === "週" ? "週" : "天";
    wrap.setAttribute("aria-label", rows.length
      ? `${label}${unit === "週" ? "（每週加總）" : ""}，${ymd(rows[0].date)} 到 ${ymd(rows.at(-1).date)}：上漲 ${ups} ${one}、下跌 ${downs} ${one}，第一${one}${day(rows[0])}，最後一${one}${day(rows.at(-1))}。按左右鍵看每一${one}，Home、End 到頭尾，Esc 收起。`
      : `${label}：沒有資料。`);
  };
  const table = el("details", { class: "ch-table" }, el("summary", {}, "看數字"));
  // 取資料；跟畫面上的不一樣才換說明與數字表
  let shownKey = null;
  const load = (W) => {
    if (get) {
      const next = get(W);
      rows = next.rows;
      unit = next.unit;
    }
    const key = `${unit}|${rows.map((r) => `${r.date}:${r.pnl}`).join(",")}`;
    if (key === shownKey) return;
    shownKey = key;
    describe();
    table.querySelector(".table-wrap")?.remove();
    table.querySelector("summary").after(numbers());
    onGroup?.(unit);
  };
  load(Number.MAX_SAFE_INTEGER); // 還沒量到寬度：先當作夠寬
  let geo = null;
  const draw = (W) => {
    width = W;
    load(W);
    const H = height, n = rows.length;
    if (!n) {
      holder.replaceChildren(el("div", { class: "empty" }, "這段期間沒有資料。"));
      geo = null;
      return;
    }
    const vals = rows.map((r) => r.pnl).filter(isNum);
    const hi = Math.max(0, ...vals), lo = Math.min(0, ...vals);
    const span = hi - lo || 1;
    const T = 2, B = 16;
    const y = (v) => T + ((hi - v) / span) * (H - T - B);
    const slot = W / n;
    const bw = Math.max(2, slot - 2);
    geo = { W, slot };
    const root = svg("svg", { class: "ch-svg", viewBox: `0 0 ${W} ${H}`, width: W, height: H, "aria-hidden": "true" });
    // 游標那天的底色：當天損益很小時長條只有 1px，靠這條看得出是哪一天
    root.append(svg("rect", { class: "bar-cur", x: -slot, y: 0, width: slot, height: H - B + 2 }));
    rows.forEach((r, i) => {
      if (!isNum(r.pnl)) return; // 缺的那天留空，不畫成 0
      const h = Math.max(1, Math.abs(y(r.pnl) - y(0)));
      const up = r.pnl >= 0;
      const bar = svg("path", { class: `bar b-${tone(r.pnl, 0)} ${up ? "from-bottom" : "from-top"}`,
        d: barPath(i * slot + (slot - bw) / 2, y(0), bw, h, up), "data-i": i });
      bar.style.setProperty("--k", n > 30 ? (i * 29) / (n - 1) : i); // 進場每根差 15ms，全部不超過約 1 秒
      root.append(bar);
    });
    root.append(svg("line", { class: "ch-zero", x1: 0, x2: W, y1: y(0), y2: y(0) }));
    root.append(text({ class: "ch-axis-t", x: 0, y: H - 3 }, shortDate(rows[0].date)));
    root.append(text({ class: "ch-axis-t", x: W, y: H - 3, "text-anchor": "end" }, shortDate(rows.at(-1).date)));
    holder.replaceChildren(root);
  };
  responsive(wrap, draw, life);
  const mark = (i) => {
    holder.querySelectorAll(".bar").forEach((b) => b.classList.toggle("on", Number(b.dataset.i) === i));
    if (geo) holder.querySelector(".bar-cur")?.setAttribute("x", i < 0 ? -geo.slot : i * geo.slot);
  };
  const ctl = interact(wrap, null, {
    signal,
    count: () => (geo ? rows.length : 0),
    idxAt: (clientX) => Math.floor((clientX - wrap.getBoundingClientRect().left) / geo.slot),
    show: (i) => {
      wrap.classList.remove("play"); // 進場動畫還在跑時先停掉，變暗才看得出來
      mark(i);
      onActive(rows[i]);
      say(`${ymd(rows[i].date)}，${day(rows[i])}`);
    },
    hide: () => {
      mark(-1);
      onActive(null);
    },
  });
  playOnVisible(wrap);
  return {
    node: box,
    table,
    update() {
      ctl.off();
      wrap.classList.remove("play");
      if (width) draw(width);
      else load(Number.MAX_SAFE_INTEGER);
    },
  };
}

// ── 進度環（本月定投）：從 0 長到定位。parts：[{ value, color }]，合計超過 total 就按比例塞滿一圈 ──
export function ring({ parts, total, center, label }) {
  const scale = Math.max(total, parts.reduce((a, p) => a + p.value, 0)) || 1;
  const root = svg("svg", { class: "ring", viewBox: "0 0 36 36", "aria-hidden": "true" });
  root.append(svg("circle", { class: "ring-track", cx: 18, cy: 18, r: 15.5, fill: "none" }));
  let start = 0;
  parts.filter((p) => p.value > 0).forEach((p, i) => {
    const len = (p.value / scale) * 100;
    const c = svg("circle", { class: "ring-seg", cx: 18, cy: 18, r: 15.5, fill: "none", pathLength: 100,
      "stroke-dasharray": `${len} ${100 - len}`, "stroke-dashoffset": -start, style: `stroke:${p.color}` });
    c.style.setProperty("--len", len);
    c.style.setProperty("--start", -start);
    c.style.setProperty("--k", i);
    root.append(c);
    start += len;
  });
  const box = el("div", { class: "ring-box", role: "img", "aria-label": label }, root, el("div", { class: "ring-center", "aria-hidden": "true" }, center));
  playOnVisible(box);
  return box;
}

// ── 偏離量表：半圓，中間是 0，兩側到 ±range；門檻 ±band 的區間畫淡色帶；指針轉到定位 ──
export function gauge({ value, band, range = 10, label }) {
  const clamped = Math.max(-range, Math.min(range, value));
  const angle = (clamped / range) * 90; // 度，0＝正上方
  const pt = (deg, r) => {
    const rad = ((deg - 90) * Math.PI) / 180;
    return [60 + r * Math.cos(rad), 60 + r * Math.sin(rad)];
  };
  const arc = (a, b, r) => {
    const [x0, y0] = pt(a, r), [x1, y1] = pt(b, r);
    return `M${x0.toFixed(2)},${y0.toFixed(2)}A${r},${r} 0 ${b - a > 180 ? 1 : 0} 1 ${x1.toFixed(2)},${y1.toFixed(2)}`;
  };
  const bandDeg = (band / range) * 90;
  const root = svg("svg", { class: "gauge", viewBox: "-15 -11 150 83", "aria-hidden": "true" });
  root.append(svg("path", { class: "g-track", d: arc(-90, 90, 48), fill: "none" }));
  root.append(svg("path", { class: "g-band", d: arc(-bandDeg, bandDeg, 48), fill: "none" }));
  for (const [v, txt] of [[-range, `−${range}`], [-band, `−${band}`], [0, "0"], [band, `+${band}`], [range, `+${range}`]]) {
    const deg = (v / range) * 90;
    const [x0, y0] = pt(deg, 42), [x1, y1] = pt(deg, 54);
    root.append(svg("line", { class: "g-tick", x1: x0, y1: y0, x2: x1, y2: y1 }));
    const [tx, ty] = pt(deg, 62); // 刻度字放在弧外，指針才不會蓋住
    root.append(text({ class: "g-t", x: tx, y: ty + 3.5, "text-anchor": "middle" }, txt));
  }
  const needle = svg("g", { class: "g-needle" }, svg("line", { x1: 60, y1: 60, x2: 60, y2: 14 }), svg("circle", { cx: 60, cy: 60, r: 4 }));
  needle.style.setProperty("--angle", `${angle}deg`);
  root.append(needle);
  const box = el("div", { class: "gauge-box", role: "img", "aria-label": label }, root);
  playOnVisible(box);
  return box;
}
