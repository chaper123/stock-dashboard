// 共用版面元件：區塊載入、錯誤提示、卡片、頁首。
import { el } from "./fmt.js";
import { DataError } from "./data.js";

export const loading = (text = "讀取中…") => el("div", { class: "loading", role: "status" }, text);

// 連不上、逾時：框裡寫哪個來源和原因；「可能離線…」和下一步寫成一行共用說明（整頁只有第一個框顯示，v2.css）
const NETWORK = /^(連不上|連線逾時)/;
export function errorBox(err, retry) {
  const known = err instanceof DataError;
  const net = known && NETWORK.test(err.message);
  const reason = net ? err.message.replace("（可能離線或網路被擋）", "") : err.message || err; // 這句共用說明已經寫了
  // 整頁讀不到時好幾塊一起壞：只有第一個框是 alert，讀屏不會連念好幾遍
  const role = document.querySelector("#view .notice.err[role=alert]") ? null : "alert";
  return el("div", { class: `notice err${net ? " err-net" : ""}`, role },
    net && el("p", { class: "err-hint" }, "可能離線或網路被擋。檢查網路後按「重試」，或到「資料狀態」按「重新讀取」。"),
    el("strong", {}, known ? `讀不到${err.source}` : "這一塊顯示失敗"),
    el("span", {}, `：${reason}`),
    retry && el("button", { class: "btn small", type: "button", onclick: retry }, "重試"));
}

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
export function openDialog(build) {
  return new Promise((resolve) => {
    const dlg = el("dialog", { class: "modal" });
    let done = false;
    const close = (v = null) => {
      if (done) return;
      done = true;
      dlg.close();
      dlg.remove();
      resolve(v);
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
