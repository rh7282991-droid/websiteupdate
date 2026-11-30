/* ============================================================
   ShopNoz Admin — BANNER MANAGER
   ------------------------------------------------------------
   • banners CRUD: title / subtitle / image_url / link_url /
     placement / sort_order / active / starts_at / ends_at
   • লাইভ প্রিভিউ (existing card styling) + scheduled / expired chip
   • ordering = sort_order number input (no drag & drop)
   • টেবিল না থাকলে (PGRST205) setup note — প্যানেল ভাঙে না
   ============================================================ */

import { createAdminClient } from "./supabase-client.js";

const TOKEN_KEY = "shopnoz_admin_token";
const SQL_HINT = "supabase/feat-banners.sql রান করুন";
const STAFF_LOCK_TIP = "শুধু owner/manager পারবে";

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const state = {
  db: null,
  rows: [],
  editingId: null,
  loading: false,
  loadedOnce: false,
  missing: "",
  canManage: true,
  globalQ: ""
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

function toast(text, kind) {
  document.dispatchEvent(new CustomEvent("admin:toast", { detail: { text, kind } }));
}

function isMissing(err) {
  if (!err) return false;
  const code = String(err.code || "");
  return code === "PGRST205" || code === "42P01" ||
    /could not find the table|relation .* does not exist|schema cache/i.test(String(err.message || ""));
}

function flash(sel, kind, text) {
  const el = $(sel);
  if (!el) return;
  el.className = "msg" + (kind ? " " + kind : "");
  el.textContent = text || "";
}

/* ISO ↔ <input type="datetime-local"> (local time, no seconds) */
function toLocalInput(v) {
  if (!v) return "";
  const d = new Date(v);
  if (isNaN(d)) return "";
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function fromLocalInput(v) {
  if (!v) return null;
  const d = new Date(v);
  return isNaN(d) ? null : d.toISOString();
}
function fmtDate(v) {
  if (!v) return "—";
  const d = new Date(v);
  if (isNaN(d)) return "—";
  return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "2-digit" }) + " " +
    d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
}

/* ------------------------- load ------------------------- */
async function load() {
  const db = getDb();
  if (!db || state.loading) return;
  state.loading = true;
  try {
    const { data, error } = await db
      .from("banners")
      .select("id,title,subtitle,image_url,link_url,placement,sort_order,active,starts_at,ends_at,created_at")
      .order("sort_order", { ascending: true })
      .order("created_at", { ascending: false });
    if (error) throw error;
    state.rows = data || [];
    state.missing = "";
    state.loadedOnce = true;
  } catch (err) {
    state.rows = [];
    if (isMissing(err)) {
      state.missing = err.message || SQL_HINT;
      console.warn("banners unavailable:", state.missing);
    } else {
      console.warn("banners load failed:", err.message);
      toast("ব্যানার লোড হয়নি: " + (err.message || "unknown"), "err");
    }
  } finally {
    state.loading = false;
    render();
  }
}

/* ------------------------- render ------------------------- */
function scheduleOf(b) {
  const now = Date.now();
  const starts = b.starts_at ? new Date(b.starts_at).getTime() : null;
  const ends = b.ends_at ? new Date(b.ends_at).getTime() : null;
  if (ends != null && !isNaN(ends) && ends <= now) return "expired";
  if (starts != null && !isNaN(starts) && starts > now) return "scheduled";
  return "live";
}

function render() {
  const setup = $("#bannerSetup");
  if (setup) {
    setup.hidden = !state.missing;
    if (state.missing) setup.textContent = `${SQL_HINT} — banners টেবিল পাওয়া যায়নি।`;
  }

  const body = $("#bannerRows");
  if (!body) return;

  const q = (state.globalQ || "").toLowerCase();
  const rows = state.rows.filter((b) => !q || [b.title, b.subtitle, b.placement, b.link_url].join(" ").toLowerCase().includes(q));

  const countEl = $("#bannerCount");
  if (countEl) countEl.textContent = String(state.rows.length);

  body.innerHTML = rows.map((b) => {
    const sched = scheduleOf(b);
    const schedChip = sched === "expired"
      ? `<span class="chip warn">expired</span>`
      : sched === "scheduled"
        ? `<span class="chip warn">scheduled</span>`
        : `<span class="chip up">live</span>`;
    const off = b.active === false;
    return `<tr class="${off ? "bn-row-off" : ""}">
      <td>
        <div class="bn-cell">
          ${b.image_url
            ? `<img class="thumb bn-thumb" src="${esc(b.image_url)}" alt="" onerror="this.style.opacity=.25">`
            : `<span class="bn-thumb bn-noimg">no img</span>`}
          <div class="bn-meta">
            <span class="bn-title">${esc(b.title || b.placement || "Banner")}</span>
            <span class="small bn-link" title="${esc(b.link_url || "")}">${esc(b.link_url || "—")}</span>
            ${off ? `<span class="chip">off</span>` : ""}
          </div>
        </div>
      </td>
      <td class="small">${esc(b.placement || "home_top")}</td>
      <td><input class="status-select" style="width:64px" type="number" step="1" value="${Number(b.sort_order) || 0}" data-banner-sort="${esc(b.id)}" title="sort_order"></td>
      <td class="small">
        ${fmtDate(b.starts_at)}<br>${fmtDate(b.ends_at)}
        <div class="meta-chips" style="margin-top:5px">${schedChip}</div>
      </td>
      <td>
        <div class="row-actions bn-actions">
          <button class="bn-icon" type="button" data-banner-edit="${esc(b.id)}" title="Edit banner" aria-label="Edit">
            <svg viewBox="0 0 24 24"><path d="M4 16.5V20h3.5L18 9.5 14.5 6 4 16.5zM20.7 6.8a1 1 0 000-1.4l-2.1-2.1a1 1 0 00-1.4 0L15.6 5 19 8.4l1.7-1.6z"/></svg>
          </button>
          <button class="bn-icon" type="button" data-banner-toggle="${esc(b.id)}" title="${off ? "Enable banner" : "Disable banner"}" aria-label="${off ? "Enable" : "Disable"}">
            <svg viewBox="0 0 24 24"><path d="M12 3a9 9 0 100 18 9 9 0 000-18zm0 2a7 7 0 017 7h-7V5z"/></svg>
          </button>
          <button class="bn-icon danger${state.canManage ? "" : " locked"}" type="button" data-banner-del="${esc(b.id)}" ${state.canManage ? 'title="Delete banner" aria-label="Delete"' : `disabled title="${STAFF_LOCK_TIP}"`}>
            <svg viewBox="0 0 24 24"><path d="M9 3h6l1 2h4v2H4V5h4l1-2zM6 9h12l-1 11a2 2 0 01-2 2H9a2 2 0 01-2-2L6 9zm4 3v7h2v-7h-2zm4 0v7h2v-7h-2z"/></svg>
          </button>
        </div>
      </td>
    </tr>`;
  }).join("");

  const empty = $("#bannersEmpty");
  if (empty) {
    empty.hidden = rows.length > 0;
    empty.textContent = state.missing
      ? `Banners table not ready — ${SQL_HINT}।`
      : (state.rows.length ? "এই সার্চে কিছু নেই।" : "No banners yet.");
  }

  bindRows();
  updatePreview();
}

/* ------------------------------------------------------------
   ব্যানার ছবি — Supabase Storage-এ আপলোড / সরানো
   বাকেট: product-images (একই বাকেট, shamnoz/ প্রিফিক্স)
   ------------------------------------------------------------ */
const BN_BUCKET = "product-images";
const BN_PREFIX = "banners/";
const BN_EXT = /^[A-Za-z0-9._%+-]*(banners\/)?([^/]+)\.(jpe?g|png|webp)$/i;

function bnSlug(txt) {
  return String(txt || "banner")
    .toLowerCase().trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40) || "banner";
}

/* SUPABASE_URL আলাদা import না করে ক্লায়েন্ট থেকেই নিই —
   নাহলে "SUPABASE_URL is not defined" এরর আসে */
function bnBaseUrl() {
  const db = getDb();
  const base = (db && (db.supabaseUrl || db.supabaseURL)) || "";
  return String(base).replace(/\/+$/, "");
}

function bnPublicUrl(path) {
  const base = bnBaseUrl();
  if (!base) return "";
  return base + "/storage/v1/object/public/" + BN_BUCKET + "/" + path;
}

/* Storage URL → bucket-এর ভেতরের path; অন্যথায় null */
function bnStoragePath(url) {
  const m = String(url || "").match(
    new RegExp("/storage/v1/object/public/" + BN_BUCKET + "/(.+)$")
  );
  return m ? decodeURIComponent(m[1]) : null;
}

function bnRenderPreview(url) {
  const box = $("#bPreview");
  const clear = $("#bClearBtn");
  if (!box) return;

  if (url) {
    box.innerHTML = `<img src="${esc(url)}" alt="" onerror="this.style.opacity=.3">`;
    if (clear) clear.hidden = false;
  } else {
    box.innerHTML = '<span class="bn-img-empty">ছবি নেই</span>';
    if (clear) clear.hidden = true;
  }
}

async function bnUpload(file) {
  const db = getDb();
  if (!db) { flash("#bImgMsg", "err", "অ্যাডমিন ক্লেন্ট নেই — আবার লগইন করুন।"); return; }

  const ext = (file.name.split(".").pop() || "jpg").toLowerCase();
  const path = BN_PREFIX + "bn-" + Date.now() + "-" +
               Math.random().toString(36).slice(2, 6) + "." + ext;

  flash("#bImgMsg", "", "আপলোড হচ্ছে…");
  document.documentElement.setAttribute("data-img-uploading", "1");

  try {
    const { error } = await db.storage.from(BN_BUCKET)
      .upload(path, file, { cacheControl: "31536000", upsert: false, contentType: file.type });
    if (error) throw error;

    const url = bnPublicUrl(path);
    $("#bimage").value = url;
    bnRenderPreview(url);
    flash("#bImgMsg", "ok", "✓ আপলোড হয়েছে।");
  } catch (err) {
    const raw = String(err && err.message || err);
    flash("#bImgMsg", "err",
      /row-level security|403|unauthorized/i.test(raw)
        ? "আপলোড অনুমতি নেই — supabase/fix-product-image-upload.sql রান করুন।"
        : "আপলোড ব্যর্থ: " + raw);
  } finally {
    document.documentElement.removeAttribute("data-img-uploading");
  }
}

/* Storage থেকে ফাইল মুছি — ব্যর্থ হলেও row মোছা আটকাবে না */
async function bnDeleteFile(url) {
  const db = getDb();
  const path = bnStoragePath(url);
  if (!db || !path) return { skipped: true };
  try {
    const { error } = await db.storage.from(BN_BUCKET).remove([path]);
    if (error) return { ok: false, error: error.message };
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

function bindRows() {
  $$("[data-banner-edit]").forEach((btn) => btn.addEventListener("click", () => {
    const b = state.rows.find((x) => String(x.id) === btn.dataset.bannerEdit);
    if (b) enterEdit(b);
  }));

  $$("[data-banner-del]").forEach((btn) => btn.addEventListener("click", async () => {
    if (!state.canManage) { toast(STAFF_LOCK_TIP, "err"); return; }
    const b = state.rows.find((x) => String(x.id) === btn.dataset.bannerDel);
    if (!b) return;
    const label = b.title || b.placement || "this banner";
    if (!confirm(`Delete "${label}"?\n\nএটি স্থায়ীভাবে মুছে যাবে — ফেরানো যাবে না।`)) return;
    const db = getDb();
    if (!db) return;
    try {
      /* ১) Supabase Storage থেকে ছবিটা মুছি */
      const file = await bnDeleteFile(b.image_url);

      /* ২) তারপর row */
      const { error } = await db.from("banners").delete().eq("id", b.id);
      if (error) throw error;

      if (state.editingId === b.id) exitEdit();
      await load();

      if (file && file.ok) {
        flash("#bannerMsg", "ok", "Banner + ছবি — দুটোই মুছে গেছে।");
      } else if (file && file.ok === false) {
        flash("#bannerMsg", "ok", "Banner মুছে গেছে। ছবিটা Storage-এ রয়ে গেছে (" + file.error + ")।");
      } else {
        flash("#bannerMsg", "ok", "Banner মুছে গেছে।");
      }
    } catch (err) {
      flash("#bannerMsg", "err", "Delete failed: " + err.message);
    }
  }));

  $$("[data-banner-toggle]").forEach((btn) => btn.addEventListener("click", async () => {
    const b = state.rows.find((x) => String(x.id) === btn.dataset.bannerToggle);
    if (!b) return;
    const db = getDb();
    if (!db) return;
    try {
      const { error } = await db.from("banners").update({ active: b.active === false }).eq("id", b.id);
      if (error) throw error;
      b.active = b.active === false;
      render();
      flash("#bannerMsg", "ok", "Banner " + (b.active ? "enabled" : "disabled") + ".");
    } catch (err) {
      flash("#bannerMsg", "err", "Update failed: " + err.message);
    }
  }));

  $$("[data-banner-sort]").forEach((input) => input.addEventListener("change", async () => {
    const b = state.rows.find((x) => String(x.id) === input.dataset.bannerSort);
    if (!b) return;
    const next = Math.round(Number(input.value) || 0);
    const db = getDb();
    if (!db) return;
    try {
      const { error } = await db.from("banners").update({ sort_order: next }).eq("id", b.id);
      if (error) throw error;
      b.sort_order = next;
      flash("#bannerMsg", "ok", `Sort ${next} সেট হয়েছে।`);
    } catch (err) {
      flash("#bannerMsg", "err", "Order update failed: " + err.message);
    }
  }));
}

/* ------------------------- preview ------------------------- */
function updatePreview() {
  const box = $("#bannerPreview");
  if (!box) return;

  const img = $("#bimage") ? $("#bimage").value.trim() : "";
  const link = $("#blink") ? $("#blink").value.trim() : "";

  if (!img) {
    box.innerHTML = `<span class="bp-empty">Image URL দিলে এখানে প্রিভিউ দেখা যাবে।</span>`;
    return;
  }

  box.innerHTML = `
    <img src="${esc(img)}" alt="" onerror="this.style.opacity=.2">
    ${link ? `<div class="bp-copy"><small>→ ${esc(link)}</small></div>` : ""}`;
}

/* ------------------------- form ------------------------- */
function resetForm() {
  $("#bannerForm")?.reset();
  if ($("#bactive")) $("#bactive").checked = true;
  if ($("#bplacement")) $("#bplacement").value = "home_top";
  updatePreview();
}

function enterEdit(b) {
  state.editingId = b.id;
  if ($("#btitle")) $("#btitle").value = b.title || "";
  if ($("#bsubtitle")) $("#bsubtitle").value = b.subtitle || "";
  if ($("#bimage")) $("#bimage").value = b.image_url || "";
  if ($("#blink")) $("#blink").value = b.link_url || "";
  if ($("#bplacement")) $("#bplacement").value = b.placement || "home_top";
  if ($("#bsort")) $("#bsort").value = Number(b.sort_order) || 0;
  if ($("#bstarts")) $("#bstarts").value = toLocalInput(b.starts_at);
  if ($("#bends")) $("#bends").value = toLocalInput(b.ends_at);
  if ($("#bactive")) $("#bactive").checked = b.active !== false;
  if ($("#saveBanner")) $("#saveBanner").textContent = "Update banner";
  if ($("#bannerFormTitle")) $("#bannerFormTitle").textContent = "Edit banner";
  flash("#bannerMsg", "", "Editing banner");
  bnRenderPreview(b.image_url || "");
  updatePreview();
}

function exitEdit() {
  state.editingId = null;
  bnRenderPreview("");
  if ($("#saveBanner")) $("#saveBanner").textContent = "Add banner";
  if ($("#bannerFormTitle")) $("#bannerFormTitle").textContent = "Add banner";
}

async function submit(e) {
  e.preventDefault();
  const db = getDb();
  if (!db) return;

  const image = $("#bimage") ? $("#bimage").value.trim() : "";
  if (!image) {
    flash("#bannerMsg", "err", "Image URL দিন।");
    return;
  }

  /* ব্যানারে এখন শুধু ছবি — title/subtitle আর ব্যবহার হয় না */
  const row = {
    title: null,
    subtitle: null,
    image_url: image || null,
    link_url: ($("#blink") ? $("#blink").value.trim() : "") || null,
    placement: ($("#bplacement") ? $("#bplacement").value : "home_top") || "home_top",
    sort_order: $("#bsort") && $("#bsort").value !== "" ? Math.round(Number($("#bsort").value) || 0) : 0,
    active: $("#bactive") ? $("#bactive").checked : true,
    starts_at: fromLocalInput($("#bstarts") ? $("#bstarts").value : ""),
    ends_at: fromLocalInput($("#bends") ? $("#bends").value : "")
  };

  if (row.starts_at && row.ends_at && new Date(row.starts_at) > new Date(row.ends_at)) {
    flash("#bannerMsg", "err", "Starts at, ends at-এর পরে হতে পারে না।");
    return;
  }

  flash("#bannerMsg", "", "Saving…");
  try {
    if (state.editingId) {
      const { error } = await db.from("banners").update(row).eq("id", state.editingId);
      if (error) throw error;
      flash("#bannerMsg", "ok", "Banner updated.");
      exitEdit();
    } else {
      const { error } = await db.from("banners").insert(row);
      if (error) throw error;
      flash("#bannerMsg", "ok", "Banner added.");
    }
    resetForm();
    await load();
  } catch (err) {
    const hint = isMissing(err) ? ` (${SQL_HINT})` : "";
    flash("#bannerMsg", "err", "Save failed: " + err.message + hint);
  }
}

/* ------------------------- bind ------------------------- */
function bind() {
  $("#bannerForm")?.addEventListener("submit", submit);

  /* ---- ব্যানার ছবি: আপলোড / সরান ---- */
  $("#bUploadBtn")?.addEventListener("click", () => $("#bFile")?.click());

  $("#bFile")?.addEventListener("change", () => {
    const f = $("#bFile")?.files && $("#bFile").files[0];
    if (f) bnUpload(f);
    if ($("#bFile")) $("#bFile").value = "";
  });

  $("#bClearBtn")?.addEventListener("click", async () => {
    const current = $("#bimage") ? $("#bimage").value.trim() : "";
    if (!current) return;
    if (!confirm("ছবিটা সরাবেন?\n\nStorage থেকেও মুছে যাবে।")) return;

    const res = await bnDeleteFile(current);
    if ($("#bimage")) $("#bimage").value = "";
    bnRenderPreview("");
    flash("#bImgMsg",
      res && res.ok === false ? "err" : "ok",
      res && res.ok === false
        ? "প্রিভিউ থেকে সরা হলো, কিন্তু Storage-এ ফাইলটা রয়ে গেছে।"
        : "✓ ছবি সরানো হয়েছে।");
  });

  /* URL হাতে লিখলেও প্রিভিউ আপডেট হবে */
  $("#bimage")?.addEventListener("input", () => {
    bnRenderPreview(($("#bimage").value || "").trim());
  });

  ["#btitle", "#bsubtitle", "#bimage", "#blink"].forEach((sel) => {
    $(sel)?.addEventListener("input", updatePreview);
  });

  document.addEventListener("admin:search", (e) => {
    state.globalQ = String((e.detail || {}).q || "");
    render();
  });

  document.addEventListener("admin:tab", (e) => {
    if ((e.detail || {}).tab === "banners") load();
  });

  document.addEventListener("admin:role", (e) => {
    const d = e.detail || {};
    if (typeof d.canManage === "boolean") state.canManage = d.canManage;
    render();
  });

  document.addEventListener("admin:ready", (e) => {
    const d = e.detail || {};
    if (d.db) state.db = d.db;
    state.canManage = d.canManage !== false;
    load();
  });
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", bind);
} else {
  bind();
}
