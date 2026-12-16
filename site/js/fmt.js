// 格式化與 DOM 小工具。外部文字一律用 textContent 放進頁面（el 的字串子節點都是文字節點）。

const NFS = new Map();
const nf = (d) => {
  if (!NFS.has(d)) NFS.set(d, new Intl.NumberFormat("zh-TW", { minimumFractionDigits: d, maximumFractionDigits: d }));
  return NFS.get(d);
};
const NF0 = nf(0), NF2 = nf(2);

export const isNum = (v) => typeof v === "number" && Number.isFinite(v);

// ── 隱藏金額（只遮住畫面上的金額，不是加密）──────────────────────────
// 帳本推出來的金額與股數一律在這裡遮：twd／usd／amt／shares 與各頁的萬、億簡寫都過 mask()。
// 百分比、每股價格、指數、日期、市場數字不遮。狀態存在 localStorage，模組載入時（還沒畫任何東西）就讀好，所以重新整理不會閃一下。
export const MASK = "＊＊＊＊";
const HIDE_KEY = "amountsHidden";
let hidden = false;
try {
  hidden = localStorage.getItem(HIDE_KEY) === "1";
} catch { /* 讀不到就當沒開 */ }
const paintHidden = () => document.documentElement?.toggleAttribute("data-hide-amounts", hidden);
paintHidden();
export const amountsHidden = () => hidden;
// 切換後送出 "amounts-visibility"：app.js 接到會把目前這頁重畫（不重新讀資料）
export function setAmountsHidden(on) {
  on = !!on;
  if (on === hidden) return;
  hidden = on;
  try {
    if (on) localStorage.setItem(HIDE_KEY, "1");
    else localStorage.setItem(HIDE_KEY, "0");
  } catch { /* 存不進去就只這次有效 */ }
  paintHidden();
  document.dispatchEvent(new Event("amounts-visibility"));
}
// 數字 → 遮字；不是有限數字（讀不到）照原樣寫「—」，不要用遮字假裝有值
export const mask = (v, text) => (hidden && isNum(v) ? MASK : text);
// 句子裡夾的「N 元」「NT$N」（晨報「對你」那種寫好的字）：整數金額遮掉；有小數的是每股價格，不遮
export const maskYuan = (text) => (hidden ? String(text ?? "").replace(/NT\$\s*[\d,.]+|(?<![\d.])\d[\d,]*\s*[萬億]?\s*元/g, MASK) : text);

// 進位後是 0 的負數不寫成「-0」（Math.round 與 NumberFormat 都會留下負號）
export function twd(v) {
  return isNum(v) ? mask(v, `NT$${NF0.format(Math.round(v) || 0)}`) : "—";
}
export function usd(v) {
  return isNum(v) ? mask(v, `US$${NF2.format(Math.abs(v) < 0.005 ? 0 : v)}`) : "—";
}
// 沒有單位符號的金額（元）；跟 int 一樣，只是會被遮。張數、點數、人數這類不是金額的照用 int
export function amt(v) {
  return isNum(v) ? mask(v, NF0.format(Math.round(v) || 0)) : "—";
}
export function int(v) {
  return isNum(v) ? NF0.format(Math.round(v) || 0) : "—";
}
// 價格：照原本的小數位數（最多 3 位）；100 以上至少 2 位
export function price(v) {
  if (!isNum(v)) return "—";
  const d = Math.min(3, (String(v).split(".")[1] || "").length);
  return nf(v >= 100 ? Math.max(d, 2) : d).format(v);
}
// 文字裡的 2026-01-02 一律寫成 2026/01/02（只換日期，不動其他連字號）
export const slashDates = (s) => String(s ?? "").replace(/(\d{4})-(\d{2})-(\d{2})/g, "$1/$2/$3");
export function shares(v) {
  if (!isNum(v)) return "—";
  return mask(v, Number.isInteger(v) ? NF0.format(v) : String(v));
}
// 平盤（DESIGN 4.3 F）：帶正負號的數字，顯示出來是 0 就一律寫「+0」（小數位照各處原本的格式），原值是負的、進位後是 0 的也一樣；
// 顏色用中性的 .flat。「是不是 0」看格式化後的字裡有沒有 1～9，不看原值。
const showsZero = (text) => !/[1-9＊]/.test(text); // 遮住的金額看不出是不是 0，照原值的正負寫號
// body 是絕對值格式化好的字
const withSign = (v, body) => `${v < 0 && !showsZero(body) ? "−" : "+"}${body}`;
export function pct(v, d = 1, sign = true) {
  if (!isNum(v)) return "—";
  const s = nf(d).format(Math.abs(v));
  if (!sign) return `${v < 0 && !showsZero(s) ? "−" : ""}${s}%`; // 不帶號的百分比（佔比、機率、配息率）
  return `${withSign(v, s)}%`;
}
export function signed(v, f = int) {
  if (!isNum(v)) return "—";
  return withSign(v, f(Math.abs(v)));
}
// 顯示到 d 位小數是 0 的值當成 0
export const zeroed = (v, d) => (Number(Math.abs(v).toFixed(d)) === 0 ? 0 : v);
// 自己排版（固定 d 位小數、不加千分位）的帶號數字
export const signMark = (v, d) => (zeroed(v, d) < 0 ? "−" : "+");
export const sfix = (v, d) => `${signMark(v, d)}${Math.abs(v).toFixed(d)}`;
// 用「上漲／下跌」「高／低」這種字帶方向、後面接不帶號數值的句子；顯示是 0 就寫「平盤 +0.00」（或 flat 指定的字）
export const wordNum = (v, d, up, down, flat = "持平") => {
  const z = zeroed(v, d);
  return z === 0 ? `${flat} ${sfix(v, d)}` : `${z > 0 ? up : down} ${Math.abs(v).toFixed(d)}`;
};
// 金額四捨五入到元（跟 signed() 顯示的一樣：絕對值進位再加正負號）；要「顯示的數字相加」時用
export const roundYuan = (v) => Math.sign(v) * Math.round(Math.abs(v)) || 0;

// 台股習慣：紅漲綠跌。給 d 時照顯示到 d 位小數的值上色（顯示是 0 就不上紅綠）
export const tone = (v, d) => {
  const x = isNum(v) && d != null ? zeroed(v, d) : v;
  return !isNum(x) || x === 0 ? "flat" : x > 0 ? "up" : "down";
};

// ISO 時間（含時區）→ 台北「10/27 09:22」
export function taipeiTime(iso, withYear = false) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso || "—";
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Taipei", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(d).map((x) => [x.type, x.value]));
  return `${withYear ? `${p.year}/` : ""}${p.month}/${p.day} ${p.hour}:${p.minute}`;
}
export function shortDate(ymd) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(ymd || "");
  return m ? `${m[2]}/${m[3]}` : ymd || "—";
}
// 跟 ref 同一年只寫月/日，不同年寫完整日期（高點可能在去年）
export const dateVs = (ymd, ref) => (ymd?.slice(0, 4) === ref?.slice(0, 4) ? shortDate(ymd) : (ymd || "—").replaceAll("-", "/"));
export function taipeiToday() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Taipei" }).format(new Date());
}
export function daysBetween(a, b) {
  return Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
}

// 只接受 http/https 網址，其他（javascript: 等）回傳 null
export function safeUrl(u) {
  try {
    const x = new URL(u);
    return x.protocol === "https:" || x.protocol === "http:" ? x.href : null;
  } catch {
    return null;
  }
}

// el("div", { class: "x", onclick: fn }, "文字", childNode, [more])
export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === "class") node.className = v;
    else if (k.startsWith("on") && typeof v === "function") node.addEventListener(k.slice(2), v);
    else if (k === "href") {
      const u = v.startsWith("#") ? v : safeUrl(v);
      if (u) node.setAttribute("href", u);
    } else if (k === "style" && typeof v === "object") {
      // 「--xx」自訂屬性不能用 node.style["--xx"] = …（沒有效果），要走 setProperty；其他照舊
      for (const [name, val] of Object.entries(v)) name.startsWith("--") ? node.style.setProperty(name, val) : (node.style[name] = val);
    }
    else node.setAttribute(k, v === true ? "" : v);
  }
  append(node, children);
  return node;
}
function append(node, children) {
  for (const c of children) {
    if (c == null || c === false) continue;
    if (Array.isArray(c)) append(node, c);
    else node.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

export function extLink(url, text) {
  const u = safeUrl(url);
  return u ? el("a", { href: u, target: "_blank", rel: "noopener noreferrer" }, text) : text;
}

// 狀態等級 → 顯示
export const LEVELS = {
  z3: { label: "深度買區", tone: "z3", inZone: true, rank: 4 },
  z2: { label: "第二買區", tone: "z2", inZone: true, rank: 3 },
  z1: { label: "第一買區", tone: "z1", inZone: true, rank: 2 },
  starter: { label: "趨勢起始倉", tone: "starter", inZone: true, rank: 1 },
  wait: { label: "等待回檔", tone: "neutral" },
  overheat: { label: "追價區（不買）", tone: "neutral" },
  weak: { label: "等待（趨勢轉弱）", tone: "warn", icon: "⚠" },
  block: { label: "暫停", tone: "crit", icon: "⛔" },
  gauge: { label: "市場指標", tone: "outline" },
  watch: { label: "觀察", tone: "outline" },
};

export function badge(level, status) {
  const lv = LEVELS[level] || { label: status || level, tone: "neutral" };
  return el("span", { class: `badge b-${lv.tone}` }, lv.icon ? `${lv.icon} ` : "", status || lv.label);
}

// 距第一買區上緣：正數＝已低於上緣（在區內或更深）
export function distText(d) {
  if (!isNum(d)) return "—";
  if (zeroed(d, 1) === 0) return "剛好在上緣";
  return d > 0 ? `低於上緣 ${pct(d, 1, false)}` : `高於上緣 ${pct(-d, 1, false)}`;
}

// 買區一律兩位小數，上下緣對齊好比較
export function zoneText(z) {
  return Array.isArray(z) && z.length === 2 ? `${nf(2).format(z[0])}～${nf(2).format(z[1])}` : "—";
}
