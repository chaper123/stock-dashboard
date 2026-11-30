// 晨報重點「要做什麼」的判斷（docs/DESIGN.md 7.2「判斷要做什麼」）。寧可多跳一件，也不能把該看的事藏起來。
// 目前只有首頁示意在用；例句與期望結果在 tests/web/todo.html，晨報出現新寫法時補進去。

const CLAUSE = /[，；：。,;:.\n]/;
// 子句開頭是「不用／不需／不需要／不必動作」，前面只准幾個時間詞，後面不能接「的」「嗎」
const LEAD = /^\s*(?:(?:這次|目前|暫時|今天|本月|現在)\s*)?(?:不用|不需要|不需|不必)動作(?![的嗎])/;
const PHRASE = /(?:不用|不需要|不需|不必)動作/g;
// 轉折或條件
const TURN = /但|不過|除非|可是|只是|然而|若|如果|一旦|萬一/;
// 要使用者做事的字（先去掉「不用動作」片語，再去掉不算數的「重要、主要、只要」）
const ASK = /請|記得|須|需要|要|決定|確認|檢查|暫停|補/;
const NOT_ASK = /重要|主要|只要/g;

// 沒事＝四項全部符合（第 4 項「旗標是 none」在 actionable 判斷）
export function noAction(todo) {
  const s = String(todo ?? "");
  return s.split(CLAUSE).some((c) => LEAD.test(c))
    && !TURN.test(s)
    && !ASK.test(s.replace(PHRASE, " ").replace(NOT_ASK, " "));
}

// 要看＝建議旗標不是 none，或有寫「要做什麼」但不是沒事
export const actionable = (h) => h.flag !== "none" || !!(h.parts?.todo && !noAction(h.parts.todo));

// 今日結論用的件數。items：晨報全部的重點列；flagged：旗標不是 none 的事件。
// n：要看幾件（旗標事件只有在對應的重點已經算進去時才不重複計）
// blank：沒寫「要做什麼」、又沒有別的理由算進 n 的重點（不能當成沒事）
// labelled：晨報有沒有用「對你／要做什麼」的格式
export function tally(items, flagged = []) {
  const acts = items.filter(actionable);
  const extra = flagged.filter((e) => !(e.eventId && acts.some((h) => h.eventId === e.eventId)));
  return {
    n: acts.length + extra.length,
    blank: items.filter((h) => !h.parts?.todo && !actionable(h)).length,
    labelled: items.some((h) => h.parts),
  };
}
