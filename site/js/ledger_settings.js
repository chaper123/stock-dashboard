// 設定欄（「設定 → 資料連線」）：帳本連線（讀取與記帳）＝Apps Script 網址＋密鑰（只存在這台裝置的瀏覽器，畫面只顯示密鑰末四碼）。
// 以前在記帳頁最上面（record.js 的 connectionCard），第 6 段搬到這裡，寫法比照富果（fugle.js）與 GitHub token（private.js）：
// 元件建一次、之後只改文字；密碼框一定要包在 form 裡（不包的話 Chrome 的主控台訊息會抓住整頁）。改了之後發出 refresh-request，外框會重讀資料。
// 跟富果欄不同的兩點：
//  1. 「產生密鑰」之後使用者要切去 Apps Script 貼上，再回來按儲存：已產生、還沒儲存的密鑰只留在記憶體，打開設定時的 redraw() 不清掉它。
//  2. 儲存時才讀 writeConfig()（元件常駐，不能在建立時抓一次）。
import { el, twd } from "./fmt.js";
import { notice, loading } from "./ui.js";
import { writeConfig, validUrl, saveConfig, clearConfig, newSecret, callLedger, MIN_SECRET,
  sessionOnly, isReadOnly, setReadOnly, unblockReads } from "./ledger_write.js";

const DOC = "https://github.com/chaper123/stock-dashboard/blob/main/docs/LEDGER_WRITE.md";

export function ledgerSettings() {
  const state = el("p", { class: "set-desc", id: "set-ledger-state" });
  const urlIn = el("input", { type: "url", id: "ledger-url", inputmode: "url", autocomplete: "off", spellcheck: "false",
    placeholder: "https://script.google.com/macros/s/…/exec", "aria-label": "Apps Script 網頁應用程式網址", "aria-describedby": "set-ledger-state set-ledger-desc" });
  const keyIn = el("input", { type: "password", id: "ledger-key", autocomplete: "off", spellcheck: "false",
    placeholder: `寫入密鑰（至少 ${MIN_SECRET} 個字元）`, "aria-label": "寫入密鑰", "aria-describedby": "set-ledger-state set-ledger-desc" });
  const msg = el("div", { class: "set-desc", role: "status" });
  const gen = el("button", { class: "btn", type: "button" }, "產生密鑰");
  const save = el("button", { class: "btn", type: "submit" }); // form 裡唯一的送出鈕：兩個文字框的表單沒有送出鈕時，按 Enter 不會送出
  const test = el("button", { class: "btn", type: "button" }, "測試連線");
  const clear = el("button", { class: "btn", type: "button" }, "清除");
  const only = el("input", { type: "checkbox", id: "ledger-session" });
  only.checked = sessionOnly();
  let generated = ""; // 已產生、還沒儲存的密鑰（只在記憶體）

  const draw = () => {
    const cfg = writeConfig();
    const tags = cfg ? [`密鑰 …${cfg.key.slice(-4)}`, isReadOnly() && "唯讀", sessionOnly() && "只在這個分頁"].filter(Boolean) : [];
    state.textContent = `帳本連線（讀取與記帳）：${cfg ? `已設定（${tags.join("・")}）` : "未設定"}`;
    save.textContent = cfg ? "更換並測試" : "儲存並測試";
    test.hidden = clear.hidden = !cfg;
  };
  const showKey = () => {
    keyIn.type = generated ? "text" : "password";
    keyIn.value = generated;
  };
  const ping = async () => {
    const out = await callLedger("ping");
    setReadOnly(!!out.readOnly);
    unblockReads(); // 連得上了（換了密鑰、部署了新版）：讀取再試一次
    draw();
    return notice("info", `✓ 連線成功：「${out.ledger}」，本月定投 ${twd(out.monthly)}${out.nextMonthly !== out.monthly ? `、下個月起 ${twd(out.nextMonthly)}` : ""}`,
      out.readOnly && el("div", { class: "small" }, "這把是唯讀密鑰：看得到帳本，不能記帳、沖銷或對帳。"),
      out.version && out.version < "2026-12-C" && el("div", { class: "small" }, "這個 Apps Script 還沒有讀取功能（2026-12-C 起才有）：可以記帳，看帳本暫時仍讀公開發布的版本。"),
      out.version ? "" : el("div", { class: "small" }, "這個 Apps Script 是舊版（第 B 批之前）：可以記帳，但沒有沖銷與對帳，回應遺失後的確認只保留 6 小時。更新方法見設定說明。"));
  };
  const changed = () => {
    draw();
    document.dispatchEvent(new Event("refresh-request"));
  };

  gen.addEventListener("click", () => {
    generated = newSecret();
    showKey();
    keyIn.select();
    msg.replaceChildren(notice("info", "已產生一組密鑰：複製它，貼到 Apps Script「專案設定 → 指令碼屬性」的 WRITE_KEY，再貼上網址按「儲存並測試」。"));
  });
  const doSave = async () => {
    const cfg = writeConfig();
    const url = urlIn.value.trim() || cfg?.url || "";
    const key = keyIn.value.trim() || cfg?.key || "";
    if (!validUrl(url)) return msg.replaceChildren(notice("warn", "網址要是 Apps Script 部署後的「網頁應用程式」網址：https://script.google.com/macros/s/…/exec"));
    if (key.length < MIN_SECRET) return msg.replaceChildren(notice("warn", `密鑰至少 ${MIN_SECRET} 個字元（可以按「產生密鑰」）`));
    if (!saveConfig(url, key, only.checked)) return msg.replaceChildren(notice("warn", "這個瀏覽器不能儲存（可能是無痕模式）"));
    urlIn.value = "";
    generated = "";
    showKey();
    draw();
    msg.replaceChildren(loading("測試連線中…"));
    try {
      msg.replaceChildren(await ping());
    } catch (e) {
      msg.replaceChildren(notice("err", `已儲存，但測試失敗：${e.message}`));
    }
    changed();
  };
  test.addEventListener("click", async () => {
    msg.replaceChildren(loading("測試連線中…"));
    try {
      msg.replaceChildren(await ping());
    } catch (e) {
      msg.replaceChildren(notice("err", e.message));
    }
  });
  clear.addEventListener("click", () => {
    clearConfig();
    generated = "";
    urlIn.value = "";
    showKey();
    urlIn.focus(); // 清除鈕等一下會收掉，焦點不能跟著不見
    msg.replaceChildren(notice("info", "已清除這台裝置的帳本連線"));
    changed();
  });

  draw();
  // novalidate：網址框是 type=url，不關掉的話瀏覽器內建驗證會先攔下送出，使用者看不到下面自己寫的說明（doSave 裡的 validUrl）
  const form = el("form", { class: "ledger-form", autocomplete: "off", novalidate: true },
    el("div", { class: "row" }, urlIn),
    el("div", { class: "row" }, keyIn, gen),
    el("label", { class: "set-check", for: "ledger-session" }, only, el("span", {}, "只在這個分頁記住（用別人的電腦時勾；關掉分頁就忘掉）")),
    el("div", { class: "row" }, save, test, clear)); // 密碼框要包在 form 裡
  form.addEventListener("submit", (e) => {
    e.preventDefault(); // 按 Enter、按「儲存並測試」都走這裡；不能真的送出表單
    doSave();
  });
  const box = el("div", { class: "fugle-form" }, state,
    el("p", { class: "set-desc", id: "set-ledger-desc" },
      "看帳本與記帳都走你自己部署、綁在帳本上的 Google Apps Script。網址與密鑰只存在這台裝置的瀏覽器，只送到 script.google.com；每台裝置要各自設定，清除瀏覽器資料就會不見。設定步驟：",
      el("a", { href: DOC, target: "_blank", rel: "noopener noreferrer" }, "帳本連線設定說明 ↗"), "。"),
    form, msg);
  box.redraw = () => { // 打開設定時：狀態照現在存的重寫，上次的訊息與打到一半的字收掉（已產生、還沒儲存的密鑰與它的說明留著）
    if (!generated) {
      msg.replaceChildren();
      urlIn.value = "";
    }
    showKey();
    only.checked = sessionOnly();
    draw();
  };
  return box;
}
