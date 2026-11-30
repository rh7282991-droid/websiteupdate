/* ============================================================
   ShopNoz Admin — "Live notice" কার্ড
   ------------------------------------------------------------
   Settings → Storefront-এ ডান পাশে দেখায় সাইটে এখন কী নোটিশ
   চলছে, সাথে Edit / Delete।

   Edit   → উপরের ফর্মে লেখাটা বসিয়ে দেয় (তারপর Save চাপলেই হবে)
   Delete → নোটিশ বন্ধ করে খালি করে দেয়, সেভও করে ফেলে
   ============================================================ */

import { createAdminClient } from "./supabase-client.js";

const TOKEN_KEY = "shopnoz_admin_token";
const CARD_ID = "noticeLiveCard";

const $ = (s, r = document) => r.querySelector(s);
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
}[c]));

let db = null;

function client() {
  if (db) return db;
  let token = "";
  try { token = sessionStorage.getItem(TOKEN_KEY) || ""; } catch (e) { /* ignore */ }
  if (!token) return null;
  db = createAdminClient(token);
  return db;
}

function formEl() {
  return document.querySelector('.settings-form[data-key="notice"]');
}

function fmt(iso) {
  const d = iso ? new Date(iso) : null;
  if (!d || isNaN(d)) return "—";
  return d.toLocaleString("en-GB", {
    day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit"
  });
}

/* ---------------- render ---------------- */
function render(value, updatedAt, missing) {
  const body = $("#noticeLiveBody");
  const actions = $("#noticeLiveActions");
  if (!body) return;

  if (missing) {
    body.innerHTML = `<p class="nl-empty">নোটিশ সেটিং পড়া যাচ্ছে না।</p>`;
    if (actions) actions.hidden = true;
    return;
  }

  const text = String((value && value.text) || "").trim();
  const on = !!(value && (value.enabled === true || value.enabled === "true")) && !!text;

  if (!text && !on) {
    body.innerHTML = `<p class="nl-empty">এখন কোনো নোটিশ নেই — উপরের ফর্মে লিখে <b>Save notice</b> চাপুন।</p>`;
    if (actions) actions.hidden = true;
    return;
  }

  const chip = on
    ? `<span class="chip up">● LIVE</span>`
    : `<span class="chip">○ OFF</span>`;

  const bar = `<div class="nl-bar${on ? "" : " is-off"}">
      <span class="nl-dot"></span>
      <span class="nl-text">${esc(text || "— (লেখা খালি)")}</span>
    </div>`;

  body.innerHTML = `
    <div class="nl-status">${chip}<span class="nl-when">${esc(fmt(updatedAt))}</span></div>
    ${bar}
    <p class="nl-hint">${on
      ? "কাস্টমার সাইটের উপরে এই বারটাই দেখছে।"
      : "সেভ করা আছে, কিন্তু &ldquo;Show notice on storefront&rdquo; বন্ধ — তাই সাইটে দেখাচ্ছে না।"}</p>`;

  if (actions) actions.hidden = false;
}

async function load() {
  const body = $("#noticeLiveBody");
  if (!body) return;
  if (!body.dataset.ready) {
    body.innerHTML = `<p class="nl-empty">লোড হচ্ছে…</p>`;
  }

  const c = client();
  if (!c) {
    render(null, null, true);
    body.dataset.ready = "1";
    return;
  }

  try {
    const { data, error } = await c
      .from("site_settings")
      .select("value,updated_at")
      .eq("key", "notice")
      .maybeSingle();
    if (error) throw error;
    render(data && data.value, data && data.updated_at, false);
  } catch (err) {
    render(null, null, true);
    console.warn("[ShopNoz] notice live read failed:", err && err.message);
  }
  body.dataset.ready = "1";
}

/* ---------------- actions ---------------- */
function edit() {
  const form = formEl();
  if (!form) return;

  const textEl = form.querySelector('[data-field="text"]');
  const onEl = form.querySelector('[data-field="enabled"]');

  if (onEl) onEl.checked = true;
  if (textEl) {
    textEl.focus();
    textEl.select();
    try { textEl.scrollIntoView({ behavior: "smooth", block: "center" }); } catch (e) { /* ignore */ }
  }

  const msg = document.getElementById("msg-notice");
  if (msg) {
    msg.className = "msg span2";
    msg.textContent = "লেখাটা এখানে এনে দিয়েছি — বদলে Save notice চাপুন।";
  }
}

function remove() {
  const form = formEl();
  if (!form) return;

  if (!window.confirm("নোটিশটা মুছে ফেলবেন?\n\nসাইট থেকে বারটা সরে যাবে।")) return;

  const textEl = form.querySelector('[data-field="text"]');
  const onEl = form.querySelector('[data-field="enabled"]');
  if (textEl) textEl.value = "";
  if (onEl) onEl.checked = false;

  if (typeof form.requestSubmit === "function") form.requestSubmit();
  else form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));

  setTimeout(load, 700);
  setTimeout(load, 1600);
}

/* ---------------- wire ---------------- */
function bind() {
  const card = document.getElementById(CARD_ID);
  if (!card) return;

  if (!card.dataset.bound) {
    card.dataset.bound = "1";
    card.addEventListener("click", (e) => {
      if (e.target.closest("#noticeEditBtn")) { e.preventDefault(); edit(); }
      if (e.target.closest("#noticeDeleteBtn")) { e.preventDefault(); remove(); }
    });
  }

  /* নোটিশ সেভ হলেই কার্ডটা রিফ্রেশ */
  const form = formEl();
  if (form && !form.dataset.liveBound) {
    form.dataset.liveBound = "1";
    form.addEventListener("submit", () => {
      setTimeout(load, 700);
      setTimeout(load, 1600);
    });
  }

  load();
}

function boot() { bind(); }

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", boot);
} else {
  boot();
}

document.addEventListener("admin:ready", () => setTimeout(bind, 200));

document.addEventListener("click", (e) => {
  const t = e.target;
  if (t && t.closest && t.closest('[data-tab="settings"], [data-st-nav]')) {
    setTimeout(bind, 150);
  }
}, true);
