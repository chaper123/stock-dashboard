// 路由：分頁切換（#/overview…）、換頁轉場與捲動位置、service worker。外框在 shell.js。
import { initShell, setPage, transition, focusTitle, updateBanner, openDataStatus, registerReload } from "./shell.js";
import { markReloaded } from "./motion.js";
import { el } from "./fmt.js";
import { loading, errorBox } from "./ui.js";

const ROUTES = {
  overview: { title: "總覽", load: () => import("./pages/home_v2.js") },
  holdings: { title: "持倉", fresh: true, load: () => import("./pages/holdings.js") },
  record: { title: "記帳", load: () => import("./pages/record.js"), fresh: true },
  assets: { title: "資產", fresh: true, load: () => import("./pages/assets.js") },
  calc: { title: "試算", load: () => import("./pages/calc.js"), fresh: true },
  news: { title: "新聞", fresh: true, load: () => import("./pages/news.js") },
  analysis: { title: "分析", fresh: true, load: () => import("./pages/analysis.js") },
  // 機會頁不放進導覽（九個已滿），從分析頁與首頁市場狀態卡連過來；導覽亮「分析」
  opportunity: { title: "機會", nav: "analysis", fresh: true, load: () => import("./pages/opportunity.js") },
  reports: { title: "報告歷史", fresh: true, load: () => import("./pages/reports.js") },
  charts: { title: "K 線", fresh: true, load: () => import("./pages/charts.js") },
};
// 舊網址：原本的「資金」頁改名「試算」（2026-11-17），#/funds 打開就是試算
const ALIASES = { funds: "calc" };

const view = document.getElementById("view");
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let seq = 0;
let cleanup = null; // 目前頁 render 回傳的收尾函式，換掉前呼叫
let switching = null; // 換頁做完（新頁掛上、焦點移好）前的承諾：這段期間的重讀要求等它做完再重畫
let superseded = null; // 重畫途中又換頁：讓那次重讀直接結束，不用等舊頁讀完
const SETTLE_MS = 8000; // 等「讀取中」消失的上限

function dispose() {
  const fn = cleanup;
  cleanup = null;
  try {
    fn?.();
  } catch (e) {
    console.error(e);
  }
}

// 網址的 ? 後面是頁面自己的參數（目前只有記帳頁的 ?code=代號，定投預填用）；只放代號之類公開的短字串，不放金額或任何帳本內容
function parse() {
  const [path, qs = ""] = location.hash.replace(/^#\/?/, "").split("?");
  const query = new URLSearchParams(qs);
  const [raw, ...rest] = path.split("/");
  const name = ALIASES[raw] || raw;
  const key = ROUTES[name] ? name : "overview";
  let arg = rest.join("/");
  try {
    arg = decodeURIComponent(arg);
  } catch {
    // 壞掉的 % 編碼（例如被截斷的網址）：照原字串交給頁面
  }
  return { raw, key, navKey: ROUTES[key].nav || key, arg, query };
}

// 上一頁／下一頁要回到原本捲到的地方：每個瀏覽紀錄記一個編號，離開時存位置（瀏覽器自己的還原關掉，內容是非同步長出來的）
history.scrollRestoration = "manual";
const positions = new Map();
let entry = 0, nextEntry = Date.now();
function visit() {
  if (entry) positions.set(entry, { y: scrollY, h: view.offsetHeight });
  const seen = history.state?.k;
  entry = seen || ++nextEntry;
  if (!seen) history.replaceState({ k: entry }, "");
  return seen ? positions.get(seen) : null;
}

// 等畫面上的「讀取中」與骨架都不見（收合起來看不到的不算）。讀完回傳 true，超過 SETTLE_MS 回傳 false
const settled = (root) => new Promise((resolve) => {
  let observer = null, timer = 0;
  const done = (ok) => {
    observer.disconnect();
    clearTimeout(timer);
    resolve(ok);
  };
  const check = () => {
    if (!root.isConnected || ![...root.querySelectorAll(".loading, .skel")].some((n) => n.getClientRects().length)) done(true);
  };
  observer = new MutationObserver(check);
  observer.observe(root, { childList: true, subtree: true, attributes: true });
  timer = setTimeout(() => done(false), SETTLE_MS);
  setTimeout(check, 0);
});

// render(root, { arg, query, alive, first, reload })：query＝網址 ? 後面的參數（URLSearchParams）；first＝這次載入網站直接進這一頁、reload＝整頁重畫。回傳的函式在換頁前呼叫
// 畫一頁到自己的容器裡：被後來的換頁取代時，舊的結果只會寫進已經拿掉的容器，蓋不到新頁
async function draw(box, mod, ctx, token) {
  const alive = () => token === seq;
  box.replaceChildren();
  const out = await mod.render(box, { ...ctx, alive });
  if (typeof out !== "function") return;
  if (alive()) cleanup = out;
  else out();
}

const failed = (box, e) => {
  console.error(e);
  box.replaceChildren(errorBox(e, () => route({ reload: true })));
};

async function route({ first = false, reload = false } = {}) {
  const { raw, key, navKey, arg, query } = parse();
  const token = ++seq;
  superseded?.();
  superseded = null;
  // 換頁途中（舊頁還在畫面上、新頁還沒掛上）收到的重讀不能交給舊頁：它馬上要被拿掉。交給 rerender，它會等換頁做完再重畫新的那一頁
  if (!reload) registerReload(null);
  const restore = reload ? null : visit();
  let arrived = () => {};
  if (!reload) switching = new Promise((resolve) => { arrived = resolve; });

  const box = el("div", { class: "route" });
  let mod = null, error = null;
  const load = ROUTES[key].load().then((m) => { mod = m; }, (e) => { error = e; });
  const mount = () => {
    if (token !== seq) return;
    dispose();
    // 頂列頁名、導覽高亮、分頁標題跟內容同一刻換
    if (!reload) setPage({ key, navKey, title: ROUTES[key].title, first });
    // 重畫與回上一頁：先撐住原本的高度，捲動位置才不會被縮短的頁面拉走
    view.style.minHeight = reload ? `${view.offsetHeight}px` : restore ? `${restore.h}px` : "";
    // 總覽的版面（.bento）自己管寬度與間距，v2.css 裡舊版面的修補不套在它身上
    view.classList.toggle("home", key === "overview");
    // 已換成新版面的頁面（ROUTES 裡 fresh 的）自己管寬度與間距，v2.css 裡舊版面的修補同樣不套
    view.classList.toggle("fresh", !!ROUTES[key].fresh);
    view.replaceChildren(box);
    if (first || reload) return;
    scrollTo({ top: restore?.y ?? 0, behavior: "instant" });
    focusTitle();
  };
  try {
    // 模組多半已經在快取：等得到就不閃「讀取中」
    await Promise.race([load, wait(first ? 0 : 250)]);
    if (token !== seq) return;
    box.append(loading());
    if (first || reload) mount();
    else await transition(mount);
  } finally {
    arrived();
  }
  if (token !== seq) return;
  if (!reload && raw === "data-status") openDataStatus();

  await load;
  if (token !== seq) return;
  try {
    if (error) throw error;
    await draw(box, mod, { arg, query, first, reload }, token);
  } catch (e) {
    if (token === seq) failed(box, e);
  }
  if (token !== seq) return;
  updateBanner();
  const release = () => {
    if (token === seq) view.style.minHeight = "";
  };
  if (reload) {
    const ok = await settled(box);
    release();
    return ok; // false：等太久還有區塊在讀
  }
  // 回上一頁時內容還在長：等讀完（最多 SETTLE_MS）再放開高度，並把捲動位置補回去
  settled(box).then(() => {
    if (token !== seq) return;
    if (restore && Math.abs(scrollY - restore.y) > 1 && scrollY < restore.y) scrollTo({ top: restore.y, behavior: "instant" });
    release();
  });
}

// 重新讀取（下拉、資料狀態面板的按鈕、refresh-request）沒有頁面接手時的整頁重畫。換頁途中收到的先等換頁做完（直接重畫會取代那次換頁，
// 新頁就沒有淡入、不捲回頂端、焦點不移到標題）
async function rerender() {
  for (let p; (p = switching);) {
    await p;
    if (switching === p) switching = null;
  }
  const run = route({ reload: true });
  return Promise.race([run, new Promise((resolve) => { superseded = () => resolve({ aborted: true }); })]);
}

initShell({ rerender });
// 隱藏／顯示金額：資料不用重讀，只把目前這頁重畫一次（數字不重播進場）
document.addEventListener("amounts-visibility", () => {
  markReloaded();
  rerender();
});
window.addEventListener("hashchange", () => route());

if ("serviceWorker" in navigator && !new URLSearchParams(location.search).has("nosw")) {
  navigator.serviceWorker.register("sw.js").catch(() => {});
}

route({ first: true });
