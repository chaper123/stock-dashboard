// 首頁改版示意用的小圖（自己畫 SVG，才能做畫線、長高、指針這些動態）。只有 preview-home.html 這條線會載入。
// 規則沿用舊方案第 6 節：一個 y 軸、2px 線、淡格線、兩條以上有圖例、十字線＋深色浮層、滑鼠／觸控／鍵盤、附「看數字」表、缺值不內插。
import { el, isNum, shortDate } from "../fmt.js";
import { playOnVisible, reduced } from "../motion.js";

const NS = "http://www.w3.org/2000/svg";
const svg = (tag, attrs = {}, ...children) => {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null && v !== false) n.setAttribute(k, v);
  for (const c of children) if (c != null) n.append(c);
  return n;
};
const text = (attrs, content) => svg("text", attrs, String(content));
const ymd = (d) => (d || "—").replaceAll("-", "/");
const niceStep = (span, parts) => {
  const raw = span / parts || 1, p = 10 ** Math.floor(Math.log10(raw));
  return [1, 2, 2.5, 5, 10].map((m) => m * p).find((s) => s >= raw);
};
let uid = 0;

// 滑鼠移動、點擊（觸控）、←／→、Esc；點圖以外收起。idxAt(clientX) → 第幾點；show(i)、hide()
function interact(wrap, { count, idxAt, show, hide }) {
  let active = -1;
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
  wrap.addEventListener("pointermove", (e) => count() && set(idxAt(e.clientX)));
  wrap.addEventListener("pointerdown", (e) => count() && set(idxAt(e.clientX)));
  wrap.addEventListener("pointerleave", (e) => e.pointerType === "mouse" && off());
  const outside = (e) => {
    if (!wrap.isConnected) document.removeEventListener("pointerdown", outside);
    else if (!wrap.contains(e.target)) off();
  };
  document.addEventListener("pointerdown", outside);
  wrap.addEventListener("focus", () => count() && active < 0 && set(count() - 1));
  wrap.addEventListener("blur", off);
  wrap.addEventListener("keydown", (e) => {
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      e.preventDefault();
      set((active < 0 ? count() - 1 : active) + (e.key === "ArrowLeft" ? -1 : 1));
    } else if (e.key === "Home") {
      e.preventDefault();
      set(0);
    } else if (e.key === "End") {
      e.preventDefault();
      set(count() - 1);
    } else if (e.key === "Escape") off();
  });
  return { off };
}

// 放進頁面後量寬度重畫。不用 requestAnimationFrame（背景分頁不會跑）
function responsive(wrap, draw) {
  let width = 0, timer = 0;
  const check = () => {
    if (!wrap.isConnected) return;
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
  setTimeout(check, 0);
  return () => {
    if (width) draw(width);
  };
}

// ── 折線／面積圖 ───────────────────────────────────────
// get()：{ points: [{ date, values: [..] }], series: [{ name, color, dashed, area }], diffLabel }
// fmt.axis(v)、fmt.value(v)、fmt.diff(d)
export function lineChart({ get, fmt, label, height = 190, compact = false }) {
  const holder = el("div", { class: "ch-svgbox" });
  const tip = el("div", { class: "ch-tip", "aria-hidden": "true" });
  const live = el("div", { class: "sr-only", "aria-live": "polite" });
  const wrap = el("div", { class: "ch-wrap", tabindex: "0", role: "group", "aria-label": `${label}；用左右鍵看每天的數值，Esc 收起` }, holder, tip, live);
  const legend = el("div", { class: "ch-legend" });
  const table = el("details", { class: "ch-table" });
  const tableBody = el("div");
  table.append(el("summary", {}, "看數字"), tableBody);
  const id = `ch${++uid}`;
  let data = get(), geo = null;

  const draw = (W) => {
    const { points, series } = data;
    const H = height, n = points.length;
    const L = compact ? 4 : 52, R = 10, T = 10, B = compact ? 18 : 24;
    const vals = points.flatMap((p) => p.values).filter(isNum);
    if (!vals.length) {
      holder.replaceChildren(el("div", { class: "empty" }, "這段期間沒有資料。"));
      geo = null;
      return;
    }
    let lo = Math.min(...vals), hi = Math.max(...vals);
    const pad = (hi - lo || Math.abs(hi) || 1) * 0.12;
    lo -= pad;
    hi += pad;
    const step = niceStep(hi - lo, compact ? 2 : 4);
    lo = Math.floor(lo / step) * step;
    hi = Math.ceil(hi / step) * step;
    const x = (i) => L + (n > 1 ? (i / (n - 1)) * (W - L - R) : (W - L - R) / 2);
    const y = (v) => T + ((hi - v) / (hi - lo)) * (H - T - B);
    geo = { x, y, W, L, R };
    const root = svg("svg", { class: "ch-svg", viewBox: `0 0 ${W} ${H}`, width: W, height: H, "aria-hidden": "true" });
    for (let k = 0; k <= Math.round((hi - lo) / step); k++) {
      const v = lo + k * step;
      root.append(svg("line", { class: "ch-grid", x1: L, x2: W - R, y1: y(v), y2: y(v) }));
      if (!compact) root.append(text({ class: "ch-axis-t", x: L - 8, y: y(v) + 4, "text-anchor": "end" }, fmt.axis(v, step)));
    }
    for (const i of [...new Set(compact ? [0, n - 1] : [0, Math.round((n - 1) / 2), n - 1])]) {
      root.append(text({ class: "ch-axis-t", x: x(i), y: H - 5, "text-anchor": n === 1 ? "middle" : i === 0 ? "start" : i === n - 1 ? "end" : "middle" }, shortDate(points[i].date)));
    }
    // 缺值不內插：遇到沒有值就斷開
    const path = (k) => points.map((p, i) => (isNum(p.values[k]) ? `${i && isNum(points[i - 1].values[k]) ? "L" : "M"}${x(i).toFixed(1)},${y(p.values[k]).toFixed(1)}` : "")).join("");
    series.forEach((s, k) => {
      if (!s.area) return;
      const idx = points.map((p, i) => (isNum(p.values[k]) ? i : -1)).filter((i) => i >= 0);
      if (idx.length < 2) return;
      const grad = svg("linearGradient", { id: `${id}-g${k}`, x1: 0, y1: 0, x2: 0, y2: 1 },
        svg("stop", { offset: "0", style: `stop-color:${s.color};stop-opacity:.32` }),
        svg("stop", { offset: "1", style: `stop-color:${s.color};stop-opacity:0` }));
      root.append(svg("defs", {}, grad));
      root.append(svg("path", { class: "ch-area", fill: `url(#${id}-g${k})`,
        d: `M${x(idx[0]).toFixed(1)},${H - B}${path(k).replace(/M/g, "L")}L${x(idx.at(-1)).toFixed(1)},${H - B}Z` }));
    });
    series.slice().reverse().forEach((s) => {
      const k = series.indexOf(s);
      root.append(svg("path", { class: `ch-line${s.dashed ? " dashed" : ""}`, d: path(k), pathLength: s.dashed ? null : 1, style: `stroke:${s.color}` }));
    });
    series.forEach((s, k) => {
      const i = points.findLastIndex((p) => isNum(p.values[k]));
      if (i >= 0 && !s.dashed) root.append(svg("circle", { class: "ch-dot ch-enddot", cx: x(i), cy: y(points[i].values[k]), r: 4, style: `fill:${s.color}` }));
    });
    root.append(svg("line", { class: "ch-cross", x1: -10, x2: -10, y1: T, y2: H - B }));
    for (const s of series) root.append(svg("circle", { class: "ch-dot ch-hov", r: 4, cx: -20, cy: -20, style: `fill:${s.color}` }));
    holder.replaceChildren(root);
  };

  const redraw = responsive(wrap, draw);

  const show = (i) => {
    const root = holder.querySelector("svg");
    if (!geo || !root) return;
    const { points, series, diffLabel } = data;
    const p = points[i];
    const xx = geo.x(i);
    const cross = root.querySelector(".ch-cross");
    cross.setAttribute("x1", xx);
    cross.setAttribute("x2", xx);
    root.querySelectorAll(".ch-hov").forEach((dot, k) => {
      dot.setAttribute("cx", isNum(p.values[k]) ? xx : -20);
      dot.setAttribute("cy", isNum(p.values[k]) ? geo.y(p.values[k]) : -20);
    });
    const diff = series.length > 1 && isNum(p.values[0]) && isNum(p.values[1]) ? p.values[0] - p.values[1] : null;
    tip.replaceChildren(el("div", { class: "tip-d" }, ymd(p.date)),
      ...series.map((s, k) => el("div", { class: "tip-r" }, el("span", {}, el("i", { class: "ch-key", style: { background: s.color } }), s.name),
        el("b", {}, isNum(p.values[k]) ? fmt.value(p.values[k]) : "—"))),
      ...(diff != null ? [el("div", { class: "tip-r tip-diff" }, el("span", {}, diffLabel), el("b", {}, fmt.diff(diff)))] : []));
    const tw = tip.offsetWidth || 190;
    const left = xx + 12 + tw > geo.W ? xx - 12 - tw : xx + 12;
    tip.style.transform = `translateX(${Math.max(0, Math.min(left, geo.W - tw))}px)`;
    live.textContent = `${ymd(p.date)}，${series.map((s, k) => `${s.name} ${isNum(p.values[k]) ? fmt.value(p.values[k]) : "沒有資料"}`).join("，")}${diff != null ? `，${diffLabel} ${fmt.diff(diff)}` : ""}`;
  };
  const hide = () => {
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
  const ctl = interact(wrap, { count: () => (geo ? data.points.length : 0), idxAt, show, hide });

  const meta = () => {
    const { points, series, diffLabel } = data;
    legend.replaceChildren(...(series.length > 1 ? series.map((s) => el("span", {},
      el("i", { class: `ch-key${s.dashed ? " dashed" : ""}`, style: s.dashed ? { borderColor: s.color } : { background: s.color } }), s.name)) : []));
    const every = points.length > 24 ? 5 : 1;
    const rows = points.filter((_, i) => i % every === 0 || i === points.length - 1);
    tableBody.replaceChildren(el("div", { class: "table-wrap" }, el("table", {},
      el("caption", { class: "sr-only" }, label),
      el("thead", {}, el("tr", {}, el("th", {}, "日期"), series.map((s) => el("th", { class: "r" }, s.name)), series.length > 1 && el("th", { class: "r" }, diffLabel))),
      el("tbody", {}, rows.map((p) => el("tr", {}, el("td", {}, ymd(p.date)),
        series.map((_, k) => el("td", { class: "r" }, isNum(p.values[k]) ? fmt.value(p.values[k]) : "—")),
        series.length > 1 && el("td", { class: "r" }, isNum(p.values[0]) && isNum(p.values[1]) ? fmt.diff(p.values[0] - p.values[1]) : "—")))))),
      every > 1 ? el("p", { class: "tiny" }, "每 5 個交易日一列，加最後一天。") : "");
  };
  meta();
  playOnVisible(wrap);

  return {
    node: wrap,
    legend,
    table,
    // 期間或模式換了：重畫（300ms 淡入）
    update() {
      data = get();
      ctl.off();
      wrap.classList.remove("play");
      redraw();
      meta();
      if (reduced()) return;
      holder.classList.remove("redraw");
      void holder.offsetWidth;
      holder.classList.add("redraw");
    },
  };
}

// ── 每日損益長條：由零線長出來，滑過時其他變暗、onActive 換標題 ──
export function barChart({ rows, fmt, label, height = 104, onActive }) {
  const holder = el("div", { class: "ch-svgbox" });
  const live = el("div", { class: "sr-only", "aria-live": "polite" });
  const wrap = el("div", { class: "ch-wrap bars", tabindex: "0", role: "group", "aria-label": `${label}；用左右鍵看每一天，Esc 收起` }, holder, live);
  const table = el("details", { class: "ch-table" },
    el("summary", {}, "看數字"),
    el("div", { class: "table-wrap short" }, el("table", {},
      el("caption", { class: "sr-only" }, label),
      el("thead", {}, el("tr", {}, el("th", {}, "日期"), el("th", { class: "r" }, "當天損益"))),
      el("tbody", {}, rows.slice().reverse().map((r) => el("tr", {}, el("td", {}, ymd(r.date)), el("td", { class: `r ${r.pnl > 0 ? "up" : r.pnl < 0 ? "down" : "flat"}` }, fmt(r.pnl))))))));
  let geo = null;
  const draw = (W) => {
    const H = height, n = rows.length;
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
      if (!isNum(r.pnl)) return;
      const h = Math.max(1, Math.abs(y(r.pnl) - y(0)));
      const up = r.pnl >= 0;
      const rect = svg("rect", { class: `bar ${r.pnl > 0 ? "b-up" : r.pnl < 0 ? "b-down" : "b-flat"} ${up ? "from-bottom" : "from-top"}`,
        x: i * slot + (slot - bw) / 2, y: up ? y(0) - h : y(0), width: bw, height: h, rx: Math.min(2, bw / 2), "data-i": i });
      rect.style.setProperty("--k", i);
      root.append(rect);
    });
    root.append(svg("line", { class: "ch-zero", x1: 0, x2: W, y1: y(0), y2: y(0) }));
    root.append(text({ class: "ch-axis-t", x: 0, y: H - 3 }, shortDate(rows[0].date)));
    root.append(text({ class: "ch-axis-t", x: W, y: H - 3, "text-anchor": "end" }, shortDate(rows.at(-1).date)));
    holder.replaceChildren(root);
  };
  responsive(wrap, draw);
  const mark = (i) => {
    holder.querySelectorAll(".bar").forEach((b) => b.classList.toggle("on", Number(b.dataset.i) === i));
    if (geo) holder.querySelector(".bar-cur")?.setAttribute("x", i < 0 ? -geo.slot : i * geo.slot);
  };
  interact(wrap, {
    count: () => (geo ? rows.length : 0),
    idxAt: (clientX) => Math.floor((clientX - wrap.getBoundingClientRect().left) / geo.slot),
    show: (i) => {
      // 動畫播完後拿掉 play，變暗才看得出來
      wrap.classList.remove("play");
      mark(i);
      onActive(rows[i]);
      live.textContent = `${ymd(rows[i].date)}，${fmt(rows[i].pnl)}`;
    },
    hide: () => {
      mark(-1);
      onActive(null);
    },
  });
  playOnVisible(wrap);
  return { node: wrap, table };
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
  const box = el("div", { class: "ring-box", role: "img", "aria-label": label }, root, el("div", { class: "ring-center" }, center));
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
  const root = svg("svg", { class: "gauge", viewBox: "0 0 120 74", "aria-hidden": "true" });
  root.append(svg("path", { class: "g-track", d: arc(-90, 90, 48), fill: "none" }));
  root.append(svg("path", { class: "g-band", d: arc(-bandDeg, bandDeg, 48), fill: "none" }));
  for (const [v, txt] of [[-range, `−${range}`], [-band, `−${band}`], [0, "0"], [band, `+${band}`], [range, `+${range}`]]) {
    const deg = (v / range) * 90;
    const [x0, y0] = pt(deg, 42), [x1, y1] = pt(deg, 54);
    root.append(svg("line", { class: "g-tick", x1: x0, y1: y0, x2: x1, y2: y1 }));
    const [tx, ty] = pt(deg, 33);
    root.append(text({ class: "g-t", x: tx, y: Math.min(ty + 3, 60), "text-anchor": "middle" }, txt));
  }
  const needle = svg("g", { class: "g-needle" }, svg("line", { x1: 60, y1: 60, x2: 60, y2: 14 }), svg("circle", { cx: 60, cy: 60, r: 4 }));
  needle.style.setProperty("--angle", `${angle}deg`);
  root.append(needle);
  const box = el("div", { class: "gauge-box", role: "img", "aria-label": label }, root);
  playOnVisible(box);
  return box;
}
