/* ============================================================
   ShopNoz Admin — SIDEBAR COLLAPSE
   ------------------------------------------------------------
   উপরের তীর বাটনে চাপলে সাইডবার ছোট (শুধু আইকন) হয়ে যায়,
   কনটেন্টের জায়গা বেড়ে যায়। পছন্দ ব্রাউজারে মনে থাকে।
   ============================================================ */

const KEY = "shopnoz_sidebar_collapsed";
const $ = (s, r = document) => r.querySelector(s);

function apply(collapsed) {
  const app = $("#app");
  const btn = $("#sideToggle");
  if (!app) return;

  app.classList.toggle("side-collapsed", collapsed);

  if (btn) {
    btn.setAttribute("aria-expanded", collapsed ? "false" : "true");
    btn.setAttribute("title", collapsed ? "মেনু বড় করো" : "মেনু ছোট করো");
    btn.classList.toggle("is-collapsed", collapsed);
  }

  if (collapsed) document.body.classList.add("side-mini");
  else document.body.classList.remove("side-mini");
}

function bind() {
  let collapsed = false;
  try { collapsed = localStorage.getItem(KEY) === "1"; } catch (e) { /* ignore */ }

  /* মোবাইলে সবসময় পুরো মেনু */
  if (window.innerWidth <= 860) collapsed = false;
  apply(collapsed);

  const btn = $("#sideToggle");
  if (btn) {
    btn.addEventListener("click", () => {
      const next = !$("#app").classList.contains("side-collapsed");
      apply(next);
      try { localStorage.setItem(KEY, next ? "1" : "0"); } catch (e) { /* ignore */ }
    });
  }

  /* বড় স্ক্রিনে ফিরলে আগের পছন্দ ফেরাও */
  let last = window.innerWidth;
  window.addEventListener("resize", () => {
    const now = window.innerWidth;
    if ((last <= 860 && now > 860) || (last > 860 && now <= 860)) {
      let saved = false;
      try { saved = localStorage.getItem(KEY) === "1"; } catch (e) { /* ignore */ }
      apply(now <= 860 ? false : saved);
    }
    last = now;
  });
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", bind);
} else {
  bind();
}
