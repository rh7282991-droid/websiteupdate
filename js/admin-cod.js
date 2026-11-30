/* ============================================================
   ShopNoz Admin — COD ADVANCE PAYMENTS (bKash / Nagad)
   ------------------------------------------------------------
   • `cod_payments` লিস্ট (pending / approved / rejected)
   • Approve / Reject → RPC `cod_review({p_id, p_action, p_note})`
   • order_no-তে ক্লিক → existing order drawer (admin:open-order)
   • `payment_accounts` থেকে রিসিভিং নম্বর দেখায় (এডিট Settings-এ)
   • টেবিল/RPC না থাকলে (PGRST205 / PGRST202) setup note — প্যানেল ভাঙে না
   ============================================================ */

import { createAdminClient } from "./supabase-client.js";

const TOKEN_KEY = "shopnoz_admin_token";
const SQL_HINT = "supabase/feat-cod-payments.sql রান করুন";

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const money = (n) => "৳" + Number(n || 0).toLocaleString("en-US");
const fmtDate = (v) => {
  const d = v ? new Date(v) : null;
  if (!d || isNaN(d)) return "—";
  return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short" }) + " · " +
    d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
};

const state = {
  db: null,
  rows: [],
  accounts: [],
  filter: "pending",      /* pending | approved | rejected | all */
  range: "all",           /* all | today | 7 | 30 | custom */
  from: "",
  to: "",
  search: "",
  globalQ: "",
  loading: false,
  loadedOnce: false,
  page: 1,
  pageSize: 25,
  total: 0,
  missing: "",
  accountsMissing: false
};

const DAY_MS = 24 * 60 * 60 * 1000;

function startOfToday() {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

function rangeBounds() {
  const today = startOfToday();
  switch (state.range) {
    case "today": return [today, Infinity];
    case "7":     return [today - 6 * DAY_MS, Infinity];
    case "30":    return [today - 29 * DAY_MS, Infinity];
    case "custom": {
      const f = state.from ? new Date(state.from + "T00:00:00").getTime() : NaN;
      const t = state.to ? new Date(state.to + "T23:59:59").getTime() : NaN;
      return [Number.isFinite(f) ? f : -Infinity, Number.isFinite(t) ? t : Infinity];
    }
    default:      return [-Infinity, Infinity];
  }
}

function filtersActive() {
  return state.filter !== "pending" || state.range !== "all" ||
         !!state.from || !!state.to || !!state.search;
}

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

/* missing table / missing function / missing column */
function isMissing(err) {
  if (!err) return false;
  const code = String(err.code || "");
  const msg = String(err.message || "");
  return code === "PGRST205" || code === "PGRST202" || code === "42P01" || code === "42883" ||
    /could not find the table|relation .* does not exist|function .* does not exist|schema cache/i.test(msg);
}

const COD_ERRORS = {
  UNAUTHORIZED: "অ্যাডমিন টোকেন মেয়াদোত্তীর্ণ — আবার লগইন করুন।",
  ALREADY_REVIEWED: "এই পেমেন্ট আগেই রিভিউ হয়েছে।",
  PAYMENT_NOT_FOUND: "পেমেন্ট রেকর্ড পাওয়া যায়নি।",
  INVALID_ACTION: "অ্যাকশন ভুল (approve / reject)।",
  ORDER_NOT_FOUND: "এই পেমেন্টের অর্ডার পাওয়া যায়নি।",
  REVIEW_FAILED: "সার্ভারে সমস্যা — আবার চেষ্টা করুন।"
};

const PAY_SEEN_KEY = "shopnoz_pay_seen_at";

function paySeenAt() {
  try { return Number(localStorage.getItem(PAY_SEEN_KEY) || 0); } catch (e) { return 0; }
}

/* ব্যাজ শুধু "নতুন / না-দেখা" পেমেন্টের সংখ্যা দেখায়; শূন্য হলে লুকিয়ে যায় */
function setBadge(n) {
  const el = $("#navPaymentCount");
  if (!el) return;
  const c = Math.max(0, Number(n) || 0);
  el.textContent = String(c);
  el.hidden = c === 0;
}

function showSetup(text) {
  const el = $("#codSetup");
  if (el) {
    el.hidden = !text;
    if (text) el.textContent = text;
  }
  const wrap = $("#codRows") ? $("#codRows").closest(".table-wrap") : null;
  if (wrap) wrap.hidden = !!text;
  const filters = $("#tab-payments .filters");
  if (filters) filters.hidden = !!text;
  const empty = $("#codEmpty");
  if (empty && text) empty.hidden = true;
}

/* ------------------------- load ------------------------- */
/* সার্ভার-সাইড ফিল্টার — Supabase শুধু দরকারি রো ফেরত দেয় */
const COD_COLS = "id,order_id,order_no,amount,method,trx_id,sender_phone,status,note,created_at,reviewed_at,reviewed_by";

function applyServerFilters(query) {
  if (state.filter !== "all") query = query.eq("status", state.filter);

  const [from, to] = rangeBounds();
  if (Number.isFinite(from)) query = query.gte("created_at", new Date(from).toISOString());
  if (Number.isFinite(to)) query = query.lte("created_at", new Date(to).toISOString());

  const q = String(state.search || state.globalQ || "").trim().replace(/[,()]/g, " ").slice(0, 40);
  if (q) {
    query = query.or(
      ["order_no", "trx_id", "sender_phone", "method"]
        .map((col) => `${col}.ilike.%${q}%`)
        .join(",")
    );
  }
  return query;
}

/* ফিল্টার/সার্চ বদলালে পেজ ১-এ ফিরে নতুন করে আনে */
function reload(resetPage = true) {
  if (resetPage) state.page = 1;
  return load();
}

async function load() {
  const db = getDb();
  if (!db || state.loading) return;
  state.loading = true;
  try {
    const pageSize = state.pageSize || 25;
    const offset = (Math.max(1, state.page) - 1) * pageSize;

    const query = applyServerFilters(db.from("cod_payments").select(COD_COLS, { count: "exact" }));
    const { data, error, count } = await query
      .order("created_at", { ascending: false })
      .range(offset, offset + pageSize - 1);
    if (error) throw error;

    state.rows = data || [];
    state.total = typeof count === "number" ? count : state.rows.length;
    state.missing = "";
    state.loadedOnce = true;

    /* শেষ পেজ ছাড়িয়ে গেলে এক পেজ পিছিয়ে আবার আনি */
    const lastPage = Math.max(1, Math.ceil(state.total / pageSize));
    if (state.page > lastPage) {
      state.page = lastPage;
      state.loading = false;
      return load();
    }

    /* nav badge — শুধু না-দেখা pending পেমেন্ট (ট্যাব খোলার আগেরগুলো বাদ) */
    const seenAt = paySeenAt();
    let fresh = state.rows.filter((r) => {
      if (r.status !== "pending") return false;
      const t = new Date(r.created_at || 0).getTime();
      return t && t > seenAt;
    }).length;
    try {
      const cnt = await db
        .from("cod_payments")
        .select("id", { count: "exact", head: true })
        .eq("status", "pending")
        .gt("created_at", new Date(seenAt || 0).toISOString());
      if (!cnt.error && cnt.count != null) fresh = cnt.count;
    } catch (e) { /* fallback above */ }
    setBadge(fresh);
  } catch (err) {
    state.rows = [];
    setBadge(0);
    if (isMissing(err)) {
      state.missing = err.message || SQL_HINT;
      console.warn("cod_payments unavailable:", state.missing);
    } else {
      console.warn("cod_payments load failed:", err.message);
      toast("পেমেন্ট লিস্ট লোড হয়নি: " + (err.message || "unknown"), "err");
    }
  } finally {
    state.loading = false;
    render();
  }
}


/* ------------------------- render ------------------------- */
function matches(row) {
  if (state.filter !== "all" && String(row.status || "") !== state.filter) return false;

  const [from, to] = rangeBounds();
  if (from !== -Infinity || to !== Infinity) {
    const t = new Date(row.created_at || 0).getTime();
    if (!t || t < from || t > to) return false;
  }

  const q = (state.search || state.globalQ || "").trim().toLowerCase();
  if (!q) return true;
  return [row.order_no, row.trx_id, row.sender_phone, row.method]
    .join(" ").toLowerCase().includes(q);
}


/* ------------------------- pager (২৫ / পেজ) ------------------------- */
function renderCodPager(pageCount) {
  const box = $("#codPager");
  if (!box) return;
  const total = state.total || 0;
  const pageSize = state.pageSize || 25;
  if (total <= pageSize) {
    box.innerHTML = total ? `<span class="pager-info">সব ${total} টি দেখানো হচ্ছে</span>` : "";
    return;
  }
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(state.page, pages);
  const from = (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);

  box.innerHTML =
    `<span class="pager-info">${from}–${to} / ${total} · পেজ ${page} / ${pages}</span>` +
    `<button class="btn ghost tiny" type="button" data-cod-page="prev"${page <= 1 ? " disabled" : ""}>‹ Prev</button>` +
    `<button class="btn ghost tiny" type="button" data-cod-page="next"${page >= pages ? " disabled" : ""}>Next ›</button>`;

  box.querySelectorAll("[data-cod-page]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.page = Math.max(1, page + (btn.dataset.codPage === "next" ? 1 : -1));
      load();
      $("#tab-payments")?.scrollIntoView({ block: "start", behavior: "smooth" });
    });
  });
}

function render() {
  showSetup(state.missing ? `${SQL_HINT} — cod_payments টেবিল পাওয়া যায়নি।` : "");

  const body = $("#codRows");
  if (!body) return;

  const rows = state.rows.filter(matches);
  const countEl = $("#codCount");
  if (countEl) countEl.textContent = String(state.total || rows.length);

  renderCodPager(rows.length);

  if (typeof syncDateUi === "function") syncDateUi();

  body.innerHTML = rows.map((p) => {
    const status = String(p.status || "pending");
    const canReview = status === "pending";
    const statusClass = status === "approved" ? "Delivered" : status === "rejected" ? "Cancelled" : "Pending";
    return `<tr>
      <td>
        <button class="link code" type="button" data-cod-order="${esc(p.order_no || "")}" title="Open order">${esc(p.order_no || "—")}</button>
        <span class="small">${p.reviewed_by ? "by " + esc(p.reviewed_by) : "awaiting review"}</span>
      </td>
      <td class="num">${money(p.amount)}</td>
      <td><span class="who">${esc(String(p.method || "").toUpperCase())}</span><span class="small">${esc(p.reviewed_at ? fmtDate(p.reviewed_at) : "")}</span></td>
      <td class="code">${esc(p.trx_id || "—")}</td>
      <td class="small">${esc(p.sender_phone || "—")}</td>
      <td><span class="status ${statusClass}">${esc(status)}</span>${p.note ? `<span class="small">${esc(p.note)}</span>` : ""}</td>
      <td class="small">${fmtDate(p.created_at)}</td>
      <td><div class="row-actions">
        ${canReview
          ? `<button class="btn gold tiny" type="button" data-cod-approve="${esc(p.id)}">Approve</button>
             <button class="btn ghost tiny" type="button" data-cod-reject="${esc(p.id)}">Reject</button>`
          : `<span class="muted-sm">reviewed</span>`}
      </div></td>
    </tr>`;
  }).join("");

  const empty = $("#codEmpty");
  if (empty) {
    empty.hidden = rows.length > 0 || !!state.missing;
    empty.textContent = rows.length ? "" :
      (state.rows.length ? "এই ফিল্টারে কিছু নেই।" : "কোনো COD পেমেন্ট এখনো আসেনি।");
  }

  bindRows();
}

/* Receiving numbers প্যানেল সরানো হয়েছে — নম্বর এখন
   Settings → Payments এ (Add / Edit / Delete সহ)। */

/* ------------------------- actions ------------------------- */
function bindRows() {
  $$("[data-cod-order]").forEach((btn) => btn.addEventListener("click", () => {
    const orderNo = btn.dataset.codOrder;
    if (!orderNo) return;
    document.dispatchEvent(new CustomEvent("admin:open-order", { detail: { orderNo } }));
  }));

  $$("[data-cod-approve]").forEach((btn) => btn.addEventListener("click", () => review(btn.dataset.codApprove, "approve")));
  $$("[data-cod-reject]").forEach((btn) => btn.addEventListener("click", () => review(btn.dataset.codReject, "reject")));
}

async function review(id, action) {
  const db = getDb();
  if (!db || !id) return;

  const promptText = action === "approve"
    ? "Approve note (optional) — সাধারণত TrxID verified:"
    : "Reject note (optional) — কারণ লিখুন:";
  const note = prompt(promptText, action === "approve" ? "TrxID verified" : "");
  if (note === null) return; /* cancelled */

  const btnHost = $(`[data-cod-${action === "approve" ? "approve" : "reject"}="${id}"]`);
  const all = $$(`[data-cod-approve="${id}"], [data-cod-reject="${id}"]`);
  all.forEach((b) => { b.disabled = true; });
  if (btnHost) btnHost.textContent = action === "approve" ? "Approving…" : "Rejecting…";

  try {
    const { data, error } = await db.rpc("cod_review", { p_id: id, p_action: action, p_note: String(note).trim() });
    if (error) throw error;

    if (!data || data.ok !== true) {
      const code = data && data.error ? String(data.error) : "REVIEW_FAILED";
      throw new Error(COD_ERRORS[code] || code);
    }

    toast(
      (action === "approve" ? "✔ Approved" : "✕ Rejected") +
      " · " + (data.order_no || "") +
      (data.payment_status ? " → " + data.payment_status : ""),
      action === "approve" ? "ok" : "err"
    );

    document.dispatchEvent(new CustomEvent("admin:order-payment", {
      detail: { orderNo: data.order_no, paymentStatus: data.payment_status }
    }));

    await load();
  } catch (err) {
    const hint = isMissing(err) ? ` — ${SQL_HINT}` : "";
    toast("Review failed: " + (err.message || "unknown") + hint, "err");
    all.forEach((b) => { b.disabled = false; });
    if (btnHost) btnHost.textContent = action === "approve" ? "Approve" : "Reject";
  }
}

/* ------------------------- bind ------------------------- */
function bind() {
  /* ---- গ্রুপ ১: status ---- */
  $$("[data-cod-status]").forEach((btn) => btn.addEventListener("click", () => {
    $$("[data-cod-status]").forEach((b) => b.classList.toggle("active", b === btn));
    state.filter = btn.dataset.codStatus;
    reload();
  }));

  /* ---- গ্রুপ ২: তারিখ ---- */
  $$("[data-cod-range]").forEach((btn) => btn.addEventListener("click", () => {
    $$("[data-cod-range]").forEach((b) => b.classList.toggle("active", b === btn));
    state.range = btn.dataset.codRange || "all";
    if (state.range !== "custom") { state.from = ""; state.to = ""; }
    syncDateUi();
    reload();
  }));

  const fromEl = $("#codFrom");
  const toEl = $("#codTo");

  function onDate() {
    state.from = fromEl ? fromEl.value : "";
    state.to = toEl ? toEl.value : "";
    if (state.from || state.to) {
      state.range = "custom";
      $$("[data-cod-range]").forEach((b) =>
        b.classList.toggle("active", b.dataset.codRange === "custom"));
    }
    syncDateUi();
    reload();
  }

  if (fromEl) fromEl.addEventListener("change", onDate);
  if (toEl) toEl.addEventListener("change", onDate);

  $("#codDateClear")?.addEventListener("click", () => {
    state.from = "";
    state.to = "";
    if (fromEl) fromEl.value = "";
    if (toEl) toEl.value = "";
    state.range = "all";
    $$("[data-cod-range]").forEach((b) =>
      b.classList.toggle("active", b.dataset.codRange === "all"));
    syncDateUi();
    reload();
  });

  $("#codReset")?.addEventListener("click", () => {
    state.filter = "pending";
    state.range = "all";
    state.from = "";
    state.to = "";
    state.search = "";
    const s = $("#codSearch");
    if (s) s.value = "";
    if (fromEl) fromEl.value = "";
    if (toEl) toEl.value = "";
    $$("[data-cod-status]").forEach((b) =>
      b.classList.toggle("active", b.dataset.codStatus === "pending"));
    $$("[data-cod-range]").forEach((b) =>
      b.classList.toggle("active", b.dataset.codRange === "all"));
    syncDateUi();
    reload();
  });

  let sTimer = null;
  $("#codSearch")?.addEventListener("input", (e) => {
    const v = e.target.value.toLowerCase().trim();
    clearTimeout(sTimer);
    sTimer = setTimeout(() => { state.search = v; reload(); }, 220);
  });

  /* header search fans out here too */
  document.addEventListener("admin:search", (e) => {
    state.globalQ = String((e.detail || {}).q || "");
    reload();
  });

  document.addEventListener("admin:tab", (e) => {
    if ((e.detail || {}).tab !== "payments") return;
    /* পেমেন্ট প্যানেল দেখা হয়ে গেল → ব্যাজ রিসেট */
    try { localStorage.setItem(PAY_SEEN_KEY, String(Date.now())); } catch (err) { /* ignore */ }
    setBadge(0);
    load();
  });


  document.addEventListener("admin:ready", (e) => {
    const d = e.detail || {};
    if (d.db) state.db = d.db;
    if (d.role === "staff") return; /* nav hidden for staff */
    load();
  });
}

/* Custom তারিখের সারি + Reset বাটন দেখানো/লুকানো */
function syncDateUi() {
  const foot = $("#codDateFoot");
  const text = $("#codRangeText");
  const reset = $("#codReset");
  const isCustom = state.range === "custom";

  if (foot) foot.hidden = !isCustom;
  if (reset) reset.hidden = !filtersActive();

  if (text) {
    if (!isCustom) {
      text.textContent = "";
    } else {
      const [from, to] = rangeBounds();
      const f = Number.isFinite(from) ? new Date(from).toLocaleDateString("en-GB") : "শুরু";
      const t = Number.isFinite(to) ? new Date(to).toLocaleDateString("en-GB") : "আজ";
      text.textContent = (Number.isFinite(from) || Number.isFinite(to))
        ? f + " — " + t
        : "সব তারিখ";
    }
  }
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", () => { bind(); syncDateUi(); });
} else {
  bind();
  syncDateUi();
}
