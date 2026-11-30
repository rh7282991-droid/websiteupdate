/* ============================================================
   ShopNoz Admin — STOCK / LOW STOCK ALERT  (#tab-stock)
   ------------------------------------------------------------
   • products.stock পড়ে low / out / all তিন ভিউ দেখায়
   • থ্রেশহোল্ড বদলালেই লিস্ট + KPI + সাইডবার ব্যাজ আপডেট
   • Quick adjust: +1 / −1 / সরাসরি সংখ্যা → products.stock UPDATE
   • অর্ডার এলে stock কমে (DB trigger) — এখানে ৬০ সেকেন্ডে একবার
     চেক করে নতুন low/out প্রোডাক্টের জন্য টোস্ট + ব্যাজ দেখায়
   ============================================================ */

import { createAdminClient } from "./supabase-client.js";

const TOKEN_KEY = "shopnoz_admin_token";
const THRESH_KEY = "shopnoz_stock_threshold";
const SEEN_KEY = "shopnoz_stock_seen";
const POLL_MS = 60000;

const $ = (id) => document.getElementById(id);
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const money = (n) => "৳" + Number(n || 0).toLocaleString("en-US");

const state = {
  db: null,
  rows: [],
  filter: "all",        /* low | out | all — স্টকে ঢুকলেই সব প্রোডাক্ট দেখা যায় */
  threshold: 5,
  search: "",
  loading: false,
  loadedOnce: false,
  page: 1,
  pageSize: 25,
  pageTotal: 0,
  pageRows: [],
  missing: "",
  loadTimer: null,
  searchTimer: null,
  pollTimer: null,
  knownLow: new Set(),  /* আগের স্ক্যানে কোনগুলো low ছিল */
  seen: readSeen(),     /* কোনগুলো ইতিমধ্যে দেখা হয়েছে (ব্যাজে ধরা হয় না) */
  firstScanDone: false,
  globalQ: "",
  canManage: true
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

/* admin.js-এর শেয়ার্ড টোস্ট — হোস্ট এখনো তৈরি না হলে নিজের ব্যানার */
function toast(text, kind) {
  document.dispatchEvent(new CustomEvent("admin:toast", { detail: { text, kind } }));

  setTimeout(() => {
    if (document.querySelector("#adminToast .toast")) return;
    let el = $("stkFlash");
    if (!el) {
      el = document.createElement("div");
      el.id = "stkFlash";
      el.className = "stk-flash";
      document.body.appendChild(el);
    }
    el.textContent = text;
    el.dataset.kind = kind || "ok";
    el.hidden = false;
    clearTimeout(toast._b);
    toast._b = setTimeout(() => { el.hidden = true; }, 4200);
  }, 60);
}

function readThreshold() {
  try {
    const v = Number(localStorage.getItem(THRESH_KEY));
    if (Number.isFinite(v) && v >= 0) return v;
  } catch (e) { /* ignore */ }
  return 5;
}

function saveThreshold(v) {
  try { localStorage.setItem(THRESH_KEY, String(v)); } catch (e) { /* ignore */ }
}

function stockOf(p) {
  const n = Number(p.stock);
  return Number.isFinite(n) ? n : 0;
}

function isOut(p) { return stockOf(p) <= 0; }
function isLow(p) { return stockOf(p) > 0 && stockOf(p) <= state.threshold; }

/* ------------------------- data ------------------------- */
async function load(silent) {
  const db = getDb();
  if (!db) return;
  if (state.loading) return;

  if (!silent && !state.loadedOnce) setLoading(true);

  try {
    const { data, error } = await db
      .from("products")
      .select("id,name,sku,stock,active")
      .order("sort_order", { ascending: true })
      .order("created_at", { ascending: false })
      .limit(1000);

    if (error) throw error;

    state.rows = (data || []).map((p) => ({
      id: p.id,
      name: p.name || "Untitled",
      sku: p.sku || "",
      stock: stockOf(p),
      price: Number(p.price) || 0,
      image_url: p.image_url || "",
      active: p.active !== false
    }));
    state.missing = "";
    state.loadedOnce = true;
    writeStockCache(state.rows);
  } catch (err) {
    const msg = String((err && err.message) || err || "");
    state.missing = /does not exist|schema cache|PGRST20\d/i.test(msg)
      ? "products টেবিল পাওয়া যায়নি — Supabase স্ক্রিপ্ট রান করুন"
      : msg;
    if (!state.loadedOnce) state.rows = [];
    console.warn("[ShopNoz] stock load failed:", msg);
  } finally {
    setLoading(false);
  }

  await loadPage();
  render();
  detectNewAlerts();
  broadcastStock();
}

/* ---------- ইনস্ট্যান্ট রেন্ডার ক্যাশ ----------
   স্টক পেজ খোলার সাথে সাথেই আগের ডেটা দেখায়, তারপর নীরবে রিফ্রেশ হয়। */
const STOCK_CACHE_KEY = "shopnoz_stock_cache_v1";

function readStockCache() {
  try {
    const raw = localStorage.getItem(STOCK_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !Array.isArray(parsed.rows) || !parsed.rows.length) return null;
    return parsed.rows;
  } catch (e) { return null; }
}

function writeStockCache(rows) {
  try {
    localStorage.setItem(STOCK_CACHE_KEY, JSON.stringify({ ts: Date.now(), rows: rows || [] }));
  } catch (e) { /* quota */ }
}

function setLoading(flag) {
  state.loading = flag;
  const btn = $("stkRefresh");
  if (btn) btn.disabled = flag;
  const body = $("stkRows");
  if (flag && body && !body.children.length) {
    body.innerHTML = `<tr><td colspan="5" class="stk-loading">স্টক লোড হচ্ছে…</td></tr>`;
  }
}

/* অন্য মডিউল (Products প্যানেল) স্টক বদলালে এখানেও রিফ্রেশ */
function broadcastStock() {
  const counts = {
    low: state.rows.filter(isLow).length,
    out: state.rows.filter(isOut).length,
    total: state.rows.length
  };
  document.dispatchEvent(new CustomEvent("admin:stock-changed", { detail: counts }));
}

/* ------------------- alerts + seen badge ------------------- */
/* ব্যাজ = "না-দেখা" লো/আউট প্রোডাক্টের সংখ্যা। Orders / Payments-এর মতোই
   Stock ট্যাব একবার খুললেই সব seen হয়ে ব্যাজ শূন্য হয়ে যায়। নতুন করে
   কোনো প্রোডাক্ট লো হলে তবেই আবার ব্যাজ জ্বলে। */
function readSeen() {
  try {
    const raw = localStorage.getItem(SEEN_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(arr) ? arr.filter((x) => typeof x === "string") : []);
  } catch (e) {
    return new Set();
  }
}

function writeSeen() {
  try {
    localStorage.setItem(SEEN_KEY, JSON.stringify(Array.from(state.seen).slice(-800)));
  } catch (e) { /* private mode */ }
}

function alertableRows() {
  return state.rows.filter((p) => isOut(p) || isLow(p));
}

function unseenRows() {
  return alertableRows().filter((p) => !state.seen.has(p.id));
}

function onStockTab() {
  return !!(document.body && document.body.dataset.tab === "stock");
}

/* ট্যাব খোলা = সব দেখা হয়ে গেছে → ব্যাজ মুছে যায় */
function markSeen() {
  const now = alertableRows();
  state.seen = new Set(now.map((p) => p.id));
  writeSeen();
  updateBadge();
}

/* নতুন করে কোন প্রোডাক্ট low/out হলো — অর্ডারে stock কমার পর এটাই ধরা পড়ে */
function detectNewAlerts() {
  const nowLow = new Set(alertableRows().map((p) => p.id));

  if (!state.firstScanDone) {
    state.firstScanDone = true;
    state.knownLow = nowLow;
    if (onStockTab()) markSeen();
    else updateBadge();
    return;
  }

  const fresh = [];
  nowLow.forEach((id) => { if (!state.knownLow.has(id)) fresh.push(id); });
  state.knownLow = nowLow;

  /* যেগুলো আর লো নেই — seen থেকে সরিয়ে দিই, পরে আবার অ্যালার্ট দিতে পারবে */
  let dirty = false;
  state.seen.forEach((id) => {
    if (!nowLow.has(id)) { state.seen.delete(id); dirty = true; }
  });
  if (dirty) writeSeen();

  if (!fresh.length) {
    updateBadge();
    return;
  }

  if (onStockTab()) { markSeen(); return; }  /* প্যানেল খোলা — নিজেই দেখছে */

  updateBadge();

  const names = state.rows
    .filter((p) => fresh.indexOf(p.id) !== -1)
    .slice(0, 3)
    .map((p) => `${p.name} (${stockOf(p)})`);

  const text = fresh.length === 1
    ? `⚠️ স্টক কম: ${names[0]}`
    : `⚠️ ${fresh.length}টা প্রোডাক্টের স্টক কম — ${names.join(", ")}`;

  toast(text, "warn");
}

function updateBadge() {
  const badge = $("navStockCount");
  if (!badge) return;
  const n = unseenRows().length;
  badge.textContent = String(n);
  badge.hidden = n <= 0;
  badge.classList.toggle("is-out", alertableRows().some(isOut));
}

/* ------------------------- render ------------------------- */
function visibleRows() {
  const q = state.search.toLowerCase().trim();
  let list = state.rows.slice();

  if (state.filter === "low") list = list.filter(isLow);
  else if (state.filter === "out") list = list.filter(isOut);

  if (q) {
    list = list.filter((p) =>
      String(p.name).toLowerCase().includes(q) ||
      String(p.sku || "").toLowerCase().includes(q)
    );
  }

  /* সবচেয়ে কম আগে, নাম দিয়ে টাই-ব্রেক */
  list.sort((a, b) => (a.stock - b.stock) || String(a.name).localeCompare(String(b.name)));
  return list;
}

function stockClass(p) {
  if (isOut(p)) return "is-out";
  if (isLow(p)) return "is-low";
  return "";
}


/* ============================================================
   টেবিলের জন্য সার্ভার-সাইড পেজিং — একবারে ২৫টি প্রোডাক্ট
   (KPI/ব্যাজের হিসাব আলাদা হালকা কোয়েরি থেকে আসে)
   ============================================================ */
const PAGE_COLS = "id,name,sku,stock,price,image_url,active,sort_order,created_at";

async function loadPage() {
  const db = getDb();
  if (!db) return;

  const pageSize = state.pageSize || 25;
  const offset = (Math.max(1, state.page) - 1) * pageSize;

  let q = db.from("products").select(PAGE_COLS, { count: "exact" });

  if (state.filter === "low") {
    q = q.gt("stock", 0).lte("stock", state.threshold).eq("active", true);
  } else if (state.filter === "out") {
    q = q.lte("stock", 0);
  }

  const term = String(state.search || state.globalQ || "").trim().toLowerCase().replace(/[,()]/g, " ").slice(0, 40);
  if (term) q = q.or(`name.ilike.%${term}%,sku.ilike.%${term}%`);

  const { data, error, count } = await q
    .order("stock", { ascending: true })
    .order("name", { ascending: true })
    .range(offset, offset + pageSize - 1);

  if (error) {
    console.warn("[ShopNoz] stock page failed:", error.message);
    state.pageRows = [];
    state.pageTotal = 0;
    return;
  }

  state.pageRows = (data || []).map((p) => ({
    id: p.id,
    name: p.name || "Untitled",
    sku: p.sku || "",
    stock: stockOf(p),
    price: Number(p.price) || 0,
    image_url: p.image_url || "",
    active: p.active !== false
  }));
  state.pageTotal = typeof count === "number" ? count : state.pageRows.length;

  const lastPage = Math.max(1, Math.ceil(state.pageTotal / pageSize));
  if (state.page > lastPage) {
    state.page = lastPage;
    return loadPage();
  }
}

/* ২৫ / পেজ পেজার */
function renderStockPager() {
  const box = $("stkPager");
  if (!box) return;
  const total = state.pageTotal || 0;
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
    `<button class="btn ghost tiny" type="button" data-stk-page="prev"${page <= 1 ? " disabled" : ""}>‹ Prev</button>` +
    `<button class="btn ghost tiny" type="button" data-stk-page="next"${page >= pages ? " disabled" : ""}>Next ›</button>`;

  box.querySelectorAll("[data-stk-page]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      state.page = Math.max(1, page + (btn.dataset.stkPage === "next" ? 1 : -1));
      await loadPage();
      render();
      $("tab-stock")?.scrollIntoView({ block: "start", behavior: "smooth" });
    });
  });
}

function render() {
  /* KPI */
  const low = state.rows.filter(isLow).length;
  const out = state.rows.filter(isOut).length;
  const units = state.rows.reduce((s, p) => s + Math.max(stockOf(p), 0), 0);

  const lowEl = $("stkLow"); if (lowEl) lowEl.textContent = String(low);
  const outEl = $("stkOut"); if (outEl) outEl.textContent = String(out);
  const unitsEl = $("stkUnits"); if (unitsEl) unitsEl.textContent = units.toLocaleString("en-US");

  const list = state.pageRows;
  renderStockPager();

  const countEl = $("stkCount");
  if (countEl) countEl.textContent = String(state.pageTotal || list.length);

  const body = $("stkRows");
  if (body) {
    body.innerHTML = list.map((p) => {
      const cls = stockClass(p);
      const thumb = p.image_url
        ? `<img src="${esc(p.image_url)}" alt="" loading="lazy">`
        : `<span class="stk-noimg">—</span>`;
      return `<tr data-stk-id="${esc(p.id)}">
        <td>
          <div class="stk-prod">
            <div class="stk-thumb">${thumb}</div>
            <div class="stk-prod-txt">
              <b>${esc(p.name)}</b>
              <small>${p.active ? "active" : "inactive"}</small>
            </div>
          </div>
        </td>
        <td class="code">${esc(p.sku || "—")}</td>
        <td><span class="stk-badge ${cls}">${stockOf(p)}</span></td>
        <td class="num">${money(p.price)}</td>
        <td>
          <div class="stk-adjust">
            <button class="stk-btn" type="button" data-stk-step="-1" data-stk-id="${esc(p.id)}" aria-label="এক কমাও">−</button>
            <input class="stk-input" type="number" min="0" step="1" value="${stockOf(p)}" data-stk-input="${esc(p.id)}" aria-label="স্টক">
            <button class="stk-btn" type="button" data-stk-step="1" data-stk-id="${esc(p.id)}" aria-label="এক বাড়াও">＋</button>
          </div>
        </td>
      </tr>`;
    }).join("");
  }

  bindRowActions();

  const empty = $("stkEmpty");
  if (empty) {
    if (state.missing) {
      empty.hidden = false;
      empty.textContent = state.missing;
    } else if (!list.length) {
      empty.hidden = false;
      if (state.filter === "low") {
        const next = Math.min(Math.max(state.threshold + 5, 10), 999);
        empty.innerHTML = `স্টক ${state.threshold} বা তার কম — কোনো প্রোডাক্ট নেই ✅
          <button class="stk-widen" type="button" id="stkWiden">থ্রেশহোল্ড ${next} করে দেখুন</button>`;
        const widen = $("stkWiden");
        if (widen) widen.addEventListener("click", () => {
          state.threshold = next;
          saveThreshold(next);
          state.page = 1;
          loadPage().then(render);
        });
      } else if (state.filter === "out") {
        empty.textContent = "কোনো প্রোডাক্ট স্টক-আউট নয় ✅";
      } else {
        empty.textContent = "কোনো প্রোডাক্ট নেই।";
      }
    } else {
      empty.hidden = true;
    }
  }

  syncChips();
  /* প্যানেল খোলা থাকলে যা দেখছে সবই "দেখা" — ব্যাজ ধরে রাখি না */
  if (onStockTab()) markSeen();
  else updateBadge();
}

function syncChips() {
  document.querySelectorAll("[data-stk-filter]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.stkFilter === state.filter);
  });
  const th = $("stkThreshold");
  if (th && document.activeElement !== th) th.value = String(state.threshold);
}

/* ------------------------- mutating ------------------------- */
function bindRowActions() {
  const ro = !state.canManage;

  document.querySelectorAll("[data-stk-step]").forEach((btn) => {
    if (ro) { btn.disabled = true; btn.title = "শুধু owner/manager স্টক বদলাতে পারবে"; }
    btn.addEventListener("click", () => {
      const id = btn.dataset.stkId;
      const step = Number(btn.dataset.stkStep) || 0;
      const p = state.rows.find((r) => r.id === id);
      if (!p) return;
      saveStock(p, stockOf(p) + step);
    });
  });

  document.querySelectorAll("[data-stk-input]").forEach((input) => {
    if (ro) { input.readOnly = true; input.title = "শুধু owner/manager স্টক বদলাতে পারবে"; }
    input.addEventListener("change", () => {
      const id = input.dataset.stkInput;
      const p = state.rows.find((r) => r.id === id);
      if (!p) return;
      const next = Math.max(0, Math.round(Number(input.value) || 0));
      if (next === stockOf(p)) return;
      saveStock(p, next);
    });
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); input.blur(); }
    });
  });
}

async function saveStock(product, next) {
  const db = getDb();
  if (!db) return;
  const value = Math.max(0, Math.round(Number(next) || 0));

  const old = stockOf(product);
  product.stock = value;       /* optimistic */
  render();

  try {
    const { error } = await db.from("products").update({ stock: value }).eq("id", product.id);
    if (error) throw error;

    state.knownLow = new Set(alertableRows().map((p) => p.id));
    if (onStockTab()) markSeen();
    toast(`${product.name}: স্টক ${old} → ${value}`, "ok");
    broadcastStock();
    document.dispatchEvent(new CustomEvent("admin:products-changed", { detail: { id: product.id } }));
  } catch (err) {
    product.stock = old;
    render();
    toast("স্টক সেভ হয়নি: " + ((err && err.message) || err), "err");
  }
}

/* ------------------------- binding ------------------------- */
function bind() {
  if (bind._done) return;
  bind._done = true;

  state.threshold = readThreshold();

  document.querySelectorAll("[data-stk-filter]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      state.filter = btn.dataset.stkFilter || "low";
      state.page = 1;
      await loadPage();
      render();
    });
  });

  const th = $("stkThreshold");
  if (th) {
    th.value = String(state.threshold);
    th.addEventListener("input", () => {
      const v = Math.max(0, Math.round(Number(th.value) || 0));
      state.threshold = v;
      saveThreshold(v);
      state.page = 1;
      loadPage().then(render);
    });
  }

  const search = $("stkSearch");
  if (search) {
    search.addEventListener("input", () => {
      const v = search.value.toLowerCase().trim();
      clearTimeout(state.searchTimer);
      state.searchTimer = setTimeout(() => {
        state.search = v;
        state.page = 1;
        loadPage().then(render);
      }, 200);
    });
  }

  const refresh = $("stkRefresh");
  if (refresh) refresh.addEventListener("click", () => load(false));

  /* হেডার সার্চ এখানেও কাজ করবে */
  document.addEventListener("admin:search", (e) => {
    state.globalQ = String(((e.detail || {}).q) || "");
    const active = document.body.dataset.tab === "stock";
    if (!active) return;
    if (search) search.value = state.globalQ;
    state.search = state.globalQ.toLowerCase().trim();
    state.page = 1;
    loadPage().then(render);
  });

  document.addEventListener("admin:tab", (e) => {
    if (((e.detail || {}).tab) !== "stock") return;
    markSeen();            /* আগের ডেটা দিয়েই সাথে সাথে ব্যাজ মুছে যাবে */
    load(false);
  });

  document.addEventListener("admin:ready", (e) => {
    const d = e.detail || {};
    if (d.db) state.db = d.db;
    if (typeof d.canManage === "boolean") state.canManage = d.canManage;
    load(false);
    startPolling();
  });

  /* Products প্যানেল থেকে কিছু বদলালে আবার পড়ি */
  document.addEventListener("admin:products-changed", () => {
    clearTimeout(state.loadTimer);
    state.loadTimer = setTimeout(() => load(true), 800);
  });
}

function startPolling() {
  if (state.pollTimer) return;
  state.pollTimer = setInterval(() => {
    if (document.visibilityState !== "visible") return;
    load(true);
  }, POLL_MS);
}

/* DOM আগেই তৈরি — সেটার জন্য অপেক্ষা করে বাইন্ড */
if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", bind, { once: true });
} else {
  bind();
}
