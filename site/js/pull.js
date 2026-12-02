// 下拉重新整理（docs/DESIGN.md 5.2「重新讀取」，2026-12-02）：手機與平板（< 1200px）觸控、頁面捲在最上面時往下拉。
// 位移是拉動距離的一半、最多 96px；位移超過 64px 放手就重新讀取，不到就彈回。
// 這裡只管手勢與指示器；讀取本身是 shell.js 的 reload()，下拉、資料狀態面板的按鈕、refresh-request 三個入口走同一條。
// 不觸發的情況：頁面不在最上面、多指、橫向或往上為主的手勢、起點在可橫捲區／表格／膠囊列／圖表／滑桿／輸入框裡、
// 開著對話框或選單、正在重新讀取。touchmove 要先 preventDefault 才攔得住瀏覽器自己的動作，但那會讓一般捲動變卡，
// 所以只有「確定在拉」那一刻才擋，而且這個監聽只在符合條件的手勢開始後才掛、手勢結束就拿掉。
import { el } from "./fmt.js";
import { reduced } from "./motion.js";

export const THRESHOLD = 64, MAX = 96, HOLD = 52, SLOP = 10;
// 起點在這些東西裡面，手勢是它們自己的（橫捲、拖曳、輸入、圖表）
const OWN = 'input, textarea, select, [contenteditable], [role="slider"], table, .table-wrap, .chips, .ftabs, .seg, [role="tablist"], [role="radiogroup"], .lw-box, .chart-box, .ch-wrap, canvas';
const wide = () => window.matchMedia("(min-width: 1200px)").matches;
const modalOpen = () => !!document.querySelector("#more-sheet.open, #settings-dlg.open, #status-dlg.open, dialog[open]");

// 祖先裡有可橫捲（overflow-x: auto／scroll）的容器：不管現在有沒有真的捲得動，都算它的手勢
function scrollsSideways(node) {
  for (let n = node; n && n !== document.body && n !== document.documentElement; n = n.parentElement) {
    const x = getComputedStyle(n).overflowX;
    if (x === "auto" || x === "scroll") return true;
  }
  return false;
}

// reload：開始讀取（shell.js 的 reload）；busy：正在讀取就不接新的手勢
export function initPull({ reload, busy }) {
  const ico = el("span", { class: "ptr-ico" }, "↻"), txt = el("span", { class: "ptr-txt" });
  const node = el("div", { class: "ptr", "aria-hidden": "true", "data-state": "idle" }, ico, txt);
  document.querySelector(".topbar").after(node);
  const main = document.getElementById("main");

  const show = (state, label, glyph) => {
    node.dataset.state = state;
    txt.textContent = label;
    ico.textContent = glyph;
    node.classList.toggle("no-ico", !glyph);
    ico.style.transform = "";
  };
  const place = (o, drag) => {
    node.style.setProperty("--ptr-o", `${o}px`);
    node.classList.toggle("drag", drag);
    node.style.opacity = drag ? String(Math.min(1, o / 28)) : "";
  };
  // 主要內容跟著手指往下，放手後滑到停留位置（讀取中與結果顯示時留 HOLD 的空隙給指示器）或滑回去（動態關時直接到）
  const settle = (px) => {
    if (!reduced()) {
      main.style.transition = "transform 200ms ease-out";
      setTimeout(() => { main.style.transition = ""; }, 220);
    }
    main.style.transform = px ? `translateY(${px}px)` : "";
  };
  const back = () => settle(0);

  const pulling = (o) => {
    const ready = o >= THRESHOLD;
    show(ready ? "ready" : "pull", ready ? "放開重新整理" : "下拉重新整理", reduced() ? (ready ? "↑" : "↓") : "↻");
    if (!reduced()) ico.style.transform = `rotate(${Math.round(o * 3)}deg)`;
    place(o, true);
    main.style.transition = "";
    main.style.transform = `translateY(${o}px)`;
  };

  let t = null; // 這一次手勢：{ x, y, on, offset }
  const stop = () => {
    document.removeEventListener("touchmove", onMove);
    document.removeEventListener("touchend", onEnd);
    document.removeEventListener("touchcancel", onCancel);
    t = null;
  };
  const onMove = (e) => {
    if (!t) return;
    if (e.touches.length !== 1) return onCancel();
    const p = e.touches[0], dx = p.clientX - t.x, dy = p.clientY - t.y;
    if (!t.on) {
      if (Math.abs(dx) > SLOP && Math.abs(dx) > Math.abs(dy)) return stop(); // 橫向為主
      if (dy < -SLOP) return stop(); // 往上：一般捲動
      if (dy <= SLOP || Math.abs(dx) >= dy) return; // 還沒拉出方向
      if (window.scrollY > 0) return stop();
      t.on = true;
    }
    if (e.cancelable) e.preventDefault();
    t.offset = Math.min(MAX, Math.max(0, (dy - SLOP) / 2));
    pulling(t.offset);
  };
  const onEnd = (e) => {
    if (e?.touches?.length) return; // 還有別的手指在螢幕上：這不是放手
    const done = t;
    stop();
    if (!done?.on) return;
    if (done.offset >= THRESHOLD && !busy()) {
      settle(HOLD);
      show("loading", "重新讀取中…", "↻");
      place(HOLD, false);
      reload();
    } else {
      back();
      place(0, false);
      node.dataset.state = "idle";
    }
  };
  const onCancel = () => {
    const done = t;
    stop();
    if (!done?.on) return;
    back();
    place(0, false);
    node.dataset.state = "idle";
  };

  document.addEventListener("touchstart", (e) => {
    if (t || wide() || busy() || modalOpen() || e.touches.length !== 1 || window.scrollY > 0) return;
    const target = e.target;
    if (!target?.closest || target.closest(OWN) || scrollsSideways(target)) return;
    // 結果（已更新／部分讀不到）還在顯示的 2.2 秒內又開始拉：先收掉結果，讓拖動接手，計時器到了也不會收掉正在拖的畫面
    if (node.dataset.state === "done" || node.dataset.state === "warn") {
      node.dataset.state = "idle";
      place(0, false);
    }
    t = { x: e.touches[0].clientX, y: e.touches[0].clientY, on: false, offset: 0 };
    document.addEventListener("touchmove", onMove, { passive: false });
    document.addEventListener("touchend", onEnd);
    document.addEventListener("touchcancel", onCancel);
  }, { passive: true });

  return {
    loading() {
      if (main.style.transform !== `translateY(${HOLD}px)`) settle(HOLD);
      show("loading", "重新讀取中…", "↻");
      place(HOLD, false);
    },
    // text：「✓ 已更新 hh:mm」或「▲ 部分讀不到 hh:mm」
    done(text, warn) {
      show(warn ? "warn" : "done", text, "");
      place(HOLD, false);
    },
    active: () => node.dataset.state !== "idle",
    hide() {
      if (t?.on) return; // 手勢進行中：舊的計時器不能收掉正在拖的畫面
      node.dataset.state = "idle";
      place(0, false);
      back();
    },
  };
}
