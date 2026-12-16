// 共用版面元件：區塊載入、錯誤提示、卡片、頁首。
import { el } from "./fmt.js";
import { DataError } from "./data.js";

export const loading = (text = "讀取中…") => el("div", { class: "loading", role: "status" }, text);

// 連不上、逾時：框裡寫哪個來源和原因；「可能離線…」和下一步寫成一行共用說明（整頁只有第一個框顯示，v2.css）
const NETWORK = /^(連不上|連線逾時)/;
const boxes = new WeakSet(); // errorBox 做出來的框（別的 .notice.err 不歸這裡管）
// 沒設定帳本連線、公開的帳本也讀不到（data.js 的 needKey）：不是故障，各處一律寫這句、用中性樣式
export const NEED_KEY = "需要帳本連線";
export const needKey = (e) => e instanceof DataError && e.needKey === true;
export const keyNotice = (what) => el("div", { class: "notice info need-key" }, el("strong", {}, NEED_KEY),
  el("span", {}, `：連上帳本才看得到${what}。`), toSettings());
const toSettings = () => el("button", { class: "btn small", type: "button", "data-open": "settings", "data-field": "ledger", "aria-haspopup": "dialog" }, "到設定");
export function errorBox(err, retry) {
  const known = err instanceof DataError;
  // 沒有帳本連線、公開的帳本也讀不到：不是故障，不用紅框也不用重試
  if (needKey(err)) return keyNotice(err.source);
  const net = known && NETWORK.test(err.message);
  const reason = net ? err.message.replace("（可能離線或網路被擋）", "") : err.message || err; // 這句共用說明已經寫了
  // 整頁讀不到時好幾塊一起壞：只有第一個框是 alert，讀屏不會連念好幾遍
  const role = document.querySelector("#view .notice.err[role=alert]") ? null : "alert";
  const box = el("div", { class: `notice err${net ? " err-net" : ""}`, role },
    net && el("p", { class: "err-hint" }, "可能離線或網路被擋。檢查網路後按「重試」，或到「資料狀態」按「重新讀取」。"),
    el("strong", {}, known ? `讀不到${err.source}` : "這一塊顯示失敗"),
    el("span", {}, `：${reason}`),
    retry && el("button", { class: "btn small", type: "button", onclick: retry }, "重試"),
    known && err.maybeKey && el("span", { class: "key-hint" }, " 這台裝置還沒設定帳本連線，帳本如果已停止公開要先設定 ", toSettings()));
  boxes.add(box);
  return box;
}

// 好幾塊各自讀、誰先失敗不一定：做框的當下只能猜誰是 alert，區塊都落定後照畫面順序再對一次。
// alert 要落在「顯示共用說明」的那個框（畫面上第一個連不上的）；整頁沒有連不上的，才是第一個錯誤框。
export function alignAlerts(root = document.querySelector("#view")) {
  const errs = root ? [...root.querySelectorAll(".notice.err")].filter((b) => boxes.has(b)) : [];
  const target = errs.find((b) => b.classList.contains("err-net")) ?? errs[0];
  for (const b of errs) {
    if (b === target) b.setAttribute("role", "alert");
    else b.removeAttribute("role");
  }
}
document.addEventListener("data-settled", () => alignAlerts());

export const notice = (kind, ...children) => el("div", { class: `notice ${kind}` }, ...children);

// 先顯示「讀取中」，完成後換成內容；失敗只影響這一塊，其他區塊照常
export function slot(parent, build, cls = "") {
  const box = el("div", { class: `slot ${cls}` });
  parent.append(box);
  const run = async () => {
    box.replaceChildren(loading());
    try {
      const node = await build();
      box.replaceChildren(...[node].flat().filter(Boolean));
    } catch (e) {
      if (!(e instanceof DataError)) console.error(e);
      box.replaceChildren(errorBox(e, run));
    } finally {
      document.dispatchEvent(new Event("data-settled"));
    }
  };
  run();
  return box;
}

export function card(title, ...children) {
  return el("section", { class: "card" }, title && el("h2", {}, title), ...children);
}

// 頁名（h1）在外框頂列（shell.js）；這裡只放各頁的副標與免責行
export function pageHeader(title, sub) {
  return el("header", { class: "page-head" },
    sub && el("p", { class: "sub" }, sub),
    el("p", { class: "disclaimer-line" }, "依自訂規則的訊號，不是投資建議。"));
}

// 對話框：build(close) 回傳內容；close(值) 關閉並把值交給 Promise。按 Esc 或點外面回傳 null
// 關閉後焦點回到打開它的那顆按鈕（Duet 檢查 U13）；那顆按鈕當下被停用或已經換掉了，就交給 fallback() 找一個地方
export function openDialog(build, { fallback = null } = {}) {
  const from = document.activeElement;
  return new Promise((resolve) => {
    const dlg = el("dialog", { class: "modal" });
    let done = false;
    const refocus = () => {
      const ok = from && from !== document.body && from.isConnected && !from.disabled && from.getClientRects().length;
      (ok ? from : fallback?.())?.focus?.();
    };
    const close = (v = null) => {
      if (done) return;
      done = true;
      dlg.close();
      dlg.remove();
      resolve(v);
      // 等呼叫端接到結果、把按鈕重新啟用之後再放焦點（resolve 之後的接續在微任務裡，這裡晚一個工作）
      setTimeout(refocus, 0);
    };
    dlg.addEventListener("cancel", (e) => {
      e.preventDefault();
      close(null);
    });
    dlg.addEventListener("click", (e) => e.target === dlg && close(null));
    dlg.append(el("div", { class: "modal-body" }, build(close)));
    document.body.append(dlg);
    dlg.showModal();
  });
}

// 標籤＋數值的小格子
export function kv(label, value, extra) {
  return el("div", { class: "kv" }, el("span", { class: "k" }, label), el("span", { class: "v" }, value), extra);
}
