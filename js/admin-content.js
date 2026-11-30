/* ============================================================
   ShopNoz Admin — CONTENT & COMMERCE
   ------------------------------------------------------------
   নতুন ট্যাব:
     • #tab-seo       — site_settings('seo') এডিট + Google preview
     • #tab-sections  — home_sections CRUD + লাইভ অর্ডার প্রিভিউ
     • #tab-pages     — site_pages লিস্ট/এডিট (drawer + mini-markdown preview)
   এক্সট্রা:
     • product variants (products form-এর ভিতরে)      product_variants
     • couriers (Settings)                            couriers
     • courier + tracking (order drawer)              orders.courier_name …
     • stock alerts (Inventory)                       stock_alerts
   প্রতিটি টেবিল আলাদাভাবে গার্ডেড — একটা না থাকলেও বাকিগুলো চলে।
   ============================================================ */

import { createAdminClient } from "./supabase-client.js";
import { SUPABASE_URL, SUPABASE_ANON_KEY } from "./config.js";

const TOKEN_KEY = "shopnoz_admin_token";
const HINT_OPS2 = "supabase/feat-ops-2.sql রান করুন";
const HINT_OPS3 = "supabase/feat-ops-3.sql রান করুন";
const HINT_VARIANTS = "supabase/feat-product-extras.sql রান করুন";

/* ------------------------------------------------------------
   কুরিয়ার Edge Function কল — সরাসরি fetch (কোনো আলাদা মডিউল নয়)
   ------------------------------------------------------------ */
async function invokeCourierBook(body) {
  const base = String(SUPABASE_URL).replace(/\/$/, "");
  let token = "";
  /* অ্যাডমিন টোকেন sessionStorage-এ থাকে (পুরনো ভার্সনে localStorage-ও) */
  try {
    token = sessionStorage.getItem("shopnoz_admin_token")
         || localStorage.getItem("shopnoz_admin_token")
         || "";
  } catch (e) { token = ""; }

  const res = await fetch(`${base}/functions/v1/courier-book`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      apikey: SUPABASE_ANON_KEY,
      Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
      "x-admin-token": token
    },
    body: JSON.stringify(body || {})
  });

  let data = {};
  try { data = await res.json(); } catch (e) { /* ignore */ }

  if (!res.ok) {
    const err = new Error(data.error || data.message || `HTTP ${res.status}`);
    err.status = res.status;
    err.code = String(data.error || data.code || "");
    err.hint = String(data.hint || data.message || "");
    err.detail = data.detail || null;      /* db_errors ইত্যাদি ডায়াগনস্টিক */
    throw err;
  }
  return data;
}

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const money = (n) => "৳" + Number(n || 0).toLocaleString("en-US", { maximumFractionDigits: 2 });

const state = {
  db: null,
  products: [],
  couriers: [],
  courierCreds: {},
  sections: [],
  pages: [],
  alerts: [],
  alertFilter: "",
  /* variants */
  variantsTable: null,        // null = unknown, true = ok, false = missing
  variantProductId: null,
  variantLoadedIds: [],
  /* editors */
  editingSectionId: null,
  editingPageSlug: null,
  editingCourierId: null,
  /* order drawer */
  shipToken: 0,
  shipOrderRef: null,
  shipCols: null,             // null = unknown, true/false
  missing: { seo: "", sections: "", pages: "", couriers: "", alerts: "", variants: "", shipping: "" },
  loaded: { seo: false, sections: false, pages: false, couriers: false, alerts: false }
};

/* ------------------------- helpers ------------------------- */
function getDb() {
  if (state.db) return state.db;
  let token = "";
  try { token = sessionStorage.getItem(TOKEN_KEY) || ""; } catch (e) { /* ignore */ }
  if (!token) return null;
  state.db = createAdminClient(token);
  return state.db;
}

function isMissing(err) {
  if (!err) return false;
  const code = String(err.code || "");
  return code === "PGRST205" || code === "42P01" || code === "PGRST202" ||
    /could not find the table|relation .* does not exist|schema cache/i.test(String(err.message || ""));
}

function isMissingColumn(err) {
  if (!err) return false;
  return String(err.code || "") === "PGRST204" ||
    /column .* does not exist|could not find the '.*' column|schema cache/i.test(String(err.message || ""));
}

function flash(sel, kind, text) {
  const el = $(sel);
  if (!el) return;
  el.className = "msg" + (kind ? " " + kind : "");
  el.textContent = text || "";
}

function toast(text, kind) {
  document.dispatchEvent(new CustomEvent("admin:toast", { detail: { text, kind } }));
}

function fmtDateTime(v) {
  if (!v) return "—";
  const d = new Date(v);
  if (isNaN(d)) return "—";
  return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short" }) + " · " +
    d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
}

function slugifyKey(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}

function showSetup(sel, show, message) {
  const el = $(sel);
  if (!el) return;
  if (show) el.innerHTML = message || "";
  el.hidden = !show;
}

/* mini-markdown — js/page-view.js এর storefront subset এর হুবহু সমান আউটপুট */
function escapeHtml(value) {
  return String(value == null ? "" : value)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function safeUrl(raw) {
  const url = String(raw || "").trim();
  if (!url) return "";
  if (/^https?:\/\/[^\s]+$/i.test(url)) return url;
  if (/^mailto:[^\s]+$/i.test(url)) return url;
  if (/^tel:[+\d\s-]+$/i.test(url)) return url;
  if (/^\/[^/\s]/.test(url) || url === "/") return url;
  if (/^[a-z0-9][a-z0-9._-]*(?:\/[^\s]*)?\.(?:html|htm)(?:\?[^\s]*)?$/i.test(url)) return url;
  if (/^\?[^\s]+$/.test(url)) return url;
  return "";
}

function mdInline(escaped) {
  let text = escaped;
  text = text.replace(/\[([^\]]{1,200})\]\(([^)\s]{1,500})\)/g, (m, label, url) => {
    const href = safeUrl(url.replace(/&amp;/g, "&"));
    if (!href) return label;
    const external = /^https?:\/\//i.test(href);
    return '<a href="' + escapeHtml(href) + '"' + (external ? ' target="_blank" rel="noopener noreferrer"' : "") + ">" + label + "</a>";
  });
  text = text.replace(/\*\*([^*\n]{1,300})\*\*/g, "<strong>$1</strong>");
  text = text.replace(/`([^`\n]{1,200})`/g, "<code>$1</code>");
  return text;
}

function renderMarkdown(md) {
  const lines = String(md == null ? "" : md).replace(/\r\n?/g, "\n").split("\n");
  const out = [];
  let paragraph = [];
  let list = [];

  const flushParagraph = () => {
    if (!paragraph.length) return;
    out.push("<p>" + paragraph.join("<br>") + "</p>");
    paragraph = [];
  };
  const flushList = () => {
    if (!list.length) return;
    out.push("<ul>" + list.map((item) => "<li>" + item + "</li>").join("") + "</ul>");
    list = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i].replace(/\s+$/, "");
    const escaped = escapeHtml(raw);
    const trimmed = escaped.trim();

    if (!trimmed) { flushParagraph(); flushList(); continue; }

    const heading = trimmed.match(/^(#{2,4})\s+(.*)$/);
    if (heading) {
      flushParagraph(); flushList();
      const level = heading[1].length <= 3 ? "h2" : "h3";
      out.push("<" + level + ">" + mdInline(heading[2].trim()) + "</" + level + ">");
      continue;
    }

    const item = trimmed.match(/^[-*•]\s+(.*)$/);
    if (item) { flushParagraph(); list.push(mdInline(item[1].trim())); continue; }

    flushList();
    paragraph.push(mdInline(trimmed));
  }
  flushParagraph();
  flushList();
  return out.join("");
}

/* ============================================================
   1. PRODUCT VARIANTS  (inside #productForm)
   ============================================================ */
function variantRowsBody() { return $("#ctVariantRows"); }

function fillVariantLists(product) {
  const sizes = Array.isArray(product && product.sizes) ? product.sizes.filter(Boolean) : [];
  const colors = Array.isArray(product && product.colors) ? product.colors.filter(Boolean) : [];
  const sizeList = $("#ctSizeOptions");
  if (sizeList) sizeList.innerHTML = sizes.map((s) => `<option value="${esc(s)}"></option>`).join("");
  const colorList = $("#ctColorOptions");
  if (colorList) colorList.innerHTML = colors.map((c) => `<option value="${esc(c)}"></option>`).join("");

  const chips = $("#ctColorChips");
  if (!chips) return;
  chips.innerHTML = colors.length
    ? colors.map((c) => `<button class="chip-btn ct-color-chip" type="button" data-ct-color="${esc(c)}">${esc(c)}</button>`).join("")
    : `<span class="legend">products.colors খালি — উপরের “Colors” ফিল্ডে রঙ লিখুন।</span>`;
}

function addVariantRow(v) {
  const tbody = variantRowsBody();
  /* সম্পাদনার জন্য কুরিয়ার বাছার তালিকা */
  const editSel = $("#ctEditCourier");
  const editRow = $("#ctEditRow");
  if (editSel) {
    const current = state.editingCourierId || "";
    editSel.innerHTML = `<option value="">— নতুন কুরিয়ার যোগ করছি —</option>` +
      state.couriers.map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join("");
    editSel.value = current;
    if (editRow) editRow.hidden = state.couriers.length === 0;
  }

  if (!tbody) return;
  const row = v || {};
  const tr = document.createElement("tr");
  tr.dataset.ctv = "1";
  if (row.id) tr.dataset.id = row.id;
  tr.innerHTML = `<td><input class="ct-var-input" data-k="size" list="ctSizeOptions" value="${esc(row.size || "")}" placeholder="M"></td>
    <td><input class="ct-var-input" data-k="color" list="ctColorOptions" value="${esc(row.color || "")}" placeholder="Black"></td>
    <td><input class="ct-var-input" data-k="stock" type="number" min="0" step="1" value="${row.stock != null ? Number(row.stock) : 0}"></td>
    <td><input class="ct-var-input" data-k="price" type="number" min="0" step="1" value="${row.price != null ? Number(row.price) : ""}" placeholder="—"></td>
    <td><button class="icon-btn" type="button" data-ctv-del title="Remove">✕</button></td>`;
  tbody.appendChild(tr);
}

function clearVariantRows() {
  const tbody = variantRowsBody();
  if (tbody) tbody.innerHTML = "";
  state.variantLoadedIds = [];
  state.variantProductId = null;
}

async function loadVariants(product) {
  const block = $("#ctVariantsBlock");
  if (!block) return;

  clearVariantRows();
  fillVariantLists(product || {});
  state.variantProductId = product && product.id ? product.id : null;

  if (state.variantsTable === false) {
    showSetup("#ctVariantsSetup", true,
      `product_variants টেবিল পাওয়া যায়নি — ভ্যারিয়েন্ট ব্লক বন্ধ আছে। <code>${HINT_VARIANTS}</code>`);
    block.classList.add("ct-off");
    return;
  }

  const db = getDb();
  if (!db || !state.variantProductId) {
    if (!state.variantProductId) showSetup("#ctVariantsSetup", false);
    return;
  }

  try {
    const { data, error } = await db
      .from("product_variants")
      .select("id,size,color,stock,price")
      .eq("product_id", state.variantProductId)
      .order("size", { ascending: true });
    if (error) throw error;
    state.variantsTable = true;
    state.missing.variants = "";
    showSetup("#ctVariantsSetup", false);
    block.classList.remove("ct-off");
    (data || []).forEach((v) => {
      addVariantRow(v);
      state.variantLoadedIds.push(v.id);
    });
    if (!(data || []).length) flash("#ctVariantMsg", "", "এই প্রোডাক্টে এখনো কোনো ভ্যারিয়েন্ট নেই।");
    else flash("#ctVariantMsg", "", "");
  } catch (err) {
    if (isMissing(err)) {
      state.variantsTable = false;
      state.missing.variants = err.message || HINT_VARIANTS;
      showSetup("#ctVariantsSetup", true,
        `product_variants টেবিল পাওয়া যায়নি — ভ্যারিয়েন্ট ব্লক বন্ধ আছে। <code>${HINT_VARIANTS}</code>`);
      block.classList.add("ct-off");
      return;
    }
    flash("#ctVariantMsg", "err", "ভ্যারিয়েন্ট লোড হয়নি: " + (err.message || "unknown"));
  }
}

function collectVariantRows() {
  const tbody = variantRowsBody();
  if (!tbody) return { rows: [], error: "" };
  const rows = [];
  const seen = {};
  let error = "";
  Array.from(tbody.querySelectorAll("tr[data-ctv]")).forEach((tr) => {
    if (error) return;
    const read = (k) => { const el = $('[data-k="' + k + '"]', tr); return el ? el.value : ""; };
    const size = String(read("size") || "").trim();
    const color = String(read("color") || "").trim();
    const stockRaw = String(read("stock") || "").trim();
    const priceRaw = String(read("price") || "").trim();
    const stock = stockRaw === "" ? 0 : Number(stockRaw);

    if (!size && !color) { error = "প্রতিটি রো-তে size বা color অন্তত একটা দিন।"; return; }
    if (!Number.isFinite(stock) || stock < 0) { error = "Stock সংখ্যা হতে হবে এবং ০ বা তার বেশি।"; return; }
    const sig = size.toLowerCase() + "|" + color.toLowerCase();
    if (seen[sig]) { error = "একই size + color দুইবার আছে: " + (size || "—") + " · " + (color || "—"); return; }
    seen[sig] = true;

    rows.push({
      tr,
      id: tr.dataset.id || "",
      size: size || null,
      color: color || null,
      stock: Math.round(stock),
      price: priceRaw === "" ? null : Number(priceRaw) || 0
    });
  });
  return { rows, error };
}

/* admin.js থেকে ডাকা হয় — product save সফল হলে */
async function saveVariants(productId) {
  const block = $("#ctVariantsBlock");
  if (!block || state.variantsTable === false) return { ok: true, skipped: true };
  const db = getDb();
  if (!db) return { ok: false, skipped: true };
  const id = productId || state.variantProductId;
  if (!id) return { ok: true, skipped: true };

  const { rows, error } = collectVariantRows();
  if (error) { flash("#ctVariantMsg", "err", error); return { ok: false, error }; }

  const existingIds = rows.filter((r) => r.id).map((r) => r.id);
  const removed = state.variantLoadedIds.filter((vid) => !existingIds.includes(vid));

  try {
    for (const row of rows) {
      const payload = { product_id: id, size: row.size, color: row.color, stock: row.stock, price: row.price };
      let res;
      if (row.id) {
        res = await db.from("product_variants").update(payload).eq("id", row.id);
      } else {
        res = await db
          .from("product_variants")
          .upsert(payload, { onConflict: "product_id,size,color" })
          .select("id")
          .single();
        /* নতুন রো-র id ধরে রাখি, নাহলে পরের সেভে আবার insert হয়ে duplicate হবে */
        if (!res.error && res.data && res.data.id) {
          row.id = res.data.id;
          if (row.tr) row.tr.dataset.id = res.data.id;
        }
      }
      if (res.error) throw res.error;
    }
    if (removed.length) {
      const { error: delErr } = await db.from("product_variants").delete().in("id", removed);
      if (delErr) throw delErr;
    }
    state.variantsTable = true;
    state.variantLoadedIds = rows.filter((r) => r.id).map((r) => r.id);
    flash("#ctVariantMsg", "ok", rows.length ? rows.length + " ভ্যারিয়েন্ট সেভ হয়েছে।" : "সব ভ্যারিয়েন্ট মুছে ফেলা হয়েছে।");
    return { ok: true };
  } catch (err) {
    if (isMissing(err)) {
      state.variantsTable = false;
      block.classList.add("ct-off");
      showSetup("#ctVariantsSetup", true,
        `product_variants টেবিল পাওয়া যায়নি — ভ্যারিয়েন্ট সেভ হয়নি। <code>${HINT_VARIANTS}</code>`);
      return { ok: false, missing: true };
    }
    flash("#ctVariantMsg", "err", "ভ্যারিয়েন্ট সেভ ব্যর্থ: " + (err.message || "unknown"));
    return { ok: false, error: err.message };
  }
}

function bindVariants() {
  $("#ctVariantAdd")?.addEventListener("click", () => {
    addVariantRow({});
    flash("#ctVariantMsg", "", "");
  });

  $("#ctVariantRows")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-ctv-del]");
    if (!btn) return;
    const tr = btn.closest("tr[data-ctv]");
    if (tr) tr.remove();
  });

  $("#ctVariantRows")?.addEventListener("input", (e) => {
    const input = e.target;
    if (!input || input.dataset.k !== "stock") return;
    if (input.value !== "" && Number(input.value) < 0) input.value = "0";
  });

  $("#ctColorChips")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-ct-color]");
    if (!btn) return;
    const color = btn.dataset.ctColor || "";
    const tbody = variantRowsBody();
    const last = tbody ? tbody.querySelector("tr[data-ctv]:last-child") : null;
    const colorInput = last ? $('[data-k="color"]', last) : null;
    if (colorInput && !colorInput.value) { colorInput.value = color; return; }
    addVariantRow({ color });
  });
}

/* ============================================================
   2. SEO  (#tab-seo)
   ============================================================ */
const SEO_DEFAULT = {
  site_title: "",
  meta_description: "",
  og_image: "",
  canonical_base: "",
  robots: "index,follow"
};

function seoValues() {
  return {
    site_title: ($("#ctSeoTitle")?.value || "").trim(),
    meta_description: ($("#ctSeoDesc")?.value || "").trim(),
    og_image: ($("#ctSeoOg")?.value || "").trim(),
    canonical_base: ($("#ctSeoCanonical")?.value || "").trim(),
    robots: ($("#ctSeoRobots")?.value || "").trim()
  };
}

function renderSeoPreview() {
  const v = seoValues();
  const title = v.site_title || "ShopNoz";
  const desc = v.meta_description || "Add a meta description to control the Google snippet.";
  const base = v.canonical_base || "https://shopnoz.com";
  const url = String(base).replace(/\/+$/, "") + "/index.html";

  const set = (sel, text) => { const el = $(sel); if (el) el.textContent = text; };
  set("#ctSerpTitle", title.slice(0, 60) || "—");
  set("#ctSerpDesc", desc.slice(0, 160) || "—");
  set("#ctSerpUrl", url);

  const tCount = $("#ctSeoTitleCount");
  const dCount = $("#ctSeoDescCount");
  if (tCount) {
    tCount.textContent = title.length + " / 60";
    tCount.className = "ct-count" + (title.length > 60 ? " over" : "");
  }
  if (dCount) {
    dCount.textContent = desc.length + " / 160";
    dCount.className = "ct-count" + (desc.length > 160 ? " over" : "");
  }
}

async function loadSeo() {
  const db = getDb();
  if (!db) return;
  showSetup("#ctSeoSetup", false);
  try {
    const { data, error } = await db.from("site_settings").select("key,value").eq("key", "seo").limit(1);
    if (error) throw error;
    const value = data && data[0] && data[0].value && typeof data[0].value === "object" ? data[0].value : {};
    const merged = { ...SEO_DEFAULT, ...value };
    if ($("#ctSeoTitle")) $("#ctSeoTitle").value = merged.site_title || "";
    if ($("#ctSeoDesc")) $("#ctSeoDesc").value = merged.meta_description || "";
    if ($("#ctSeoOg")) $("#ctSeoOg").value = merged.og_image || "";
    if ($("#ctSeoCanonical")) $("#ctSeoCanonical").value = merged.canonical_base || "";
    if ($("#ctSeoRobots")) $("#ctSeoRobots").value = merged.robots || "index,follow";
    state.loaded.seo = true;
    renderSeoPreview();
  } catch (err) {
    if (isMissing(err)) {
      showSetup("#ctSeoSetup", true,
        `site_settings টেবিল পাওয়া যায়নি — SEO সেভ হবে না। <code>${HINT_OPS3}</code>`);
      return;
    }
    flash("#ctSeoMsg", "err", "SEO লোড ব্যর্থ: " + (err.message || "unknown"));
  }
}


/* ------------------------------------------------------------
   SEO — প্রতিটি সেকশনের আলাদা সেভ
   ------------------------------------------------------------ */
const SEO_FIELDS = {
  search: { site_title: "#ctSeoTitle", meta_description: "#ctSeoDesc", og_image: "#ctSeoOg", theme_color: "#ctSeoTheme" },
  tracking: { ga4_id: "#ctSeoGa4", gtm_id: "#ctSeoGtm", pixel_id: "#ctSeoPixel", capi_token: "#ctSeoCapi" },
  indexing: { canonical_base: "#ctSeoCanonical", robots: "#ctSeoRobots", search_console: "#ctSeoSc" }
};

function readSeoAll() {
  const out = {};
  Object.values(SEO_FIELDS).forEach((group) => {
    Object.entries(group).forEach(([key, sel]) => {
      const el = $(sel);
      if (el) out[key] = String(el.value || "").trim();
    });
  });
  return out;
}

async function saveSeoGroup(group) {
  const db = getDb();
  const btn = $(`[data-seo-save="${group}"]`);
  const msg = $(`[data-seo-msg="${group}"]`);
  if (!db) return;

  const old = btn ? btn.textContent : "";
  if (btn) { btn.disabled = true; btn.textContent = "সেভ হচ্ছে…"; }
  if (msg) { msg.className = "msg"; msg.textContent = "সেভ হচ্ছে…"; }

  try {
    /* আগের পুরো ভ্যালুটা পড়ি — অন্য সেকশনের সেটিংস মুছে না যায় */
    const { data } = await db.from("site_settings").select("value").eq("key", "seo").maybeSingle();
    const current = (data && data.value && typeof data.value === "object") ? data.value : {};

    const next = { ...current, ...readSeoAll() };

    const { error } = await db
      .from("site_settings")
      .upsert({ key: "seo", value: next, updated_at: new Date().toISOString() }, { onConflict: "key" });
    if (error) throw error;

    if (msg) {
      msg.className = "msg ok";
      msg.textContent = "সেভ হয়েছে · " + new Date().toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
    }
    renderSeoPreview();
  } catch (err) {
    if (msg) { msg.className = "msg err"; msg.textContent = "সেভ ব্যর্থ: " + (err.message || "unknown"); }
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = old; }
  }
}

async function submitSeo(e) {
  e.preventDefault();
  const db = getDb();
  if (!db) return;
  const value = seoValues();
  flash("#ctSeoMsg", "", "Saving…");
  try {
    const { error } = await db
      .from("site_settings")
      .upsert({ key: "seo", value, updated_at: new Date().toISOString() }, { onConflict: "key" });
    if (error) throw error;
    flash("#ctSeoMsg", "ok", "SEO সেভ হয়েছে · " + new Date().toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }));
    renderSeoPreview();
  } catch (err) {
    if (isMissing(err)) {
      showSetup("#ctSeoSetup", true,
        `site_settings টেবিল পাওয়া যায়নি — SEO সেভ হয়নি। <code>${HINT_OPS3}</code>`);
      flash("#ctSeoMsg", "err", "সেভ ব্যর্থ (টেবিল নেই)।");
      return;
    }
    flash("#ctSeoMsg", "err", "সেভ ব্যর্থ: " + (err.message || "unknown"));
  }
}

/* ============================================================
   3. HOMEPAGE SECTIONS  (#tab-sections)
   ============================================================ */
function sortSections(rows) {
  return rows.slice().sort((a, b) => {
    const ao = Number(a.sort_order) || 0;
    const bo = Number(b.sort_order) || 0;
    if (ao !== bo) return ao - bo;
    return String(a.key || "").localeCompare(String(b.key || ""));
  });
}

async function loadSections() {
  const db = getDb();
  if (!db) return;
  try {
    const { data, error } = await db
      .from("home_sections")
      .select("id,key,title,subtitle,kind,limit_count,sort_order,active")
      .order("sort_order", { ascending: true });
    if (error) throw error;
    state.sections = sortSections(data || []);
    state.loaded.sections = true;
    showSetup("#ctSectionsSetup", false);
    renderSections();
  } catch (err) {
    state.sections = [];
    if (isMissing(err)) {
      showSetup("#ctSectionsSetup", true,
        `home_sections টেবিল পাওয়া যায়নি — সেকশন CRUD বন্ধ। <code>${HINT_OPS3}</code>`);
      renderSections();
      return;
    }
    flash("#ctSectionMsg", "err", "সেকশন লোড ব্যর্থ: " + (err.message || "unknown"));
  }
}

function renderSections() {
  const rows = sortSections(state.sections);
  const count = $("#ctSectionCount");
  if (count) count.textContent = String(rows.length);

  const tbody = $("#ctSectionRows");
  if (tbody) {
    tbody.innerHTML = rows.length
      ? rows.map((s) => `<tr>
          <td class="code">${esc(s.key || "—")}</td>
          <td><span class="who">${esc(s.title || "—")}</span><span class="small">${esc(s.subtitle || "")}</span></td>
          <td class="small">${esc(s.kind || "grid")}</td>
          <td class="num">${Number(s.limit_count) || 0}</td>
          <td class="num">${Number(s.sort_order) || 0}</td>
          <td><span class="status ${s.active === false ? "Cancelled" : "Delivered"}">${s.active === false ? "Hidden" : "Live"}</span></td>
          <td style="white-space:nowrap">
            <button class="btn ghost tiny" data-ct-sec-edit="${esc(s.id)}">Edit</button>
            <button class="icon-btn" data-ct-sec-del="${esc(s.id)}" title="Delete">✕</button>
          </td>
        </tr>`).join("")
      : `<tr><td colspan="7" class="small">No sections yet.</td></tr>`;
  }
  const empty = $("#ctSectionsEmpty");
  if (empty) empty.hidden = rows.length > 0;

  const preview = $("#ctSectionPreview");
  if (preview) {
    preview.innerHTML = rows.length
      ? rows.map((s, i) => `<li>
          <span class="ct-ord">${i + 1}</span>
          <span class="ct-ord-main"><b>${esc(s.title || s.key || "—")}</b><small>${esc(s.key || "")} · ${esc(s.kind || "grid")} · ${Number(s.limit_count) || 0} items</small></span>
          <span class="chip ${s.active === false ? "warn" : "up"}">${s.active === false ? "hidden" : "live"}</span>
        </li>`).join("")
      : `<li class="ct-ord-empty">কোনো সেকশন নেই — নতুন সেকশন যোগ করুন।</li>`;
  }
}

function enterSectionEdit(s) {
  state.editingSectionId = s.id;
  if ($("#ctSecKey")) { $("#ctSecKey").value = s.key || ""; $("#ctSecKey").readOnly = true; }
  if ($("#ctSecTitle")) $("#ctSecTitle").value = s.title || "";
  if ($("#ctSecSubtitle")) $("#ctSecSubtitle").value = s.subtitle || "";
  if ($("#ctSecKind")) $("#ctSecKind").value = s.kind || "grid";
  if ($("#ctSecLimit")) $("#ctSecLimit").value = s.limit_count != null ? Number(s.limit_count) : 8;
  if ($("#ctSecSort")) $("#ctSecSort").value = s.sort_order != null ? Number(s.sort_order) : 0;
  if ($("#ctSecActive")) $("#ctSecActive").checked = s.active !== false;
  if ($("#ctSaveSection")) $("#ctSaveSection").textContent = "Update section";
  if ($("#ctSectionFormTitle")) $("#ctSectionFormTitle").textContent = "Edit section";
  flash("#ctSectionMsg", "", "Editing: " + (s.key || ""));
}

function exitSectionEdit() {
  state.editingSectionId = null;
  $("#ctSectionForm")?.reset();
  if ($("#ctSecKey")) $("#ctSecKey").readOnly = false;
  if ($("#ctSecActive")) $("#ctSecActive").checked = true;
  if ($("#ctSaveSection")) $("#ctSaveSection").textContent = "Add section";
  if ($("#ctSectionFormTitle")) $("#ctSectionFormTitle").textContent = "Add section";
}

async function submitSection(e) {
  e.preventDefault();
  const db = getDb();
  if (!db) return;

  const key = state.editingSectionId
    ? String($("#ctSecKey")?.value || "").trim()
    : slugifyKey($("#ctSecKey")?.value || "");
  if (!key) { flash("#ctSectionMsg", "err", "Key দিন (slug-like, যেমন new_arrivals)।"); return; }

  if (!state.editingSectionId && state.sections.some((s) => String(s.key) === key)) {
    flash("#ctSectionMsg", "err", "এই key আগেই আছে: " + key);
    return;
  }

  const limitRaw = String($("#ctSecLimit")?.value || "").trim();
  const sortRaw = String($("#ctSecSort")?.value || "").trim();
  const payload = {
    key,
    title: ($("#ctSecTitle")?.value || "").trim() || null,
    subtitle: ($("#ctSecSubtitle")?.value || "").trim() || null,
    kind: ($("#ctSecKind")?.value || "grid").trim() || "grid",
    limit_count: limitRaw === "" ? 8 : Math.max(1, Math.round(Number(limitRaw) || 8)),
    sort_order: sortRaw === "" ? 0 : Math.round(Number(sortRaw) || 0),
    active: $("#ctSecActive") ? $("#ctSecActive").checked : true
  };

  flash("#ctSectionMsg", "", "Saving…");
  try {
    if (state.editingSectionId) {
      const { error } = await db.from("home_sections").update(payload).eq("id", state.editingSectionId);
      if (error) throw error;
      flash("#ctSectionMsg", "ok", "সেকশন আপডেট হয়েছে।");
    } else {
      const { error } = await db.from("home_sections").upsert(payload, { onConflict: "key" });
      if (error) throw error;
      flash("#ctSectionMsg", "ok", "সেকশন যোগ হয়েছে।");
    }
    exitSectionEdit();
    await loadSections();
  } catch (err) {
    if (isMissing(err)) {
      showSetup("#ctSectionsSetup", true,
        `home_sections টেবিল পাওয়া যায়নি — সেভ হয়নি। <code>${HINT_OPS3}</code>`);
      flash("#ctSectionMsg", "err", "সেভ ব্যর্থ (টেবিল নেই)।");
      return;
    }
    flash("#ctSectionMsg", "err", "সেভ ব্যর্থ: " + (err.message || "unknown"));
  }
}

async function deleteSection(id) {
  const db = getDb();
  if (!db || !id) return;
  const row = state.sections.find((s) => String(s.id) === String(id));
  if (!window.confirm("সেকশন মুছে ফেলবেন" + (row ? ": " + (row.key || row.title) : "") + "?")) return;
  try {
    const { error } = await db.from("home_sections").delete().eq("id", id);
    if (error) throw error;
    state.sections = state.sections.filter((s) => String(s.id) !== String(id));
    renderSections();
    toast("সেকশন মুছে ফেলা হয়েছে।", "");
  } catch (err) {
    toast("মুছতে ব্যর্থ: " + (err.message || "unknown"), "err");
  }
}

function bindSections() {
  $("#ctSectionForm")?.addEventListener("submit", submitSection);
  $("#ctSectionCancel")?.addEventListener("click", () => { exitSectionEdit(); flash("#ctSectionMsg", "", ""); });

  $("#ctSectionRows")?.addEventListener("click", (e) => {
    const editBtn = e.target.closest("[data-ct-sec-edit]");
    if (editBtn) {
      const s = state.sections.find((x) => String(x.id) === String(editBtn.dataset.ctSecEdit));
      if (s) enterSectionEdit(s);
      return;
    }
    const delBtn = e.target.closest("[data-ct-sec-del]");
    if (delBtn) deleteSection(delBtn.dataset.ctSecDel);
  });

  $("#ctSecKey")?.addEventListener("blur", () => {
    if (state.editingSectionId) return;
    const input = $("#ctSecKey");
    if (input && input.value) input.value = slugifyKey(input.value);
  });
}

/* ============================================================
   4. SITE PAGES  (#tab-pages + #ctPageModal)
   ============================================================ */
async function loadPages() {
  const db = getDb();
  if (!db) return;
  try {
    const { data, error } = await db
      .from("site_pages")
      .select("slug,title,body_md,meta_title,meta_description,active,updated_at")
      .order("slug", { ascending: true });
    if (error) throw error;
    state.pages = data || [];
    state.loaded.pages = true;
    showSetup("#ctPagesSetup", false);
    renderPages();
  } catch (err) {
    state.pages = [];
    if (isMissing(err)) {
      showSetup("#ctPagesSetup", true,
        `site_pages টেবিল পাওয়া যায়নি — পেজ এডিটর বন্ধ। <code>${HINT_OPS2}</code>`);
      renderPages();
      return;
    }
    flash("#ctPageMsg", "err", "পেজ লোড ব্যর্থ: " + (err.message || "unknown"));
  }
}

function renderPages() {
  const rows = state.pages;
  const count = $("#ctPageCount");
  if (count) count.textContent = String(rows.length);

  const tbody = $("#ctPageRows");
  if (tbody) {
    tbody.innerHTML = rows.length
      ? rows.map((p) => `<tr>
          <td class="code">${esc(p.slug || "—")}</td>
          <td><span class="who">${esc(p.title || "—")}</span><span class="small">${esc(p.meta_title || "")}</span></td>
          <td><span class="status ${p.active === false ? "Cancelled" : "Delivered"}">${p.active === false ? "Draft" : "Live"}</span></td>
          <td class="small">${fmtDateTime(p.updated_at)}</td>
          <td style="white-space:nowrap">
            <button class="btn ghost tiny" data-ct-page-edit="${esc(p.slug)}">Edit</button>
            <button class="icon-btn" data-ct-page-del="${esc(p.slug)}" title="Delete">✕</button>
          </td>
        </tr>`).join("")
      : `<tr><td colspan="5" class="small">No pages yet.</td></tr>`;
  }
  const empty = $("#ctPagesEmpty");
  if (empty) empty.hidden = rows.length > 0;
}

function setPagePreview(on) {
  const pane = $("#ctPagePreview");
  const btn = $("#ctPagePreviewBtn");
  const area = $("#ctPageBody");
  if (!pane || !btn || !area) return;
  pane.hidden = !on;
  btn.textContent = on ? "preview বন্ধ" : "preview";
  if (on) pane.innerHTML = renderMarkdown(area.value);
  else pane.innerHTML = "";
}

function openPageEditor(page) {
  const modal = $("#ctPageModal");
  if (!modal) return;
  const isEdit = !!page;
  state.editingPageSlug = isEdit ? page.slug : null;

  if ($("#ctPageTitle")) $("#ctPageTitle").value = isEdit ? (page.title || "") : "";
  if ($("#ctPageSlug")) {
    $("#ctPageSlug").value = isEdit ? (page.slug || "") : "";
    $("#ctPageSlug").readOnly = isEdit;
  }
  if ($("#ctPageBody")) $("#ctPageBody").value = isEdit ? (page.body_md || "") : "";
  if ($("#ctPageMetaTitle")) $("#ctPageMetaTitle").value = isEdit ? (page.meta_title || "") : "";
  if ($("#ctPageMetaDesc")) $("#ctPageMetaDesc").value = isEdit ? (page.meta_description || "") : "";
  if ($("#ctPageActive")) $("#ctPageActive").checked = isEdit ? page.active !== false : true;
  if ($("#ctPageModalTitle")) $("#ctPageModalTitle").textContent = isEdit ? "Edit page · " + page.slug : "New page";
  if ($("#ctPageDelete")) $("#ctPageDelete").hidden = !isEdit;

  setPagePreview(false);
  flash("#ctPageEditorMsg", "", isEdit ? "Editing: " + page.slug : "slug ছোট হাতের অক্ষরে, যেমন about");
  modal.hidden = false;
  document.body.style.overflow = "hidden";
}

function closePageEditor() {
  const modal = $("#ctPageModal");
  if (!modal) return;
  modal.hidden = true;
  document.body.style.overflow = "";
  state.editingPageSlug = null;
}

async function submitPage(e) {
  e.preventDefault();
  const db = getDb();
  if (!db) return;

  const title = ($("#ctPageTitle")?.value || "").trim();
  const slug = String($("#ctPageSlug")?.value || "").trim().toLowerCase();
  const isEdit = !!state.editingPageSlug;

  if (!title) { flash("#ctPageEditorMsg", "err", "Title দিন।"); return; }
  if (!/^[a-z0-9][a-z0-9-]{0,60}$/.test(slug)) {
    flash("#ctPageEditorMsg", "err", "Slug শুধু a-z, 0-9 এবং - (যেমন about, return-policy)।");
    return;
  }
  if (!isEdit && state.pages.some((p) => p.slug === slug)) {
    flash("#ctPageEditorMsg", "err", "এই slug আগেই আছে: " + slug);
    return;
  }

  const payload = {
    slug,
    title,
    body_md: $("#ctPageBody")?.value || "",
    meta_title: ($("#ctPageMetaTitle")?.value || "").trim() || null,
    meta_description: ($("#ctPageMetaDesc")?.value || "").trim() || null,
    active: $("#ctPageActive") ? $("#ctPageActive").checked : true,
    updated_at: new Date().toISOString()
  };

  flash("#ctPageEditorMsg", "", "Saving…");
  try {
    const { error } = await db.from("site_pages").upsert(payload, { onConflict: "slug" });
    if (error) throw error;
    flash("#ctPageEditorMsg", "ok", isEdit ? "পেজ আপডেট হয়েছে।" : "পেজ তৈরি হয়েছে।");
    await loadPages();
    closePageEditor();
    toast("পেজ সেভ হয়েছে: " + slug, "");
  } catch (err) {
    if (isMissing(err)) {
      showSetup("#ctPagesSetup", true,
        `site_pages টেবিল পাওয়া যায়নি — সেভ হয়নি। <code>${HINT_OPS2}</code>`);
      flash("#ctPageEditorMsg", "err", "সেভ ব্যর্থ (টেবিল নেই)।");
      return;
    }
    flash("#ctPageEditorMsg", "err", "সেভ ব্যর্থ: " + (err.message || "unknown"));
  }
}

async function deletePage(slug) {
  const db = getDb();
  if (!db || !slug) return;
  if (!window.confirm("পেজ মুছে ফেলবেন: " + slug + "?")) return;
  try {
    const { error } = await db.from("site_pages").delete().eq("slug", slug);
    if (error) throw error;
    state.pages = state.pages.filter((p) => p.slug !== slug);
    renderPages();
    closePageEditor();
    toast("পেজ মুছে ফেলা হয়েছে।", "");
  } catch (err) {
    toast("মুছতে ব্যর্থ: " + (err.message || "unknown"), "err");
  }
}

function bindPages() {
  $("#ctPageNew")?.addEventListener("click", () => openPageEditor(null));
  $("#ctPageForm")?.addEventListener("submit", submitPage);
  $("#ctPagePreviewBtn")?.addEventListener("click", () => {
    const pane = $("#ctPagePreview");
    setPagePreview(!!pane && pane.hidden);
  });
  $("#ctPageBody")?.addEventListener("input", () => {
    const pane = $("#ctPagePreview");
    if (pane && !pane.hidden) pane.innerHTML = renderMarkdown($("#ctPageBody").value);
  });
  $("#ctPageClose")?.addEventListener("click", closePageEditor);
  $("#ctPageCancel")?.addEventListener("click", closePageEditor);
  $("#ctPageDelete")?.addEventListener("click", () => deletePage(state.editingPageSlug));

  const modal = $("#ctPageModal");
  modal?.addEventListener("click", (e) => { if (e.target === modal) closePageEditor(); });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && modal && !modal.hidden) closePageEditor();
  });

  $("#ctPageRows")?.addEventListener("click", (e) => {
    const editBtn = e.target.closest("[data-ct-page-edit]");
    if (editBtn) {
      const p = state.pages.find((x) => x.slug === editBtn.dataset.ctPageEdit);
      if (p) openPageEditor(p);
      return;
    }
    const delBtn = e.target.closest("[data-ct-page-del]");
    if (delBtn) deletePage(delBtn.dataset.ctPageDel);
  });
}

/* ============================================================
   5. COURIERS  (Settings tab)
   ============================================================ */
async function loadCouriers() {
  const db = getDb();
  if (!db) return;
  try {
    const { data, error } = await db
      .from("couriers")
      .select("id,name,phone,tracking_url_template,active")
      .order("name", { ascending: true });
    if (error) throw error;
    state.couriers = data || [];
    state.missing.couriers = "";
    state.loaded.couriers = true;
    showSetup("#ctCourierSetup", false);

    /* API কনফিগও টেনে আনি — এডিট ফর্মে দেখানোর জন্য (ছোট সারি, নিরাপদ) */
    try {
      const creds = await db
        .from("courier_credentials")
        .select("courier_id,api_base,api_key,api_secret,store_id,username,password,auth_type,auth_header,booking_path,tracking_path,enabled");
      if (!creds.error && Array.isArray(creds.data)) {
        const map = {};
        creds.data.forEach((r) => { map[String(r.courier_id)] = r; });
        state.courierCreds = map;
      }
    } catch (e) { /* টেবিল না থাকলে চুপচাপ */ }

    renderCouriers();
  } catch (err) {
    state.couriers = [];
    if (isMissing(err)) {
      state.loaded.couriers = true;
      state.missing.couriers = err.message || HINT_OPS3;
      showSetup("#ctCourierSetup", true,
        `couriers টেবিল পাওয়া যায়নি — কুরিয়ার CRUD বন্ধ। <code>${HINT_OPS3}</code>`);
      renderCouriers();
      return;
    }
    flash("#ctCourierMsg", "err", "কুরিয়ার লোড ব্যর্থ: " + (err.message || "unknown"));
  }
}

function renderCouriers() {
  const rows = state.couriers;
  const count = $("#ctCourierCount");
  if (count) count.textContent = String(rows.length);

  const tbody = $("#ctCourierRows");
  if (tbody) {
    tbody.innerHTML = rows.length
      ? rows.map((c) => `<tr>
          <td><span class="who">${esc(c.name || "—")}</span><span class="small">${esc(c.phone || "")}</span></td>
          <td class="small ct-break">${c.tracking_url_template ? esc(c.tracking_url_template) : "—"}</td>
          <td><span class="status ${c.active === false ? "Cancelled" : "Delivered"}">${c.active === false ? "Off" : "Live"}</span></td>
          <td style="white-space:nowrap">
            <button class="btn ghost tiny" data-ct-test="${esc(c.id)}">টেস্ট</button>
            <button class="btn ghost tiny" data-ct-courier-edit="${esc(c.id)}">এডিট</button>
            <button class="icon-btn" data-ct-courier-del="${esc(c.id)}" title="Delete">✕</button>
          </td>
        </tr>`).join("")
      : `<tr><td colspan="4" class="small">এখনো কোনো কুরিয়ার নেই।</td></tr>`;
  }
  const empty = $("#ctCouriersEmpty");
  if (empty) empty.hidden = rows.length > 0;
}

/* ------------------------------------------------------------
   কুরিয়ার প্রিসেট — Steadfast / Pathao / নিজে
   ------------------------------------------------------------ */
const COURIER_PRESETS = {
  steadfast: {
    base: "https://portal.packzy.com/api/v1",
    booking: "/create_order",
    tracking: "consignment.consignment_id",
    authType: "header",
    authHeader: "Api-Key",
    phone: "09610001000",
    template: "https://steadfast.com.bd/track/{code}",
    hint: "portal.packzy.com → Settings → API থেকে Api-Key ও Secret-Key নিন। হেডারে দুটোই যায়।"
  },
  pathao: {
    base: "https://api-hermes.pathao.com",
    booking: "/aladdin/api/v1/orders",
    tracking: "data.consignment_id",
    authType: "bearer",
    authHeader: "",
    phone: "09610101010",
    template: "https://merchant.pathao.com/tracking?consignment_id={code}",
    hint: "Pathao-তে client_id + client_secret ছাড়াও Store ID ও মার্চেন্ট লগইন লাগে — সেগুলো এখানে নেই, দরকার হলে আলাদাভাবে বসাতে হবে। Steadfast-এ শুধু key + secret যথেষ্ট।"
  },
  custom: {
    base: "",
    booking: "/api/orders",
    tracking: "data.consignment_id",
    authType: "header",
    authHeader: "Api-Key",
    phone: "",
    template: "",
    hint: "নিজের কুরিয়ারের API ঠিকানা, key আর অর্ডার তৈরি করার path দিন।"
  }
};

function applyPreset(key) {
  const p = COURIER_PRESETS[key] || COURIER_PRESETS.custom;

  $$("#ctPresetBtns .preset-btn").forEach((b) => b.classList.toggle("active", b.dataset.preset === key));

  const set = (id, val) => { const el = $(id); if (el) el.value = val; };
  set("#ctApiBase", p.base);
  set("#ctBookingPath", p.booking);
  set("#ctTrackingPath", p.tracking);
  set("#ctAuthType", p.authType);
  set("#ctAuthHeader", p.authHeader);

  const phone = $("#ctCourierPhone");
  if (phone && !phone.value.trim() && p.phone) phone.value = p.phone;

  const tpl = $("#ctCourierTemplate");
  if (tpl && !tpl.value.trim() && p.template) tpl.value = p.template;

  const nameEl = $("#ctCourierName");
  if (nameEl && !nameEl.value.trim() && !state.editingCourierId) {
    nameEl.value = key === "steadfast" ? "Steadfast" : key === "pathao" ? "Pathao" : "";
  }

  /* Pathao-only ফিল্ড দেখানো/লুকানো */
  $$("[data-pathao-only]").forEach((el) => { el.hidden = key !== "pathao"; });

  /* প্রিসেট বাছলে নাম/ফোন/লিংক নিজে নিজে বসে — নামের ঘর লুকিয়ে যায় */
  const nameRow = $("#ctNameRow");
  /* এডিটের সময় নাম সবসময় দেখা যাবে, যাতে বদলানো যায় */
  if (nameRow) nameRow.hidden = key !== "custom" && !state.editingCourierId;
  const nameInput = $("#ctCourierName");
  if (nameInput && key !== "custom" && !state.editingCourierId) {
    nameInput.value = key === "steadfast" ? "Steadfast" : "Pathao";
  }
  if (nameInput && key === "custom" && !state.editingCourierId) nameInput.value = "";

  const hint = $("#ctApiHint");
  if (hint) hint.textContent = p.hint;
}

/* কনফিগ সেভ (couriers সেভ হওয়ার পরে) */
async function saveCourierCredentials(db, courierId) {
  const key = ($("#ctApiKey")?.value || "").trim();
  const secret = ($("#ctApiSecret")?.value || "").trim();
  const base = ($("#ctApiBase")?.value || "").trim();

  /* কিছুই দেওয়া নেই → কনফিগ ছোঁব না */
  if (!key && !secret && !base) return null;

  /* store_id কলাম numeric হলে খালি স্ট্রিং দিলে upsert ফেল করত —
     তাই খালি হলে null পাঠাই */
  const storeRaw = ($("#ctStoreId")?.value || "").trim();
  const extra = {
    store_id: storeRaw && !Number.isNaN(Number(storeRaw)) ? Number(storeRaw) : null,
    username: ($("#ctApiUser")?.value || "").trim() || null,
    password: ($("#ctApiPass")?.value || "").trim() || null
  };

  const payload = {
    courier_id: courierId,
    api_base: base || null,
    api_key: key || null,
    api_secret: secret || null,
    auth_type: ($("#ctAuthType")?.value || "header"),
    auth_header: ($("#ctAuthHeader")?.value || "Api-Key") || "Api-Key",
    booking_path: ($("#ctBookingPath")?.value || "/api/orders"),
    booking_method: "POST",
    tracking_path: ($("#ctTrackingPath")?.value || "data.consignment_id"),
    enabled: $("#ctApiEnabled") ? $("#ctApiEnabled").checked : false,
    updated_at: new Date().toISOString()
  };

  /* ফর্মে না থাকা Pathao-তথ্য আগের মান থাকলে মুছে ফেলি না */
  if (extra.store_id) payload.store_id = extra.store_id;
  if (extra.username) payload.username = extra.username;
  if (extra.password) payload.password = extra.password;

  const { error } = await db.from("courier_credentials").upsert(payload, { onConflict: "courier_id" });
  if (error) throw error;
  return payload;
}

function enterCourierEdit(c) {
  state.editingCourierId = c.id;
  if ($("#ctCourierName")) { $("#ctCourierName").value = c.name || ""; $("#ctCourierName").readOnly = true; }
  if ($("#ctCourierPhone")) $("#ctCourierPhone").value = c.phone || "";
  if ($("#ctCourierTemplate")) $("#ctCourierTemplate").value = c.tracking_url_template || "";
  if ($("#ctCourierActive")) $("#ctCourierActive").checked = c.active !== false;
  if ($("#ctSaveCourier")) $("#ctSaveCourier").textContent = "আপডেট করুন";
  if ($("#ctCourierFormTitle")) $("#ctCourierFormTitle").textContent = "কুরিয়ার এডিট";

  /* থাকা API কনফিগ ফর্মে ভরি */
  const cred = (state.courierCreds || {})[String(c.id)];
  const n = String(c.name || "").toLowerCase();
  applyPreset(n.includes("steadfast") ? "steadfast" : n.includes("pathao") ? "pathao" : "custom");
  if (cred) {
    const set = (id, v) => { const el = $(id); if (el && v != null) el.value = v; };
    set("#ctApiBase", cred.api_base || "");
    set("#ctApiKey", cred.api_key || "");
    set("#ctApiSecret", cred.api_secret || "");
    set("#ctStoreId", cred.store_id || "");
    set("#ctApiUser", cred.username || "");
    set("#ctApiPass", cred.password || "");
    set("#ctBookingPath", cred.booking_path || "");
    set("#ctTrackingPath", cred.tracking_path || "");
    set("#ctAuthType", cred.auth_type || "header");
    set("#ctAuthHeader", cred.auth_header || "Api-Key");
    if ($("#ctApiEnabled")) $("#ctApiEnabled").checked = !!cred.enabled;
  }
  flash("#ctCourierMsg", "", "Editing: " + (c.name || ""));
}

function exitCourierEdit() {
  state.editingCourierId = null;
  $("#ctCourierForm")?.reset();

  /* API ঘরগুলোও খালি করি, যাতে পুরনো key নতুন কুরিয়ারে চলে না যায় */
  ["#ctApiBase", "#ctApiKey", "#ctApiSecret", "#ctStoreId", "#ctApiUser", "#ctApiPass",
   "#ctBookingPath", "#ctTrackingPath", "#ctAuthHeader"].forEach((sel) => {
    const el = $(sel);
    if (el) el.value = "";
  });
  if ($("#ctApiEnabled")) $("#ctApiEnabled").checked = false;
  if ($("#ctCourierName")) $("#ctCourierName").readOnly = false;
  if ($("#ctCourierActive")) $("#ctCourierActive").checked = true;
  if ($("#ctSaveCourier")) $("#ctSaveCourier").textContent = "যোগ করুন";
  if ($("#ctCourierFormTitle")) $("#ctCourierFormTitle").textContent = "কুরিয়ার যোগ করুন";
}

async function submitCourier(e) {
  e.preventDefault();
  const db = getDb();
  if (!db) return;

  const name = ($("#ctCourierName")?.value || "").trim();
  const template = ($("#ctCourierTemplate")?.value || "").trim();
  if (!name) { flash("#ctCourierMsg", "err", "কুরিয়ারের নাম দিন।"); return; }
  if (template && !template.includes("{code}")) {
    flash("#ctCourierMsg", "err", "Template-এ {code} placeholder রাখুন।");
    return;
  }

  const payload = {
    name,
    phone: ($("#ctCourierPhone")?.value || "").trim() || null,
    tracking_url_template: template || null,
    active: $("#ctCourierActive") ? $("#ctCourierActive").checked : true
  };

  flash("#ctCourierMsg", "", "Saving…");
  try {
    let courierId = state.editingCourierId;

    if (courierId) {
      const { error } = await db.from("couriers").update(payload).eq("id", courierId);
      if (error) throw error;
    } else {
      /* একই নামে আগে থেকে থাকলে নতুন সারি নয় — পুরনোটা আপডেট (ব্যবহারকারী আটকে না যায়) */
      const existing = (state.couriers || []).find(
        (c) => String(c.name || "").trim().toLowerCase() === name.toLowerCase()
      );

      if (existing) {
        const { error } = await db.from("couriers").update(payload).eq("id", existing.id);
        if (error) throw error;
        courierId = existing.id;
      } else {
        const { data, error } = await db.from("couriers").insert(payload).select("id");
        if (error) {
          /* তালিকা পুরনো থাকলে ডেটাবেসের ডুপ্লিকেট ধরা পড়তে পারে */
          if (String(error.code || "") === "23505") {
            const again = await db
              .from("couriers").select("id,name").ilike("name", name).limit(1);
            const found = again.data && again.data[0];
            if (found) {
              const { error: upErr } = await db.from("couriers").update(payload).eq("id", found.id);
              if (upErr) throw upErr;
              courierId = found.id;
            } else {
              throw error;
            }
          } else {
            throw error;
          }
        } else {
          courierId = data && data[0] ? data[0].id : null;
        }
      }
    }

    /* API key দেওয়া থাকলে কনফিগও সেভ */
    let credSaved = false;
    try {
      const saved = await saveCourierCredentials(db, courierId);
      credSaved = !!saved;
    } catch (credErr) {
      flash("#ctCourierMsg", "err", "কুরিয়ার সেভ হয়েছে, তবে API কনফিগ ব্যর্থ: " + (credErr.message || ""));
      await loadCouriers(true);
      return;
    }

    /* সেভের পরও ফর্মে মানগুলো থেকে যাবে — "সেভ হয়েছে" চোখে দেখা যাবে */
    state.editingCourierId = courierId;
    await loadCouriers(true);

    const savedCourier = (state.couriers || []).find((c) => String(c.id) === String(courierId));
    if (savedCourier) enterCourierEdit(savedCourier);

    flash("#ctCourierMsg", "ok", credSaved
      ? "কুরিয়ার ও API কনফিগ সেভ হয়েছে — উপরে দেখানো হচ্ছে।"
      : "কুরিয়ার সেভ হয়েছে।");
  } catch (err) {
    if (isMissing(err)) {
      showSetup("#ctCourierSetup", true,
        `couriers টেবিল পাওয়া যায়নি — সেভ হয়নি। <code>${HINT_OPS3}</code>`);
      flash("#ctCourierMsg", "err", "সেভ ব্যর্থ (টেবিল নেই)।");
      return;
    }
    const dup = String(err.code || "") === "23505";
    flash("#ctCourierMsg", "err", dup ? "এই নামে কুরিয়ার আগেই আছে।" : "সেভ ব্যর্থ: " + (err.message || "unknown"));
  }
}

async function deleteCourier(id) {
  const db = getDb();
  if (!db || !id) return;
  const row = state.couriers.find((c) => String(c.id) === String(id));
  if (!window.confirm("কুরিয়ার মুছে ফেলবেন" + (row ? ": " + (row.name || "") : "") + "?")) return;
  try {
    const { error } = await db.from("couriers").delete().eq("id", id);
    if (error) throw error;
    state.couriers = state.couriers.filter((c) => String(c.id) !== String(id));
    renderCouriers();
    toast("কুরিয়ার মুছে ফেলা হয়েছে।", "");
  } catch (err) {
    toast("মুছতে ব্যর্থ: " + (err.message || "unknown"), "err");
  }
}

function bindCouriers() {
  $("#frForm")?.addEventListener("submit", saveFraudCfg);
  $("#frTest")?.addEventListener("click", async () => {
    const phone = prompt("টেস্ট করার জন্য ফোন নম্বর দিন", "01700000000");
    if (!phone) return;
    const cfg = {
      enabled: true,
      url: ($("#frUrl")?.value || "").trim(),
      method: ($("#frMethod")?.value || "GET"),
      param: ($("#frParam")?.value || "phone").trim() || "phone",
      key_header: ($("#frKeyHeader")?.value || "").trim(),
      key_value: ($("#frKeyValue")?.value || "").trim()
    };
    flash("#frMsg", "", "কল হচ্ছে…");
    try {
      const out = await callFraudApi(phone, cfg);
      flash("#frMsg", out.ok ? "ok" : "err",
        `HTTP ${out.status} · ${JSON.stringify(out.data).slice(0, 180)}`);
    } catch (err) {
      flash("#frMsg", "err", "কল ব্যর্থ (CORS/নেটওয়ার্ক): " + (err.message || ""));
    }
  });

  $("#ctPresetBtns")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-preset]");
    if (!btn) return;
    applyPreset(btn.dataset.preset);
  });

  $("#ctEditCourier")?.addEventListener("change", (e) => {
    const id = e.target.value;
    if (!id) {
      exitCourierEdit();
      applyPreset("custom");
      if ($("#ctEditCourier")) $("#ctEditCourier").value = "";
      return;
    }
    const c = state.couriers.find((x) => String(x.id) === String(id));
    if (c) enterCourierEdit(c);
  });

  $("#ctCourierForm")?.addEventListener("submit", submitCourier);
  $("#ctCourierCancel")?.addEventListener("click", () => { exitCourierEdit(); flash("#ctCourierMsg", "", ""); });

  $("#ctCourierRows")?.addEventListener("click", (e) => {
    const editBtn = e.target.closest("[data-ct-courier-edit]");
    if (editBtn) {
      const c = state.couriers.find((x) => String(x.id) === String(editBtn.dataset.ctCourierEdit));
      if (c) enterCourierEdit(c);
      return;
    }
    const delBtn = e.target.closest("[data-ct-courier-del]");
    if (delBtn) deleteCourier(delBtn.dataset.ctCourierDel);
    return;
  });

  /* API সংযোগ টেস্ট — ফাংশন ডিপ্লয় আছে কি না + কী ভুল */
  $("#ctCourierRows")?.addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-ct-test]");
    if (!btn) return;

    const db = getDb();
    if (!db) return;

    const courierId = btn.dataset.ctTest;
    const label = btn.textContent;
    btn.disabled = true;
    btn.textContent = "টেস্ট…";

    try {
      const data = await invokeCourierBook({ courier_id: courierId, dry_run: true });

      if (data && data.ok) {
        flash("#ctCourierMsg", "ok", "সংযোগ ঠিক আছে — endpoint: " + (data.endpoint || "—"));
        toast("API সংযোগ ঠিক আছে", "");
      } else {
        const code = (data && data.error) || "অজানা ত্রুটি";
        flash("#ctCourierMsg", "err", "টেস্ট ব্যর্থ: " + fnErrorMessage({ code, hint: data && data.hint }));
      }
    } catch (err) {
      const info = await fnErrorInfo(err);
      flash("#ctCourierMsg", "err", "টেস্ট ব্যর্থ: " + fnErrorMessage(info));
    } finally {
      btn.disabled = false;
      btn.textContent = label;
    }
  });
}

/* ============================================================
   6. ORDER DRAWER — courier + tracking  (admin.js emits admin:order-drawer)
   ============================================================ */
function courierByName(name) {
  return state.couriers.find((c) => String(c.name || "") === String(name || "")) || null;
}

/* ------------------------------------------------------------
   ট্র্যাকিং URL তৈরি
   ------------------------------------------------------------
   কুরিয়ারের টেমপ্লেটে {code} থাকলে সেখানে বসে; না থাকলে শেষে
   জোড়া লাগে (যেমন Pathao-র টেমপ্লেট "...consignment_id=" শেষ
   হয় = দিয়ে)। আগে {code} না থাকলে কোড যোগই হত না — শুধু
   অসম্পূর্ণ লিংক দেখাত।
   ------------------------------------------------------------ */
function buildTrackUrl(courierName, code) {
  const c = courierByName(courierName);
  const cde = String(code || "").trim();
  if (!c || !cde) return "";

  const tpl = String(c.tracking_url_template || "").trim();
  if (!tpl) return "";

  const enc = encodeURIComponent(cde);
  if (tpl.indexOf("{code}") !== -1) return tpl.replace(/\{code\}/g, enc);

  /* প্লেসহোল্ডার নেই — স্মার্টভাবে শেষে বসাই */
  if (/[=\/?&]$/.test(tpl)) return tpl + enc;
  return tpl + (tpl.indexOf("?") !== -1 ? "&code=" : "/") + enc;
}

function trackingUrl(order) {
  /* ১) অর্ডারে নিজের লিংক সেভ থাকলে সেটাই */
  const own = String((order && order.trackingUrl) || "").trim();
  if (/^https?:\/\//i.test(own)) return own;

  /* ২) ইনপুটে যা আছে */
  const typed = ($("#ctTrackUrl") && String($("#ctTrackUrl").value || "").trim()) || "";
  if (/^https?:\/\//i.test(typed)) return typed;

  /* ৩) কুরিয়ারের টেমপ্লেট + কোড */
  const code = String((order && order.trackingCode) || ($("#ctTrackingCode") && $("#ctTrackingCode").value) || "").trim();
  return buildTrackUrl(order && order.courierName, code);
}

/* কোড টাইপ করার সাথে সাথে URL ঘরটা ভরে যায় + লিংক বাটন তৈরি হয় */
function syncTrackingAuto() {
  const codeEl = $("#ctTrackingCode");
  const urlEl = $("#ctTrackUrl");
  const sel = $("#ctCourierSel");
  if (!codeEl || !urlEl) return;

  const name = sel ? String(sel.value || "") : "";
  const code = String(codeEl.value || "").trim();
  const built = buildTrackUrl(name, code);

  const prevAuto = urlEl.dataset.lastAuto || "";
  const current = String(urlEl.value || "").trim();
  const untouched = !current || urlEl.dataset.auto === "1" || current === prevAuto;

  if (untouched) {
    urlEl.value = built;
    urlEl.dataset.auto = built ? "1" : "";
    urlEl.dataset.lastAuto = built;
  }

  refreshTrackLink({
    courierName: name,
    trackingCode: code,
    trackingUrl: String(urlEl.value || "").trim()
  });
}

async function hydrateOrderShipping(order) {
  const host = $("#ctShipBlock");
  if (!host || !order) return;
  const token = ++state.shipToken;

  const sel = $("#ctCourierSel");
  const codeInput = $("#ctTrackingCode");
  const urlInput = $("#ctTrackUrl");
  const link = $("#ctTrackLink");
  const msg = $("#ctShipMsg");
  const shipBtn = $("#ctShipBtn");

  if (codeInput) codeInput.value = "";
  if (urlInput) urlInput.value = "";
  const quick = $("#ctQuickCourier");
  if (quick) quick.hidden = true;
  if (link) { link.hidden = true; link.removeAttribute("href"); }
  if (msg) { msg.className = "msg"; msg.textContent = ""; }
  if (shipBtn) shipBtn.disabled = false;

  const db = getDb();
  if (!db || !order.id) return;

  /* courier list (lazy) */
  if (!state.loaded.couriers) await loadCouriers();
  if (token !== state.shipToken) return;

  if (sel) {
    sel.innerHTML = `<option value="">— none —</option>` +
      state.couriers.filter((c) => c.active !== false).map((c) => `<option value="${esc(c.name)}">${esc(c.name)}</option>`).join("");
  }
  if (state.missing.couriers && msg) {
    msg.className = "msg";
    msg.textContent = "couriers টেবিল নেই — " + HINT_OPS3 + " (শুধু status সেভ হবে)";
  }

  /* shipping columns — আলাদা select, তাই orders লোড কখনো ভাঙে না */
  let row = null;
  if (state.shipCols !== false) {
    try {
      /* প্রথমে tracking_url সহ; কলাম না থাকলে সেটা বাদ দিয়ে আবার (আগের সব ফিচার যেন চলে) */
      let res = await db
        .from("orders")
        .select("id,courier_name,tracking_code,tracking_url,shipped_at")
        .eq("id", order.id)
        .limit(1);

      if (res.error && isMissingColumn(res.error)) {
        state.trackUrlCol = false;
        res = await db
          .from("orders")
          .select("id,courier_name,tracking_code,shipped_at")
          .eq("id", order.id)
          .limit(1);
      } else if (!res.error) {
        state.trackUrlCol = true;
      }

      const { data, error } = res;
      if (error) throw error;
      row = data && data[0] ? data[0] : null;
      state.shipCols = true;
      state.missing.shipping = "";
      if (state.trackUrlCol === false) {
        const u = $("#ctTrackUrl");
        if (u) { u.disabled = true; u.placeholder = "কলাম নেই — supabase/feat-order-tracking.sql চালান"; }
      }
    } catch (err) {
      if (isMissingColumn(err) || isMissing(err)) {
        state.shipCols = false;
        state.missing.shipping = err.message || HINT_OPS3;
      } else {
        console.warn("shipping columns lookup failed:", err.message);
      }
    }
  }
  if (token !== state.shipToken) return;

  if (state.shipCols === false) {
    if (msg) {
      msg.className = "msg";
      msg.textContent = "orders.courier_name/tracking_code কলাম নেই — " + HINT_OPS3;
    }
    if (sel) sel.disabled = true;
    if (codeInput) codeInput.disabled = true;
    return;
  }

  if (row) {
    const name = String(row.courier_name || "");
    if (sel && name) {
      const exists = Array.from(sel.options).some((o) => o.value === name);
      if (!exists) sel.insertAdjacentHTML("beforeend", `<option value="${esc(name)}">${esc(name)} (inactive)</option>`);
      sel.value = name;
    }
    if (codeInput) codeInput.value = row.tracking_code || "";
    if (urlInput) {
      const saved = String(row.tracking_url || "").trim();
      const built = buildTrackUrl(name, row.tracking_code || "");
      urlInput.value = saved || built;
      urlInput.dataset.auto = (!saved && built) ? "1" : "";
      urlInput.dataset.lastAuto = built;
    }
    const shippedEl = $("#ctShippedAt");
    if (shippedEl) shippedEl.textContent = row.shipped_at ? fmtDateTime(row.shipped_at) : "—";
    refreshTrackLink({
      courierName: name,
      trackingCode: row.tracking_code || "",
      trackingUrl: row.tracking_url || ""
    });
  } else {
    const shippedEl = $("#ctShippedAt");
    if (shippedEl) shippedEl.textContent = "—";
  }

  const statusEl = $(".od-head .status");
  const current = statusEl ? String(statusEl.textContent || "").trim() : "";
  if (shipBtn) shipBtn.disabled = current === "Shipped" || current === "Delivered";
}

function refreshTrackLink(order) {
  const link = $("#ctTrackLink");
  if (!link) return;
  const url = trackingUrl(order);
  if (url) {
    link.href = url;
    link.hidden = false;
  } else {
    link.hidden = true;
    link.removeAttribute("href");
  }
}


/* ------------------------------------------------------------
   FRAUD CHECK API — site_settings('fraud_api')
   ------------------------------------------------------------ */
const FRAUD_KEY = "fraud_api";
let fraudCfg = null;

function fillFraudForm(cfg) {
  const c = cfg || {};
  const set = (id, v) => { const el = $(id); if (el) el.value = v == null ? "" : v; };
  set("#frUrl", c.url || "");
  set("#frParam", c.param || "phone");
  set("#frKeyHeader", c.key_header || "");
  set("#frKeyValue", c.key_value || "");
  set("#frTotalPath", c.total_path || "");
  set("#frBadPath", c.bad_path || "");
  if ($("#frMethod")) $("#frMethod").value = (c.method || "GET").toUpperCase();
  if ($("#frEnabled")) $("#frEnabled").checked = !!c.enabled;
}

async function loadFraudCfg(force) {
  if (fraudCfg && !force) return fraudCfg;
  const db = getDb();
  if (!db) return null;
  try {
    const { data } = await db.from("site_settings").select("value").eq("key", FRAUD_KEY).maybeSingle();
    fraudCfg = (data && data.value) || {};
  } catch (e) { fraudCfg = {}; }
  fillFraudForm(fraudCfg);
  return fraudCfg;
}

async function saveFraudCfg(e) {
  e.preventDefault();
  const db = getDb();
  if (!db) return;

  const cfg = {
    enabled: !!($("#frEnabled") && $("#frEnabled").checked),
    url: ($("#frUrl")?.value || "").trim(),
    method: ($("#frMethod")?.value || "GET"),
    param: ($("#frParam")?.value || "phone").trim() || "phone",
    key_header: ($("#frKeyHeader")?.value || "").trim(),
    key_value: ($("#frKeyValue")?.value || "").trim(),
    total_path: ($("#frTotalPath")?.value || "").trim(),
    bad_path: ($("#frBadPath")?.value || "").trim()
  };

  const { error } = await db
    .from("site_settings")
    .upsert({ key: FRAUD_KEY, value: cfg }, { onConflict: "key" });

  if (error) {
    flash("#frMsg", "err", "সেভ ব্যর্থ: " + (error.message || ""));
    return;
  }

  fraudCfg = cfg;
  flash("#frMsg", "ok", "ফ্রড চেক সেটিংস সেভ হয়েছে।");
}

/* ব্রাউজার থেকে API কল (CORS থাকলে কাজ করবে) */
async function callFraudApi(phone, cfg) {
  const url = String(cfg.url || "").trim();
  if (!url) throw new Error("API URL নেই");

  const headers = { Accept: "application/json" };
  if (cfg.key_header && cfg.key_value) headers[cfg.key_header] = cfg.key_value;

  let target = url;
  let init = { method: cfg.method || "GET", headers };

  if (init.method === "POST") {
    headers["Content-Type"] = "application/json";
    init.body = JSON.stringify({ [cfg.param || "phone"]: phone });
  } else {
    const u = new URL(url, location.href);
    u.searchParams.set(cfg.param || "phone", phone);
    target = u.toString();
  }

  const res = await fetch(target, init);
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch (e) { data = { raw: text }; }
  return { ok: res.ok, status: res.status, data };
}

function readPath(obj, path) {
  if (!path) return undefined;
  return path.split(".").reduce((a, k) => (a == null ? undefined : a[k]), obj);
}

/* ------------------------------------------------------------
   অর্ডার থেকে সরাসরি কুরিয়ার যোগ (inline)
   ------------------------------------------------------------ */
async function quickAddCourier() {
  const db = getDb();
  const nameEl = $("#ctNewCourierName");
  const phoneEl = $("#ctNewCourierPhone");
  const msg = $("#ctQuickMsg");
  if (!db || !nameEl) return;

  const name = String(nameEl.value || "").trim();
  const phone = String((phoneEl && phoneEl.value) || "").trim();

  if (!name) {
    if (msg) { msg.className = "msg err"; msg.textContent = "কুরিয়ারের নাম দিন।"; }
    return;
  }

  if (msg) { msg.className = "msg"; msg.textContent = "সেভ হচ্ছে…"; }

  try {
    const { data, error } = await db
      .from("couriers")
      .insert({ name, phone: phone || null, tracking_url_template: "", active: true })
      .select("id,name,phone,tracking_url_template,active");

    if (error) throw error;

    state.loaded.couriers = false;
    await loadCouriers(true);

    const sel = $("#ctCourierSel");
    if (sel) {
      const exists = Array.from(sel.options).some((o) => o.value === name);
      if (!exists) sel.insertAdjacentHTML("beforeend", `<option value="${esc(name)}">${esc(name)}</option>`);
      sel.value = name;
    }

    if (nameEl) nameEl.value = "";
    if (phoneEl) phoneEl.value = "";
    const box = $("#ctQuickCourier");
    if (box) box.hidden = true;
    if (msg) { msg.className = "msg ok"; msg.textContent = "যোগ হয়েছে।"; }
    toast("কুরিয়ার যোগ হয়েছে: " + name, "");
    refreshTrackLink({ courierName: name, trackingCode: $("#ctTrackingCode")?.value || "" });
  } catch (err) {
    if (msg) { msg.className = "msg err"; msg.textContent = "যোগ ব্যর্থ: " + (err.message || "unknown"); }
  }
}

/* ------------------------------------------------------------
   কাস্টমার ফোন যাচাই — পুরনো অর্ডার দেখে ঝুঁকি
   ------------------------------------------------------------ */
function phoneRisk(stat) {
  const total = stat.total || 0;
  const bad = (stat.cancelled || 0) + (stat.returned || 0);
  if (!total) return { level: "unknown", label: "নতুন কাস্টমার", cls: "is-new" };
  const ratio = bad / total;
  if (bad >= 3 || ratio >= 0.5) return { level: "high", label: "উচ্চ ঝুঁকি", cls: "is-high" };
  if (bad >= 1 || ratio >= 0.25) return { level: "medium", label: "মধ্যম ঝুঁকি", cls: "is-mid" };
  if (total >= 2) return { level: "low", label: "ভালো কাস্টমার", cls: "is-low" };
  return { level: "low", label: "স্বাভাবিক", cls: "is-low" };
}

async function fraudCheck(order) {
  const box = $("#ctFraudOut");
  const db = getDb();
  if (!box) return;

  /* ইনপুটে হাতে বদলানো নম্বর থাকলে সেটাই, নাহলে অর্ডারের নম্বর */
  const typed = ($("#ctFraudPhone") && String($("#ctFraudPhone").value || "").trim()) || "";
  const raw = typed || String((order && (order.phone || order.customerPhone || order.customer_phone)) || "").trim();
  const digits = raw.replace(/[^0-9]/g, "");
  if (!raw && !digits) {
    box.innerHTML = `<span class="od-risk is-new">ফোন নম্বর নেই</span>`;
    return;
  }

  box.innerHTML = `<span class="muted-sm">দেখা হচ্ছে…</span>`;

  /* বাইরের API কনফিগার করা থাকলে আগে সেটাই চেষ্টা করি */
  try {
    const cfg = await loadFraudCfg();
    if (cfg && cfg.enabled && cfg.url) {
      try {
        const out = await callFraudApi(raw, cfg);
        const total = Number(readPath(out.data, cfg.total_path) || 0);
        const bad = Number(readPath(out.data, cfg.bad_path) || 0);
        const ratio = total ? bad / total : 0;
        let risk = { cls: "is-new", label: "তথ্য নেই" };
        if (total) {
          if (bad >= 3 || ratio >= 0.5) risk = { cls: "is-high", label: "উচ্চ ঝুঁকি" };
          else if (bad >= 1 || ratio >= 0.25) risk = { cls: "is-mid", label: "মধ্যম ঝুঁকি" };
          else risk = { cls: "is-low", label: "ভালো কাস্টমার" };
        }

        box.innerHTML = `
          <div class="od-risk-row">
            <span class="od-risk ${risk.cls}">${risk.label}</span>
            <span class="od-risk-num">${total} অর্ডার (API)</span>
          </div>
          <ul class="od-risk-list">
            <li><span>মোট অর্ডার</span><b>${total || "—"}</b></li>
            <li><span>বাতিল/রিটার্ন</span><b>${bad || "—"}</b></li>
          </ul>
          <p class="muted-sm">উৎস: ${esc(cfg.url)}</p>`;
        return;
      } catch (apiErr) {
        /* CORS/নেটওয়ার্ক ব্যর্থ — নিচে নিজের হিস্ট্রিতে ফিরে যাই */
        console.warn("fraud api failed:", apiErr);
      }
    }
  } catch (e) { /* ignore */ }

  try {
    /* ফোনে + বা স্পেস থাকলেও যেন ভাঙে না */
    const fetchBy = (value) =>
      db.from("orders").select("id,status,total,created_at").eq("phone", value).limit(300);

    let res = await fetchBy(raw);
    if (res.error) throw res.error;
    if ((!res.data || !res.data.length) && digits && digits !== raw) {
      const second = await fetchBy(digits);
      if (!second.error && second.data && second.data.length) res = second;
    }

    const rows = (res.data || []).filter((r) => String(r.id) !== String(order.id));
    const stat = {
      total: rows.length,
      cancelled: rows.filter((r) => /cancel/i.test(String(r.status || ""))).length,
      returned: rows.filter((r) => /return/i.test(String(r.status || ""))).length,
      delivered: rows.filter((r) => /deliver/i.test(String(r.status || ""))).length,
      spend: rows.reduce((sum, r) => sum + (Number(r.total) || 0), 0)
    };

    const risk = phoneRisk(stat);
    const last = rows[0] && rows[0].created_at ? fmtDateTime(rows[0].created_at) : "—";

    box.innerHTML = `
      <div class="od-risk-row">
        <span class="od-risk ${risk.cls}">${risk.label}</span>
        <span class="od-risk-num">${stat.total} আগের অর্ডার</span>
      </div>
      <ul class="od-risk-list">
        <li><span>ডেলিভারি</span><b>${stat.delivered}</b></li>
        <li><span>বাতিল</span><b>${stat.cancelled}</b></li>
        <li><span>রিটার্ন</span><b>${stat.returned}</b></li>
        <li><span>মোট কেনাকাটা</span><b>${money(stat.spend)}</b></li>
      </ul>
      <p class="muted-sm">শেষ অর্ডার: ${last}</p>
    `;
  } catch (err) {
    box.innerHTML = `<span class="od-risk is-high">চেক ব্যর্থ</span> <span class="muted-sm">${esc(err.message || "")}</span>`;
  }
}

/* ------------------------------------------------------------
   কুরিয়ার API-তে অর্ডার পাঠানো (Edge Function: courier-book)
   ------------------------------------------------------------ */
/* ------------------------------------------------------------
   API না থাকলে ম্যানুয়াল পথ — পোর্টাল লিংক + তথ্য কপি
   ------------------------------------------------------------ */
const COURIER_PORTALS = {
  steadfast: "https://portal.packzy.com/",
  pathao: "https://merchant.pathao.com/"
};

function portalFor(name) {
  const n = String(name || "").toLowerCase();
  if (n.includes("steadfast")) return COURIER_PORTALS.steadfast;
  if (n.includes("pathao")) return COURIER_PORTALS.pathao;
  return "";
}

function orderCopyText(order) {
  const total = Number(order.total || 0);
  const lines = [
    `Order: ${order.orderCode || order.id || ""}`,
    `Name: ${order.customerName || ""}`,
    `Phone: ${order.customerPhone || ""}`,
    `Address: ${[order.address, order.customerArea, order.deliveryZone].filter(Boolean).join(", ")}`,
    `COD: ${order.paymentMethod === "cod" ? total : 0} BDT`
  ];
  if (order.note) lines.push(`Note: ${order.note}`);
  return lines.join("\n");
}

function showBookFallback(order, courierName) {
  const box = $("#ctBookFallback");
  if (!box) return;

  const portal = portalFor(courierName);
  const link = $("#ctPortalLink");
  if (link) {
    if (portal) { link.href = portal; link.hidden = false; }
    else link.hidden = true;
  }

  box.dataset.orderId = String(order.id || "");
  box.hidden = false;
}

function hideBookFallback() {
  const box = $("#ctBookFallback");
  if (box) box.hidden = true;
}

/* Edge Function-এর আসল কারণ বের করা (status + body) */
async function fnErrorInfo(err) {
  const out = { status: Number((err && err.status) || 0), code: String((err && err.code) || ""),
                hint: String((err && err.hint) || ""), raw: String((err && err.message) || "") };

  /* invokeCourierBook নিজেই status/code বসিয়ে দেয় */
  if (out.code || out.status) return out;

  try {
    const res = err && err.context;
    if (res && typeof res.status === "number") {
      out.status = res.status;
      try {
        const body = await res.clone().json();
        out.code = String(body.error || body.code || "");
        out.hint = String(body.hint || body.message || "");
      } catch (e) { /* body JSON নয় */ }
    }
  } catch (e) { /* ignore */ }

  if (!out.status) {
    const m = out.raw.match(/\((\d{3})\)/);
    if (m) out.status = Number(m[1]);
  }
  return out;
}

function fnErrorMessage(info) {
  if (info && info.detail && info.detail.db_errors && info.detail.db_errors.length) {
    /* ডেটাবেস পড়ার আসল কারণ — প্রথমটা দেখাই */
    console.warn("[ShopNoz] courier order lookup failed:", info.detail.db_errors.join(" | "));
  }
  const map = {
    COURIER_NOT_CONFIGURED: "কুরিয়ারের API কনফিগ পাওয়া যাচ্ছে না — Couriers পেজে key/secret দিয়ে সেভ করুন, আর Edge Function-টা নতুন করে ডিপ্লয় করুন।",
    COURIER_DISABLED: "API চালু নেই — Couriers → এডিট → “API চালু” টিক দিন।",
    MISSING_KEYS: "API key / secret বসানো হয়নি।",
    MISSING_API_BASE: "API base URL খালি।",
    ORDER_NOT_FOUND: "অর্ডারটা ডেটাবেসে পাওয়া যায়নি।",
    NO_ADMIN_TOKEN: "অ্যাডমিন সেশন নেই — আবার লগইন করুন।",
    NOT_ADMIN: "এই ইমেইল অ্যাডমিন তালিকায় নেই।",
    UNAUTHORIZED: "সেশন মেয়াদোত্তীর্ণ — আবার লগইন করুন।",
    INVALID_SESSION: "সেশন মেয়াদোত্তীর্ণ — আবার লগইন করুন।",
    MISSING_PARAMS: "courier_id বা order_no পাঠানো হয়নি।"
  };

  if (info.code && map[info.code]) return map[info.code];

  if (info.status === 404) return "ফাংশন ডিপ্লয় করা নেই (courier-book)।";
  if (info.status === 401 || info.status === 403) {
    return "অনুমতি নেই — আবার লগইন করুন বা অ্যাডমিন তালিকা দেখুন।";
  }
  if (info.code) return info.code + (info.hint ? " — " + info.hint : "");
  return info.hint || info.raw || "অজানা ত্রুটি";
}

/* প্যানেলের অর্ডার অবজেক্ট → Edge Function-এর snapshot ফরম্যাট
   (ফাংশনটা ডেটাবেস পড়তে না পারলেও এই তথ্য দিয়েই বুকিং করতে পারে) */
function orderSnapshot(order) {
  if (!order) return null;
  return {
    id: order.id || null,
    order_no: order.orderCode || order.order_no || order.orderNo || "",
    customer_name: order.customerName || order.customer_name || "",
    phone: order.customerPhone || order.phone || "",
    address: [order.customerAddress || order.address, order.customerArea || order.area, order.customerCity || order.city]
      .filter(Boolean).join(", "),
    city: order.customerCity || order.city || "",
    area: order.customerArea || order.area || "",
    note: order.note || "",
    total: Number(order.total) || 0,
    delivery_fee: Number(order.deliveryFee) || 0,
    payment_method: order.paymentMethod || "cod",
    status: String(order.status || "pending").toLowerCase()
  };
}

/* ডেটাবেস থেকেই চূড়ান্ত order_no নিশ্চিত করি —
   প্যানেলের ক্যাশে পুরনো/খালি কোড থাকলে বুকিং ভুল নম্বরে যেত */
async function resolveOrderNo(order) {
  const db = getDb();
  const local = String(order.orderCode || order.order_no || order.orderNo || "").trim();
  if (!db || !order.id) return local;
  try {
    const r = await db.from("orders").select("order_no").eq("id", order.id).maybeSingle();
    const fresh = String((r.data && r.data.order_no) || "").trim();
    return fresh || local;
  } catch (e) {
    return local;
  }
}

async function bookWithCourier(order) {
  const db = getDb();
  const msg = $("#ctShipMsg");
  const btn = $("#ctBookBtn");
  if (!db || !order) return;

  const sel = $("#ctCourierSel");
  const courierName = sel ? String(sel.value || "") : "";
  if (!courierName) {
    if (msg) { msg.className = "msg err"; msg.textContent = "আগে কুরিয়ার বেছে নিন।"; }
    return;
  }

  /* Edge Function courier_id চায় — নাম থেকে আইডি বের করি */
  const courierRow = (state.couriers || []).find(
    (c) => String(c.name || "").trim().toLowerCase() === courierName.trim().toLowerCase()
  );
  if (!courierRow || !courierRow.id) {
    if (msg) { msg.className = "msg err"; msg.textContent = "কুরিয়ারটা আগে Couriers ট্যাবে সেভ করুন।"; }
    return;
  }

  if (btn) btn.disabled = true;
  if (msg) { msg.className = "msg"; msg.textContent = "কুরিয়ারে পাঠানো হচ্ছে…"; }

  try {
    const exactNo = await resolveOrderNo(order);

    const data = await invokeCourierBook({
      order_no: exactNo,
      order_id: order.id || "",
      courier_id: courierRow.id,
      order: orderSnapshot(order),
      dry_run: false
    });

    const code = (data && (data.consignment_id || data.tracking_code || data.code)) || "";
    if (code) {
      const codeInput = $("#ctTrackingCode");
      if (codeInput) codeInput.value = String(code);
      refreshTrackLink({ courierName, trackingCode: String(code) });
    }

    hideBookFallback();

    /* ---- অটো-শিপড: বুকিং সফল হলেই status + tracking সেভ, আলাদা ক্লিক লাগে না ---- */
    await shipOrder(order);

    if (msg) {
      msg.className = "msg ok";
      msg.textContent = code
        ? `বুক হয়েছে — ${code} · শিপড হিসেবে সেভ হয়েছে`
        : "বুক হয়েছে · শিপড হিসেবে সেভ হয়েছে";
    }
    toast("কুরিয়ারে বুক + শিপড", "");
  } catch (err) {
    const info = await fnErrorInfo(err);
    const text = fnErrorMessage(info);

    if (msg) {
      msg.className = "msg err";
      const sent = (order.orderCode || order.order_no || order.id || "—");
      const d = (info && info.detail) || {};
      const bits = [];
      if (d.db_errors && d.db_errors.length) bits.push(d.db_errors.join(" · "));
      if (d.cred_read_error) bits.push("cred: " + d.cred_read_error);
      if (d.courier_name) bits.push("courier: " + d.courier_name);
      if (d.courier_found === false) bits.push("courier_row নেই");
      const extra = bits.length ? " (" + bits.join(" · ") + ")" : "";
      msg.textContent = text + " [পাঠানো: " + sent + extra + "]";
    }

    /* শুধু ফাংশন সত্যিই না থাকলে পোর্টালের পথ দেখাই */
    if (!info.status || info.status === 404) showBookFallback(order, courierName);
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function shipOrder(order) {
  const db = getDb();
  if (!db || !order || !order.id) return;
  const sel = $("#ctCourierSel");
  const codeInput = $("#ctTrackingCode");
  const msg = $("#ctShipMsg");
  const shipBtn = $("#ctShipBtn");

  const courierName = sel && !sel.disabled ? String(sel.value || "") : "";
  const trackingCode = codeInput && !codeInput.disabled ? String(codeInput.value || "").trim() : "";
  const urlInput = $("#ctTrackUrl");
  const trackingUrlValue = urlInput && !urlInput.disabled ? String(urlInput.value || "").trim() : "";

  const patch = { status: "shipped", updated_at: new Date().toISOString() };
  if (state.shipCols !== false) {
    patch.courier_name = courierName || null;
    patch.tracking_code = trackingCode || null;
    /* নিজের লিংক দিলে সেটাই, না দিলে টেমপ্লেট থেকে তৈরি লিংক */
    if (state.trackUrlCol !== false) {
      patch.tracking_url = (trackingUrlValue || trackingUrl({ courierName, trackingCode })) || null;
    }
    patch.shipped_at = new Date().toISOString();
  }

  if (msg) { msg.className = "msg"; msg.textContent = "সেভ হচ্ছে…"; }
  if (shipBtn) shipBtn.disabled = true;

  try {
    let { error } = await db.from("orders").update(patch).eq("id", order.id);
    if (error && (isMissingColumn(error) || isMissing(error))) {
      /* কলাম/টেবিল নেই → শুধু status দিয়ে আবার চেষ্টা */
      state.shipCols = false;
      state.missing.shipping = error.message || HINT_OPS3;
      ({ error } = await db.from("orders").update({ status: "shipped", updated_at: patch.updated_at }).eq("id", order.id));
      if (!error && msg) {
        msg.className = "msg";
        msg.textContent = "status = shipped · কুরিয়ার কলাম নেই (" + HINT_OPS3 + ")";
      }
    }
    if (error) throw error;

    order.status = "Shipped";
    order.courierName = courierName;
    order.trackingCode = trackingCode;
    order.trackingUrl = patch.tracking_url || "";

    const statusEl = $(".od-head .status");
    if (statusEl) { statusEl.className = "status Shipped"; statusEl.textContent = "Shipped"; }
    const shippedEl = $("#ctShippedAt");
    if (shippedEl) shippedEl.textContent = fmtDateTime(new Date().toISOString());
    refreshTrackLink(order);

    if (msg && !state.missing.shipping) { msg.className = "msg ok"; msg.textContent = "শিপড হিসেবে সেভ হয়েছে।"; }
    toast("অর্ডার শিপড: " + (order.orderCode || order.id), "");
    document.dispatchEvent(new CustomEvent("admin:orders-changed"));
  } catch (err) {
    if (msg) { msg.className = "msg err"; msg.textContent = "শিপড সেভ ব্যর্থ: " + (err.message || "unknown"); }
    if (shipBtn) shipBtn.disabled = false;
  }
}

function bindOrderShipping() {
  document.addEventListener("admin:order-drawer", (e) => {
    const order = (e.detail || {}).order || null;
    state.shipOrderRef = order;
    if (order) hydrateOrderShipping(order);
  });

  $("#orderModalBody")?.addEventListener("change", (e) => {
    if (e.target && e.target.id === "ctCourierSel") {
      refreshTrackLink({
        courierName: e.target.value,
        trackingCode: ($("#ctTrackingCode")?.value || "").trim()
      });
    }
  });

  $("#orderModalBody")?.addEventListener("input", (e) => {
    if (!e.target) return;
    if (e.target.id === "ctTrackingCode") {
      syncTrackingAuto();               /* কোড টাইপ করলেই URL তৈরি */
    } else if (e.target.id === "ctTrackUrl") {
      e.target.dataset.auto = "";       /* নিজে লিখলে আর অটো বদলাবে না */
      refreshTrackLink({
        courierName: $("#ctCourierSel")?.value || "",
        trackingCode: ($("#ctTrackingCode")?.value || "").trim(),
        trackingUrl: ($("#ctTrackUrl")?.value || "").trim()
      });
    }
  });

  $("#orderModalBody")?.addEventListener("change", (e) => {
    if (e.target && e.target.id === "ctCourierSel") syncTrackingAuto();
  });

  $("#orderModalBody")?.addEventListener("click", (e) => {
    const order = state.shipOrderRef;

    if (e.target.closest("#ctShipBtn")) {
      if (order) shipOrder(order);
      return;
    }

    if (e.target.closest("#ctBookBtn")) {
      if (order) bookWithCourier(order);
      return;
    }

    if (e.target.closest("#ctAddCourierBtn")) {
      const box = $("#ctQuickCourier");
      if (box) {
        box.hidden = !box.hidden;
        if (!box.hidden) $("#ctNewCourierName")?.focus();
      }
      return;
    }

    if (e.target.closest("#ctQuickCancel")) {
      const box = $("#ctQuickCourier");
      if (box) box.hidden = true;
      return;
    }

    if (e.target.closest("#ctQuickSave")) {
      quickAddCourier();
      return;
    }

    if (e.target.closest("#ctFraudBtn")) {
      if (order) fraudCheck(order);
      return;
    }

    if (e.target.closest("#ctCopyOrder")) {
      if (!order) return;
      navigator.clipboard.writeText(orderCopyText(order))
        .then(() => toast("অর্ডারের তথ্য কপি হয়েছে", ""))
        .catch(() => toast("কপি করা যায়নি", "err"));
      return;
    }

    if (e.target.closest("#ctRetryBook")) {
      if (order) bookWithCourier(order);
    }
  });
}

/* ============================================================
   7. STOCK ALERTS  (Inventory tab)
   ============================================================ */
async function loadStockAlerts() {
  const db = getDb();
  if (!db) return;
  const productsPromise = (async () => {
    try {
      const { data, error } = await db.from("products").select("id,name").order("name", { ascending: true }).limit(500);
      if (error) throw error;
      state.products = data || [];
    } catch (err) {
      console.warn("stock alert products failed:", err.message);
    }
  })();

  try {
    const { data, error } = await db
      .from("stock_alerts")
      .select("id,product_id,contact,notified,created_at")
      .order("created_at", { ascending: false })
      .limit(300);
    if (error) throw error;
    state.alerts = data || [];
    state.loaded.alerts = true;
    state.missing.alerts = "";
    showSetup("#ctAlertsSetup", false);
  } catch (err) {
    state.alerts = [];
    if (isMissing(err)) {
      state.missing.alerts = err.message || HINT_OPS2;
      showSetup("#ctAlertsSetup", true,
        `stock_alerts টেবিল পাওয়া যায়নি — স্টক অ্যালার্ট লিস্ট বন্ধ। <code>${HINT_OPS2}</code>`);
      renderStockAlerts();
      await productsPromise;
      return;
    }
    flash("#ctAlertsMsg", "err", "স্টক অ্যালার্ট লোড ব্যর্থ: " + (err.message || "unknown"));
  }
  await productsPromise;
  renderStockAlerts();
}

function productNameOf(productId) {
  const p = state.products.find((x) => String(x.id) === String(productId));
  return p ? p.name : String(productId || "—").slice(0, 8);
}

function renderStockAlerts() {
  const rows = state.alerts.filter((a) => {
    if (!state.alertFilter) return true;
    return String(productNameOf(a.product_id) || "").toLowerCase().includes(state.alertFilter);
  });

  const count = $("#ctAlertCount");
  if (count) count.textContent = String(rows.length);

  const tbody = $("#ctAlertRows");
  if (tbody) {
    tbody.innerHTML = rows.length
      ? rows.map((a) => `<tr>
          <td><span class="who">${esc(productNameOf(a.product_id))}</span><span class="small">${esc(String(a.product_id || "").slice(0, 8))}</span></td>
          <td class="small">${esc(a.contact || "—")}</td>
          <td class="small">${fmtDateTime(a.created_at)}</td>
          <td><label class="switch"><input type="checkbox" data-ct-alert-notified="${esc(a.id)}" ${a.notified ? "checked" : ""}><span>notified</span></label></td>
          <td><button class="icon-btn" data-ct-alert-del="${esc(a.id)}" title="Delete">✕</button></td>
        </tr>`).join("")
      : `<tr><td colspan="5" class="small">কোনো স্টক অ্যালার্ট নেই।</td></tr>`;
  }
  const empty = $("#ctAlertsEmpty");
  if (empty) empty.hidden = rows.length > 0;
}

function bindStockAlerts() {
  $("#ctAlertSearch")?.addEventListener("input", (e) => {
    state.alertFilter = e.target.value.toLowerCase().trim();
    renderStockAlerts();
  });

  $("#ctAlertRows")?.addEventListener("change", async (e) => {
    const input = e.target.closest("[data-ct-alert-notified]");
    if (!input) return;
    const db = getDb();
    if (!db) return;
    const id = input.dataset.ctAlertNotified;
    const on = input.checked;
    try {
      const { error } = await db.from("stock_alerts").update({ notified: on }).eq("id", id);
      if (error) throw error;
      const row = state.alerts.find((a) => String(a.id) === String(id));
      if (row) row.notified = on;
      toast(on ? "notified = true" : "notified = false", "");
    } catch (err) {
      input.checked = !on;
      toast("আপডেট ব্যর্থ: " + (err.message || "unknown"), "err");
    }
  });

  $("#ctAlertRows")?.addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-ct-alert-del]");
    if (!btn) return;
    const db = getDb();
    if (!db) return;
    const id = btn.dataset.ctAlertDel;
    if (!window.confirm("স্টক অ্যালার্টটি মুছে ফেলবেন?")) return;
    try {
      const { error } = await db.from("stock_alerts").delete().eq("id", id);
      if (error) throw error;
      state.alerts = state.alerts.filter((a) => String(a.id) !== String(id));
      renderStockAlerts();
      toast("অ্যালার্ট মুছে ফেলা হয়েছে।", "");
    } catch (err) {
      toast("মুছতে ব্যর্থ: " + (err.message || "unknown"), "err");
    }
  });
}

/* ============================================================
   BOOT
   ============================================================ */
function bind() {
  bindVariants();
  bindSections();
  bindPages();
  bindCouriers();
  bindOrderShipping();
  bindStockAlerts();

  $$("[data-seo-save]").forEach((b) => {
    b.addEventListener("click", (e) => {
      e.preventDefault();
      saveSeoGroup(b.dataset.seoSave);
    });
  });

  /* Enter চাপলে পুরোটা সেভ (fallback) */
  $("#ctSeoForm")?.addEventListener("submit", submitSeo);
  ["#ctSeoTitle", "#ctSeoDesc", "#ctSeoOg", "#ctSeoCanonical", "#ctSeoRobots"].forEach((sel) => {
    $(sel)?.addEventListener("input", renderSeoPreview);
  });
  if (!state.loaded.seo) renderSeoPreview();

  document.addEventListener("admin:settings-pane", (e) => {
    if ((e.detail || {}).pane === "fraud") loadFraudCfg();
  });

  document.addEventListener("admin:tab", (e) => {
    const tab = (e.detail || {}).tab;
    if (tab === "seo" && !state.loaded.seo) loadSeo();
    if (tab === "sections") loadSections();
    if (tab === "pages") loadPages();
    if (tab === "inventory") loadStockAlerts();
    if (tab === "settings" && !state.loaded.couriers) loadCouriers();
  });

  document.addEventListener("admin:ready", (e) => {
    const d = e.detail || {};
    if (d.db) state.db = d.db;
    /* নতুন সেশন — সব লোড-ফ্ল্যাগ রিসেট */
    state.loaded = { seo: false, sections: false, pages: false, couriers: false, alerts: false };
    state.variantsTable = null;
    state.shipCols = null;
    loadCouriers();
  });

  document.addEventListener("admin:orders-changed", () => {
    if (state.loaded.alerts) loadStockAlerts();
  });

  /* admin.js product form হুক — variants */
  window.ShopNozAdminContent = {
    loadVariants,
    saveVariants,
    clearVariants: clearVariantRows
  };
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", bind);
} else {
  bind();
}
