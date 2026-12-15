// 持倉（第 3 段換成新版面）：合計（持倉市值大數字、未實現／已實現／含匯差）→ 組成 → 每檔一張摘要卡 → 已實現（每筆賣出一張卡）→ 交易紀錄。
// 只放帳本與券商確認的數字（共用帳本「持倉」「交易」分頁），沒有排名、沒有任何非帳本的資料。
// 手機沒有橫向捲動：已實現與交易紀錄都是一筆一張卡，不用表格；「怎麼算」的口徑收在摺疊裡，但「實際台幣成本尚缺」的提示留在外面。
import { loadTrades, loadHoldings } from "../data.js";
import { loadPortfolio, loadRealized, FX_KIND_LABEL } from "../portfolio.js";
import { el, twd, usd, price, pct, shares, shortDate, signed, tone, slashDates, dateVs, taipeiToday, amt } from "../fmt.js";
import { pageHeader, notice } from "../ui.js";
import { MARKET_LABEL, NAMES } from "../config.js";
import { loadStatus, marketItem, statusLine, twLagLine } from "../status.js";
import { beginPage, number } from "../motion.js";
import { fold, stockCard, section, endPage, compbarEl, compTable, byCat, sw } from "./v2_parts.js";

const money = (market, v) => (market === "us" ? usd(v) : twd(v));
const dp = (market) => (market === "us" ? 2 : 0); // 金額顯示的小數位（上色用）
const delta = (key, v, opts) => number(key, [v], ([x]) => signed(x, twd), { ...opts, className: tone(v, 0) });
// 金額與百分比：金額跳數字、百分比跟著，整格的文字跟舊版「金額（百分比）」一樣
const stacked = (key, v, p) => [delta(key, v), el("span", { class: "pct" }, number(`${key}.pct`, [p], ([y]) => `（${pct(y)}）`, { className: tone(p, 1) }))];

export function render(root, ctx = {}) {
  beginPage({ first: ctx.first, reload: ctx.reload });
  const view = new AbortController(), boxes = [], opts = { signal: view.signal };
  root.append(pageHeader("持倉", "股數與成本來自共用帳本「持倉」分頁（券商確認）。"));
  const grid = el("div", { class: "pg" });
  root.append(grid);
  const add = (cls, build, label, lines) => boxes.push(section(grid, build, { ...opts, cls, label, lines }));
  add("c8", totalCard, "讀取合計…", 6);
  add("c4", compCard, "讀取持倉組成…", 5);
  add("c12", marketCards, "讀取每檔持倉…", 8);
  add("c12", realizedCard, "讀取已實現損益…", 5);
  add("c12", tradesCard, "讀取交易紀錄…", 6);
  return () => endPage(view, boxes);
}

// 兩個「成本」不同的說明（Duet 檢查 U11）：持倉頁的持股成本只算還持有的，走勢圖的累計淨投入把賣出拿回的錢也扣掉
const COST_VS_NET = "持股成本是目前還持有的股票的成本（賣掉的部分已經扣掉）；總覽與資產頁走勢圖的「累計淨投入」是累計買進減掉賣出拿回的錢，兩個數字的差約等於已實現損益。";
// ── 合計（台幣）：持倉市值是大數字，下面三格是損益 ──
async function totalCard() {
  const [pf, S, rz] = await Promise.all([loadPortfolio(), loadStatus(), loadRealized().catch((e) => e)]);
  const t = pf.totals, w = t.withFx;
  const hasUs = pf.positions.some((p) => p.market === "us");
  // R14：價格與匯率不是正常時，在合計旁邊標狀態與資料時間
  const status = statusLine([marketItem(S, pf.positions, "tw", "台股"), marketItem(S, pf.positions, "us", "美股"),
    hasUs && (pf.fx ? { kind: S.fx(pf.fx.date), what: "匯率", when: shortDate(pf.fx.date) } : { kind: "fail", what: "匯率", note: "讀不到，美股沒有換算成台幣" })]);
  const fact = (k, v) => el("div", { class: "fact" }, el("span", { class: "k" }, k), v);
  const realized = rz instanceof Error ? el("span", { class: "v muted" }, "讀不到")
    : rz.errors.length ? el("span", { class: "v muted" }, "算不出來（原因見下方）")
      : !rz.rows.length ? el("span", { class: "v muted" }, "還沒有賣出過")
        : el("span", { class: "v" }, stacked("hold.realized", rz.total, rz.pct));
  const facts = el("div", { class: "hero-facts hold-facts" },
    fact([el("span", {}, "未實現損益"), el("span", {}, "（證券損益折台幣，不含匯差）")], el("span", { class: "v" }, stacked("hold.unrealized", t.pnlTwd, t.pnlPct))),
    fact([el("span", {}, "已實現損益"), el("span", {}, "（已賣出的部分，扣過手續費與稅）")], realized),
    hasUs && (w.complete
      ? fact([el("span", {}, "含匯差損益"), w.kind !== "actual" && el("span", {}, "（參考）"), el("span", {}, "（現在的台幣市值 − 當初的台幣成本）")],
        el("span", { class: "v" }, stacked("hold.fx", w.pnl, w.pnlPct), el("span", { class: "tiny fx-eff" }, " 其中匯率 ", delta("hold.fxEffect", w.fxEffect))))
      : fact("含匯差損益", el("span", { class: "v muted" }, `缺 ${w.lack.map((x) => x.code).join("、")} 的台幣成本`))));

  return el("section", { class: "card hero" },
    el("h2", { class: "sr-only" }, "合計（台幣）"),
    el("div", { class: "hero-label" }, "持倉市值（合計，台幣）"),
    el("div", { class: "hero-value", "data-check": "mv" }, number("hold.mv", [t.mvTwd], ([x]) => twd(x))),
    el("div", { class: "hero-day" }, hasUs ? "持股成本（美股用現在的匯率換算）" : "持股成本", " ", el("b", {}, twd(t.costTwd))),
    !pf.complete && notice("warn", `合計只算讀得到的部分，缺：${pf.missing.join("、")}。`),
    facts, status, twLagLine(S, pf.positions),
    pf.warnings.map((x) => notice("warn", x)),
    hasUs && fxNote(pf),
    fold("怎麼算：損益與匯差", [
      el("p", { class: "tiny" }, COST_VS_NET, "損益未扣賣出手續費與稅。",
        pf.fx ? `未實現損益的美股市值與成本都用 ${price(pf.fx.rate)}（${shortDate(pf.fx.date)} 美元兌台幣中間價）換算，所以不含匯差。` : ""),
      hasUs && fxHow(pf)]));
}

// 含匯差的口徑（R09）：分清實際台幣成本與參考匯率換算的成本；缺資料就說缺，不補造。
// 「實際台幣成本尚缺」是資料狀況，留在外面；兩種損益怎麼算的說明收在「怎麼算」
function fxNote(pf) {
  const us = pf.positions.filter((p) => p.market === "us" && !p.error);
  const ref = us.filter((p) => p.fxBasis && !p.fxBasis.error && p.fxBasis.kind !== "actual");
  const bad = us.filter((p) => p.fxBasis?.error);
  return el("div", {},
    ref.length > 0 && notice("info", el("strong", {}, "實際台幣成本尚缺"),
      `：帳本 ${ref.map((p) => `${p.code}（${p.fxBasis.refDates.map(shortDate).join("、")} 買進）`).join("、")} 沒有台幣金額與成交匯率，`
      + "含匯差先用買進當天的美元兌台幣市場中間價換算，是參考值，不是你實際換匯花的台幣（銀行或券商的匯率還有價差）。帳本補上台幣金額後會改用實際成本。"),
    bad.map((p) => notice("warn", `${p.code} 的含匯差算不出來：${p.fxBasis.error}。`)));
}
function fxHow(pf) {
  const w = pf.totals.withFx;
  return el("p", { class: "tiny" }, "兩種損益：「未實現損益」是美元損益換成台幣（成本與市值用同一個現在的匯率），不含匯差；",
    "「含匯差損益」是現在的台幣市值 − 剩餘持股當初的台幣成本，美元漲跌與匯率變化都在裡面，「其中匯率」是兩者的差。",
    "部分賣出用平均成本法：賣出照當時的平均台幣成本扣掉，剩下的持股沿用原本的平均成本。",
    w.complete && w.kind === "actual" ? `${FX_KIND_LABEL.actual}。` : "");
}

// ── 組成：細條（寬度＝占比）＋文字摘要＋「看數字」表 ──
async function compCard() {
  const pf = await loadPortfolio();
  const list = pf.positions.filter((p) => !p.error).sort(byCat);
  const total = list.reduce((a, p) => a + (Number.isFinite(p.mvTwd) ? p.mvTwd : 0), 0);
  const items = list.map((p) => ({ code: p.code, name: p.name || NAMES[p.code] || "", mvTwd: p.mvTwd, pct: total && Number.isFinite(p.mvTwd) ? (p.mvTwd / total) * 100 : null }));
  return el("section", { class: "card" },
    el("h2", {}, "持倉組成"),
    compbarEl(items),
    el("ul", { class: "comp-legend" }, items.map((p) => el("li", {}, sw(p.code), el("b", {}, p.code), ` ${p.pct == null ? "—" : p.pct.toFixed(1)}%`))),
    compTable(items, { head: ["標的", "市值（台幣）", "占比"], col2: (p) => twd(p.mvTwd) }),
    el("p", { class: "tiny" }, "占比＝各檔台幣市值 ÷ 合計。"));
}

// ── 每檔持倉：一檔一張摘要卡（手機不橫捲），按市場分兩組 ──
async function marketCards() {
  const pf = await loadPortfolio(), t = pf.totals;
  return ["tw", "us"].map((m) => {
    const list = pf.positions.filter((p) => p.market === m).sort(byCat);
    if (!list.length) return null;
    const mt = t[m];
    return el("section", { class: "card" },
      el("div", { class: "spread" }, el("h2", { style: { margin: 0 } }, MARKET_LABEL[m]),
        el("span", { class: "small" }, `市值 ${money(m, mt.mv)}・`, el("span", { class: tone(mt.pnl, dp(m)) }, `${signed(mt.pnl, (v) => money(m, v))}（${pct(mt.pnlPct)}）`))),
      el("div", { class: "scards" }, list.map(positionCard)));
  });
}

function positionCard(p) {
  const m = p.market;
  const name = p.name || NAMES[p.code] || "";
  if (p.error) return stockCard({ code: p.code, name, lead: el("span", { class: "down" }, p.error), facts: [["狀態", "讀不到"]] });
  const at = p.at ? (p.at.startsWith("今天") ? p.at : shortDate(p.at)) : "—";
  const facts = [["股數", shares(p.shares)], ["平均成本", price(p.avg)], [`現價（${at}）`, price(p.price)], ["市值", money(m, p.mv)]];
  const more = [["總成本", money(m, p.cost)],
    m === "us" && ["市值（台幣）", twd(p.mvTwd)],
    m === "us" && [p.fxBasis?.kind === "actual" ? "台幣成本（實際）" : "台幣成本（參考匯率）", p.costTwdHist != null ? twd(p.costTwdHist) : "—"],
    m === "us" && ["含匯差損益", p.pnlTwdFx != null
      ? [el("span", { class: tone(p.pnlTwdFx, 0) }, signed(p.pnlTwdFx, twd)), el("span", { class: "tiny" }, `（匯率 ${signed(p.fxEffect, twd)}）`)] : "—"],
    ["確認日", shortDate(p.confirmed)]].filter(Boolean);
  return stockCard({ code: p.code, name, facts, more, moreLabel: "成本、確認日與台幣換算",
    lead: el("span", { class: tone(p.pnl, dp(m)) }, `${signed(p.pnl, (v) => money(m, v))}（${pct(p.pnlPct)}）`),
    note: p.note && el("p", { class: "tiny" }, `價格來源：${p.note}`) });
}

// ── 已實現損益：每一筆賣出一張卡（平均成本法、台幣）。沒有賣出時整張卡只寫「還沒有賣出過。」 ──
async function realizedCard() {
  const [rz, holdings] = await Promise.all([loadRealized(), loadHoldings().catch(() => [])]);
  return realizedView(rz, holdings);
}
// 純畫面（tests/web/stage4.html 用假的賣出紀錄直接驗格式）
export function realizedView(rz, holdings) {
  if (!rz.rows.length && !rz.errors.length) return el("section", { class: "card" }, el("h2", {}, "已實現損益"), el("p", { class: "muted" }, "還沒有賣出過。"));
  const name = (r) => NAMES[r.code] || holdings.find((h) => h.market === r.market && h.code === r.code)?.name || "";
  const rec = (r) => {
    const tag = (r.est ? "（估）" : "") + (r.ref ? "（參考匯率）" : "");
    return stockCard({ code: r.code, name: name(r), level: 3,
      // 金額、百分比、日期都用全站的格式（NT$、百分比一位小數、不是今年的日期寫年份）：Duet 檢查 U10
      lead: el("span", { class: tone(r.pnl, 0) }, `${signed(r.pnl, twd)}（${r.pct == null ? "—" : pct(r.pct)}）`),
      facts: [["賣出日", slashDates(r.date)], ["股數", shares(r.shares)], ["首次買進", `${dateVs(r.since, taipeiToday())}・${r.days} 天`],
        ["成本", twd(r.cost) + tag], ["賣出拿回", twd(r.proceeds) + tag]] });
  };
  return el("section", { class: "card" }, el("h2", {}, "已實現損益"),
    rz.rows.length > 0 && el("p", {}, "合計 ", el("strong", { class: tone(rz.total, 0) }, `${signed(rz.total, twd)}（${pct(rz.pct)}）`), `，共 ${rz.rows.length} 筆賣出`),
    rz.errors.map((e) => notice("warn", `${e.code} 算不出來：${e.message}。這一檔沒有算進合計。`)),
    rz.rows.length > 0 && el("div", { class: "scards" }, rz.rows.map(rec)),
    fold("怎麼算：已實現損益", el("p", { class: "tiny" }, "已實現損益＝賣出拿回的錢（扣掉手續費與交易稅）－賣出那些股數的平均成本（含買進手續費），平均成本法跟上面的持倉成本相同。不含現金股利。",
      rz.est ? "標（估）的那段持有，帳本缺交割金額，用股數 × 成交價估算。" : "",
      rz.ref ? "標（參考匯率）的美股，帳本沒有台幣金額與成交匯率，用當天的美元兌台幣中間價換算。" : "")));
}

// ── 交易紀錄：一筆一張卡，最近 8 筆先看，較早的收合 ──
async function tradesCard() {
  const trades = (await loadTrades()).slice().sort((a, b) => b.date.localeCompare(a.date));
  const rec = (t) => stockCard({ code: t.code, name: `${MARKET_LABEL[t.market]}・${t.side}`, marker: false, level: 3, lead: slashDates(t.date),
    facts: [["股數", shares(t.shares)], ["成交價", price(t.price)], ["台幣", t.twd != null ? amt(t.twd) : "—"], ["計入資金池", t.inPool ? "是" : "否"]] });
  const list = (xs) => el("div", { class: "scards three" }, xs.map(rec));
  return el("section", { class: "card" }, el("h2", {}, "交易紀錄"),
    list(trades.slice(0, 8)),
    trades.length > 8 && el("details", { class: "more" }, el("summary", {}, `顯示較早的 ${trades.length - 8} 筆`), list(trades.slice(8))),
    el("p", { class: "tiny" }, "「計入資金池」為「否」的是基準日（10/06）以前的買入，不影響可用資金。"));
}
