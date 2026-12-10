// Markdown → 已過濾的 DOM（報告頁的唯一入口）。marked 轉換後一律經 DOMPurify，網站不會把 Markdown 的結果直接當 HTML 放進畫面。
// 過濾設定與第 2 段之前相同，只增加：標題整體降兩級（報告裡的 h1 不跟頁面的 h1 撞）、表格容器補鍵盤與讀屏屬性。
import { el } from "./fmt.js";

let hooked = false;
function purifier() {
  const P = window.DOMPurify;
  if (!P?.sanitize) return null;
  if (!hooked) {
    // 連結一律開新分頁，且不帶來源
    P.addHook("afterSanitizeAttributes", (node) => {
      if (node.tagName === "A" && node.getAttribute("href")) {
        node.setAttribute("target", "_blank");
        node.setAttribute("rel", "noopener noreferrer");
      }
    });
    hooked = true;
  }
  return P;
}

// 報告沒有圖片；外部圖片會在打開時連到別的網站，所以連同表單元素一起擋掉
export const FORBID = ["img", "picture", "video", "audio", "source", "style", "form", "input", "button", "textarea", "select"];

// 報告裡的 style 屬性也一律拿掉：網站的 CSP 不准行內樣式，留著只會被擋並製造違規紀錄
// 報告裡的標題放在頁面 h1（頂列）、日期 h2 底下：h1→h3、h2→h4、h3→h5，更深的都停在 h6
function demoteHeadings(frag) {
  for (const h of frag.querySelectorAll("h1, h2, h3, h4, h5, h6")) {
    const to = document.createElement(`h${Math.min(6, Number(h.tagName[1]) + 2)}`);
    to.append(...h.childNodes);
    h.replaceWith(to);
  }
}

// 表格可能比螢幕寬：容器要能用鍵盤捲（tabindex）、讀屏軟體要知道這是什麼（role＋名稱）
function wrapTables(frag) {
  let n = 0;
  for (const t of frag.querySelectorAll("table")) {
    const wrap = document.createElement("div");
    wrap.className = "table-wrap";
    wrap.setAttribute("role", "region");
    wrap.setAttribute("tabindex", "0");
    wrap.setAttribute("aria-label", `報告內的表格 ${++n}，可左右捲動`);
    t.replaceWith(wrap);
    wrap.append(t);
    // 報告常在表格下一行直接寫說明（沒有空行），GFM 會把它當成只有第一格的列；搬回表格後面當段落
    const rows = [...t.querySelectorAll("tbody tr")];
    const notes = [];
    while (rows.length > 1) {
      const cells = [...rows.at(-1).cells];
      if (cells.length < 2 || cells.slice(1).some((c) => c.textContent.trim())) break;
      notes.unshift(rows.pop());
    }
    let anchor = wrap;
    for (const r of notes) {
      const p = document.createElement("p");
      p.append(...r.cells[0].childNodes);
      r.remove();
      anchor.after(p);
      anchor = p;
    }
  }
}

// 回傳已過濾的 DocumentFragment；函式庫沒載入時退回純文字
export function renderMarkdown(md) {
  const P = purifier();
  const M = window.marked;
  if (!P || !M?.parse) {
    return [el("div", { class: "notice warn" }, "Markdown／過濾函式庫沒有載入（可能離線），以純文字顯示。"), el("pre", { class: "md-plain" }, md)];
  }
  const html = M.parse(md, { gfm: true, breaks: true, async: false });
  const frag = P.sanitize(html, { USE_PROFILES: { html: true }, RETURN_DOM_FRAGMENT: true, FORBID_TAGS: FORBID, FORBID_ATTR: ["style"] });
  demoteHeadings(frag);
  wrapTables(frag);
  return frag;
}
