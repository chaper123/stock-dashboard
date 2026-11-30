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
  const btn = document.getElementById("theme");
  const apply = () => {
    if (theme === "auto") delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = theme;
    btn.querySelector(".lbl").textContent = THEME_LABEL[theme];
    btn.setAttribute("aria-label", `配色：${THEME_LABEL[theme]}（點一下切換）`);
  };
  btn.addEventListener("click", () => {
    theme = THEMES[(THEMES.indexOf(theme) + 1) % THEMES.length];
    store("theme", theme);
    apply();
  });
  apply();
}

// 動態效果開關（WCAG 2.2.2）：背景光暈自動開始又超過 5 秒，所以一定要能關。系統要求減少動態或 ?reduce 時固定是關
function initMotion() {
  const btn = document.getElementById("motion");
  const apply = () => {
    const lock = motionLock();
    btn.textContent = `動態：${reduced() ? "關" : "開"}`;
    btn.title = lock ? `${lock}，這裡不能打開` : "背景光暈、跳數字、圖表與轉場";
    btn.setAttribute("aria-label", `動態效果：${reduced() ? "關" : "開"}${lock ? `（${lock}）` : "（點一下切換）"}`);
    if (lock) btn.setAttribute("aria-disabled", "true");
    else btn.removeAttribute("aria-disabled");
  };
  btn.addEventListener("click", () => {
    if (!motionLock()) setMotion(reduced());
  });
  onMotionChange(apply);
  apply();
}

// 「目前頁」指示器：量目標項目的位置，用 transform 滑過去
function indicator(nav) {
  const ink = nav.querySelector(".nav-ink");
  const current = () => nav.querySelector('[aria-current="page"]');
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

  // 手機「更多」選單：點外面、Esc、再點一次都能關
  const btn = document.getElementById("more-btn");
  const sheet = document.getElementById("more-sheet");
  const scrim = document.getElementById("more-scrim");
  const bnav = btn.closest("[data-nav]");
  const bink = inks[[...document.querySelectorAll("[data-nav]")].indexOf(bnav)];
  let open = false;
  const set = (next, { focus = false } = {}) => {
    if (next === open) return;
    open = next;
    btn.setAttribute("aria-expanded", String(open));
    sheet.classList.toggle("open", open);
    scrim.classList.toggle("open", open);
    sheet.inert = !open;
    if (open) {
      bink.move(btn);
      if (focus) sheet.querySelector("a, button")?.focus();
    } else {
      bink.move(bnav.querySelector('[aria-current="page"]'));
      if (focus) btn.focus();
    }
  };
  sheet.inert = true;
  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    set(!open, { focus: e.detail === 0 }); // detail 0＝鍵盤觸發，把焦點帶進選單
  });
  document.addEventListener("click", (e) => open && !sheet.contains(e.target) && set(false));
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && open) set(false, { focus: true });
  });
  sheet.addEventListener("focusout", (e) => {
    if (open && e.relatedTarget && !sheet.contains(e.relatedTarget) && e.relatedTarget !== btn) set(false);
  });

  // 資料狀態：頂列膠囊與「更多」裡的按鈕都打開首頁下方那一塊
  document.addEventListener("click", (e) => {
    const a = e.target.closest?.('a[href="#data-status"], [data-open="data-status"]');
    if (!a) return;
    e.preventDefault();
    set(false);
    history.replaceState(null, "", "#data-status");
    openDataStatus();
  });
}
