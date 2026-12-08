// 共用的動態小模組（docs/DESIGN.md 第 5 節）。只動 transform、opacity（折線畫線用 stroke-dashoffset，堆疊條揭開用 clip-path）。
// 「減少動態」三個來源：系統的 prefers-reduced-motion、頁內的「動態效果」開關、網址加 ?reduce（測試用）。
// 任一個成立就在 <html> 掛 .motion-off，直接顯示最終值，資訊一樣不少。系統要求減少動態時，頁內開關不能蓋過它。
const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
const forced = new URLSearchParams(location.search).has("reduce");
const root = document.documentElement;

// 儲存區在隱私模式等情況會丟例外：讀不到當作沒設定
function store(area, key, value) {
  try {
    const s = area === "session" ? sessionStorage : localStorage;
    if (value === undefined) return s.getItem(key);
    s.setItem(key, value);
  } catch {
    return null;
  }
  return null;
}

let choice = store("local", "motion"); // "on"／"off"／null（跟系統）
export const motionLock = () => (forced ? "網址加了 ?reduce" : mq.matches ? "系統設定了「減少動態」" : "");
export const reduced = () => !!motionLock() || choice === "off";

// 進場狀態每次掛上頁面都重新判斷（beginPage）；按「重新讀取」之後的新內容不重播
let entrance = true;
export function markReloaded() {
  entrance = false;
}
// 從別的頁面換過來：卡片只淡入、不位移、不延遲，圖表直接是定位
const navType = performance.getEntriesByType?.("navigation")?.[0]?.type;
let switched = navType === "back_forward";
// 跳數字只在「當天第一次進首頁」播
const today = new Date().toDateString();
let firstToday = store("session", "home-counted") !== today;
// first：這次載入網站直接進這一頁；reload：整頁重畫（不重播進場）
export function beginPage({ first = false, reload = false } = {}) {
  entrance = !reload;
  switched = !first || navType === "back_forward";
  firstToday = store("session", "home-counted") !== today;
  memory.clear(); // 上一次掛上時的數字不拿來比：換頁回來直接是最終值，不滾也不閃
}

const easeOutCubic = (t) => 1 - (1 - t) ** 3;
// tokens.css 的 --ease-out：cubic-bezier(0.32, 0.72, 0, 1)。切換期間時數字和曲線走同一條，才會同時到位
export function easeOut(t) {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  const curve = (p1, p2, s) => 3 * (1 - s) ** 2 * s * p1 + 3 * (1 - s) * s * s * p2 + s ** 3;
  let lo = 0, hi = 1;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    if (curve(0.32, 0, mid) < t) lo = mid;
    else hi = mid;
  }
  return curve(0.72, 1, (lo + hi) / 2);
}
const running = new Set(); // 正在滾的數字：關掉動態時立刻跳到最終值
// 還沒捲到、先擺在起點的東西（卡片先藏、數字先寫 0、圖先藏）：關掉動態時立刻回到最終樣子
const waiting = new Set();
// 起始狀態要在放進頁面之前就設好，不然會先閃一下最後的樣子。回傳的函式在開始播（或關掉動態）時收掉起始狀態
function hold(node, settle) {
  const item = { node, settle, timer: 0 };
  waiting.add(item);
  watchdog(item, 3);
  return () => {
    waiting.delete(item);
    settle();
  };
}
// 保底（DESIGN 5.2）：不能只靠 IntersectionObserver／requestAnimationFrame 才出現。
// 放進頁面約 2 秒還沒播、又在畫面裡的，直接顯示最終狀態（之後也不再重播）；
// 當時在畫面外的，之後捲進畫面約 2 秒還沒播也一樣
const FALLBACK_MS = 2000;
function onScreen(node) {
  const r = node.getBoundingClientRect();
  return r.width + r.height > 0 && r.bottom > 0 && r.top < window.innerHeight;
}
function expose(node) {
  io?.unobserve(node);
  pending.delete(node);
  for (const item of [...waiting]) {
    if (item.node !== node) continue;
    waiting.delete(item);
    item.settle();
  }
}
// 放進頁面後的第一次檢查（還沒接上頁面就再等，最多 3 次）
function watchdog(item, tries) {
  setTimeout(() => {
    if (!waiting.has(item)) return;
    if (!item.node.isConnected) {
      if (tries > 1) watchdog(item, tries - 1);
      else expose(item.node); // 一直沒接上頁面（被丟掉的舊結果）：收掉，不要留在清單裡
      return;
    }
    if (onScreen(item.node)) expose(item.node);
  }, FALLBACK_MS);
}
// 之後的檢查：捲動、改視窗大小、展開收合區時看有沒有新進畫面的，有就倒數；到時還沒播而且還在畫面裡才直接顯示
let scanning = 0;
function scan() {
  if (!waiting.size || scanning) return;
  scanning = setTimeout(() => {
    scanning = 0;
    for (const item of waiting) {
      if (item.timer || !onScreen(item.node)) continue;
      item.timer = setTimeout(() => {
        item.timer = 0;
        if (waiting.has(item) && onScreen(item.node)) expose(item.node);
      }, FALLBACK_MS);
    }
  }, 100);
}
for (const type of ["scroll", "resize", "toggle"]) window.addEventListener(type, scan, { capture: true, passive: true });
const canObserve = () => !reduced() && "IntersectionObserver" in window;

// ── 捲動觸發：元素第一次進入畫面時呼叫 fn（只一次）。同一批一起進來的，依順序拿到 0、1、2… 給進場延遲用 ──
let pending = new WeakMap();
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
      const order = n++;
      for (const fn of fns) fn(order);
    }
  }, { threshold: 0.05 });
  return io;
}
// 頁面與元件收尾一律用這個，不直接呼叫 abort()：沒有帶 reason 的 abort() 會建一個記著呼叫堆疊的 DOMException，堆疊抓著
// 正在掛上的下一頁容器，舊頁的 signal 又被舊畫面抓著，一頁串一頁收不掉（整頁重讀幾次就留幾頁）
export const retireLife = (ctl) => ctl.abort("retired");
// 一個元件自己的壽命：頁面的 signal abort 時一起結束，元件被換掉時自己 abort（同時把掛在頁面 signal 上的監聽拿掉）。
// 重新讀取一次重建一批圖，不拿掉的話頁面 signal 上的監聽與它抓著的舊 DOM 會一直累積到離開這一頁
export function lifetime(parent) {
  const own = new AbortController();
  if (parent?.aborted) {
    retireLife(own);
    return own;
  }
  if (parent) {
    const follow = () => retireLife(own);
    parent.addEventListener("abort", follow, { once: true });
    own.signal.addEventListener("abort", () => parent.removeEventListener("abort", follow), { once: true });
  }
  return own;
}
// 頁面收尾：這一塊裡還在等捲到、還在跑的全部收掉，監看清單不會越換頁越多
export function dispose(root) {
  for (const item of [...waiting]) if (root.contains(item.node)) expose(item.node);
  for (const node of [...running]) if (root.contains(node)) node._finish?.();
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

// 播完把 class 拿掉：hover 的 transform 才不會被動畫蓋住，開關動態時也不會重播
function once(node, cls) {
  node.classList.add(cls);
  node.addEventListener("animationend", function done(e) {
    if (e.target !== node) return;
    node.classList.remove(cls);
    node.removeEventListener("animationend", done);
  });
}

// 進場：位移 10px→0、透明度 0→1，每張延遲 60ms；手機最多延遲到第 3 張、桌面到第 6 張，800ms 內到定位
export function reveal(node) {
  if (!entrance || !canObserve()) return;
  node.classList.add("pre");
  const show = hold(node, () => node.classList.remove("pre"));
  onVisible(node, (order) => {
    show();
    if (switched) return once(node, "fade-in");
    const delay = Math.min(order, window.matchMedia("(max-width: 767px)").matches ? 2 : 5) * 60;
    node.style.setProperty("--delay", `${delay}ms`);
    node.style.setProperty("--rise-dur", `${Math.min(600, 800 - delay)}ms`);
    once(node, "rise");
  });
}

// 圖表動畫：進入畫面時加 .play（CSS 負責畫線、長高、揭開、指針），1.0 秒內到定位
export function playOnVisible(node) {
  if (!entrance || switched || !canObserve()) return;
  node.classList.add("pre-play");
  const show = hold(node, () => node.classList.remove("pre-play"));
  onVisible(node, () => {
    show();
    node.classList.add("play");
    setTimeout(() => node.classList.remove("play"), 1600);
  });
}

// ── 跳數字 ────────────────────────────────────────────
// 同一個 key 記住上次的值：重新讀取後只有「有變」的從舊值滾到新值（600ms），並閃一次中性的品牌色（主角卡不閃，CSS 控制）
const memory = new Map();
export const forgetNumbers = () => memory.clear();

const sameSign = (a, b) => Math.sign(a) === Math.sign(b);
const finite = (v) => typeof v === "number" && Number.isFinite(v);

// 從 from 走到 to；中途的值維持 to 的正負號（format 用帶號格式時，符號和顏色從頭就是最終值的）
function between(from, to, k) {
  if (!finite(to)) return to;
  if (k >= 1) return to;
  const a = finite(from) && sameSign(from, to) ? from : 0;
  const v = a + (to - a) * k;
  if (to === 0) return v === 0 ? 0 : v;
  return v === 0 || !sameSign(v, to) ? Math.sign(to) * 1e-9 : v;
}

function stop(node) {
  cancelAnimationFrame(node._raf);
  clearTimeout(node._timer);
  node._finish = null;
  running.delete(node);
}

// node._now：畫面上正在顯示的那組數字。下一次滾動從這裡起，連續切換不會先跳回上一段的終點
function show(node, values, format) {
  node._now = values;
  node.textContent = format(values);
}

// 共用補間：每格呼叫 frame(k)（k 已套緩動），最後一定呼叫 frame(1)。同一個 node 再叫一次會取消舊的；
// 關掉動態、列印前直接到定位
export function tween(node, ms, frame, ease = easeOut) {
  stop(node);
  const done = () => {
    stop(node);
    frame(1);
  };
  let t0 = null;
  const step = (t) => {
    t0 ??= t;
    const k = Math.min(1, (t - t0) / ms);
    if (k >= 1) return done();
    frame(Math.min(ease(k), 0.999999)); // 只有 done 會給 1
    node._raf = requestAnimationFrame(step);
  };
  frame(0);
  node._finish = done;
  running.add(node);
  node._raf = requestAnimationFrame(step);
  node._timer = setTimeout(done, ms + 100); // 背景分頁不跑 requestAnimationFrame，最後一定停在最終值
}
export const cancelTween = (node) => stop(node);

function run(node, ms, from, to, format, ease = easeOutCubic) {
  tween(node, ms, (k) => show(node, k >= 1 ? to : to.map((v, i) => between(from[i], v, k)), format), ease);
}

// 回傳 <span>：看得到的部分跑動畫（aria-hidden），讀屏軟體讀到的是旁邊那份最終數字。
// values：數字陣列；format(values) → 字串（用正式的格式函式組）；key：跨重讀的識別；ms：當天第一次跑多久
// still：當天第一次也不跳（收合區裡的數字看不到，先寫 0 反而會讓文字跟靜態版不一樣）
export function number(key, values, format, { ms = 1000, className = "", still = false } = {}) {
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
  live._now = values;
  sr.textContent = text;
  wrap.dataset.value = text;

  const prev = key ? memory.get(key) : null;
  if (key) {
    const entry = { values, text };
    memory.set(key, entry);
    wrap._mem = { key, entry, prev }; // 這個結果被丟掉時（discardNumbers）只收回自己寫的那一筆，還原成寫入前的樣子
  }
  if (reduced() || !values.some(finite)) return wrap;
  if (prev) {
    if (prev.text === text) return wrap; // 沒變就不動
    run(live, 600, prev.values, values, format);
    wrap.classList.add("flash");
    return wrap;
  }
  // 當天第一次進首頁就跳，不管是直接載入還是從別頁換過來；之後換回來直接是最終值
  if (still || !entrance || !firstToday || !canObserve()) return wrap;
  const zeros = values.map(() => 0);
  show(live, values.map((v) => between(0, v, 0)), format);
  const settle = hold(wrap, () => {
    if (wrap._rolled || running.has(live)) return;
    live._now = values;
    live.textContent = wrap.dataset.value;
  });
  // 還沒捲到之前期間就換過的格子不再從 0 跳（不然會蓋回舊值）
  onVisible(wrap, () => {
    store("session", "home-counted", today);
    if (wrap._rolled) return settle();
    running.add(live);
    settle(); // 只把它從等待清單拿掉；正在滾就不寫最終值
    run(live, ms, zeros, values, format);
  });
  return wrap;
}

// 離開這一頁之後才做完的舊 build，寫進來的數字記憶屬於舊頁：結果丟掉時一起收回，
// 不然新頁同一個 key 的數字會被當成「沒變」，當天第一次的跳數字就被跳過。只收回還是自己寫的那一筆（新頁寫過的不動）
export function discardNumbers(root) {
  for (const n of [root, ...(root.querySelectorAll?.(".n") ?? [])]) {
    const m = n._mem;
    if (!m || memory.get(m.key) !== m.entry) continue; // 新頁寫過的不動
    if (m.prev) memory.set(m.key, m.prev);
    else memory.delete(m.key);
  }
}

// 期間切換：同一格從畫面上現在的值滾到新值（400ms，跟圖表淡入同一個節奏）
export function roll(wrap, key, values, format, ms = 400) {
  const live = wrap.querySelector(".n-live"), sr = wrap.querySelector(".sr-only");
  const from = live._now;
  const text = format(values);
  memory.set(key, { values, text });
  wrap._rolled = true;
  sr.textContent = text;
  wrap.dataset.value = text;
  if (reduced() || !from || (format(from) === text && !running.has(live))) {
    stop(live);
    live._now = values;
    live.textContent = text;
    return;
  }
  run(live, ms, from, values, format, easeOut);
}

// ── 滑動膠囊（期間切換、分頁）：按鈕照文字寬度，底色滑到新選項時位置和寬度一起變。
// 只動 transform：底色分三段（左右半圓＋中段 scaleX），圓角才不會被拉扁 ──
// signal：頁面收尾時一起拿掉尺寸監看；元件被換掉時呼叫 box._dispose()（home_v2 的 retire）
export function segmented(items, current, pick, label, { radio = false, signal } = {}) {
  const box = document.createElement("div");
  box.className = "seg";
  // radio：給「幾個值選一個」的設定用（radiogroup：Tab 只停在選中的，方向鍵換選項）
  const state = radio ? "aria-checked" : "aria-pressed";
  box.setAttribute("role", radio ? "radiogroup" : "group");
  box.setAttribute("aria-label", label);
  const pill = document.createElement("i");
  pill.className = "seg-pill no-anim";
  pill.setAttribute("aria-hidden", "true");
  pill.append(document.createElement("i"), document.createElement("i"), document.createElement("i"));
  box.append(pill);
  const buttons = new Map();
  let active = current;
  // 量選中按鈕的位置與寬度；還沒接上頁面（寬 0）就等 ResizeObserver。
  // 用小數量（縮放 125%、150% 才不會偏半格）；位置取中心點，按下去的 scale 才不會算進來
  const place = (animate) => {
    const b = buttons.get(active);
    // 這一組裡沒有選中的（K 線的台股、美股兩排共用一個選擇）：底色收掉
    if (!b) return pill.classList.remove("on");
    if (!b.offsetWidth) return;
    const size = getComputedStyle(b), edge = getComputedStyle(box);
    const w = parseFloat(size.width), h = parseFloat(size.height);
    const r = b.getBoundingClientRect(), base = box.getBoundingClientRect();
    const x = r.left + r.width / 2 - base.left - parseFloat(edge.borderLeftWidth) - w / 2;
    const y = r.top + r.height / 2 - base.top - parseFloat(edge.borderTopWidth) - h / 2;
    pill.classList.toggle("no-anim", !animate);
    for (const [name, value] of [["--x", `${x}px`], ["--y", `${y}px`], ["--w", `${w}px`], ["--h", `${h}px`],
      ["--s", String(Math.max(0, w - h + 1) / 100)]]) pill.style.setProperty(name, value);
    pill.classList.add("on");
  };
  let size = "", attached = false;
  const life = lifetime(signal);
  box._dispose = () => retireLife(life);
  if ("ResizeObserver" in window && !life.signal.aborted) { // 已經離開頁面才建出來的：不用看
    const ro = new ResizeObserver(() => {
      // 接上過頁面又被換掉的（重新讀取）就不再看；剛建好還沒接上的要繼續等
      if (!box.isConnected) {
        if (attached) retireLife(life);
        return;
      }
      attached = true;
      const next = `${box.offsetWidth}x${box.offsetHeight}`;
      if (next !== size) place(false);
      size = next;
    });
    ro.observe(box);
    life.signal.addEventListener("abort", () => ro.disconnect(), { once: true });
  }
  const set = (key) => {
    const moved = key !== active;
    active = key;
    for (const [k, b] of buttons) {
      b.setAttribute(state, String(k === key));
      if (radio) b.tabIndex = k === key ? 0 : -1;
    }
    if (moved) place(pill.classList.contains("on"));
  };
  for (const [key, text] of items) {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = text;
    if (radio) b.setAttribute("role", "radio");
    b.addEventListener("click", () => {
      if (b.getAttribute("aria-disabled") === "true") return;
      set(key);
      pick(key);
    });
    buttons.set(key, b);
    box.append(b);
  }
  if (radio) {
    box.addEventListener("keydown", (e) => {
      const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
      if (!step) return;
      e.preventDefault();
      const keys = [...buttons.keys()];
      const key = keys[(keys.indexOf(active) + step + keys.length) % keys.length];
      set(key);
      pick(key);
      buttons.get(key).focus();
    });
  }
  set(current);
  setTimeout(() => place(false), 0);
  box.set = set;
  // 換掉某個選項的文字（比較標的的報酬跟著期間變）；寬度可能變了，底色重量一次
  box.label = (key, text) => {
    const b = buttons.get(key);
    if (!b || b.textContent === text) return;
    b.textContent = text;
    place(false);
  };
  // 停用（留在 Tab 順序裡，讀得到原因）；reason 空字串＝恢復。describedBy：寫著原因的元素 id
  box.disable = (key, reason, describedBy) => {
    const b = buttons.get(key);
    if (!b) return;
    if (reason) {
      b.setAttribute("aria-disabled", "true");
      b.title = reason;
      if (describedBy) b.setAttribute("aria-describedby", describedBy);
    } else {
      b.removeAttribute("aria-disabled");
      b.removeAttribute("title");
      b.removeAttribute("aria-describedby");
    }
  };
  return box;
}

// ── 換內容的轉場：舊的淡出 120ms、新的淡入 200ms。支援 View Transitions 就用它，不支援用 CSS ──
export function swap(node, change) {
  if (reduced()) {
    change();
    return;
  }
  if (document.startViewTransition && !document.hidden) {
    node.style.viewTransitionName = "swap";
    let done = false;
    const apply = () => {
      if (!done) change();
      done = true;
    };
    const vt = document.startViewTransition(apply);
    // 畫面沒有在繪製時（視窗被蓋住）轉場的回呼會一直等，內容還是要換
    const timer = setTimeout(apply, 300);
    vt.ready.catch(() => {}); // 轉場中視窗大小改變等情況會放棄轉場，內容照樣會換
    vt.finished.catch(() => {}).finally(() => {
      clearTimeout(timer);
      apply();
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

// ── 開關 ──────────────────────────────────────────────
const listeners = new Set();
export const onMotionChange = (fn) => listeners.add(fn);

function sync() {
  const off = reduced();
  root.classList.toggle("motion-off", off);
  if (off) settleAll();
  for (const fn of listeners) fn();
}

// 全部直接到定位：關掉動態、列印前
function settleAll() {
  io?.disconnect();
  io = null;
  pending = new WeakMap();
  for (const node of [...running]) node._finish?.();
  for (const item of [...waiting]) {
    waiting.delete(item);
    item.settle();
  }
  // 動到一半的進場與圖表直接回到定位；之後也不重播
  for (const n of document.querySelectorAll(".rise, .fade-in, .play, .flash")) n.classList.remove("rise", "fade-in", "play", "flash");
}

export function setMotion(on) {
  choice = on ? "on" : "off";
  store("local", "motion", choice);
  sync();
}

sync();
mq.addEventListener?.("change", sync);
window.addEventListener("beforeprint", settleAll);
// 分頁切到背景時暫停背景呼吸（CSS 看 .paused）
const pause = () => root.classList.toggle("paused", document.hidden);
pause();
document.addEventListener("visibilitychange", pause);
