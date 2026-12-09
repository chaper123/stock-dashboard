// 第 3 段起各頁共用的新版元件（docs/DESIGN.md 第 4、7 節）：摘要膠囊列、每檔摘要卡、口徑收合、可排序表、組成細條、
// 有骨架與重試的區塊。第 4～6 段的頁面直接沿用。文字一律經 el() 以文字節點放進畫面，不解析 HTML。
import { el, isNum } from "../fmt.js";
import { DataError } from "../data.js";
import { errorBox } from "../ui.js";
import { playOnVisible, discardNumbers, dispose, retireLife, lifetime } from "../motion.js";

// ── 分類色：顏色跟著標的走，不跟排名；其他標的用灰。只用在 ≥10px 的圖形，不用在文字 ──
export const CAT = ["009816", "00981A", "VOO", "GOOGL"];
export const catVar = (code) => (CAT.includes(code) ? `var(--c-${code})` : "var(--c-other)");
export const sw = (code) => el("i", { class: "sw", style: { background: catVar(code) }, "aria-hidden": "true" });
export const byCat = (a, b) => (CAT.includes(a.code) ? CAT.indexOf(a.code) : 99) - (CAT.includes(b.code) ? CAT.indexOf(b.code) : 99) || (b.mvTwd || 0) - (a.mvTwd || 0);

// ── 卡片標題列、「看全部○○ →」連結、狀態膠囊（圖示＋文字，CSS 的 .stat.s-<kind>） ──
export const head = (title, ...right) => el("div", { class: "k-head" }, el("h2", {}, title), ...right);
export const more = (href, label) => el("a", { class: "more-link", href }, label, el("span", { "aria-hidden": "true" }, " →"));
export const stat = (kind, label, attrs = {}) => el(attrs.href ? "a" : "span", { class: `stat s-${kind}`, ...attrs }, label);

// ── 摘要膠囊列：每顆「圖示＋文字」，不單靠顏色。items：[{ kind, text, href }]，kind 對到 .stat.s-<kind> ──
export function pillRow(items, label) {
  return el("ul", { class: "lead-list pill-row", "aria-label": label },
    items.filter(Boolean).map((it) => el("li", {},
      it.href ? el("a", { class: `stat s-${it.kind}`, href: it.href }, it.text) : el("span", { class: `stat s-${it.kind}` }, it.text))));
}

// ── 一排可橫捲的膠囊（跳轉列、持股篩選）：右邊還有東西時右緣淡出；reveal(按鈕) 只捲這一排，不捲整頁。
// 捲動的是外面這層，不是 .seg 本身（segmented 的滑動底色用相對位置量，自己捲會偏） ──
export function scrollRow(node, { signal, cls = "" } = {}) {
  const inner = el("div", { class: "hs-in" }, node);
  const box = el("div", { class: `hscroll ${cls}`.trim() }, inner);
  const check = () => box.classList.toggle("more-right", inner.scrollWidth - inner.clientWidth - inner.scrollLeft > 1);
  inner.addEventListener("scroll", check, { passive: true });
  // 鍵盤 Tab 到的膠囊捲進來（含淡出的右緣）。滑鼠、觸控不做：按下去的瞬間捲動會讓點擊落空
  inner.addEventListener("focusin", (e) => e.target.matches(":focus-visible") && box.reveal(e.target));
  const life = lifetime(signal);
  box._dispose = () => retireLife(life);
  if ("ResizeObserver" in window && !life.signal.aborted) {
    const ro = new ResizeObserver(check);
    ro.observe(inner);
    ro.observe(node);
    life.signal.addEventListener("abort", () => ro.disconnect(), { once: true });
  }
  box.reveal = (child) => {
    if (!child) return;
    const a = child.getBoundingClientRect(), b = inner.getBoundingClientRect();
    if (a.left < b.left) inner.scrollLeft += a.left - b.left - 8;
    else if (a.right > b.right - 40) inner.scrollLeft += a.right - b.right + 40; // 40px 是淡出的寬度
    check();
  };
  return box;
}

// ── 口徑收合：預設收起，標題寫清楚裡面是什麼；手機的標題列 ≥44px（v2.css） ──
export const fold = (title, children, { open = false, cls = "" } = {}) =>
  el("details", { class: `calc-fold ${cls}`.trim(), open }, el("summary", {}, title), el("div", { class: "fold-in" }, children));

// ── 標籤與數值：dl／dt／dd 語意。rows：[標籤, 數值（字串或節點）, 說明（可省）, 數值的 class（可省）] ──
export function dlist(rows, cls = "") {
  return el("dl", { class: `dlist ${cls}`.trim() }, rows.filter(Boolean).map(([k, v, sub, vcls]) => el("div", { class: "dl-row" },
    el("dt", {}, k),
    el("dd", { class: `val ${vcls || ""}`.trim() }, v),
    sub && el("dd", { class: "sub" }, sub))));
}

// 手機上說明預設收起，只留標籤與數字；一顆按鈕展開全部（桌面一律攤開，按鈕不顯示）。文字都在 DOM 裡，開不開文字都一樣
let explainSeq = 0;
export function explainToggle(scope, what = "各項說明") {
  const id = scope.id || (scope.id = `expl-${++explainSeq}`);
  scope.classList.add("expl");
  const btn = el("button", {
    type: "button", class: "expl-btn", "aria-expanded": "false", "aria-controls": id,
    onclick: () => {
      const on = scope.classList.toggle("expl-on");
      btn.setAttribute("aria-expanded", String(on));
      btn.textContent = on ? `收起${what}` : `看${what}`;
    },
  }, `看${what}`);
  return btn;
}

// ── 會橫捲的表：容器要能用鍵盤捲，讀屏軟體要知道這是什麼 ──
export function tableRegion(table, label, cls = "") {
  return el("div", { class: `table-wrap ${cls}`.trim(), role: "region", tabindex: "0", "aria-label": `${label}，可左右捲動` }, table);
}

// ── 可排序表：欄位標題是 <button>，只有目前排序的那一欄有 <th aria-sort>；再點一次反向，空值一律排最後，pinned 列固定在最上面。
// cols：[{ key, label, left, dir（第一次點時的方向，1 由小到大、−1 由大到小）, get(row), cell(row) }]
// get(row) 只能回傳 number、字串或 null：要拿原始值，不能拿排版過的文字（「1,000」會排在「9」前面）。同一欄不要混數字和字串。
// 手機的標題按鈕 ≥44px（v2.css）；排序後焦點留在同一顆按鈕，讀屏軟體念出排序方式 ──
const LOCAL = ["localhost", "127.0.0.1"].includes(location.hostname); // 開發時才提醒
const isEmpty = (v) => v == null || Number.isNaN(v);
export function sortTable({ label, cols, rows, pinned = [], sort, sorter, onSort }) {
  let cur = { ...sort };
  const thead = el("thead"), tbody = el("tbody");
  const byDefault = (list, get, dir) => {
    if (LOCAL) {
      const kinds = new Set(list.map(get).filter((v) => !isEmpty(v)).map((v) => typeof v));
      if (kinds.size > 1) console.warn(`可排序表「${label}」的同一欄混了 ${[...kinds].join("、")}，排出來的順序不可靠`);
    }
    return [...list].sort((a, b) => {
      const x = get(a), y = get(b);
      if (isEmpty(x) || isEmpty(y)) return isEmpty(x) && isEmpty(y) ? 0 : isEmpty(x) ? 1 : -1;
      return typeof x === "string" ? x.localeCompare(String(y), "zh-Hant", { numeric: true }) * dir : (x - y) * dir;
    });
  };
  const order = sorter || byDefault;
  const said = el("p", { class: "sr-only", role: "status" });
  const draw = (focusKey) => {
    const col = cols.find((x) => x.key === cur.key);
    thead.replaceChildren(el("tr", {}, cols.map((x) => {
      const on = x.key === cur.key;
      return el("th", { scope: "col", class: x.left ? "" : "r", "aria-sort": on ? (cur.dir > 0 ? "ascending" : "descending") : null },
        el("button", {
          type: "button", class: "sort-btn", "data-key": x.key,
          onclick: () => {
            cur = on ? { key: x.key, dir: -cur.dir } : { key: x.key, dir: x.dir ?? 1 };
            onSort?.({ ...cur });
            draw(x.key);
          },
        }, x.label, el("span", { class: "sort-ind", "aria-hidden": "true" }, on ? (cur.dir > 0 ? " ▲" : " ▼") : "")));
    })));
    const tr = (r) => el("tr", {}, cols.map((x) => el("td", { class: x.left ? "" : "r" }, x.cell(r))));
    tbody.replaceChildren(...pinned.map(tr), ...order(rows, col.get, cur.dir).map(tr));
    said.textContent = `依「${col.label}」由${cur.dir > 0 ? "小到大" : "大到小"}排序`;
    if (focusKey) thead.querySelector(`button[data-key="${focusKey}"]`)?.focus();
  };
  draw();
  const table = el("table", { class: "nowrap" }, el("caption", { class: "sr-only" }, `${label}；點欄位標題排序`), thead, tbody);
  const region = tableRegion(table, label, "sortable");
  region.append(said);
  return region;
}

// ── 每檔摘要卡（持倉頁、分析頁的持股體檢共用）：抬頭＋幾個重點數字（dl），其餘收在「更多」。
// facts／more：[標籤, 數值, 說明, 數值 class]；lead：右上角的主要數字（損益等） ──
// rank：標題前的名次（「1.」）；note：facts 下面的一段說明；moreOpen：「更多」預設展開（桌面寬度用）
export function stockCard({ code, name, lead, facts, more, moreLabel = "更多", marker = true, level = 3, rank, note, moreOpen = false }) {
  return el("article", { class: "scard" },
    el("header", { class: "sc-head" },
      el("span", { class: "who" }, marker && sw(code),
        el(`h${level}`, { class: "sc-title" }, rank != null && el("span", { class: "rank" }, `${rank}.`), el("b", {}, code), name && el("small", {}, name))),
      lead && el("div", { class: "sc-lead" }, lead)),
    dlist(facts, "sc-facts"),
    note,
    more?.length > 0 && el("details", { class: "sc-more", open: moreOpen }, el("summary", {}, moreLabel), dlist(more, "sc-facts")));
}

// 手機（<768px）預設收合、桌面預設展開的區塊用這個決定 open（建的時候量一次，不隨視窗改變）
export const openOnWide = () => !window.matchMedia("(max-width: 767px)").matches;

// ── 組成細條：寬度＝占比；role="img"＋文字摘要，另附「看數字」表。items：[{ code, name, pct, text }] ──
export function compbarEl(items) {
  const bar = el("div", { class: "compbar", role: "img", "aria-label": `持倉組成：${items.map((p) => `${p.code} ${isNum(p.pct) ? p.pct.toFixed(1) : "—"}%`).join("、")}` },
    items.filter((p) => p.pct > 0).map((p) => el("span", { style: { width: `${p.pct}%`, background: catVar(p.code) }, title: `${p.code} ${p.pct.toFixed(1)}%` })));
  playOnVisible(bar);
  return bar;
}
export function compTable(items, { head = ["標的", "占比"], col2 } = {}) {
  const table = el("table", {},
    el("caption", { class: "sr-only" }, "組成的數字"),
    el("thead", {}, el("tr", {}, head.map((h, i) => el("th", { scope: "col", class: i ? "r" : "" }, h)))),
    el("tbody", {}, items.map((p) => el("tr", {},
      el("th", { scope: "row" }, sw(p.code), `${p.code} ${p.name || ""}`.trim()),
      col2 && el("td", { class: "r" }, col2(p)),
      el("td", { class: "r" }, isNum(p.pct) ? `${p.pct.toFixed(1)}%` : "—")))));
  return el("details", { class: "ch-table" }, el("summary", {}, "看數字"), tableRegion(table, "組成的數字", "short"));
}

// ── 有骨架與重試的區塊：先放骨架，完成換內容；失敗只影響這一塊（錯誤框的重試要讀得出是哪一塊）。
// signal：頁面收尾的 AbortController.signal；離開之後才回來的結果丟掉（也把它寫進去的數字記憶收回） ──
export const skeleton = (lines, label, cls = "") => el("div", { class: `skel ${cls}`.trim(), role: "status", "aria-label": label },
  el("i"), el("i", { class: "big" }), Array.from({ length: lines }, (_, k) => el("i", { class: k % 2 ? "short" : "" })),
  el("span", { class: "skel-label" }, label));

export function retryBox(e, retry, what) {
  const box = errorBox(e, retry);
  box.querySelector("button")?.setAttribute("aria-label", `重試：${what}`);
  return box;
}

// 被換掉的內容：裡面自己有監看或生命週期的元件要收掉（元件的 _dispose；例如切換鈕的尺寸監看、加碼試算的計時器）
const retire = (node) => {
  for (const n of [node, ...(node.querySelectorAll?.("*") ?? [])]) n._dispose?.();
};

// hideWhenEmpty：build() 沒有東西可放時整塊收掉（不然格線上會多一個空位）；onShow(有沒有內容) 讓頁面跟著收跳轉鈕
export function section(parent, build, { lines = 4, label = "讀取中…", cls = "", signal, hideWhenEmpty = false, onShow } = {}) {
  const box = el("div", { class: `slot sec ${cls}`.trim() });
  parent.append(box);
  let seq = 0;
  const what = label.replace(/^(讀取|計算)\s*/, "").replace(/…$/, "");
  const run = async () => {
    const token = ++seq;
    box.removeAttribute("aria-busy");
    retire(box);
    box.hidden = hideWhenEmpty; // 要不要出現還不知道時先不占位
    box.replaceChildren(skeleton(lines, label));
    try {
      const made = [await build()].flat().filter(Boolean);
      if (token !== seq || signal?.aborted) {
        for (const n of made) {
          discardNumbers(n);
          retire(n);
        }
        return;
      }
      box.replaceChildren(...made);
      box.hidden = hideWhenEmpty && !made.length;
      onShow?.(!box.hidden);
    } catch (e) {
      if (token !== seq || signal?.aborted) return;
      box.hidden = false; // 讀不到要看得到，不能跟「沒有東西」一樣收掉
      onShow?.(true);
      if (!(e instanceof DataError)) console.error(e);
      box.replaceChildren(retryBox(e, run, what));
    } finally {
      if (token === seq && !signal?.aborted) {
        document.dispatchEvent(new Event("data-settled")); // 外框（shell.js）聽這個更新資料狀態橫幅
      }
    }
  };
  run();
  box.cleanup = () => {
    seq++;
    retire(box);
    dispose(box);
  };
  return box;
}

// 一頁的收尾：abort、收掉還在等進場／還在滾的數字、結束各區塊的讀取
export function endPage(view, boxes) {
  retireLife(view);
  for (const b of boxes) b.cleanup?.();
}
