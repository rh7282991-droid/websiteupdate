/* ============================================================
   ShopNoz — abandoned cart capture
   ------------------------------------------------------------
   cart.html ও checkout.html-এ চলে। localStorage-এ একটি session_id
   রাখে, কার্ট বদলালে (2s debounce) বা চেকআউট খোলার সময়
   save_cart_snapshot RPC-তে কার্ট + চেকআউট ফর্মের সব তথ্য পাঠায়।
   অর্ডার COMPLETE হলে drop_cart_snapshot দিয়ে রো-টা মুছে দেয়।

   RPC না থাকলে / নেটওয়ার্ক ফেল করলে পুরোপুরি চুপ — UI কখনো আটকায় না।
   ============================================================ */

import { supabase, isSupabaseConfigured } from "./supabase-client.js";

const CART_KEY = "shopnoz_cart";
const SESSION_KEY = "shopnoz_cart_session";
const DOWN_KEY = "shopnoz_snapshot_rpc_down_v2";
const DEBOUNCE_MS = 2000;

let timer = null;
let lastPayload = "";
let stage = "cart";
let suppressUntil = 0;
let lastHadItems = false;

function currentStage() {
  const path = String(location.pathname || "").toLowerCase();
  if (path.indexOf("checkout") !== -1) return "checkout";
  /* cart পেজ ছাড়াও products/index-এ কার্টে যোগ হলে স্ন্যাপশট নেব */
  return "cart";
}

function readSessionId() {
  try {
    let id = localStorage.getItem(SESSION_KEY);
    if (!id || !/^[0-9a-zA-Z-]{8,64}$/.test(id)) {
      id = newSessionId();
      localStorage.setItem(SESSION_KEY, id);
    }
    return id;
  } catch (e) {
    return "";
  }
}

function newSessionId() {
  try {
    if (window.crypto && typeof window.crypto.randomUUID === "function") return window.crypto.randomUUID();
  } catch (e) { /* ignore */ }
  const rnd = () => Math.random().toString(16).slice(2, 10);
  return "sn-" + Date.now().toString(36) + "-" + rnd() + rnd();
}

function readCart() {
  try {
    const rows = JSON.parse(localStorage.getItem(CART_KEY) || "[]");
    return Array.isArray(rows) ? rows : [];
  } catch (e) {
    return [];
  }
}

function moneyNumber(text) {
  return parseInt(String(text == null ? "" : text).replace(/[^\d]/g, ""), 10) || 0;
}

/* ------------------------------------------------------------
   চেকআউট ফর্মে যা যা টাইপ করা হয়েছে — পুরোটা তুলে নিই।
   অর্ডার না করলেও Owner নাম/ফোন/ঠিকানা দেখে ফোন করতে পারবে।
   ------------------------------------------------------------ */
const CUSTOMER_FIELDS = {
  name:      "custName",
  phone:     "custPhone",
  alt_phone: "custAltPhone",
  email:     "custEmail",
  address:   "custAddress",
  division:  "custDivision",
  district:  "custDistrict",
  area:      "custUpazila",
  area2:     "custArea",
  postcode:  "custPostcode",
  note:      "custNote"
};

function fieldValue(id) {
  const el = document.getElementById(id);
  if (!el) return "";
  const v = String(el.value || "").trim();
  /* বিভাগ/জেলা সিলেক্টে placeholder অপশনের মান "" — তাই বাদ পড়ে */
  return v;
}

function customerInfo() {
  if (stage !== "checkout") return {};
  const out = {};
  Object.keys(CUSTOMER_FIELDS).forEach((key) => {
    const v = fieldValue(CUSTOMER_FIELDS[key]);
    if (v) out[key] = v.slice(0, 300);
  });
  /* area2 (ফ্রি-টেক্সট এলাকা) থাকলে সেটাই বেশি কাজে লাগে */
  if (out.area2) out.area = [out.area, out.area2].filter(Boolean).join(" / ").slice(0, 200);
  delete out.area2;
  return out;
}

function contactInfo() {
  const c = customerInfo();
  const parts = [];
  if (c.phone) parts.push(c.phone);
  if (c.email) parts.push(c.email);
  return parts.length ? parts.join(" | ").slice(0, 200) : null;
}

function buildSnapshot() {
  const cart = readCart();
  const items = cart.map((item) => ({
    product_id: item.productId || item.product_id || null,
    name: String(item.title || item.name || "").slice(0, 140),
    size: item.size && item.size !== "Select Size" ? String(item.size) : null,
    qty: Number(item.qty) || 1,
    price: moneyNumber(item.price),
    image: String(item.img || item.image || "").slice(0, 400)
  }));
  const subtotal = items.reduce((sum, i) => sum + i.price * i.qty, 0);
  return {
    session_id: readSessionId(),
    contact: contactInfo(),
    customer: customerInfo(),
    items,
    subtotal,
    stage
  };
}

/* RPC একবার না পেলে সেশনজুড়ে আর কল করা হয় না — কনসোল নয়েজ কমে */
function rpcDown() {
  try { return sessionStorage.getItem(DOWN_KEY) === "1"; } catch (e) { return false; }
}
function noteRpcResult(res) {
  if (!res || !res.error) return;
  const code = String(res.error.code || "");
  const status = Number(res.error.status || 0);
  if (code === "PGRST202" || code === "PGRST205" || code === "404" || status === 404) {
    try { sessionStorage.setItem(DOWN_KEY, "1"); } catch (e) { /* ignore */ }
  }
}

async function pushSnapshot(force) {
  /* অর্ডারের ঠিক পরে কার্ট ক্লিয়ার হতে ~1s লাগে — ওই ফাঁকে
     পুরনো আইটেম নিয়ে নতুন রো যেন না বসে */
  if (suppressUntil && Date.now() < suppressUntil) return;
  if (!isSupabaseConfigured || rpcDown()) return;
  const payload = buildSnapshot();
  if (!payload.session_id) return;

  /* খালি কার্ট → তালিকায় থাকার দরকার নেই, রো-টা মুছে দিই */
  if (!payload.items.length) {
    if (lastHadItems) dropSnapshot(payload.session_id);
    lastHadItems = false;
    lastPayload = "";
    return;
  }

  const fingerprint = JSON.stringify([
    payload.stage, payload.contact, payload.customer, payload.items, payload.subtotal
  ]);
  if (!force && fingerprint === lastPayload) return;
  lastPayload = fingerprint;
  lastHadItems = true;

  try {
    /* ⚠️ RPC-এর সিগনেচার: save_cart_snapshot(payload jsonb) — একটাই আর্গুমেন্ট */
    const res = await supabase.rpc("save_cart_snapshot", { payload });
    noteRpcResult(res);
  } catch (e) {
    /* চুপ — অ্যাবান্ডনড কার্ট ব্যর্থ হলে ইউজার টের পাবে না */
  }
}

function schedule(force) {
  clearTimeout(timer);
  timer = setTimeout(() => pushSnapshot(force), DEBOUNCE_MS);
}

/* ------------------------------------------------------------
   অর্ডার COMPLETE হলে কার্টটি তালিকা থেকে সম্পূর্ণ মুছে যায়।
   কোনো "recover" ধারণা নেই।
   ------------------------------------------------------------ */
async function dropSnapshot(sessionId) {
  if (!isSupabaseConfigured || !sessionId) return;
  try {
    const res = await supabase.rpc("drop_cart_snapshot", { p_session_id: sessionId });
    if (res && res.error) {
      const code = String(res.error.code || "");
      /* নতুন RPC এখনো তৈরি হয়নি — পুরনো mark_cart_recovered দিয়ে
         লুকিয়ে ফেলি (Admin তালিকা recovered রো দেখায় না)। */
      if (code === "PGRST202" || code === "PGRST205" || Number(res.error.status || 0) === 404) {
        await supabase.rpc("mark_cart_recovered", { p_session_id: sessionId });
      }
    }
  } catch (e) {
    /* চুপ — শুধু তালিকা পরিষ্কার করা, অর্ডার কোনোভাবেই আটকাবে না */
  }
}

async function finishCartAfterOrder() {
  suppressUntil = Date.now() + 5000;
  const sessionId = readSessionId();

  /* পরের কার্টটা যেন আলাদা রো হিসেবে জমা হয় */
  try { localStorage.setItem(SESSION_KEY, newSessionId()); } catch (e) { /* ignore */ }
  lastPayload = "";
  lastHadItems = false;

  await dropSnapshot(sessionId);
}

/* চেকআউটে যেকোনো ফিল্ডে টাইপ করলে ২ সেকেন্ড পরে স্ন্যাপশট আপডেট হয় —
   নাম, ঠিকানা, নোট সবই Owner-এর কাছে জমা থাকে। */
function knownContactChanged(event) {
  const id = event && event.target && event.target.id;
  if (!id) return;
  if (CUSTOMER_FIELDS_VALUES.indexOf(id) !== -1) schedule(false);
}
const CUSTOMER_FIELDS_VALUES = Object.keys(CUSTOMER_FIELDS).map((k) => CUSTOMER_FIELDS[k]);

function boot() {
  /* পুরনো ভার্সনে RPC 404 হয়ে "down" ফ্ল্যাগ বসে থাকত — সেটা পরিষ্কার করি */
  try { sessionStorage.removeItem("shopnoz_snapshot_rpc_down"); } catch (e) { /* ignore */ }

  stage = currentStage();
  if (!stage) return;

  readSessionId();
  schedule(true);

  document.addEventListener("shopnoz:cart-updated", () => schedule(false));
  window.addEventListener("storage", (event) => {
    if (event.key === CART_KEY || event.key === null) schedule(false);
  });

  if (stage === "checkout") {
    document.addEventListener("input", knownContactChanged, true);
    document.addEventListener("change", knownContactChanged, true);
  }

  /* অর্ডার COMPLETE → কার্টটি তালিকা থেকে মুছে যায় (recover বলে কিছু নেই) */
  document.addEventListener("shopnoz:order-placed", () => {
    finishCartAfterOrder();
  });

  /* চেকআউট ছেড়ে যাওয়ার সময় শেষ অবস্থাটা রেখে দেওয়া */
  window.addEventListener("pagehide", () => {
    try { pushSnapshot(true); } catch (e) { /* ignore */ }
  });
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", boot);
} else {
  boot();
}
