// 晨報「今天的重點」卡：總覽（列前三則）與新聞頁（全列）共用一份（docs/DESIGN.md 第 7 節、10.4）。R01：晨報日期照實寫。
// 網路來的文字一律經 el() 以文字節點放進畫面，不解析 HTML。
import { newsWhen, firstSentence } from "../news.js";
import { newsKind, statusLine } from "../status.js";
import { el, shortDate, maskYuan } from "../fmt.js";
import { noAction, actionable, tally } from "../todo.js";
import { CAT, sw, head, more, stat } from "./v2_parts.js";

const flagText = (f) => (f === "block" ? "⛔ block" : `▲ ${f}`);

// v：news.js 的 loadNewsView()；S：status.js 的 loadStatus()；later：laterNsf() 的結果（晨報之後的官方發展）
// limit：列幾則；link：標題列放「看全部新聞」（總覽用）；title：當天晨報的卡片標題
// detail(eventId)：有給就在每則放「看明細」，旗標警示也寫出事件內容（新聞頁用，事件列在同一頁下面）
export function highlightsCard(v, { S, later = null, limit = Infinity, link = false, title = "今天的重點", detail = null, id = null } = {}) {
  const w = newsWhen(v);
  const kind = newsKind(S, v);
  const held = v.ctx?.held ?? new Set(CAT);
  const { by, all } = v.highlights;
  const items = all.slice(0, limit);
  const { labelled } = tally(all);
  const unmarked = (h) => labelled && !h.parts?.todo && !actionable(h);
  // 沒列出來的那幾則（總覽才有）：要做事的、沒標的各寫一句
  const rest = all.slice(items.length).filter(actionable).length;
  const restBlank = all.slice(items.length).filter(unmarked).length;
  // 全部都標了「要做什麼」而且都是不用動作：卡片第一行直接說，各則那一行收起來
  const quiet = all.length > 0 && all.every((h) => h.parts?.todo && !actionable(h)) && !(v.flagged?.length);
  const old = !!w && !w.fresh; // 還沒有今天的晨報：卡片標題寫是哪一天的，下面各行不再重複
  const codes = (list) => list.map((c) => el("span", { class: "ev-code" }, held.has(c) && sw(c), c, held.has(c) && el("small", {}, "持有")));
  const line = (name, textValue, cls = "") => el("span", { class: `ev-for ${cls}` }, el("b", {}, name), el("span", {}, maskYuan(textValue))); // 晨報寫的「N 元」是你的金額，隱藏金額時遮掉
  // 舊格式（v3）的理由混著事件 ID、Tier、查證來源，收進「查證細節」（docs/INSIGHTS.md 3.1）
  const reason = (h) => {
    if (h.parts) return h.parts.why ? line("為什麼", h.parts.why, "full") : el("span", { class: "ev-for full" }, "晨報沒有另外寫原因。");
    if (!h.why) return el("span", { class: "ev-for full" }, "晨報沒有另外寫原因。");
    return by === "routine" ? el("details", { class: "ev-meta" }, el("summary", {}, "查證細節"), el("p", { class: "tiny" }, h.why))
      : line("為什麼列入", h.why, "full");
  };
  // 收起時最多三行：標題（兩行截斷）、對你、要做什麼；要動作的那則把「▲ 要做什麼」放最前面，並預設展開
  const item = (h) => {
    const act = actionable(h), todo = h.parts?.todo;
    const after = later && later.re.test(`${h.text} ${h.why || ""}`) ? later.text : null;
    return el("li", { class: "ev-item" }, el("details", { class: "ev-d", open: act },
      el("summary", {},
        act && el("span", { class: "ev-act" }, stat("stale", todo && !noAction(todo) ? maskYuan(todo) : `建議旗標 ${h.flag}`)),
        // 三行的第一行：代號標籤＋標題一起做兩行截斷
        el("span", { class: "ev-title" },
          el("span", { class: "ev-codes" }, codes(h.codes), h.flag !== "none" && stat("stale", h.flag)),
          el("span", { class: "ev-text" }, h.text)),
        h.parts?.forYou && line("對你", h.parts.forYou, "one"),
        unmarked(h) && line("要做什麼", "晨報沒有標", "one"),
        after && line("後續", after)),
      todo && !act && line("要做什麼", todo, "full"),
      reason(h),
      detail && h.eventId && el("button", { class: "linkish ev-open", type: "button", onclick: () => detail(h.eventId) }, "看明細")));
  };
  return el("section", { class: "card hov", id },
    head(old ? `${w.name}的重點` : title, link && more("#/news", old ? "看全部新聞" : `看全部新聞（${v.events.length} 件）`)), // 舊晨報的標題較長，件數會把手機標題擠成兩行
    old && el("p", { class: "ev-old" }, `${w.at} 寫的，「今天」指 ${shortDate(v.dataDate)}，不是現在。${kind === "closed" ? "晨報只在平日產生。" : ""}`),
    quiet && el("p", { class: "ev-lead ev-quiet" }, `${old ? "" : "今天 "}${all.length} 則都不用動作`),
    rest > 0 && el("p", { class: "ev-lead" }, `另有 ${rest} 則要做事，在新聞頁`),
    restBlank > 0 && el("p", { class: "ev-lead" }, `另有 ${restBlank} 則沒標要不要動作，在新聞頁`),
    v.todayLine && el("p", { class: "ev-lead" }, v.todayLine),
    statusLine([{ kind, what: "新聞晨報", when: w ? `${w.name}，${w.at} 產生` : null,
      note: kind === "stale" ? "還沒有最新一份" : kind === "missing" ? "還沒有資料" : null }], { closed: false }),
    v.flagged?.length > 0 && el("div", { class: "flag-alert", role: "alert" }, el("strong", {}, `⚠ 有 ${v.flagged.length} 件建議旗標不是 none`),
      v.flagged.map((e) => el("div", {}, `${e.codes.join("、")} ${flagText(e.flag)}`, detail && ` ${firstSentence(e.fact, 50)}`,
        detail && e.reason && el("div", { class: "tiny" }, e.reason)))),
    items.length ? el("ol", { class: "ev-list" }, items.map(item))
      : el("div", { class: "empty" }, old ? `${w.name}沒有需要特別注意的事件。` : "今天沒有需要特別注意的事件。"),
    by === "site" && el("p", { class: "tiny" }, "晨報還沒有「重點」列，先由網站依規則挑：非 none 旗標 → 持有標的、Tier 1～2 且已查證 → 必寫事項（保留一格）。"),
    w && !old && el("p", { class: "tiny" }, `新聞晨報 ${w.at} 產生・資料日 ${w.day}`)); // 舊晨報的時間寫在上面那行
}
