// 路由：分頁切換（#/overview…）、換頁轉場與捲動位置、service worker。外框在 shell.js。
import { initShell, setPage, transition, focusTitle, updateBanner, openDataStatus } from "./shell.js";
import { el } from "./fmt.js";
import { loading, errorBox } from "./ui.js";

const ROUTES = {
  overview: { title: "總覽", load: () => import("./pages/overview.js") },
  holdings: { title: "持倉", load: () => import("./pages/holdings.js") },
  record: { title: "記帳", load: () => import("./pages/record.js") },
  assets: { title: "資產", load: () => import("./pages/assets.js") },
  calc: { title: "試算", load: () => import("./pages/calc.js") },
  news: { title: "新聞", load: () => import("./pages/news.js") },
  analysis: { title: "分析", load: () => import("./pages/analysis.js") },
  // 機會頁不放進導覽（九個已滿），從分析頁與首頁市場狀態卡連過來；導覽亮「分析」
  opportunity: { title: "機會", nav: "analysis", load: () => import("./pages/opportunity.js") },
  reports: { title: "報告歷史", load: () => import("./pages/reports.js") },
  charts: { title: "K 線", load: () => import("./pages/charts.js") },
};
// 舊網址：原本的「資金」頁改名「試算」（2026-11-17），#/funds 打開就是試算
const ALIASES = { funds: "calc" };

const view = document.getElementById("view");
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let seq = 0;
let cleanup = null; // 目前頁 render 回傳的收尾函式，換掉前呼叫

function dispose() {
  const fn = cleanup;
  cleanup = null;
  try {
    fn?.();
  } catch (e) {
    console.error(e);
  }
}

function parse() {
  const [raw, ...rest] = location.hash.replace(/^#\/?/, "").split("/");
  const name = ALIASES[raw] || raw;
  const key = ROUTES[name] ? name : "overview";
  return { raw, key, navKey: ROUTES[key].nav || key, arg: decodeURIComponent(rest.join("/")) };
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

// 等畫面上的「讀取中」都不見（收合起來看不到的不算）
const settled = (root) => new Promise((resolve) => {
  let observer = null;
  const check = () => {
    if ([...root.querySelectorAll(".loading")].some((n) => n.getClientRects().length)) return;
    observer.disconnect();
    resolve();
  };
  observer = new MutationObserver(check);
  observer.observe(root, { childList: true, subtree: true, attributes: true });
  setTimeout(check, 0);
});

// 畫一頁到自己的容器裡：被後來的換頁取代時，舊的結果只會寫進已經拿掉的容器，蓋不到新頁
async function draw(box, mod, arg, token) {
  const alive = () => token === seq;
  box.replaceChildren();
  const out = await mod.render(box, { arg, alive });
  if (typeof out !== "function") return;
  if (alive()) cleanup = out;
  else out();
}

const failed = (box, e) => {
  console.error(e);
  box.replaceChildren(errorBox(e, () => route({ reload: true })));
};

async function route({ first = false, reload = false } = {}) {
  const { raw, key, navKey, arg } = parse();
  const token = ++seq;
  const restore = reload ? null : visit();
  if (!reload) setPage({ key, navKey, title: ROUTES[key].title, first });

  const box = el("div", { class: "route" });
  let mod = null, error = null;
  const load = ROUTES[key].load().then((m) => { mod = m; }, (e) => { error = e; });
  // 模組多半已經在快取：等得到就不閃「讀取中」
  await Promise.race([load, wait(first ? 0 : 250)]);
  if (token !== seq) return;
  box.append(loading());

  const mount = () => {
    if (token !== seq) return;
    dispose();
    // 重畫與回上一頁：先撐住原本的高度，捲動位置才不會被縮短的頁面拉走
    view.style.minHeight = reload ? `${view.offsetHeight}px` : restore ? `${restore.h}px` : "";
    view.replaceChildren(box);
    if (first || reload) return;
    scrollTo({ top: restore?.y ?? 0, behavior: "instant" });
    focusTitle();
  };
  if (first || reload) mount();
  else await transition(mount);
  if (token !== seq) return;

  await load;
  if (token !== seq) return;
  try {
    if (error) throw error;
    await draw(box, mod, arg, token);
  } catch (e) {
    if (token === seq) failed(box, e);
  }
  if (token !== seq) return;
  updateBanner();
  const release = () => {
    if (token === seq) view.style.minHeight = "";
  };
  if (reload) {
    await settled(box);
    release();
  } else {
    // 回上一頁時內容還在長：等讀完（最多 8 秒）再放開高度，並把捲動位置補回去
    Promise.race([settled(box), wait(8000)]).then(() => {
      if (token !== seq) return;
      if (restore && Math.abs(scrollY - restore.y) > 1 && scrollY < restore.y) scrollTo({ top: restore.y, behavior: "instant" });
      release();
    });
  }
  if (raw === "data-status") openDataStatus();
}

initShell({ rerender: () => route({ reload: true }) });
window.addEventListener("hashchange", () => route());

if ("serviceWorker" in navigator && !new URLSearchParams(location.search).has("nosw")) {
  navigator.serviceWorker.register("sw.js").catch(() => {});
}

route({ first: true });
