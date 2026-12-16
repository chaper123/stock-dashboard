// 讀帳本與儀表板的分頁：Apps Script 的 read 動作（docs/PRIVACY.md 2.2，格式見 docs/LEDGER_WRITE.md「唯讀 read 動作」）。
// 請求 { key, action: "read", tabs }，回應 { ok, version, at, tabs: { 代號: CSV 文字 }, missing? }。
// 跟寫入同一組網址與密鑰，密鑰只放 POST 內文；text/plain 是簡單請求，不會有 CORS 預檢。讀到的內容只放記憶體。
// 密鑰錯的次數在 Apps Script 端和記帳共用（錯 10 次暫停 10 分鐘），所以：每組網址＋密鑰的第一個請求單獨先送，
// 回「密鑰不對」就停止讀取，直到重新儲存設定或測試連線成功，不會一頁好幾個請求把記帳也鎖住。
import { writeConfig, readBlock, blockReads } from "./ledger_write.js";

export const LEDGER_TABS = ["ledger:0", "ledger:1", "ledger:2", "ledger:10", "ledger:11"]; // 帳本 5 個分頁一次讀完
const TIMEOUT_MS = 20000;
const FAIL_HOLD_MS = 30000; // 讀失敗後這段時間內不再送，各區塊直接退回發布的 CSV
const FOREVER_MS = 3650 * 86400000;
const OLD = "Apps Script 還是舊版，沒有讀取功能";

export class ReadError extends Error {}

const memo = new Map();   // 分頁組 → { p, failedAt }
const probed = new Set(); // 已經送過第一個請求的 網址＋密鑰（只在記憶體）
let probe = null;

export function clearReads(prefix = "") {
  for (const k of [...memo.keys()]) if (k.startsWith(prefix)) memo.delete(k);
}

// 回傳這個分頁的 CSV 文字；沒設定帳本連線回傳 null；讀不到丟 ReadError
export async function readTab(code) {
  const cfg = writeConfig();
  if (!cfg) return null;
  const tabs = code.startsWith("ledger:") ? LEDGER_TABS : [code];
  const k = tabs.join();
  let e = memo.get(k);
  if (!e || (e.failedAt && Date.now() - e.failedAt > FAIL_HOLD_MS)) {
    e = { p: gated(cfg, tabs), failedAt: 0 };
    memo.set(k, e);
    const mine = e;
    e.p.catch(() => { mine.failedAt = Date.now(); });
  }
  const out = await e.p;
  const text = out.tabs?.[code];
  if (typeof text !== "string") throw new ReadError(`Apps Script 沒有回傳這個分頁（${code}）`);
  return text;
}

async function gated(cfg, tabs) {
  const sig = `${cfg.url}\n${cfg.key}`;
  while (probe && !probed.has(sig)) await probe;
  const blocked = readBlock();
  if (blocked) throw new ReadError(blocked);
  if (probed.has(sig)) return post(cfg, tabs);
  let release;
  probe = new Promise((r) => { release = r; });
  try {
    return await post(cfg, tabs);
  } finally {
    probed.add(sig);
    probe = null;
    release();
  }
}

async function post(cfg, tabs) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  let out;
  try {
    let res;
    try {
      res = await fetch(cfg.url, {
        method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({ key: cfg.key, action: "read", tabs }),
        cache: "no-store", credentials: "omit", redirect: "follow", signal: ctl.signal,
      });
    } catch (e) {
      throw new ReadError(e.name === "AbortError" ? "等太久沒有回應" : "連不上 Apps Script");
    }
    if (!res.ok) throw new ReadError(`Apps Script 回應 HTTP ${res.status}`);
    try {
      out = await res.json();
    } catch {
      throw new ReadError("Apps Script 回的不是 JSON");
    }
  } finally {
    clearTimeout(timer);
  }
  if (!out || !out.ok) {
    let msg = String(out?.error || "讀取失敗");
    if (/^密鑰不對/.test(msg)) blockReads("密鑰不對，到設定更換", FOREVER_MS);
    else if (/密鑰錯太多次/.test(msg)) blockReads(msg, 600000);
    else if (/不支援的動作/.test(msg)) {
      msg = OLD;
      blockReads(OLD, 3600000);
    }
    throw new ReadError(msg);
  }
  return out;
}
