/* ============================================================
   ShopNoz Admin — ANALYTICS + ABANDONED CARTS
   ------------------------------------------------------------
   #tab-analytics
     · sales_daily(p_days)  → plain-SVG revenue chart (7/30/90)
     · aov_summary()        → orders / revenue / AOV / repeat / new
     · top_products()       → top product table
     · category_revenue()   → category table
    #tab-carts
      · abandoned_carts      → কে কার্টে কী রেখে গেছে + টাইপ করা তথ্য,
                               Call / WhatsApp / Copy / Details।
                               অর্ডার COMPLETE হলে রো-টা মুছে যায় —
                               "recover" বলে কিছু নেই।
   কোনো RPC/টেবিল না থাকলে শুধু setup note — throw করে না।
   ============================================================ */

import { createAdminClient } from "./supabase-client.js";

const TOKEN_KEY = "shopnoz_admin_token";
const SQL_HINT = "analytics RPC নেই — ব্রাউজারেই হিসাব হচ্ছে";
const CART_HINT = "supabase/feat-loyalty-crm.sql রান করুন";

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const money = (n) => "৳" + Number(n || 0).toLocaleString("en-US", { maximumFractionDigits: 2 });
const num = (n) => Number(n || 0).toLocaleString("en-US");

const state = {
  db: null,
  range: 30,
  rangeMode: "days",   /* days | custom */
  from: "",
  to: "",
  daily: [],
  summary: {},
  top: [],
  cats: [],
  missing: { daily: "", summary: "", top: "", cats: "" },
  loaded: false,
  loading: false,

  carts: [],
  cartStage: "all",      /* all | cart | checkout */
  cartRange: "all",      /* all | today | 7 | 30 | stale | custom */
  cartFrom: "",
  cartTo: "",
  cartSearch: "",
  cartsLoaded: false,
  cartMissing: ""
};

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
  return code === "PGRST205" || code === "PGRST202" || code === "42P01" ||
    /could not find the table|relation .* does not exist|function .* does not exist|schema cache/i.test(String(err.message || ""));
}

function setupNote(sel, text) {
  const el = $(sel);
  if (!el) return;
  if (!text) { el.hidden = true; el.innerHTML = ""; return; }
  el.hidden = false;
  el.innerHTML = `<b>Setup দরকার:</b> ${esc(text)}`;
}

function fmtDateTime(v) {
  if (!v) return "—";
  const d = new Date(v);
  if (isNaN(d)) return "—";
  return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short" }) + " · " +
    d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
}

/* ============================================================
   ANALYTICS
   ------------------------------------------------------------
   দুটি পথ:
     1) analytics RPC (sales_daily / aov_summary / top_products /
        category_revenue) থাকলে সেটাই ব্যবহার হয় — দ্রুত।
     2) RPC না থাকলে ব্রাউজারেই orders / order_items / products
        থেকে হিসাব করা হয়। কোনো SQL ছাড়াই প্যানেল কাজ করে।
   ============================================================ */

const DAY_MS = 86400000;
const dayKey = (d) => {
  const x = new Date(d);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
};
const custKey = (o) => {
  const uid = o.user_id ? String(o.user_id) : "";
  if (uid) return "u:" + uid;
  const mail = String(o.email || "").trim().toLowerCase();
  if (mail) return "e:" + mail;
  const ph = String(o.phone || "").replace(/[^0-9]/g, "");
  return ph ? "p:" + ph : "";
};

/* ------------------------------------------------------------
   বিশ্লেষণের সময়সীমা — "শেষ N দিন" অথবা নিজের বাছা তারিখ
   ------------------------------------------------------------ */
function activeWindow() {
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  if (state.rangeMode === "custom") {
    const fromOk = !!state.from && !isNaN(new Date(state.from + "T00:00:00").getTime());
    const toOk   = !!state.to   && !isNaN(new Date(state.to + "T00:00:00").getTime());

    let start, end;
    if (fromOk && toOk) {
      start = new Date(state.from + "T00:00:00").getTime();
      end   = new Date(state.to + "T23:59:59.999").getTime();
      if (end < start) { const t = start; start = new Date(state.to + "T00:00:00").getTime(); end = new Date(state.from + "T23:59:59.999").getTime(); }
    } else if (fromOk) {
      start = new Date(state.from + "T00:00:00").getTime();
      end = Date.now();
    } else if (toOk) {
      /* শুধু শেষ তারিখ দেওয়া — ওই তারিখের শেষ ৩০ দিন ধরা হল */
      end = new Date(state.to + "T23:59:59.999").getTime();
      start = new Date(state.to + "T00:00:00").getTime() - 29 * DAY_MS;
    } else {
      start = today.getTime() - 29 * DAY_MS;
      end = Date.now();
    }

    const days = Math.max(1, Math.min(400, Math.floor((end - start) / DAY_MS) + 1));
    return { start, end, days, custom: true };
  }

  const days = Math.max(1, Math.min(400, Number(state.range) || 30));
  return {
    start: today.getTime() - (days - 1) * DAY_MS,
    end: Date.now(),
    days,
    custom: false
  };
}

/* KPI লেবেলে কত দিনের হিসাব সেটা দেখানো */
function rangeLabel() {
  const w = activeWindow();
  if (!w.custom) return w.days + "d";
  const f = new Date(w.start).toLocaleDateString("en-GB", { day: "2-digit", month: "short" });
  const t = new Date(w.end).toLocaleDateString("en-GB", { day: "2-digit", month: "short" });
  return f + " – " + t;
}

/* RPC ছাড়া টেবিল থেকে সব হিসাব */
async function computeAnalyticsFromTables(db) {
  const ordersRes = await db
    .from("orders")
    .select("id,created_at,total,status,user_id,email,phone")
    .order("created_at", { ascending: false })
    .limit(20000);
  if (ordersRes.error) throw ordersRes.error;

  const orders = (Array.isArray(ordersRes.data) ? ordersRes.data : [])
    .filter((o) => String(o.status || "") !== "cancelled")
    .map((o) => ({ ...o, at: new Date(o.created_at), total: Number(o.total) || 0 }))
    .filter((o) => !isNaN(o.at));

  /* ---- দৈনিক (বাছাই করা সময়সীমা) ---- */
  const win = activeWindow();
  const days = [];
  for (let i = 0; i < win.days; i++) days.push(new Date(win.start + i * DAY_MS));
  const bucket = new Map(days.map((d) => [dayKey(d), { day: dayKey(d), orders: 0, revenue: 0 }]));
  orders.forEach((o) => {
    const b = bucket.get(dayKey(o.at));
    if (!b) return;
    b.orders += 1;
    b.revenue += o.total;
  });
  state.daily = days.map((d) => bucket.get(dayKey(d)));

  /* ---- summary: বাছাই করা সময়সীমা + লাইফটাইম ---- */
  const cut = win.start;
  const recent = orders.filter((o) => {
    const t = o.at.getTime();
    return t >= win.start && t <= win.end;
  });
  const agg = (rows) => {
    const n = rows.length;
    const rev = rows.reduce((s, o) => s + o.total, 0);
    const byCust = new Map();
    rows.forEach((o) => {
      const k = custKey(o);
      if (!k) return;
      byCust.set(k, (byCust.get(k) || 0) + 1);
    });
    const repeat = byCust.size ? [...byCust.values()].filter((c) => c > 1).length / byCust.size : 0;
    return { n, rev, aov: n ? rev / n : 0, repeat };
  };
  const firstSeen = new Map();
  orders.forEach((o) => {
    const k = custKey(o);
    if (!k) return;
    const prev = firstSeen.get(k);
    if (!prev || o.at.getTime() < prev) firstSeen.set(k, o.at.getTime());
  });
  const r = agg(recent);
  const l = agg(orders);

  state.summary = {
    orders: r.n,
    revenue: r.rev,
    aov: r.aov,
    repeat_rate: r.repeat,
    new_customers: [...firstSeen.values()].filter((t) => t >= win.start && t <= win.end).length,
    lifetime_orders: l.n,
    lifetime_revenue: l.rev,
    lifetime_aov: l.aov,
    lifetime_repeat_rate: l.repeat,
    lifetime_new_customers: firstSeen.size
  };

  /* ---- top products + category (order_items) ---- */
  const itemsRes = await db
    .from("order_items")
    .select("order_id,product_id,product_name,qty,line_total,orders!inner(status)")
    .neq("orders.status", "cancelled")
    .limit(20000);
  const items = itemsRes.error ? [] : (itemsRes.data || []);

  const prodMap = new Map();
  items.forEach((it) => {
    if (!it.product_id) return;
    const cur = prodMap.get(it.product_id) || { product_id: it.product_id, name: "", qty: 0, revenue: 0 };
    cur.qty += Number(it.qty) || 0;
    cur.revenue += Number(it.line_total) || 0;
    if (!cur.name && it.product_name) cur.name = it.product_name;
    prodMap.set(it.product_id, cur);
  });

  let prodInfo = new Map();
  if (prodMap.size) {
    const pRes = await db.from("products").select("id,name,category_label").limit(5000);
    if (!pRes.error) {
      (pRes.data || []).forEach((p) => prodInfo.set(p.id, p));
    }
  }

  state.top = [...prodMap.values()]
    .map((p) => {
      const info = prodInfo.get(p.product_id);
      return { ...p, name: p.name || (info && info.name) || "Unknown product" };
    })
    .sort((a, b) => b.revenue - a.revenue || b.qty - a.qty)
    .slice(0, 10);

  const catMap = new Map();
  items.forEach((it) => {
    const info = it.product_id ? prodInfo.get(it.product_id) : null;
    const label = String((info && info.category_label) || "").trim() || "Uncategorised";
    const cur = catMap.get(label) || { category: label, ids: new Set(), revenue: 0 };
    if (it.order_id) cur.ids.add(it.order_id);
    cur.revenue += Number(it.line_total) || 0;
    catMap.set(label, cur);
  });
  state.cats = [...catMap.values()]
    .map((c) => ({ category: c.category, orders: c.ids.size, revenue: c.revenue }))
    .sort((a, b) => b.revenue - a.revenue);
}

async function loadAnalytics() {
  const db = getDb();
  if (!db || state.loading) return;
  state.loading = true;

  /* নিজের বাছা তারিখ — sales_daily(p_days) শুধু দিনের সংখ্যা নেয়,
     তাই কাস্টম রেঞ্জে পুরোটা টেবিল থেকে হিসাব করা হয়। */
  if (state.rangeMode === "custom") {
    let fallbackError = "";
    try {
      await computeAnalyticsFromTables(db);
      state.missing = { daily: "", summary: "", top: "", cats: "" };
    } catch (err) {
      fallbackError = (err && err.message) || "টেবিল পড়া যায়নি";
      state.daily = [];
      state.summary = {};
      state.missing.daily = fallbackError;
    }
    state.loaded = true;
    state.loading = false;
    setupNote("#anSetup", fallbackError ? "Analytics ডেটা পড়া যায়নি — " + fallbackError : "");
    renderAnalytics();
    return;
  }

  try {
    const { data, error } = await db.rpc("sales_daily", { p_days: state.range });
    if (error) throw error;
    state.daily = (data || []).map((r) => ({
      day: r.day,
      orders: Number(r.orders) || 0,
      revenue: Number(r.revenue) || 0
    }));
    state.missing.daily = "";
  } catch (err) {
    state.daily = [];
    state.missing.daily = isMissing(err) ? (err.message || SQL_HINT) : "";
    if (!state.missing.daily) toast("sales_daily ব্যর্থ: " + (err.message || "unknown"), "err");
  }

  try {
    const { data, error } = await db.rpc("aov_summary", {});
    if (error) throw error;
    state.summary = (Array.isArray(data) ? data[0] : data) || {};
    state.missing.summary = "";
  } catch (err) {
    state.summary = {};
    state.missing.summary = isMissing(err) ? (err.message || SQL_HINT) : "";
  }

  try {
    const { data, error } = await db.rpc("top_products", { p_limit: 10 });
    if (error) throw error;
    state.top = Array.isArray(data) ? data : [];
    state.missing.top = "";
  } catch (err) {
    state.top = [];
    state.missing.top = isMissing(err) ? (err.message || SQL_HINT) : "";
  }

  try {
    const { data, error } = await db.rpc("category_revenue", {});
    if (error) throw error;
    state.cats = Array.isArray(data) ? data : [];
    state.missing.cats = "";
  } catch (err) {
    state.cats = [];
    state.missing.cats = isMissing(err) ? (err.message || SQL_HINT) : "";
  }

  /* RPC নেই → টেবিল থেকে হিসাব (SQL ছাড়াই) */
  let fallbackError = "";
  if (state.missing.daily || state.missing.summary) {
    try {
      await computeAnalyticsFromTables(db);
      state.missing = { daily: "", summary: "", top: "", cats: "" };
    } catch (err) {
      fallbackError = err && err.message ? err.message : "টেবিল পড়া যায়নি";
      state.missing.daily = fallbackError;
    }
  }

  state.loaded = true;
  state.loading = false;

  setupNote("#anSetup", fallbackError ? "Analytics ডেটা পড়া যায়নি — " + fallbackError : "");
  renderAnalytics();
}

function renderAnalytics() {
  const s = state.summary || {};
  const setText = (sel, text) => { const el = $(sel); if (el) el.textContent = text; };

  setText("#anKpiOrders", num(s.orders));
  setText("#anKpiRevenue", money(s.revenue));
  setText("#anKpiAov", money(s.aov));
  const repeat = Number(s.repeat_rate) || 0;
  setText("#anKpiRepeat", (repeat * 100).toFixed(1).replace(/\.0$/, "") + "%");
  setText("#anKpiNew", num(s.new_customers));

  setText("#anKpiAovSub", "lifetime " + money(s.lifetime_aov));
  setText("#anKpiRepeatSub", "lifetime " + ((Number(s.lifetime_repeat_rate) || 0) * 100).toFixed(1) + "%");
  setText("#anKpiNewSub", "lifetime " + num(s.lifetime_new_customers));

  /* KPI লেবেল — কোন সময়সীমার হিসাব */
  const lbl = rangeLabel();
  setText("#anLblOrders", "Orders (" + lbl + ")");
  setText("#anLblRevenue", "Revenue (" + lbl + ")");
  setText("#anLblAov", "AOV (" + lbl + ")");
  syncRangeUi();

  drawChart();

  const topRows = $("#anTopRows");
  if (topRows) {
    topRows.innerHTML = state.top.length
      ? state.top.map((p) => `<tr>
          <td><span class="who">${esc(p.name || "—")}</span><span class="small">${esc(String(p.product_id || "").slice(0, 8))}</span></td>
          <td class="num">${num(p.qty)}</td>
          <td class="num">${esc(money(p.revenue))}</td>
        </tr>`).join("")
      : `<tr><td colspan="3" class="small">কোনো প্রোডাক্ট সেল নেই।</td></tr>`;
  }
  const topEmpty = $("#anTopEmpty");
  if (topEmpty) topEmpty.hidden = state.top.length > 0;

  const catRows = $("#anCatRows");
  if (catRows) {
    catRows.innerHTML = state.cats.length
      ? state.cats.map((c) => `<tr>
          <td><span class="who">${esc(c.category || "—")}</span></td>
          <td class="num">${num(c.orders)}</td>
          <td class="num">${esc(money(c.revenue))}</td>
        </tr>`).join("")
      : `<tr><td colspan="3" class="small">কোনো ক্যাটাগরি সেল নেই।</td></tr>`;
  }
  const catEmpty = $("#anCatEmpty");
  if (catEmpty) catEmpty.hidden = state.cats.length > 0;
}

/* ---------------- plain SVG chart (no libs) ---------------- */
function drawChart() {
  const host = $("#anChart");
  if (!host) return;

  const rows = state.daily;
  if (!rows.length) {
    host.innerHTML = `<p class="empty">কোনো ডেটা নেই${state.missing.daily ? " — " + esc(state.missing.daily) : ""}.</p>`;
    return;
  }

  const W = 720, H = 240, padL = 52, padR = 14, padT = 18, padB = 30;
  const innerW = W - padL - padR;
  const innerH = H - padT - padB;
  const max = Math.max(1, ...rows.map((r) => r.revenue));
  const step = rows.length > 1 ? innerW / (rows.length - 1) : innerW;
  const barW = Math.max(2, Math.min(26, (innerW / rows.length) * 0.62));

  const x = (i) => padL + (rows.length > 1 ? i * step : innerW / 2);
  const y = (v) => padT + innerH - (Number(v) / max) * innerH;

  const bars = rows.map((r, i) => {
    const h = Math.max(1, innerH - (y(r.revenue) - padT));
    const bx = x(i) - barW / 2;
    const by = padT + innerH - h;
    const tip = `${r.day} · ${money(r.revenue)} · ${r.orders} orders`;
    return `<rect class="an-bar" x="${bx.toFixed(1)}" y="${by.toFixed(1)}" width="${barW.toFixed(1)}" height="${h.toFixed(1)}" rx="3"><title>${esc(tip)}</title></rect>`;
  }).join("");

  const points = rows.map((r, i) => `${x(i).toFixed(1)},${y(r.revenue).toFixed(1)}`).join(" ");

  const gridLines = [0, 0.25, 0.5, 0.75, 1].map((f) => {
    const gy = padT + innerH - f * innerH;
    return `<line class="an-grid" x1="${padL}" y1="${gy.toFixed(1)}" x2="${W - padR}" y2="${gy.toFixed(1)}"></line>
      <text class="an-axis" x="${padL - 8}" y="${(gy + 3).toFixed(1)}" text-anchor="end">${Math.round(max * f)}</text>`;
  }).join("");

  const labelIdx = rows.length <= 7
    ? rows.map((_, i) => i)
    : [0, Math.floor((rows.length - 1) / 2), rows.length - 1];

  const labels = labelIdx.map((i) => {
    const raw = String(rows[i].day || "").slice(0, 10);
    const d = raw ? new Date(raw + "T00:00:00") : null;
    const text = !d || isNaN(d) ? raw : d.toLocaleDateString("en-GB", { day: "2-digit", month: "short" });
    return `<text class="an-axis" x="${x(i).toFixed(1)}" y="${H - 8}" text-anchor="middle">${esc(text)}</text>`;
  }).join("");

  const total = rows.reduce((sum, r) => sum + r.revenue, 0);
  const orders = rows.reduce((sum, r) => sum + r.orders, 0);

  host.innerHTML = `
    <div class="an-chart-head">
      <span class="legend">${rows.length} days · ${num(orders)} orders</span>
      <span class="legend">total ${esc(money(total))}</span>
    </div>
    <svg class="an-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Revenue trend">
      ${gridLines}
      ${bars}
      <polyline class="an-line" points="${points}"></polyline>
      ${labels}
    </svg>
  `;
}

/* ============================================================
   CARTS — যে কার্ট থেকে অর্ডার হয়নি
   ------------------------------------------------------------
   অর্ডার COMPLETE হলে কার্টটি ডেটাবেস থেকেই মুছে যায়
   (drop_cart_snapshot)। তাই এখানে "recover" বলে কিছু নেই।
   তালিকায় থাকে শুধু সেই কার্টগুলো যেগুলো কেউ রেখে গেছে —
   সাথে চেকআউট ফর্মে টাইপ করা সব তথ্য, যাতে Owner ফোন করে
   অর্ডারটা নিতে পারে।
   ============================================================ */
const CARTS_SEEN_KEY = "shopnoz_carts_seen_at";

/* নতুন কলামগুলো না থাকলে (SQL না চালালে) পুরনো সেট দিয়ে পড়া হবে */
const CART_COLS_FULL =
  "id,session_id,user_id,contact,customer,name,phone,email,address," +
  "division,district,area,postcode,note,items,items_count,subtotal,stage," +
  "recovered,updated_at,created_at";
const CART_COLS_BASIC =
  "id,session_id,user_id,contact,items,subtotal,stage,recovered,updated_at,created_at";

function cartsSeenAt() {
  try { return Number(localStorage.getItem(CARTS_SEEN_KEY) || 0); } catch (e) { return 0; }
}

async function loadCarts() {
  const db = getDb();
  if (!db) return;
  try {
    let { data, error } = await db
      .from("abandoned_carts")
      .select(CART_COLS_FULL)
      .order("updated_at", { ascending: false })
      .limit(300);

    /* পুরনো স্কিমা — নতুন কলামগুলো এখনো তৈরি হয়নি */
    if (error && String(error.code || "") === "42703") {
      const retry = await db
        .from("abandoned_carts")
        .select(CART_COLS_BASIC)
        .order("updated_at", { ascending: false })
        .limit(300);
      data = retry.data;
      error = retry.error;
      if (!error) {
        setupNote("#ct2Setup",
          "নতুন কলাম নেই — Supabase-এ supabase/feat-carts-smart.sql রান করলে " +
          "কাস্টমারের নাম / ফোন / ঠিকানা এখানে দেখা যাবে।");
      }
    } else {
      setupNote("#ct2Setup", "");
    }

    if (error) throw error;
    state.carts = data || [];
    state.cartMissing = "";
  } catch (err) {
    state.carts = [];
    state.cartMissing = isMissing(err) ? (err.message || CART_HINT) : "";
    setupNote("#ct2Setup", state.cartMissing ? "abandoned_carts টেবিল পাওয়া যায়নি — " + CART_HINT : "");
    if (!state.cartMissing) toast("কার্ট লোড ব্যর্থ: " + (err.message || "unknown"), "err");
  }
  state.cartsLoaded = true;
  renderCarts();
}

function cartItems(c) {
  const items = Array.isArray(c.items) ? c.items : [];
  const counted = items.reduce((s, i) => s + (Number(i && i.qty) || 1), 0);
  const count = Number(c.items_count) || counted;
  return { items, count };
}

/* টাইপ করা তথ্য — নতুন কলাম, নাহলে jsonb `customer`, নাহলে কিছুই না */
function cartCustomer(c) {
  const cu = (c && c.customer && typeof c.customer === "object") ? c.customer : {};
  const pick = (a, b) => String(a || b || "").trim();

  let phone = pick(c.phone, cu.phone);
  let email = pick(c.email, cu.email);

  /* পুরনো রো-তে আলাদা কলাম ছিল না — `contact` ("ফোন | ইমেইল") থেকে ভেঙে নিই,
     নাহলে সব পুরনো কার্ট "Guest" দেখাত। */
  if (!phone && !email && c.contact) {
    String(c.contact).split("|").map((s) => s.trim()).filter(Boolean).forEach((part) => {
      if (!phone && /^[+0-9][0-9\s()+-]{5,}$/.test(part)) phone = part;
      else if (!email && part.indexOf("@") !== -1) email = part;
    });
  }

  return {
    name:     pick(c.name, cu.name),
    phone,
    alt:      pick("", cu.alt_phone),
    email,
    address:  pick(c.address, cu.address),
    division: pick(c.division, cu.division),
    district: pick(c.district, cu.district),
    area:     pick(c.area, cu.area),
    postcode: pick(c.postcode, cu.postcode),
    note:     pick(c.note, cu.note)
  };
}

function cartWhere(cu) {
  return [cu.division, cu.district, cu.area].filter(Boolean).join(" · ");
}

/* কাস্টমারের কাছে পাঠানোর জন্য এক লাইনের সারাংশ */
function cartMessage(c) {
  const { count } = cartItems(c);
  const total = money(c.subtotal);
  return `আসসালামু আলাইকুম! আপনি ${count}টি পণ্য কার্টে রেখে গিয়েছিলেন (মোট ${total})। ` +
         `অর্ডারটি সম্পন্ন করতে এখানে ক্লিক করুন: ${location.origin}/checkout.html`;
}

function waLink(phone, text) {
  const digits = String(phone || "").replace(/\D/g, "").replace(/^88/, "");
  if (digits.length < 6) return "";
  return `https://wa.me/88${digits}?text=${encodeURIComponent(text)}`;
}

function telLink(phone) {
  const digits = String(phone || "").replace(/\D/g, "");
  if (digits.length < 6) return "";
  return "tel:" + (digits.startsWith("88") ? "+" + digits : "+88" + digits);
}

function cartSearchBlob(c) {
  const cu = cartCustomer(c);
  return [c.contact, cu.name, cu.phone, cu.alt, cu.email, cu.address,
          cu.division, cu.district, cu.area, cu.postcode, cu.note]
    .filter(Boolean).join(" ").toLowerCase();
}

function startOfToday() {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/* তারিখের সীমা — [from, to] epoch ms; সীমা নেই মানে ±Infinity */
function cartRangeBounds() {
  const today = startOfToday();
  switch (state.cartRange) {
    case "today":  return [today, Infinity];
    case "7":      return [today - 6 * CART_DAY_MS, Infinity];
    case "30":     return [today - 29 * CART_DAY_MS, Infinity];
    case "stale":  return [-Infinity, Date.now() - CART_DAY_MS];
    case "custom": {
      const f = state.cartFrom ? new Date(state.cartFrom + "T00:00:00").getTime() : -Infinity;
      const t = state.cartTo ? new Date(state.cartTo + "T23:59:59").getTime() : Infinity;
      return [Number.isFinite(f) ? f : -Infinity, Number.isFinite(t) ? t : Infinity];
    }
    default:       return [-Infinity, Infinity];
  }
}

function cartFilterOk(c) {
  /* পুরনো ডেটা: অর্ডার হয়ে যাওয়া কার্ট recovered=true হয়ে পড়ে থাকে —
     তালিকায় দেখানোর দরকার নেই (নতুন কোডে রো-টা মুছেই যায়)। */
  if (c.recovered) return false;

  if (state.cartStage !== "all" &&
      String(c.stage || "cart") !== state.cartStage) return false;

  const [from, to] = cartRangeBounds();
  if (from !== -Infinity || to !== Infinity) {
    const t = new Date(c.updated_at || c.created_at || 0).getTime();
    if (!t) return false;
    if (t < from || t > to) return false;
  }
  return true;
}

function cartFilterActive() {
  return state.cartStage !== "all" ||
         state.cartRange !== "all" ||
         !!state.cartFrom || !!state.cartTo ||
         !!state.cartSearch;
}

function renderCarts() {
  const q = state.cartSearch;
  const rows = state.carts.filter((c) => {
    if (!cartFilterOk(c)) return false;
    if (q && !cartSearchBlob(c).includes(q)) return false;
    return true;
  });

  const countEl = $("#ct2Count");
  if (countEl) countEl.textContent = String(rows.length);

  const navPill = $("#navCartCount");
  if (navPill) {
    const seen = cartsSeenAt();
    const fresh = state.carts.filter((c) => {
      if (c.recovered) return false;
      const t = new Date(c.updated_at || c.created_at || 0).getTime();
      return t && t > seen;
    }).length;
    navPill.textContent = String(fresh);
    navPill.hidden = fresh === 0;
  }

  const body = $("#ct2Rows");
  if (body) {
    body.innerHTML = rows.length
      ? rows.map((c) => {
          const cu = cartCustomer(c);
          const { count } = cartItems(c);
          const title = cu.name || cu.phone || cu.email || "Guest";
          const sub = [cu.phone, cu.email].filter(Boolean).join(" · ");
          const place = cartWhere(cu);
          const tel = telLink(cu.phone);
          const wa = cu.phone ? waLink(cu.phone, cartMessage(c)) : "";
          const stage = String(c.stage || "cart");
          const stageChip = stage === "checkout"
            ? `<span class="chip warn">checkout</span>`
            : `<span class="chip">cart</span>`;

          const fullAddress = !!(cu.phone && cu.address && (cu.district || cu.area));
          const infoChip = fullAddress
            ? `<span class="chip up">ready</span>`
            : `<span class="chip">info</span>`;

          return `<tr>
            <td>
              <span class="who">${esc(title)} ${infoChip}</span>
              ${sub ? `<span class="small">${esc(sub)}</span>` : ""}
            </td>
            <td class="small">${place ? esc(place) : `<span class="muted-sm">—</span>`}
              ${cu.address ? `<span class="small ct2-addr">${esc(cu.address)}</span>` : ""}
            </td>
            <td class="num">${count}</td>
            <td class="num">${esc(money(c.subtotal))}</td>
            <td>${stageChip}</td>
            <td class="small">${esc(fmtDateTime(c.updated_at))}</td>
            <td><div class="row-actions">
              ${tel ? `<a class="btn ghost tiny" href="${esc(tel)}">Call</a>` : ""}
              ${cu.phone ? `<button class="btn ghost tiny" type="button" data-ct2-wa="${esc(c.id)}">WhatsApp</button>` : ""}
              <button class="btn ghost tiny" type="button" data-ct2-copy="${esc(c.id)}">Copy</button>
              <button class="btn ghost tiny" type="button" data-ct2-open="${esc(c.id)}">Details</button>
            </div></td>
          </tr>
          <tr class="ct2-detail" id="ct2d-${esc(c.id)}" hidden><td colspan="7">${cartDetailHtml(c)}</td></tr>`;
        }).join("")
      : `<tr><td colspan="7" class="small">এই ফিল্টারে কোনো কার্ট নেই।</td></tr>`;
  }

  const empty = $("#ct2Empty");
  if (empty) empty.hidden = rows.length > 0;

  if (typeof syncCartDateUi === "function") syncCartDateUi();
  bindCartActions();
}

/* কাস্টমার যা যা টাইপ করেছে — সব এক জায়গায় */
function cartDetailHtml(c) {
  const cu = cartCustomer(c);
  const { items } = cartItems(c);

  /* কোন কোন ঘর ভরেছে আর কোনটা ফাঁকা — Owner এক নজরে বুঝবে */
  const fields = [
    ["Name", cu.name],
    ["Phone", cu.phone],
    ["Alt phone", cu.alt],
    ["Email", cu.email],
    ["Address", cu.address],
    ["Division", cu.division],
    ["District", cu.district],
    ["Area / Thana", cu.area],
    ["Postcode", cu.postcode],
    ["Note", cu.note]
  ];
  const filled = fields.filter(([, v]) => v).length;
  const total = fields.length;

  const info = `<p class="ct2-fill-head">
      কাস্টমার <b>${filled}/${total}</b> ঘর ভরেছে
      ${filled === 0 ? `<span class="small">— এখনো কিছু লেখেনি</span>` : ""}
    </p>
    <dl class="ct2-dl">${fields.map(([k, v]) =>
      `<div class="${v ? "is-filled" : "is-empty"}">
        <dt>${esc(k)}</dt>
        <dd>${v ? esc(String(v)) : `<span class="ct2-dash">— লেখেনি</span>`}</dd>
      </div>`).join("")}
      <div class="is-meta"><dt>Session</dt><dd>${esc(String(c.session_id || "").slice(0, 18))}</dd></div>
      <div class="is-meta"><dt>Last update</dt><dd>${esc(fmtDateTime(c.updated_at))}</dd></div>
    </dl>`;

  const list = items.length
    ? `<ul class="ct2-items">${items.map((i) => {
        const qty = Number(i && i.qty) || 1;
        const price = Number(i && i.price) || 0;
        return `<li>
          ${i && i.image ? `<img src="${esc(i.image)}" alt="" loading="lazy">` : `<span class="ct2-noimg"></span>`}
          <span class="ct2-iname">${esc(String((i && i.name) || "Item"))}</span>
          ${i && i.size ? `<span class="small">${esc(String(i.size))}</span>` : ""}
          <b>${qty} × ${esc(money(price))}</b>
        </li>`;
      }).join("")}</ul>`
    : `<p class="small">আইটেম নেই।</p>`;

  return `<div class="ct2-detail-box">
    <div class="ct2-detail-info">${info}</div>
    <div class="ct2-detail-items">${list}</div>
  </div>`;
}

/* ------------------------------------------------------------
   WhatsApp — পাঠানোর আগে লেখা এডিট করার মডাল
   ------------------------------------------------------------
   Owner নিজে মেসেজ সাজিয়ে নিতে পারবেন। এডিট করা লেখা
   sessionStorage-এ মনে রাখি — ভুল করে বন্ধ করলেও হারায় না।
   ------------------------------------------------------------ */
const WA_DRAFT_KEY = "shopnoz_wa_draft";

function waDrafts() {
  try { return JSON.parse(sessionStorage.getItem(WA_DRAFT_KEY) || "{}") || {}; } catch (e) { return {}; }
}
function saveWaDraft(id, text) {
  try {
    const all = waDrafts();
    all[id] = text;
    sessionStorage.setItem(WA_DRAFT_KEY, JSON.stringify(all));
  } catch (e) { /* ignore */ }
}
function clearWaDraft(id) {
  try {
    const all = waDrafts();
    delete all[id];
    sessionStorage.setItem(WA_DRAFT_KEY, JSON.stringify(all));
  } catch (e) { /* ignore */ }
}

function closeWaModal() {
  const m = document.getElementById("waCompose");
  if (m) m.hidden = true;
  document.body.classList.remove("wa-open");
}

function openWaModal(c) {
  if (!c) return;
  const cu = cartCustomer(c);
  const modal = document.getElementById("waCompose");
  const area = document.getElementById("waText");
  const who = document.getElementById("waTo");
  const hint = document.getElementById("waHint");
  if (!modal || !area) return;

  const draft = waDrafts()[c.id];
  area.value = typeof draft === "string" ? draft : cartMessage(c);
  if (who) who.textContent = cu.name ? cu.name + " · " + (cu.phone || "") : (cu.phone || "");
  if (hint) hint.textContent = "";

  modal.hidden = false;
  modal.dataset.cartId = c.id;
  document.body.classList.add("wa-open");

  setTimeout(() => {
    area.focus();
    area.setSelectionRange(area.value.length, area.value.length);
  }, 60);
}

function bindWaCompose() {
  const modal = document.getElementById("waCompose");
  if (!modal || modal.dataset.bound) return;
  modal.dataset.bound = "1";

  const area = document.getElementById("waText");
  const hint = document.getElementById("waHint");

  /* লাইভ লেখার সময় ড্রাফট মনে রাখি */
  area?.addEventListener("input", () => {
    const id = modal.dataset.cartId;
    if (id) saveWaDraft(id, area.value);
  });

  modal.addEventListener("click", (e) => {
    if (e.target === modal) closeWaModal();                 /* বাইরে ক্লিক */
    if (e.target.closest("[data-wa-close]")) closeWaModal();
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !modal.hidden) closeWaModal();
  });

  /* মূল লেখায় ফেরা */
  document.getElementById("waResetBtn")?.addEventListener("click", () => {
    const c = state.carts.find((x) => String(x.id) === modal.dataset.cartId);
    if (!c || !area) return;
    area.value = cartMessage(c);
    clearWaDraft(c.id);
    if (hint) hint.textContent = "আসল লেখায় ফেরানো হয়েছে।";
  });

  /* কপি */
  document.getElementById("waCopyBtn")?.addEventListener("click", async () => {
    const text = area ? area.value : "";
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) await navigator.clipboard.writeText(text);
      else {
        const ta = document.createElement("textarea");
        ta.value = text;
        document.body.appendChild(ta); ta.select(); document.execCommand("copy"); ta.remove();
      }
      if (hint) hint.textContent = "✓ কপি হয়েছে।";
    } catch (err) {
      if (hint) hint.textContent = "কপি হয়নি: " + (err.message || "unknown");
    }
  });

  /* পাঠানো — এডিট করা লেখা নিয়েই wa.me খুলবে */
  document.getElementById("waSendBtn")?.addEventListener("click", () => {
    const c = state.carts.find((x) => String(x.id) === modal.dataset.cartId);
    if (!c) return;
    const cu = cartCustomer(c);
    const text = (area ? area.value : "").trim();
    if (!text) { if (hint) hint.textContent = "মেসেজ খালি রাখা যাবে না।"; return; }

    const url = waLink(cu.phone, text);
    if (!url) { if (hint) hint.textContent = "ফোন নম্বর নেই।"; return; }

    const w = window.open(url, "_blank", "noopener");
    if (!w && hint) hint.textContent = "পপ-আপ আটকে গেছে — ব্রাউজারে popup অনুমতি দিন।";
    else closeWaModal();
  });
}

function bindCartActions() {
  $$("[data-ct2-copy]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const c = state.carts.find((x) => String(x.id) === btn.dataset.ct2Copy);
      if (!c) return;
      try {
        const draft = waDrafts()[c.id];
        const textToCopy = typeof draft === "string" ? draft : cartMessage(c);
        if (navigator.clipboard && navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(textToCopy);
        } else {
          const ta = document.createElement("textarea");
          ta.value = textToCopy;
          document.body.appendChild(ta);
          ta.select();
          document.execCommand("copy");
          ta.remove();
        }
        toast("Message copied.", "ok");
      } catch (err) {
        toast("Copy failed: " + (err.message || "unknown"), "err");
      }
    });
  });

  $$("[data-ct2-wa]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const c = state.carts.find((x) => String(x.id) === btn.dataset.ct2Wa);
      openWaModal(c);
    });
  });

  bindWaCompose();

  $$("[data-ct2-open]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const row = document.getElementById("ct2d-" + btn.dataset.ct2Open);
      if (!row) return;
      row.hidden = !row.hidden;
      btn.textContent = row.hidden ? "Details" : "Hide";
    });
  });
}

/* Analytics-এ Custom বাছলে তারিখের সারি খোলে */
function syncRangeUi() {
  const foot = $("#anDateFoot");
  const text = $("#anRangeText");
  const isCustom = state.rangeMode === "custom";

  if (foot) foot.hidden = !isCustom;

  if (text) {
    if (!isCustom) {
      text.textContent = "শেষ " + (Number(state.range) || 30) + " দিন";
    } else {
      const w = activeWindow();
      const f = new Date(w.start).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
      const t = new Date(w.end).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
      text.textContent = f + " — " + t + " · " + w.days + " দিন";
    }
  }
}

/* ------------------------- wiring ------------------------- */
function bind() {
  /* ---- Analytics: ৭ / ৩০ / ৯০ দিন অথবা নিজের তারিখ ---- */
  $$("[data-an-range]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const mode = btn.dataset.anRange;
      $$("[data-an-range]").forEach((b) => b.classList.toggle("active", b === btn));

      if (mode === "custom") {
        state.rangeMode = "custom";
        syncRangeUi();
        /* তারিখ এখনো দেওয়া না থাকলে আজ থেকে ৩০ দিনের ডিফল্ট বসিয়ে দিই */
        if (!state.from && !state.to) {
          const today = new Date();
          const back = new Date(today.getTime() - 29 * DAY_MS);
          state.from = back.toISOString().slice(0, 10);
          state.to = today.toISOString().slice(0, 10);
          const f = $("#anFrom"), t = $("#anTo");
          if (f) f.value = state.from;
          if (t) t.value = state.to;
        }
        state.loaded = false;
        loadAnalytics();
        return;
      }

      const days = Number(mode) || 30;
      if (state.rangeMode === "days" && days === state.range && state.loaded) return;
      state.rangeMode = "days";
      state.range = days;
      syncRangeUi();
      state.loaded = false;
      loadAnalytics();
    });
  });

  const anFrom = $("#anFrom");
  const anTo = $("#anTo");

  function applyCustom() {
    state.from = anFrom ? anFrom.value : "";
    state.to = anTo ? anTo.value : "";
    state.rangeMode = "custom";
    $$("[data-an-range]").forEach((b) =>
      b.classList.toggle("active", b.dataset.anRange === "custom"));
    if (!state.from && !state.to) {
      syncRangeUi();
      return;   /* দুটোই খালি — কিছু বদলানোর দরকার নেই */
    }
    state.loaded = false;
    loadAnalytics();
  }

  if (anFrom) anFrom.addEventListener("change", applyCustom);
  if (anTo) anTo.addEventListener("change", applyCustom);
  $("#anApplyCustom")?.addEventListener("click", applyCustom);

  $("#anDateClear")?.addEventListener("click", () => {
    state.from = "";
    state.to = "";
    if (anFrom) anFrom.value = "";
    if (anTo) anTo.value = "";
    state.rangeMode = "days";
    state.range = 30;
    $$("[data-an-range]").forEach((b) =>
      b.classList.toggle("active", b.dataset.anRange === "30"));
    state.loaded = false;
    loadAnalytics();
  });

  /* ---- গ্রুপ ১: stage ---- */
  $$("[data-ct2-stage]").forEach((btn) => {
    btn.addEventListener("click", () => {
      $$("[data-ct2-stage]").forEach((b) => b.classList.toggle("active", b === btn));
      state.cartStage = btn.dataset.ct2Stage || "all";
      renderCarts();
    });
  });

  /* ---- গ্রুপ ২: তারিখ ---- */
  $$("[data-ct2-range]").forEach((btn) => {
    btn.addEventListener("click", () => {
      $$("[data-ct2-range]").forEach((b) => b.classList.toggle("active", b === btn));
      state.cartRange = btn.dataset.ct2Range || "all";
      if (state.cartRange !== "custom") {
        state.cartFrom = "";
        state.cartTo = "";
      }
      syncCartDateUi();
      renderCarts();
    });
  });

  const fromEl = $("#ct2From");
  const toEl = $("#ct2To");

  function onDateChange() {
    state.cartFrom = fromEl ? fromEl.value : "";
    state.cartTo = toEl ? toEl.value : "";
    /* তারিখ দিলে নিজে থেকেই Custom মোডে যাবে */
    if (state.cartFrom || state.cartTo) {
      state.cartRange = "custom";
      $$("[data-ct2-range]").forEach((b) =>
        b.classList.toggle("active", b.dataset.ct2Range === "custom"));
    }
    syncCartDateUi();
    renderCarts();
  }

  if (fromEl) fromEl.addEventListener("change", onDateChange);
  if (toEl) toEl.addEventListener("change", onDateChange);

  $("#ct2DateClear")?.addEventListener("click", () => {
    state.cartFrom = "";
    state.cartTo = "";
    if (fromEl) fromEl.value = "";
    if (toEl) toEl.value = "";
    state.cartRange = "all";
    $$("[data-ct2-range]").forEach((b) =>
      b.classList.toggle("active", b.dataset.ct2Range === "all"));
    syncCartDateUi();
    renderCarts();
  });

  $("#ct2Reset")?.addEventListener("click", () => {
    state.cartStage = "all";
    state.cartRange = "all";
    state.cartFrom = "";
    state.cartTo = "";
    state.cartSearch = "";
    const s = $("#ct2Search");
    if (s) s.value = "";
    if (fromEl) fromEl.value = "";
    if (toEl) toEl.value = "";
    $$("[data-ct2-stage]").forEach((b) =>
      b.classList.toggle("active", b.dataset.ct2Stage === "all"));
    $$("[data-ct2-range]").forEach((b) =>
      b.classList.toggle("active", b.dataset.ct2Range === "all"));
    syncCartDateUi();
    renderCarts();
  });

  let searchTimer = null;
  $("#ct2Search")?.addEventListener("input", (e) => {
    const v = e.target.value.toLowerCase().trim();
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      state.cartSearch = v;
      renderCarts();
    }, 180);
  });
}

/* Custom মোডে তারিখ ঘর + রেঞ্জ লেবেল দেখানো/লুকানো */
function syncCartDateUi() {
  const foot = $("#ct2DateFoot");
  const text = $("#ct2RangeText");
  const reset = $("#ct2Reset");
  const isCustom = state.cartRange === "custom";

  /* তারিখের সারি শুধু Custom বাছলে দেখা যায় */
  if (foot) foot.hidden = !isCustom;
  if (reset) reset.hidden = !cartFilterActive();

  if (text) {
    const [from, to] = cartRangeBounds();
    if (isCustom) {
      if (!Number.isFinite(from) && !Number.isFinite(to)) text.textContent = "সব তারিখ";
      else {
        const f = Number.isFinite(from) ? new Date(from).toLocaleDateString("en-GB") : "শুরু";
        const t = Number.isFinite(to) ? new Date(to).toLocaleDateString("en-GB") : "আজ";
        text.textContent = f + " — " + t;
      }
    } else {
      text.textContent = "";
    }
  }
}

document.addEventListener("admin:ready", () => { getDb(); });

document.addEventListener("admin:tab", (e) => {
  const tab = String((e.detail || {}).tab || "");
  if (!getDb()) return;
  if (tab === "analytics" && !state.loaded) loadAnalytics();
  if (tab === "carts") {
    /* কার্ট প্যানেল দেখা হয়ে গেল → ব্যাজ রিসেট */
    try { localStorage.setItem(CARTS_SEEN_KEY, String(Date.now())); } catch (err) { /* ignore */ }
    const pill = $("#navCartCount");
    if (pill) { pill.textContent = "0"; pill.hidden = true; }
    loadCarts();
  }
});

/* টপবারের Refresh চাপলে কার্ট তালিকাও নতুন করে আসবে */
document.addEventListener("click", (e) => {
  if (!e.target.closest("#refreshBtn")) return;
  const tab = document.querySelector("#tab-carts");
  if (tab && !tab.hidden) setTimeout(loadCarts, 300);
});

bind();
