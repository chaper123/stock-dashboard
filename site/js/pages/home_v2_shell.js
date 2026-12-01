// 首頁改版示意的外殼（docs/DESIGN.md 第 6 節）：深淺色、重新讀取、導覽指示器滑動、換頁轉場、手機「更多」選單。
import { reduced, motionLock, setMotion, onMotionChange, switched } from "../motion.js";

const params = new URLSearchParams(location.search);

function store(k, v) {
  try {
    if (v === undefined) return localStorage.getItem(k);
    localStorage.setItem(k, v);
  } catch {
    return null;
  }
  return null;
}

// 深淺色：跟系統 → 深色 → 淺色（跟正式網站共用同一個設定）
const THEMES = ["auto", "dark", "light"], THEME_LABEL = { auto: "跟系統", dark: "深色", light: "淺色" };
function initTheme() {
  let theme = THEMES.includes(store("theme")) ? store("theme") : "auto";
  // 側欄最底下一顆（桌面、平板），手機「更多」底部的設定列也有一顆
  const buttons = [...document.querySelectorAll('[data-act="theme"]')];
  const apply = () => {
    if (theme === "auto") delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = theme;
    for (const btn of buttons) {
      btn.querySelector(".lbl").textContent = THEME_LABEL[theme];
      btn.querySelector("use")?.setAttribute("href", `#i-theme-${theme}`);
      btn.title = `配色：${THEME_LABEL[theme]}`;
      btn.setAttribute("aria-label", `配色：${THEME_LABEL[theme]}（點一下切換）`);
    }
  };
  for (const btn of buttons) {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      theme = THEMES[(THEMES.indexOf(theme) + 1) % THEMES.length];
      store("theme", theme);
      apply();
    });
  }
  apply();
}

// 動態效果開關（WCAG 2.2.2）：背景光暈自動開始又超過 5 秒，所以一定要能關。系統要求減少動態或 ?reduce 時固定是關
function initMotion() {
  const buttons = [...document.querySelectorAll('[data-act="motion"]')];
  const apply = () => {
    const lock = motionLock();
    for (const btn of buttons) {
      btn.querySelector(".lbl").textContent = `動態：${reduced() ? "關" : "開"}`;
      btn.querySelector("use")?.setAttribute("href", reduced() ? "#i-motion-off" : "#i-motion");
      btn.title = lock ? `${lock}，這裡不能打開` : `動態：${reduced() ? "關" : "開"}（背景光暈、跳數字、圖表與轉場）`;
      btn.setAttribute("aria-label", `動態：${reduced() ? "關" : "開"}${lock ? `（${lock}）` : "（點一下切換）"}`);
      if (lock) btn.setAttribute("aria-disabled", "true");
      else btn.removeAttribute("aria-disabled");
    }
  };
  for (const btn of buttons) {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      if (!motionLock()) setMotion(reduced());
    });
  }
  onMotionChange(apply);
  apply();
}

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
  setTimeout(reset, 0);
  return { move, reset };
}

// 矮視窗時側欄導覽自己捲：底下還有項目就加上提示用的 class（樣式只在矮視窗生效）
function scrollHint(nav) {
  const mark = () => nav.classList.toggle("more-below", nav.scrollHeight - nav.clientHeight - nav.scrollTop > 1);
  nav.addEventListener("scroll", mark, { passive: true });
  new ResizeObserver(mark).observe(nav);
  mark();
}

// 手機「更多」選單是模態的：打開時焦點進選單、Tab 只在裡面循環、背景 inert；
// 關閉（Esc、點外面、選單裡的「關閉」、選一項）後焦點回到「更多」。關著的時候用 hidden，Tab 不會停到看不見的項目
let closeMore = () => {};
function initMore(inks) {
  const btn = document.getElementById("more-btn");
  const sheet = document.getElementById("more-sheet");
  const scrim = document.getElementById("more-scrim");
  const bnav = btn.closest("[data-nav]");
  const bink = inks[[...document.querySelectorAll("[data-nav]")].indexOf(bnav)];
  const items = () => [...sheet.querySelectorAll("a[href], button")];
  const behind = () => [...document.body.children].filter((n) => n !== sheet && n !== scrim && n.tagName !== "SCRIPT");
  let open = false;
  const set = (next, { refocus = true } = {}) => {
    if (next === open) return;
    open = next;
    btn.setAttribute("aria-expanded", String(open));
    if (open) {
      sheet.hidden = false;
      void sheet.offsetWidth; // 讓進場轉場有起點
    }
    sheet.classList.toggle("open", open);
    scrim.classList.toggle("open", open);
    for (const n of behind()) n.inert = open;
    if (open) {
      bink.move(btn);
      items()[0]?.focus();
    } else {
      sheet.hidden = true;
      bink.move(bnav.querySelector('[aria-current="page"], .has-current'));
      if (refocus) btn.focus();
    }
  };
  closeMore = () => set(false, { refocus: false });
  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    set(!open);
  });
  document.addEventListener("click", (e) => open && !sheet.contains(e.target) && set(false));
  sheet.addEventListener("click", (e) => e.target.closest("a, .sheet-close") && set(false));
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
      list[next].focus();
    }
  });
  // 轉成平板、桌面寬度時選單不顯示，背景要放開
  window.matchMedia("(min-width: 768px)").addEventListener?.("change", (m) => m.matches && set(false, { refocus: false }));

  // 目前頁在「更多」裡（例如持倉）時：「更多」高亮，下方小字寫頁名
  const mark = () => {
    const cur = sheet.querySelector('[aria-current="page"]');
    btn.classList.toggle("has-current", !!cur);
    btn.querySelector(".more-cur").textContent = cur ? cur.textContent.trim() : "";
    bink.reset();
  };
  new MutationObserver(mark).observe(sheet, { subtree: true, attributes: true, attributeFilter: ["aria-current"] });
  mark();
}

export function initShell({ reload, openDataStatus }) {
  initTheme();
  initMotion();
  // 從別的頁面切回來：焦點移到本頁標題
  if (switched) document.querySelector(".topbar h1").focus({ preventScroll: true });
  document.getElementById("refresh").addEventListener("click", reload);

  // 本機測試帶 ?nosw 時，連到正式頁也帶著，才不會裝上 service worker
  if (params.has("nosw")) {
    for (const a of document.querySelectorAll('a[href^="index.html#"]')) a.setAttribute("href", a.getAttribute("href").replace("index.html#", "index.html?nosw#"));
  }

  const main = document.getElementById("main");
  const inks = [...document.querySelectorAll("[data-nav]")].map(indicator);

  // 換頁：指示器滑過去、舊內容淡出，再前往。示意頁的導覽都連到正式頁
  let leaving = 0;
  document.addEventListener("click", (e) => {
    const a = e.target.closest?.("a[href^='index.html']");
    if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || a.target) return;
    if (reduced()) return;
    e.preventDefault();
    const nav = a.closest("[data-nav]");
    if (nav && !a.classList.contains("rec")) inks[[...document.querySelectorAll("[data-nav]")].indexOf(nav)].move(a);
    main.classList.add("leaving");
    clearTimeout(leaving);
    leaving = setTimeout(() => { location.href = a.href; }, nav ? 200 : 120); // 導覽多等一下，指示器看得到滑過去
  });
  // 按上一頁回來（bfcache）：把淡出的狀態收掉
  window.addEventListener("pageshow", () => {
    main.classList.remove("leaving");
    for (const i of inks) i.reset();
  });

  initMore(inks);
  scrollHint(document.querySelector(".side-nav"));
  // 資料狀態：頂列膠囊與「更多」裡的按鈕都打開首頁下方那一塊
  document.addEventListener("click", (e) => {
    const a = e.target.closest?.('a[href="#data-status"], [data-open="data-status"]');
    if (!a) return;
    e.preventDefault();
    closeMore();
    openDataStatus(); // 不改網址：只是打開首頁下方那一塊
  });
}
