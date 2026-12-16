// 資產（docs/ASSETS_PAGE.md、docs/DESIGN.md 10.1）：資產走勢、累計與每日損益、報酬率對比較標的、個股表現、現金與投入、配息、報酬日曆。
// 實際紀錄，不是試算；試算在「試算」頁。數字都在瀏覽器用帳本與 market-data 算。
// 整頁共用一組期間，切換鈕在最上面的「資產走勢」主卡裡；其他卡寫出目前的期間。圖用總覽那套自畫 SVG（不載入 lightweight-charts）。
import { loadSettings, loadTrades, loadDca, loadIncome, loadCalendar } from "../data.js";
import { cashTable, nextDeposit, depositNote } from "../cash.js";
import { el, twd, int, isNum, shortDate, taipeiToday, amt, mask } from "../fmt.js";
import { pageHeader, notice } from "../ui.js";
import { NAMES } from "../config.js";
import { beginPage } from "../motion.js";
import { dlist, fold, pillRow, section, endPage, tableRegion } from "./v2_parts.js";
import { periodGroup } from "./trend.js";
import { trendCard, pnlCard, compareCard } from "./assets_charts.js";
import { stocksCard, calendarCard } from "./assets_tables.js";
import { dividendCard } from "./assets_dividends.js";

// 期間：名稱跟總覽對齊；起點的算法是 assets.js 的 periodStart。換頁回來停在原本的選擇
const periods = periodGroup([["1w", "1 週"], ["1m", "1 個月"], ["3m", "3 個月"], ["ytd", "今年"], ["1y", "1 年"], ["all", "全部"]], "all");

export function render(root, ctx = {}) {
  beginPage({ first: ctx.first, reload: ctx.reload });
  const view = new AbortController(), boxes = [], opts = { signal: view.signal };
  periods.clear();
  root.append(pageHeader("資產", "帳本裡現金的來去，以及實際的資產變化（走勢、損益）。這一頁是實際紀錄；試算（撲滿、20 年後、財富自由）在「試算」頁。"));
  const grid = el("div", { class: "pg assets-pg" });
  root.append(grid);
  const page = { periods, signal: view.signal };
  const add = (cls, build, label, lines) => boxes.push(section(grid, () => build(page), { ...opts, cls, label, lines }));
  add("c12", trendCard, "讀取資產走勢…", 8);
  add("c12", pnlCard, "計算累計損益…", 6);
  add("c6", compareCard, "計算組合報酬…", 6);
  add("c6", stocksCard, "讀取個股表現…", 5);
  add("c6", cashCard, "讀取現金與投入…", 6);
  add("c6", dividendCard, "讀取配息…", 5);
  add("c12", calendarCard, "讀取報酬日曆…", 6);
  return () => {
    endPage(view, boxes);
    periods.clear();
  };
}

// ── 現金與投入（R18）──
// 期初＋入金−買進＋賣出＋其他入帳（配息、手續費折抵）＝期末，再跟帳本的可用資金對一次。數字都來自帳本「設定」「交易紀錄」「其他入帳」，算法在 cash.js
const NOT_IN_LEDGER = "帳本沒有這一列";
const slashDate = (d) => d.replaceAll("-", "/");
const cashVal = (v, none = NOT_IN_LEDGER) => (isNum(v) ? twd(v) : el("span", { class: "muted" }, none));
const UNREADABLE = "有幾筆讀不到金額"; // 買進、賣出合計：交易紀錄有列，但金額欄讀不到
const cashText = (v, none = NOT_IN_LEDGER) => (isNum(v) ? twd(v) : none);
// 差額不到 1 元時多寫小數，免得「差 NT$0」其實不是 0
const diffText = (v) => (Math.abs(v) >= 1 ? twd(Math.abs(v)) : mask(v, `NT$${Math.abs(v).toFixed(2)}`));

// 逐筆明細（買進、賣出、其他入帳）：日期、標的、金額；讀不到金額的列照實寫。其他入帳的「標的」寫類型（配息 VOO、手續費折抵）
function legTable(rows, total, title, label = null) {
  const code = label || ((r) => `${r.code} ${NAMES[r.code] || ""}`.trim());
  const keep = { style: { whiteSpace: "nowrap" } }; // 日期與金額不換行；標的名稱可以換行，手機上才看得到金額
  return tableRegion(el("table", {},
    el("caption", { class: "sr-only" }, `${title}逐筆`),
    el("thead", {}, el("tr", {}, el("th", { scope: "col" }, "日期"), el("th", { scope: "col" }, "標的"), el("th", { scope: "col", class: "r" }, "金額"))),
    el("tbody", {}, rows.map((r) => el("tr", {}, el("td", keep, slashDate(r.date)), el("td", {}, code(r)),
      el("td", { class: "r", ...keep }, isNum(r.amount) ? amt(r.amount) : "讀不到金額")))),
    el("tfoot", {}, el("tr", {}, el("th", { scope: "row" }, "合計"), el("td", {}), el("td", { class: "r sum" }, isNum(total) ? amt(total) : "—")))), `${title}逐筆`);
}

async function cashCard({ signal }) {
  // 其他入帳讀不到傳 null（期末就先不算，不補 0）；分頁還沒接上時 loadIncome 回傳 { configured: false }，當成 0
  const [settings, trades, dca, income, cal] = await Promise.all([loadSettings(), loadTrades(), loadDca().catch(() => null), loadIncome().catch(() => null),
    loadCalendar().catch(() => null)]);
  if (signal.aborted) return null;
  const c = cashTable({ settings, trades, income });
  const next = nextDeposit(taipeiToday(), dca, cal);

  // 入金的說明：累計剛好等於「月數 × 每月入金」才寫成乘法，定投金額中途改過就不硬湊
  const inNote = c.depositMonths == null ? `已入金月數：${NOT_IN_LEDGER}`
    : c.depositsByMonths ? `已入金 ${int(c.depositMonths)} 個月 × 每月 ${twd(c.monthly)}`
      : `已入金 ${int(c.depositMonths)} 個月，各月金額照「定投金額」分頁加總`;

  const incomeLabel = (r) => `${r.kind}${r.code ? ` ${r.code}` : ""}`;
  // 其他入帳：讀不到、有幾筆讀不到金額、沒有計入資金池的列，各自寫清楚；還沒接上就只在下面寫一行小字
  const incomeTitle = "＋其他入帳（配息、手續費折抵）";
  const incomeRow = income === null ? [incomeTitle, el("span", { class: "muted" }, "讀不到帳本的「其他入帳」分頁")]
    : c.incomeRows.length > 0 ? [`${incomeTitle}（${c.incomeRows.length} 筆）`, cashVal(c.income, UNREADABLE), "只列「計入資金池」的列；金額是實際進錢包的台幣（美股配息已扣預扣稅）。"]
      : c.incomeConfigured ? [incomeTitle, twd(0)] : null;

  const rows = dlist([
    ["基準日", c.basis ? slashDate(c.basis) : cashVal(null)],
    ["期初（基準日手上還沒投入的錢）", cashVal(c.opening, "算不出來（缺項見下一行）"), `基準日未投入資金 ${cashText(c.basisFund)} ＋ 記帳前錢包零頭 ${cashText(c.pocket)}`],
    ["入金（推算）", cashVal(c.deposits), `${inNote}；照「定投金額」分頁推算，不是逐筆確認。`],
    c.buyRows.length > 0 ? [`買進（${c.buyRows.length} 筆）`, cashVal(c.buys, UNREADABLE), "只列「計入資金池」的買進；網站沖銷的一對（原列與沖銷列）已拿掉。金額含手續費。"]
      : ["買進", cashVal(c.buys, UNREADABLE)],
    c.sellRows.length > 0 && [`賣出（${c.sellRows.length} 筆）`, cashVal(c.sells, UNREADABLE)],
    incomeRow,
    ["算出來的期末", cashVal(c.closing, "先不算"),
      `期初 ${cashText(c.opening, "算不出來")} ＋ 入金 ${cashText(c.deposits)} − 買進 ${cashText(c.buys, UNREADABLE)} ＋ 賣出 ${cashText(c.sells, UNREADABLE)} ＋ 其他入帳 ${cashText(c.income, "讀不到")}`],
    ["帳本的可用資金", cashVal(c.ledgerPool)],
    ["下一次入金", `${slashDate(next.date)}・${twd(next.amount)}${depositNote(next)}`],
  ]);

  // 對帳：差額不是 0 就標出來（提示留在外面）；其中一邊讀不到就說沒辦法對，不當成對得起來。
  // 每一項回傳 { pill（摘要列的一顆）, row（明細裡的一列）, warn（卡片上看得到的提示） }
  const dir = (d) => (d > 0 ? "多" : "少");
  const checks = [];
  const good = (name, ledger) => ({ pill: { kind: "done", text: `${name} 對得起來` }, row: [name, "對得起來", ledger] });
  const unknown = (name, message) => ({ pill: { kind: "disabled", text: `${name}：沒辦法對` }, warn: notice("info", message) });
  const bad = (name, diff, ...message) => ({ pill: { kind: "stale", text: `${name}：對不上，差 ${diffText(diff)}` }, warn: notice("warn", ...message) });
  checks.push(c.poolDiff == null
    ? unknown("可用資金對帳", c.closing == null ? "期末算不出來，所以沒辦法跟帳本的可用資金對帳。" : `可用資金：${NOT_IN_LEDGER}，沒辦法對帳。`)
    : c.poolDiff === 0 ? good("可用資金對帳")
      : bad("可用資金對帳", c.poolDiff, el("strong", {}, `對不上，差 ${diffText(c.poolDiff)}`),
        `：算出來的期末比帳本的可用資金${dir(c.poolDiff)}。交易紀錄、入金或基準日資金其中有一邊跟帳本不同，請到帳本核對；網站只讀不改帳本。`));
  checks.push(c.buysDiff == null
    ? unknown("買進合計對帳", c.buys == null ? "買進合計算不出來，所以沒辦法跟帳本的「基準日後買入合計」對。" : `「基準日後買入合計」：${NOT_IN_LEDGER}，沒辦法對。`)
    : c.buysDiff === 0 ? good("買進合計對帳", `對的是帳本「基準日後買入合計」${twd(c.ledgerBuys)}`)
      : bad("買進合計對帳", c.buysDiff, el("strong", {}, `買進合計對不上，差 ${diffText(c.buysDiff)}`),
        `：交易紀錄加起來 ${twd(c.buys)}，帳本「基準日後買入合計」是 ${twd(c.ledgerBuys)}。`));
  // 賣出合計也對一次；兩邊都沒有賣出（交易紀錄沒有賣出、帳本是 0 或沒有這一列）時不多顯示任何東西
  if (!(c.sellRows.length === 0 && !c.ledgerSells)) {
    checks.push(c.sellsDiff == null
      ? unknown("賣出合計對帳", c.sells == null ? "賣出合計算不出來，所以沒辦法跟帳本的「基準日後賣出回收」對。" : `「基準日後賣出回收」：${NOT_IN_LEDGER}，沒辦法對。`)
      : c.sellsDiff === 0 ? good("賣出合計對帳", `對的是帳本「基準日後賣出回收」${twd(c.ledgerSells)}`)
        : bad("賣出合計對帳", c.sellsDiff, el("strong", {}, `賣出合計對不上，差 ${diffText(c.sellsDiff)}`),
          `：交易紀錄加起來 ${twd(c.sells)}，帳本「基準日後賣出回收」是 ${twd(c.ledgerSells)}。`));
  }
  // 其他入帳也對一次帳本「基準日後其他入帳」；兩邊都沒有（沒有列、帳本沒有這一列或是 0）時不多顯示任何東西
  if (c.incomeConfigured && income !== null && !(c.incomeRows.length === 0 && !c.ledgerIncome)) {
    checks.push(c.incomeDiff == null
      ? unknown("其他入帳對帳", c.income == null ? "其他入帳合計算不出來，所以沒辦法跟帳本的「基準日後其他入帳」對。" : `「基準日後其他入帳」：${NOT_IN_LEDGER}，沒辦法對。`)
      : c.incomeDiff === 0 ? good("其他入帳對帳", `對的是帳本「基準日後其他入帳」${twd(c.ledgerIncome)}`)
        : bad("其他入帳對帳", c.incomeDiff, el("strong", {}, `其他入帳對不上，差 ${diffText(c.incomeDiff)}`),
          `：「其他入帳」分頁加起來 ${twd(c.income)}，帳本「基準日後其他入帳」是 ${twd(c.ledgerIncome)}。`));
  }

  const leg = (name, list, total, label) => list.length > 0 && fold(`看逐筆：${name}（${list.length} 筆）`, [legTable(list, total, name, label)]);
  const done = checks.filter((x) => x.row).map((x) => x.row);

  return el("section", { class: "card cash-card" },
    el("h2", {}, "現金與投入"),
    pillRow([...checks.map((x) => x.pill), { kind: "todo", text: `下次入金 ${shortDate(next.date)}・${twd(next.amount)}` }], "對帳與下次入金"),
    checks.map((x) => x.warn),
    c.closing == null && notice("warn", el("strong", {}, "期末先不算"), `：缺 ${c.missing.join("、")}。讀不到的項目不補 0，帳本補上後會自動算出來。`),
    rows,
    !c.incomeConfigured && el("p", { class: "tiny" }, "帳本的「其他入帳」分頁還沒接上（配息與手續費折抵先當成 0）。"),
    done.length > 0 && fold("對帳明細", [dlist(done)]),
    leg("買進", c.buyRows, c.buys),
    leg("賣出", c.sellRows, c.sells),
    leg("其他入帳", c.incomeRows, c.income, incomeLabel),
    fold("口徑與說明", [el("ul", { class: "notes" },
      el("li", { class: "tiny" }, "入金是照「定投金額」分頁逐月推算，不是逐筆確認錢真的入帳。"),
      el("li", { class: "tiny" }, "台股 ETF 的股利，網站用 market-data 的除息資料算進報酬，不用記；美股配息與手續費折抵記在帳本「其他入帳」分頁，算進可用資金與報酬。手續費已含在交割金額裡。"),
      el("li", { class: "tiny" }, "券商帳戶的實際餘額不在帳本裡；帳本的可用資金是理論值，不等於券商的交割餘額。"))]));
}
