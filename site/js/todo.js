// 晨報重點「要做什麼」的判斷（docs/DESIGN.md 7.2）。目前只有首頁示意在用；tests/web/todo.html 直接匯入。

// 沒事＝有一個子句（用 ，；：。 切開）以「不用／不需／不必動作」開頭，而且全句沒有「但／不過／除非」
export const noAction = (todo) => !/但|不過|除非/.test(todo) && todo.split(/[，；：。]/).some((c) => /^\s*(不用|不需|不必)動作/.test(c));

// 要看＝建議旗標不是 none，或有寫「要做什麼」但不是沒事。沒寫的舊格式只看旗標
export const actionable = (h) => h.flag !== "none" || !!(h.parts?.todo && !noAction(h.parts.todo));
