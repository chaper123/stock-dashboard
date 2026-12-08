// 新聞整理：把新聞分頁（一件事件影響幾個標的就有幾列）合併成事件、依重要性排序、分區、挑出「今天的重點」。
// 新聞頁與總覽共用。內容一律以純文字放進頁面（呼叫端用 el()），網址只接受 http/https。
// 2026-10-30 轉型：不再看晨報買區，「相關」只看帳本持有的代號。
import { loadNews, loadHoldings, loadFearGreed, loadNsf, loadHeadlines } from "./data.js";
import { isNum, shortDate, taipeiTime, taipeiToday } from "./fmt.js";
import { dayLabel } from "./outlook.js";
import { nsfNews, nsfStatus, sortItems, timeOf } from "./headlines.js";

export const TIER_LABEL = { 1: "官方", 2: "主要媒體", 3: "第一手發言", 4: "其他" };
const NOT_CODES = new Set(["總經", "市場", "全部", "配置", ""]);
const CROWD = ["2330", "009816", "00981A"];
// 不當成事件卡的列：摘要、重點、今日一句另外顯示；情緒列放在情緒區；盤中、紀律（v3）放在總覽；
// 總經總結、展望、經理人方向（v4）放在新聞頁的總經、展望、ETF 區
const HIDE_IN_CARDS = new Set(["摘要", "重點", "今日一句", "情緒", "盤中", "紀律", "總經總結", "展望", "經理人方向"]);

// 晨報 v4 的重點列理由欄：「對你：…｜為什麼：…｜要做什麼：…」→ { forYou, why, todo }；不是這個格式（v3）回傳 null。
// 分隔是全形｜；半形 | 只有後面接著欄位名稱時才算（內文裡的 | 不切）
export function splitWhy(reason) {
  const out = {};
  const KEY = { 對你: "forYou", 為什麼: "why", 要做什麼: "todo" };
  for (const part of String(reason || "").split(/｜|\|(?=\s*(?:對你|為什麼|要做什麼)\s*[：:])/)) {
    const m = /^\s*(對你|為什麼|要做什麼)\s*[：:]\s*(.+?)\s*$/.exec(part);
    if (m) out[KEY[m[1]]] = m[2];
  }
  return out.forYou || out.todo ? out : null;
}

// 新聞頁的分區（PIVOT 第 4 節），依序；話題列一律放「市場話題」，其他事件影響持有的代號就放「持股相關」，再依類別欄
export const SECTIONS = ["持股相關", "產業與供應鏈", "總經與政策", "地緣", "市場話題"];
const SECTION_OF_CATEGORY = { 公司: "產業與供應鏈", 產業: "產業與供應鏈", 總經: "總經與政策", 政策: "總經與政策",
  地緣: "地緣", 話題: "市場話題", 社群: "市場話題" };
export const sectionOf = (e) => (e.category === "話題" ? "市場話題"
  : e.relevant.length ? "持股相關" : SECTION_OF_CATEGORY[e.category] || "產業與供應鏈");

const splitCodes = (s) => (s || "").split(/[,、，\s]+/).map((x) => x.trim()).filter(Boolean);

// 持有的代號（帳本持倉）；讀不到就當成空的
async function loadContext() {
  const h = await loadHoldings().then((v) => ({ v }), (e) => ({ e }));
  const held = new Set(h.v ? h.v.map((x) => x.code) : []);
  return { held, missing: h.e ? ["帳本持倉"] : [] };
}

function groupEvents(rows, ctx) {
  const map = new Map();
  for (const r of rows) {
    const key = r.eventId || `${r.symbol}|${r.fact}`;
    if (!map.has(key)) map.set(key, { ...r, symbols: [], related: new Set(), flags: new Set(), tiers: [] });
    const e = map.get(key);
    for (const c of splitCodes(r.symbol)) if (!e.symbols.includes(c)) e.symbols.push(c);
    for (const c of splitCodes(r.related)) e.related.add(c);
    e.flags.add(r.flag || "none");
    if (isNum(r.tier)) e.tiers.push(r.tier);
  }
  return [...map.values()].map((e) => {
    const flag = [...e.flags].find((f) => f !== "none") || "none";
    const tier = e.tiers.length ? Math.min(...e.tiers) : null;
    const codes = e.symbols.filter((c) => !NOT_CODES.has(c));
    const relevant = codes.filter((c) => ctx.held.has(c));
    const related = [...e.related].filter((c) => !e.symbols.includes(c));
    const ev = { ...e, flag, tier, codes, relevant, related, mustWrite: /必寫/.test(e.reason || "") };
    ev.score = score(ev);
    return ev;
  }).sort((a, b) => b.score - a.score || (b.eventTime || "").localeCompare(a.eventTime || ""));
}

// 重要性：非 none 旗標 ＞ 影響持有 ＞ 必寫事項 ＞ 等級 ＞ 查證狀態
function score(e) {
  let s = 0;
  if (e.flag !== "none") s += 1000;
  if (e.relevant.length) s += 100 + 5 * Math.min(e.relevant.length, 3);
  if (e.mustWrite) s += 60;
  s += { 1: 40, 2: 30, 3: 20, 4: 0 }[e.tier] ?? 0;
  s += e.verify === "已查證" ? 15 : e.verify === "僅標題" ? 0 : -10;
  return s;
}

// 一句話：取到第一個句號、第一個分號；還是太長就切在 25 字以後的第一個逗號
export function firstSentence(text, max = 70) {
  let s = (text || "").split("。")[0].trim();
  const semi = s.indexOf("；");
  if (semi >= 15) s = s.slice(0, semi);
  if (s.length <= 45) return s;
  const comma = s.indexOf("，", 25);
  if (comma > 0 && comma <= max) return s.slice(0, comma);
  return s.length <= max ? s : `${s.slice(0, max)}…`;
}

function whyPicked(e, ctx) {
  const bits = [];
  if (e.flag !== "none") bits.push(`旗標 ${e.flag}`);
  if (e.relevant.length) bits.push("持有");
  if (e.mustWrite) bits.push("必寫事項");
  if (e.tier) bits.push(`Tier ${e.tier} ${TIER_LABEL[e.tier] || ""}`.trim());
  if (e.verify) bits.push(e.verify);
  return bits.join("・");
}

// 今天的重點：晨報有「重點」列就用；沒有就依網站規則挑最多 3 則。
// items 是畫面列出來的（最多 3 則）；all 是晨報全部的重點列，判斷「有沒有事要做」要看它
export function pickHighlights(rows, events, ctx) {
  const own = rows.filter((r) => r.category === "重點");
  if (own.length) {
    const seen = new Map();
    for (const r of own) {
      const key = `${r.eventId}|${r.fact}`;
      if (!seen.has(key)) seen.set(key, { codes: [], text: r.fact, why: r.reason, parts: splitWhy(r.reason), eventId: r.eventId, flag: r.flag || "none" });
      for (const c of splitCodes(r.symbol)) if (!seen.get(key).codes.includes(c)) seen.get(key).codes.push(c);
    }
    const all = [...seen.values()];
    return { by: "routine", items: all.slice(0, 3), all };
  }
  const main = events.filter((e) => e.tier !== 4);
  const b1 = main.filter((e) => e.flag !== "none");
  const b2 = main.filter((e) => e.flag === "none" && e.relevant.length && e.tier && e.tier <= 2 && e.verify === "已查證")
    .sort((a, b) => a.tier - b.tier || b.relevant.length - a.relevant.length || (b.eventTime || "").localeCompare(a.eventTime || ""));
  const b3 = main.filter((e) => e.flag === "none" && e.mustWrite)
    .sort((a, b) => b.relevant.length - a.relevant.length || (a.market === "macro" ? -1 : 0) - (b.market === "macro" ? -1 : 0) || (a.tier ?? 9) - (b.tier ?? 9));
  const picked = [];
  const covered = new Set();
  const take = (e) => {
    if (picked.length >= 3 || picked.includes(e)) return;
    picked.push(e);
    e.relevant.forEach((c) => covered.add(c));
  };
  b1.forEach(take);
  // 留一格給必寫事項；持有的先挑涵蓋不同代號的，剩下的格子最後再補
  const reserve = b3.some((e) => !picked.includes(e)) ? 1 : 0;
  for (const e of b2) {
    if (picked.length >= 3 - reserve) break;
    if (e.relevant.some((c) => !covered.has(c))) take(e);
  }
  b3.forEach(take);
  b2.forEach(take);
  const items = picked.map((e) => ({ codes: e.codes.length ? e.codes : ["總經"], text: firstSentence(e.fact), why: whyPicked(e, ctx), eventId: e.eventId, flag: e.flag }));
  return { by: "site", items, all: items };
}

export async function loadNewsView() {
  const [news, ctx] = await Promise.all([loadNews(), loadContext()]);
  const { rows } = news;
  const events = groupEvents(rows.filter((r) => !HIDE_IN_CARDS.has(r.category)), ctx);
  return {
    ...news,
    ctx,
    events,
    highlights: pickHighlights(rows, events, ctx),
    flagged: events.filter((e) => e.flag !== "none"),
    summaryRow: rows.find((r) => r.category === "摘要"),
    crowdRows: rows.filter((r) => r.category === "情緒" && CROWD.includes(r.symbol)),
    pocket: pocketReading(rows),
    todayLine: rows.find((r) => r.category === "今日一句")?.fact || null,
    intradayRows: rows.filter((r) => r.category === "盤中"),
    disciplineRows: rows.filter((r) => r.category === "紀律"),
    macroSummary: rows.find((r) => r.category === "總經總結") || null,
    outlookRows: rows.filter((r) => r.category === "展望"),
    managerRow: rows.find((r) => r.category === "經理人方向" && r.symbol === "00981A") || null,
  };
}

// 晨報的時效（改進報告 R01）：資料日不是今天時，標題寫那一天的版本，並說明文中的「今天」指那一天。
// 週末、休市日看到最近一個交易日的晨報是正常的，只是要講清楚是哪一天、什麼時候寫的。
export function newsWhen(v, today = taipeiToday()) {
  if (!v?.dataDate) return null;
  const edition = /^午間/.test(v.summaryRow?.fact || "") ? "午間" : "晨間";
  const day = dayLabel(v.dataDate);
  const fresh = v.dataDate === today;
  return {
    fresh, edition, day, at: taipeiTime(v.generatedAt),
    name: fresh ? `今天${edition}晨報` : `${day}${edition}晨報`,
    note: fresh ? null : `這是 ${taipeiTime(v.generatedAt)} 寫的${edition}晨報：文中的「今天」「今早」「今天下午」都是指 ${day}，`
      + "不是現在。之後的發展以各區的最新資料為準。",
  };
}

// 晨報之後的官方發展（R01）：目前只看國安基金。重點提到國安基金、護盤、救市時，在那一條下面標最新狀態，
// 避免舊晨報的「今天下午將宣布」看起來像現在還沒公布。回傳 { re, text } 或 null
const NSF_RE = /國安基金|護盤|救市|國安/;
const NSF_LINE = { active: "國安基金已決定進場護盤", considering: "有進場的消息，但還沒正式決定", stopped: "國安基金已停止護盤" };
export async function laterNsf(v) {
  if (!v?.dataDate) return null;
  const [nsfR, hR] = await Promise.allSettled([loadNsf(), loadHeadlines()]);
  const now = Date.now();
  const media = hR.status === "fulfilled" ? nsfNews(sortItems(hR.value.items || [])).filter((x) => now - timeOf(x) < 72 * 3600e3) : [];
  const st = nsfStatus(nsfR.status === "fulfilled" ? nsfR.value.items || [] : null, media, taipeiToday(), now);
  if (!NSF_LINE[st.state] || !st.date || st.date < v.dataDate) return null;
  return { re: NSF_RE, text: `最新狀態（${st.by} ${shortDate(st.date)}${st.media ? "，財政部還沒公告" : ""}）：${NSF_LINE[st.state]}` };
}

// 口袋晨報的恐懼貪婪：新聞晨報寫一列（類別「情緒」、標的「口袋恐懼貪婪」），
// 事實例「口袋恐懼貪婪 26 分「恐懼」（前一交易日 28 分；資料日 10/27）」，取不到時寫「未取得（原因）」。
// 沒有這一列回傳 null；有列但沒有分數回傳 { missing }。
export function pocketReading(rows) {
  const r = rows.find((x) => x.symbol === "口袋恐懼貪婪")
    || rows.find((x) => x.category === "情緒" && /口袋/.test(x.source) && /恐懼貪婪/.test(x.fact));
  if (!r) return null;
  const num = (re) => {
    const m = re.exec(r.fact || "");
    return m ? Number(m[1]) : null;
  };
  // 只認「恐懼貪婪 N 分」（NEWS_ROUTINE 5.1 的固定字樣）；「未取得（原因）」裡的數字不能當分數
  const score = /^未取得/.test(r.fact || "") ? null : num(/恐懼貪婪\s*(\d+(?:\.\d+)?)\s*分/);
  if (score == null || score < 0 || score > 100) return { missing: r.fact || "未取得" };
  return {
    name: "口袋恐懼貪婪", score, label: /「(.+?)」/.exec(r.fact)?.[1] || null,
    previous: num(/前一交易日\s*(\d+(?:\.\d+)?)\s*分/), prevLabel: "前一交易日",
    dataDate: /資料日\s*(\d{1,2}\/\d{1,2})/.exec(r.fact)?.[1] || null, sentAt: r.eventTime,
  };
}

// 情緒一行：CNN 恐懼貪婪（market-data）、口袋恐懼貪婪與同學風向（新聞分頁）。台指 VIX 已停用
const FG_ZH = { "extreme fear": "極度恐懼", fear: "恐懼", neutral: "中性", greed: "貪婪", "extreme greed": "極度貪婪" };
function crowdShort(fact) {
  const m = /(\d+)\s*分「(.+?)」/.exec(fact || "");
  return m ? `${m[1]} ${m[2]}` : (fact || "未取得").replace(/（.*?）/g, "").replace(/^同學風向\s*/, ""); // 前綴整行只寫一次
}
// view：loadNewsView() 的結果（讀不到新聞分頁時給 null，只顯示 market-data 的兩項）
export async function sentimentParts(view) {
  const [fg] = await Promise.allSettled([loadFearGreed()]);
  const parts = [];
  parts.push(fg.status === "fulfilled"
    ? `恐懼貪婪 ${isNum(fg.value.score) ? fg.value.score.toFixed(0) : "—"}（${FG_ZH[fg.value.rating] || fg.value.rating}）`
    : "恐懼貪婪讀不到");
  if (view?.pocket && !view.pocket.missing) parts.push(`口袋恐懼貪婪 ${view.pocket.score.toFixed(0)}（${view.pocket.label || "—"}）`);
  if (view) {
    const by = new Map(view.crowdRows.map((r) => [r.symbol, r]));
    parts.push(`同學風向：${CROWD.map((c) => `${c} ${by.has(c) ? crowdShort(by.get(c).fact) : "未取得"}`).join("、")}`);
  }
  return parts;
}
