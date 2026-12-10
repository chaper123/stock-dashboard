// 晨報重點「要做什麼」的判斷（docs/DESIGN.md 7.2「判斷要做什麼」）。寧可多跳一件，也不能把該看的事藏起來。
// 總覽與新聞頁的重點卡在用（pages/highlights.js）；例句與期望結果在 tests/web/todo.html，晨報出現新寫法時補進去。

// 切子句：，；：。（）與對應的半形符號。頓號「、」不切（代號清單會用到）；
// 半形 . 夾在英數字中間、半形 , : 夾在數字中間的不切（−9.96%、BRK.B、1,000、08:40）
const SPLIT = /[，；：。（）;()]|\.(?![0-9A-Za-z])|(?<![0-9A-Za-z])\.|[,:](?!\d)|(?<!\d)[,:]/;

// 夾在「規則不看 X」「不用為了 X 提早或延後」中間的 X 只認固定清單（從實際晨報挑；清單外一律算要看，寧可多跳一件）。
// 以前用「不能帶這些動作字」的黑名單，X 換成沒列到的動詞（贖回、提領、取消定投、請處理）就漏判成沒事。
// 清單裡的空白在比對時可有可無（「Fed 決議」＝「Fed決議」）。新增時同步改 docs/DESIGN.md 7.2 與 tests/web/todo.html
const NOT_LOOK = ["Fed 決議", "單日漲跌"]; // 規則不看 X
const NOT_FOR = ["配息", "除息"]; // 不用為了 X 提早或延後
const alt = (list) => list.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").split(" ").join("\\s*")).join("|");

// 「不用動作」片語：「不用動作」「不用改計畫」「不用為了（NOT_FOR 的詞）提早或延後」
const IDLE = new RegExp(`^(?:(?:這次|目前|暫時|今天|本月|現在)\\s*)?(?:(?:不用|不需要|不需|不必)動作|不用改計畫|不用為了\\s*(?:${alt(NOT_FOR)})\\s*提早或延後)$`);

// 其他確定沒事的固定說法（整個子句完全符合才算）。新增時同步改 docs/DESIGN.md 7.2 的表與 tests/web/todo.html
const KNOWN = [
  // 已完成
  /^本月(?:已投入完成|已投入達標|定投已完成)$/,
  // 還沒到投入日（結論列另外寫「N 月還差多少」，不會因此看不到）
  /^本月還沒投入$/,
  /^帳本\s*\d{1,2}\s*月還沒有投入紀錄$/,
  // 照計畫
  // 日期（N 日、MM/DD、N 月的、本月）、「月底前」、每月 3,000 元、「繼續」「就好」可有可無。
  // 金額只認 3,000 元：別的金額（5,000 元）要看一眼，寧可多跳一件。「月底前」只認這一個詞，「12/06 前」不算
  /^(?:台股\s*)?(?:(?:\d{1,2}\s*日|\d{1,2}\/\d{1,2}|\d{1,2}\s*月的|本月)\s*)?(?:3,000\s*元\s*)?(?:月底前\s*)?照\s*80\s*[／/]\s*20\s*(?:繼續\s*)?(?:投入|定投)(?:\s*3,000\s*元)?(?:\s*就好)?$/,
  /^(?:照計畫定投|本月台股計畫不變|計畫不變)$/,
  // 規則不變
  /^規則不因\s*.{1,15}?\s*改變$/,
  new RegExp(`^規則不看\\s*(?:${alt(NOT_LOOK)})$`),
  // 配息入帳（12/10 晨報）
  /^配息會自動入帳$/,
  // ETF 自己調整
  /^(?:換股|持股)由\s*ETF\s*自己調整$/,
  // 不再加碼
  /^[0-9A-Z.]+(?:\s*、\s*[0-9A-Z.]+)*\s*原本就不再?加碼$/,
  // 大波動日固定句（晨報提示詞照 engine/opportunity.py 印的數字寫）
  /^這一段離高點\s*[−-]?\d+(?:\.\d+)?%$/,
  /^\d{1,2}\/\d{1,2}\s*收盤$/,
  /^還沒到\s*[−-]10%$/,
  /^\d{1,2}\/\d{1,2}\s*跌破\s*[−-]10%(?:\s*、\s*\d{1,2}\/\d{1,2}\s*跌破\s*[−-]20%)?$/,
  /^歷史上跌到這裡之後的統計與三種做法看網站機會頁$/,
];

// 沒事＝每個子句都是已知說法，而且至少一個是「不用動作」片語（旗標是 none 在 actionable 判斷）
export function noAction(todo) {
  const clauses = String(todo ?? "").split(SPLIT).map((c) => c.trim()).filter(Boolean);
  return clauses.some((c) => IDLE.test(c)) && clauses.every((c) => IDLE.test(c) || KNOWN.some((re) => re.test(c)));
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
