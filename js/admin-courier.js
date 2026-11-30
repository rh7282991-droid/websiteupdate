/* ============================================================
   ShopNoz Admin — COURIER (order drawer integration)
   ------------------------------------------------------------
   • Couriers tab: কনফিগ কার্ড, edit drawer, payload dry-run, booking log
   • Order drawer-এ কুরিয়ার বুকিং + ম্যানুয়াল ট্র্যাকিং ফলব্যাক
   • আসল API কল হয় Edge Function `courier-book` থেকে — কী ব্রাউজারে
     লেখা/লগ করা হয় না; শুধু শেষ ৪ অক্ষর মাস্ক করে দেখানো হয়
   • টেবিল/ফাংশন না থাকলে প্যানেল ভাঙে না — setup note দেখায়
   ============================================================ */

import { createAdminClient } from "./supabase-client.js";

const TOKEN_KEY = "shopnoz_admin_token";
const SQL_HINT = "supabase/feat-courier-api.sql রান করুন";
const DEPLOY_CMD = "npx supabase functions deploy courier-book --no-verify-jwt";

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const fmtTime = (v) => {
  const d = v ? new Date(v) : null;
  if (!d || isNaN(d)) return "—";
  return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short" }) + " · " +
    d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
};

const hostOf = (url) => {
  const s = String(url || "").trim();
  if (!s) return "";
  try { return new URL(s).host; } catch (e) { return s.replace(/^https?:\/\//i, "").split("/")[0]; }
};

/* শেষ ৪ অক্ষর ছাড়া কিছুই কখনো DOM-এ যায় না */
const maskKey = (v) => {
  const s = String(v || "");
  return s ? "••••" + s.slice(-4) : "";
};

const statusChip = (s) => {
  const k = String(s || "").toLowerCase();
  if (k === "booked") return "up";
  if (k === "pending") return "warn";
  if (k === "failed") return "bad";
  return "";
};

const BOOK_ERRORS = {
  NO_ADMIN_TOKEN: "অ্যাডমিন টোকেন নেই — লগআউট করে আবার লগইন করুন।",
  INVALID_SESSION: "সেশন মেয়াদোত্তীর্ণ — আবার লগইন করুন।",
  NOT_ADMIN: "এই অ্যাকাউন্ট অ্যাডমিন নয়।",
  MISSING_PARAMS: "অর্ডার নম্বর বা কুরিয়ার নির্বাচন করা হয়নি।",
  ORDER_NOT_FOUND: "এই অর্ডার নম্বরটি সার্ভারে পাওয়া যায়নি।",
  ORDER_CLOSED: "অর্ডারটি বন্ধ / ডেলিভারড — নতুন বুকিং সম্ভব নয়।",
  COURIER_NOT_CONFIGURED: "এই কুরিয়ারের API কনফিগ সেভ করা হয়নি।",
  COURIER_DISABLED: "এই কুরিয়ারের API বন্ধ আছে — Edit থেকে চালু করুন।",
  MISSING_API_BASE: "API base URL দেওয়া হয়নি।",
  BOOKING_FAILED: "কুরিয়ার বুকিং ব্যর্থ — নিচের রেসপন্স দেখুন।",
  UNEXPECTED: "সার্ভারে অপ্রত্যাশিত সমস্যা — আবার চেষ্টা করুন।",
  FUNCTION_MISSING: "Edge Function ডিপ্লয় করা হয়নি। টার্মিনালে চালান: " + DEPLOY_CMD,
  METHOD_NOT_ALLOWED: "অনুরোধের মেথড ভুল (শুধু POST)।"
};

const state = {
  db: null,
  couriers: [],
  creds: {},
  missingCouriers: false,
  missingCreds: false,
  missingBookings: false,
  loaded: false,
  pane: "list",
  loadToken: 0,
  editingId: null,
  previewId: null,
  bookings: [],
  bFilter: "all",
  bookingsToken: 0,
  drawerOrder: null
};

/* ------------------------- helpers ------------------------- */
function getDb() {
  if (state.db) return state.db;
  let token = "";
  try { token = sessionStorage.getItem(TOKEN_KEY) || ""; } catch (e) { /* private mode */ }
  if (!token) return null;
  state.db = createAdminClient(token);
  return state.db;
}

function toast(text, kind) {
  document.dispatchEvent(new CustomEvent("admin:toast", { detail: { text, kind } }));
}

function isMissing(err) {
  if (!err) return false;
  const code = String(err.code || "");
  const msg = String(err.message || "");
  return code === "PGRST205" || code === "PGRST202" || code === "42P01" || code === "42883" ||
    code === "42703" || /could not find the table|relation .* does not exist|column .* does not exist|function .* does not exist|schema cache/i.test(msg);
}

function isMissingColumn(err) {
  if (!err) return false;
  return String(err.code || "") === "PGRST204" ||
    /column .* does not exist|could not find the '.*' column|schema cache/i.test(String(err.message || ""));
}

function flash(sel, text, kind) {
  const el = $(sel);
  if (!el) return;
  /* span2 ইত্যাদি layout ক্লাস রেখে দিই, শুধু state ক্লাস বদলাই */
  const extra = String(el.className || "").split(/\s+/)
    .filter((c) => c && c !== "msg" && c !== "ok" && c !== "err").join(" ");
  el.className = "msg" + (extra ? " " + extra : "") + (kind ? " " + kind : "");
  el.textContent = text || "";
}

function setSetup(text) {
  const el = $("#crSetup");
  if (!el) return;
  el.hidden = !text;
  el.innerHTML = text || "";
}

/* ---------- সাব-মেনু প্যান (তালিকা / নতুন / বুকিং) ---------- */
function setPane(name) {
  const pane = ["list", "add", "bookings"].includes(name) ? name : "list";
  state.pane = pane;

  $$("[data-cr-pane]").forEach((p) => {
    const on = p.dataset.crPane === pane;
    p.hidden = !on;
    p.classList.toggle("active", on);
  });

  $$("#crNav [data-cr-goto]").forEach((b) => {
    b.classList.toggle("active", b.dataset.crGoto === pane);
  });

  if (pane === "bookings") loadBookings();
  const body = $("#crBody");
  if (body && window.innerWidth < 980) body.scrollIntoView({ behavior: "smooth", block: "start" });
}

function showList() { setPane("list"); }
function showBookings() { setPane("bookings"); }

/* ------------------------- data ------------------------- */
async function loadCouriers(force) {
  /* এই ট্যাবে আর API কার্ড নেই — শুধু অর্ডার ড্রয়ারের বুকিং ব্লক ব্যবহার করে */
  if (!$("#crCards")) { state.loaded = true; return; }
  const db = getDb();
  if (!db) {
    setSetup("অ্যাডমিন সেশন নেই — আবার লগইন করুন।");
    return;
  }
  if (state.loaded && !force) return;

  const token = ++state.loadToken;
  let res = await db.from("couriers")
    .select("id,name,phone,tracking_url_template,active")
    .order("name", { ascending: true });

  if (res.error && isMissingColumn(res.error)) {
    /* পুরনো couriers টেবিল — template কলাম ছাড়া */
    res = await db.from("couriers").select("id,name,phone,active").order("name", { ascending: true });
  }

  if (res.error) {
    state.missingCouriers = true;
    state.couriers = [];
    state.creds = {};
    setSetup("<b>কুরিয়ার ডেটা পাওয়া যায়নি।</b> Supabase SQL Editor-এ <code>" + SQL_HINT + "</code>।<br><small>" + esc(res.error.message || "") + "</small>");
    renderCards();
    return;
  }
  if (token !== state.loadToken) return;

  state.missingCouriers = false;
  state.couriers = res.data || [];

  const credRes = await db.from("courier_credentials")
    .select("courier_id,api_base,auth_type,auth_header,api_key,api_secret,store_id,booking_path,booking_method,payload_template,tracking_path,test_path,enabled,notes,last_test_at,last_test_ok,last_test_message,updated_at");

  if (token !== state.loadToken) return;

  if (credRes.error) {
    state.missingCreds = true;
    state.creds = {};
  } else {
    state.missingCreds = false;
    state.creds = {};
    (credRes.data || []).forEach((row) => { if (row && row.courier_id) state.creds[row.courier_id] = row; });
  }

  state.loaded = true;
  setSetup(state.missingCreds
    ? "<b>courier_credentials টেবিল পাওয়া যায়নি।</b> Supabase SQL Editor-এ <code>" + SQL_HINT + "</code>। তখন পর্যন্ত শুধু কুরিয়ার তালিকা দেখাবে।"
    : "");
  renderCards();
}

function renderCards() {
  const host = $("#crCards");
  if (!host) return;

  host.innerHTML = state.couriers.map((c) => {
    const cred = state.creds[c.id] || {};
    const enabled = !!cred.enabled;
    const key = maskKey(cred.api_key);
    const secret = maskKey(cred.api_secret);
    const base = hostOf(cred.api_base);
    const last = cred.last_test_at
      ? fmtTime(cred.last_test_at) + " · " + (cred.last_test_ok ? "সফল" : "ব্যর্থ")
      : "—";

    const initial = String(c.name || "?").trim().charAt(0).toUpperCase();
    const ready = !!(base && key && secret);
    const statusText = enabled ? "সংযোগ চালু" : "সংযোগ নেই";

    return `<article class="cr-card2 ${enabled ? "is-on" : "is-off"}${c.active === false ? " is-inactive" : ""}">
      <div class="cr2-head">
        <span class="cr2-logo" aria-hidden="true">${esc(initial)}</span>
        <div class="cr2-id">
          <h4>${esc(c.name || "—")}</h4>
          <span class="cr2-phone">${esc(c.phone || "ফোন নেই")}</span>
        </div>
        <span class="cr2-state"><i class="cr2-dot"></i>${statusText}</span>
      </div>

      <div class="cr2-pills">
        <span class="cr2-pill ${base ? "ok" : ""}">${base ? "✓" : "–"} Base</span>
        <span class="cr2-pill ${key ? "ok" : ""}">${key ? "✓" : "–"} API key</span>
        <span class="cr2-pill ${secret ? "ok" : ""}">${secret ? "✓" : "–"} Secret</span>
      </div>

      <p class="cr2-last">
        <span>সর্বশেষ টেস্ট</span>
        <b class="${cred.last_test_at ? (cred.last_test_ok ? "cr-ok" : "cr-bad") : ""}">${esc(last)}</b>
      </p>

      ${c.active === false ? `<p class="cr2-warn">কুরিয়ার inactive — অর্ডার ড্রয়ারের তালিকায় আসবে না।</p>` : ""}
      ${state.missingCreds ? `<p class="cr2-warn">কনফিগ টেবিল নেই — Edit কাজ করবে না।</p>` : ""}

      <div class="cr2-actions">
        <button class="btn ${ready ? "ghost" : "gold"} tiny" type="button" data-cr-edit="${esc(c.id)}">${ready ? "কনফিগ" : "সংযোগ করুন"}</button>
        <button class="btn ghost tiny" type="button" data-cr-preview="${esc(c.id)}">Payload</button>
        <button class="btn ghost tiny" type="button" data-cr-bookings="${esc(c.id)}">Bookings</button>
      </div>
    </article>`;
  }).join("");

  const empty = $("#crCardsEmpty");
  if (empty) empty.hidden = state.couriers.length > 0;

  $$("[data-cr-edit]").forEach((b) => b.addEventListener("click", () => openEdit(b.dataset.crEdit)));
  $$("[data-cr-preview]").forEach((b) => b.addEventListener("click", () => openPreview(b.dataset.crPreview)));
  $$("[data-cr-bookings]").forEach((b) => b.addEventListener("click", () => openBookings()));
}

function courierById(id) {
  return state.couriers.find((c) => String(c.id) === String(id)) || null;
}

/* ------------------------- edit drawer ------------------------- */
function setVal(sel, v) {
  const el = $(sel);
  if (el) el.value = v == null ? "" : String(v);
}

function openEdit(id) {
  const courier = courierById(id);
  if (!courier) { toast("কুরিয়ার পাওয়া যায়নি", "err"); return; }

  const cred = state.creds[courier.id] || {};
  state.editingId = courier.id;

  $("#crEditTitle").textContent = (courier.name || "কুরিয়ার") + " — API কনফিগ";
  setVal("#crPhone", courier.phone);
  setVal("#crTrackingTemplate", courier.tracking_url_template);
  setVal("#crApiBase", cred.api_base);
  setVal("#crAuthType", cred.auth_type || "header");
  setVal("#crAuthHeader", cred.auth_header || "Api-Key");
  setVal("#crStoreId", cred.store_id);
  setVal("#crBookingPath", cred.booking_path || "/api/orders");
  setVal("#crBookingMethod", cred.booking_method || "POST");
  setVal("#crTrackingPath", cred.tracking_path || "data.consignment_id");
  setVal("#crTestPath", cred.test_path);
  setVal("#crNotes", cred.notes);

  const en = $("#crEnabled");
  if (en) en.checked = !!cred.enabled;

  const key = $("#crApiKey");
  if (key) {
    key.value = "";
    key.placeholder = cred.api_key ? maskKey(cred.api_key) + " — খালি রাখলে অপরিবর্তিত" : "API key দিন";
  }
  const secret = $("#crApiSecret");
  if (secret) {
    secret.value = "";
    secret.placeholder = cred.api_secret ? maskKey(cred.api_secret) + " — খালি রাখলে অপরিবর্তিত" : "API secret (ঐচ্ছিক)";
  }

  const ta = $("#crPayload");
  if (ta) {
    try { ta.value = JSON.stringify(cred.payload_template || {}, null, 2); }
    catch (e) { ta.value = "{}"; }
  }
  const err = $("#crPayloadErr");
  if (err) { err.hidden = true; err.textContent = ""; }
  flash("#crEditMsg", "");

  const modal = $("#crEditModal");
  if (modal) modal.hidden = false;
}

function closeEdit() {
  const modal = $("#crEditModal");
  if (modal) modal.hidden = true;
  /* সিক্রেট DOM-এ ফেলে রাখা হয় না */
  const key = $("#crApiKey"); if (key) key.value = "";
  const secret = $("#crApiSecret"); if (secret) secret.value = "";
  state.editingId = null;
}

function readPayload() {
  const ta = $("#crPayload");
  const err = $("#crPayloadErr");
  const raw = String((ta && ta.value) || "").trim();
  if (!raw) {
    if (err) { err.hidden = true; err.textContent = ""; }
    return {};
  }
  try {
    const parsed = JSON.parse(raw);
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("JSON object হতে হবে");
    if (err) { err.hidden = true; err.textContent = ""; }
    return parsed;
  } catch (e) {
    if (err) {
      err.hidden = false;
      err.textContent = "payload_template বৈধ JSON নয়: " + (e.message || "syntax error");
    }
    return null;
  }
}

async function saveCred(e) {
  e.preventDefault();
  if (!state.editingId) return;

  const payload = readPayload();
  if (payload === null) {
    flash("#crEditMsg", "JSON ঠিক করুন — সেভ করা হয়নি।", "err");
    return;
  }

  const db = getDb();
  if (!db) { flash("#crEditMsg", "অ্যাডমিন সেশন নেই — আবার লগইন করুন।", "err"); return; }

  const base = String($("#crApiBase").value || "").trim();
  if (base && !/^https?:\/\//i.test(base)) {
    flash("#crEditMsg", "API base URL https:// দিয়ে শুরু হতে হবে।", "err");
    return;
  }

  const id = state.editingId;
  const old = state.creds[id] || {};
  const keyInput = String($("#crApiKey").value || "");
  const secretInput = String($("#crApiSecret").value || "");

  const row = {
    courier_id: id,
    api_base: base || null,
    auth_type: String($("#crAuthType").value || "header"),
    auth_header: String($("#crAuthHeader").value || "").trim() || "Api-Key",
    api_key: keyInput ? keyInput : (old.api_key || null),
    api_secret: secretInput ? secretInput : (old.api_secret || null),
    store_id: String($("#crStoreId").value || "").trim() || null,
    booking_path: String($("#crBookingPath").value || "").trim() || "/api/orders",
    booking_method: String($("#crBookingMethod").value || "POST").toUpperCase(),
    payload_template: payload,
    tracking_path: String($("#crTrackingPath").value || "").trim() || "data.consignment_id",
    test_path: String($("#crTestPath").value || "").trim() || null,
    enabled: !!($("#crEnabled") && $("#crEnabled").checked),
    notes: String($("#crNotes").value || "").trim() || null,
    updated_at: new Date().toISOString()
  };
  /* আগের টেস্ট-স্ট্যাটাস হারাবে না */
  ["last_test_at", "last_test_ok", "last_test_message"].forEach((k) => {
    if (old[k] !== undefined) row[k] = old[k];
  });

  const btn = $("#crSaveBtn");
  if (btn) { btn.disabled = true; btn.textContent = "সেভ হচ্ছে…"; }
  flash("#crEditMsg", "সেভ হচ্ছে…");

  try {
    const { error } = await db.from("courier_credentials").upsert(row, { onConflict: "courier_id" });
    if (error) throw error;

    /* couriers টেবিলের phone / tracking template */
    const patch = {
      phone: String($("#crPhone").value || "").trim() || null,
      tracking_url_template: String($("#crTrackingTemplate").value || "").trim() || null
    };
    const cRes = await db.from("couriers").update(patch).eq("id", id);
    if (cRes.error) {
      if (isMissingColumn(cRes.error)) {
        await db.from("couriers").update({ phone: patch.phone }).eq("id", id);
        toast("tracking_url_template কলাম নেই — শুধু ফোন সেভ হয়েছে", "err");
      } else {
        toast("কুরিয়ার তথ্য সেভ ব্যর্থ: " + (cRes.error.message || ""), "err");
      }
    }

    const merged = Object.assign({}, old, row);
    state.creds[id] = merged;
    const courier = courierById(id);
    if (courier) {
      courier.phone = patch.phone;
      if (!cRes.error) courier.tracking_url_template = patch.tracking_url_template;
    }

    /* ইনপুট থেকে সিক্রেট মুছুন, তারপর DOM গোছান */
    const keyEl = $("#crApiKey"); if (keyEl) keyEl.value = "";
    const secEl = $("#crApiSecret"); if (secEl) secEl.value = "";

    renderCards();
    flash("#crEditMsg", "সেভ হয়েছে।", "ok");
    toast("কুরিয়ার কনফিগ সেভ হয়েছে", "ok");
    setTimeout(closeEdit, 500);
  } catch (err) {
    if (isMissing(err) || state.missingCreds) {
      setSetup("<b>courier_credentials টেবিল পাওয়া যায়নি।</b> Supabase SQL Editor-এ <code>" + SQL_HINT + "</code>।");
      flash("#crEditMsg", "টেবিল নেই — " + SQL_HINT + "।", "err");
    } else {
      flash("#crEditMsg", "সেভ ব্যর্থ: " + (err.message || "unknown"), "err");
    }
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = "সেভ করুন"; }
  }
}

/* ------------------------- dry-run preview ------------------------- */
async function openPreview(id) {
  const courier = courierById(id);
  if (!courier) { toast("কুরিয়ার পাওয়া যায়নি", "err"); return; }
  state.previewId = id;

  $("#crPreviewTitle").textContent = (courier.name || "কুরিয়ার") + " — payload preview";
  const out = $("#crPreviewOut");
  if (out) { out.hidden = true; out.textContent = ""; }
  flash("#crPreviewMsg", "");
  const modal = $("#crPreviewModal");
  if (modal) modal.hidden = false;

  const sel = $("#crPreviewOrder");
  const inp = $("#crPreviewOrderInput");
  if (sel) sel.innerHTML = `<option value="">লোড হচ্ছে…</option>`;

  const db = getDb();
  if (!db) { flash("#crPreviewMsg", "অ্যাডমিন সেশন নেই — আবার লগইন করুন।", "err"); return; }

  let rows = [];
  try {
    const res = await db.from("orders").select("order_no,status")
      .order("created_at", { ascending: false }).limit(10);
    if (!res.error) rows = (res.data || []).filter((o) => o && o.order_no);
  } catch (e) { /* table missing → sample */ }

  if (!rows.length) {
    if (sel) { sel.hidden = true; sel.innerHTML = ""; }
    if (inp) { inp.hidden = false; inp.value = inp.value || "SN-SAMPLE-0001"; }
    flash("#crPreviewMsg", "কোনো অর্ডার পাওয়া যায়নি — একটি নমুনা অর্ডার নম্বর দিয়ে চেষ্টা করুন (সার্ভার ORDER_NOT_FOUND দিতে পারে)।", "err");
    return;
  }

  if (sel) {
    sel.hidden = false;
    sel.innerHTML = rows.map((o) => `<option value="${esc(o.order_no)}">${esc(o.order_no)} · ${esc(o.status || "—")}</option>`).join("");
  }
  if (inp) { inp.hidden = true; inp.value = ""; }
  flash("#crPreviewMsg", "");
}

async function runPreview() {
  if (!state.previewId) return;
  const sel = $("#crPreviewOrder");
  const inp = $("#crPreviewOrderInput");
  const orderNo = String((sel && !sel.hidden ? sel.value : (inp ? inp.value : "")) || "").trim();
  if (!orderNo) { flash("#crPreviewMsg", "টেস্ট অর্ডার বেছে নিন।", "err"); return; }

  const btn = $("#crPreviewRun");
  if (btn) { btn.disabled = true; btn.textContent = "তৈরি হচ্ছে…"; }
  flash("#crPreviewMsg", "payload তৈরি হচ্ছে…");
  const out = $("#crPreviewOut");
  if (out) { out.hidden = true; out.textContent = ""; }

  try {
    const res = await callBook({ order_no: orderNo, courier_id: state.previewId, dry_run: true });
    if (res && res.ok && res.dry_run) {
      const text = "POST endpoint: " + (res.endpoint || "—") + "\n\n" + JSON.stringify(res.payload || {}, null, 2);
      if (out) { out.textContent = text; out.hidden = false; }
      flash("#crPreviewMsg", "প্রিভিউ তৈরি হয়েছে — কুরিয়ারে কিছু পাঠানো হয়নি।", "ok");
    } else {
      const d = describe(res);
      flash("#crPreviewMsg", d.text, "err");
      if (out && res && (res.response !== undefined || res.message)) {
        out.textContent = typeof res.response === "string" ? res.response : JSON.stringify(res.response !== undefined ? res.response : res, null, 2);
        out.hidden = false;
      }
    }
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = "Preview payload"; }
  }
}

/* ------------------------- edge function call ------------------------- */
async function callBook(payload) {
  const db = getDb();
  if (!db) return { ok: false, error: "NO_ADMIN_TOKEN" };

  let res;
  try {
    res = await db.functions.invoke("courier-book", { body: payload });
  } catch (err) {
    return { ok: false, error: "FUNCTION_MISSING", message: String((err && err.message) || err) };
  }

  if (!res || !res.error) return (res && res.data) || { ok: false, error: "UNEXPECTED" };

  const err = res.error;
  let status = 0;
  let body = null;
  const ctx = err && err.context;

  if (ctx) {
    status = Number(ctx.status || 0) || 0;
    try { if (typeof ctx.clone === "function") body = await ctx.clone().json(); } catch (e) { /* not json */ }
    if (!body) {
      try { if (typeof ctx.clone === "function") body = await ctx.clone().text(); } catch (e) { /* ignore */ }
    }
  }

  if (body && typeof body === "object" && body.error) return body;
  if (body && typeof body === "string") {
    try {
      const parsed = JSON.parse(body);
      if (parsed && parsed.error) return parsed;
    } catch (e) { /* keep text */ }
  }

  const name = String((err && err.name) || "");
  const msg = String((err && err.message) || "");
  if (status === 404 || /FunctionsFetchError|Failed to send a request|404|not found/i.test(name + " " + msg)) {
    return { ok: false, error: "FUNCTION_MISSING", message: msg || name };
  }
  return { ok: false, error: "UNEXPECTED", message: msg || name, response: body || undefined };
}

function describe(res) {
  if (!res) return { code: "", text: "অজানা সমস্যা — আবার চেষ্টা করুন।" };
  const code = String(res.error || "UNEXPECTED");
  return { code, text: BOOK_ERRORS[code] || ("বুকিং ব্যর্থ (" + code + ")।"), raw: res };
}

/* ------------------------- bookings log ------------------------- */
async function openBookings() {
  showBookings();
  await loadBookings();
}

async function loadBookings() {
  const db = getDb();
  if (!db) {
    const setup = $("#crBookingsSetup");
    if (setup) { setup.hidden = false; setup.textContent = "অ্যাডমিন সেশন নেই — আবার লগইন করুন।"; }
    return;
  }

  const token = ++state.bookingsToken;
  const res = await db.from("courier_bookings").select("*")
    .order("created_at", { ascending: false }).limit(30);
  if (token !== state.bookingsToken) return;

  const setup = $("#crBookingsSetup");
  if (res.error) {
    state.missingBookings = true;
    state.bookings = [];
    if (setup) {
      setup.hidden = false;
      setup.innerHTML = "<b>courier_bookings টেবিল পাওয়া যায়নি।</b> Supabase SQL Editor-এ <code>" + SQL_HINT + "</code>।<br><small>" + esc(res.error.message || "") + "</small>";
    }
    renderBookings();
    return;
  }

  state.missingBookings = false;
  state.bookings = res.data || [];
  if (setup) { setup.hidden = true; setup.innerHTML = ""; }
  renderBookings();
}

function renderBookings() {
  const body = $("#crBookingsRows");
  if (!body) return;

  const rows = state.bookings.filter((b) => state.bFilter === "all" || String(b.status || "") === state.bFilter);

  body.innerHTML = rows.map((b) => `<tr class="cr-row" data-cr-booking="${esc(b.id)}" title="Request / response দেখুন">
      <td class="code">${esc(b.order_no || "—")}</td>
      <td class="small">${esc(b.courier_name || "—")}</td>
      <td><span class="chip ${statusChip(b.status)}">${esc(b.status || "—")}</span></td>
      <td class="small">${esc(b.tracking_code || "—")}</td>
      <td class="small">${esc(fmtTime(b.created_at))}</td>
      <td class="small cr-err-cell">${esc(b.error || "")}</td>
    </tr>`).join("");

  const empty = $("#crBookingsEmpty");
  if (empty) empty.hidden = rows.length > 0;

  $$("[data-cr-booking]").forEach((tr) => tr.addEventListener("click", () => openBookingDetail(tr.dataset.crBooking)));
}

function openBookingDetail(id) {
  const b = state.bookings.find((x) => String(x.id) === String(id));
  if (!b) return;

  $("#crBookingTitle").textContent = "বুকিং · " + (b.order_no || b.id);
  const meta = $("#crBookingMeta");
  if (meta) {
    meta.textContent = [b.courier_name || "—", b.status || "—", fmtTime(b.created_at), b.tracking_code ? "tracking " + b.tracking_code : ""]
      .filter(Boolean).join(" · ");
  }
  const err = $("#crBookingError");
  if (err) {
    err.hidden = !b.error;
    err.textContent = b.error || "";
    err.className = "msg cr-err" + (b.error ? "" : "");
  }
  const req = $("#crBookingReq");
  if (req) req.textContent = b.request == null ? "—" : pretty(b.request);
  const res = $("#crBookingRes");
  if (res) res.textContent = b.response == null ? "—" : pretty(b.response);

  const modal = $("#crBookingModal");
  if (modal) modal.hidden = false;
}

function pretty(v) {
  if (typeof v === "string") {
    try { return JSON.stringify(JSON.parse(v), null, 2); } catch (e) { return v; }
  }
  try { return JSON.stringify(v, null, 2); } catch (e) { return String(v); }
}

/* ------------------------- order drawer block ------------------------- */
function drawerCouriers() {
  return state.couriers.filter((c) => c.active !== false);
}

function fillDrawerCouriers() {
  const sel = $("#crBookCourier");
  if (!sel) return;
  const current = sel.value;
  const list = drawerCouriers();
  sel.innerHTML = `<option value="">— কুরিয়ার বাছুন —</option>` +
    list.map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join("");
  if (current) sel.value = current;
}

function mountDrawerBlock(order) {
  /* অর্ডার ড্রয়ারে কুরিয়ার + ট্র্যাকিং আগেই এক সেট আছে (admin-content.js),
     তাই এখানে দ্বিতীয় ব্লক আর বসানো হয় না — ডুপ্লিকেট ড্রপডাউন ছিল */
  return;
  state.drawerOrder = order;
  const body = $("#orderModalBody");
  if (!body || !order) return;

  const old = $("#crBookBlock");
  if (old) old.remove();

  const wrap = document.createElement("div");
  wrap.id = "crBookBlock";
  wrap.className = "cr-book-block";
  wrap.innerHTML = `
    <h4 class="od-title">কুরিয়ার API বুকিং</h4>
    <div class="od-grid">
      <div class="od-box">
        <label class="field"><span>কুরিয়ার (API)</span>
          <select id="crBookCourier"><option value="">লোড হচ্ছে…</option></select>
        </label>
        <div class="od-actions">
          <button id="crBookBtn" class="btn gold tiny" type="button">Book courier</button>
          <button id="crBookPreviewBtn" class="btn ghost tiny" type="button">Preview</button>
        </div>
        <p id="crBookStatus" class="muted-sm cr-status-line"></p>
        <p id="crBookMsg" class="msg"></p>
        <details id="crBookRawWrap" class="cr-details" hidden>
          <summary>সার্ভার রেসপন্স</summary>
          <pre id="crBookRaw" class="cr-pre"></pre>
        </details>
      </div>
      <div class="od-box">
        <label class="field"><span>ম্যানুয়াল ট্র্যাকিং কোড</span>
          <input id="crManualTracking" placeholder="consignment / tracking id" autocomplete="off">
        </label>
        <div class="od-actions">
          <button id="crManualSave" class="btn ghost tiny" type="button">কোড সেভ করুন</button>
        </div>
        <p id="crManualMsg" class="msg"></p>
        <p class="ct-note">API বুকিং ব্যর্থ হলে কুরিয়ারের কোড হাতে বসিয়ে সেভ করুন — status shipped হয়ে যাবে।</p>
      </div>
    </div>`;
  body.appendChild(wrap);

  fillDrawerCouriers();
  if (!state.loaded && !state.missingCouriers) {
    loadCouriers().then(() => { fillDrawerCouriers(); hydrateDrawerOrder(); });
  } else if (state.missingCouriers) {
    flash("#crBookMsg", "কুরিয়ার টেবিল নেই — " + SQL_HINT + "।", "err");
  }

  const btn = $("#crBookBtn");
  if (btn) btn.addEventListener("click", () => bookOrder(order));
  const pv = $("#crBookPreviewBtn");
  if (pv) pv.addEventListener("click", () => {
    const sel = $("#crBookCourier");
    const id = sel ? sel.value : "";
    if (!id) { flash("#crBookMsg", "আগে কুরিয়ার বাছুন।", "err"); return; }
    openPreview(id);
  });
  const save = $("#crManualSave");
  if (save) save.addEventListener("click", () => saveManual(order));

  hydrateDrawerOrder();
}

async function hydrateDrawerOrder() {
  const order = state.drawerOrder;
  const db = getDb();
  if (!order || !order.id || !db) return;
  const statusEl = $("#crBookStatus");
  const manual = $("#crManualTracking");
  if (!statusEl) return;

  try {
    const { data, error } = await db.from("orders")
      .select("courier_name,tracking_code")
      .eq("id", order.id).limit(1);
    if (error) return;
    const row = data && data[0];
    if (row) {
      if (row.courier_name) statusEl.textContent = "বর্তমান কুরিয়ার: " + row.courier_name + (row.tracking_code ? " · " + row.tracking_code : "");
      else statusEl.textContent = "এখনো কোনো কুরিয়ার বুকিং নেই।";
      if (manual && row.tracking_code && !manual.value) manual.value = row.tracking_code;
      if (row.courier_name) {
        const sel = $("#crBookCourier");
        if (sel) {
          const hit = drawerCouriers().find((c) => String(c.name) === String(row.courier_name));
          if (hit) sel.value = hit.id;
        }
      }
    }
  } catch (e) {
    if (statusEl) statusEl.textContent = "";
  }
}

async function bookOrder(order) {
  const sel = $("#crBookCourier");
  const courierId = sel ? String(sel.value || "") : "";
  const orderNo = String(order.orderCode || order.orderNo || "").trim();

  if (!courierId) { flash("#crBookMsg", "কুরিয়ার বাছুন।", "err"); return; }
  if (!orderNo) { flash("#crBookMsg", "অর্ডার নম্বর নেই।", "err"); return; }

  const btn = $("#crBookBtn");
  const rawWrap = $("#crBookRawWrap");
  if (rawWrap) rawWrap.hidden = true;
  if (btn) { btn.disabled = true; btn.textContent = "বুক হচ্ছে…"; }
  flash("#crBookMsg", "কুরিয়ার API-তে পাঠানো হচ্ছে…");
  const statusEl = $("#crBookStatus");
  if (statusEl) statusEl.textContent = "বুকিং চলছে…";

  try {
    const res = await callBook({ order_no: orderNo, courier_id: courierId });
    if (res && res.ok && res.tracking_code) {
      const courier = courierById(courierId);
      order.trackingCode = res.tracking_code;
      order.courierName = courier ? courier.name : order.courierName;
      order.status = "Shipped";

      const head = $(".od-head .status");
      if (head) { head.className = "status Shipped"; head.textContent = "Shipped"; }
      const manual = $("#crManualTracking");
      if (manual) manual.value = res.tracking_code;
      if (statusEl) {
        statusEl.textContent = "বুকড · " + (courier ? courier.name : "") + " · ট্র্যাকিং " + res.tracking_code;
      }
      flash("#crBookMsg", "বুকিং সফল — ট্র্যাকিং " + res.tracking_code, "ok");
      toast("কুরিয়ার বুকিং সফল: " + res.tracking_code, "ok");
      if (res.raw !== undefined && rawWrap) {
        const raw = $("#crBookRaw");
        if (raw) raw.textContent = pretty(res.raw);
        rawWrap.hidden = false;
      }
      document.dispatchEvent(new CustomEvent("admin:orders-changed"));
    } else {
      const d = describe(res);
      flash("#crBookMsg", d.text, "err");
      if (statusEl) statusEl.textContent = "বুকিং ব্যর্থ।";
      if (res && res.error === "FUNCTION_MISSING") {
        await showManualFallback(orderNo, courierId);
      }
      const raw = $("#crBookRaw");
      if (raw && rawWrap) {
        raw.textContent = pretty(res && res.response !== undefined ? res.response : (res || {}));
        rawWrap.hidden = false;
      }
    }
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = "Book courier"; }
  }
}

/* Edge Function ডিপ্লয় না থাকলে — ম্যানুয়াল বুকিংয়ের রাস্তা */
async function showManualFallback(orderNo, courierId) {
  const msg = $("#crBookMsg");
  if (!msg) return;
  const courier = courierById(courierId);

  msg.innerHTML = `
    <div style="line-height:1.6">
      <b>API বুকিং এখনো চালু হয়নি</b> — একবার Edge Function ডিপ্লয় করতে হবে।
      <br><span style="font-size:11.5px;opacity:.8">ততক্ষণ ম্যানুয়ালি বুকিং দিন: নিচের বাটনে ক্লিক করে তথ্য কপি করুন, কুরিয়ারের প্যানেলে পেস্ট করুন, তারপর ডান পাশের “ম্যানুয়াল ট্র্যাকিং কোড” ঘরে কোডটা সেভ করুন।</span>
      <br><button id="crCopyShip" class="btn ghost tiny" type="button" style="margin-top:8px">📋 শিপমেন্ট তথ্য কপি</button>
    </div>`;

  const btn = $("#crCopyShip");
  if (!btn) return;
  btn.addEventListener("click", async () => {
    const text = await buildShipmentText(orderNo, courier);
    try {
      await navigator.clipboard.writeText(text);
      btn.textContent = "✅ কপি হয়েছে";
    } catch (e) {
      /* ক্লিপবোর্ড ব্লক হলে সিলেক্ট করে দেখাই */
      msg.insertAdjacentHTML("beforeend",
        `<pre style="white-space:pre-wrap;font-size:11.5px;margin-top:8px;background:#221c18;padding:10px;border-radius:8px">${esc(text)}</pre>`);
    }
    setTimeout(() => { btn.textContent = "📋 শিপমেন্ট তথ্য কপি"; }, 2500);
  });
}

async function buildShipmentText(orderNo, courier) {
  const db = getDb();
  const lines = ["কুরিয়ার: " + ((courier && courier.name) || "—"), "অর্ডার: " + orderNo];
  try {
    const { data } = await db.from("orders")
      .select("customer_name,phone,address,area,city,total,delivery_fee,note,order_items(product_name,qty,size)")
      .eq("order_no", orderNo).limit(1);
    const o = (data && data[0]) || null;
    if (o) {
      lines.push("নাম: " + (o.customer_name || ""));
      lines.push("ফোন: " + (o.phone || ""));
      lines.push("ঠিকানা: " + [o.address, o.area, o.city].filter(Boolean).join(", "));
      const items = (o.order_items || []).map((it) =>
        `${it.product_name || "item"}${it.size ? " (" + it.size + ")" : ""} x${it.qty || 1}`).join(", ");
      if (items) lines.push("প্রোডাক্ট: " + items);
      lines.push("COD: ৳" + Number(o.total || 0).toLocaleString("en-US"));
      if (o.note) lines.push("নোট: " + o.note);
    }
  } catch (e) { /* ignore */ }
  return lines.join("\n");
}

async function saveManual(order) {
  const input = $("#crManualTracking");
  const code = String((input && input.value) || "").trim();
  if (!code) { flash("#crManualMsg", "ট্র্যাকিং কোড লিখুন।", "err"); return; }

  const db = getDb();
  if (!db) { flash("#crManualMsg", "অ্যাডমিন সেশন নেই।", "err"); return; }

  const sel = $("#crBookCourier");
  const courier = sel ? courierById(sel.value) : null;
  const btn = $("#crManualSave");
  if (btn) btn.disabled = true;
  flash("#crManualMsg", "সেভ হচ্ছে…");

  const now = new Date().toISOString();
  const patch = {
    status: "shipped",
    tracking_code: code,
    courier_name: courier ? courier.name : null,
    shipped_at: now,
    updated_at: now
  };
  const key = order.id ? { col: "id", val: order.id } : { col: "order_no", val: order.orderCode };

  try {
    let { error } = await db.from("orders").update(patch).eq(key.col, key.val);

    /* কলাম না থাকলে ধাপে ধাপে কমিয়ে আবার চেষ্টা — প্যানেল কখনো থামে না */
    if (error && isMissingColumn(error)) {
      ({ error } = await db.from("orders")
        .update({ status: "shipped", tracking_code: code, updated_at: now })
        .eq(key.col, key.val));
    }
    if (error && isMissingColumn(error)) {
      ({ error } = await db.from("orders").update({ status: "shipped", updated_at: now }).eq(key.col, key.val));
      if (!error) {
        flash("#crManualMsg", "status = shipped · orders-এ কুরিয়ার কলাম নেই, তাই ট্র্যাকিং কোডটি সেভ হয়নি।", "err");
      }
    }
    if (error) throw error;

    order.trackingCode = code;
    order.status = "Shipped";
    if (courier) order.courierName = courier.name;
    const head = $(".od-head .status");
    if (head) { head.className = "status Shipped"; head.textContent = "Shipped"; }
    const statusEl = $("#crBookStatus");
    if (statusEl) statusEl.textContent = "ম্যানুয়াল · " + code;
    flash("#crManualMsg", "ট্র্যাকিং কোড সেভ হয়েছে।", "ok");
    toast("ট্র্যাকিং কোড সেভ হয়েছে", "ok");
    document.dispatchEvent(new CustomEvent("admin:orders-changed"));
  } catch (err) {
    flash("#crManualMsg", "সেভ ব্যর্থ: " + (err.message || "unknown"), "err");
  } finally {
    if (btn) btn.disabled = false;
  }
}

/* ------------------------- wiring ------------------------- */
function openTab() {
  loadCouriers();
  showList();
}

function bind() {
  const refresh = $("#crRefreshBtn");
  if (refresh) refresh.addEventListener("click", async () => {
    refresh.disabled = true;
    const oldText = refresh.textContent;
    refresh.textContent = "লোড হচ্ছে…";
    state.loaded = false;
    await loadCouriers(true);
    if (state.pane === "bookings") await loadBookings();
    refresh.textContent = oldText;
    refresh.disabled = false;
  });

  const form = $("#crEditForm");
  if (form) form.addEventListener("submit", saveCred);

  const payload = $("#crPayload");
  if (payload) payload.addEventListener("input", () => {
    const err = $("#crPayloadErr");
    if (!err || err.hidden) return;
    readPayload();
  });

  const editClose = $("#crEditClose");
  if (editClose) editClose.addEventListener("click", closeEdit);
  const editCancel = $("#crEditCancel");
  if (editCancel) editCancel.addEventListener("click", closeEdit);

  const pvClose = $("#crPreviewClose");
  if (pvClose) pvClose.addEventListener("click", () => { const m = $("#crPreviewModal"); if (m) m.hidden = true; });
  const pvRun = $("#crPreviewRun");
  if (pvRun) pvRun.addEventListener("click", runPreview);

  const bClose = $("#crBookingClose");
  if (bClose) bClose.addEventListener("click", () => { const m = $("#crBookingModal"); if (m) m.hidden = true; });

  ["crEditModal", "crPreviewModal", "crBookingModal"].forEach((id) => {
    const modal = document.getElementById(id);
    if (modal) modal.addEventListener("click", (e) => { if (e.target === modal) modal.hidden = true; });
  });

  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    let closed = false;
    ["crEditModal", "crPreviewModal", "crBookingModal"].forEach((id) => {
      const modal = document.getElementById(id);
      if (modal && !modal.hidden) { modal.hidden = true; closed = true; }
    });
    /* admin.js-এর Escape handler যেন একই সময়ে order drawer বন্ধ না করে */
    if (closed) e.stopImmediatePropagation();
  });

  const back = $("#crBookingsBack");
  if (back) back.addEventListener("click", showList);

  $$("[data-cr-bstatus]").forEach((chip) => chip.addEventListener("click", () => {
    $$("[data-cr-bstatus]").forEach((c) => c.classList.toggle("active", c === chip));
    state.bFilter = chip.dataset.crBstatus || "all";
    renderBookings();
  }));

  /* সাব-মেনু ক্লিক */
  $$("#crNav [data-cr-goto]").forEach((btn) => {
    btn.addEventListener("click", () => setPane(btn.dataset.crGoto));
  });

  document.addEventListener("admin:tab", (e) => {
    if ((e.detail || {}).tab === "couriers") openTab();
  });

  document.addEventListener("admin:ready", (e) => {
    const d = e.detail || {};
    if (d.db) state.db = d.db;
    state.loaded = false;
  });

  document.addEventListener("admin:orders-changed", () => {
    if (state.loaded && $("#tab-couriers") && !$("#tab-couriers").hidden) loadCouriers(true);
  });
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", bind, { once: true });
} else {
  bind();
}
