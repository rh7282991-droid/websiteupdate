/* ============================================================
   ShopNoz Admin — BACKUP / RESTORE (JSON)
   ------------------------------------------------------------
   • Export: সব গুরুত্বপূর্ণ টেবিল এক JSON ফাইলে ডাউনলোড
   • Import: ওই ফাইল আপলোড করে টেবিলগুলো upsert (id ধরে)
   • শুধু owner/manager
   ============================================================ */

import { createAdminClient } from "./supabase-client.js";

const TOKEN_KEY = "shopnoz_admin_token";
const CHUNK = 100;

/* FK-নিরাপদ ক্রম: বাবা আগে, সন্তান পরে */
const TABLES = [
  { name: "categories", conflict: "id", alt: "slug" },
  { name: "products", conflict: "id", alt: "sku" },
  { name: "profiles", conflict: "id" },
  { name: "addresses", conflict: "id" },
  { name: "coupons", conflict: "id", alt: "code" },
  { name: "delivery_zones", conflict: "id" },
  { name: "payment_accounts", conflict: "id" },
  { name: "site_settings", conflict: "key" },
  { name: "banners", conflict: "id" },
  { name: "orders", conflict: "id" },
  { name: "order_items", conflict: "id" },
  { name: "cod_payments", conflict: "id" },
  { name: "refunds", conflict: "id" },
  { name: "reviews", conflict: "id" },
  { name: "suppliers", conflict: "id" },
  { name: "expenses", conflict: "id" },
  { name: "newsletter_subscribers", conflict: "id", alt: "email" }
];

const $ = (s) => document.querySelector(s);
let db = null;
let canManage = true;

function getDb() {
  if (db) return db;
  let token = "";
  try { token = sessionStorage.getItem(TOKEN_KEY) || ""; } catch (e) { /* ignore */ }
  if (!token) return null;
  db = createAdminClient(token);
  return db;
}

function setMsg(text, kind) {
  const el = $("#bkMsg");
  if (!el) return;
  el.textContent = text || "";
  el.className = "msg" + (kind ? " " + kind : "");
}

const LAST_KEY = "shopnoz_backup_last";

/* টেবিলের ভদ্র নাম — chips-এ দেখানোর জন্য */
const LABELS = {
  categories: "Categories", products: "Products", profiles: "Customers",
  addresses: "Addresses", coupons: "Coupons", delivery_zones: "Delivery zones",
  payment_accounts: "Payment accounts", site_settings: "Settings", banners: "Banners",
  orders: "Orders", order_items: "Order items", cod_payments: "Payments",
  refunds: "Refunds", reviews: "Reviews", suppliers: "Suppliers",
  expenses: "Expenses", newsletter_subscribers: "Subscribers"
};

function renderChips() {
  const box = $("#bkTableChips");
  if (!box) return;
  box.innerHTML = TABLES
    .map((t) => `<li>${LABELS[t.name] || t.name}</li>`)
    .join("");
}

function lastExport() {
  try { return JSON.parse(localStorage.getItem(LAST_KEY) || "null"); } catch (e) { return null; }
}

function renderLastExport() {
  const el = $("#bkLastExport");
  if (!el) return;
  const info = lastExport();
  if (!info || !info.at) {
    el.textContent = "এখনো এক্সপোর্ট করা হয়নি";
    return;
  }
  const d = new Date(info.at);
  const when = isNaN(d) ? info.at : d.toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
  el.textContent = `সর্বশেষ: ${when} · ${info.count} রেকর্ড · ${info.tables} টেবিল`;
}

function setFileUi(file) {
  const drop = $("#bkDrop");
  const name = $("#bkFileName");
  const btn = $("#bkImport");
  const ok = !!(file && file.name);
  if (drop) drop.classList.toggle("has-file", ok);
  if (name) name.textContent = ok
    ? `${file.name} · ${(file.size / 1024).toFixed(1)} KB`
    : "অথবা ক্লিক করে বেছে নিন · .json";
  if (btn) btn.disabled = !ok;
}

function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}

async function doExport() {
  const client = getDb();
  if (!client) { setMsg("লগইন সেশন নেই — আবার লগইন করুন।", "error"); return; }
  if (!canManage) { setMsg("শুধু owner/manager পারবে।", "error"); return; }

  const btn = $("#bkExport");
  if (btn) btn.disabled = true;
  setMsg("এক্সপোর্ট হচ্ছে…", "info");

  const payload = { version: 1, exported_at: new Date().toISOString(), tables: {} };
  const skipped = [];

  for (const t of TABLES) {
    try {
      const { data, error } = await client.from(t.name).select("*").limit(5000);
      if (error) { skipped.push(t.name); continue; }
      payload.tables[t.name] = Array.isArray(data) ? data : [];
    } catch (e) {
      skipped.push(t.name);
    }
  }

  let count = 0;
  Object.values(payload.tables).forEach((rows) => { count += rows.length; });

  try {
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `shopnoz-backup-${stamp()}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    setMsg(`এক্সপোর্ট হয়েছে — ${count} রেকর্ড, ${Object.keys(payload.tables).length} টেবিল${skipped.length ? " · বাদ: " + skipped.join(", ") : ""}`, "success");
    try {
      localStorage.setItem(LAST_KEY, JSON.stringify({
        at: new Date().toISOString(),
        count,
        tables: Object.keys(payload.tables).length
      }));
    } catch (e) { /* storage বন্ধ থাকলে চুপচাপ */ }
    renderLastExport();
  } catch (e) {
    setMsg("ফাইল তৈরি করা যায়নি: " + (e.message || e), "error");
  } finally {
    if (btn) btn.disabled = false;
  }
}

/* ত্রুটিকে মানুষের ভাষায় */
function explain(err) {
  const m = String((err && err.message) || err || "");
  if (/foreign key constraint/i.test(m)) {
    if (/user_id/i.test(m)) return "এই কাস্টমারের অ্যাকাউন্ট (auth user) আর নেই — তাই যুক্ত করা যায়নি";
    if (/order_id/i.test(m)) return "মূল অর্ডারটা আগে রিস্টোর হয়নি";
    return "সম্পর্কিত প্যারেন্ট রেকর্ড নেই — আগে সেই টেবিল রিস্টোর করুন";
  }
  if (/duplicate key value|unique constraint/i.test(m)) return "একই slug / sku / ইমেইল অন্য রেকর্ডে আগেই আছে";
  if (/null value in column/i.test(m)) return "বাধ্যতামূলক কলাম খালি আছে";
  if (/invalid input syntax|out of range/i.test(m)) return "কোনো মানের ফরম্যাট বা সীমা মিলছে না";
  if (/permission denied|row-level security/i.test(m)) return "এই টেবিলে লেখার অনুমতি নেই";
  if (/does not exist|schema cache/i.test(m)) return "টেবিলটা ডেটাবেসে নেই";
  return m.replace(/^.*?ERROR:\s*/i, "").slice(0, 150);
}

function renderReport(rows) {
  const box = $("#bkReport");
  const body = $("#bkReportRows");
  if (!box || !body) return;

  if (!rows.length) {
    box.hidden = true;
    body.innerHTML = "";
    return;
  }

  body.innerHTML = rows
    .map((r) => `<tr>
      <td>${LABELS[r.table] || r.table}</td>
      <td class="num">${r.ok ? r.ok : "—"}</td>
      <td class="num">${r.fail ? `<span class="chip warn">${r.fail}</span>` : "—"}</td>
      <td class="small">${r.fail
        ? r.reason
        : `<span class="chip up">সম্পূর্ণ</span>${r.note ? ` <span class="muted-sm">${r.note}</span>` : ""}`}</td>
    </tr>`)
    .join("");
  box.hidden = false;
}

/* এক টেবিলের সব রেকর্ড upsert; ব্যর্থ হলে কারণ ফেরত দেয় */
async function restoreTable(client, t, rows) {
  let ok = 0, fail = 0, reason = "", note = "";

  for (let i = 0; i < rows.length; i += CHUNK) {
    let slice = rows.slice(i, i + CHUNK);

    try {
      let { error } = await client.from(t.name).upsert(slice, { onConflict: t.conflict });

      /* অর্ডারের কাস্টমার অ্যাকাউন্ট আর নেই → user_id ছাড়া রিস্টোর (অর্ডার ইতিহাস রক্ষা) */
      if (error && t.name === "orders" && /user_id/i.test(error.message || "") && /foreign key/i.test(error.message || "")) {
        slice = slice.map((r) => ({ ...r, user_id: null }));
        const retry = await client.from(t.name).upsert(slice, { onConflict: t.conflict });
        error = retry.error;
        if (!error) note = "কাস্টমার অ্যাকাউন্ট ছিল না — user_id খালি করে সেভ";
      }

      /* একই slug/sku/code/email আগে থেকেই আছে → ওই key ধরেই আপডেট (id বদলানো হয় না) */
      if (error && t.alt && /duplicate key|unique constraint/i.test(error.message || "")) {
        const payload = slice.map((row) => {
          const copy = { ...row };
          delete copy.id;
          return copy;
        });
        const retryAlt = await client.from(t.name).upsert(payload, { onConflict: t.alt });
        error = retryAlt.error;
        if (!error) note = `${t.alt} মিলিয়ে আপডেট (নতুন সারি হয়নি)`;
      }

      if (error) throw error;
      ok += slice.length;
    } catch (e) {
      fail += slice.length;
      if (!reason) reason = explain(e);
    }
  }

  return { ok, fail, reason, note };
}

async function doImport(file) {
  const client = getDb();
  if (!client) { setMsg("লগইন সেশন নেই — আবার লগইন করুন।", "error"); return; }
  if (!canManage) { setMsg("শুধু owner/manager পারবে।", "error"); return; }
  if (!file) { setMsg("আগে ব্যাকআপ ফাইল বেছে নিন।", "error"); return; }

  let data = null;
  try {
    data = JSON.parse(await file.text());
  } catch (e) {
    setMsg("ফাইলটা বৈধ JSON নয়।", "error");
    return;
  }

  if (!data || !data.tables || typeof data.tables !== "object") {
    setMsg("এই ফাইলে tables পাওয়া যায়নি — ShopNoz ব্যাকআপ ফাইল দিন।", "error");
    return;
  }

  if (!window.confirm("রিস্টোর করলে একই id-র রেকর্ডগুলো ওভাররাইট হবে। চালিয়ে যাবেন?")) return;

  const btn = $("#bkImport");
  if (btn) btn.disabled = true;
  renderReport([]);

  let ok = 0, fail = 0;
  const report = [];

  for (const t of TABLES) {
    const rows = data.tables[t.name];
    if (!Array.isArray(rows) || !rows.length) continue;

    const res = await restoreTable(client, t, rows);
    ok += res.ok;
    fail += res.fail;

    // শুধু যেসব টেবিলে কিছু হয়েছে সেগুলোই রিপোর্টে
    report.push({ table: t.name, ok: res.ok, fail: res.fail, reason: res.reason, note: res.note });

    setMsg(`রিস্টোর চলছে… ${ok} সফল, ${fail} ব্যর্থ`, "info");
    renderReport(report);
  }

  renderReport(report);

  const failed = report.filter((r) => r.fail > 0);
  if (!fail) {
    setMsg(`রিস্টোর সম্পূর্ণ — ${ok} রেকর্ড সফল`, "success");
  } else {
    setMsg(`রিস্টোর শেষ — ${ok} সফল, ${fail} ব্যর্থ। নিচের টেবিলে কারণ দেখুন।`, "error");
    console.warn("restore failures:", failed);
  }

  if (btn) btn.disabled = false;

  const input = $("#bkImportFile");
  if (input) input.value = "";
  setFileUi(null);
}

function bind() {
  const exportBtn = $("#bkExport");
  const importBtn = $("#bkImport");
  const fileInput = $("#bkImportFile");

  renderChips();
  renderLastExport();

  exportBtn?.addEventListener("click", doExport);
  importBtn?.addEventListener("click", () => {
    const f = fileInput && fileInput.files && fileInput.files[0];
    doImport(f);
  });

  fileInput?.addEventListener("change", () => {
    setFileUi(fileInput.files && fileInput.files[0]);
    setMsg("", "");
  });

  /* drag & drop */
  const drop = $("#bkDrop");
  if (drop && fileInput) {
    ["dragenter", "dragover"].forEach((ev) =>
      drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add("is-over"); })
    );
    ["dragleave", "dragend"].forEach((ev) =>
      drop.addEventListener(ev, () => drop.classList.remove("is-over"))
    );
    drop.addEventListener("drop", (e) => {
      e.preventDefault();
      drop.classList.remove("is-over");
      const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (!f) return;
      if (!/\.json$/i.test(f.name)) { setMsg("শুধু .json ব্যাকআপ ফাইল দিন।", "error"); return; }
      try {
        const dt = new DataTransfer();
        dt.items.add(f);
        fileInput.files = dt.files;
      } catch (err) { /* পুরনো ব্রাউজার — নিচের UI তবু দেখাবে */ }
      setFileUi(f);
      setMsg("", "");
    });
  }

  document.addEventListener("admin:ready", (e) => {
    const d = e.detail || {};
    if (d.db) db = d.db;
    canManage = d.canManage !== false;
  });

  document.addEventListener("admin:role", (e) => {
    const d = e.detail || {};
    if (typeof d.canManage === "boolean") canManage = d.canManage;
  });
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", bind);
} else {
  bind();
}
