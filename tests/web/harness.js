// 瀏覽器測試頁共用的小工具（本機沒有 Node，用預覽瀏覽器開 tests/web/*.html 跑）。
// 伺服器要開在 repo 根目錄（例如 py -3.14 -m http.server 8769），頁面用 /site/js/… 匯入網站模組。
// 結果放在畫面與 window.__results（[名稱, 通過, 說明]），標題會變成「通過 N／N」或「失敗 K」。
// 條件不具備、沒辦法驗的項目呼叫 skip(原因)：通過欄是 null，不算通過也不算失敗，標題寫「通過 N／N（略過 K）」；
// 一項都沒驗到（全部略過）時標題寫「略過 K（未驗）」，不寫「通過 0／0」。
export const results = [];

export class Skip extends Error {}
export const skip = (why) => {
  throw new Skip(why);
};
const failure = (name, e) => (e instanceof Skip ? [name, null, `略過：${e.message}`] : [name, false, e.message]);

// 非同步版（test 的函式要等的時候用）
export async function atest(name, fn) {
  try {
    await fn();
    results.push([name, true, ""]);
  } catch (e) {
    results.push(failure(name, e));
  }
}

export function test(name, fn) {
  try {
    fn();
    results.push([name, true, ""]);
  } catch (e) {
    results.push(failure(name, e));
  }
}

const show = (v) => JSON.stringify(v);
export function eq(actual, expected, msg = "") {
  if (show(actual) !== show(expected)) throw new Error(`${msg} 期望 ${show(expected)}，得到 ${show(actual)}`);
}
export function near(actual, expected, tol, msg = "") {
  if (!(Math.abs(actual - expected) <= tol)) throw new Error(`${msg} 期望 ${expected}（±${tol}），得到 ${actual}`);
}
export function ok(cond, msg = "") {
  if (!cond) throw new Error(msg || "條件不成立");
}

export function report() {
  const fail = results.filter((r) => r[1] === false), skipped = results.filter((r) => r[1] === null).length;
  const ran = results.length - skipped;
  document.title = fail.length ? `失敗 ${fail.length}`
    : skipped && !ran ? `略過 ${skipped}（未驗）`
      : `通過 ${ran}／${ran}${skipped ? `（略過 ${skipped}）` : ""}`;
  const table = document.createElement("table");
  for (const [name, pass, why] of results) {
    const tr = table.insertRow();
    tr.insertCell().textContent = pass ? "✓" : pass === null ? "略過" : "✕";
    tr.insertCell().textContent = name;
    tr.insertCell().textContent = why;
    tr.style.color = pass === false ? "#d03b3b" : "";
  }
  const h = document.createElement("h2");
  h.textContent = document.title;
  document.body.append(h, table);
  window.__results = results;
}
