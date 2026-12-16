// 全站外框（docs/DESIGN.md 第 6、10 節）：側欄／底部導覽、「更多」、設定、資料狀態、重新讀取、離線橫幅、換頁轉場。
// 九頁共用，只在載入時 initShell() 一次；每次換頁由 app.js 呼叫 setPage()。各頁可用 registerReload() 接手重新讀取（沒接手就整頁重畫）。
// 重新讀取沒有頂列按鈕：手機與平板下拉（pull.js）、資料狀態面板的按鈕、refresh-request，三個入口都走 reload()。
import { clearCache, offlineSources, loadSettings } from "./data.js";
import { clearFugle, fugleSettings } from "./fugle.js";
import { githubSettings, clearPrivate } from "./private.js";
import { ledgerSettings } from "./ledger_settings.js";
import { clearPerformance } from "./perf.js";
import { loadPortfolio } from "./portfolio.js";
import { loadNewsView, newsWhen } from "./news.js";
import { loadStatus, marketItem, newsKind, worst, oldestTwDate, twLagPhase } from "./status.js";
import { IS_DEV } from "./config.js";
import { el, shortDate, taipeiTime, amountsHidden, setAmountsHidden } from "./fmt.js";
import { loading, errorBox } from "./ui.js";
import { reduced, motionLock, setMotion, onMotionChange, segmented, swap, markReloaded } from "./motion.js";
import { initPull } from "./pull.js";

const $ = (id) => document.getElementById(id);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function store(k, v) {
  try {
    if (v === undefined) return localStorage.getItem(k);
    localStorage.setItem(k, v);
  } catch {
    return null;
  }
  return null;
}

// ── 偏好設定 ─────────────────────────────────────────
// 兩個入口：平板、桌面在側欄「設定」對話框，手機在「更多」底部的設定列。兩邊同一份狀態、馬上生效。
// 深淺色：跟系統／深色／淺色。改了或系統切換時發 themechange，lw.js、charts.js 的圖據此換色
const THEMES = ["auto", "dark", "light"], THEME_LABEL = { auto: "跟系統", dark: "深色", light: "淺色" };
const themeChanged = () => document.dispatchEvent(new Event("themechange"));
function initTheme() {
  let theme = THEMES.includes(store("theme")) ? store("theme") : "auto";
  const cycle = [...document.querySelectorAll('[data-act="theme"]')]; // 手機：點一下換下一個
  const pick = (next) => {
    theme = next;
    store("theme", theme);
    apply();
  };
  const seg = segmented(THEMES.map((k) => [k, THEME_LABEL[k]]), theme, pick, "配色", { radio: true });
  $("set-theme").append(seg);
  const metas = [...document.querySelectorAll('meta[name="theme-color"]')];
  const apply = () => {
    const root = document.documentElement;
    root.classList.add("theme-switching"); // 換色的這一下不跑 transition（v2.css），不然邊框、陰影、按鈕各自漸變
    if (theme === "auto") delete root.dataset.theme;
    else root.dataset.theme = theme;
    // 瀏覽器外框的顏色：手動選深淺色時兩個 meta 都換成那一色，跟系統時各歸各的
    for (const m of metas) m.content = (theme === "auto" ? m.media.includes("dark") : theme === "dark") ? "#0b0d12" : "#f5f6fa";
    seg.set(theme);
    for (const btn of cycle) {
      btn.querySelector(".lbl").textContent = `配色：${THEME_LABEL[theme]}`;
      btn.title = `配色：${THEME_LABEL[theme]}`;
      btn.setAttribute("aria-label", `配色：${THEME_LABEL[theme]}（點一下切換）`);
    }
    themeChanged();
    void root.offsetHeight; // 新顏色先算好，下一格再放回 transition
    requestAnimationFrame(() => root.classList.remove("theme-switching"));
  };
  for (const btn of cycle) btn.addEventListener("click", () => pick(THEMES[(THEMES.indexOf(theme) + 1) % THEMES.length]));
  window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", themeChanged);
  apply();
}

// 動態效果開關（WCAG 2.2.2）。系統要求減少動態或網址加 ?reduce 時固定是關
function initMotion() {
  const sw = $("set-motion"), why = $("set-motion-lock");
  const cycle = [...document.querySelectorAll('[data-act="motion"]')];
  const apply = () => {
    const lock = motionLock(), state = reduced() ? "關" : "開";
    const mark = (btn) => (lock ? btn.setAttribute("aria-disabled", "true") : btn.removeAttribute("aria-disabled"));
    sw.setAttribute("aria-checked", String(!reduced()));
    sw.setAttribute("aria-describedby", lock ? "set-motion-desc set-motion-lock" : "set-motion-desc");
    why.hidden = !lock;
    why.textContent = lock ? `${lock}，這裡不能打開。` : "";
    mark(sw);
    for (const btn of cycle) {
      btn.querySelector(".lbl").textContent = `動態效果：${state}`;
      btn.title = lock ? `${lock}，這裡不能打開` : $("set-motion-desc").textContent; // 跟設定裡的說明同一句
      btn.setAttribute("aria-label", `動態效果：${state}${lock ? `（${lock}）` : "（點一下切換）"}`);
      mark(btn);
    }
  };
  for (const btn of [sw, ...cycle]) {
    btn.addEventListener("click", () => {
      if (!motionLock()) setMotion(reduced());
    });
  }
  onMotionChange(apply);
  apply();
}

// 隱藏金額（頂列眼睛鈕＋設定裡的開關，兩個同步）。只遮住畫面上的金額，不是加密；真正的遮字在 fmt.js，切換後 app.js 重畫目前這一頁
function initHide() {
  const btn = $("hide-btn"), sw = $("set-hide");
  const apply = () => {
    const on = amountsHidden();
    btn.setAttribute("aria-pressed", String(on));
    btn.setAttribute("aria-label", on ? "顯示金額" : "隱藏金額");
    btn.title = on ? "顯示金額（目前已隱藏）" : "隱藏金額";
    sw.setAttribute("aria-checked", String(on));
    $("announce").textContent = "";
  };
  for (const b of [btn, sw]) b.addEventListener("click", () => setAmountsHidden(!amountsHidden()));
  document.addEventListener("amounts-visibility", () => {
    apply();
    $("announce").textContent = amountsHidden() ? "已隱藏畫面上的金額" : "已顯示金額";
  });
  apply();
}

// ── 導覽 ─────────────────────────────────────────────
// 「目前頁」指示器：量目標項目的位置，用 transform 滑過去
function indicator(nav) {
  const ink = nav.querySelector(".nav-ink");
  // 目前頁在「更多」裡時，指示器停在「更多」上
  const current = () => nav.querySelector('[aria-current="page"], .has-current');
  const move = (item, animate = true) => {
    if (!item || !item.offsetParent) return;
    ink.classList.toggle("no-anim", !animate);
    ink.style.transform = `translate(${item.offsetLeft}px, ${item.offsetTop}px)`;
    ink.style.width = `${item.offsetWidth}px`;
    ink.style.height = `${item.offsetHeight}px`;
    ink.classList.add("on");
  };
  const reset = () => move(current(), false);
  new ResizeObserver(reset).observe(nav);
  return { nav, move, reset, go: (animate) => move(current(), animate) };
}

// 矮視窗時側欄導覽自己捲：底下還有項目就加上提示用的 class（樣式只在矮視窗生效）
function scrollHint(nav) {
  const mark = () => nav.classList.toggle("more-below", nav.scrollHeight - nav.clientHeight - nav.scrollTop > 1);
  nav.addEventListener("scroll", mark, { passive: true });
  new ResizeObserver(mark).observe(nav);
  mark();
}

// ── 模態面板（「更多」、設定、資料狀態共用）────────────
// 打開時焦點進面板、Tab 只在裡面循環、背景 inert；Esc、點外面（遮罩）、面板裡的「關閉」都能關，
// 關閉後焦點回到打開它的按鈕。關著的時候用 hidden。linger：退場淡出的毫秒數（動態關時直接收）。
// instant：接著要開另一個面板時，這個面板本身直接收掉（遮罩照樣淡出），不兩個疊著
// fallback：打開它的按鈕不見了時，依序找第一個看得到的
// 兩個對話框 z-index 相同、靠 DOM 順序疊：raise 的面板打開時把自己（和遮罩）抬到最上面，後打開的才在上面
// （資料狀態面板裡之後加「到設定」連結時才不會被蓋住）。全部收掉（淡出也做完）後歸回原值，數字不會一直往上加
let dlgZ = 45;
const raised = new Set(); // 還看得到的 raise 面板
function modal(panel, scrim, { opener, first, onToggle, linger = 0, raise = false, fallback = [".tb-state", "#more-btn"] } = {}) {
  const items = () => [...panel.querySelectorAll('a[href], button, summary, input, select, textarea, [tabindex="0"]')].filter((n) => n.tabIndex >= 0 && n.getClientRects().length);
  // 背景：頁面上其他東西。正開著的 <dialog>（記帳的確認框掛在 body 上）不能蓋成 inert
  const behind = () => [...document.body.children].filter((n) => n !== panel && n !== scrim && n.tagName !== "SCRIPT" && !n.matches("dialog[open]"));
  let open = false, timer = 0, back = null, held = []; // held：這個面板自己設成 inert 的，關閉時只放開這些
  const hide = () => {
    panel.hidden = true;
    if (linger) scrim.hidden = true;
    if (!raise) return;
    raised.delete(panel);
    scrim.style.zIndex = panel.style.zIndex = "";
    if (!raised.size) dlgZ = 45;
  };
  const set = (next, { refocus = true, from = null, focus = null, instant = false } = {}) => {
    if (next === open) return;
    open = next;
    clearTimeout(timer);
    opener?.setAttribute("aria-expanded", String(open));
    if (open) {
      back = from || opener || document.activeElement;
      panel.hidden = false;
      if (raise) {
        raised.add(panel);
        dlgZ += 2;
        scrim.style.zIndex = String(dlgZ);
        panel.style.zIndex = String(dlgZ + 1);
      }
      if (linger) scrim.hidden = false;
      panel.inert = false;
      scrim.inert = false; // 面板接力：前一個面板開著時把這個遮罩設成了 inert，這裡一併放開，點遮罩才收得起來
      void panel.offsetWidth; // 讓進場轉場有起點
    }
    panel.classList.toggle("open", open);
    scrim.classList.toggle("open", open);
    if (open) {
      held = behind().filter((n) => !n.inert);
      for (const n of held) n.inert = true;
    } else {
      for (const n of held) n.inert = false;
      held = [];
    }
    onToggle?.(open);
    if (open) (focus ?? first ?? items()[0])?.focus();
    else {
      panel.inert = true; // 退場途中不能再聚焦
      if (instant) panel.hidden = true;
      if (linger && !reduced()) timer = setTimeout(hide, linger);
      else hide();
      if (refocus) {
        // 打開它的按鈕可能已經換掉（頂列膠囊重畫）或藏起來（「更多」裡的項目）
        const target = back?.isConnected && back.getClientRects().length ? back
          : fallback.flatMap((q) => [...document.querySelectorAll(q)]).find((n) => n.getClientRects().length);
        target?.focus();
      }
    }
  };
  opener?.addEventListener("click", () => set(!open));
  scrim.addEventListener("click", () => set(false));
  document.addEventListener("keydown", (e) => {
    if (!open) return;
    if (e.key === "Escape") {
      e.preventDefault();
      set(false);
    } else if (e.key === "Tab") {
      const list = items();
      const i = list.indexOf(document.activeElement);
      const next = e.shiftKey ? (i <= 0 ? list.length - 1 : i - 1) : (i < 0 || i === list.length - 1 ? 0 : i + 1);
      e.preventDefault();
      list[next]?.focus();
    }
  });
  return set;
}

const EXIT_MS = 160; // 面板退場時間，同 tokens 的 --dur-fast
let inks = [];
let setMore = () => {};
let moreLabel = ""; // 「更多」格下方的小字：目前頁在「更多」裡時寫頁名（機會頁寫「機會」）

function markMore() {
  const btn = $("more-btn");
  const inside = $("more-sheet").querySelector('[aria-current="page"]');
  btn.classList.toggle("has-current", !!inside);
  btn.querySelector(".more-cur").textContent = inside ? moreLabel : "";
}

function initMore() {
  const btn = $("more-btn");
  const sheet = $("more-sheet");
  const bink = () => inks.find((i) => i.nav.contains(btn));
  setMore = modal(sheet, $("more-scrim"), {
    opener: btn,
    linger: EXIT_MS,
    onToggle: (open) => (open ? bink()?.move(btn) : bink()?.go(false)),
  });
  sheet.addEventListener("click", (e) => e.target.closest("a, .sheet-close") && setMore(false));
  // 轉成平板、桌面寬度時選單不顯示，背景要放開
  window.matchMedia("(min-width: 768px)").addEventListener("change", (m) => m.matches && setMore(false, { refocus: false }));
}

// 設定對話框：側欄「設定」打開時焦點在第一個設定項目；卡片上的「到設定填寫」（data-open="settings" data-field）直接跳到那一欄
let setSettings = () => {};
let connForms = []; // 資料連線的兩欄：打開設定時照現在存的重寫
const FIELDS = { fugle: "fugle-key", github: "github-token", ledger: "ledger-url" };
const redrawForms = () => connForms.forEach((f) => f.redraw());
function initSettings() {
  const dlg = $("settings-dlg");
  setSettings = modal(dlg, $("settings-scrim"), { opener: $("settings-btn"), first: $("set-motion"), linger: EXIT_MS, raise: true,
    fallback: ['[data-open="settings"]', "#settings-btn", ".tb-state", "#more-btn"] });
  dlg.querySelector(".dlg-close").addEventListener("click", () => setSettings(false));
  connForms = [fugleSettings(), githubSettings(), ledgerSettings()];
  $("set-fugle").append(connForms[0]);
  $("set-github").append(connForms[1]);
  $("set-ledger").append(connForms[2]);
  $("settings-btn").addEventListener("click", redrawForms); // 開關本身由 modal 接手
}

function openSettings(from, field) {
  redrawForms();
  let at = from;
  if ($("more-sheet").contains(at)) { // 從「更多」打開的：選單會收起，關掉後焦點回「更多」
    at = $("more-btn");
    setMore(false, { refocus: false, instant: true });
  }
  setSettings(true, { from: at, focus: $(FIELDS[field]) });
}

// ── 資料狀態面板 ─────────────────────────────────────
// 頂列膠囊與「更多」裡的按鈕打開。不改網址
let setStatusPanel = () => {};
let statusSeq = 0;
function initDataStatus() {
  const dlg = $("status-dlg");
  setStatusPanel = modal(dlg, $("status-scrim"), { first: dlg.querySelector(".dlg-close"), linger: EXIT_MS, raise: true });
  dlg.querySelector(".dlg-close").addEventListener("click", () => setStatusPanel(false));
}

async function fillDataStatus() {
  const body = $("status-body");
  const token = ++statusSeq;
  if (!body.firstChild) body.replaceChildren(loading());
  try {
    // 逐項清單跟總覽收合區用同一張資料狀態卡
    const { healthCard } = await import("./pages/market_cards.js");
    const card = await healthCard();
    if (token !== statusSeq) return;
    body.replaceChildren(...[...card.children].filter((n) => n.tagName !== "SUMMARY"));
  } catch (e) {
    if (token === statusSeq) body.replaceChildren(errorBox(e, fillDataStatus));
  }
}

export function openDataStatus(from = null) {
  let at = from || document.activeElement;
  if ($("more-sheet").contains(at)) at = $("more-btn"); // 從「更多」打開的：選單會收起，關掉後焦點回「更多」
  setMore(false, { refocus: false, instant: true });
  setStatusPanel(true, { from: at });
  fillDataStatus();
}

// ── 頂列：全站資料狀態（最差的一項＋各市場收盤日、晨報時間）──
const WORST_LABEL = { ok: "資料正常", closed: "休市正常", disabled: "資料正常", stale: "有資料沿用", missing: "有資料缺失", fail: "有資料讀不到" };
const stat = (kind, label) => el("span", { class: `stat s-${kind}` }, label);
const uniq = (xs) => [...new Set(xs.filter(Boolean))];

let topSeq = 0;
async function topStatus() {
  const token = ++topSeq;
  const box = $("tb-status");
  const [S, pfR, newsR, setR] = await Promise.all([loadStatus(),
    ...[loadPortfolio(), loadNewsView(), loadSettings()].map((p) => p.then((x) => ({ x }), (e) => ({ e })))]);
  const kinds = [], items = [];
  if (pfR.x) {
    const tw = marketItem(S, pfR.x.positions, "tw", "台股"), us = marketItem(S, pfR.x.positions, "us", "美股");
    kinds.push(tw?.kind, us?.kind);
    const day = (m) => uniq(pfR.x.positions.filter((p) => p.market === m && !p.error).map((p) => shortDate(p.priceDate))).join("、") || "—";
    items.push(el("span", { class: "tb-item", title: [tw && `台股 ${tw.when}`, us && `美股 ${us.when}`].filter(Boolean).join("；") },
      el("b", {}, [tw && `台股 ${day("tw")}`, us && `美股 ${day("us")}（美國）`].filter(Boolean).join("・")), " 收盤"));
    const lag = S.twLag(oldestTwDate(pfR.x.positions));
    if (lag) items.push(el("span", { class: "tb-item opt tb-lag" }, lag));
  } else if (pfR.e?.needKey) {
    kinds.push("disabled"); // 沒有帳本連線就沒有持倉的收盤日可列，下面會寫「帳本 未連線」
  } else {
    kinds.push("fail");
    items.push(el("span", { class: "tb-item" }, "行情 ", el("b", {}, "讀不到")));
  }
  if (newsR.x?.generatedAt) {
    const w = newsWhen(newsR.x);
    kinds.push(newsKind(S, newsR.x));
    items.push(el("span", { class: "tb-item opt" }, "晨報 ", el("b", {}, w.fresh ? `今天${w.edition} ${w.at.slice(6)}` : `${w.name} ${w.at}`)));
  } else kinds.push(newsR.e ? (newsR.e.needKey ? "disabled" : "fail") : "missing");
  kinds.push(setR.x ? "ok" : setR.e?.needKey ? "disabled" : "fail");
  if (!setR.x) items.push(el("span", { class: "tb-item" }, "帳本 ", el("b", {}, setR.e?.needKey ? "未連線" : "讀不到")));
  const k = worst(kinds.filter(Boolean));
  if (token !== topSeq) return k; // 舊的一次晚回來
  const hadFocus = box.contains(document.activeElement);
  box.replaceChildren(el("button", { type: "button", class: "tb-state", "data-open": "data-status", "aria-haspopup": "dialog", "aria-describedby": "read-at",
    "aria-label": `資料狀態：${WORST_LABEL[k]}，點一下看每一項`, title: stateTitle() },
  stat(k, WORST_LABEL[k])), ...items);
  if (hadFocus) box.querySelector(".tb-state").focus();
  markData(k);
  return k;
}

// 「更多」裡的資料狀態膠囊；注意或失敗時「更多」圖示右上角加小圓點
function markData(k) {
  const bad = ["stale", "missing", "fail"].includes(k);
  const pill = $("more-status");
  pill.className = `stat s-${k}`;
  pill.textContent = WORST_LABEL[k];
  const dot = document.querySelector(".more-dot");
  dot.hidden = !bad;
  dot.dataset.kind = k;
  document.querySelector(".more-warn").textContent = bad ? `（${WORST_LABEL[k]}）` : "";
}

// 最近一次算的「最差的資料狀態」：總覽的今日結論列與資料狀態收合區用同一個結果
let status = Promise.resolve("disabled");
let statusPhase = null; // 頂列是在哪個時段算的（twLagPhase）
export const latestStatus = () => status;
function refreshStatus() {
  statusPhase = twLagPhase();
  const running = topStatus(), token = topSeq;
  status = running.catch((e) => {
    if (token === topSeq) {
      $("tb-status").replaceChildren(stat("fail", `資料狀態讀不到：${e.message}`));
      markData("fail");
    }
    return "fail";
  });
  return status;
}

// ── 離線橫幅 ─────────────────────────────────────────
export function updateBanner() {
  const bar = $("banner");
  const parts = [];
  if (IS_DEV) parts.push("本機測試：儀表板資料讀 site/dev-data/（不是線上資料）");
  if (!navigator.onLine) parts.push("目前離線");
  const off = offlineSources();
  if (off.length) {
    const at = off.map(([, t]) => t).filter(Boolean).sort()[0];
    parts.push(`顯示上次成功讀取的資料${at ? `（${taipeiTime(at)}）` : ""}：${off.map(([s]) => s).join("、")}`);
  }
  // 橫幅一直在頁面上（空的時候不占位，v2.css），讀屏才念得到後來寫進去的字；字沒變就不重寫、不重念
  const now = [...bar.children].map((n) => n.textContent);
  if (now.length !== parts.length || parts.some((p, i) => p !== now[i])) bar.replaceChildren(...parts.map((p) => el("div", {}, p)));
}

// ── 重新讀取 ─────────────────────────────────────────
// 「讀取於 hh:mm」平常不占頂列：放在狀態膠囊的 title 與說明（aria-describedby）、資料狀態面板
const clock = (at) => taipeiTime(at.toISOString()).slice(6);
let readAt = "";
const stateTitle = () => `${readAt ? `${readAt}・` : ""}看每一項資料的時間與狀態`;
function setReadAt(at) {
  readAt = `讀取於 ${clock(at)}`;
  const pill = document.querySelector(".tb-state");
  if (pill) pill.title = stateTitle();
  $("read-at").textContent = readAt;
  $("status-read-at").textContent = readAt;
  for (const n of document.querySelectorAll(".read-at-line")) n.textContent = readAt; // 總覽收合區裡的那一行
}

// 進度與結果給人看的地方：桌機是頂列暫時取代收盤日期那段字，手機與平板是下拉指示器，另外一份寫在資料狀態面板的按鈕旁
// kind："busy"、"ok"、"warn"，"" 是收掉
const WIDE = "(min-width: 1200px)";
const desktop = () => window.matchMedia(WIDE).matches;
let ptr = null;
// 指示顯示著的期間才監看寬度：跨過 1200px 立刻收掉另一邊的指示。還在讀就換成這一邊的樣子；已經是結果了就直接收掉，不在另一邊再演一次
let unwatch = null;
function progress(kind, text) {
  unwatch?.();
  unwatch = null;
  if (kind) {
    const mq = window.matchMedia(WIDE), again = () => (kind === "busy" ? progress(kind, text) : progress("", ""));
    mq.addEventListener("change", again);
    unwatch = () => mq.removeEventListener("change", again);
  }
  const box = $("tb-status"), onDesktop = desktop();
  // 讀取途中寬度跨過 1200px：另一邊留下的指示一律先收掉（桌機的頂列字、手機的下拉指示器），再依現在的寬度顯示
  if (onDesktop) {
    if (ptr.active()) ptr.hide();
    box.toggleAttribute("data-stamp", !!kind);
    if (kind) box.style.setProperty("--stamp", JSON.stringify(text));
    else box.style.removeProperty("--stamp");
  } else {
    box.removeAttribute("data-stamp");
    box.style.removeProperty("--stamp");
    if (kind === "busy") ptr.loading();
    else if (kind) ptr.done(text, kind === "warn");
    else ptr.hide();
  }
  $("status-reload-msg").textContent = text;
}

// 目前頁註冊的重讀函式（回傳 Promise，做完才算讀完）；換頁時清掉。沒有註冊就整頁重畫。
// 回傳值：false＝等太久還沒讀完；{ failed, say(partly) }＝自己判斷有沒有讀不到的、完成後讀屏要念什麼
let pageReload = null;
export function registerReload(fn) {
  pageReload = fn;
}

let rerender = async () => {};
let reloading = false, again = false, stampTimer = 0;
// 重讀途中又收到要求（例如剛記完一筆帳）：做完這次再讀一次，不能丟掉
export async function reload() {
  if (reloading) {
    again = true;
    return;
  }
  const view = $("view"), say = $("announce"), button = $("status-reload");
  let finished = false, broke = false, outcome = null, completed = false;
  reloading = true;
  try {
    view.setAttribute("aria-busy", "true");
    button.setAttribute("aria-disabled", "true");
    clearTimeout(stampTimer);
    progress("busy", "重新讀取中…");
    say.textContent = "";
    const started = performance.now();
    do {
      again = false;
      broke = false;
      outcome = null;
      try {
        markReloaded(); // 重新讀取不重播進場
        clearCache();
        clearFugle();
        clearPrivate();
        clearPerformance();
        const top = refreshStatus(); // 先算：總覽的結論列要用
        const page = (pageReload || rerender)();
        const all = Promise.all([top, page]).then(([, result]) => {
          outcome = result;
          return result !== false;
        });
        let cap = 0;
        const giveUp = new Promise((resolve) => { cap = setTimeout(() => resolve(false), 20000); });
        try {
          finished = await Promise.race([all, giveUp]);
        } finally {
          clearTimeout(cap); // 讀完就收掉，不然每重讀一次都留一個 20 秒的計時器
        }
      } catch (e) {
        broke = true;
        console.error(e);
      }
      // 指示器至少轉 600ms。這段等待也在迴圈裡：期間進來的要求要接著再讀一次
      if (!again) await wait(Math.max(0, 600 - (performance.now() - started)));
    } while (again);
    completed = true;
  } finally {
    view.removeAttribute("aria-busy");
    button.removeAttribute("aria-disabled");
    reloading = false;
    if (!completed) progress("", ""); // 途中出了意外：保底收起指示，不留「重新讀取中…」
  }
  // 途中換頁而被丟掉的重讀：沒有讀完任何一頁，不顯示結果、不記讀取時間、讀屏不念
  if (outcome?.aborted) {
    progress("", "");
    return;
  }
  const at = new Date();
  const failed = outcome?.failed ?? !!$("view").querySelector(".notice.err, .stat.s-fail, .st-fail");
  const partly = broke || !finished || failed || offlineSources().length > 0;
  setReadAt(at);
  if ($("status-dlg").classList.contains("open")) fillDataStatus();
  const label = !finished && !broke ? "▲ 還在讀取" : partly ? "▲ 部分讀不到" : "✓ 已更新";
  progress(partly ? "warn" : "ok", `${label} ${clock(at)}`);
  stampTimer = setTimeout(() => progress("", ""), 2200);
  say.textContent = !finished && !broke ? "還在讀取。" : outcome?.say ? outcome.say(partly) : partly ? "重新讀取完成，部分資料讀不到。" : "重新讀取完成。";
}

// ── 換頁 ─────────────────────────────────────────────
// 導覽高亮（側欄、底部導覽、「更多」三處一致）、頂列 h1、分頁標題
export function setPage({ key, navKey = key, title, first = false }) {
  pageReload = null;
  setMore(false, { refocus: false });
  setStatusPanel(false, { refocus: false });
  setSettings(false, { refocus: false });
  for (const a of document.querySelectorAll("a[data-route]")) {
    if (a.dataset.route === navKey) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  }
  moreLabel = title;
  markMore();
  for (const i of inks) i.go(!first);
  $("page-title").textContent = title;
  document.title = `${title}｜股票儀表板`;
}

// 舊內容淡出、新內容淡入（支援 View Transitions 就用它）；動態關時直接換。change 換完才 resolve
export const transition = (change) => new Promise((resolve) => {
  swap($("main"), () => {
    change();
    resolve();
  });
});

// 換頁後焦點移到本頁標題，讀屏軟體念出頁名
export const focusTitle = () => $("page-title").focus({ preventScroll: true });

// rerender：重畫目前頁（app.js 提供，畫完、各區塊讀完才 resolve）
export function initShell(opts) {
  rerender = opts.rerender;
  initTheme();
  initMotion();
  initHide();
  inks = [...document.querySelectorAll("[data-nav]")].map(indicator);
  initMore();
  initSettings();
  initDataStatus();
  scrollHint(document.querySelector(".side-nav"));
  // 頂列高度（各寬度、有沒有第二排不一樣）：焦點與錨點要讓出這麼多（v2.css 的 scroll-padding-top）
  const topbar = document.querySelector(".topbar");
  new ResizeObserver(() => document.documentElement.style.setProperty("--topbar-h", `${topbar.offsetHeight}px`)).observe(topbar);
  window.addEventListener("pageshow", () => inks.forEach((i) => i.reset()));

  ptr = initPull({ reload, busy: () => reloading });
  $("status-reload").addEventListener("click", () => !reloading && reload()); // 連按只跑一次
  document.addEventListener("refresh-request", reload); // 富果金鑰、GitHub token、記帳寫入後、台股盤中卡的「↻ 更新」

  document.addEventListener("click", (e) => {
    const t = e.target.closest?.('[data-open="data-status"], [data-open="settings"], a[href="#data-status"], a[href="#main"]');
    if (!t) return;
    e.preventDefault(); // 網址的 # 給路由用，頁內跳轉不寫進網址
    if (t.dataset.open === "settings") openSettings(t, t.dataset.field);
    else if (t.getAttribute("href") === "#main") $("main").focus();
    else openDataStatus(t);
  });

  window.addEventListener("online", updateBanner);
  window.addEventListener("offline", updateBanner);
  // 分頁一直開著：回到前景時如果跨過 09:00、13:30 或換了一天，頂列「收盤價到哪一天」那句要重算（用已經讀到的資料，不重讀）
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && twLagPhase() !== statusPhase) refreshStatus();
  });
  document.addEventListener("data-settled", updateBanner);

  // 回到頂端：往下捲超過一個畫面才出現（手機不顯示，見 v2.css）
  const toTop = el("button", { class: "to-top", type: "button", hidden: true }, el("span", { "aria-hidden": "true" }, "↑ "), "回到頂端");
  toTop.addEventListener("click", () => {
    scrollTo({ top: 0 });
    $("main").focus({ preventScroll: true });
  });
  document.body.append(toTop);
  const updateToTop = () => { toTop.hidden = scrollY < 400; };
  window.addEventListener("scroll", updateToTop, { passive: true });
  window.addEventListener("hashchange", updateToTop);

  refreshStatus();
  setReadAt(new Date());
}
