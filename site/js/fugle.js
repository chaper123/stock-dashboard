// 富果行情（Fugle Market Data API）盤中報價：在使用者自己的瀏覽器查，金鑰只存在這台裝置。
// 證交所 MIS 與富果的條款都不允許把行情放進公開的 market-data，所以不經過 repo（2026-11 使用者決定）。
// 金鑰只放在 X-API-KEY 標頭：不放網址、不寫 console、不送到別的地方；service worker 也不快取這個網域。
// 不自動輪詢（基本用戶每分鐘 60 次）：開頁查一次，另有手動「更新」。
import { el, taipeiToday } from "./fmt.js";

const KEY = "fugle.apiKey";
const BASE = "https://api.fugle.tw/marketdata/v1.0/stock/intraday/quote/";
export const FUGLE_NOTE = "富果行情，僅供本人參考，請勿轉發";
// 網站要查的代號：兩檔 ETF、加權指數（富果的指數代號 IX0001）、台積電（分析頁，2026-11-07 加）
export const FUGLE_SYMBOLS = ["009816", "00981A", "IX0001", "2330"];

export function getKey() {
  try {
    return localStorage.getItem(KEY) || null;
  } catch {
    return null;
  }
}
function setKey(v) {
  try {
    if (v) localStorage.setItem(KEY, v);
    else localStorage.removeItem(KEY);
    return true;
  } catch {
    return false;
  }
}

class FugleError extends Error {}

async function quote(symbol, key) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 10000);
  try {
    let res;
    try {
      res = await fetch(BASE + encodeURIComponent(symbol), { headers: { "X-API-KEY": key }, cache: "no-store", signal: ctl.signal });
    } catch {
      throw new FugleError("連不上富果");
    }
    if (res.status === 401 || res.status === 403) throw new FugleError("金鑰無效或沒有權限");
    if (res.status === 429) throw new FugleError("查詢太頻繁，稍後再按更新");
    if (!res.ok) throw new FugleError(`富果回應 ${res.status}`);
    const q = await res.json();
    const price = [q.lastPrice, q.closePrice, q.lastTrade?.price].find(Number.isFinite);
    if (!Number.isFinite(price)) throw new FugleError("回應沒有價格");
    // lastUpdated 是微秒
    const t = Number.isFinite(q.lastUpdated) ? new Date(q.lastUpdated / 1000) : null;
    return {
      symbol, name: q.name, date: q.date, price, prev: q.previousClose ?? q.referencePrice,
      open: q.openPrice, high: q.highPrice, low: q.lowPrice,
      change: q.change, changePct: q.changePercent, closed: !!q.isClose, time: t,
    };
  } finally {
    clearTimeout(timer);
  }
}

// 一次查全部代號；每檔各自成功或失敗。沒有金鑰回傳 null
let memo = null;
export function loadFugle() {
  const key = getKey();
  if (!key) return Promise.resolve(null);
  memo ??= Promise.allSettled(FUGLE_SYMBOLS.map((s) => quote(s, key))).then((rs) => {
    const out = { at: new Date(), quotes: {}, errors: {} };
    rs.forEach((r, i) => {
      if (r.status === "fulfilled") out.quotes[FUGLE_SYMBOLS[i]] = r.value;
      else out.errors[FUGLE_SYMBOLS[i]] = r.reason?.message || "查詢失敗";
    });
    return out;
  });
  return memo;
}
export function clearFugle() {
  memo = null;
}

// 富果的最新報價（盤中是今天；收盤後、半夜、週末與假日是最近一個交易日）。沒有金鑰或查詢失敗回傳 null
export async function fugleQuote(symbol) {
  const f = await loadFugle().catch(() => null);
  return f?.quotes?.[symbol] || null;
}

// 這筆報價要不要用：今天的報價，或比 market-data 最後一根（lastDate）新的那天。
// market-data 的台股日線要隔天早上（週五的在週六早上）才更新，這段時間用富果補上最近一個交易日（2026-11-07 加）
export const fugleUsable = (q, lastDate) => !!q?.date && (q.date === taipeiToday() || (!!lastDate && q.date > lastDate));

// 那天收盤了沒：富果標了收盤，或日期已經不是今天
export const fugleClosed = (q) => q.closed || q.date < taipeiToday();

// 收盤後的整根日 K（開高低收都有才算），給 K 線補上 market-data 還沒更新的那天
export function fugleBar(q) {
  const bar = { time: q.date, open: q.open, high: q.high, low: q.low, close: q.price };
  return [bar.open, bar.high, bar.low, bar.close].every(Number.isFinite) ? bar : null;
}

const hhmm = (t) => (t ? new Intl.DateTimeFormat("zh-TW", { timeZone: "Asia/Taipei", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(t) : "");
const md = (ymd) => ymd.slice(5).replace("-", "/");
export const quoteTime = (q) => (q.date !== taipeiToday() ? `${md(q.date)} 收盤`
  : q.closed ? `今天收盤 ${hhmm(q.time)}` : `今天 ${hhmm(q.time)}`);

// 設定欄（「設定 → 資料連線」）：輸入、更換、清除金鑰（畫面只顯示末四碼）。改了之後發出 refresh-request，外框會重讀資料。
// 元件建一次、之後只改文字：焦點留在框裡，儲存結果（role="status"）讀得到
export function fugleSettings() {
  const state = el("p", { class: "set-desc", id: "set-fugle-state" });
  const input = el("input", { type: "password", id: "fugle-key", autocomplete: "off", spellcheck: "false", placeholder: "貼上富果 API 金鑰",
    "aria-label": "富果 API 金鑰", "aria-describedby": "set-fugle-state set-fugle-desc" });
  const save = el("button", { class: "btn", type: "button" });
  const clear = el("button", { class: "btn", type: "button" }, "清除");
  const msg = el("p", { class: "set-desc", role: "status" });
  const draw = () => {
    const key = getKey();
    state.textContent = `富果金鑰：${key ? `已設定（…${key.slice(-4)}）` : "未設定"}`;
    save.textContent = key ? "更換" : "儲存";
    clear.hidden = !key;
  };
  const changed = (message) => {
    msg.textContent = message;
    input.value = "";
    clearFugle();
    draw();
    document.dispatchEvent(new Event("refresh-request"));
  };
  save.addEventListener("click", () => {
    const v = input.value.trim();
    if (!v) {
      msg.textContent = "請先貼上金鑰";
      input.focus();
      return;
    }
    changed(setKey(v) ? "已儲存在這台裝置" : "這個瀏覽器不能儲存（可能是無痕模式）");
  });
  clear.addEventListener("click", () => {
    setKey(null);
    input.focus(); // 清除鈕等一下會收掉，焦點不能跟著不見
    changed("已清除");
  });
  draw();
  const form = el("form", { class: "row", autocomplete: "off" }, input, save, clear); // 密碼框要包在 form 裡
  form.addEventListener("submit", (e) => {
    e.preventDefault(); // 按 Enter 等於按儲存；不能真的送出表單
    save.click();
  });
  const box = el("div", { class: "fugle-form" }, state,
    el("p", { class: "set-desc", id: "set-fugle-desc" }, "盤中價用富果行情 API 在你的瀏覽器查。金鑰只存在這台裝置的瀏覽器，只送到富果；清除瀏覽器資料就會不見。"),
    form, msg);
  box.redraw = () => { // 打開設定時：狀態照現在存的重寫，上次的訊息與打到一半的字收掉
    msg.textContent = "";
    input.value = "";
    draw();
  };
  return box;
}
