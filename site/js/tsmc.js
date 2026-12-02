// 分析頁台積電卡的純函式（原本寫在 pages/analysis.js 的 tsmcCard 裡，口徑與算法一字不改，只是抽出來可以單獨測）。
// 只描述已發生的事：外資連買賣天數、ADR 溢價、集保大戶與散戶的變化。

// 外資連續買超／賣超幾天。資料不夠長就算到頭（capped）：寫「天以上」
export function foreignStreak(xs) {
  const l = xs.at(-1), sell = l.foreign < 0;
  let streak = 0;
  for (let i = xs.length - 1; i >= 0 && xs[i].foreign !== 0 && (xs[i].foreign < 0) === sell; i--) streak++;
  return { sell, streak, capped: streak === xs.length };
}

// 近 n 個交易日某一欄的合計
export const sumLast = (xs, n, key) => xs.slice(-n).reduce((s, x) => s + x[key], 0);

// ADR 溢價：紐約收盤 × 美元兌台幣 ÷ 5（1 股 ADR＝5 股普通股）對同一天（或之前最近）的台股收盤；找不到對應的台股收盤或匯率時是 null
export function adrPremium(adrBars, fxs, twBars) {
  const a = adrBars.at(-1);
  const tw = [...twBars].reverse().find((b) => b.time <= a.time);
  const fx = [...fxs].reverse().find((x) => x.date <= a.time);
  if (!tw || !fx) return null;
  const twd = a.close * fx.value / 5;
  return { adr: a, tw, fx, prem: ((a.close * fx.value) / 5 / tw.close - 1) * 100, converted: +twd.toFixed(1) };
}

// 集保股權分散：千張大戶（分級 15）、50 張以下散戶（分級 1～8）；回傳最近一週與上一週。沒有上一週就是 before: null
export function holderStats(rows) {
  const byDate = new Map();
  for (const x of rows) {
    if (!byDate.has(x.date)) byDate.set(x.date, []);
    byDate.get(x.date).push(x);
  }
  const dates = [...byDate.keys()].sort();
  const stat = (d) => {
    const g = byDate.get(d);
    const big = g.find((x) => x.level === 15), small = g.filter((x) => x.level >= 1 && x.level <= 8);
    return { big: big?.pct, bigN: big?.people, small: small.reduce((s, x) => s + x.pct, 0), smallN: small.reduce((s, x) => s + x.people, 0) };
  };
  return { latest: dates.at(-1), now: stat(dates.at(-1)), before: dates.length > 1 ? stat(dates.at(-2)) : null };
}
