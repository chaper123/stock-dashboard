// 受測網站（iframe）裡的動態 import 小幫手。網站有 CSP（沒有 'unsafe-eval'），win().eval('import(…)') 會被擋；
// 改成把這支同源腳本放進受測視窗，由視窗自己 import（同一個模組實例，跟網站自己載入的是同一份）。
window.__frameImport = (url) => import(url);
