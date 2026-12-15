// 大波動日首頁一句話（Duet 檢查 D3）。加權指數最近一個交易日收盤漲跌達門檻（BIG_MOVE.pct）才出現，
// 內容是你定投的兩檔實際漲跌與市值變動。只用已經發生的收盤資料：不用富果、美股、SOX、ADR、夜盤估計。
// 單檔漲跌：該檔自己的日線最後一筆，日期要等於加權指數的資料日；那天是除息日就用參考價當基準（沒有參考價用前一日收盤減現金股利），
// 其他日子用前一日收盤。市值變動＝持股 × (收盤 − 基準)＝最新市值 − 最新市值 ÷ (1 + 漲跌)，每檔四捨五入到 10 元再相加，所以寫「約」。
// 持股用波動日收盤時的股數：目前持股減掉波動日之後的淨買進（買加、賣減）。不然波動日後才買的股數會被算進那天的漲跌，金額變大。
import { loadIndex, loadDaily, loadDividends, loadHoldings, loadTrades } from "./data.js";
import { BIG_MOVE, DISCIPLINE as D } from "./config.js";
import { el, twd, sfix } from "./fmt.js";

const ymd = (d) => d.slice(5).replace("-", "/");
const pp = (x) => `${sfix(x, 2)}%`;

// 波動日收盤時的持股：now 目前股數，trades 是有效的成交（loadTrades 已排除沖銷列）。算出來 ≤ 0 當沒有持股（null）
export function sharesAtClose({ now, trades = [], code, date }) {
  if (!Number.isFinite(now)) return null;
  const after = (trades || []).filter((t) => t.market === "tw" && t.code === code && t.date > date && Number.isFinite(t.shares));
  const net = after.reduce((sum, t) => sum + (t.side === "買進" ? t.shares : t.side === "賣出" ? -t.shares : 0), 0);
  return now - net > 0 ? now - net : null;
}

// 單檔：bars 日線（時間由小到大）、events 該檔除息事件、date 加權的資料日。資料日對不上或不夠兩筆回傳 null
export function stockMove({ code, shares, bars, events = [], date }) {
  const b = bars?.at(-1), prev = bars?.at(-2);
  if (!b || !prev || b.time !== date) return null;
  const ex = (events || []).find((e) => e.ex_date === date);
  const cash = Number(ex?.cash);
  const ref = Number(ex?.reference_price);
  const base = ex ? (ref > 0 ? ref : Number.isFinite(cash) ? prev.close - cash : prev.close) : prev.close;
  if (!(base > 0)) return null;
  const chg = (b.close / base - 1) * 100;
  const amount = Number.isFinite(shares) && shares > 0 ? Math.round((shares * (b.close - base)) / 10) * 10 : null;
  return { code, chg, amount, exDay: !!ex };
}

// 組合：index 是 loadIndex 的結果（{date,value}[]）。不到門檻或讀不到回傳 null
export function bigMove({ index, stocks }) {
  const [p, q] = [index?.at(-2), index?.at(-1)];
  if (!p || !q || !(p.value > 0)) return null;
  const chg = (q.value / p.value - 1) * 100;
  if (Math.abs(chg) < BIG_MOVE.pct) return null;
  const list = stocks.filter(Boolean);
  const known = list.filter((s) => s.amount != null);
  const total = known.length === list.length && list.length ? known.reduce((s, x) => s + x.amount, 0) : null;
  return { date: q.date, chg, stocks: list, total, missing: stocks.length - list.length };
}

// 句子的文字節點（金額走 twd，之後隱藏金額開關會一起遮）
export function moveText(m) {
  const head = `加權 ${ymd(m.date)} 收盤 ${pp(m.chg)}。`;
  if (!m.stocks.length) return [head, `你定投的兩檔還沒有 ${ymd(m.date)} 的收盤資料。`];
  const names = m.stocks.map((s) => `${s.code} ${pp(s.chg)}`).join("、");
  const parts = [head, `你定投的${m.stocks.length === 2 && !m.missing ? "兩檔" : "持股"}：${names}`];
  if (m.total != null) {
    const each = m.stocks.map((s) => `${s.code} 約 ${twd(Math.abs(s.amount))}`).join("、");
    parts[1] += `，市值合計約${m.total < 0 ? "少" : "多"} ${twd(Math.abs(m.total))}（${each}）。`;
  } else parts[1] += "。";
  if (m.missing) parts.push(`另有 ${m.missing} 檔還沒有同一天的收盤資料，沒算進去。`);
  parts.push(`資料到 ${ymd(m.date)} 收盤。`);
  return parts;
}

export async function loadBigMove() {
  const [index, holdings, divs, trades] = await Promise.all([loadIndex("TAIEX"), loadHoldings().catch(() => []), loadDividends().catch(() => null),
    loadTrades().catch(() => [])]);
  const [p, q] = [index.at(-2), index.at(-1)];
  if (!p || !q || Math.abs((q.value / p.value - 1) * 100) < BIG_MOVE.pct) return null; // 平常日不用再讀個股
  const codes = [D.core, D.satellite];
  const stocks = await Promise.all(codes.map(async (code) => {
    const bars = await loadDaily("tw", code).catch(() => null);
    const now = holdings.find((h) => h.market === "tw" && h.code === code)?.shares;
    const shares = sharesAtClose({ now, trades, code, date: q.date });
    return stockMove({ code, shares, bars, events: divs?.etfs?.[code]?.events, date: q.date });
  }));
  return bigMove({ index, stocks });
}

// 畫在今日結論上面的一句話（平常日、讀不到都回 null：這是加分資訊，不擋首頁）
export async function bigMoveNote() {
  let m = null;
  try {
    m = await loadBigMove();
  } catch {
    return null;
  }
  if (!m) return null;
  return el("p", { class: "move-day", "data-chg": m.chg.toFixed(2), "data-date": m.date }, moveText(m).join(""));
}
