// 共用的動態小模組（docs/DESIGN.md 第 5 節）。只動 transform、opacity（折線畫線用 stroke-dashoffset，長條用 scaleY）。
// 「減少動態」：系統設定 prefers-reduced-motion，或網址加 ?reduce（測試用）。此時一律直接顯示最終值，資訊一樣不少。
const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
const forced = new URLSearchParams(location.search).has("reduce");
export const reduced = () => forced || mq.matches;

const root = document.documentElement;
const sync = () => root.classList.toggle("reduce", reduced());
sync();
mq.addEventListener?.("change", sync);
// 頁面隱藏時暫停背景呼吸（CSS 看 .paused）
const pause = () => root.classList.toggle("paused", document.hidden);
pause();
document.addEventListener("visibilitychange", pause);

const easeOutCubic = (t) => 1 - (1 - t) ** 3;

// ── 捲動觸發：元素第一次進入畫面時呼叫 fn（只一次）。同一批一起進來的，依順序拿到 0、1、2…（最多 7）給進場延遲用 ──
const pending = new WeakMap();
let io = null;
function observer() {
  io ??= new IntersectionObserver((entries) => {
    let n = 0;
    const shown = entries.filter((e) => e.isIntersecting)
      .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top || a.boundingClientRect.left - b.boundingClientRect.left);
    for (const e of shown) {
      io.unobserve(e.target);
      const fns = pending.get(e.target) || [];
      pending.delete(e.target);
      const order = Math.min(n++, 7);
      for (const fn of fns) fn(order);
    }
  }, { threshold: 0.05 });
  return io;
}
export function onVisible(node, fn) {
  if (reduced() || !("IntersectionObserver" in window)) return;
  const list = pending.get(node);
  if (list) list.push(fn);
  else {
    pending.set(node, [fn]);
    observer().observe(node);
  }
}

// 進場：位移 10px→0、透明度 0→1，每張延遲 60ms。內容本來就在畫面上，這裡只是進入畫面時播一次
export function reveal(node) {
  onVisible(node, (order) => {
    node.style.setProperty("--delay", `${order * 60}ms`);
    node.classList.add("rise");
    // 播完把 class 拿掉，hover 的 transform 才不會被動畫蓋住
    node.addEventListener("animationend", function done(e) {
      if (e.target !== node) return;
      node.classList.remove("rise");
      node.removeEventListener("animationend", done);
    });
  });
}

// 圖表動畫：進入畫面時加 .play（CSS 負責畫線、長高、展開）
export function playOnVisible(node) {
  onVisible(node, () => node.classList.add("play"));
}

// ── 跳數字 ────────────────────────────────────────────
// 同一個 key 記住上次的值：重新讀取後只有「有變」的從舊值滾到新值（600ms）並閃一下漲色或跌色
const memory = new Map();
export const forgetNumbers = () => memory.clear();

const sameSign = (a, b) => Math.sign(a) === Math.sign(b);
const finite = (v) => typeof v === "number" && Number.isFinite(v);

// 從 from 走到 to；中途的值維持 to 的正負號（format 用帶號格式時，符號從頭到尾固定）
function between(from, to, k) {
  if (!finite(to)) return to;
  if (k >= 1) return to;
  const a = finite(from) && sameSign(from, to) ? from : 0;
  const v = a + (to - a) * k;
  if (to === 0) return v === 0 ? 0 : v;
  return v === 0 || !sameSign(v, to) ? Math.sign(to) * 1e-9 : v;
}

function run(node, ms, from, to, format) {
  cancelAnimationFrame(node._raf);
  clearTimeout(node._timer);
  const done = () => {
    cancelAnimationFrame(node._raf);
    clearTimeout(node._timer);
    node.textContent = format(to);
  };
  let t0 = null;
  const step = (t) => {
    t0 ??= t;
    const k = Math.min(1, (t - t0) / ms);
    if (k >= 1) return done();
    node.textContent = format(to.map((v, i) => between(from[i], v, easeOutCubic(k))));
    node._raf = requestAnimationFrame(step);
  };
  node.textContent = format(to.map((v, i) => between(from[i], v, 0)));
  node._raf = requestAnimationFrame(step);
  node._timer = setTimeout(done, ms + 250); // 背景分頁不跑 requestAnimationFrame，最後一定停在最終值
}

// 回傳 <span>：看得到的部分跑動畫（aria-hidden），讀屏軟體讀到的是旁邊那份最終數字。
// values：數字陣列；format(values) → 字串（用正式的格式函式組）；key：跨重讀的識別；ms：第一次跑多久
export function number(key, values, format, { ms = 700, className = "" } = {}) {
  const live = document.createElement("span");
  live.className = "n-live";
  live.setAttribute("aria-hidden", "true");
  const sr = document.createElement("span");
  sr.className = "sr-only";
  const wrap = document.createElement("span");
  wrap.className = `n ${className}`.trim();
  wrap.append(live, sr);
  const text = format(values);
  live.textContent = text;
  sr.textContent = text;
  wrap.dataset.value = text;

  const prev = key ? memory.get(key) : null;
  if (key) memory.set(key, { values, text });
  if (reduced() || !values.some(finite)) return wrap;
  if (prev) {
    if (prev.text === text) return wrap; // 沒變就不動
    run(live, 600, prev.values, values, format);
    const i = values.findIndex((v, k) => finite(v) && v !== prev.values[k]);
    if (i >= 0 && finite(prev.values[i])) wrap.classList.add(values[i] > prev.values[i] ? "flash-up" : "flash-down");
    return wrap;
  }
  // 還沒捲到之前期間就換過的格子不再從 0 跳（不然會蓋回舊值）
  onVisible(wrap, () => !wrap._rolled && run(live, ms, values.map(() => 0), values, format));
  return wrap;
}

// 期間切換：同一格從現在的值滾到新值（400ms）
export function roll(wrap, key, values, format, ms = 400) {
  const live = wrap.querySelector(".n-live"), sr = wrap.querySelector(".sr-only");
  const prev = memory.get(key);
  const text = format(values);
  memory.set(key, { values, text });
  wrap._rolled = true;
  sr.textContent = text;
  wrap.dataset.value = text;
  if (reduced() || !prev || prev.text === text) {
    cancelAnimationFrame(live._raf);
    clearTimeout(live._timer);
    live.textContent = text;
    return;
  }
  run(live, ms, prev.values, values, format);
}

// ── 滑動膠囊（期間切換、分頁）：等寬按鈕，底色用 transform 滑過去 ──
export function segmented(items, current, pick, label) {
  const box = document.createElement("div");
  box.className = "seg";
  box.setAttribute("role", "group");
  box.setAttribute("aria-label", label);
  box.style.setProperty("--n", items.length);
  const pill = document.createElement("i");
  pill.className = "seg-pill";
  pill.setAttribute("aria-hidden", "true");
  box.append(pill);
  const buttons = new Map();
  const set = (key) => {
    const i = items.findIndex(([k]) => k === key);
    box.style.setProperty("--i", Math.max(0, i));
    for (const [k, b] of buttons) b.setAttribute("aria-pressed", String(k === key));
  };
  for (const [key, text] of items) {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = text;
    b.addEventListener("click", () => {
      set(key);
      pick(key);
    });
    buttons.set(key, b);
    box.append(b);
  }
  set(current);
  box.set = set;
  return box;
}

// ── 換內容的轉場：舊的淡出 120ms、新的淡入加上浮 200ms。支援 View Transitions 就用它，不支援用 CSS ──
export function swap(node, change) {
  if (reduced()) {
    change();
    return;
  }
  if (document.startViewTransition && !document.hidden) {
    node.style.viewTransitionName = "swap";
    let done = false;
    const once = () => {
      if (!done) change();
      done = true;
    };
    const vt = document.startViewTransition(once);
    // 畫面沒有在繪製時（視窗被蓋住）轉場的回呼會一直等，內容還是要換
    const timer = setTimeout(once, 300);
    vt.finished.catch(() => {}).finally(() => {
      clearTimeout(timer);
      once();
      node.style.viewTransitionName = "";
    });
    return;
  }
  node.classList.add("leaving");
  setTimeout(() => {
    change();
    node.classList.remove("leaving");
    node.classList.add("entering");
    setTimeout(() => node.classList.remove("entering"), 220);
  }, 120);
}
