/* ============================================================
   ShopNoz Admin — Light / Dark theme
   ------------------------------------------------------------
   <html data-theme="light|dark"> বদলায়, localStorage-এ মনে রাখে।
   প্রথম রঙ বসানো হয় admin.html-এর <head>-এর ছোট স্ক্রিপ্টে,
   তাই পেজ লোডে কোনো ঝলক পড়ে না।
   ============================================================ */

const THEME_KEY = "shopnoz_admin_theme";
const SUN = "M12 17a5 5 0 110-10 5 5 0 010 10zm0-13V2m0 20v-2m8-8h2M2 12h2m13.66-5.66l1.42-1.42M4.92 19.08l1.42-1.42m0-11.32L4.92 4.92m14.16 14.16l-1.42-1.42";
const MOON = "M12 3a9 9 0 109 9 7 7 0 01-9-9z";

function currentTheme() {
  return document.documentElement.getAttribute("data-theme") === "light" ? "light" : "dark";
}

function paint(theme) {
  document.documentElement.setAttribute("data-theme", theme);
  try { localStorage.setItem(THEME_KEY, theme); } catch (e) { /* private mode */ }

  const isLight = theme === "light";
  document.querySelectorAll("#themeBtn, #loginThemeBtn").forEach((btn) => {
    const svg = btn.querySelector("svg");
    if (svg) svg.innerHTML = `<path d="${isLight ? MOON : SUN}" ${isLight ? "" : 'fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"'}/>`;
    const label = btn.querySelector(".tb-label");
    if (label) label.textContent = isLight ? "Dark" : "Light";
    btn.setAttribute("aria-pressed", isLight ? "true" : "false");
    btn.title = isLight ? "Switch to dark theme" : "Switch to light theme";
  });
}

function toggle() {
  paint(currentTheme() === "light" ? "dark" : "light");
}

/* ------------------------------------------------------------
   লগইন হয়ে গেলে ভাসমান থিম বাটনটা লুকিয়ে দিই
   ------------------------------------------------------------
   #loginThemeBtn fixed (top-right) — লগইনের পরেও উপরে ভেসে থেকে
   টপবারের থিম বাটনের সাথে "ডাবল Dark বাটন" দেখাচ্ছিল। টপবারের
   বাটনটাই যথেষ্ট, তাই লগইন শেষ হলে ভাসমানটা hidden করে দিই।
   ------------------------------------------------------------ */
function syncFloating() {
  const btn = document.getElementById("loginThemeBtn");
  if (!btn) return;
  const app = document.getElementById("app");
  const loggedIn = !!(app && !app.hidden);
  btn.hidden = loggedIn;
}

function watchLogin() {
  syncFloating();
  const app = document.getElementById("app");
  const box = document.getElementById("loginBox");
  if (typeof MutationObserver !== "function") return;
  const mo = new MutationObserver(syncFloating);
  if (app) mo.observe(app, { attributes: true, attributeFilter: ["hidden"] });
  if (box) mo.observe(box, { attributes: true, attributeFilter: ["hidden"] });
}

function bind() {
  ["#themeBtn", "#loginThemeBtn"].forEach((sel) => {
    const btn = document.querySelector(sel);
    if (btn && !btn.dataset.themeBound) {
      btn.addEventListener("click", toggle);
      btn.dataset.themeBound = "1";
    }
  });
  paint(currentTheme());   /* আইকন/লেবেল সঠিক অবস্থায় বসাই */
  watchLogin();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", bind);
} else {
  bind();
}

/* অ্যাডমিন প্যানেল অন হওয়ার পরও বাটনটা যেন কাজ করে */
document.addEventListener("admin:ready", bind);

window.shopnozAdminSetTheme = paint;
