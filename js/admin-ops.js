/* ============================================================
   ShopNoz Admin — OPERATIONS
   ------------------------------------------------------------
   1) Manual order      — `admin_create_order({payload})`
   2) Duplicate product — products row ⧉ action
   3) Products CSV      — export / template / import (preview → insert)
   4) Refunds           — `refunds` list + approve / reject / complete
   5) Product image     — Supabase Storage `product-images` upload
   সব ফিচার আলাদাভাবে গার্ডেড: টেবিল/RPC/বাকেট না থাকলে setup note,
   অন্য ট্যাব কখনো ভাঙে না। (supabase/feat-ops-2.sql)
   ============================================================ */

import { createAdminClient } from "./supabase-client.js";

const TOKEN_KEY = "shopnoz_admin_token";
const SQL_HINT = "supabase/feat-ops-2.sql রান করুন";
const STAFF_LOCK_TIP = "শুধু owner/manager পারবে";
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const CSV_HEADERS = ["name", "sku", "price", "old_price", "category_label", "stock", "image_url", "description", "active"];
const DEFAULT_IMAGE = "assets/img/shopnoz-logo.png";

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const money = (n) => "৳" + Number(n || 0).toLocaleString("en-US", { maximumFractionDigits: 2 });
const fmtDate = (v) => {
  const d = v ? new Date(v) : null;
  if (!d || isNaN(d)) return "—";
  return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short" }) + " · " +
    d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
};

const state = {
  db: null,
  actor: "",
  canManage: true,
  products: [],
  lines: [],
  refunds: [],
  refundFilter: "all",
  refundsMissing: "",
  refundsLoaded: false,
  csv: null,
  csvBusy: false,
  deliveryFee: 0,
  uploading: false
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

function flash(sel, kind, text) {
  const el = $(sel);
  if (!el) return;
  el.className = "msg" + (kind ? " " + kind : "");
  el.textContent = text || "";
}

function setImgMsg(kind, text) {
  const el = $("#pimgMsg");
  if (!el) return;
  el.className = "ops-hint" + (kind ? " " + kind : "");
  el.textContent = text || "";
}

function isMissing(err) {
  if (!err) return false;
  const code = String(err.code || "");
  const msg = String(err.message || "");
  return code === "PGRST205" || code === "PGRST202" || code === "42P01" || code === "42883" ||
    /could not find the table|relation .* does not exist|function .* does not exist|schema cache/i.test(msg);
}

function slugify(text) {
  return String(text || "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60) || "product-" + Date.now().toString().slice(-6);
}

function parseBool(raw) {
  const v = String(raw ?? "").trim().toLowerCase();
  if (["", "true", "1", "yes", "y", "active", "on"].includes(v)) return true;
  if (["false", "0", "no", "n", "inactive", "off"].includes(v)) return false;
  return null;
}

/* ------------------------- boot ------------------------- */
if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", bind);
} else {
  bind();
}

function bind() {
  /* ----- admin session ----- */
  document.addEventListener("admin:ready", (e) => {
    const d = e.detail || {};
    if (d.db) state.db = d.db;
    state.actor = d.email || state.actor;
    state.canManage = d.canManage !== false;
    applyRole();
    loadDeliveryDefault();
  });
  document.addEventListener("admin:role", (e) => {
    state.canManage = (e.detail || {}).canManage !== false;
    applyRole();
  });
  document.addEventListener("admin:tab", (e) => {
  });
  document.addEventListener("admin:duplicate-product", (e) => {
    duplicateProduct(String((e.detail || {}).id || ""));
  });

  bindManualOrder();
  bindRefunds();
  bindCsv();
  bindImageUpload();
}

function applyRole() {
  const btn = $("#newOrderBtn");
  if (btn) {
    btn.hidden = !state.canManage;
    btn.disabled = !state.canManage;
    btn.title = state.canManage ? "" : STAFF_LOCK_TIP;
  }
}

/* ============================================================
   1. MANUAL ORDER
   ============================================================ */
function bindManualOrder() {
  $("#newOrderBtn")?.addEventListener("click", openManualOrder);
  $("#manualOrderClose")?.addEventListener("click", closeManualOrder);
  const modal = $("#manualOrderModal");
  modal?.addEventListener("click", (e) => { if (e.target === modal) closeManualOrder(); });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && modal && !modal.hidden) closeManualOrder();
  });

  $("#mProductSearch")?.addEventListener("input", renderProductOptions);
  $("#mProductSelect")?.addEventListener("change", renderSizeOptions);
  $("#mAddLine")?.addEventListener("click", addLine);
  $("#mReset")?.addEventListener("click", resetManualOrder);
  $("#mDeliveryFee")?.addEventListener("input", (e) => {
    e.target.dataset.touched = "1";
    recalcTotals();
  });
  $("#mDiscount")?.addEventListener("input", recalcTotals);
  $("#manualOrderForm")?.addEventListener("submit", submitManualOrder);

  /* line remove (delegated — rows are re-rendered) */
  $("#mLines")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-line-remove]");
    if (!btn) return;
    const idx = Number(btn.dataset.lineRemove);
    if (!Number.isFinite(idx)) return;
    state.lines.splice(idx, 1);
    renderLines();
  });
}

async function openManualOrder() {
  if (!state.canManage) { toast(STAFF_LOCK_TIP, "err"); return; }
  const modal = $("#manualOrderModal");
  if (!modal) return;
  modal.hidden = false;
  document.body.style.overflow = "hidden";
  flash("#mMsg", "", "");
  if (!$("#mDeliveryFee").dataset.touched) $("#mDeliveryFee").value = String(state.deliveryFee || 0);
  $("#mProductSearch").value = "";
  renderLines();
  recalcTotals();
  await ensureProducts();
  renderProductOptions();
  setTimeout(() => $("#mName")?.focus(), 60);
}

function closeManualOrder() {
  const modal = $("#manualOrderModal");
  if (!modal) return;
  modal.hidden = true;
  document.body.style.overflow = "";
}

async function ensureProducts() {
  const db = getDb();
  if (!db) return;
  try {
    const { data, error } = await db
      .from("products")
      .select("id,name,sku,price,image_url,sizes,stock,active")
      .order("name", { ascending: true })
      .limit(500);
    if (error) throw error;
    state.products = data || [];
  } catch (err) {
    console.warn("manual order: products load failed:", err.message);
    state.products = [];
    flash("#mMsg", "err", "প্রোডাক্ট লোড করা যায়নি — " + (err.message || ""));
  }
}

const productById = (id) => state.products.find((p) => String(p.id) === String(id));

function renderProductOptions() {
  const sel = $("#mProductSelect");
  if (!sel) return;
  const prev = sel.value;
  const q = String($("#mProductSearch")?.value || "").toLowerCase().trim();
  const list = state.products.filter((p) => !q || [p.name, p.sku].join(" ").toLowerCase().includes(q)).slice(0, 200);

  sel.innerHTML = `<option value="">— প্রোডাক্ট —</option>` + list.map((p) => {
    const stock = p.stock != null ? " · স্টক " + Number(p.stock) : "";
    const off = p.active === false ? " · inactive" : "";
    return `<option value="${esc(p.id)}">${esc(p.name || "Untitled")}${p.sku ? " · " + esc(p.sku) : ""} · ${money(p.price)}${stock}${off}</option>`;
  }).join("");

  if (prev && list.some((p) => String(p.id) === String(prev))) sel.value = prev;
  renderSizeOptions();
}

function renderSizeOptions() {
  const sel = $("#mSize");
  if (!sel) return;
  const p = productById($("#mProductSelect")?.value || "");
  const sizes = p && Array.isArray(p.sizes) ? p.sizes.filter(Boolean) : [];
  sel.innerHTML = `<option value="">—</option>` + sizes.map((s) => `<option value="${esc(s)}">${esc(s)}</option>`).join("");
}

function addLine() {
  const pid = $("#mProductSelect")?.value || "";
  if (!pid) { flash("#mMsg", "err", "প্রোডাক্ট বেছে নিন।"); return; }
  const p = productById(pid);
  if (!p) { flash("#mMsg", "err", "প্রোডাক্ট পাওয়া যায়নি — তালিকা রিফ্রেশ করুন।"); return; }

  const size = $("#mSize")?.value || "";
  let qty = Math.round(Number($("#mQty")?.value) || 1);
  qty = Math.min(50, Math.max(1, qty));

  const existing = state.lines.find((l) => String(l.product_id) === String(pid) && l.size === size);
  if (existing) existing.qty = Math.min(50, existing.qty + qty);
  else state.lines.push({
    product_id: pid,
    name: p.name || "Untitled",
    sku: p.sku || "",
    size,
    qty,
    price: Number(p.price) || 0,
    image: p.image_url || DEFAULT_IMAGE
  });

  flash("#mMsg", "", "");
  renderLines();
}

function renderLines() {
  const body = $("#mLines");
  if (!body) return;
  body.innerHTML = state.lines.map((l, i) => `<tr>
      <td><div class="od-prod">
        <img src="${esc(l.image || DEFAULT_IMAGE)}" alt="" onerror="this.style.opacity=.25">
        <span>${esc(l.name)}${l.sku ? `<span class="small">${esc(l.sku)}</span>` : ""}</span>
      </div></td>
      <td class="small">${esc(l.size || "—")}</td>
      <td>${Number(l.qty) || 1}</td>
      <td class="num">${money(l.price)}</td>
      <td class="num">${money((Number(l.price) || 0) * (Number(l.qty) || 1))}</td>
      <td><button class="icon-btn" type="button" data-line-remove="${i}" title="সরান">✕</button></td>
    </tr>`).join("");

  const empty = $("#mLinesEmpty");
  if (empty) empty.hidden = state.lines.length > 0;
  const count = $("#mPickerCount");
  if (count) count.textContent = state.lines.length + " lines";
  recalcTotals();
}

function recalcTotals() {
  const sub = state.lines.reduce((s, l) => s + (Number(l.price) || 0) * (Number(l.qty) || 1), 0);
  const fee = Math.max(0, Number($("#mDeliveryFee")?.value) || 0);
  const disc = Math.min(sub, Math.max(0, Number($("#mDiscount")?.value) || 0));
  const setText = (sel, text) => { const el = $(sel); if (el) el.textContent = text; };
  setText("#mSubtotal", money(sub));
  setText("#mDeliveryPreview", money(fee));
  setText("#mDiscountPreview", "− " + money(disc));
  setText("#mTotal", money(Math.max(0, sub + fee - disc)));
}

function resetManualOrder() {
  const form = $("#manualOrderForm");
  if (form) form.reset();
  state.lines = [];
  const fee = $("#mDeliveryFee");
  if (fee) { fee.value = String(state.deliveryFee || 0); delete fee.dataset.touched; }
  renderLines();
  renderSizeOptions();
  flash("#mMsg", "", "");
}

function orderErrorText(err) {
  const raw = String((err && err.message) || err || "");
  if (/INVALID_BUYER/.test(raw)) return "কাস্টমারের নাম (কমপক্ষে ২ অক্ষর) বা ফোন (১১ ডিজিট) ঠিক নেই।";
  if (/EMPTY_CART/.test(raw)) return "অর্ডারে অন্তত একটি প্রোডাক্ট থাকতে হবে।";
  if (/PRODUCT_NOT_FOUND/.test(raw)) return "প্রোডাক্ট পাওয়া যায়নি — তালিকা রিফ্রেশ করে আবার চেষ্টা করুন।";
  if (/not authorized|42501|jwt|permission/i.test(raw)) return "অ্যাডমিন অনুমতি নেই — আবার লগইন করুন।";
  if (isMissing(err)) return "admin_create_order পাওয়া যায়নি — " + SQL_HINT + "।";
  return "অর্ডার তৈরি ব্যর্থ: " + raw;
}

async function submitManualOrder(e) {
  e.preventDefault();
  const db = getDb();
  if (!db) { flash("#mMsg", "err", "সেশন পাওয়া যায়নি — আবার লগইন করুন।"); return; }

  const name = ($("#mName")?.value || "").trim();
  const phone = ($("#mPhone")?.value || "").trim();
  const address = ($("#mAddress")?.value || "").trim();
  const digits = phone.replace(/\D/g, "");

  if (name.length < 2) { flash("#mMsg", "err", "কাস্টমারের নাম কমপক্ষে ২ অক্ষর দিন।"); return; }
  if (digits.length < 11) { flash("#mMsg", "err", "ফোন নম্বর কমপক্ষে ১১ ডিজিট হতে হবে।"); return; }
  if (!address) { flash("#mMsg", "err", "ডেলিভারি ঠিকানা লিখুন।"); return; }
  if (!state.lines.length) { flash("#mMsg", "err", "অন্তত একটি প্রোডাক্ট লাইন যোগ করুন।"); return; }

  const payload = {
    buyer: {
      name,
      phone,
      address,
      city: ($("#mCity")?.value || "").trim(),
      area: ($("#mArea")?.value || "").trim(),
      note: ($("#mNote")?.value || "").trim(),
      payment_method: $("#mPay")?.value || "cod"
    },
    items: state.lines.map((l) => ({ product_id: l.product_id, size: l.size || "", qty: Number(l.qty) || 1 })),
    delivery_fee: Math.max(0, Number($("#mDeliveryFee")?.value) || 0),
    discount: Math.max(0, Number($("#mDiscount")?.value) || 0),
    source: "manual"
  };

  const btn = $("#mSubmit");
  if (btn) { btn.disabled = true; btn.textContent = "সেভ হচ্ছে…"; }
  flash("#mMsg", "", "অর্ডার তৈরি হচ্ছে…");

  try {
    const { data, error } = await db.rpc("admin_create_order", { payload });
    if (error) throw error;
    const res = data || {};
    if (res.ok !== true) throw new Error(res.error || "CREATE_FAILED");

    const orderNo = res.order_no || "";
    flash("#mMsg", "ok", "অর্ডার তৈরি হয়েছে: " + orderNo);
    toast("অর্ডার তৈরি হয়েছে: " + orderNo, "ok");
    closeManualOrder();
    resetManualOrder();
    document.dispatchEvent(new CustomEvent("admin:orders-changed", { detail: { orderNo } }));
    setTimeout(() => {
      document.dispatchEvent(new CustomEvent("admin:open-order", { detail: { orderNo } }));
    }, 400);
  } catch (err) {
    flash("#mMsg", "err", orderErrorText(err));
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = "অর্ডার তৈরি করুন"; }
  }
}

async function loadDeliveryDefault() {
  const db = getDb();
  if (!db) return;
  try {
    const { data, error } = await db.from("site_settings").select("value").eq("key", "delivery").limit(1);
    if (error) return;
    const value = data && data[0] ? data[0].value : null;
    const fee = Number(value && (value.inside_dhaka != null ? value.inside_dhaka : value.outside_dhaka));
    state.deliveryFee = Number.isFinite(fee) ? fee : 0;
  } catch (e) { /* settings missing → 0 */ }
}

/* ============================================================
   2. DUPLICATE PRODUCT
   ============================================================ */
async function duplicateProduct(id) {
  const db = getDb();
  if (!db || !id) return;
  if (!state.canManage) { toast(STAFF_LOCK_TIP, "err"); return; }

  try {
    const { data, error } = await db.from("products").select("*").eq("id", id).limit(1);
    if (error) throw error;
    const src = data && data[0];
    if (!src) throw new Error("প্রোডাক্ট পাওয়া যায়নি");

    const baseName = String(src.name || "Untitled").replace(/\s*\(copy( \d+)?\)\s*$/i, "").trim();
    const name = baseName + " (Copy)";

    /* unique sku: SKU-COPY-1, -2, … */
    let sku = "";
    for (let n = 1; n <= 60; n++) {
      const candidate = "SKU-COPY-" + n;
      const { data: hit, error: e } = await db.from("products").select("id").eq("sku", candidate).limit(1);
      if (e) throw e;
      if (!hit || !hit.length) { sku = candidate; break; }
    }
    if (!sku) throw new Error("SKU-Copy সিরিয়াল পাওয়া যায়নি");

    /* unique slug */
    const root = slugify(baseName);
    let slug = slugify(name);
    for (let n = 0; n < 60; n++) {
      const candidate = n === 0 ? slug : root + "-copy" + (n > 1 ? "-" + n : "");
      const { data: hit, error: e } = await db.from("products").select("id").eq("slug", candidate).limit(1);
      if (e) throw e;
      if (!hit || !hit.length) { slug = candidate; break; }
    }

    const row = { ...src, name, sku, slug };
    delete row.id;
    delete row.created_at;
    delete row.updated_at;

    let created = null;
    let lastErr = null;
    for (let attempt = 0; attempt < 3 && !created; attempt++) {
      const body = { ...row };
      if (attempt > 0) {
        body.sku = "SKU-COPY-" + (Date.now().toString().slice(-4) + attempt);
        body.slug = root + "-copy-" + Date.now().toString().slice(-5) + attempt;
      }
      const { data: ins, error: ie } = await db.from("products").insert(body).select("id").single();
      if (!ie && ins) created = ins;
      else lastErr = ie;
    }
    if (!created) throw lastErr || new Error("কপি করা যায়নি");

    toast("প্রোডাক্ট কপি হয়েছে (" + sku + ") — ফর্মে এডিট করুন।", "ok");
    document.dispatchEvent(new CustomEvent("admin:products-changed"));
    document.dispatchEvent(new CustomEvent("admin:edit-product", { detail: { id: created.id } }));
  } catch (err) {
    const hint = isMissing(err) ? " — " + SQL_HINT : "";
    toast("কপি ব্যর্থ: " + ((err && err.message) || "unknown") + hint, "err");
  }
}

/* ============================================================
   3. PRODUCTS CSV — export / template / import
   ============================================================ */
function bindCsv() {
  $("#productsCsvExport")?.addEventListener("click", exportProductsCsv);
  $("#productsCsvTemplate")?.addEventListener("click", downloadCsvTemplate);
  $("#productsCsvPick")?.addEventListener("click", () => $("#productsCsvFile")?.click());
  $("#productsCsvFile")?.addEventListener("change", onCsvFile);
  $("#productsCsvCommit")?.addEventListener("click", commitCsvImport);
}

function csvCell(v) {
  return `"${String(v ?? "").replace(/"/g, '""')}"`;
}

function downloadCsv(rows, filename) {
  const csv = rows.map((r) => r.map(csvCell).join(",")).join("\r\n");
  const blob = new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1500);
}

async function exportProductsCsv() {
  const db = getDb();
  if (!db) return;
  flash("#productsCsvMsg", "", "এক্সপোর্ট হচ্ছে…");
  try {
    const { data, error } = await db
      .from("products")
      .select("name,sku,price,old_price,category_label,stock,image_url,description,active")
      .order("created_at", { ascending: false })
      .limit(1000);
    if (error) throw error;
    const rows = [CSV_HEADERS];
    (data || []).forEach((p) => rows.push(CSV_HEADERS.map((k) => {
      const v = p[k];
      if (k === "active") return v === false ? "false" : "true";
      return v == null ? "" : v;
    })));
    downloadCsv(rows, `shopnoz-products-${new Date().toISOString().slice(0, 10)}.csv`);
    flash("#productsCsvMsg", "ok", (data || []).length + " প্রোডাক্ট এক্সপোর্ট হয়েছে।");
  } catch (err) {
    flash("#productsCsvMsg", "err", "এক্সপোর্ট ব্যর্থ: " + err.message);
  }
}

function downloadCsvTemplate() {
  const sample = [
    "Azure Snow Pakistani Set", "SKU-DEMO-1", 3490, 4200, "Pakistani 3 Piece", 12,
    "https://example.com/image.jpg", "3 piece unstitched set", "true"
  ];
  downloadCsv([CSV_HEADERS, sample], "shopnoz-products-template.csv");
  flash("#productsCsvMsg", "ok", "টেমপ্লেট ডাউনলোড হয়েছে — একই কলামে ভরে আবার আপলোড করুন।");
}

/* RFC-4180-ish parser (quotes, escaped quotes, CRLF) */
function parseCsv(text) {
  const s = String(text || "").replace(/^\ufeff/, "");
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;

  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"') {
        if (s[i + 1] === '"') { cell += '"'; i++; }
        else quoted = false;
      } else cell += c;
    } else if (c === '"') {
      quoted = true;
    } else if (c === ",") {
      row.push(cell); cell = "";
    } else if (c === "\n") {
      row.push(cell); rows.push(row); row = []; cell = "";
    } else if (c === "\r") {
      /* skip — \r\n handled by the \n branch */
    } else {
      cell += c;
    }
  }
  if (cell.length || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((x) => String(x).trim() !== ""));
}

function onCsvFile(e) {
  const file = e.target.files && e.target.files[0];
  if (!file) return;
  if (!/\.csv$/i.test(file.name) && !/csv|text/i.test(file.type || "")) {
    flash("#productsCsvMsg", "err", "শুধু .csv ফাইল দিন।");
    return;
  }
  const reader = new FileReader();
  reader.onload = () => {
    try {
      buildCsvPreview(String(reader.result || ""));
    } catch (err) {
      flash("#productsCsvMsg", "err", "CSV পড়া যায়নি: " + err.message);
    }
  };
  reader.onerror = () => flash("#productsCsvMsg", "err", "ফাইল পড়া যায়নি।");
  reader.readAsText(file, "utf-8");
}

async function buildCsvPreview(text) {
  const db = getDb();
  if (!db) { flash("#productsCsvMsg", "err", "সেশন পাওয়া যায়নি — আবার লগইন করুন।"); return; }

  const grid = parseCsv(text);
  if (grid.length < 2) {
    flash("#productsCsvMsg", "err", "CSV-তে হেডার ছাড়া কোনো ডেটা সারি নেই।");
    return;
  }

  const header = grid[0].map((h) => String(h).trim().toLowerCase());
  const missing = ["name", "price"].filter((k) => !header.includes(k));
  if (missing.length) {
    flash("#productsCsvMsg", "err", "কলাম পাওয়া যায়নি: " + missing.join(", ") + " — টেমপ্লেট ডাউনলোড করুন।");
    return;
  }

  flash("#productsCsvMsg", "", "ভ্যালিডেট হচ্ছে…");

  /* existing sku / slug sets for collision checks */
  const skus = new Set();
  const slugs = new Set();
  try {
    const { data, error } = await db.from("products").select("sku,slug").limit(2000);
    if (error) throw error;
    (data || []).forEach((p) => {
      if (p.sku) skus.add(String(p.sku).toLowerCase());
      if (p.slug) slugs.add(String(p.slug).toLowerCase());
    });
  } catch (err) {
    console.warn("csv: sku check skipped:", err.message);
  }

  const rows = [];
  const seenSku = new Set();
  const seenSlug = new Set();

  grid.slice(1).forEach((cells, idx) => {
    const get = (key) => {
      const col = header.indexOf(key);
      return col >= 0 && col < cells.length ? String(cells[col] ?? "").trim() : "";
    };

    const errors = [];
    const name = get("name");
    if (name.length < 2) errors.push("নাম নেই");

    const priceRaw = get("price");
    const price = Number(priceRaw);
    if (priceRaw === "" || !Number.isFinite(price) || price < 0) errors.push("price ভুল");

    const oldRaw = get("old_price");
    let oldPrice = null;
    if (oldRaw !== "") {
      const n = Number(oldRaw);
      if (!Number.isFinite(n) || n < 0) errors.push("old_price ভুল");
      else oldPrice = n;
    }

    const stockRaw = get("stock");
    let stock = 0;
    if (stockRaw !== "") {
      const n = Number(stockRaw);
      if (!Number.isFinite(n) || n < 0) errors.push("stock ভুল");
      else stock = Math.round(n);
    }

    const active = parseBool(get("active"));
    if (active === null) errors.push("active ভুল");

    let sku = get("sku");
    if (!sku) {
      sku = "IMP-" + Date.now().toString(36).toUpperCase().slice(-4) + "-" + (idx + 1);
    }
    if (seenSku.has(sku.toLowerCase()) || skus.has(sku.toLowerCase())) errors.push("SKU ডুপ্লিকেট: " + sku);
    seenSku.add(sku.toLowerCase());

    const slugRoot = slugify(name || "product");
    let slug = slugRoot;
    let n = 2;
    while (seenSlug.has(slug.toLowerCase()) || slugs.has(slug.toLowerCase())) {
      slug = slugRoot + "-" + n++;
      if (n > 500) break;
    }
    seenSlug.add(slug.toLowerCase());

    const imageUrl = get("image_url") || DEFAULT_IMAGE;

    rows.push({
      index: idx + 1,
      cells: {
        name, sku, price: priceRaw, old_price: oldRaw, stock: stockRaw,
        active: get("active") === "" ? "true" : get("active"),
        category_label: get("category_label"), image_url: imageUrl
      },
      errors,
      data: errors.length ? null : {
        name,
        sku,
        slug,
        price,
        old_price: oldPrice,
        category_id: null,
        category_label: get("category_label") || "Premium Collection",
        stock,
        image_url: imageUrl,
        description: get("description"),
        active: active === null ? true : active
      }
    });
  });

  state.csv = { rows };
  renderCsvPreview();
}

function renderCsvPreview() {
  const wrap = $("#productsCsvPreview");
  const body = $("#productsCsvRows");
  if (!wrap || !body || !state.csv) return;

  const rows = state.csv.rows;
  const valid = rows.filter((r) => !r.errors.length).length;
  const invalid = rows.length - valid;

  body.innerHTML = rows.map((r) => `<tr>
      <td class="small">${r.index}</td>
      <td>${esc(r.cells.name || "—")}</td>
      <td class="code">${esc(r.cells.sku || "—")}</td>
      <td class="num">${esc(r.cells.price || "0")}</td>
      <td class="small">${esc(r.cells.old_price || "—")}</td>
      <td class="num">${esc(r.cells.stock || "0")}</td>
      <td class="small">${esc(r.cells.active || "true")}</td>
      <td>${r.errors.length
        ? `<span class="status Cancelled">${r.errors.length} error</span><span class="small">${esc(r.errors.join(" · "))}</span>`
        : `<span class="status Delivered">valid</span>`}</td>
    </tr>`).join("");

  wrap.hidden = false;
  const count = $("#csvRowCount");
  if (count) count.textContent = String(rows.length);
  const commit = $("#productsCsvCommit");
  if (commit) {
    commit.disabled = valid === 0;
    commit.textContent = valid ? `${valid} valid import করুন` : "Valid rows import করুন";
  }
  flash("#productsCsvMsg", valid ? "ok" : "err",
    `${rows.length} সারি · ${valid} valid · ${invalid} invalid${invalid ? " — শুধু valid সারি ইমপোর্ট হবে" : ""}`);
}

async function commitCsvImport() {
  const db = getDb();
  if (!db || !state.csv || state.csvBusy) return;
  const rows = state.csv.rows.filter((r) => !r.errors.length && r.data).map((r) => r.data);
  if (!rows.length) { flash("#productsCsvMsg", "err", "ইমপোর্ট করার মতো valid সারি নেই।"); return; }

  state.csvBusy = true;
  const btn = $("#productsCsvCommit");
  if (btn) { btn.disabled = true; btn.textContent = "ইমপোর্ট হচ্ছে…"; }
  flash("#productsCsvMsg", "", "ইমপোর্ট হচ্ছে…");

  let inserted = 0;
  const failures = [];

  for (let i = 0; i < rows.length; i += 50) {
    const batch = rows.slice(i, i + 50);
    const { error } = await db.from("products").insert(batch);
    if (!error) { inserted += batch.length; continue; }

    /* batch failed → salvage row by row */
    for (const row of batch) {
      const { error: rowErr } = await db.from("products").insert(row);
      if (rowErr) failures.push((row.sku || row.name) + ": " + rowErr.message);
      else inserted++;
    }
  }

  state.csvBusy = false;
  if (btn) { btn.disabled = false; btn.textContent = "Valid rows import করুন"; }

  if (inserted) {
    toast(inserted + " প্রোডাক্ট ইমপোর্ট হয়েছে।", "ok");
    document.dispatchEvent(new CustomEvent("admin:products-changed"));
  }
  /* always clear the staged rows — prevents a double-import of the same CSV */
  state.csv = null;
  const wrap = $("#productsCsvPreview");
  if (wrap) wrap.hidden = true;
  const fileInput = $("#productsCsvFile");
  if (fileInput) fileInput.value = "";
  const count = $("#csvRowCount");
  if (count) count.textContent = "0";

  if (failures.length) {
    flash("#productsCsvMsg", "err", inserted + " ইমপোর্ট · " + failures.length + " ব্যর্থ — " + failures.slice(0, 3).join(" · "));
  } else {
    flash("#productsCsvMsg", "ok", inserted + " প্রোডাক্ট সফলভাবে ইমপোর্ট হয়েছে।");
  }
}

/* ============================================================
   4. REFUNDS
   ============================================================ */
const REFUND_STATUS_CLASS = {
  requested: "Pending",
  approved: "Confirmed",
  rejected: "Cancelled",
  completed: "Delivered"
};

function bindRefunds() {
  $$("[data-refund-filter]").forEach((btn) => btn.addEventListener("click", () => {
    $$("[data-refund-filter]").forEach((b) => b.classList.toggle("active", b === btn));
    state.refundFilter = btn.dataset.refundFilter || "all";
    renderRefunds();
  }));

  $("#refundRows")?.addEventListener("click", async (e) => {
    const link = e.target.closest("[data-refund-order]");
    if (link) {
      document.dispatchEvent(new CustomEvent("admin:open-order", { detail: { orderNo: link.dataset.refundOrder } }));
      return;
    }
    const actBtn = e.target.closest("[data-refund-act]");
    if (actBtn) await reviewRefund(actBtn.dataset.refundAct, actBtn.dataset.refundId);
  });
}

async function loadRefunds() {
  const db = getDb();
  if (!db) return;
  const setup = $("#refundsSetup");

  try {
    let res = await db
      .from("refunds")
      .select("id,order_id,amount,reason,kind,status,note,created_at,resolved_at,resolved_by,orders(order_no)")
      .order("created_at", { ascending: false })
      .limit(300);

    if (res.error) {
      /* FK embed unavailable → retry without the join */
      const retry = await db
        .from("refunds")
        .select("id,order_id,amount,reason,kind,status,note,created_at,resolved_at,resolved_by")
        .order("created_at", { ascending: false })
        .limit(300);

      if (retry.error) {
        state.refunds = [];
        state.refundsMissing = retry.error.message || "load failed";
        state.refundsLoaded = true;
        if (setup) {
          setup.hidden = false;
          setup.innerHTML = `<b>refunds টেবিল পাওয়া যায়নি।</b> ${esc(SQL_HINT)} রান করুন। <span class="muted-sm">(${esc(state.refundsMissing)})</span>`;
        }
        renderRefunds();
        return;
      }
      res = retry;
    }

    state.refundsMissing = "";
    if (setup) setup.hidden = true;
    state.refunds = (res.data || []).map((r) => {
      const rel = r.orders;
      const orderNo = rel ? (Array.isArray(rel) ? (rel[0] && rel[0].order_no) : rel.order_no) : "";
      return { ...r, orderNo: orderNo || "" };
    });
    state.refundsLoaded = true;
    renderRefunds();
  } catch (err) {
    state.refunds = [];
    state.refundsMissing = (err && err.message) || "load failed";
    if (setup) {
      setup.hidden = false;
      setup.textContent = "refunds লোড করা যায়নি — " + SQL_HINT + "। (" + state.refundsMissing + ")";
    }
    renderRefunds();
  }
}

function renderRefunds() {
  const body = $("#refundRows");
  if (!body) return;

  const rows = state.refunds.filter((r) => state.refundFilter === "all" || r.status === state.refundFilter);
  body.innerHTML = rows.map((r) => {
    const status = String(r.status || "requested");
    const cls = REFUND_STATUS_CLASS[status] || "Pending";
    const orderCell = r.orderNo
      ? `<button class="link" type="button" data-refund-order="${esc(r.orderNo)}">${esc(r.orderNo)}</button>`
      : `<span class="small">${esc(String(r.order_id || "—").slice(0, 8))}…</span>`;
    const actions = [];
    if (status === "requested") {
      actions.push(`<button class="btn ghost tiny" type="button" data-refund-act="approved" data-refund-id="${esc(r.id)}">Approve</button>`);
      actions.push(`<button class="btn ghost tiny" type="button" data-refund-act="rejected" data-refund-id="${esc(r.id)}">Reject</button>`);
    } else if (status === "approved") {
      actions.push(`<button class="btn ghost tiny" type="button" data-refund-act="completed" data-refund-id="${esc(r.id)}">Complete</button>`);
      actions.push(`<button class="btn ghost tiny" type="button" data-refund-act="rejected" data-refund-id="${esc(r.id)}">Reject</button>`);
    }
    return `<tr>
      <td>${orderCell}</td>
      <td><span class="micro-chip">${esc(r.kind || "refund")}</span></td>
      <td class="num">${money(r.amount)}</td>
      <td class="small">${esc(r.reason || "—")}${r.note ? `<span class="small">নোট: ${esc(r.note)}</span>` : ""}</td>
      <td><span class="status ${cls}">${esc(status)}</span></td>
      <td class="small">${fmtDate(r.created_at)}</td>
      <td class="small">${r.resolved_at ? fmtDate(r.resolved_at) + (r.resolved_by ? " · " + esc(r.resolved_by) : "") : "—"}</td>
      <td><div class="row-actions">${actions.join("") || `<span class="muted-sm">—</span>`}</div></td>
    </tr>`;
  }).join("");

  const empty = $("#refundsEmpty");
  if (empty) {
    empty.hidden = rows.length > 0;
    empty.textContent = state.refundsMissing
      ? "refunds টেবিল নেই — " + SQL_HINT + " রান করুন।"
      : (state.refunds.length ? "এই ফিল্টারে কিছু নেই।" : "No refund requests yet.");
  }
  const count = $("#refundCount");
  if (count) count.textContent = String(rows.length);
}

async function reviewRefund(status, id) {
  const db = getDb();
  if (!db || !id || !status) return;
  if (!state.canManage) { toast(STAFF_LOCK_TIP, "err"); return; }

  const refund = state.refunds.find((r) => String(r.id) === String(id));
  const label = status === "approved" ? "Approve" : status === "rejected" ? "Reject" : "Complete";
  const note = window.prompt(`${label} — নোট লিখুন (ঐচ্ছিক):`, (refund && refund.note) || "");
  if (note === null) return;

  const patch = {
    status,
    resolved_at: new Date().toISOString(),
    resolved_by: state.actor || "admin"
  };
  if (note.trim()) patch.note = note.trim();

  try {
    const { error } = await db.from("refunds").update(patch).eq("id", id);
    if (error) throw error;
    toast("রিফান্ড " + status + " হয়েছে।", "ok");
    await loadRefunds();
  } catch (err) {
    toast("আপডেট ব্যর্থ: " + err.message, "err");
  }
}

/* ============================================================
   5. PRODUCT IMAGE UPLOAD (Supabase Storage)
   ============================================================ */
function bindImageUpload() {
  const btn = $("#pimgUploadBtn");
  const file = $("#pimgFile");
  const url = $("#pimg");

  btn?.addEventListener("click", () => file?.click());
  file?.addEventListener("change", async () => {
    const files = Array.from(file.files || []);
    file.value = "";
    if (!files.length) return;

    /* একাধিক ছবি — একটার পর একটা, শেষে সারসংক্ষেপ */
    let done = 0, failed = 0;
    for (const f of files) {
      const before = state.uploading;
      if (before) break;
      try {
        await uploadProductImage(f);
        done += 1;
      } catch (e) {
        failed += 1;
      }
    }
    if (files.length > 1) {
      setImgMsg(failed ? "err" : "ok",
        `✓ ${done}টি ছবি যুক্ত হয়েছে` + (failed ? ` · ${failed}টি ব্যর্থ` : ""));
    }
  });
  url?.addEventListener("input", syncImageThumb);
  syncImageThumb();

  /* entered edit mode / reset the form → keep the thumbnail in sync */
  document.addEventListener("admin:edit-product", () => setTimeout(syncImageThumb, 450));
  document.addEventListener("admin:tab", (e) => {
    if ((e.detail || {}).tab === "products") setTimeout(syncImageThumb, 0);
  });
  $("#productList")?.addEventListener("click", (e) => {
    if (e.target.closest("[data-edit]")) setTimeout(syncImageThumb, 0);
  });
  $("#productForm")?.addEventListener("reset", () => setTimeout(syncImageThumb, 0));
}

function syncImageThumb() {
  const url = $("#pimg");
  const thumb = $("#pimgThumb");
  if (!url || !thumb) return;
  const v = String(url.value || "").trim();
  if (v) {
    thumb.src = v;
    thumb.hidden = false;
  } else {
    thumb.hidden = true;
    thumb.removeAttribute("src");
  }
}

/* ------------------------------------------------------------
   admin.js গ্যালারি "Replace" — শুধু আপলোড করে public URL ফেরত দেয়
   ------------------------------------------------------------ */
window.ShopNozUploadImageUrl = async function (file) {
  const db = getDb();
  if (!db || !file) return "";
  const okType = /^image\/(jpeg|jpg|png|webp)$/i.test(file.type || "");
  const extMatch = /\.(jpe?g|png|webp)$/i.exec(file.name || "");
  if (!okType && !extMatch) { setImgMsg("err", "শুধু JPG / PNG / WEBP ছবি দিন।"); return ""; }
  if (file.size > MAX_IMAGE_BYTES) { setImgMsg("err", "ছবি ২MB-এর কম হতে হবে।"); return ""; }

  const ext = (extMatch ? extMatch[1] : "jpg").toLowerCase().replace("jpeg", "jpg");
  const stem = String($("#psku")?.value || $("#pname")?.value || "product")
    .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "product";
  const path = `${stem}-${Date.now()}.${ext}`;

  try {
    const { error } = await db.storage.from("product-images").upload(path, file, {
      cacheControl: "3600",
      upsert: false
    });
    if (error) throw error;
    const { data } = db.storage.from("product-images").getPublicUrl(path);
    const url = data && data.publicUrl;
    if (!url) throw new Error("public URL পাওয়া যায়নি");
    setImgMsg("ok", "✓ নতুন ছবি আপলোড হয়েছে।");
    return url;
  } catch (err) {
    const raw = String((err && err.message) || err || "");
    setImgMsg("err", "ছবি আপলোড ব্যর্থ: " + raw);
    return "";
  }
};

async function uploadProductImage(file) {
  const db = getDb();
  if (!db) { setImgMsg( "err", "সেশন পাওয়া যায়নি — আবার লগইন করুন।"); return; }
  if (state.uploading) return;

  const okType = /^image\/(jpeg|jpg|png|webp)$/i.test(file.type || "");
  const extMatch = /\.(jpe?g|png|webp)$/i.exec(file.name || "");
  if (!okType && !extMatch) {
    setImgMsg( "err", "শুধু JPG / PNG / WEBP ছবি দিন।");
    return;
  }
  if (file.size > MAX_IMAGE_BYTES) {
    setImgMsg( "err", "ছবি ২MB-এর কম হতে হবে।");
    return;
  }

  const ext = (extMatch ? extMatch[1] : "jpg").toLowerCase().replace("jpeg", "jpg");
  const safeStem = (v, fallback) => String(v || "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || fallback;

  /* `<sku>-<timestamp>.<ext>` — existing product-এর SKU খুঁজি, না পেলে নামের slug */
  const productName = String($("#pname")?.value || "").trim();
  let stem = safeStem(productName, "product");
  if (productName) {
    try {
      const { data } = await db.from("products").select("sku").eq("name", productName).limit(1);
      const sku = data && data[0] && data[0].sku;
      if (sku) stem = safeStem(sku, stem);
    } catch (e) { /* SKU lookup optional */ }
  }
  const path = `${stem}-${Date.now()}.${ext}`;

  const btn = $("#pimgUploadBtn");
  state.uploading = true;
  /* পণ্য ফর্ম যেন আপলোড শেষ হওয়ার আগে সেভ না হয় */
  document.documentElement.setAttribute("data-img-uploading", "1");
  if (btn) { btn.disabled = true; btn.textContent = "আপলোড…"; }
  setImgMsg( "", "আপলোড হচ্ছে…");

  try {
    const { error } = await db.storage.from("product-images").upload(path, file, {
      cacheControl: "3600",
      upsert: false
    });
    if (error) throw error;

    const { data } = db.storage.from("product-images").getPublicUrl(path);
    const publicUrl = data && data.publicUrl;
    if (!publicUrl) throw new Error("public URL পাওয়া যায়নি");

    /* একাধিক ছবি হলে সবগুলোই তালিকায় যোগ হবে */
    const added = (typeof window.ShopNozAddProductImage === "function")
      ? window.ShopNozAddProductImage(publicUrl)
      : false;

    if (!added) {
      const input = $("#pimg");
      if (input) input.value = publicUrl;
    }
    syncImageThumb();
    setImgMsg( "ok", "✓ ছবি আপলোড হয়েছে।");
    toast("ছবি আপলোড সফল।", "ok");
  } catch (err) {
    const raw = String((err && err.message) || err || "");
    const bucketMissing = /bucket not found|Bucket.*not found|404|not exist|resource was not found/i.test(raw);
    const rls = /row-level security|unauthorized|403/i.test(raw);

    setImgMsg("err", bucketMissing
      ? "product-images বাকেট পাওয়া যায়নি — " + SQL_HINT + "।"
      : rls
        ? "আপলোড অনুমতি নেই (RLS) — Supabase-এ supabase/fix-product-image-upload.sql রান করুন।"
        : "আপলোড ব্যর্থ: " + raw);
  } finally {
    state.uploading = false;
    document.documentElement.removeAttribute("data-img-uploading");
    if (btn) { btn.disabled = false; btn.textContent = "আপলোড"; }
  }
}
