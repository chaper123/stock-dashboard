// 帳本連線（讀取與記帳）：透過使用者自己部署的 Apps Script 網頁應用程式（apps_script/ledger_write.gs，設定見 docs/LEDGER_WRITE.md）。
// 這裡管連線設定與寫入；讀取在 ledger_read.js。
// 網址與密鑰只存在這台裝置的 localStorage（選了「只在這個分頁記住」就放 sessionStorage，關掉分頁就沒了），只送到 script.google.com（放在 POST 內文，不放網址）；
// 不寫 console、不進 git、不放試算表。用 text/plain 的 POST（簡單請求，不會有 CORS 預檢）；
// Apps Script 的回應會轉址到 script.googleusercontent.com，fetch 會自動跟過去。service worker 不處理 POST。
const URL_KEY = "ledger.writeUrl";
const SECRET_KEY = "ledger.writeKey";
const READONLY_KEY = "ledger.readOnly"; // 上次測試連線時 Apps Script 說這把是唯讀密鑰
const BLOCK_KEY = "ledger.readBlock";   // 讀取暫停（密鑰不對、舊版…）：{ msg, until }
const URL_RX = /^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]{20,}\/exec$/;
export const MIN_SECRET = 20;

function get(k) {
  try {
    return sessionStorage.getItem(k) || localStorage.getItem(k) || null;
  } catch {
    return null;
  }
}
function put(k, v, session = false) {
  try {
    if (v) (session ? sessionStorage : localStorage).setItem(k, v);
    else {
      sessionStorage.removeItem(k);
      localStorage.removeItem(k);
    }
    return true;
  } catch {
    return false;
  }
}

export const validUrl = (u) => URL_RX.test(u);
export function writeConfig() {
  const url = get(URL_KEY), key = get(SECRET_KEY);
  return url && key && validUrl(url) ? { url, key } : null;
}
// session＝只在這個分頁記住。先把兩邊存的都清掉，才不會網址在一邊、密鑰在另一邊
export function saveConfig(url, key, session = false) {
  for (const k of [URL_KEY, SECRET_KEY, READONLY_KEY, BLOCK_KEY]) put(k, null);
  return put(URL_KEY, url, session) && put(SECRET_KEY, key, session);
}
export function clearConfig() {
  // ledger.awaitPublish 是記帳頁「剛寫入、還沒看到的列」，內容有金額，清除連線時一起清
  for (const k of [URL_KEY, SECRET_KEY, READONLY_KEY, BLOCK_KEY, "ledger.awaitPublish"]) put(k, null);
}
export function sessionOnly() {
  try {
    return !!sessionStorage.getItem(SECRET_KEY);
  } catch {
    return false;
  }
}
export const isReadOnly = () => get(READONLY_KEY) === "1";
export const setReadOnly = (on) => put(READONLY_KEY, on ? "1" : null, sessionOnly());

export function readBlock() {
  try {
    const b = JSON.parse(get(BLOCK_KEY) || "null");
    return b && b.until > Date.now() ? String(b.msg) : null;
  } catch {
    return null;
  }
}
export const blockReads = (msg, ms) => put(BLOCK_KEY, JSON.stringify({ msg, until: Date.now() + ms }), sessionOnly());
export const unblockReads = () => put(BLOCK_KEY, null);

// 隨機字串（base64url）：寫入密鑰 32 字、請求編號 24 字
function random(n) {
  const b = crypto.getRandomValues(new Uint8Array(Math.ceil((n * 3) / 4)));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "").slice(0, n);
}
export const newSecret = () => random(32);
export const newRequestId = () => random(24);

// 送出後還沒確認結果的那一筆（成交或沖銷）：{ id, action, data, at, url }，存在這台裝置，重開記帳頁會用原編號查結果。
// 只存請求編號、動作、內容、送出時間與目標網址（換了網址就不能確認），絕不存寫入密鑰。
// Apps Script 的「寫入紀錄」分頁是永久的，所以隔多久都可以用原編號確認，不會重複寫入。
const PENDING_KEY = "ledger.pendingTrade";
// 第 B 批之前的 Apps Script 只有 6 小時快取：遇到舊版（查詢回 unsupported）時，送出超過約 5 小時就不再重送
export const PENDING_STALE_MS = 5 * 3600 * 1000;
const ID_RX = /^[A-Za-z0-9_-]{8,64}$/;
const PENDING_ACTIONS = ["addTrade", "reverse"];

export function savePending(id, data, url, at = Date.now(), action = "addTrade") {
  return put(PENDING_KEY, JSON.stringify({ id, action, data, at, url }));
}
export function loadPending() {
  const raw = get(PENDING_KEY);
  if (!raw) return null;
  try {
    const p = JSON.parse(raw);
    const action = p && p.action == null ? "addTrade" : p && p.action; // 第 B 批之前存的沒有動作，都是新增成交
    if (p && ID_RX.test(p.id) && PENDING_ACTIONS.includes(action) && p.data && typeof p.data === "object"
      && Number.isFinite(p.at) && typeof p.url === "string") {
      return { id: p.id, action, data: p.data, at: p.at, url: p.url };
    }
  } catch {
    // 格式壞了就當沒有
  }
  put(PENDING_KEY, null);
  return null;
}
export const clearPending = () => put(PENDING_KEY, null);

// outcome：結果怎麼解讀
//   "unknown"：逾時、連線中斷、回應看不懂、寫到一半出錯——可能已經寫入（或寫了一部分），要用原編號確認
//   "notSent"：這次沒處理到這筆（沒設定連線、密鑰錯、帳本忙碌），修好後可以用原編號再送
//   "check"：交易紀錄寫了，但持倉在中斷後被改過，Apps Script 不猜、標「需要對帳」
//   "rejected"：Apps Script 處理後明確拒絕（內容不對、同編號不同內容…）
export class WriteError extends Error {
  constructor(message, outcome = "rejected") {
    super(message);
    this.outcome = outcome;
  }
}

const maybe = (id) => (id ? "：不確定有沒有寫入，用同一個請求編號再送不會重複寫入" : "");

// action：ping／addTrade／setMonthly／reverse／status／reconcile。id 是請求編號：同一筆重送時 Apps Script 回傳上次結果，不會重複寫入
export async function callLedger(action, data = {}, id = null) {
  const cfg = writeConfig();
  if (!cfg) throw new WriteError("還沒設定帳本連線", "notSent");
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 30000);
  let res;
  try {
    res = await fetch(cfg.url, {
      method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ key: cfg.key, action, id, data }),
      cache: "no-store", credentials: "omit", redirect: "follow", signal: ctl.signal,
    });
  } catch (e) {
    throw new WriteError((e.name === "AbortError" ? "等了 30 秒沒有回應" : "連不上 Apps Script（檢查網址與網路）") + maybe(id), "unknown");
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok) throw new WriteError(`Apps Script 回應 HTTP ${res.status}${maybe(id)}`, "unknown");
  let out;
  try {
    out = await res.json();
  } catch {
    throw new WriteError(`Apps Script 回的不是 JSON（部署時「誰可以存取」要選「所有人」）${maybe(id)}`, "unknown");
  }
  if (!out || !out.ok) {
    const outcome = out?.retry ? "notSent" : out?.unknown ? "unknown" : out?.needsCheck ? "check" : "rejected";
    throw new WriteError(out?.error || "寫入失敗", outcome);
  }
  return out;
}

// Apps Script 是第 B 批之前的版本（沒有查詢、沖銷、對帳）
export const isOldScript = (err) => err instanceof WriteError && err.outcome === "rejected" && /不支援的動作/.test(err.message);

// 用原編號查那一筆的結果（不寫交易）：{ state: "done", result } ／ "none"（沒收到，可以送）／ "check"、"manual"（要對帳）
// ／ "unsupported"（Apps Script 還是舊版：只能用原編號重送確認）。編號放在 data 裡，舊版才不會當成同編號的另一筆內容
export async function queryLedger(p) {
  try {
    return await callLedger("status", { id: p.id, action: p.action || "addTrade", data: p.data });
  } catch (err) {
    if (isOldScript(err)) return { ok: true, state: "unsupported" };
    throw err;
  }
}
