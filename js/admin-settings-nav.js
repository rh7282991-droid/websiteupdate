/* ============================================================
   ShopNoz Admin — SETTINGS SUB-NAV
   ------------------------------------------------------------
   Settings ট্যাব খুললে বাঁ দিকে সেকশনের মেনু, ক্লিক করলে
   শুধু সেই সেকশনটা দেখা যায়। শেষ খোলা সেকশন মনে রাখে।
   ============================================================ */

const KEY = "shopnoz_settings_pane";
const DEFAULT_PANE = "store";

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));

let current = DEFAULT_PANE;

function panes() {
  return $$("#stBody [data-st-pane]");
}

function navButtons() {
  return $$("#stNav [data-st]");
}

function show(pane, remember = true) {
  const valid = panes().some((p) => p.dataset.stPane === pane);
  const target = valid ? pane : DEFAULT_PANE;
  current = target;

  panes().forEach((p) => {
    const on = p.dataset.stPane === target;
    p.hidden = !on;
    p.classList.toggle("active", on);
  });

  navButtons().forEach((b) => {
    b.classList.toggle("active", b.dataset.st === target);
    b.setAttribute("aria-current", b.dataset.st === target ? "true" : "false");
  });

  if (remember) {
    try { localStorage.setItem(KEY, target); } catch (e) { /* ignore */ }
  }

  /* সেকশনভেদে লেজি-লোড হওয়া মডিউলগুলো জাগিয়ে দিই */
  document.dispatchEvent(new CustomEvent("admin:settings-pane", { detail: { pane: target } }));
}

function bind() {
  const nav = $("#stNav");
  if (!nav) return;

  nav.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-st]");
    if (!btn) return;
    show(btn.dataset.st);
    /* মোবাইলে সেকশন বদলালে উপরে স্ক্রল */
    const body = $("#stBody");
    if (body && window.innerWidth < 900) {
      body.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  });

  /* কীবোর্ড: ↑ ↓ দিয়ে সেকশন বদল */
  nav.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const items = navButtons();
    const idx = items.findIndex((b) => b.dataset.st === current);
    if (idx === -1) return;
    e.preventDefault();
    const next = e.key === "ArrowDown" ? (idx + 1) % items.length : (idx - 1 + items.length) % items.length;
    items[next].focus();
    show(items[next].dataset.st);
  });

  /* অন্য ট্যাব থেকে "settings" খুললে আগের সেকশন দেখাই */
  document.addEventListener("admin:tab", (e) => {
    if ((e.detail || {}).tab !== "settings") return;
    let saved = "";
    try { saved = localStorage.getItem(KEY) || ""; } catch (err) { /* ignore */ }
    show(saved || current || DEFAULT_PANE, false);
  });

  /* সরাসরি কোনো সেকশনে যাওয়ার অনুরোধ (data-goto-settings="payments") */
  document.addEventListener("admin:open-settings", (e) => {
    const pane = String((e.detail || {}).pane || "");
    if (pane) show(pane);
  });
  $$("[data-open-settings]").forEach((el) =>
    el.addEventListener("click", () => show(el.dataset.openSettings))
  );

  let saved = "";
  try { saved = localStorage.getItem(KEY) || ""; } catch (e) { /* ignore */ }
  show(saved || DEFAULT_PANE, false);
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", bind);
} else {
  bind();
}
