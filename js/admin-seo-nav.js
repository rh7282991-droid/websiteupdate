/* ============================================================
   ShopNoz Admin — SEO SUB-NAV
   ------------------------------------------------------------
   SEO ট্যাবে বাঁ দিকের মেনু: Search appearance / Tracking /
   Indexing — একবারে একটা সেকশন, শেষটা মনে রাখে।
   ============================================================ */

const KEY = "shopnoz_seo_pane";
const DEFAULT = "search";

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));

let current = DEFAULT;

function show(pane, remember = true) {
  const panes = $$("#seoBody [data-seo-pane]");
  const valid = panes.some((p) => p.dataset.seoPane === pane);
  const target = valid ? pane : DEFAULT;
  current = target;

  panes.forEach((p) => {
    const on = p.dataset.seoPane === target;
    p.hidden = !on;
    p.classList.toggle("active", on);
  });

  $$("#seoNav [data-seo-goto]").forEach((b) => {
    b.classList.toggle("active", b.dataset.seoGoto === target);
    b.setAttribute("aria-current", b.dataset.seoGoto === target ? "true" : "false");
  });

  if (remember) {
    try { localStorage.setItem(KEY, target); } catch (e) { /* ignore */ }
  }
}

function bind() {
  const nav = $("#seoNav");
  if (!nav) return;

  nav.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-seo-goto]");
    if (!btn) return;
    show(btn.dataset.seoGoto);
    const body = $("#seoBody");
    if (body && window.innerWidth < 980) body.scrollIntoView({ behavior: "smooth", block: "start" });
  });

  nav.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const items = $$("#seoNav [data-seo-goto]");
    const idx = items.findIndex((b) => b.dataset.seoGoto === current);
    if (idx === -1) return;
    e.preventDefault();
    const next = e.key === "ArrowDown" ? (idx + 1) % items.length : (idx - 1 + items.length) % items.length;
    items[next].focus();
    show(items[next].dataset.seoGoto);
  });

  document.addEventListener("admin:tab", (e) => {
    if ((e.detail || {}).tab !== "seo") return;
    let saved = "";
    try { saved = localStorage.getItem(KEY) || ""; } catch (err) { /* ignore */ }
    show(saved || current || DEFAULT, false);
  });

  let saved = "";
  try { saved = localStorage.getItem(KEY) || ""; } catch (e) { /* ignore */ }
  show(saved || DEFAULT, false);
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", bind);
} else {
  bind();
}
