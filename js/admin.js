/* ============================================================
   ShopNoz Admin Dashboard — Supabase edition
   ------------------------------------------------------------
   • Supabase Auth (email + password) দিয়ে লগইন
   • admins টেবিলে (শুধু email) row না থাকলে স্পষ্ট error; profiles = কাস্টমার
   • orders / products লাইভ ডেটা, status update, product CRUD
   • stats: public.get_admin_stats() RPC (revenue summary)
   • admin.html এর সব DOM id/class অপরিবর্তিত
   ============================================================ */

import { supabase, isSupabaseConfigured, createAdminClient } from "./supabase-client.js";
import { SUPABASE_URL, SUPABASE_ANON_KEY } from "./config.js";

/* admins টেবিল-ভিত্তিক লগইন: সেশন টোকেন sessionStorage-এ থাকে */
const TOKEN_KEY = "shopnoz_admin_token";
let db = supabase;                 // লগইনের পর টোকেন-যুক্ত client
const getToken = () => { try { return sessionStorage.getItem(TOKEN_KEY) || ""; } catch (e) { return ""; } };
const setToken = (t) => { try { t ? sessionStorage.setItem(TOKEN_KEY, t) : sessionStorage.removeItem(TOKEN_KEY); } catch (e) {} };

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
    throw err;
  }
  return data;
}

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));

const state = {
  orders: [],
  products: [],
  categories: [],
  coupons: [],
  profiles: [],
  customers: [],
  crmOrders: [],
  reviews: [],
  settings: {},
  statusFilter: "all",
  ordersPage: 0,
  ordersTotal: null,
  ordersQuery: "",
  dateFrom: "",
  dateTo: "",
  dateRange: "all",
  chartOrders: [],
  search: "",
  customerSearch: "",
  customerPage: 1,
  customerPageSize: 25,
  customerFilter: "all",
  reviewFilter: "all",
  stats: null,
  editingId: null,
  pImages: [],   /* পণ্যের সব ছবি — প্রথমটা মেইন */
  editingCategoryId: null,
  editingCouponId: null,
  adminEmail: "",
  loading: false,
  error: "",
  panelErrors: {},
  /* ---- feature add-ons ---- */
  role: "owner",          // owner | manager | staff
  canManage: true,        // owner/manager → delete allowed
  orderExtras: true,      // orders.payment_status / delivery_zone / source exist
  productExtras: true,    // products.colors / video_url / fabric / size_guide / specs exist
  fitExtras: true,        // products.fit_note / stretch / measurements exist
  paymentAccounts: [],
  editingPayAccountId: null
};

/* ------------------------- helpers ------------------------- */
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const money = (n) => "৳" + Number(n || 0).toLocaleString("en-US");
const asDate = (v) => {
  if (!v) return null;
  if (v instanceof Date) return v;
  const d = new Date(v);
  return isNaN(d) ? null : d;
};
const fmtDate = (v) => {
  const d = asDate(v);
  return d ? d.toLocaleDateString("en-GB", { day: "2-digit", month: "short" }) + " · " + d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }) : "—";
};
const addressLine = (o) => {
  const addr = (o.customerAddress || "").trim();
  const city = (o.customerCity || "").trim();
  if (!addr) return city || "—";
  if (!city) return addr;
  return addr.toLowerCase().includes(city.toLowerCase()) ? addr : addr + ", " + city;
};
const itemCount = (o) => (Array.isArray(o.products) ? o.products.reduce((s, i) => s + (Number(i.qty) || 1), 0) : 0);

const STATUS_LABEL = {
  pending: "Pending",
  confirmed: "Confirmed",
  packed: "Packed",
  shipped: "Shipped",
  delivered: "Delivered",
  cancelled: "Cancelled"
};
const STATUS_DB = {
  Pending: "pending",
  Confirmed: "confirmed",
  Packed: "packed",
  Shipped: "shipped",
  Delivered: "delivered",
  Cancelled: "cancelled"
};
const labelOf = (status) => STATUS_LABEL[String(status || "").toLowerCase()] || (status ? String(status) : "Pending");

function slugify(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60) || "product-" + Date.now().toString().slice(-6);
}

/* ------------------------- boot ------------------------- */
document.addEventListener("DOMContentLoaded", () => {
  bindLogin();
  bindNav();
  bindFilters();
  bindTools();
  bindPanels();
  bindOrderModal();
  bindExtras();
  restoreSession();
});

/* ------------------------------------------------------------
   listeners shared with the feature modules
   ------------------------------------------------------------ */
function bindExtras() {
  document.addEventListener("admin:toast", (e) => {
    const d = e.detail || {};
    toast(d.text || d.message || "", d.kind || "");
  });

  /* a module (payments / audit) asks to open an order by its order_no */
  document.addEventListener("admin:open-order", async (e) => {
    const orderNo = String((e.detail || {}).orderNo || "").trim();
    if (!orderNo) return;
    let order = state.orders.find((o) => String(o.orderCode || "") === orderNo);
    if (!order && db) {
      try {
        const { data, error } = await db
          .from("orders")
          .select(state.orderExtras ? ORDER_EXTRA_SELECT : ORDER_BASE_SELECT)
          .eq("order_no", orderNo)
          .limit(1);
        if (error) throw error;
        if (data && data[0]) {
          order = mapOrderRow(data[0]);
          state.orders.unshift(order);
        }
      } catch (err) {
        console.warn("open-order lookup failed:", err.message);
      }
    }
    if (order) openOrderDetail(order);
    else toast("অর্ডার পাওয়া যায়নি: " + orderNo, "err");
  });

  /* role resolved → refresh the lists carrying delete buttons */
  document.addEventListener("admin:role", () => {
    renderProducts();
    renderCoupons();
    renderPaymentAccounts();
  });

  /* stock move insert updated products.stock server-side */
  document.addEventListener("admin:products-changed", async () => {
    await loadProductsSafe();
    renderAll();
  });

  /* ops module created a manual order → full order list refresh */
  document.addEventListener("admin:orders-changed", async () => {
    await loadLive();
    renderAll();
  });

  /* ops module duplicated/imported a product → reload, then open it in the form */
  document.addEventListener("admin:edit-product", async (e) => {
    const id = String((e.detail || {}).id || "");
    if (!id) return;
    await loadProductsSafe();
    const product = state.products.find((p) => String(p.id) === id);
    if (product) enterEditMode(product);
    else renderAll();
  });

  /* cod_review changed orders.payment_status */
  document.addEventListener("admin:order-payment", (e) => {
    const d = e.detail || {};
    const order = state.orders.find((o) => String(o.orderCode || "") === String(d.orderNo || ""));
    if (!order) return;
    if (d.paymentStatus) order.paymentStatus = d.paymentStatus;
    if (d.status) order.status = labelOf(d.status);
    renderOrders(); renderRecent();
  });
}

/* অর্ডার ডিটেইল ড্রয়ার বন্ধ করার হ্যান্ডলার */
function bindOrderModal() {
  const modal = $("#orderModal");
  if (!modal) return;
  $("#orderModalClose")?.addEventListener("click", closeOrderDetail);
  modal.addEventListener("click", (e) => { if (e.target === modal) closeOrderDetail(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeOrderDetail(); });
  $$("[data-close-order]").forEach((el) => el.addEventListener("click", closeOrderDetail));
}

/* ------------------------- login ------------------------- */
function bindLogin() {
  const loginBtn = $("#loginBtn");
  const msg = $("#loginMsg");
  const creds = $("#secLoginCreds");
  const step = $("#secMfaStep");
  const codeInput = $("#secMfaCode");
  const codeBtn = $("#secMfaBtn");

  /* পাসওয়ার্ড শুধু মেমরিতে — localStorage/sessionStorage/console-এ কখনো নয় */
  let pending = null; // { email, password } | null

  const digits = (el) => {
    el.value = String(el.value || "").replace(/\D/g, "").slice(0, 6);
  };

  function showStep(on) {
    if (!step) return;
    step.hidden = !on;
    if (creds) creds.hidden = on;
    loginBtn.hidden = on;
    if (on) setTimeout(() => codeInput && codeInput.focus(), 30);
  }

  function busy(btn, on, label) {
    if (!btn) return;
    btn.disabled = on;
    btn.textContent = on ? "যাচাই হচ্ছে…" : label;
  }

  /* 3-param admin_login (2FA). feat-2fa.sql না চললে 2-param-এ fallback,
     যাতে পুরনো ইনস্টলেও লগইন ভাঙে না। */
  async function callLogin(email, password, code) {
    const args = { p_email: email, p_password: password };
    if (code !== undefined) args.p_code = code;
    let res = await supabase.rpc("admin_login", args);
    if (res.error && code === null && /PGRST20[23]|Could not find the function/i.test(res.error.message || "")) {
      res = await supabase.rpc("admin_login", { p_email: email, p_password: password });
    }
    if (res.error) throw res.error;
    return res.data;
  }

  function finish(data, email) {
    pending = null;
    if (codeInput) codeInput.value = "";
    setToken(data.token);
    db = createAdminClient(data.token);
    state.adminEmail = data.email || email;
    msg.className = "msg ok";
    msg.textContent = "Signed in. Loading store data…";
    return enterApp(data.email || email);
  }

  function fail(text) {
    msg.className = "msg err";
    msg.textContent = text;
  }

  loginBtn.addEventListener("click", async () => {
    msg.className = "msg";
    msg.textContent = "Signing in…";
    busy(loginBtn, true, "Login");

    if (!isSupabaseConfigured) {
      fail("Supabase config missing — js/config.js এ URL আর anon key বসান।");
      busy(loginBtn, false, "Login");
      return;
    }

    const email = $("#email").value.trim();
    const password = $("#password").value;
    /* DOM থেকে পাসওয়ার্ড সাথে সাথে মুছে ফেলা হয় (শুধু `pending`-এ থাকে) */
    $("#password").value = "";

    try {
      const data = await callLogin(email, password, null);

      if (data && data.ok === true) {
        await finish(data, email);
        return;
      }

      const code = data && data.error;
      if (code === "mfa_required" || code === "invalid_code") {
        pending = { email, password };
        showStep(true);
        msg.className = "msg";
        msg.textContent = code === "invalid_code"
          ? "কোড মেলেনি — অ্যাপের নতুন ৬ সংখ্যার কোড দিন।"
          : "অ্যাপে দেখানো ৬ সংখ্যার কোডটি দিন।";
        return;
      }

      if (code === "locked") throw new Error("LOCKED");
      if (code === "invalid_credentials") throw new Error("Invalid credentials");
      throw new Error("Login failed");
    } catch (err) {
      fail(errorText(err, email));
    } finally {
      busy(loginBtn, false, "Login");
    }
  });

  function errorText(err, email) {
    const text = (err && err.message ? err.message : String(err || "Login failed"));
    if (/LOCKED/.test(text)) {
      return "অনেকবার ভুল পাসওয়ার্ড দেওয়া হয়েছে — ১৫ মিনিটের জন্য লগইন বন্ধ। পরে আবার চেষ্টা করুন।";
    }
    if (/invalid credentials/i.test(text)) {
      /* ⚠️ এখানে কখনো ইমেইল/পাসওয়ার্ড/রিসেট SQL দেখানো যাবে না —
         /admin.html পাবলিক, যে কেউ এই মেসেজ পড়তে পারে।
         রিসেটের নিয়ম শুধু মালিকের ডকুমেন্টে থাকবে। */
      return "ইমেইল বা পাসওয়ার্ড মেলেনি। আবার চেষ্টা করুন।";
    }
    if (/PGRST20[23]|does not exist|schema cache/i.test(text)) {
      return "admin_login ফাংশন পাওয়া যায়নি — SQL Editor-এ supabase/admin-table-login.sql রান করুন।";
    }
    return text;
  }

  async function submitCode() {
    if (!pending) {
      showStep(false);
      fail("সেশন নেই — আবার ইমেইল ও পাসওয়ার্ড দিয়ে লগইন করুন।");
      return;
    }
    digits(codeInput);
    const code = codeInput.value;
    if (!/^\d{6}$/.test(code)) {
      msg.className = "msg err";
      msg.textContent = "৬ সংখ্যার কোড দিন (শুধু ০-৯)।";
      codeInput.focus();
      return;
    }

    msg.className = "msg";
    msg.textContent = "কোড যাচাই হচ্ছে…";
    busy(codeBtn, true, "কোড দিন");
    if (loginBtn.hidden) loginBtn.disabled = true;

    try {
      const data = await callLogin(pending.email, pending.password, code);

      if (data && data.ok === true) {
        const email = data.email || pending.email;
        await finish(data, email);
        return;
      }

      const errCode = data && data.error;
      if (errCode === "invalid_code") {
        codeInput.value = "";
        msg.className = "msg err";
        msg.textContent = "কোড মেলেনি — আবার চেষ্টা করুন (১০ বার ভুল হলে সাময়িক লক হবে)।";
        codeInput.focus();
        return;
      }
      if (errCode === "mfa_required") {
        msg.className = "msg err";
        msg.textContent = "কোড দিন।";
        codeInput.focus();
        return;
      }
      if (errCode === "locked") throw new Error("LOCKED");
      if (errCode === "invalid_credentials") throw new Error("Invalid credentials");
      throw new Error("Login failed");
    } catch (err) {
      const text = (err && err.message) || "";
      pending = pending && !/LOCKED|invalid credentials/i.test(text) ? pending : null;
      if (!pending) showStep(false);
      fail(errorText(err, ""));
    } finally {
      busy(codeBtn, false, "কোড দিন");
      loginBtn.disabled = false;
    }
  }

  codeBtn.addEventListener("click", submitCode);
  codeInput.addEventListener("input", () => digits(codeInput));
  codeInput.addEventListener("paste", () => setTimeout(() => digits(codeInput), 0));
  codeInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); submitCode(); }
  });

  $("#password").addEventListener("keydown", (e) => { if (e.key === "Enter") loginBtn.click(); });

  $("#logoutBtn").addEventListener("click", async () => {
    try { await db.rpc("admin_logout"); } catch (e) {}
    setToken("");
    location.reload();
  });
}

async function restoreSession() {
  if (!isSupabaseConfigured) return;
  const token = getToken();
  if (!token) return;

  try {
    db = createAdminClient(token);
    const { data, error } = await db.rpc("admin_me");
    if (error) throw error;

    if (data && data.ok === true) {
      state.adminEmail = data.email || "";
      await enterApp(data.email || "admin");
    } else {
      setToken("");
      db = supabase;
    }
  } catch (e) {
    console.warn("session restore skipped:", e.message);
    setToken("");
    db = supabase;
  }
}

async function enterApp(email) {
  $("#loginBox").hidden = true;
  $("#app").hidden = false;
  $("#adminEmail").textContent = email;
  $("#dataMode").textContent = "Loading…";
  const banner = $("#errorBanner");
  if (banner) banner.hidden = true;

  state.loading = true;
  await resolveRole();
  renderAll();
  await loadLive();
  state.loading = false;
  renderAll();
  applyRoleUi();

  /* sub-modules (payments / banners / audit / inventory) get the same client */
  bus("admin:ready", { db, email: state.adminEmail, role: state.role, canManage: state.canManage });
}

/* ------------------------------------------------------------
   RBAC — current_admin_email + is_admin_role(['owner','manager'])
   Missing RPCs (SQL not applied yet) must never lock anyone out,
   so a failure is treated as owner/manager and logged once.
   ------------------------------------------------------------ */
let rbacWarningLogged = false;

async function resolveRole() {
  state.role = "owner";
  state.canManage = true;
  try {
    const { data: email, error: e0 } = await db.rpc("current_admin_email");
    if (e0) throw e0;
    if (email) state.adminEmail = email;

    const { data: canManage, error: e1 } = await db.rpc("is_admin_role", { p_roles: ["owner", "manager"] });
    if (e1) throw e1;

    if (canManage === true) {
      const { data: isOwner } = await db.rpc("is_admin_role", { p_roles: ["owner"] });
      state.role = isOwner === true ? "owner" : "manager";
      state.canManage = true;
    } else {
      state.role = "staff";
      state.canManage = false;
    }
  } catch (err) {
    /* feat-audit-rbac.sql না চললে কাউকে আটকে দেওয়া যাবে না */
    state.role = "owner";
    state.canManage = true;
    if (!rbacWarningLogged) {
      rbacWarningLogged = true;
      console.warn("RBAC helpers unavailable — treating session as owner:", err && err.message);
    }
  }
}

function applyRoleUi() {
  const chip = $("#roleChip");
  if (chip) {
    chip.hidden = false;
    chip.className = "role-chip" + (state.role === "staff" ? " staff" : state.role === "manager" ? " manager" : "");
    chip.textContent = state.role === "staff" ? "staff · read only" : state.role;
    chip.title = state.canManage
      ? "এই রোল delete / approve করতে পারবে"
      : "শুধু owner/manager পারবে";
  }

  /* staff → Payments + Audit hidden */
  ["payments", "audit"].forEach((tab) => {
    const btn = $(`.nav-item[data-tab="${tab}"]`);
    if (btn) btn.hidden = !state.canManage;
  });

  try { document.documentElement.dataset.adminRole = state.role; } catch (e) {}

  /* re-render lists that depend on the role (delete button state) */
  bus("admin:role", { role: state.role, canManage: state.canManage });
}

/* delete guard shared by products / coupons / banners */
const STAFF_LOCK_TIP = "শুধু owner/manager পারবে";
const guardDelete = () => state.canManage ? 'title="Delete"' : `disabled title="${STAFF_LOCK_TIP}"`;
const guardClass = () => state.canManage ? "" : " locked";

/* column lists — the extra ones (feat-cod-payments / feat-product-extras) are
   tried first and silently dropped when the SQL has not been applied yet */
const ORDERS_SEEN_KEY = "shopnoz_orders_seen_at";
const ORDER_BASE_SELECT = "id,order_no,user_id,customer_name,phone,email,address,city,area,note,status,subtotal,delivery_fee,discount,total,payment_method,created_at,updated_at,order_items(product_name,sku,size,qty,unit_price,line_total,image_url)";
const ORDER_EXTRA_SELECT = "id,order_no,user_id,customer_name,phone,email,address,city,area,note,status,subtotal,delivery_fee,discount,total,payment_method,payment_status,delivery_zone,source,created_at,updated_at,order_items(product_name,sku,size,qty,unit_price,line_total,image_url)";

const PRODUCT_BASE_SELECT = "id,sku,slug,name,category_id,category_label,price,old_price,image_url,gallery,description,badge,sizes,stock,featured,new_arrival,active,sort_order,created_at";
const PRODUCT_EXTRA_LEGACY_SELECT = PRODUCT_BASE_SELECT + ",colors,video_url,fabric,size_guide,specs";
const PRODUCT_EXTRA_SELECT = PRODUCT_EXTRA_LEGACY_SELECT + ",fit_note,stretch,measurements";
const FIT_KEYS = ["fit_note", "stretch", "measurements"];

/* missing column / table detection (PostgREST) */
const isMissingColumn = (err) => !!err && (
  err.code === "PGRST204" ||
  /column .* does not exist|could not find the '.*' column|schema cache/i.test(String(err.message || ""))
);

function mapOrderRow(o) {
  return {
    id: o.id,
    userId: o.user_id || null,
    orderCode: o.order_no,
    customerName: o.customer_name,
    customerPhone: o.phone,
    customerEmail: o.email,
    customerAddress: o.address,
    customerCity: o.city,
    customerArea: o.area,
    status: labelOf(o.status),
    subtotal: Number(o.subtotal) || 0,
    deliveryFee: Number(o.delivery_fee) || 0,
    discount: Number(o.discount) || 0,
    total: Number(o.total) || 0,
    paymentMethod: o.payment_method || "cod",
    paymentStatus: o.payment_status || "unpaid",
    deliveryZone: o.delivery_zone || "",
    source: o.source || "website",
    note: o.note || "",
    createdAt: o.created_at,
    updatedAt: o.updated_at,
    products: (o.order_items || []).map((i) => ({
      name: i.product_name,
      sku: i.sku,
      size: i.size,
      qty: i.qty,
      price: i.unit_price,
      lineTotal: i.line_total,
      image: i.image_url
    }))
  };
}

function mapProductRow(p) {
  return { ...p, category: p.category_label, image: p.image_url };
}

/* এক পাতায় কত অর্ডার — Supabase read কম রাখতে ছোট রাখা হয়েছে */
const ORDER_PAGE_SIZE = 20;

/* ব্যবহারকারীর লেখা সার্চকে PostgREST-এ নিরাপদে পাঠানোর জন্য */
function safeTerm(q) {
  return String(q || "")
    .replace(/[%,()*\\]/g, " ")
    .trim()
    .slice(0, 60);
}

function ordersQuery(page) {
  const size = ORDER_PAGE_SIZE;
  const from = Math.max(0, page) * size;

  let q = db
    .from("orders")
    .select(state.orderExtras ? ORDER_EXTRA_SELECT : ORDER_BASE_SELECT, { count: "exact" })
    .order("created_at", { ascending: false })
    .range(from, from + size - 1);

  if (state.statusFilter !== "all") q = q.ilike("status", state.statusFilter);

  /* তারিখের সীমা — server-side ফিল্টার (লোকাল দিন → UTC ইনস্ট্যান্ট) */
  const fromISO = dayStartISO(state.dateFrom);
  const toISO = dayEndISO(state.dateTo);
  if (fromISO) q = q.gte("created_at", fromISO);
  if (toISO) q = q.lte("created_at", toISO);

  const term = safeTerm(state.ordersQuery);
  if (term) {
    q = q.or(
      "order_no.ilike.%{t}%,customer_name.ilike.%{t}%,phone.ilike.%{t}%,email.ilike.%{t}%".replace(/{t}/g, term)
    );
  }

  return q;
}

async function fetchOrdersPage(page) {
  let res = await ordersQuery(page);

  if (res.error && state.orderExtras && isMissingColumn(res.error)) {
    state.orderExtras = false;
    res = await ordersQuery(page);
  }
  return res;
}

/* ড্যাশবোর্ড চার্ট — শুধু ৭ দিনের total/created_at, order_items ছাড়া */
async function fetchChartOrders() {
  const cut = new Date(Date.now() - 7 * 86400000).toISOString();
  const { data, error } = await db
    .from("orders")
    .select("total,created_at")
    .gte("created_at", cut)
    .limit(1000);
  if (error) return [];
  return Array.isArray(data) ? data : [];
}

async function fetchProducts() {
  let res = await db
    .from("products")
    .select(state.productExtras ? PRODUCT_EXTRA_SELECT : PRODUCT_BASE_SELECT)
    .order("sort_order", { ascending: true })
    .order("created_at", { ascending: false })
    .limit(300);

  if (res.error && state.productExtras && isMissingColumn(res.error)) {
    /* fit_note/stretch/measurements absent? retry with the older extra set */
    if (state.fitExtras) {
      res = await db
        .from("products")
        .select(PRODUCT_EXTRA_LEGACY_SELECT)
        .order("sort_order", { ascending: true })
        .order("created_at", { ascending: false })
        .limit(300);
      if (!res.error) {
        state.fitExtras = false;
        return res;
      }
    }
    state.productExtras = false;
    res = await db
      .from("products")
      .select(PRODUCT_BASE_SELECT)
      .order("sort_order", { ascending: true })
      .order("created_at", { ascending: false })
      .limit(300);
  }
  return res;
}

/* CRM-এর জন্য সব অর্ডারের হালকা তালিকা — paginated */
async function loadCrmOrders() {
  const PAGE = 1000;
  const MAX = 5000;
  const rows = [];
  try {
    for (let from = 0; from < MAX; from += PAGE) {
      const { data, error } = await db
        .from("orders")
        .select("id,order_no,customer_name,phone,email,total,created_at,user_id,status")
        .order("created_at", { ascending: false })
        .range(from, from + PAGE - 1);
      if (error) throw error;
      const batch = data || [];
      rows.push(...batch);
      if (batch.length < PAGE) break;
    }
    state.crmOrders = rows.map(mapOrderRow);
  } catch (err) {
    /* ব্যর্থ হলে আগের (প্রথম পেজ) অর্ডার দিয়েই চলবে */
    state.crmOrders = state.orders;
    console.warn("[ShopNoz] crm orders fallback:", err && err.message);
  }
}

async function loadLive() {
  const ordersRes = await fetchOrdersPage(0);
  const productsRes = await fetchProducts();

  const statsRes = await db.rpc("get_admin_stats");
  state.chartOrders = await fetchChartOrders();

  /* নতুন প্যানেলগুলোর ডেটা আলাদাভাবে লোড হয় — একটা টেবিল না থাকলেও বাকিটা চলে */
  await loadPanels();

  if (ordersRes.error || productsRes.error) {
    const message = (ordersRes.error || productsRes.error).message || "Unknown error";
    console.warn("read failed:", message);
    state.orders = [];
    state.products = [];
    state.stats = null;
    state.error = message;
    $("#dataMode").textContent = "Load failed";
    const banner = $("#errorBanner");
    if (banner) {
      banner.hidden = false;
      banner.textContent =
        "ডেটা লোড করা যায়নি (" + message + ")। SQL Editor-এ supabase/admin-grants.sql রান করুন (permission denied ঠিক করে), তারপর Refresh চাপুন।";
    }
    return;
  }

  state.error = "";
  $("#dataMode").textContent = "Live data";
  { const banner = $("#errorBanner"); if (banner) banner.hidden = true; }

  state.orders = (ordersRes.data || []).map(mapOrderRow);

  /* কাস্টমারের হিসাব সব অর্ডার থেকে — প্রথম ২০টা থেকে নয় */
  await loadCrmOrders();

  state.ordersPage = 0;
  state.ordersTotal = Number.isFinite(Number(ordersRes.count)) ? Number(ordersRes.count) : state.orders.length;
  state.products = (productsRes.data || []).map(mapProductRow);

  state.stats = statsRes.error || !statsRes.data ? null : statsRes.data;

  /* profiles + orders মিলিয়ে per-customer aggregate */
  rebuildCustomers();
}

/* ------------------------- navigation ------------------------- */
const TAB_META = {
  dashboard: ["Dashboard", "Store overview and performance"],
  orders: ["Orders", "Every order, status and delivery detail"],
  couriers: ["Couriers", "নিজের কুরিয়ার তালিকা — নাম, ফোন ও ট্র্যাকিং লিংক"],
  products: ["Products", "Add, review and remove catalogue items"],
  stock: ["Stock", "স্টক লেভেল ও লো-স্টক অ্যালার্ট — দ্রুত বাড়ান বা কমান"],
  categories: ["Categories", "Collection structure and product counts"],
  coupons: ["Coupons", "Discount codes, usage limits and validation"],
  customers: ["Customers", "সব কাস্টমার — রেজিস্টার্ড ও গেস্ট, অর্ডারের হিসাব সহ"],
  carts: ["Carts", "যে কার্টে অর্ডার হয়নি — কাস্টমারের তথ্য দেখে ফোন বা WhatsApp করুন"],
  analytics: ["Analytics", "Revenue trend, AOV, repeat rate, top products"],
  reviews: ["Reviews", "Moderate customer ratings before they go live"],
  payments: ["Payments", "COD advance payments — approve or reject bKash / Nagad TrxIDs"],
  banners: ["Banners", "Homepage banner slots, schedule and ordering"],
  seo: ["SEO", "Search snippet, Open Graph image and robots settings"],
  pages: ["Pages", "Static pages — copy, slug and meta description"],
  errors: ["Client errors", "Client-side errors captured from the storefront (latest 200)"],
  settings: ["Settings", "Store, delivery, notice, social and payment accounts"]
};

function bindNav() {
  $$(".nav-item").forEach((btn) => btn.addEventListener("click", () => showTab(btn.dataset.tab)));
  $$("[data-goto]").forEach((btn) => btn.addEventListener("click", () => showTab(btn.dataset.goto)));
}

function showTab(tab) {
  if (tab === "orders") {
    /* অর্ডার লিস্ট দেখা হয়ে গেল → নতুন-অর্ডার ব্যাজ রিসেট */
    try { localStorage.setItem(ORDERS_SEEN_KEY, String(Date.now())); } catch (e) { /* ignore */ }
    const badge = $("#navOrderCount");
    if (badge) { badge.textContent = "0"; badge.hidden = true; }
  }
  $$(".nav-item").forEach((b) => b.classList.toggle("active", b.dataset.tab === tab));
  $$(".tab-panel").forEach((p) => (p.hidden = p.id !== `tab-${tab}`));

  /* টপবারের সার্চ / নতুন অর্ডার / Export CSV শুধু Orders ট্যাবে */
  document.body.dataset.tab = tab;
  const [title, sub] = TAB_META[tab] || TAB_META.dashboard;
  /* ট্যাব বদলালে কনটেন্ট একদম উপরে থেকে শুরু */
  const mainEl = document.querySelector(".main");
  if (mainEl) mainEl.scrollTop = 0;

  $("#pageTitle").textContent = title;
  $("#pageSub").textContent = sub;
  /* feature modules (admin-cod / banners / audit / inventory) lazy-load on open */
  document.dispatchEvent(new CustomEvent("admin:tab", { detail: { tab } }));
}

/* ============================================================
   Cross-module bus — the sub-modules never touch admin.js internals.
   admin:ready  {db, email, role, canManage}   → cached by each module
   admin:tab    {tab}                          → lazy load / render
   admin:search {q}                            → header search fan-out
   admin:toast  {text, kind}                   → shared toast
   admin:open-order {orderNo}                  → order drawer
   admin:products-changed                      → stock moves hit products.stock
   admin:order-payment {orderNo, paymentStatus}
   ============================================================ */
function bus(name, detail) {
  document.dispatchEvent(new CustomEvent(name, { detail: detail || {} }));
}

function toast(text, kind) {
  let host = $("#adminToast");
  if (!host) {
    host = document.createElement("div");
    host.id = "adminToast";
    host.className = "admin-toast";
    document.body.appendChild(host);
  }
  const el = document.createElement("div");
  el.className = "toast" + (kind ? " " + kind : "");
  el.textContent = String(text || "");
  host.appendChild(el);
  setTimeout(() => el.remove(), 4200);
}

/* ------------------------- filters & tools ------------------------- */
function bindFilters() {
  /* শুধু order status chip গুলো — reviews filter আলাদা */
  const orderChips = $$(".chip-btn[data-status]");
  orderChips.forEach((btn) => {
    btn.addEventListener("click", async () => {
      orderChips.forEach((b) => b.classList.toggle("active", b === btn));
      state.statusFilter = btn.dataset.status;
      state.ordersPage = 0;
      await loadOrdersPage(0);
      renderKpis();
    });
  });
}

function bindTools() {
  let searchTimer = null;
  $("#globalSearch").addEventListener("input", (e) => {
    state.search = e.target.value.toLowerCase().trim();
    state.ordersQuery = e.target.value.trim();
    renderProducts(); renderRecent();
    /* header search keeps working on every tab (payments / banners / audit) */
    bus("admin:search", { q: state.search });

    /* অর্ডার টেবিল — সার্ভারে সার্চ, ৩০০ms থেমে গেলে */
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      if ($("#tab-orders") && !$("#tab-orders").hidden) loadOrdersPage(0);
    }, 300);
  });

  $("#refreshBtn")?.addEventListener("click", async () => {
    const btn = $("#refreshBtn");
    btn.textContent = "Refreshing…"; btn.disabled = true;
    state.ordersPage = 0;
    await loadLive();
    renderAll();
    btn.textContent = "Refresh"; btn.disabled = false;
  });

  /* শুরুতেই "সব" অবস্থায় */
  applyDateRange(state.dateRange || "all");

  /* তারিখের চিপ */
  $("#dateChips")?.addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-range]");
    if (!btn) return;
    applyDateRange(btn.dataset.range);
    state.ordersPage = 0;
    await loadOrdersPage(0);
    renderKpis();
  });

  /* নিজের তারিখ */
  ["#dateFrom", "#dateTo"].forEach((sel) => {
    $(sel)?.addEventListener("change", async () => {
      state.dateFrom = $("#dateFrom")?.value || "";
      state.dateTo = $("#dateTo")?.value || "";
      state.dateRange = "custom";
      $$("#dateChips [data-range]").forEach((b) => b.classList.remove("active"));
      state.ordersPage = 0;
      await loadOrdersPage(0);
      renderKpis();
    });
  });

  $("#ordFilterReset")?.addEventListener("click", async () => {
    state.statusFilter = "all";
    $$("#statusChips [data-status]").forEach((b) => b.classList.toggle("active", b.dataset.status === "all"));
    applyDateRange("all");
    state.ordersQuery = "";
    state.search = "";
    const gs = $("#globalSearch");
    if (gs) gs.value = "";
    state.ordersPage = 0;
    await loadOrdersPage(0);
  });

  $("#dateClear")?.addEventListener("click", async () => {
    applyDateRange("all");
    state.ordersPage = 0;
    await loadOrdersPage(0);
    renderKpis();
  });

  $("#ordersPrev")?.addEventListener("click", () => {
    if (state.ordersPage > 0) loadOrdersPage(state.ordersPage - 1);
  });
  $("#ordersNext")?.addEventListener("click", () => {
    const size = ORDER_PAGE_SIZE;
    const total = Number.isFinite(state.ordersTotal) ? state.ordersTotal : 0;
    if ((state.ordersPage + 1) * size < total) loadOrdersPage(state.ordersPage + 1);
  });

  $("#exportBtn").addEventListener("click", exportCsv);

  /* লোড ব্যর্থ হলে আবার চেষ্টা */
  $("#retryBtn")?.addEventListener("click", async () => {
    const btn = $("#retryBtn");
    btn.disabled = true; btn.textContent = "Retrying…";
    await loadLive();
    renderAll();
    btn.disabled = false; btn.textContent = "Retry";
  });

  /* ------------------------------------------------------------
   পণ্যের একাধিক ছবি
   ------------------------------------------------------------
   state.pImages[0] → image_url (মেইন, কার্ডে দেখা যায়)
   state.pImages[1..] → gallery (প্রোডাক্ট পেজের থাম্বনেইল)
   ------------------------------------------------------------ */
function pImgUnique(list) {
  const out = [];
  const seen = new Set();
  list.forEach((u) => {
    const v = String(u || "").trim();
    if (!v || seen.has(v)) return;
    seen.add(v);
    out.push(v);
  });
  return out;
}

/* ============================================================
   কালার এডিটর — অ্যাডমিনে প্রোডাক্ট আপডেটের সময় প্রিসেট/কাস্টম রঙ বেছে নেওয়া
   (ভ্যালু আগের মতোই #pcolors hidden input-এ থাকে, তাই সেভ লজিক অপরিবর্তিত)
   ============================================================ */
const COLOR_PRESETS = [
  ["Black", "#141414"], ["Ivory", "#f4efe4"], ["Beige", "#d8c6ab"],
  ["Maroon", "#7b1f2b"], ["Burgundy", "#5c1a2e"], ["Red", "#c62828"],
  ["Pink", "#e88ea6"], ["Rose", "#c8748a"], ["Peach", "#f0b58c"],
  ["Gold", "#c9a227"], ["Mustard", "#c9a227"], ["Emerald", "#0f7a44"],
  ["Green", "#2e7d32"], ["Sea Foam", "#96c7b4"], ["Teal", "#0f6f74"],
  ["Navy", "#1b2a4a"], ["Blue", "#2b6cb0"], ["Sky Blue", "#8fc9e8"],
  ["Purple", "#5b3b8c"], ["Lavender", "#b9a7d6"], ["Grey", "#8a8f98"],
  ["White", "#ffffff"], ["Brown", "#6b4a2f"], ["Silver", "#c8ccd4"]
];

let pColorsSelected = [];

function colorValues() {
  return pColorsSelected.slice();
}

function colorPersist() {
  const input = $("#pcolors");
  if (input) input.value = pColorsSelected.join(", ");
}

function colorRender() {
  const sel = document.getElementById("colorSelected");
  const presets = document.getElementById("colorPresets");
  if (sel) {
    sel.innerHTML = pColorsSelected.length
      ? pColorsSelected.map((c, i) => {
          const hx = swatchHex(c);
          return `<span class="color-chip">` +
            `<label class="cc-swatch" style="background:${esc(hx)}" title="রঙের কোড বদলাতে ক্লিক করুন">` +
              `<input type="color" value="${esc(hx)}" data-color-hex-name="${esc(c)}" aria-label="${esc(c)} — রঙের কোড">` +
            `</label>` +
            `<span class="cc-name">${esc(c)}</span>` +
            `<code class="cc-hex">${esc(String(hx).toUpperCase())}</code>` +
            `<button type="button" data-color-remove="${i}" aria-label="Remove">&times;</button></span>`;
        }).join("")
      : '<span class="color-empty">এখনো কোনো রঙ যোগ করা হয়নি</span>';
    sel.querySelectorAll("[data-color-remove]").forEach((btn) => {
      btn.addEventListener("click", () => {
        pColorsSelected.splice(Number(btn.dataset.colorRemove), 1);
        colorPersist();
        colorRender();
      });
    });
  }
  if (presets) {
    presets.querySelectorAll("[data-color-preset]").forEach((btn) => {
      const name = btn.dataset.colorPreset;
      const on = pColorsSelected.some((c) => c.toLowerCase() === name.toLowerCase());
      btn.classList.toggle("is-on", on);
    });
  }
}

/* ------------------------------------------------------------
   নাম → রঙের হেক্স
   ১) হুবহু মিল  ২) বাংলা নাম  ৩) অংশ মিল (sky blue → blue)
   ৪) বানান ভুল হলেও কাছাকাছি মিল ("read" → Red)
   ৫) কিছুই না মিললে নাম থেকে নির্দিষ্ট একটি রঙ (সব কাস্টম একই রঙ হবে না)
   ------------------------------------------------------------ */
function colorLevenshtein(a, b) {
  const m = a.length, n = b.length;
  if (!m) return n;
  if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, i) => i);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[n];
}

const COLOR_BN = {
  "লাল": "red", "নীল": "blue", "আকাশি": "sky blue", "সবুজ": "green",
  "কালো": "black", "সাদা": "white", "গোলাপি": "pink", "সোনালি": "gold",
  "সোনালী": "gold", "বেগুনি": "purple", "কমলা": "orange", "হলুদ": "yellow",
  "ধূসর": "grey", "বাদামি": "brown", "মেরুন": "maroon", "জলপাই": "olive",
  "মুক্তা": "ivory", "রুপালি": "silver", "ক্রিম": "cream"
};

function hashCode(str) {
  let h = 0;
  for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) | 0;
  return Math.abs(h);
}

/* নাম থেকে নির্দিষ্ট (তবে স্পষ্ট) রঙ — একই নাম = একই রঙ */
function fallbackColorHex(name) {
  const h = hashCode(String(name || "colour").toLowerCase()) % 360;
  return `hsl(${h} 48% 52%)`;
}

function swatchHex(name) {
  const raw = String(name || "").trim();
  const key = raw.toLowerCase().replace(/\s+/g, " ");
  if (!key) return "#b9a7d6";

  /* অ্যাডমিনে দেওয়া নির্দিষ্ট রঙের কোড (specs.color_hex) থাকলে সেটাই আসল */
  try {
    const mod = window.ShopNozColorHex;
    if (mod) {
      const own = (mod.get && mod.get(raw)) || "";
      if (own) return own;
      if (!mod.get && mod.hex) return mod.hex(raw);
    }
  } catch (err) { /* ignore */ }

  /* প্রিসেটে হুবহু */
  const exact = COLOR_PRESETS.find((p) => p[0].toLowerCase() === key);
  if (exact) return exact[1];

  /* বাংলা নাম */
  const bnKey = Object.keys(COLOR_BN).find((bn) => key.indexOf(bn) !== -1);
  const fromBn = bnKey ? COLOR_BN[bnKey] : "";
  const bnPreset = fromBn ? COLOR_PRESETS.find((p) => p[0].toLowerCase() === fromBn) : null;
  if (bnPreset) return bnPreset[1];

  /* অংশ মিল — লম্বা নাম আগে (sky blue → Sky Blue, নাহলে blue) */
  const sorted = [...COLOR_PRESETS].sort((a, b) => b[0].length - a[0].length);
  for (const [label, hex] of sorted) {
    const l = label.toLowerCase();
    if (key.includes(l) || l.includes(key)) return hex;
  }

  /* বানান ভুল: "read" → red, "marrone" → maroon */
  const tokens = key.split(/[\s/,-]+/).filter(Boolean);
  let best = null;
  for (const [label, hex] of COLOR_PRESETS) {
    const l = label.toLowerCase();
    for (const t of tokens) {
      if (t.length < 3) continue;
      const d = colorLevenshtein(t, l);
      const limit = l.length <= 4 ? 1 : 2;
      if (d <= limit && (!best || d < best.d)) best = { d, hex };
    }
  }
  if (best) return best.hex;

  /* কিছুই মিলল না — নামভিত্তিক ইউনিক রঙ */
  return fallbackColorHex(raw);
}

function colorSet(list) {
  const seen = Object.create(null);
  pColorsSelected = (Array.isArray(list) ? list : String(list || "").split(","))
    .map((c) => String(c || "").trim())
    .filter((c) => {
      if (!c) return false;
      const k = c.toLowerCase();
      if (seen[k]) return false;
      seen[k] = true;
      return true;
    });
  colorPersist();
  colorRender();
}

function colorAdd(name) {
  const value = String(name || "").trim();
  if (!value) return;
  pColorsSelected.push(value);
  colorSet(pColorsSelected);
}

function colorInit() {
  const presets = document.getElementById("colorPresets");
  if (presets && !presets.dataset.ready) {
    presets.innerHTML = COLOR_PRESETS.map((p) =>
      `<button type="button" class="color-preset" data-color-preset="${esc(p[0])}" title="${esc(p[0])}"><i style="background:${p[1]}"></i><span>${esc(p[0])}</span></button>`
    ).join("");
    presets.dataset.ready = "1";
    presets.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-color-preset]");
      if (!btn) return;
      const name = btn.dataset.colorPreset;
      const at = pColorsSelected.findIndex((c) => c.toLowerCase() === name.toLowerCase());
      if (at === -1) pColorsSelected.push(name);
      else pColorsSelected.splice(at, 1);
      colorPersist();
      colorRender();
    });
  }
  const addBtn = document.getElementById("colorAddBtn");
  const customInput = document.getElementById("colorCustomInput");
  if (addBtn && !addBtn.dataset.ready) {
    addBtn.dataset.ready = "1";
    addBtn.addEventListener("click", () => {
      colorAdd(customInput ? customInput.value : "");
      if (customInput) customInput.value = "";
    });
    if (customInput) {
      customInput.addEventListener("keydown", (e) => {
        if (e.key !== "Enter") return;
        e.preventDefault();
        colorAdd(customInput.value);
        customInput.value = "";
      });
    }
  }
  colorRender();
}

colorInit();

function renderPGallery() {
  const box = $("#pGallery") || document.querySelector(".ops-gallery");
  if (!box) return;
  if (!box.id) box.id = "pGallery";

  /* সেফটি: state খালি হলেও URL ইনপুটে ছবি থাকলে সেটাই দেখাও
     (কোনো কারণে state রিসেট হলেও ব্যবহারকারী ছবি দেখতে পাবেন) */
  if (!state.pImages.length) {
    const urlFromInput = String(($("#pimg") || {}).value || "").trim();
    if (urlFromInput) state.pImages = [urlFromInput];
  }

  /* কতগুলো ছবি আছে সেটা হেডারে দেখাই */
  const countEl = $("#pImgCount");
  if (countEl) countEl.textContent = state.pImages.length ? `${state.pImages.length} টি ছবি` : "";

  if (!state.pImages.length) {
    box.innerHTML = '<p class="ops-empty">এখনো কোনো ছবি নেই — নিচের বাটন দিয়ে আপলোড করুন বা URL দিন</p>';
    return;
  }

  box.innerHTML = state.pImages.map((url, i) => `
    <figure class="ops-gi${i === 0 ? " is-main" : ""}" data-gi="${i}">
      <img src="${esc(url)}" alt="" loading="lazy" onerror="this.style.opacity=.25">
      ${i === 0 ? '<figcaption>মেইন</figcaption>' : ""}
      <div class="ops-gi-tools">
        ${i === 0 ? "" : `<button type="button" class="ops-gt" data-gi-main="${i}" title="মেইন ছবি করুন" aria-label="Make main">★</button>`}
        <button type="button" class="ops-gt" data-gi-replace="${i}" title="ছবি বদলান" aria-label="Replace">↻</button>
        <button type="button" class="ops-gx" data-gi-remove="${i}" title="ছবি সরান" aria-label="Remove">&times;</button>
      </div>
    </figure>`).join("");

  box.querySelectorAll("[data-gi-remove]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const i = Number(btn.dataset.giRemove);
      state.pImages.splice(i, 1);
      renderPGallery();
    });
  });

  /* ★ মেইন ছবি — তালিকার প্রথমে নিয়ে আসে */
  box.querySelectorAll("[data-gi-main]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const i = Number(btn.dataset.giMain);
      if (!state.pImages[i] || i === 0) return;
      const picked = state.pImages.splice(i, 1)[0];
      state.pImages.unshift(picked);
      renderPGallery();
    });
  });

  /* ↻ ছবি রিপ্লেস — URL থাকলেও সরাসরি নতুন ছবি আপলোড করে বসানো যায় */
  box.querySelectorAll("[data-gi-replace]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const i = Number(btn.dataset.giReplace);
      const picker = document.createElement("input");
      picker.type = "file";
      picker.accept = "image/jpeg,image/png,image/webp";
      picker.addEventListener("change", async () => {
        const file = picker.files && picker.files[0];
        if (!file) return;
        if (typeof window.ShopNozUploadImageUrl !== "function") {
          const m = $("#pimgMsg");
          if (m) { m.className = "ops-hint err"; m.textContent = "আপলোড মডিউল পাওয়া যায়নি — পেজ রিফ্রেশ করুন।"; }
          return;
        }
        btn.disabled = true;
        btn.textContent = "…";
        document.documentElement.setAttribute("data-img-uploading", "1");
        const url = await window.ShopNozUploadImageUrl(file);
        document.documentElement.removeAttribute("data-img-uploading");
        btn.disabled = false;
        btn.textContent = "↻";
        if (url) {
          state.pImages[i] = url;
          renderPGallery();
          const m = $("#pimgMsg");
          if (m) { m.className = "ops-hint ok"; m.textContent = "✓ ছবি বদলানো হয়েছে — সেভ করতে ভুলবেন না।"; }
        }
      });
      picker.click();
    });
  });
}

/* renderPGallery স্কোপ-নিরপেক্ষভাবে কল করার জন্য রেজিস্ট্রি */
try { window.__snRenderGallery = renderPGallery; } catch (e) { /* ignore */ }

function setPImages(list) {
  const seen = Object.create(null);
  state.pImages = (Array.isArray(list) ? list : [])
    .map((u) => String(u == null ? "" : u).trim())
    .filter((u) => {
      if (!u || seen[u]) return false;
      seen[u] = true;
      return true;
    });
  try {
    if (typeof renderPGallery === "function") renderPGallery();
    else if (window.__snRenderGallery) window.__snRenderGallery();
  } catch (err) {
    console.warn("[ShopNoz] gallery render failed:", err && err.message);
  }
}

window.ShopNozAddProductImage = (url) => addPImage(url);
window.ShopNozSetImages = (list) => setPImages(list);
window.ShopNozRenderGallery = () => renderPGallery();

function addPImage(url) {
  const v = String(url || "").trim();
  if (!v) return false;
  if (state.pImages.includes(v)) return false;
  state.pImages.push(v);
  renderPGallery();
  return true;
}

/* ＋ URL বাটন — হাতে লেখা লিংকও তালিকায় যোগ */
document.addEventListener("click", (e) => {
  const btn = e.target.closest("#pimgAddUrl");
  if (!btn) return;
  e.preventDefault();
  const input = $("#pimg");
  const v = input ? input.value.trim() : "";
  if (!v) { if (input) input.focus(); return; }
  if (!addPImage(v)) {
    const m = $("#pimgMsg");
    if (m) { m.className = "ops-hint err"; m.textContent = "এই ছবিটা আগেই তালিকায় আছে।"; }
    return;
  }
  if (input) input.value = "";
  const m = $("#pimgMsg");
  if (m) { m.className = "ops-hint ok"; m.textContent = "✓ URL যোগ হয়েছে।"; }
});

$("#productForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const name = $("#pname").value.trim();
    const price = Number($("#pprice").value) || 0;
    if (!name) return;

    /* ছবি আপলোড শেষ হওয়ার আগে সেভ নয় — নাহলে URL না বসিয়েই সেভ হয়ে যায় */
    if (document.documentElement.getAttribute("data-img-uploading") === "1") {
      const m0 = $("#productMsg");
      if (m0) { m0.className = "msg err"; m0.textContent = "ছবি আপলোড হচ্ছে — শেষ হওয়া পর্যন্ত অপেক্ষা করুন।"; }
      return;
    }

    /* category <select>: value = categories.id, label = category_label */
    const catSel = $("#pcat");
    const categoryId = catSel && catSel.value ? catSel.value : null;
    const catOption = catSel && catSel.selectedIndex >= 0 ? catSel.options[catSel.selectedIndex] : null;
    const categoryLabel = catOption && catSel.value ? catOption.textContent.trim() : "";

    const sizesRaw = $("#psizes").value.trim();
    const sizes = sizesRaw ? sizesRaw.split(",").map((s) => s.trim()).filter(Boolean) : ["M", "L", "XL"];
    const oldPriceRaw = $("#pold").value.trim();
    const stockRaw = $("#pstock").value.trim();
    const sortRaw = $("#psort").value.trim();

    const skuRaw = $("#psku") ? $("#psku").value.trim() : "";
    const editingRow = state.editingId ? state.products.find((p) => p.id === state.editingId) : null;
    /* কোড খালি হলে পুরনো কোডই থাকে; নতুন প্রোডাক্টে অটো কোড বসে */
    const finalSku = skuRaw || (editingRow && editingRow.sku) || ("SN-" + String(Date.now()).slice(-4));
    const item = {
      name,
      sku: finalSku,
      price,
      category_id: categoryId,
      category_label: categoryLabel || "Premium Collection",
      image_url: state.pImages[0] || $("#pimg").value.trim() || "assets/img/shopnoz-logo.png",
      gallery: state.pImages.slice(1),
      description: $("#pdesc").value.trim(),
      old_price: oldPriceRaw === "" ? null : Number(oldPriceRaw) || 0,
      stock: stockRaw === "" ? 0 : Math.max(0, Math.round(Number(stockRaw) || 0)),
      badge: $("#pbadge").value.trim() || null,
      sizes,
      sort_order: sortRaw === "" ? 0 : Math.round(Number(sortRaw) || 0),
      active: $("#pactive").checked,
      featured: $("#pfeatured").checked,
      new_arrival: $("#pnew").checked
    };

    /* ফর্মের URL ঘরে কিছু লেখা থাকলে সেটাও তালিকায় নিই */
    const typedUrl = $("#pimg") ? $("#pimg").value.trim() : "";
    if (typedUrl && !state.pImages.includes(typedUrl)) {
      item.image_url = item.image_url || typedUrl;
    }

    /* feat-product-extras.sql columns — dropped silently if the column is absent */
    const specObj = specsFromText($("#pspecs") ? $("#pspecs").value : "");
    /* Delivery time + COD — Quick Details-এর pill গুলো এখান থেকেই আসে */
    const deliveryVal = ($("#pdelivery") ? $("#pdelivery").value.trim() : "");
    const codVal = ($("#pcod") ? $("#pcod").value : "") === "no" ? "No" : "Yes";
    Object.keys(specObj).forEach((k) => {
      const key = k.toLowerCase();
      if (["delivery", "delivery time", "cod", "cash on delivery"].includes(key)) delete specObj[k];
    });
    if (deliveryVal) specObj["Delivery Time"] = deliveryVal;
    specObj["COD"] = codVal;

    /* প্রতি রঙের বর্ণনা — specs.color_notes এ (স্কিমা বদল ছাড়াই) */
    Object.keys(specObj).forEach((k) => {
      if (k.toLowerCase() === "color_notes") delete specObj[k];
    });
    let notesSource = {};
    try {
      notesSource = (window.ShopNozColorNotes && window.ShopNozColorNotes.get && window.ShopNozColorNotes.get()) || {};
    } catch (err) {
      notesSource = {};
      console.warn("color notes read failed:", err && err.message);
    }
    const colorNotesObj = {};
    Object.keys(notesSource || {}).forEach((k) => {
      const key = String(k || "").trim();
      const val = String(notesSource[k] == null ? "" : notesSource[k]).trim();
      if (key && val) colorNotesObj[key] = val;
    });
    if (Object.keys(colorNotesObj).length) specObj.color_notes = colorNotesObj;

    /* প্রতি রঙের কোড — specs.color_hex (যাতে swatch হুবহু ওই শেডই দেখায়) */
    Object.keys(specObj).forEach((k) => {
      if (k.toLowerCase() === "color_hex") delete specObj[k];
    });
    let hexSource = {};
    try {
      hexSource = (window.ShopNozColorHex && window.ShopNozColorHex.all && window.ShopNozColorHex.all()) || {};
    } catch (err) {
      hexSource = {};
      console.warn("color hex read failed:", err && err.message);
    }
    const colorHexObj = {};
    const chosenColors = csvToArray($("#pcolors") ? $("#pcolors").value : "");
    Object.keys(hexSource || {}).forEach((k) => {
      const key = String(k || "").trim();
      const val = String(hexSource[k] == null ? "" : hexSource[k]).trim();
      if (!key || !val) return;
      if (chosenColors.length && !chosenColors.some((c) => c.toLowerCase() === key.toLowerCase())) return;
      colorHexObj[key] = val;
    });
    if (Object.keys(colorHexObj).length) specObj.color_hex = colorHexObj;

    const extras = {
      colors: csvToArray($("#pcolors") ? $("#pcolors").value : ""),
      video_url: ($("#pvideo") ? $("#pvideo").value.trim() : "") || null,
      fabric: ($("#pfabric") ? $("#pfabric").value.trim() : "") || null,
      size_guide: ($("#psizeguide") ? $("#psizeguide").value.trim() : "") || null,
      specs: specObj,
      fit_note: ($("#pfit") ? $("#pfit").value.trim() : "") || null,
      stretch: ($("#pstretch") && $("#pstretch").value ? $("#pstretch").value : null),
      measurements: measurementsFromText($("#pmeasure") ? $("#pmeasure").value : "")
    };

    const msg = $("#productMsg");
    try {
      if (state.editingId) {
        const res = await persistProduct(item, extras, state.editingId);
        if (res.error) throw res.error;
        const idx = state.products.findIndex((p) => p.id === state.editingId);
        const patch = res.dropped ? item : { ...item, ...extras };
        if (idx >= 0) state.products[idx] = { ...state.products[idx], ...patch, category: item.category_label, image: item.image_url };
        msg.className = "msg ok";
        msg.textContent = res.dropped
          ? "Product updated (extra fields skipped — supabase/feat-product-extras.sql রান করুন)."
          : res.fitDropped
            ? "Product updated (fit fields skipped — supabase/feat-loyalty-crm.sql রান করুন)."
            : "Product updated in Supabase.";
        await saveVariantsSafe(state.editingId);
        exitEditMode();
      } else {
        const newId = "SN-" + Date.now().toString().slice(-8);
        const res = await persistProduct({ ...item, sku: newId, slug: slugify(name) }, extras, null);
        if (res.error) throw res.error;
        const row = res.data || { ...item, ...(res.dropped ? {} : extras), sku: newId, slug: slugify(name) };
        state.products.unshift(mapProductRow(row));
        msg.className = "msg ok";
        msg.textContent = res.dropped
          ? "Product saved (extra fields skipped — supabase/feat-product-extras.sql রান করুন)."
          : res.fitDropped
            ? "Product saved (fit fields skipped — supabase/feat-loyalty-crm.sql রান করুন)."
            : "Product saved to Supabase.";
        await saveVariantsSafe((res.data && res.data.id) || null);
      }
      e.target.reset();
      try { window.ShopNozAdminContent?.clearVariants?.(); } catch (e) { /* ignore */ }
      renderAll();
    } catch (err) {
      msg.className = "msg err"; msg.textContent = "Save failed: " + err.message;
    }
  });
}

/* variants live in admin-content.js — a failure there never blocks the product save */
async function saveVariantsSafe(productId) {
  const bridge = window.ShopNozAdminContent;
  if (!bridge || !productId || typeof bridge.saveVariants !== "function") return;
  try {
    await bridge.saveVariants(productId);
  } catch (err) {
    console.warn("variants save failed:", err && err.message);
  }
}

/* insert/update with the extra columns; on PGRST204 retry without them */
async function persistProduct(core, extras, editingId) {
  const useExtras = state.productExtras;
  const withFit = useExtras && state.fitExtras;
  const body = useExtras ? { ...core, ...extras } : { ...core };

  const write = (payload) => editingId
    ? db.from("products").update(payload).eq("id", editingId)
    : db.from("products").insert(payload).select("*").single();

  let res = await write(body);

  /* fit columns missing → retry without them, keep the older extras */
  if (res.error && withFit && isMissingColumn(res.error)) {
    const trimmed = { ...body };
    FIT_KEYS.forEach((k) => delete trimmed[k]);
    const retry = await write(trimmed);
    state.fitExtras = false;
    if (!retry.error) return { ...retry, dropped: false, fitDropped: true };
    res = retry;
  }

  if (res.error && useExtras && isMissingColumn(res.error)) {
    state.productExtras = false;
    state.fitExtras = false;
    res = editingId
      ? await db.from("products").update({ ...core }).eq("id", editingId)
      : await db.from("products").insert({ ...core }).select("*").single();
    return { ...res, dropped: true };
  }
  return { ...res, dropped: false };
}

const csvToArray = (text) => String(text || "").split(",").map((s) => s.trim()).filter(Boolean);

function specsFromText(text) {
  const out = {};
  String(text || "").split("\n").forEach((line) => {
    const i = line.indexOf(":");
    if (i < 1) return;
    const key = line.slice(0, i).trim();
    const val = line.slice(i + 1).trim();
    if (key) out[key] = val;
  });
  return out;
}

function specsToText(specs) {
  if (!specs || typeof specs !== "object" || Array.isArray(specs)) return "";
  return Object.entries(specs).map(([k, v]) => `${k}: ${v}`).join("\n");
}

/* fit_note / stretch / measurements — feat-loyalty-crm.sql */
function measurementsFromText(text) {
  const out = specsFromText(text);
  return Object.keys(out).length ? out : null;
}

/* একটাও ফিল্ড না পেলেও বাকি ফিল্ডগুলো যেন ভরে — নাহলে
   একটা এলিমেন্ট মিস হলে পুরো এডিট ফর্ম খালি থেকে যেত */
function snSet(id, value) {
  const el = $(id);
  if (!el) return false;
  el.value = value == null ? "" : value;
  return true;
}

/* প্রোডাক্টের নাম থেকে রঙের সাজেশন (ডেটাবেসে colors খালি থাকলে) */
const ADMIN_COLOR_WORDS = [
  "seafoam", "sea foam", "black", "white", "ivory", "cream", "beige", "nude",
  "maroon", "burgundy", "wine", "crimson", "red", "rose", "pink", "blush",
  "peach", "orange", "mustard", "gold", "golden", "yellow", "emerald", "green",
  "olive", "mint", "teal", "turquoise", "navy", "blue", "azure", "sky",
  "purple", "violet", "lavender", "lilac", "mauve", "grey", "gray", "silver",
  "brown", "caramel", "tan", "champagne", "copper", "rust"
];

function suggestColors(name, description) {
  const hay = `${name || ""} ${description || ""}`.toLowerCase();
  const found = [];
  ADMIN_COLOR_WORDS.forEach((w) => {
    const safe = w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (!new RegExp(`\\b${safe}\\b`, "i").test(hay)) return;
    const label = w.replace(/\b[a-z]/g, (c) => c.toUpperCase());
    if (found.some((f) => f.toLowerCase().indexOf(w) !== -1)) return;
    if (found.indexOf(label) === -1) found.push(label);
  });
  return found.slice(0, 3);
}

async function enterEditMode(input) {
  /* তালিকার row-তে সব কলাম নাও থাকতে পারে (gallery/specs ইত্যাদি) —
     তাই edit করার আগে প্রোডাক্টটা পুরোটা Supabase থেকে টেনে নিই। */
  let product = input || {};
  if (product.id) {
    try {
      const { data, error } = await db.from("products").select("*").eq("id", product.id).limit(1);
      if (!error && data && data[0]) {
        product = Object.assign({}, product, data[0]);
        /* select('*') সফল মানে কলামগুলো আছে — extras সেভও আবার চালু */
        state.productExtras = true;
        state.fitExtras = true;
      }
    } catch (err) {
      console.warn("full product fetch failed:", err && err.message ? err.message : err);
    }
  }
  state.editingId = product.id;

  /* আগে ট্যাব/প্যানেল সেট করি — পরে showTab ডাকলে ফর্ম রিসেট হয়ে
     sizes/colors/ছবি মুছে যেত (এটাই ছিল আসল বাগ) */
  showTab("products");

  snSet("#pname", product.name || "");
  snSet("#psku", product.sku || "");
  snSet("#pprice", Number(product.price) || 0);
  snSet("#pold", product.old_price != null ? Number(product.old_price) : "");
  snSet("#pstock", product.stock != null ? Number(product.stock) : "");
  snSet("#pbadge", product.badge || "");
  snSet("#pimg", product.image_url || product.image || "");

  /* মেইন ছবি + গ্যালারি একসাথে */
  const gal = Array.isArray(product.gallery) ? product.gallery : [];
  setPImages([product.image_url || product.image || "", ...gal].filter(Boolean));
  snSet("#pdesc", product.description || "");
  const sizeList = Array.isArray(product.sizes)
    ? product.sizes.filter(Boolean)
    : String(product.sizes || "").split(",").map((x) => x.trim()).filter(Boolean);
  snSet("#psizes", sizeList.join(", "));
  snSet("#psort", product.sort_order != null ? Number(product.sort_order) : "");

  /* extra columns (absent when feat-product-extras.sql is not applied) */
  /* colors খালি হলে নাম/বর্ণনা থেকে সাজেশন — তবেই এডিটে রঙ দেখা যায় */
  let productColors = csvToArray(product.colors);
  if (!productColors.length) productColors = suggestColors(product.name, product.description);
  colorSet(productColors);

  snSet("#pvideo", product.video_url || "");
  snSet("#pfabric", product.fabric || "");
  snSet("#psizeguide", product.size_guide || "");
  /* Delivery time / COD আলাদা ফিল্ডে থাকে → specs টেক্সটএরা থেকে বাদ
     color_notes ও বাদ — ওটা এডিটরের নিজের (নাহলে ডুপ্লিকেট হয়ে যেত) */
  let specsRaw = product.specs;
  if (typeof specsRaw === "string") {
    try { specsRaw = JSON.parse(specsRaw); } catch (err) { specsRaw = {}; }
  }
  const specsObj = (specsRaw && typeof specsRaw === "object" && !Array.isArray(specsRaw)) ? specsRaw : {};
  const specLookup = (keys) => {
    for (const k of Object.keys(specsObj)) {
      if (keys.indexOf(k.toLowerCase()) !== -1) return specsObj[k];
    }
    return "";
  };
  const specsText = Object.keys(specsObj)
    .filter((k) => ["delivery", "delivery time", "delivery within", "cod", "cash on delivery", "color_notes", "color_hex"].indexOf(k.toLowerCase()) === -1)
    .map((k) => `${k}: ${specsObj[k]}`)
    .join("\n");
  if ($("#pspecs")) $("#pspecs").value = specsText;

  /* রঙের বর্ণনা এডিটরে বসাও (admin-product-edit.js) */
  try {
    if (window.ShopNozColorNotes && window.ShopNozColorNotes.load) {
      window.ShopNozColorNotes.load(productColors, specsObj);
    }
  } catch (err) { console.warn("color notes load failed:", err && err.message); }
  if ($("#pdelivery")) $("#pdelivery").value = specLookup(["delivery time", "delivery", "delivery within"]) || "";
  if ($("#pcod")) $("#pcod").value = /^(no|false|0|not available|unavailable)$/i.test(String(specLookup(["cod", "cash on delivery"]) || "")) ? "no" : "yes";
  if ($("#pfit")) $("#pfit").value = product.fit_note || "";
  if ($("#pstretch")) $("#pstretch").value = product.stretch || "";
  if ($("#pmeasure")) $("#pmeasure").value = specsToText(product.measurements);

  /* category select: পছন্দের id থাকলে সেটাই, নাহলে label দিয়ে মিলিয়ে নাও */
  const catSel = $("#pcat");
  if (catSel) {
    const wanted = product.category_id || "";
    const byLabel = state.categories.find((c) => (c.name || "") === (product.category_label || product.category || ""));
    catSel.value = wanted || (byLabel ? byLabel.id : "");
    if (catSel.value === "" && catSel.options.length) catSel.selectedIndex = 0;
  }

  $("#pactive").checked = product.active !== false;
  $("#pfeatured").checked = product.featured === true;
  $("#pnew").checked = product.new_arrival === true;

  /* variants editor (admin-content.js) — optional bridge, never blocks the form */
  try { window.ShopNozAdminContent?.loadVariants?.(product); } catch (err) { console.warn("variants load failed:", err.message); }

  const btn = $("#addProduct");
  if (btn) btn.textContent = "Update product";
  const title = $("#productFormTitle");
  if (title) title.textContent = "Edit product";
  const msg = $("#productMsg");
  console.info("[ShopNoz edit]", {
    id: product.id,
    sizes: product.sizes || [],
    colors: productColors,
    gallery: Array.isArray(product.gallery) ? product.gallery.length : 0
  });

  if (msg) {
    /* কী কী ডেটা এসেছে সেটা চোখেই দেখা যাবে (ডায়াগনস্টিক) */
    const galCount = Array.isArray(product.gallery) ? product.gallery.length : 0;
    const photoCount = (galCount + (product.image_url || product.image ? 1 : 0));
    msg.className = "msg ok";
    msg.textContent = `Editing: ${product.name || ""} · Sizes: ${sizeList.length} · Colors: ${productColors.length} · Photos: ${photoCount}`;
  }

  /* সব ডেটা বসার পর গ্যালারি একবার ফাইনাল রেন্ডার */
  renderPGallery();
  colorRender();

  /* কোনো দেরিতে চলা রিসেট/রি-রেন্ডার যেন মান মুছে না ফেলে —
     এক ফ্রেম পর এবং ৩০০ms পর আরেকবার নিশ্চিত করি */
  const reapply = () => {
    if (state.editingId !== product.id) return;
    const cur = $("#psizes");
    if (cur && !cur.value && sizeList.length) cur.value = sizeList.join(", ");
    if (!state.pImages.length && (product.image_url || product.image)) {
      setPImages([product.image_url || product.image, ...(Array.isArray(product.gallery) ? product.gallery : [])].filter(Boolean));
    }
    if (!pColorsSelected.length && productColors.length) colorSet(productColors);
  };
  setTimeout(reapply, 0);
  setTimeout(reapply, 300);
}

function exitEditMode() {
  state.editingId = null;
  setPImages([]);
  if ($("#psku")) $("#psku").value = "";
  colorSet([]);
  if ($("#pdelivery")) $("#pdelivery").value = "";
  if ($("#pcod")) $("#pcod").value = "yes";
  const btn = $("#addProduct");
  if (btn) btn.textContent = "Add product";
  const title = $("#productFormTitle");
  if (title) title.textContent = "Add product";
}

/* ------------------------- render ------------------------- */
function renderAll() {
  renderKpis(); renderChart(); renderDonut(); renderRecent(); renderOrders(); renderPager(); renderProducts();
  renderProductCategoryOptions();
  renderCategories(); renderCoupons(); renderCustomers(); renderReviews();
}

const liveOrders = () => state.orders;

function renderKpis() {
  const orders = liveOrders();
  const revenue = orders.reduce((s, o) => s + (Number(o.total) || 0), 0);
  const pending = orders.filter((o) => (o.status || "Pending") === "Pending").length;
  const active = state.products.filter((p) => p.active !== false).length;
  const stats = state.stats || {};

  const totalOrders = Number.isFinite(Number(stats.total_orders)) ? Number(stats.total_orders) : orders.length;
  const revenue30 = Number.isFinite(Number(stats.revenue_30d)) ? Number(stats.revenue_30d) : null;

  $("#kpiOrders").textContent = totalOrders.toLocaleString("en-US");
  /* রেভিনিউ কার্ড: সার্ভারের ৩০ দিনের যোগফল থাকলে সেটাই, নাহলে লোড করা পাতার যোগফল */
  $("#kpiRevenue").textContent = money(revenue30 != null ? revenue30 : revenue);
  $("#kpiPending").textContent = Number.isFinite(Number(stats.pending_orders)) ? stats.pending_orders : pending;
  $("#kpiProducts").textContent = Number.isFinite(Number(stats.product_count)) ? stats.product_count : state.products.length;
  $("#kpiActive").textContent = active + " active";
  $("#kpiAvg").textContent = "avg " + money(orders.length ? Math.round(revenue / orders.length) : 0) + " / order";
  /* Orders ব্যাজ = "না-দেখা" নতুন অর্ডার।
     Orders ট্যাব খুললেই seen হয়ে যায় আর ব্যাজ ০/লুকিয়ে যায় —
     আগে pending কাউন্ট দেখাত, তাই দেখার পরেও সংখ্যাটা থেকে যেত। */
  const seenAt = Number(localStorage.getItem(ORDERS_SEEN_KEY) || 0);
  const freshCount = orders.filter((o) => {
    const t = asDate(o.createdAt);
    return t && t.getTime() > seenAt;
  }).length;
  const navOrders = $("#navOrderCount");
  if (navOrders) {
    navOrders.textContent = String(freshCount);
    navOrders.hidden = freshCount === 0;
  }

  const sub = $("#kpiOrdersSub");
  if (sub) {
    sub.textContent = revenue30 != null
      ? money(revenue30) + " · last 30 days"
      : (orders.length ? "last 30 days" : "no orders yet");
  }

  /* ---- new control-panel KPIs ---- */
  const pendingCount = Number.isFinite(Number(stats.pending_orders)) ? Number(stats.pending_orders) : pending;
  const lowStock = state.products.filter((p) => p.stock != null && Number(p.stock) <= LOW_STOCK_LIMIT);
  const activeCoupons = state.coupons.filter((c) => c.active !== false).length;
  const customerCount = state.customers.length;

  const setText = (sel, text) => { const el = $(sel); if (el) el.textContent = text; };
  setText("#kpiCustomers", customerCount.toLocaleString("en-US"));
  setText("#kpiCustomersSub", state.panelErrors.profiles ? "profiles unavailable" : "registered profiles");
  setText("#kpiPending2", String(pendingCount));
  setText("#kpiLowStock", String(lowStock.length));
  setText("#kpiLowStockSub", lowStock.length ? lowStock.length + " at stock ≤ " + LOW_STOCK_LIMIT : "stock healthy");
  setText("#kpiCoupons", String(activeCoupons));
  setText("#kpiCouponsSub", state.panelErrors.coupons ? "table missing" : activeCoupons + " live codes");
}

function renderChart() {
  const wrap = $("#barChart");
  const days = [];
  const today = new Date();
  for (let i = 6; i >= 0; i--) {
    const d = new Date(today); d.setDate(today.getDate() - i); d.setHours(0, 0, 0, 0);
    days.push({ date: d, total: 0 });
  }
  const chartRows = (state.chartOrders && state.chartOrders.length)
    ? state.chartOrders
    : liveOrders().map((o) => ({ total: o.total, created_at: o.createdAt }));

  chartRows.forEach((o) => {
    const d = asDate(o.created_at || o.createdAt);
    if (!d) return;
    const key = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    const slot = days.find((x) => x.date.getTime() === key);
    if (slot) slot.total += Number(o.total) || 0;
  });

  const max = Math.max(...days.map((d) => d.total), 1);
  wrap.innerHTML = days.map((d) => {
    const h = Math.round((d.total / max) * 100);
    const label = d.date.toLocaleDateString("en-GB", { weekday: "short" });
    return `<div class="bar-col ${d.total ? "" : "empty"}">
      <span class="bar-val">${d.total ? money(d.total) : ""}</span>
      <div class="bar-track"><div class="bar" style="height:${Math.max(h, 3)}%"></div></div>
      <span class="bar-label">${label}</span>
    </div>`;
  }).join("");
}

const STATUS_COLORS = {
  Pending: "#f0b656",
  Confirmed: "#5896ff",
  Packed: "#6fb8ff",
  Shipped: "#9678ff",
  Delivered: "#4fd1a5",
  Cancelled: "#f2726c"
};

function renderDonut() {
  const counts = {};
  liveOrders().forEach((o) => {
    const s = o.status || "Pending";
    counts[s] = (counts[s] || 0) + 1;
  });
  const total = liveOrders().length;
  const entries = Object.entries(counts);

  let angle = 0;
  const stops = entries.map(([s, c]) => {
    const start = angle;
    angle += (c / total) * 360;
    return `${STATUS_COLORS[s] || "#8d7a76"} ${start}deg ${angle}deg`;
  });
  $("#donut").style.background = total ? `conic-gradient(${stops.join(",")})` : "conic-gradient(rgba(255,255,255,.08) 0 100%)";
  $("#donutTotal").innerHTML = `${total}<small>orders</small>`;

  $("#donutLegend").innerHTML = entries.length
    ? entries.map(([s, c]) => `<li><i class="sw" style="background:${STATUS_COLORS[s] || "#8d7a76"}"></i>${esc(s)}<b>${c}</b></li>`).join("")
    : `<li>No orders yet</li>`;
}

function matchesSearch(o) {
  if (!state.search) return true;
  const hay = [o.orderCode, o.customerName, o.customerPhone, o.customerEmail, o.customerCity, o.customerAddress]
    .join(" ").toLowerCase();
  return hay.includes(state.search);
}

const PAY_LABEL = {
  unpaid: "Unpaid",
  verification_pending: "Verify",
  advance_paid: "Advance paid",
  advance_rejected: "Advance rejected",
  paid: "Paid",
  refunded: "Refunded",
  failed: "Failed"
};
const payStatusOf = (o) => String(o.paymentStatus || "unpaid").toLowerCase();

function paymentBadge(o) {
  const ps = payStatusOf(o);
  return `<span class="pay-badge ${esc(ps)}">${esc(PAY_LABEL[ps] || ps)}</span>`;
}

function paymentCell(o) {
  const src = String(o.source || "website").toLowerCase();
  const srcClass = src === "whatsapp" ? "wa" : src === "website" ? "web" : "";
  return `${paymentBadge(o)}
    <div class="meta-chips">
      <span class="micro-chip ${srcClass}">${esc(src)}</span>
      ${o.deliveryZone ? `<span class="micro-chip zone">${esc(o.deliveryZone)}</span>` : ""}
    </div>`;
}

function currentLabelOf(order) {
  const map = { pending: "Pending", confirmed: "Confirmed", packed: "Packed", shipped: "Shipped", delivered: "Delivered", cancelled: "Cancelled" };
  return map[String(order.status || "pending").toLowerCase()] || "Pending";
}

function payLabel(o) {
  const ps = payStatusOf(o);
  const map = {
    unpaid: "Unpaid",
    verification_pending: "Verification pending",
    advance_paid: "Advance paid",
    advance_rejected: "Advance rejected",
    paid: "Paid",
    refunded: "Refunded"
  };
  return map[ps] || "Unpaid";
}

function payStatusSelect(o) {
  const cur = (o.paymentStatus || "unpaid").toLowerCase();
  const opts = [
    ["unpaid", "Unpaid"],
    ["verification_pending", "Verification pending"],
    ["advance_paid", "Advance paid"],
    ["advance_rejected", "Advance rejected"],
    ["refunded", "Refunded"]
  ];
  return `<select class="status-select" id="payStatusSelect" data-order="${esc(o.id || o.orderCode)}" title="Payment status">
    ${opts.map(([v, l]) => `<option value="${v}"${v === cur ? " selected" : ""}>${l}</option>`).join("")}
  </select>`;
}

function statusSelect(o) {
  const current = o.status || "Pending";
  const options = ["Pending", "Confirmed", "Packed", "Shipped", "Delivered", "Cancelled"];

  /* COD-এ অগ্রিম ডেলিভারি চার্জ যাচাই না হলে কনফার্ম/শিপ করা যাবে না */
  const ps = typeof payStatusOf === "function" ? payStatusOf(o) : "unpaid";
  const isCod = String(o.paymentMethod || "cod").toLowerCase() === "cod";
  const unpaid = ["unpaid", "verification_pending", "advance_rejected"].includes(ps);
  const locked = isCod && unpaid;

  return `<select class="status-select" data-order="${esc(o.id || o.orderCode)}"
      title="${locked ? "পেমেন্ট যাচাই হয়নি — Payments ট্যাব থেকে Approve করুন" : ""}">
    ${options
      .map((s) => {
        const block = locked && ["Confirmed", "Packed", "Shipped", "Delivered"].includes(s);
        return `<option${s === current ? " selected" : ""}${block ? ' disabled data-blocked="1"' : ""}>${s}</option>`;
      })
      .join("")}
  </select>`;
}

function bindPaymentStatus() {
  const sel = $("#payStatusSelect");
  if (!sel || sel.dataset.bound) return;
  sel.dataset.bound = "1";
  sel.addEventListener("change", async () => {
    const orderNo = sel.dataset.order;
    const order = liveOrders().find((o) => (o.id || o.orderCode) === orderNo);
    if (!order || !order.id) return;
    const { error } = await db
      .from("orders")
      .update({ payment_status: sel.value, updated_at: new Date().toISOString() })
      .eq("id", order.id);
    if (error) {
      alert("পেমেন্ট স্ট্যাটাস বদলানো যায়নি: " + error.message);
      return;
    }
    if (typeof toast === "function") toast("পেমেন্ট স্ট্যাটাস আপডেট হয়েছে", "ok");
    order.paymentStatus = sel.value;
  });
}

function bindStatusSelects() {
  $$(".status-select").forEach((sel) => {
    sel.addEventListener("change", async () => {
      const key = sel.dataset.order;
      const order = state.orders.find((o) => String(o.id || o.orderCode) === key);
      if (!order) return;
      order.status = sel.value;
      if (order.id) {
        try {
          const { error } = await db
            .from("orders")
            .update({ status: STATUS_DB[sel.value] || String(sel.value).toLowerCase(), updated_at: new Date().toISOString() })
            .eq("id", order.id);
          if (error) throw error;
          if (sel.querySelector('option[data-blocked="1"]') && sel.selectedOptions[0]?.dataset.blocked) {
            throw new Error("PAYMENT_NOT_VERIFIED");
          }
        } catch (err) {
          console.warn("status update failed", err.message);
          if (/PAYMENT_NOT_VERIFIED/i.test(String(err.message))) {
            if (typeof toast === "function") toast("পেমেন্ট যাচাই হয়নি — Payments ট্যাব থেকে Approve করুন", "err");
            else alert("পেমেন্ট যাচাই হয়নি — Payments ট্যাব থেকে Approve করুন");
            sel.value = currentLabelOf(order);
          }
        }
      }
      renderAll();
    });
  });
}

function renderRecent() {
  const rows = liveOrders().filter(matchesSearch).slice(0, 6);
  $("#recentOrders").innerHTML = rows.length
    ? rows.map((o) => `<tr>
        <td class="code">${esc(o.orderCode || o.id || "—")}</td>
        <td><span class="who">${esc(o.customerName || "Guest")}</span><span class="small">${esc(o.customerCity || "")}</span></td>
        <td>${esc(o.customerPhone || "—")}</td>
        <td>${itemCount(o)}</td>
        <td class="num">${money(o.total)}</td>
        <td><span class="status ${esc(o.status || "Pending")}">${esc(o.status || "Pending")}</span></td>
        <td class="small">${fmtDate(o.createdAt)}</td>
      </tr>`).join("")
    : `<tr><td colspan="7" class="small">No orders yet.</td></tr>`;
}

/* ------------------------------------------------------------
   তারিখের ফিল্টার — চিপ বা নিজের তারিখ
   ------------------------------------------------------------ */
function ymd(d) {
  const x = new Date(d);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
}

/* ------------------------------------------------------------
   "আজ" মানে অ্যাডমিনের নিজের টাইমজোনের আজ (ঢাকা UTC+6)।
   orders.created_at ডাটাবেসে UTC-তে থাকে, তাই দিনের সীমা
   লোকাল টাইম থেকে UTC ইনস্ট্যান্টে বদলে পাঠাতে হয়।
   আগে `${date}T00:00:00` (টাইমজোন ছাড়া) পাঠানো হতো — সার্ভার
   সেটাকে UTC ধরে নিত, ফলে ঢাকার ভোররাতের অর্ডার বাদ পড়ে
   "Today" ফিল্টার খালি দেখাত।
   ------------------------------------------------------------ */
function dayStartISO(dateStr) {
  const [y, m, d] = String(dateStr || "").split("-").map(Number);
  if (!y || !m || !d) return "";
  return new Date(y, m - 1, d, 0, 0, 0, 0).toISOString();
}

function dayEndISO(dateStr) {
  const [y, m, d] = String(dateStr || "").split("-").map(Number);
  if (!y || !m || !d) return "";
  return new Date(y, m - 1, d, 23, 59, 59, 999).toISOString();
}

function applyDateRange(kind) {
  const today = new Date();
  let from = "";
  let to = "";

  if (kind === "today") {
    from = to = ymd(today);
  } else if (kind === "7" || kind === "30") {
    const days = Number(kind);
    const start = new Date(today);
    start.setDate(start.getDate() - (days - 1));
    from = ymd(start);
    to = ymd(today);
  } else if (kind === "month") {
    const start = new Date(today.getFullYear(), today.getMonth(), 1);
    from = ymd(start);
    to = ymd(today);
  }

  state.dateRange = kind;
  state.dateFrom = from;
  state.dateTo = to;

  const f = $("#dateFrom");
  const t = $("#dateTo");
  if (f) f.value = from;
  if (t) t.value = to;

  $$("#dateChips [data-range]").forEach((b) => b.classList.toggle("active", b.dataset.range === kind));
}

async function loadOrdersPage(page) {
  const target = Math.max(0, page);
  const pager = $("#ordersPager");
  if (pager) pager.classList.add("is-loading");

  state.ordersQuery = (state.ordersQuery || "").trim();
  const res = await fetchOrdersPage(target);

  if (res.error) {
    console.warn("orders page failed:", res.error.message);
    toast("অর্ডার লোড হয়নি: " + (res.error.message || "unknown"), "err");
    if (pager) pager.classList.remove("is-loading");
    return;
  }

  state.orders = (res.data || []).map(mapOrderRow);
  state.ordersPage = target;
  state.ordersTotal = Number.isFinite(Number(res.count)) ? Number(res.count) : state.orders.length;

  renderOrders();
  renderPager();
  if (pager) pager.classList.remove("is-loading");
}

function renderPager() {
  const pager = $("#ordersPager");
  const info = $("#ordersPageInfo");
  const prev = $("#ordersPrev");
  const next = $("#ordersNext");
  if (!pager) return;

  const size = ORDER_PAGE_SIZE;
  const total = Number.isFinite(state.ordersTotal) ? state.ordersTotal : state.orders.length;
  const page = state.ordersPage || 0;
  const pages = Math.max(1, Math.ceil(total / size));

  pager.hidden = false;

  const from = total === 0 ? 0 : page * size + 1;
  const to = Math.min(total, page * size + state.orders.length);

  if (info) {
    info.textContent = total === 0
      ? "No orders"
      : `${from}–${to} of ${total} · Page ${page + 1} / ${pages}`;
  }
  if (prev) prev.disabled = page <= 0;
  if (next) next.disabled = page + 1 >= pages;

  /* ফিল্টার কার্ডের নিচে সারসংক্ষেপ */
  const countEl = $("#ordCountText");
  if (countEl) {
    const bits = [];
    if (state.statusFilter && state.statusFilter !== "all") bits.push(state.statusFilter);
    if (state.dateRange && state.dateRange !== "all") {
      if (state.dateFrom && state.dateTo) bits.push(`${state.dateFrom} → ${state.dateTo}`);
      else if (state.dateFrom) bits.push(`${state.dateFrom} থেকে`);
      else if (state.dateTo) bits.push(`${state.dateTo} পর্যন্ত`);
    }
    if (String(state.ordersQuery || "").trim()) bits.push(`“${state.ordersQuery.trim()}”`);

    countEl.textContent = bits.length
      ? `${total} orders · ${bits.join(" · ")}`
      : `${total} orders`;
  }

  const resetBtn = $("#ordFilterReset");
  if (resetBtn) {
    const active = (state.statusFilter && state.statusFilter !== "all")
      || (state.dateRange && state.dateRange !== "all")
      || String(state.ordersQuery || "").trim();
    resetBtn.hidden = !active;
  }
}

function renderOrders() {
  /* status + search এখন সার্ভারেই ফিল্টার হয় (২০টি করে), তাই এখানে আর ছাঁকা হয় না */
  const rows = liveOrders();

  $("#orderRows").innerHTML = rows.map((o) => `<tr>
      <td class="code">${esc(o.orderCode || o.id || "—")}</td>
      <td><span class="who">${esc(o.customerName || "Guest")}</span><span class="small">${esc(o.customerEmail || "")}</span></td>
      <td><span class="small">${esc(addressLine(o))}</span></td>
      <td>${itemCount(o)}</td>
      <td class="num">${money(o.total)}</td>
      <td>${paymentCell(o)}</td>
      <td>${statusSelect(o)}</td>
      <td class="small">${fmtDate(o.createdAt)}</td>
      <td class="od-acts">
        <button class="btn ghost tiny" data-view="${esc(o.id || o.orderCode)}">View</button>
        <button class="btn ghost tiny" data-risk="${esc(o.id || o.orderCode)}" title="Customer delivery / return history">Check</button>
      </td>
    </tr>`).join("");

  $("#ordersEmpty").hidden = rows.length > 0;
  bindStatusSelects();
  bindOrderViews();
}

/* ------------------- order detail drawer ------------------- */
/* ------------------------------------------------------------
   ছোট মডাল — অর্ডার লিস্ট থেকেই চেক / বুকিং
   ------------------------------------------------------------ */
function miniModal(title, html) {
  const wrap = document.createElement("div");
  wrap.className = "mini-modal";
  wrap.innerHTML = `
    <div class="mini-modal-box" role="dialog" aria-modal="true">
      <div class="mini-modal-head">
        <h4>${esc(title)}</h4>
        <button class="btn ghost tiny" type="button" data-mm-close>✕</button>
      </div>
      <div class="mini-modal-body">${html}</div>
    </div>`;

  document.body.appendChild(wrap);
  requestAnimationFrame(() => wrap.classList.add("is-open"));

  const close = () => {
    wrap.classList.remove("is-open");
    setTimeout(() => wrap.remove(), 160);
  };

  wrap.addEventListener("click", (e) => {
    if (e.target === wrap || e.target.closest("[data-mm-close]")) close();
  });
  document.addEventListener("keydown", function onEsc(e) {
    if (e.key === "Escape") { close(); document.removeEventListener("keydown", onEsc); }
  });

  return { root: wrap, close, body: wrap.querySelector(".mini-modal-body") };
}

async function phoneStats(order) {
  const raw = String((order && order.customerPhone) || "").trim();
  const digits = raw.replace(/[^0-9]/g, "");
  if (!raw && !digits) return null;

  /* ফোনে + বা স্পেস থাকলে or() ভেঙে যায় — তাই দুবার আলাদা চেষ্টা */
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
    delivered: rows.filter((r) => /deliver/i.test(String(r.status || ""))).length,
    cancelled: rows.filter((r) => /cancel/i.test(String(r.status || ""))).length,
    returned: rows.filter((r) => /return/i.test(String(r.status || ""))).length,
    spend: rows.reduce((sum, r) => sum + (Number(r.total) || 0), 0),
    last: rows[0] ? rows[0].created_at : null
  };
  const bad = stat.cancelled + stat.returned;
  const ratio = stat.total ? bad / stat.total : 0;

  let risk = { cls: "is-new", label: "নতুন কাস্টমার" };
  if (stat.total) {
    if (bad >= 3 || ratio >= 0.5) risk = { cls: "is-high", label: "উচ্চ ঝুঁকি" };
    else if (bad >= 1 || ratio >= 0.25) risk = { cls: "is-mid", label: "মধ্যম ঝুঁকি" };
    else if (stat.total >= 2) risk = { cls: "is-low", label: "ভালো কাস্টমার" };
    else risk = { cls: "is-low", label: "স্বাভাবিক" };
  }

  return { stat, risk, ratio, successRate: stat.total ? stat.delivered / stat.total : 0 };
}

async function showRisk(order) {
  const modal = miniModal("কাস্টমার চেক", `<p class="muted-sm">ফোন দেখে হিসাব হচ্ছে…</p>`);
  try {
    const res = await phoneStats(order);
    if (!res) {
      modal.body.innerHTML = `<div class="od-risk is-new">ফোন নম্বর নেই</div>`;
      return;
    }
    const { stat, risk, ratio, successRate } = res;
    modal.body.innerHTML = `
      <div class="od-risk-row">
        <span class="od-risk ${risk.cls}">${risk.label}</span>
        <span class="od-risk-num">${stat.total} আগের অর্ডার</span>
      </div>
      <div class="mm-bar">
        <span class="mm-bar-ok" style="width:${Math.round(successRate * 100)}%"></span>
        <span class="mm-bar-bad" style="width:${Math.round(ratio * 100)}%"></span>
      </div>
      <p class="muted-sm">ডেলিভারি সফল ${Math.round(successRate * 100)}% · বাতিল/রিটার্ন ${Math.round(ratio * 100)}%</p>
      <ul class="od-risk-list">
        <li><span>ডেলিভারি</span><b>${stat.delivered}</b></li>
        <li><span>বাতিল</span><b>${stat.cancelled}</b></li>
        <li><span>রিটার্ন</span><b>${stat.returned}</b></li>
        <li><span>মোট কেনাকাটা</span><b>${money(stat.spend)}</b></li>
      </ul>
      <p class="muted-sm">শেষ অর্ডার: ${stat.last ? fmtDate(stat.last) : "—"}</p>`;
  } catch (err) {
    modal.body.innerHTML = `<p class="msg err">চেক ব্যর্থ: ${esc(err.message || "")}</p>`;
  }
}

async function quickBook(order) {
  const modal = miniModal("এক ক্লিকে পার্সেল বুক", `<p class="muted-sm">কুরিয়ার লোড হচ্ছে…</p>`);

  let couriers = [];
  try {
    const { data } = await db
      .from("couriers")
      .select("id,name,active")
      .eq("active", true)
      .order("name")
      .limit(20);
    couriers = data || [];
  } catch (e) { /* ignore */ }

  if (!couriers.length) {
    modal.body.innerHTML = `<p class="msg err">কোনো সক্রিয় কুরিয়ার নেই — Couriers ট্যাবে আগে যোগ করুন।</p>`;
    return;
  }

  modal.body.innerHTML = `
    <div class="mm-order">
      <span class="code">${esc(order.orderCode || "")}</span>
      <b>${money(order.total)}</b>
    </div>
    <label class="field"><span>কুরিয়ার</span>
      <select id="mmCourier">${couriers.map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join("")}</select>
    </label>
    <p class="muted-sm">অর্ডারের নাম, ফোন, ঠিকানা ও COD পরিমাণ নিজে নিজে কুরিয়ারে যাবে।</p>
    <div class="mm-actions">
      <button class="btn gold" type="button" id="mmBookGo">বুক করুন</button>
    </div>
    <p class="msg" id="mmBookMsg"></p>`;

  const go = modal.body.querySelector("#mmBookGo");
  const out = modal.body.querySelector("#mmBookMsg");
  const sel = modal.body.querySelector("#mmCourier");

  go.addEventListener("click", async () => {
    go.disabled = true;
    out.className = "msg";
    out.textContent = "কুরিয়ারে পাঠানো হচ্ছে…";

    try {
      const data = await invokeCourierBook({
        order_no: order.orderCode || order.orderNo || "",
        order_id: order.id || "",
        courier_id: sel.value,
        /* ডেটাবেস পড়া না গেলেও যেন বুকিং হয় */
        order: {
          id: order.id || null,
          order_no: order.orderCode || order.orderNo || "",
          customer_name: order.customerName || "",
          phone: order.customerPhone || "",
          address: [order.customerAddress, order.customerArea, order.customerCity].filter(Boolean).join(", "),
          city: order.customerCity || "",
          area: order.customerArea || "",
          note: order.note || "",
          total: Number(order.total) || 0,
          delivery_fee: Number(order.deliveryFee) || 0,
          payment_method: order.paymentMethod || "cod",
          status: String(order.status || "pending").toLowerCase()
        }
      });

      const code = (data && (data.consignment_id || data.tracking_code)) || "";
      const courierName = (couriers.find((c) => String(c.id) === String(sel.value)) || {}).name || "";

      /* ---- এক ক্লিকেই শিপড: কুরিয়ার আইডি + স্ট্যাটাস একসাথে সেভ ---- */
      let shipped = false;
      try {
        const nowIso = new Date().toISOString();
        const base = {
          status: "shipped",
          courier_name: courierName || null,
          tracking_code: code ? String(code) : null,
          shipped_at: nowIso,
          updated_at: nowIso
        };
        let upd = await db.from("orders").update(base).eq("id", order.id);
        if (upd.error) {
          /* tracking_url কলাম না থাকলে সেটা ছাড়া আবার */
          upd = await db.from("orders").update({ status: "shipped", updated_at: nowIso }).eq("id", order.id);
        }
        shipped = !upd.error;
      } catch (e) { shipped = false; }

      out.className = "msg ok";
      out.textContent = code
        ? `বুক হয়েছে — ${code}${shipped ? " · শিপড" : ""}`
        : `বুক হয়েছে${shipped ? " · শিপড" : ""}`;
      toast("কুরিয়ারে বুক + শিপড", "");
      setTimeout(() => { modal.close(); loadOrdersPage(state.ordersPage || 0); }, 1200);
    } catch (err) {
      let code = String((err && err.code) || "");
      let status = Number((err && err.status) || 0);

      if (!code && !status) {
        try {
          const res = err && err.context;
          if (res && typeof res.status === "number") {
            status = res.status;
            try { const b = await res.clone().json(); code = String(b.error || b.code || ""); } catch (e) { /* ignore */ }
          }
        } catch (e) { /* ignore */ }
      }

      const map = {
        COURIER_NOT_CONFIGURED: "কুরিয়ারের API কনফিগ নেই — Couriers থেকে key বসান।",
        COURIER_DISABLED: "API চালু নেই — Couriers → এডিট → “API চালু” টিক দিন।",
        MISSING_KEYS: "API key / secret বসানো হয়নি।",
        ORDER_NOT_FOUND: "অর্ডার পাওয়া যায়নি।",
        NO_ADMIN_TOKEN: "অ্যাডমিন সেশন নেই — আবার লগইন করুন।"
      };

      out.className = "msg err";
      out.textContent = map[code] || (status === 404
        ? "ফাংশন ডিপ্লয় করা নেই (courier-book)।"
        : (code || (err && err.message) || "বুকিং ব্যর্থ"));
      go.disabled = false;
    }
  });
}

function bindOrderViews() {
  $$("[data-view]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const key = btn.dataset.view;
      const order = state.orders.find((o) => String(o.id || o.orderCode) === key);
      if (order) openOrderDetail(order);
    });
  });

  $$("[data-risk]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const key = btn.dataset.risk;
      const order = state.orders.find((o) => String(o.id || o.orderCode) === key);
      if (order) showRisk(order);
    });
  });

}

/* ------------------------------------------------------------
   Order drawer — কাস্টমারের তথ্য সম্পাদনা
   ------------------------------------------------------------
   আগে ভুল ফোন/ঠিকানা থাকলে কিছুই করার ছিল না। এখন "✎ Edit"
   চাপলে ইনলাইন ফর্ম, সেভ করলে orders টেবিলে গিয়ে পড়ে —
   অর্ডার নাম্বার/স্ট্যাটাস অপরিবর্তিত থাকে।
   ------------------------------------------------------------ */
function bindCustomerEdit(o) {
  const btn = $("#odCustEdit");
  const form = $("#odCustForm");
  if (!btn || !form) return;

  btn.addEventListener("click", () => {
    form.hidden = !form.hidden;
    btn.textContent = form.hidden ? "✎ Edit" : "✕ Close";
    if (!form.hidden) {
      const first = $("#odCustName");
      if (first) first.focus();
      form.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  });

  $("#odCustCancel")?.addEventListener("click", () => {
    form.hidden = true;
    btn.textContent = "✎ Edit";
    flash("#odCustMsg", "", "");
  });

  $("#odCustSave")?.addEventListener("click", async () => {
    const id = form.dataset.orderId || o.id;
    if (!id) { flash("#odCustMsg", "err", "অর্ডার আইডি পাওয়া যায়নি।"); return; }

    const val = (sel) => ($(sel)?.value || "").trim();
    const row = {
      customer_name: val("#odCustName") || null,
      phone: val("#odCustPhone") || null,
      email: val("#odCustEmail") || null,
      address: val("#odCustAddress") || null,
      city: val("#odCustCity") || null,
      area: val("#odCustArea") || null,
      note: val("#odCustNote") || null
    };

    if (!row.phone) { flash("#odCustMsg", "err", "ফোন নম্বর ছাড়া সেভ করা যাবে না।"); return; }

    const saveBtn = $("#odCustSave");
    if (saveBtn) { saveBtn.disabled = true; saveBtn.textContent = "সেভ হচ্ছে…"; }

    try {
      const { error } = await db.from("orders").update(row).eq("id", id);
      if (error) throw error;

      /* লোকাল স্টেটও বদলাই — টেবিল/ফিল্টার সাথে সাথে ঠিক দেখাবে */
      const local = state.orders.find((x) => x.id === id);
      if (local) {
        local.customerName = row.customer_name || "";
        local.customerPhone = row.phone || "";
        local.customerEmail = row.email || "";
        local.customerAddress = row.address || "";
        local.customerCity = row.city || "";
        local.customerArea = row.area || "";
        local.note = row.note || "";
        renderAll();
        openOrderDetail(local);
      }

      toast("কাস্টমারের তথ্য সেভ হয়েছে", "ok");
    } catch (err) {
      flash("#odCustMsg", "err", "সেভ হয়নি: " + (err.message || err));
      if (saveBtn) { saveBtn.disabled = false; saveBtn.textContent = "সেভ করুন"; }
    }
  });
}


/* ------------------------- order header edit ------------------------- */
function bindOrderHeadEdit(o) {
  const form = $("#odHeadForm");
  const btn = $("#odHeadEdit");
  if (!form || !btn) return;

  btn.addEventListener("click", () => {
    form.hidden = !form.hidden;
    btn.textContent = form.hidden ? "✎ Edit" : "× Close";
    if (!form.hidden) $("#odStatus")?.focus();
  });

  $("#odHeadCancel")?.addEventListener("click", () => {
    form.hidden = true;
    if (btn) btn.textContent = "✎ Edit";
    flash("#odHeadMsg", "", "");
  });

  $("#odHeadSave")?.addEventListener("click", async () => {
    const id = form.dataset.orderId || o.id;
    if (!id) { flash("#odHeadMsg", "err", "অর্ডার আইডি পাওয়া যায়নি।"); return; }

    const row = {
      status: $("#odStatus")?.value || "Pending",
      payment_method: ($("#odPayMethod")?.value || "cod").toLowerCase(),
      delivery_zone: $("#odZone")?.value || null,
      source: ($("#odSource")?.value || "").trim() || "website"
    };

    const saveBtn = $("#odHeadSave");
    if (saveBtn) { saveBtn.disabled = true; saveBtn.textContent = "সেভ হচ্ছে…"; }

    try {
      let { error } = await db.from("orders").update(row).eq("id", id);
      /* delivery_zone/source কলাম না থাকলে শুধু বাকিগুলো দিয়ে আবার চেষ্টা */
      if (error && /column|schema/i.test(String(error.message || "") + String(error.code || ""))) {
        const fallback = { status: row.status, payment_method: row.payment_method };
        const retry = await db.from("orders").update(fallback).eq("id", id);
        error = retry.error;
      }
      if (error) throw error;

      const local = state.orders.find((x) => x.id === id);
      if (local) {
        local.status = row.status;
        local.paymentMethod = row.payment_method;
        if (row.delivery_zone !== null) local.deliveryZone = row.delivery_zone;
        local.source = row.source;
        renderAll();
        openOrderDetail(local);
      }
      toast("অর্ডার আপডেট হয়েছে", "ok");
    } catch (err) {
      flash("#odHeadMsg", "err", "সেভ হয়নি: " + (err && err.message ? err.message : err));
      if (saveBtn) { saveBtn.disabled = false; saveBtn.textContent = "সেভ করুন"; }
    }
  });
}

function openOrderDetail(o) {
  const modal = $("#orderModal");
  if (!modal) return;

  const items = Array.isArray(o.products) ? o.products : [];
  const phoneDigits = String(o.customerPhone || "").replace(/\D/g, "").replace(/^88/, "");
  /* বিভাগ / জেলা — orders টেবিলে আলাদা কলাম নেই, তাই ম্যাপ থেকে বের করা হয় */
  const region = (window.ShopNozAdminRegion && window.ShopNozAdminRegion.of(o)) || { division: "", district: "", area: o.customerArea || "" };

  $("#orderModalBody").innerHTML = `
    <div class="od-top">
      <div class="od-idblock">
        <span class="od-eyebrow">Order</span>
        <h3 class="code">${esc(o.orderCode || o.id || "—")}</h3>
        <div class="od-chips">
          <span class="od-chip">${esc(fmtDate(o.createdAt))}</span>
          <span class="od-chip">${esc(o.source || "website")}</span>
          <span class="od-chip mono">${esc(String(o.paymentMethod || "cod").toUpperCase())}</span>
        </div>
      </div>
      <div class="od-top-actions">
        <span class="status ${esc(o.status || "Pending")}">${esc(o.status || "Pending")}</span>
        <button class="od-edit-btn" type="button" id="odHeadEdit"
                title="অর্ডারের স্ট্যাটাস / পেমেন্ট / জোন বদলান">✎ Edit</button>
      </div>
    </div>

    <div class="od-head-edit" id="odHeadForm" data-order-id="${esc(o.id || "")}" hidden>
      <div class="od-head-grid">
        <label class="field"><span>স্ট্যাটাস</span>
          <select id="odStatus">
            ${["Pending", "Confirmed", "Packed", "Shipped", "Delivered", "Cancelled"]
              .map((st) => `<option value="${st}"${st === (o.status || "Pending") ? " selected" : ""}>${st}</option>`).join("")}
          </select>
        </label>
        <label class="field"><span>পেমেন্ট মেথড</span>
          <select id="odPayMethod">
            ${[["cod", "COD"], ["bkash", "bKash"], ["nagad", "Nagad"]]
              .map(([v, label]) => `<option value="${v}"${String(o.paymentMethod || "cod").toLowerCase() === v ? " selected" : ""}>${label}</option>`).join("")}
          </select>
        </label>
        <label class="field"><span>ডেলিভারি জোন</span>
          <select id="odZone">
            <option value="">—</option>
            ${["Inside Dhaka", "Outside Dhaka"]
              .map((z) => `<option value="${z}"${String(o.deliveryZone || "") === z ? " selected" : ""}>${z}</option>`).join("")}
          </select>
        </label>
        <label class="field"><span>সোর্স</span>
          <input id="odSource" value="${esc(o.source || "website")}" placeholder="website / phone / manual">
        </label>
      </div>
      <div class="od-actions">
        <button class="btn gold tiny" type="button" id="odHeadSave">সেভ করুন</button>
        <button class="btn ghost tiny" type="button" id="odHeadCancel">বাতিল</button>
      </div>
      <p class="msg" id="odHeadMsg"></p>
    </div>

    <div class="od-kpis">
      <div class="od-kpi"><span>মোট</span><b>${money(o.total)}</b></div>
      <div class="od-kpi"><span>আইটেম</span><b>${itemCount(o)}</b></div>
      <div class="od-kpi"><span>জোন</span><b>${esc(o.deliveryZone || "—")}</b></div>
      <div class="od-kpi"><span>পেমেন্ট</span><b>${esc(String(o.paymentMethod || "cod").toUpperCase())}</b><small>${esc(payLabel(o))}</small></div>
    </div>

    <div class="od-cards">
      <section class="od-card">
        <div class="od-card-head">
          <h4>Customer</h4>
          <span class="od-card-tag">${esc(o.customerArea || o.deliveryZone || "")}</span>
          <button class="od-edit-btn" type="button" id="odCustEdit" data-order-id="${esc(o.id || "")}"
                  title="কাস্টমারের তথ্য সম্পাদনা">✎ Edit</button>
        </div>

        <p class="od-name">${esc(o.customerName || "Guest")}</p>

        <dl class="od-rows od-rows-cust">
          <div><dt>ফোন</dt><dd>${esc(o.customerPhone || "—")}</dd></div>
          ${o.customerEmail ? `<div><dt>ইমেইল</dt><dd class="od-wrap">${esc(o.customerEmail)}</dd></div>` : ""}
          <div><dt>বিভাগ</dt><dd>${esc(region.division || "—")}</dd></div>
          <div><dt>জেলা</dt><dd>${esc(region.district || "—")}</dd></div>
          ${region.area ? `<div><dt>এরিয়া / থানা</dt><dd>${esc(region.area)}</dd></div>` : ""}
          <div><dt>ঠিকানা</dt><dd class="od-wrap">${esc(addressLine(o))}</dd></div>
        </dl>

        <div class="od-actions">
          ${phoneDigits ? `<a class="btn ghost tiny" href="tel:${esc(phoneDigits)}">Call</a>
          <a class="btn ghost tiny" href="https://wa.me/88${esc(phoneDigits)}" target="_blank" rel="noopener">WhatsApp</a>
          <button class="btn ghost tiny" type="button" data-copy="${esc(o.customerPhone || "")}">কপি</button>` : ""}
        </div>

        <div class="od-cust-edit" id="odCustForm" data-order-id="${esc(o.id || "")}" hidden>
          <div class="od-cust-grid">
            <label class="field"><span>নাম</span><input id="odCustName" value="${esc(o.customerName || "")}" autocomplete="off"></label>
            <label class="field"><span>ফোন</span><input id="odCustPhone" value="${esc(o.customerPhone || "")}" inputmode="tel" autocomplete="off"></label>
            <label class="field span2"><span>ইমেইল</span><input id="odCustEmail" value="${esc(o.customerEmail || "")}" autocomplete="off"></label>
            <label class="field span2"><span>ঠিকানা</span><input id="odCustAddress" value="${esc(o.customerAddress || "")}" autocomplete="off"></label>
            <label class="field"><span>জেলা / শহর</span><input id="odCustCity" value="${esc(o.customerCity || "")}" autocomplete="off"></label>
            <label class="field"><span>এরিয়া</span><input id="odCustArea" value="${esc(o.customerArea || "")}" autocomplete="off"></label>
            <label class="field span2"><span>নোট</span><input id="odCustNote" value="${esc(o.note || "")}" autocomplete="off"></label>
          </div>
          <div class="od-cust-actions">
            <button class="btn gold tiny" type="button" id="odCustSave">সেভ করুন</button>
            <button class="btn ghost tiny" type="button" id="odCustCancel">বাতিল</button>
          </div>
          <p class="msg" id="odCustMsg"></p>
        </div>
      </section>

      <section class="od-card">
        <div class="od-card-head">
          <h4>Payment</h4>
          ${paymentBadge(o)}
        </div>

        <dl class="od-rows">
          <div><dt>মেথড</dt><dd>${esc(String(o.paymentMethod || "cod").toUpperCase())}</dd></div>
          <div><dt>পেমেন্ট স্ট্যাটাস</dt><dd>${payStatusSelect(o)}</dd></div>
          <div><dt>ডেলিভারি জোন</dt><dd>${esc(o.deliveryZone || "—")}</dd></div>
          <div><dt>সোর্স</dt><dd>${esc(o.source || "website")}</dd></div>
        </dl>

        ${o.note ? `<div class="od-note"><span>নোট</span><p>${esc(o.note)}</p></div>` : ""}

        <div class="od-actions">
          <button class="btn ghost tiny" type="button" data-print-invoice="${esc(o.orderCode || o.id || "")}">Print invoice</button>
        </div>
      </section>
    </div>

    <h4 class="od-title">Product details</h4>
    <div class="table-wrap">
      <table class="table od-items">
        <thead><tr><th>Product</th><th>SKU</th><th>Size</th><th>Qty</th><th>Unit</th><th>Line total</th></tr></thead>
        <tbody>
          ${items.length ? items.map((i) => `<tr>
            <td><div class="od-prod">
              <img src="${esc(i.image || "assets/img/shopnoz-logo.png")}" alt="" onerror="this.style.opacity=.25">
              <span>${esc(i.name || "—")}</span>
            </div></td>
            <td class="small">${esc(i.sku || "—")}</td>
            <td class="small">${esc(i.size || "—")}</td>
            <td>${Number(i.qty) || 1}</td>
            <td class="num">${money(i.price)}</td>
            <td class="num">${money(i.lineTotal != null ? i.lineTotal : (Number(i.price) || 0) * (Number(i.qty) || 1))}</td>
          </tr>`).join("") : `<tr><td colspan="6" class="small">No item rows.</td></tr>`}
        </tbody>
      </table>
    </div>

    <div class="od-totals">
      <div><span>Subtotal</span><b>${money(o.subtotal)}</b></div>
      <div><span>Delivery charge</span><b>${money(o.deliveryFee)}</b></div>
      <div><span>Discount</span><b>− ${money(o.discount)}</b></div>
      <div class="grand"><span>Total</span><b>${money(o.total)}</b></div>
      ${payStatusOf(o) === "advance_paid" ? `<div><span>Advance paid (delivery charge)</span><b>${money(o.deliveryFee)}</b></div>
      <div class="grand"><span>Due on delivery</span><b>${money(Math.max(0, Number(o.total) - Number(o.deliveryFee)))}</b></div>` : ""}
      ${payStatusOf(o) === "paid" ? `<div><span>Paid in advance</span><b>${money(o.total)}</b></div>
      <div class="grand"><span>Due on delivery</span><b>৳0</b></div>` : ""}
    </div>

    <h4 class="od-title">Courier &amp; tracking</h4>
    <div class="od-grid">
      <div class="od-box" id="ctShipBlock">
        <label class="field"><span>কুরিয়ার</span>
          <select id="ctCourierSel"><option value="">— none —</option></select>
        </label>

        <label class="field"><span>ট্র্যাকিং কোড</span><input id="ctTrackingCode" placeholder="consignment / tracking id"></label>
        <label class="field"><span>ট্র্যাকিং লিংক <em>(এই অর্ডারের জন্য)</em></span><input id="ctTrackUrl" placeholder="https://… — খালি থাকলে কুরিয়ারের টেমপ্লেট ব্যবহার হবে"></label>

        <div class="od-actions">
          <button class="btn gold tiny" type="button" id="ctShipBtn">শিপড</button>
          <a class="btn ghost tiny" id="ctTrackLink" href="#" target="_blank" rel="noopener" hidden>ট্র্যাকিং লিংক</a>
        </div>
        <p id="ctShipMsg" class="msg"></p>
      </div>
      <div class="od-box">
        <h4>Logistics</h4>
        <p class="small">Shipped at: <b id="ctShippedAt">—</b></p>
        <p class="small">কুরিয়ার বেছে ট্র্যাকিং কোড বসিয়ে “শিপড” চাপুন — status, shipped_at আর ট্র্যাকিং একসাথে সেভ হবে। কাস্টমার এই কোড দিয়েই ট্র্যাক করতে পারবে।</p>

        <div class="od-fraud">
          <div class="od-fraud-head">
            <h4>কাস্টমার চেক</h4>
            <button class="btn ghost tiny" type="button" id="ctFraudBtn">ফোন যাচাই</button>
          </div>

          <label class="od-fraud-phone">
            <span>ফোন নম্বর</span>
            <input id="ctFraudPhone" inputmode="tel" autocomplete="off" value="${esc(o.customerPhone || "")}" placeholder="01XXXXXXXXX">
          </label>

          <div id="ctFraudOut" class="od-fraud-out">ফোন যাচাই চাপলে পুরনো অর্ডার দেখে ঝুঁকি বোঝা যাবে।</div>
        </div>
      </div>
    </div>
  `;
  bindCustomerEdit(o);
  bindOrderHeadEdit(o);

  /* "Print invoice" inside the drawer */
  $$("[data-print-invoice]", $("#orderModalBody")).forEach((btn) => {
    btn.addEventListener("click", () => printInvoice(o));
  });

  /* ফোন নম্বর কপি */
  $$("[data-copy]", $("#orderModalBody")).forEach((btn) => {
    btn.addEventListener("click", async () => {
      const text = String(btn.dataset.copy || "");
      if (!text) return;
      try {
        await navigator.clipboard.writeText(text);
        const old = btn.textContent;
        btn.textContent = "কপি হয়েছে";
        setTimeout(() => { btn.textContent = old; }, 1200);
      } catch (e) {
        toast("কপি করা যায়নি", "err");
      }
    });
  });

  /* courier/tracking block is hydrated by admin-content.js */
  document.dispatchEvent(new CustomEvent("admin:order-drawer", { detail: { order: o } }));

  modal.hidden = false;
  bindPaymentStatus();
  document.body.style.overflow = "hidden";
}

/* ------------------------------------------------------------
   Print-friendly invoice — plain window.open + window.print(),
   no external PDF library.
   ------------------------------------------------------------ */
function printInvoice(o) {
  const store = (state.settings && state.settings.store) || {};
  const storeName = store.name || "ShopNoz";
  const storePhone = store.phone || "";
  const storeAddress = store.address || "";
  const items = Array.isArray(o.products) ? o.products : [];
  const ps = payStatusOf(o);
  const invTotal = Number(o.total) || 0;
  const invFee = Number(o.deliveryFee) || 0;
  /* paid = পুরো টাকা অগ্রিম (bKash/Nagad) → ডেলিভারিতে কিছু বাকি নেই
     advance_paid = শুধু ডেলিভারি চার্জ অগ্রিম → বাকিটা ডেলিভারিতে */
  let advancePaid = 0;
  let dueOnDelivery = invTotal;
  if (ps === "paid") {
    advancePaid = invTotal;
    dueOnDelivery = 0;
  } else if (ps === "advance_paid") {
    advancePaid = invFee;
    dueOnDelivery = Math.max(0, invTotal - invFee);
  }
  const when = asDate(o.createdAt);

  const win = window.open("", "_blank");
  if (!win) { alert("Popup blocked — allow popups to print the invoice."); return; }

  const rowsHtml = items.length
    ? items.map((i, n) => `<tr>
        <td>${n + 1}</td>
        <td>${esc(i.name || "—")}${i.size ? ` <span class="muted">(${esc(i.size)})</span>` : ""}</td>
        <td class="c">${esc(i.sku || "—")}</td>
        <td class="c">${Number(i.qty) || 1}</td>
        <td class="r">${money(i.price)}</td>
        <td class="r">${money(i.lineTotal != null ? i.lineTotal : (Number(i.price) || 0) * (Number(i.qty) || 1))}</td>
      </tr>`).join("")
    : `<tr><td colspan="6" class="c">No items</td></tr>`;

  const html = `<!DOCTYPE html><html lang="en"><head>
    <meta charset="utf-8"><title>Invoice ${esc(o.orderCode || "")} — ${esc(storeName)}</title>
    <style>
      *{box-sizing:border-box}
      body{font-family:Inter,Arial,sans-serif;color:#1b1113;margin:0;padding:28px;background:#fff}
      h1{margin:0;font-size:22px;letter-spacing:-.3px}
      .head{display:flex;justify-content:space-between;gap:20px;border-bottom:2px solid #1b1113;padding-bottom:14px;margin-bottom:18px}
      .head .meta{text-align:right;font-size:12px;line-height:1.6}
      .head .meta b{font-size:14px}
      .muted{color:#7a6a66;font-size:12px}
      .grid{display:flex;gap:24px;margin-bottom:18px;flex-wrap:wrap}
      .box{flex:1;min-width:220px;border:1px solid #e2d9d4;border-radius:8px;padding:10px 12px;font-size:12.5px;line-height:1.7}
      .box h4{margin:0 0 6px;font-size:10.5px;letter-spacing:.12em;text-transform:uppercase;color:#7a6a66}
      table{width:100%;border-collapse:collapse;font-size:12.5px}
      th{text-align:left;padding:8px 6px;border-bottom:1px solid #1b1113;font-size:10.5px;letter-spacing:.08em;text-transform:uppercase}
      td{padding:8px 6px;border-bottom:1px solid #eee6e2;vertical-align:top}
      .c{text-align:center}.r{text-align:right}
      .totals{margin-left:auto;width:300px;margin-top:14px;font-size:12.5px}
      .totals div{display:flex;justify-content:space-between;padding:5px 0}
      .totals .grand{border-top:2px solid #1b1113;margin-top:6px;padding-top:8px;font-size:15px;font-weight:700}
      .foot{margin-top:26px;border-top:1px solid #e2d9d4;padding-top:10px;font-size:11px;color:#7a6a66;text-align:center}
      @media print{body{padding:10mm} .noprint{display:none}}
    </style></head><body>
    <div class="head">
      <div>
        <h1>${esc(storeName)}</h1>
        <div class="muted">${esc(storeAddress)}${storePhone ? " · " + esc(storePhone) : ""}</div>
      </div>
      <div class="meta">
        <b>INVOICE</b><br>
        ${esc(o.orderCode || "—")}<br>
        ${when ? when.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }) : "—"}
      </div>
    </div>

    <div class="grid">
      <div class="box">
        <h4>Bill to</h4>
        <b>${esc(o.customerName || "Guest")}</b><br>
        ${esc(o.customerPhone || "—")}<br>
        ${esc(addressLine(o))}
      </div>
      <div class="box">
        <h4>Order</h4>
        Status: ${esc(o.status || "Pending")}<br>
        Payment: ${esc(String(o.paymentMethod || "cod").toUpperCase())} · ${esc(PAY_LABEL[ps] || ps)}<br>
        Delivery zone: ${esc(o.deliveryZone || "—")}${o.note ? "<br>Note: " + esc(o.note) : ""}
      </div>
    </div>

    <table>
      <thead><tr><th>#</th><th>Item</th><th class="c">SKU</th><th class="c">Qty</th><th class="r">Unit</th><th class="r">Line total</th></tr></thead>
      <tbody>${rowsHtml}</tbody>
    </table>

    <div class="totals">
      <div><span>Subtotal</span><span>${money(o.subtotal)}</span></div>
      <div><span>Delivery charge</span><span>${money(o.deliveryFee)}</span></div>
      <div><span>Discount</span><span>− ${money(o.discount)}</span></div>
      <div class="grand"><span>Total</span><span>${money(o.total)}</span></div>
      ${advancePaid ? `<div><span>Advance paid</span><span>${money(advancePaid)}</span></div>` : ""}
      <div><span>${advancePaid ? "Due on delivery" : "Pay on delivery"}</span><span>${money(dueOnDelivery)}</span></div>
    </div>

    <div class="foot">${esc(storeName)} · Thank you for your order · This is a computer-generated invoice.</div>
    <p class="noprint" style="text-align:center;margin-top:18px">
      <button onclick="window.print()" style="padding:10px 18px;border-radius:8px;border:1px solid #1b1113;background:#1b1113;color:#fff;font-weight:600;cursor:pointer">Print</button>
    </p>
    <script>window.onload=function(){setTimeout(function(){window.print();},150);};<\/script>
    </body></html>`;

  win.document.open();
  win.document.write(html);
  win.document.close();
}

function closeOrderDetail() {
  const modal = $("#orderModal");
  if (!modal) return;
  modal.hidden = true;
  document.body.style.overflow = "";
}

function renderProducts() {
  try { window.__snEnterEditMode = enterEditMode; } catch (e) {}
  const list = state.products.filter((p) => !state.search || [p.name, p.category_label || p.category].join(" ").toLowerCase().includes(state.search));
  $("#productCount").textContent = state.products.length;
  $("#productList").innerHTML = list.length
    ? list.map((p) => `<div class="product-row">
        <img src="${esc(p.image_url || p.image || "assets/img/shopnoz-logo.png")}" alt="" onerror="this.style.opacity=.25">
        <div class="meta" data-edit="${esc(p.id || p.name)}" style="cursor:pointer" title="Click to edit"><b>${esc(p.name || "Untitled")}</b><small>${esc(p.category_label || p.category || "—")}${p.active === false ? " · inactive" : ""}${p.featured ? " · featured" : ""}${p.stock != null ? " · stock " + Number(p.stock) : ""}</small></div>
        <span class="price">${money(p.price)}</span>
        <button class="icon-btn" data-row-edit="${esc(p.id || p.name)}" title="Edit product">✎</button>
        <button class="icon-btn ops-dup${guardClass()}" data-dup="${esc(p.id || p.name)}" ${state.canManage ? 'title="Duplicate product"' : `disabled title="${STAFF_LOCK_TIP}"`}>⧉</button>
        <button class="icon-btn${guardClass()}" data-del="${esc(p.id || p.name)}" ${guardDelete()}>✕</button>
      </div>`).join("")
    : `<p class="empty">No products yet.</p>`;

  $$("[data-edit]").forEach((el) => el.addEventListener("click", () => {
    const id = el.dataset.edit;
    const product = state.products.find((p) => String(p.id || p.name) === id);
    if (product) enterEditMode(product);
  }));

  /* প্রতিটি রো থেকে সরাসরি Edit */
  $$("[data-row-edit]").forEach((btn) => btn.addEventListener("click", (e) => {
    e.stopPropagation();
    const id = btn.dataset.rowEdit;
    const product = state.products.find((p) => String(p.id || p.name) === id);
    if (product) enterEditMode(product);
    openProductModal("edit");
  }));

  /* duplicate → handled by js/admin-ops.js (never touches this module's state) */
  $$("[data-dup]").forEach((btn) => btn.addEventListener("click", () => {
    if (!state.canManage) { toast(STAFF_LOCK_TIP, "err"); return; }
    bus("admin:duplicate-product", { id: btn.dataset.dup });
  }));

  $$("[data-del]").forEach((btn) => btn.addEventListener("click", async () => {
    if (!state.canManage) { toast(STAFF_LOCK_TIP, "err"); return; }
    const id = btn.dataset.del;
    const idx = state.products.findIndex((p) => String(p.id || p.name) === id);
    if (idx < 0) return;
    if (!confirm("Delete this product?")) return;
    if (state.products[idx].id) {
      try {
        const { error } = await db.from("products").delete().eq("id", state.products[idx].id);
        if (error) throw error;
      } catch (err) { alert("Delete failed: " + err.message); return; }
    }
    state.products.splice(idx, 1);
    renderAll();
  }));
}

/* ------------------------- CSV ------------------------- */
function exportCsv() {
  const rows = [["Order", "Customer", "Phone", "Address", "City", "Items", "Total", "Status", "Date"]];
  liveOrders().forEach((o) => rows.push([
    o.orderCode || o.id || "",
    o.customerName || "",
    o.customerPhone || "",
    o.customerAddress || "",
    o.customerCity || "",
    itemCount(o),
    Number(o.total) || 0,
    o.status || "Pending",
    (asDate(o.createdAt) || new Date()).toISOString()
  ]));

  const csv = rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(",")).join("\n");
  const blob = new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `shopnoz-orders-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1500);
}

/* ============================================================
   STORE CONTROL PANEL — categories / coupons / customers /
   reviews / settings
   ------------------------------------------------------------
   সব ডেটা কলে একই `db` client ব্যবহার হয় (x-admin-token হেডারসহ)।
   ============================================================ */

const LOW_STOCK_LIMIT = 3;

const digitsOf = (v) => String(v || "").replace(/\D/g, "").replace(/^88/, "");

function catSlug(name) {
  const s = String(name || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return s || "category-" + Date.now().toString().slice(-6);
}

/* ------------------------- loaders ------------------------- */
async function loadPanels() {
  await Promise.all([loadCategories(), loadCoupons(), loadProfiles(), loadReviews(), loadSettings(), loadPaymentAccounts()]);
  rebuildCustomers();
}

async function loadCategories() {
  try {
    const { data, error } = await db
      .from("categories")
      .select("id,slug,name,image_url,sort_order,active,created_at")
      .order("sort_order", { ascending: true })
      .order("name", { ascending: true });
    if (error) throw error;
    state.categories = data || [];
    delete state.panelErrors.categories;
  } catch (err) {
    state.categories = [];
    state.panelErrors.categories = err.message || "load failed";
    console.warn("categories load failed:", state.panelErrors.categories);
  }
}

async function loadCoupons() {
  try {
    const { data, error } = await db
      .from("coupons")
      .select("id,code,type,value,min_order,max_uses,used_count,active,expires_at,created_at")
      .order("created_at", { ascending: false });
    if (error) throw error;
    state.coupons = data || [];
    delete state.panelErrors.coupons;
  } catch (err) {
    state.coupons = [];
    state.panelErrors.coupons = err.message || "load failed";
    console.warn("coupons load failed:", state.panelErrors.coupons);
  }
}

async function loadProfiles() {
  try {
    const { data, error } = await db
      .from("profiles")
      .select("id,full_name,phone,email,role,created_at")
      .order("created_at", { ascending: false })
      .limit(500);
    if (error) throw error;
    state.profiles = data || [];
    delete state.panelErrors.profiles;
  } catch (err) {
    state.profiles = [];
    state.panelErrors.profiles = err.message || "load failed";
    console.warn("profiles load failed:", state.panelErrors.profiles);
  }
}

async function loadReviews() {
  try {
    const { data, error } = await db
      .from("reviews")
      .select("id,product_id,user_id,name,rating,comment,approved,created_at")
      .order("created_at", { ascending: false })
      .limit(500);
    if (error) throw error;
    state.reviews = data || [];
    delete state.panelErrors.reviews;
  } catch (err) {
    state.reviews = [];
    state.panelErrors.reviews = err.message || "load failed";
    console.warn("reviews load failed:", state.panelErrors.reviews);
  }
}

async function loadSettings() {
  try {
    const { data, error } = await db.from("site_settings").select("key,value");
    if (error) throw error;
    const map = {};
    (data || []).forEach((row) => { map[row.key] = row.value; });
    state.settings = map;
    delete state.panelErrors.settings;
    fillSettingsForms();
  } catch (err) {
    state.settings = {};
    state.panelErrors.settings = err.message || "load failed";
    console.warn("settings load failed:", state.panelErrors.settings);
  }
}

function fillSettingsForms() {
  $$(".settings-form").forEach((form) => {
    const key = form.dataset.key;
    const value = state.settings[key];
    if (!value || typeof value !== "object") return;
    $$("[data-field]", form).forEach((input) => {
      const field = input.dataset.field;
      if (!(field in value)) return;
      if (input.dataset.type === "bool") input.checked = value[field] === true;
      else input.value = value[field] == null ? "" : String(value[field]);
    });
  });
}

/* ------------------------- customers ------------------------- */
/* ------------------------------------------------------------
   Customers — রেজিস্টার্ড প্রোফাইল + গেস্ট, দুজনকেই ধরতে হবে
   ------------------------------------------------------------
   আগে শুধু `profiles` থেকে বানানো হতো, তাই যারা অ্যাকাউন্ট খোলেনি
   (অর্থাৎ প্রায় সব কাস্টমার) তালিকাতেই আসত না।
   আর অর্ডারের হিসাব হতো শুধু প্রথম ২০টা অর্ডার থেকে — তাই
   Orders / Total Spent ভুল দেখাত।

   এখন: profiles ∪ orders (ফোন / ইমেইল / user_id দিয়ে মিলিয়ে),
   আর সব অর্ডার থেকে হিসাব।
   ------------------------------------------------------------ */
function crmOrderSource() {
  return (state.crmOrders && state.crmOrders.length) ? state.crmOrders : state.orders;
}

function rebuildCustomers() {
  const orders = crmOrderSource();
  const index = new Map();      /* key -> group */
  const groups = [];

  const keysForProfile = (p) => {
    const k = ["u:" + p.id];
    if (p.email) k.push("e:" + String(p.email).toLowerCase().trim());
    if (p.phone) { const d = digitsOf(p.phone); if (d) k.push("p:" + d); }
    return k;
  };

  const keysForOrder = (o) => {
    const k = [];
    if (o.userId) k.push("u:" + o.userId);
    const em = String(o.customerEmail || "").toLowerCase().trim();
    if (em) k.push("e:" + em);
    const ph = digitsOf(o.customerPhone);
    if (ph) k.push("p:" + ph);
    return k;
  };

  const findGroup = (keys) => {
    for (const k of keys) { const g = index.get(k); if (g) return g; }
    return null;
  };
  const link = (g, keys) => { keys.forEach((k) => index.set(k, g)); };

  /* ১) রেজিস্টার্ড প্রোফাইল */
  (state.profiles || []).forEach((p) => {
    const keys = keysForProfile(p);
    let g = findGroup(keys);
    if (g) { if (!g.profile) g.profile = p; }
    else { g = { profile: p, orders: new Map(), keys }; groups.push(g); }
    link(g, keys);
  });

  /* ২) প্রতিটা অর্ডার — গেস্ট হলেও গ্রুপ তৈরি হবে */
  orders.forEach((o) => {
    const keys = keysForOrder(o);
    if (!keys.length) return;
    let g = findGroup(keys);
    if (!g) { g = { profile: null, orders: new Map(), keys }; groups.push(g); }
    link(g, keys);
    const id = o.id || o.orderCode;
    if (id) g.orders.set(id, o);
  });

  state.customers = groups.map((g) => {
    const p = g.profile || {};
    const list = Array.from(g.orders.values());
    const count = list.length;
    const spent = list.reduce((sum, o) => sum + (Number(o.total) || 0), 0);

    let lastOrder = null;
    let firstOrder = null;
    list.forEach((o) => {
      const d = asDate(o.createdAt);
      if (!d) return;
      if (!lastOrder || d > lastOrder) lastOrder = d;
      if (!firstOrder || d < firstOrder) firstOrder = d;
    });

    /* নাম/ফোন/ইমেইল — প্রোফাইল না থাকলে অর্ডার থেকে নিই */
    const latest = list.slice().sort((a, b) => {
      const da = asDate(a.createdAt)?.getTime() || 0;
      const db2 = asDate(b.createdAt)?.getTime() || 0;
      return db2 - da;
    })[0] || {};

    const name = (p.full_name || latest.customerName || "").trim();
    const phone = (p.phone || latest.customerPhone || "").trim();
    const email = (p.email || latest.customerEmail || "").trim();

    return {
      id: p.id || ("guest:" + (digitsOf(phone) || email || Math.random().toString(36).slice(2))),
      name,
      phone,
      email,
      createdAt: p.created_at || firstOrder || null,
      role: g.profile ? (p.role || "customer") : "guest",
      registered: !!g.profile,
      orderCount: count,
      totalSpent: spent,
      aov: count ? Math.round(spent / count) : 0,
      lastOrder
    };
  })
  .sort((a, b) => b.totalSpent - a.totalSpent);
}

/* ------------------- category select (products) ------------------- */
function renderProductCategoryOptions() {
  const sel = $("#pcat");
  if (!sel) return;
  const current = sel.value;
  const signature = state.categories.map((c) => c.id + ":" + (c.name || "")).join("|");
  if (sel.dataset.signature === signature) return;

  sel.innerHTML = `<option value="">— none —</option>` +
    state.categories.map((c) => `<option value="${esc(c.id)}">${esc(c.name || c.slug || "")}</option>`).join("");
  sel.dataset.signature = signature;
  if (current) sel.value = current;
}

/* ------------------------- categories ------------------------- */
function renderCategories() {
  const countEl = $("#categoryCount");
  if (countEl) countEl.textContent = String(state.categories.length);
  const body = $("#categoryRows");
  if (!body) return;

  body.innerHTML = state.categories.map((c) => {
    const used = state.products.filter((p) => p.category_id && p.category_id === c.id).length;
    return `<tr>
      <td><span class="who">${esc(c.name || "—")}</span><span class="small">${esc(c.image_url || "no image")}</span></td>
      <td class="code">${esc(c.slug || "—")}</td>
      <td class="num">${used}</td>
      <td>${Number(c.sort_order) || 0}</td>
      <td><span class="status ${c.active === false ? "Cancelled" : "Delivered"}">${c.active === false ? "inactive" : "active"}</span></td>
      <td><div class="row-actions">
        <button class="btn ghost tiny" data-cat-edit="${esc(c.id)}" type="button">Edit</button>
        <button class="btn ghost tiny" data-cat-del="${esc(c.id)}" type="button">Delete</button>
      </div></td>
    </tr>`;
  }).join("");

  const empty = $("#categoriesEmpty");
  if (empty) {
    empty.hidden = state.categories.length > 0;
    if (state.panelErrors.categories) empty.textContent = "Categories could not be loaded: " + state.panelErrors.categories;
    else empty.textContent = "No categories yet.";
  }

  $$("[data-cat-edit]").forEach((btn) => btn.addEventListener("click", () => {
    const cat = state.categories.find((c) => c.id === btn.dataset.catEdit);
    if (cat) enterCategoryEdit(cat);
  }));

  $$("[data-cat-del]").forEach((btn) => btn.addEventListener("click", async () => {
    const cat = state.categories.find((c) => c.id === btn.dataset.catDel);
    if (!cat) return;
    const used = state.products.filter((p) => p.category_id === cat.id).length;
    const warn = used ? `\n\n${used} product(s) will lose this category (set to none).` : "";
    if (!confirm(`Delete category "${cat.name}"?${warn}`)) return;
    try {
      const { error } = await db.from("categories").delete().eq("id", cat.id);
      if (error) throw error;
      if (state.editingCategoryId === cat.id) exitCategoryEdit();
      await loadCategories(); await loadProductsSafe(); renderAll();
      flash("#categoryMsg", "ok", "Category deleted.");
    } catch (err) {
      flash("#categoryMsg", "err", "Delete failed: " + err.message);
    }
  }));
}

function enterCategoryEdit(cat) {
  state.editingCategoryId = cat.id;
  $("#cname").value = cat.name || "";
  $("#cslug").value = cat.slug || "";
  $("#cimg").value = cat.image_url || "";
  $("#csort").value = cat.sort_order != null ? Number(cat.sort_order) : "";
  $("#catActive").checked = cat.active !== false;
  const btn = $("#saveCategory");
  if (btn) btn.textContent = "Update category";
  const title = $("#categoryFormTitle");
  if (title) title.textContent = "Edit category";
  flash("#categoryMsg", "", "Editing: " + (cat.name || ""));
}

function exitCategoryEdit() {
  state.editingCategoryId = null;
  const btn = $("#saveCategory");
  if (btn) btn.textContent = "Add category";
  const title = $("#categoryFormTitle");
  if (title) title.textContent = "Add category";
}

async function submitCategory(e) {
  e.preventDefault();
  const name = $("#cname").value.trim();
  if (!name) return;
  const slugInput = $("#cslug").value.trim();
  const row = {
    name,
    slug: slugInput || catSlug(name),
    image_url: $("#cimg").value.trim() || null,
    sort_order: $("#csort").value === "" ? 0 : Math.round(Number($("#csort").value) || 0),
    active: $("#catActive").checked
  };

  try {
    if (state.editingCategoryId) {
      const { error } = await db.from("categories").update(row).eq("id", state.editingCategoryId);
      if (error) throw error;
      flash("#categoryMsg", "ok", "Category updated.");
      exitCategoryEdit();
    } else {
      const { error } = await db.from("categories").insert(row);
      if (error) throw error;
      flash("#categoryMsg", "ok", "Category added.");
    }
    $("#categoryForm").reset();
    $("#catActive").checked = true;
    await loadCategories(); await loadProductsSafe(); renderAll();
  } catch (err) {
    flash("#categoryMsg", "err", "Save failed: " + err.message);
  }
}

/* ------------------------- coupons ------------------------- */
function renderCoupons() {
  const countEl = $("#couponCount");
  if (countEl) countEl.textContent = String(state.coupons.length);
  const body = $("#couponRows");
  if (!body) return;

  body.innerHTML = state.coupons.map((c) => {
    const expired = c.expires_at && new Date(c.expires_at).getTime() < Date.now();
    const statusClass = c.active === false || expired ? "Cancelled" : "Delivered";
    const statusText = c.active === false ? "inactive" : (expired ? "expired" : "active");
    return `<tr>
      <td><span class="code-pill">${esc(c.code)}<button class="copy" type="button" data-copy="${esc(c.code)}" title="Copy code">copy</button></span></td>
      <td class="small">${esc(c.type)}</td>
      <td class="num">${c.type === "percent" ? (Number(c.value) || 0) + "%" : money(c.value)}</td>
      <td class="num">${money(c.min_order)}</td>
      <td>${Number(c.used_count) || 0}${c.max_uses != null ? " / " + Number(c.max_uses) : " / ∞"}</td>
      <td class="small">${c.expires_at ? fmtDate(c.expires_at) : "never"}</td>
      <td><span class="status ${statusClass}">${statusText}</span></td>
      <td><div class="row-actions">
        <button class="btn ghost tiny" type="button" data-coupon-toggle="${esc(c.id)}">${c.active === false ? "Enable" : "Disable"}</button>
        <button class="btn ghost tiny" type="button" data-coupon-edit="${esc(c.id)}">Edit</button>
        <button class="btn ghost tiny${guardClass()}" type="button" data-coupon-del="${esc(c.id)}" ${guardDelete()}>Delete</button>
      </div></td>
    </tr>`;
  }).join("");

  const empty = $("#couponsEmpty");
  if (empty) {
    empty.hidden = state.coupons.length > 0;
    if (state.panelErrors.coupons) empty.textContent = "Coupons table not ready — run supabase/admin-panel.sql. (" + state.panelErrors.coupons + ")";
    else empty.textContent = "No coupons yet.";
  }

  $$("[data-copy]").forEach((btn) => btn.addEventListener("click", async () => {
    const ok = await copyText(btn.dataset.copy);
    flash("#couponMsg", ok ? "ok" : "err", ok ? "Copied " + btn.dataset.copy + " to clipboard." : "Could not copy — select the code manually.");
  }));

  $$("[data-coupon-edit]").forEach((btn) => btn.addEventListener("click", () => {
    const c = state.coupons.find((x) => x.id === btn.dataset.couponEdit);
    if (c) enterCouponEdit(c);
  }));

  $$("[data-coupon-toggle]").forEach((btn) => btn.addEventListener("click", async () => {
    const c = state.coupons.find((x) => x.id === btn.dataset.couponToggle);
    if (!c) return;
    const next = c.active === false;
    try {
      const { error } = await db.from("coupons").update({ active: next }).eq("id", c.id);
      if (error) throw error;
      c.active = next;
      renderCoupons(); renderKpis();
      flash("#couponMsg", "ok", "Coupon " + (next ? "enabled" : "disabled") + ".");
    } catch (err) {
      flash("#couponMsg", "err", "Update failed: " + err.message);
    }
  }));

  $$("[data-coupon-del]").forEach((btn) => btn.addEventListener("click", async () => {
    if (!state.canManage) { toast(STAFF_LOCK_TIP, "err"); return; }
    const c = state.coupons.find((x) => x.id === btn.dataset.couponDel);
    if (!c) return;
    if (!confirm(`Delete coupon "${c.code}"?`)) return;
    try {
      const { error } = await db.from("coupons").delete().eq("id", c.id);
      if (error) throw error;
      if (state.editingCouponId === c.id) exitCouponEdit();
      await loadCoupons(); renderAll();
      flash("#couponMsg", "ok", "Coupon deleted.");
    } catch (err) {
      flash("#couponMsg", "err", "Delete failed: " + err.message);
    }
  }));
}

function enterCouponEdit(c) {
  state.editingCouponId = c.id;
  $("#ccode").value = c.code || "";
  $("#ctype").value = c.type === "fixed" ? "fixed" : "percent";
  $("#cvalue").value = c.value != null ? Number(c.value) : "";
  $("#cmin").value = c.min_order != null ? Number(c.min_order) : "";
  $("#cmax").value = c.max_uses != null ? Number(c.max_uses) : "";
  $("#cexp").value = c.expires_at ? new Date(c.expires_at).toISOString().slice(0, 10) : "";
  $("#couponActive").checked = c.active !== false;
  const btn = $("#saveCoupon");
  if (btn) btn.textContent = "Update coupon";
  const title = $("#couponFormTitle");
  if (title) title.textContent = "Edit coupon";
  flash("#couponMsg", "", "Editing: " + (c.code || ""));
}

function exitCouponEdit() {
  state.editingCouponId = null;
  const btn = $("#saveCoupon");
  if (btn) btn.textContent = "Add coupon";
  const title = $("#couponFormTitle");
  if (title) title.textContent = "Add coupon";
}

async function submitCoupon(e) {
  e.preventDefault();
  const code = $("#ccode").value.trim().toUpperCase();
  const type = $("#ctype").value === "fixed" ? "fixed" : "percent";
  const value = Number($("#cvalue").value);
  if (!code) return;
  if (!Number.isFinite(value) || value < 0) { flash("#couponMsg", "err", "Value must be a number ≥ 0."); return; }

  const maxRaw = $("#cmax").value.trim();
  const expRaw = $("#cexp").value.trim();
  const row = {
    code,
    type,
    value,
    min_order: $("#cmin").value.trim() === "" ? 0 : Number($("#cmin").value) || 0,
    max_uses: maxRaw === "" ? null : Math.max(1, Math.round(Number(maxRaw) || 1)),
    expires_at: expRaw ? new Date(expRaw + "T23:59:59").toISOString() : null,
    active: $("#couponActive").checked
  };

  try {
    if (state.editingCouponId) {
      const { error } = await db.from("coupons").update(row).eq("id", state.editingCouponId);
      if (error) throw error;
      flash("#couponMsg", "ok", "Coupon updated.");
      exitCouponEdit();
    } else {
      const { error } = await db.from("coupons").insert(row);
      if (error) throw error;
      flash("#couponMsg", "ok", "Coupon added.");
    }
    $("#couponForm").reset();
    $("#couponActive").checked = true;
    await loadCoupons(); renderAll();
  } catch (err) {
    flash("#couponMsg", "err", "Save failed: " + err.message);
  }
}

async function runCouponCheck(e) {
  e.preventDefault();
  const code = $("#checkCode").value.trim();
  const subtotal = Number($("#checkSubtotal").value) || 0;
  if (!code) { flash("#couponCheckMsg", "err", "Enter a code to validate."); return; }

  flash("#couponCheckMsg", "", "Checking…");
  try {
    const { data, error } = await db.rpc("coupon_check", { p_code: code, p_subtotal: subtotal });
    if (error) throw error;
    const r = data || {};
    const isValid = r.valid === true || r.ok === true;
    if (isValid) {
      const off = r.type === "percent" ? (Number(r.value) || 0) + "%" : money(r.value);
      flash("#couponCheckMsg", "ok", `✓ ${r.code} valid · ${off} off · discount ${money(r.discount)}${r.message ? " · " + r.message : ""}`);
    } else {
      flash("#couponCheckMsg", "err", "✕ " + (r.message || "Coupon not valid"));
    }
  } catch (err) {
    flash("#couponCheckMsg", "err", "coupon_check failed: " + err.message + " (run supabase/admin-panel.sql)");
  }
}

/* ------------------------- customers ------------------------- */
/* ------------------------- customers: pager ------------------------- */
function renderCustomerPager(total, totalPages, pageSize) {
  const box = $("#customerPager");
  if (!box) return;
  if (total <= pageSize) {
    box.innerHTML = total ? `<span class="pager-info">সব ${total} জন দেখানো হচ্ছে</span>` : "";
    return;
  }
  const page = state.customerPage || 1;
  const from = (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  box.innerHTML =
    `<span class="pager-info">${from}–${to} / ${total} জন · পেজ ${page} / ${totalPages}</span>` +
    `<button class="btn ghost tiny" type="button" data-crm-page="prev"${page <= 1 ? " disabled" : ""}>‹ Prev</button>` +
    `<button class="btn ghost tiny" type="button" data-crm-page="next"${page >= totalPages ? " disabled" : ""}>Next ›</button>`;

  box.querySelectorAll("[data-crm-page]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const dir = btn.dataset.crmPage;
      state.customerPage = (state.customerPage || 1) + (dir === "next" ? 1 : -1);
      renderCustomers();
      const panel = $("#tab-customers");
      if (panel) panel.scrollIntoView({ block: "start", behavior: "smooth" });
    });
  });
}

function renderCustomers() {
  const body = $("#customerRows");
  if (!body) return;
  const q = state.customerSearch;
  const now = Date.now();
  const rows = state.customers.filter((c) => {
    if (q && ![c.name, c.phone, c.email].join(" ").toLowerCase().includes(q)) return false;
    if (state.customerFilter === "top") return c.totalSpent > 0;
    if (state.customerFilter === "repeat") return c.orderCount >= 2;
    if (state.customerFilter === "inactive") {
      if (!c.lastOrder) return true;
      return now - c.lastOrder.getTime() > 30 * 24 * 60 * 60 * 1000;
    }
    return true;
  });

  /* ২৫ জন করে পেজ — একসাথে সব রো DOM-এ বসে না, তাই দ্রুত ও হালকা */
  const pageSize = state.customerPageSize || 25;
  const totalPages = Math.max(1, Math.ceil(rows.length / pageSize));
  if (state.customerPage > totalPages) state.customerPage = totalPages;
  if (state.customerPage < 1) state.customerPage = 1;
  const pageRows = rows.slice((state.customerPage - 1) * pageSize, state.customerPage * pageSize);

  body.innerHTML = pageRows.map((c) => `<tr class="crm-row" data-crm-user="${esc(c.id)}" title="Open CRM drawer">
      <td><span class="who">${esc(c.name || "—")}</span><span class="small">${esc(c.role)}</span></td>
      <td>${esc(c.phone || "—")}</td>
      <td class="small">${esc(c.email || "—")}</td>
      <td class="num">${c.orderCount}</td>
      <td class="num">${money(c.totalSpent)}</td>
      <td class="small">${c.lastOrder ? fmtDate(c.lastOrder) : "—"}</td>
      <td class="small">${fmtDate(c.createdAt)}</td>
    </tr>`).join("");

  /* CRM module (admin-crm.js) reads the same aggregate + drives the chips */
  window.ShopNozAdminCustomers = {
    list: () => state.customers,
    setFilter: (key) => {
      state.customerFilter = key || "all";
      state.customerPage = 1;
      renderCustomers();
    }
  };

  const countEl = $("#customerCount");
  if (countEl) countEl.textContent = String(rows.length);

  renderCustomerPager(rows.length, totalPages, pageSize);
  const empty = $("#customersEmpty");
  if (empty) {
    empty.hidden = rows.length > 0;
    if (state.panelErrors.profiles) empty.textContent = "Profiles could not be loaded: " + state.panelErrors.profiles;
    else empty.textContent = "No customers yet.";
  }
}

/* ------------------------- reviews: ADD ------------------------- */
function rvEl(id) { return document.getElementById(id); }

function openReviewModal() {
  const m = rvEl("reviewModal");
  if (!m) return;

  /* পণ্যের তালিকা ভরি */
  const sel = rvEl("rvProduct");
  if (sel) {
    const opts = ['<option value="">— পণ্য বাছুন —</option>']
      .concat((state.products || []).map((p) =>
        `<option value="${esc(p.id)}">${esc(p.name)}</option>`));
    sel.innerHTML = opts.join("");
  }

  if (rvEl("rvName")) rvEl("rvName").value = "";
  if (rvEl("rvComment")) rvEl("rvComment").value = "";
  if (rvEl("rvRating")) rvEl("rvRating").value = "5";
  if (rvEl("rvApproved")) rvEl("rvApproved").checked = true;
  const msg = rvEl("rvMsg");
  if (msg) { msg.className = "msg span2"; msg.textContent = ""; }

  m.hidden = false;
  setTimeout(() => rvEl("rvName")?.focus(), 60);
}

function closeReviewModal() {
  const m = rvEl("reviewModal");
  if (m) m.hidden = true;
}

async function submitReview(e) {
  e.preventDefault();
  const msg = rvEl("rvMsg");
  const setMsg = (kind, text) => {
    if (!msg) return;
    msg.className = "msg span2 " + (kind || "");
    msg.textContent = text || "";
  };

  const productId = rvEl("rvProduct")?.value || "";
  const name = (rvEl("rvName")?.value || "").trim();
  const rating = Number(rvEl("rvRating")?.value) || 5;
  const comment = (rvEl("rvComment")?.value || "").trim();
  const approved = !!rvEl("rvApproved")?.checked;

  if (!productId) return setMsg("err", "কোন পণ্যের রিভিউ সেটা বাছুন।");
  if (!comment) return setMsg("err", "রিভিউর লেখা দিন।");

  const row = {
    product_id: productId,
    name: name || "Customer",
    rating: Math.max(1, Math.min(5, rating)),
    comment,
    approved
  };

  setMsg("", "সেভ হচ্ছে…");
  try {
    const { error } = await db.from("reviews").insert(row);
    if (error) throw error;

    closeReviewModal();
    await loadReviews();
    renderReviews();
    document.dispatchEvent(new CustomEvent("admin:toast", {
      detail: { text: "রিভিউ যোগ হয়েছে।", kind: "ok" }
    }));
  } catch (err) {
    const raw = String(err && err.message || err);
    setMsg("err",
      /row-level security|permission|403/i.test(raw)
        ? "অনুমতি নেই (RLS) — supabase/fix-admin-anon-policies.sql রান করুন।"
        : "সেভ হয়নি: " + raw);
  }
}

function bindReviewAdd() {
  const m = rvEl("reviewModal");
  if (!m || m.dataset.bound) return;
  m.dataset.bound = "1";

  document.getElementById("addReviewBtn")?.addEventListener("click", openReviewModal);
  m.querySelectorAll("[data-rv-close]").forEach((b) => b.addEventListener("click", closeReviewModal));
  m.addEventListener("click", (e) => { if (e.target === m) closeReviewModal(); });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !m.hidden) closeReviewModal();
  });
  document.getElementById("reviewForm")?.addEventListener("submit", submitReview);
}

/* ------------------------- reviews ------------------------- */
function renderReviews() {
  const body = $("#reviewRows");
  if (!body) return;

  const rows = state.reviews.filter((r) => {
    if (state.reviewFilter === "approved") return r.approved === true;
    if (state.reviewFilter === "pending") return r.approved !== true;
    return true;
  });

  body.innerHTML = rows.map((r) => {
    const product = state.products.find((p) => p.id === r.product_id);
    const stars = Math.max(0, Math.min(5, Number(r.rating) || 0));
    return `<tr>
      <td><span class="who">${esc(product ? product.name : "—")}</span><span class="small">${esc(r.name || "anonymous")}</span></td>
      <td><span class="rating">${"★".repeat(stars)}<span class="off">${"★".repeat(5 - stars)}</span></span></td>
      <td class="comment small">${esc(r.comment || "")}</td>
      <td><span class="status ${r.approved ? "Delivered" : "Pending"}">${r.approved ? "approved" : "pending"}</span></td>
      <td class="small">${fmtDate(r.created_at)}</td>
      <td><div class="row-actions">
        <button class="btn ghost tiny" type="button" data-review-approve="${esc(r.id)}">${r.approved ? "Unapprove" : "Approve"}</button>
        <button class="btn ghost tiny" type="button" data-review-del="${esc(r.id)}">Delete</button>
      </div></td>
    </tr>`;
  }).join("");

  const countEl = $("#reviewCount");
  if (countEl) countEl.textContent = String(rows.length);
  const empty = $("#reviewsEmpty");
  if (empty) empty.hidden = rows.length > 0;

  $$("[data-review-approve]").forEach((btn) => btn.addEventListener("click", async () => {
    const r = state.reviews.find((x) => String(x.id) === btn.dataset.reviewApprove);
    if (!r) return;
    const next = r.approved !== true;
    try {
      const { error } = await db.from("reviews").update({ approved: next }).eq("id", r.id);
      if (error) throw error;
      r.approved = next;
      renderReviews();
    } catch (err) {
      alert("Update failed: " + err.message);
    }
  }));

  $$("[data-review-del]").forEach((btn) => btn.addEventListener("click", async () => {
    const r = state.reviews.find((x) => String(x.id) === btn.dataset.reviewDel);
    if (!r) return;
    if (!confirm("Delete this review?")) return;
    try {
      const { error } = await db.from("reviews").delete().eq("id", r.id);
      if (error) throw error;
      state.reviews = state.reviews.filter((x) => x.id !== r.id);
      renderReviews();
    } catch (err) {
      alert("Delete failed: " + err.message);
    }
  }));
}

/* ------------------- payment accounts (settings) ------------------- */
const isMissingTable = (err) => !!err && (
  err.code === "PGRST205" || err.code === "42P01" ||
  /could not find the table|relation .* does not exist|schema cache/i.test(String(err.message || ""))
);

async function loadPaymentAccounts() {
  try {
    const { data, error } = await db
      .from("payment_accounts")
      .select("id,method,number,account_type,instructions,active,created_at")
      .order("method", { ascending: true });
    if (error) throw error;
    state.paymentAccounts = data || [];
    delete state.panelErrors.paymentAccounts;
  } catch (err) {
    state.paymentAccounts = [];
    state.panelErrors.paymentAccounts = err.message || "load failed";
    console.warn("payment_accounts load failed:", state.panelErrors.paymentAccounts);
  }
  renderPaymentAccounts();
}

function renderPaymentAccounts() {
  const body = $("#payAccountRows");
  const setup = $("#payAccSetup");
  const missing = !!state.panelErrors.paymentAccounts;

  if (setup) {
    setup.hidden = !missing;
    if (missing) setup.textContent = "payment_accounts টেবিল পাওয়া যায়নি — supabase/feat-cod-payments.sql রান করুন।";
  }
  if (!body) return;

  body.innerHTML = state.paymentAccounts.map((a) => `<tr>
      <td><span class="who">${esc(String(a.method || "").toUpperCase())}</span><span class="small">${esc(a.account_type || "personal")}</span></td>
      <td class="code">${esc(a.number || "—")}</td>
      <td class="small">${esc(a.account_type || "—")}</td>
      <td class="small">${esc(a.instructions || "—")}</td>
      <td><span class="status ${a.active === false ? "Cancelled" : "Delivered"}">${a.active === false ? "inactive" : "active"}</span></td>
      <td><div class="row-actions">
        <button class="btn ghost tiny" type="button" data-pa-edit="${esc(a.id)}">Edit</button>
        <button class="btn ghost tiny${guardClass()}" type="button" data-pa-del="${esc(a.id)}" ${guardDelete()}>Delete</button>
      </div></td>
    </tr>`).join("");

  const empty = $("#payAccountsEmpty");
  if (empty) {
    empty.hidden = state.paymentAccounts.length > 0;
    empty.textContent = missing ? "Table not ready — supabase/feat-cod-payments.sql রান করুন।" : "No payment accounts.";
  }
  const countEl = $("#payAccountsEmpty");
  if (countEl && missing) countEl.hidden = false;

  $$("[data-pa-edit]").forEach((btn) => btn.addEventListener("click", () => {
    const acc = state.paymentAccounts.find((x) => String(x.id) === btn.dataset.paEdit);
    if (acc) enterPayAccountEdit(acc);
  }));

  $$("[data-pa-del]").forEach((btn) => btn.addEventListener("click", async () => {
    if (!state.canManage) { toast(STAFF_LOCK_TIP, "err"); return; }
    const acc = state.paymentAccounts.find((x) => String(x.id) === btn.dataset.paDel);
    if (!acc) return;
    if (!confirm(`Delete the ${String(acc.method || "").toUpperCase()} account ${acc.number || ""}?`)) return;
    try {
      const { error } = await db.from("payment_accounts").delete().eq("id", acc.id);
      if (error) throw error;
      await loadPaymentAccounts();
      bus("admin:payment-accounts");
      flash("#payAccountMsg", "ok", "Payment account deleted.");
    } catch (err) {
      flash("#payAccountMsg", "err", "Delete failed: " + err.message);
    }
  }));
}

/* ------------------------------------------------------------
   একসাথে একাধিক পেমেন্ট নম্বর যোগ
   ------------------------------------------------------------ */
function paRowHtml() {
  return `<div class="pa-row">
    <select data-pa-f="method" aria-label="Method">
      <option value="bkash">bkash</option>
      <option value="nagad">nagad</option>
    </select>
    <input data-pa-f="number" placeholder="01712345678" inputmode="numeric" autocomplete="off" aria-label="Number">
    <input data-pa-f="type" placeholder="personal / agent / merchant" aria-label="Account type">
    <button type="button" class="pa-row-x" data-pa-row-x title="সরান" aria-label="Remove row">&times;</button>
  </div>`;
}

function addPayRow() {
  const box = $("#paExtraRows");
  if (!box) return;
  box.insertAdjacentHTML("beforeend", paRowHtml());
  const rows = box.querySelectorAll(".pa-row");
  const last = rows[rows.length - 1];
  if (last) {
    const inp = last.querySelector('[data-pa-f="number"]');
    if (inp) inp.focus();
  }
}

function clearPayRows() {
  const box = $("#paExtraRows");
  if (box) box.innerHTML = "";
}

/* মূল ঘর + এক্সট্রা রো — যেগুলোতে নম্বর আছে সেগুলোই নেওয়া হয় */
function collectPayRows() {
  const out = [];
  const seen = new Set();

  const push = (method, number, type) => {
    const num = String(number || "").replace(/[^\d+]/g, "").trim();
    if (!num) return;
    if (seen.has(num)) return;            /* একই নম্বর দুইবার নয় */
    seen.add(num);
    out.push({
      method: method === "nagad" ? "nagad" : "bkash",
      number: num,
      account_type: String(type || "").trim() || "personal",
      instructions: ($("#paInstructions") ? $("#paInstructions").value.trim() : "") || null,
      active: $("#paActive") ? $("#paActive").checked : true
    });
  };

  push($("#paMethod") ? $("#paMethod").value : "bkash",
       $("#paNumber") ? $("#paNumber").value : "",
       $("#paType") ? $("#paType").value : "");

  $$("#paExtraRows .pa-row").forEach((row) => {
    push(row.querySelector('[data-pa-f="method"]')?.value || "bkash",
         row.querySelector('[data-pa-f="number"]')?.value || "",
         row.querySelector('[data-pa-f="type"]')?.value || "");
  });

  return out;
}

function bindPayRowRemove() {
  const box = $("#paExtraRows");
  if (!box || box.dataset.bound) return;
  box.dataset.bound = "1";
  box.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-pa-row-x]");
    if (!btn) return;
    const row = btn.closest(".pa-row");
    if (row) row.remove();
  });
}

function enterPayAccountEdit(acc) {
  state.editingPayAccountId = acc.id;
  clearPayRows();
  if ($("#paMethod")) $("#paMethod").value = acc.method === "nagad" ? "nagad" : "bkash";
  if ($("#paNumber")) $("#paNumber").value = acc.number || "";
  if ($("#paType")) $("#paType").value = acc.account_type || "";
  if ($("#paInstructions")) $("#paInstructions").value = acc.instructions || "";
  if ($("#paActive")) $("#paActive").checked = acc.active !== false;
  if ($("#savePayAccount")) $("#savePayAccount").textContent = "Update account";
  if ($("#payAccFormTitle")) $("#payAccFormTitle").textContent = "Edit payment account";
  if ($("#cancelPayAccount")) $("#cancelPayAccount").hidden = false;
  flash("#payAccountMsg", "", "Editing: " + String(acc.method || "").toUpperCase() + " " + (acc.number || ""));
}

function exitPayAccountEdit() {
  state.editingPayAccountId = null;
  if ($("#payAccountForm")) $("#payAccountForm").reset();
  clearPayRows();
  if ($("#paActive")) $("#paActive").checked = true;
  if ($("#savePayAccount")) $("#savePayAccount").textContent = "Add account";
  if ($("#payAccFormTitle")) $("#payAccFormTitle").textContent = "Payment accounts";
  if ($("#cancelPayAccount")) $("#cancelPayAccount").hidden = true;
}

async function submitPayAccount(e) {
  e.preventDefault();

  /* ---- সম্পাদনার সময় একটাই রো ---- */
  if (state.editingPayAccountId) {
    const rowsE = collectPayRows();
    const row = rowsE[0];
    if (!row) { flash("#payAccountMsg", "err", "Number লিখুন।"); return; }

    flash("#payAccountMsg", "", "Saving…");
    try {
      const { error } = await db.from("payment_accounts").update(row).eq("id", state.editingPayAccountId);
      if (error) throw error;
      flash("#payAccountMsg", "ok", "Payment account updated.");
      exitPayAccountEdit();
      await loadPaymentAccounts();
      bus("admin:payment-accounts");
    } catch (err) {
      const hint = isMissingTable(err) ? " (supabase/feat-cod-payments.sql রান করুন)" : "";
      flash("#payAccountMsg", "err", "Update failed: " + err.message + hint);
    }
    return;
  }

  /* ---- নতুন: একসাথে যত রো আছে ---- */
  const rows = collectPayRows();
  if (!rows.length) {
    flash("#payAccountMsg", "err", "কমপক্ষে একটা নম্বর দিন।");
    const first = $("#paNumber");
    if (first) first.focus();
    return;
  }

  flash("#payAccountMsg", "", rows.length > 1 ? rows.length + "টা নম্বর সেভ হচ্ছে…" : "Saving…");
  try {
    const { data, error } = await db.from("payment_accounts").insert(rows).select("id");
    if (error) throw error;
    const n = Array.isArray(data) ? data.length : rows.length;
    flash("#payAccountMsg", "ok",
      n > 1 ? "✓ " + n + "টা নম্বর যোগ হয়েছে।" : "✓ Payment account যোগ হয়েছে।");
    exitPayAccountEdit();
    await loadPaymentAccounts();
    bus("admin:payment-accounts");
  } catch (err) {
    const hint = isMissingTable(err) ? " (supabase/feat-cod-payments.sql রান করুন)" : "";
    flash("#payAccountMsg", "err", "Save failed: " + err.message + hint);
  }
}

/* ------------------------- settings ------------------------- */
async function submitSettings(e) {
  e.preventDefault();
  const form = e.target;
  const key = form.dataset.key;
  const value = {};
  $$("[data-field]", form).forEach((input) => {
    const field = input.dataset.field;
    const type = input.dataset.type;
    if (type === "bool") value[field] = input.checked;
    else if (type === "number") value[field] = input.value.trim() === "" ? 0 : Number(input.value) || 0;
    else value[field] = input.value.trim();
  });

  const msgSel = "#msg-" + key;
  flash(msgSel, "", "Saving…");
  try {
    const { error } = await db
      .from("site_settings")
      .upsert({ key, value, updated_at: new Date().toISOString() }, { onConflict: "key" });
    if (error) throw error;
    state.settings[key] = value;

    /* নোটিশ বদলালে স্টোরফ্রন্টের ক্যাশে সাফ করি — নাহলে Owner
       সেভ করে সাইটে গিয়ে পুরনো অবস্থাই দেখবেন */
    if (key === "notice") {
      try { localStorage.removeItem("shopnoz_notice_cache_v1"); } catch (e) { /* ignore */ }
    }

    flash(msgSel, "ok", key + " settings saved · " + new Date().toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }));
  } catch (err) {
    flash(msgSel, "err", "Save failed: " + err.message);
  }
}

/* ------------------------- shared helpers ------------------------- */
function flash(sel, kind, text) {
  const el = $(sel);
  if (!el) return;
  el.className = "msg" + (kind ? " " + kind : "");
  el.textContent = text || "";
}

async function copyText(text) {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(String(text));
      return true;
    }
  } catch (e) { /* fallback নিচে */ }

  try {
    const ta = document.createElement("textarea");
    ta.value = String(text);
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch (e) {
    return false;
  }
}

/* product list শুধু রিফ্রেশ করা (categories বদলালে count বদলায়) */
async function loadProductsSafe() {
  try {
    const { data, error } = await fetchProducts();
    if (error) throw error;
    state.products = (data || []).map(mapProductRow);
  } catch (err) {
    console.warn("products refresh failed:", err.message);
  }
}

/* ------------------------- bindings ------------------------- */
function bindPanels() {
  $("#categoryForm")?.addEventListener("submit", submitCategory);
  $("#couponForm")?.addEventListener("submit", submitCoupon);
  $("#couponCheckForm")?.addEventListener("submit", runCouponCheck);

  $$(".settings-form").forEach((form) => form.addEventListener("submit", submitSettings));

  /* Hero → Reset: লেখা খালি + সব “দেখাবে” টিক ফিরিয়ে আনা */
  $("#heroResetBtn")?.addEventListener("click", () => {
    const form = document.querySelector('.settings-form[data-key="hero"]');
    if (!form) return;
    form.querySelectorAll("[data-field]").forEach((el) => {
      if (el.dataset.type === "bool") el.checked = true;
      else el.value = "";
    });
    const msg = document.getElementById("msg-hero");
    if (msg) {
      msg.className = "msg span2";
      msg.textContent = "ডিফল্টে ফেরানো হয়েছে — Save hero চাপলে সাইটেও ফিরবে।";
    }
  });

  $("#customerSearch")?.addEventListener("input", (e) => {
    state.customerSearch = e.target.value.toLowerCase().trim();
    state.customerPage = 1;
    renderCustomers();
  });

  bindReviewAdd();

  $$("[data-review-filter]").forEach((btn) => btn.addEventListener("click", () => {
    $$("[data-review-filter]").forEach((b) => b.classList.toggle("active", b === btn));
    state.reviewFilter = btn.dataset.reviewFilter;
    renderReviews();
  }));

  /* payment accounts card (Settings) */
  $("#payAccountForm")?.addEventListener("submit", submitPayAccount);
  $("#paAddRow")?.addEventListener("click", addPayRow);
  bindPayRowRemove();
  $("#cancelPayAccount")?.addEventListener("click", () => {
    exitPayAccountEdit();
    flash("#payAccountMsg", "", "");
  });
}

/* ============================================================
   SEO card (tab-seo) — site_settings.seo read/write
   ------------------------------------------------------------
   admin-content.js-এর submitSeo শুধু ৫টি ফিল্ড লেখে, তাই এই card
   capture-phase-এ নিজেই merge করে সেভ করে (নতুন ফিল্ড clobber হয় না)।
   ============================================================ */
const SEO_CARD_FIELDS = {
  site_title: "#ctSeoTitle",
  meta_description: "#ctSeoDesc",
  og_image: "#ctSeoOg",
  canonical_base: "#ctSeoCanonical",
  robots: "#ctSeoRobots",
  theme_color: "#ctSeoTheme",
  ga4_id: "#ctSeoGa4",
  gtm_id: "#ctSeoGtm",
  pixel_id: "#ctSeoPixel",
  capi_token: "#ctSeoCapi",
  search_console: "#ctSeoSc"
};

let seoCardSnapshot = {};
let seoCardMissingLogged = false;

function seoCardRead() {
  const out = {};
  Object.keys(SEO_CARD_FIELDS).forEach((key) => {
    const input = $(SEO_CARD_FIELDS[key]);
    if (input) out[key] = String(input.value || "").trim();
  });
  if (out.robots !== "noindex,nofollow") out.robots = "index,follow";
  return out;
}

function seoCardChip(on, label) {
  return '<span class="chip ' + (on ? "up" : "warn") + '">' + esc(label) + " " + (on ? "✓" : "✗") + "</span>";
}

/* ------------------------------------------------------------
   অ্যাডমিনে "GA4 ✓" মানে সেটআপ আসলেই ঠিক — শুধু ঘরটা খালি কি না নয়
   ------------------------------------------------------------
   analytics.js স্টোরফ্রন্টে আইডির ফরম্যাট যাচাই করে (G-…, GTM-…, সংখ্যা)।
   admin-এ শুধু খালি/না-খালি দেখালে "ggg" লিখেও ✓ দেখাত, অথচ সাইটে
   কিছুই লোড হত না। এখন একই নিয়মে যাচাই হয়।
   ------------------------------------------------------------ */
const SEO_ID_RULES = {
  ga4_id: /^G-[A-Z0-9]{4,}$/i,
  gtm_id: /^GTM-[A-Z0-9]{4,}$/i,
  pixel_id: /^\d{6,}$/
};

function seoIdValid(key, value) {
  const rule = SEO_ID_RULES[key];
  if (!rule) return !!value;
  return rule.test(String(value || "").trim());
}

function seoCardRenderChips() {
  const host = $("#ctSeoChips");
  if (!host) return;
  const v = seoCardRead();
  const chips = [];
  const bad = [];

  [["ga4_id", "GA4"], ["gtm_id", "GTM"], ["pixel_id", "Pixel"]].forEach(([key, label]) => {
    const raw = String(v[key] || "").trim();
    const ok = seoIdValid(key, raw);
    if (raw && !ok) bad.push(label);
    chips.push(seoCardChip(ok, label));
  });

  if (v.search_console) chips.push('<span class="chip up">Search Console ✓</span>');

  let html = '<span class="chip">সক্রিয় ট্র্যাকিং:</span> ' + chips.join(' <span aria-hidden="true">·</span> ');
  if (bad.length) {
    const example = bad.indexOf("GA4") !== -1 ? "G-XXXXXXXXXX"
      : bad.indexOf("GTM") !== -1 ? "GTM-XXXXXXX" : "1234567890";
    html += '<span class="chip warn" style="margin-left:8px">⚠ ' + esc(bad.join(", ")) +
      " আইডির ফরম্যাট ভুল — সাইটে লোড হবে না (যেমন " + example + ")</span>";
  }
  host.innerHTML = html;
}

function seoCardFill(value) {
  const data = value && typeof value === "object" ? value : {};
  Object.keys(SEO_CARD_FIELDS).forEach((key) => {
    const input = $(SEO_CARD_FIELDS[key]);
    if (!input) return;
    if (key === "robots") {
      input.value = /noindex/i.test(String(data.robots || "")) ? "noindex,nofollow" : "index,follow";
      return;
    }
    if (key === "theme_color" && !data.theme_color) {
      input.value = "#1b0d16";
      return;
    }
    input.value = data[key] == null ? "" : String(data[key]);
  });
  seoCardRenderChips();
}

async function seoCardLoad(client) {
  const conn = client || db;
  if (!conn) return;
  try {
    const { data, error } = await conn.from("site_settings").select("value").eq("key", "seo").limit(1);
    if (error) throw error;
    const value = data && data[0] && data[0].value && typeof data[0].value === "object" ? data[0].value : {};
    seoCardSnapshot = value;
    state.settings.seo = value;
    seoCardFill(value);
  } catch (err) {
    if (isMissingTable(err)) {
      if (!seoCardMissingLogged) {
        seoCardMissingLogged = true;
        console.info("[ShopNoz admin] site_settings.seo নেই — SEO কার্ড নিষ্ক্রিয় (supabase/feat-marketing.sql)।");
      }
      return;
    }
    flash("#ctSeoMsg", "err", "SEO লোড ব্যর্থ: " + (err.message || "unknown"));
  }
}

async function seoCardSubmit(event) {
  event.preventDefault();
  /* admin-content.js-এর পুরোনো submitSeo আর চলবে না (নতুন ফিল্ড clobber করত) */
  event.stopImmediatePropagation();

  const value = Object.assign({}, seoCardSnapshot, seoCardRead());
  flash("#ctSeoMsg", "", "Saving…");
  try {
    const { error } = await db
      .from("site_settings")
      .upsert({ key: "seo", value, updated_at: new Date().toISOString() }, { onConflict: "key" });
    if (error) throw error;
    seoCardSnapshot = value;
    state.settings.seo = value;
    seoCardFill(value);
    flash("#ctSeoMsg", "ok", "SEO সেভ হয়েছে · " + new Date().toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }));
  } catch (err) {
    const hint = isMissingTable(err) ? " (supabase/feat-marketing.sql রান করুন)" : "";
    flash("#ctSeoMsg", "err", "Save failed: " + (err.message || "unknown") + hint);
  }
}

(function bindSeoCard() {
  const form = $("#ctSeoForm");
  if (!form) return;

  form.addEventListener("submit", seoCardSubmit, true);

  Object.keys(SEO_CARD_FIELDS).forEach((key) => {
    const input = $(SEO_CARD_FIELDS[key]);
    if (!input) return;
    const evt = input.tagName === "SELECT" ? "change" : "input";
    input.addEventListener(evt, seoCardRenderChips);
  });

  document.addEventListener("admin:ready", (e) => {
    seoCardLoad((e.detail || {}).db || db);
  });

  document.addEventListener("admin:tab", (e) => {
    const tab = (e.detail || {}).tab;
    if (tab !== "seo") return;
    /* admin-content-এর loadSeo শেষ হওয়ার পরে নিজের ফিল্ডগুলো বসানো হয় */
    setTimeout(() => seoCardLoad(db), 320);
  });

  seoCardRenderChips();
})();

/* ============================================================
   Product editor modal — Add / Edit সব অপশন এক পপআপে
   ============================================================ */

/* ------------------------------------------------------------
   গ্যালারি ফোর্স-সিঙ্ক: state যা-ই থাকুক, #pimg-এ URL থাকলে
   ছবিটা সবসময় দেখাবে (এডিটে ছবি না আসার সমস্যার স্থায়ী সমাধান)
   ------------------------------------------------------------ */
function forceGallerySync() {
  const box = document.getElementById("pGallery");
  if (!box) return;

  const mainUrl = String((document.getElementById("pimg") || {}).value || "").trim();
  const list = [];
  if (mainUrl) list.push(mainUrl);
  (state.pImages || []).forEach((u) => {
    const v = String(u || "").trim();
    if (v && list.indexOf(v) === -1) list.push(v);
  });

  if (!list.length) return; /* সত্যিই কোনো ছবি নেই */
  if (list.length !== (state.pImages || []).length || !state.pImages.length) {
    state.pImages = list;
  }
  /* renderPGallery একটি ব্লক-স্কোপে থাকায় সরাসরি কল করা যায় না —
     রেজিস্ট্রি দিয়ে কল করি */
  try {
    if (window.__snRenderGallery) window.__snRenderGallery();
  } catch (e) {
    console.warn("[ShopNoz] force gallery render failed:", e && e.message);
  }
}

function openProductModal(mode) {
  const modal = document.getElementById("productModal");
  if (!modal) return;
  const title = document.getElementById("snPmTitle");
  if (title) title.textContent = mode === "edit" ? "Edit product" : "Add product";

  const formTitle = document.getElementById("productFormTitle");
  if (formTitle) formTitle.textContent = mode === "edit" ? "Edit product" : "Add product";

  modal.hidden = false;
  modal.classList.add("is-open");
  document.body.classList.add("sn-pm-open");

  const submit = document.getElementById("addProduct");
  if (submit) submit.textContent = mode === "edit" ? "Save changes" : "Add product";

  /* মডাল দৃশ্যমান হওয়ার পর গ্যালারি কয়েক ধাপে ফোর্স-সিঙ্ক */
  [60, 320, 800, 1600].forEach((ms) => {
    setTimeout(() => { try { forceGallerySync(); } catch (e) {} }, ms);
  });

  setTimeout(() => { const first = document.getElementById("pname"); if (first) first.focus(); }, 120);
}

function closeProductModal() {
  const modal = document.getElementById("productModal");
  if (!modal) return;
  modal.classList.remove("is-open");
  modal.hidden = true;
  document.body.classList.remove("sn-pm-open");
}

window.ShopNozProductModal = { open: openProductModal, close: closeProductModal };
window.ShopNozColorSet = (list) => colorSet(list);

document.addEventListener("click", (e) => {
  const t = e.target;
  if (!t) return;

  if (t.closest("#snAddProductBtn")) {
    e.preventDefault();
    try { exitEditMode(); } catch (err) {}
    openProductModal("add");
    return;
  }
  if (t.closest("[data-pm-close]")) {
    e.preventDefault();
    closeProductModal();
  }
});

document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  const modal = document.getElementById("productModal");
  if (modal && !modal.hidden) closeProductModal();
});

/* সেভ সফল হলে পপআপ নিজেই বন্ধ হবে */
(function watchProductSave() {
  const msg = document.getElementById("productMsg");
  if (!msg) return;
  new MutationObserver(() => {
    const ok = msg.classList.contains("ok") && /saved|Added|আপডেট|যোগ/i.test(msg.textContent || "");
    if (ok) setTimeout(closeProductModal, 700);
  }).observe(msg, { attributes: true, childList: true, characterData: true, subtree: true });
})();

/* URL ইনপুটে ছবি লিখলেই গ্যালারিতে দেখা যাবে */
(function bindPimgSync() {
  const input = document.getElementById("pimg");
  if (!input) return;
  input.addEventListener("input", () => { try { forceGallerySync(); } catch (e) {} });
  input.addEventListener("change", () => { try { forceGallerySync(); } catch (e) {} });
})();

window.ShopNozForceGallery = forceGallerySync;
