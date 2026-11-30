/* ============================================================
   ShopNoz Admin — CUSTOMER CRM
   ------------------------------------------------------------
   Customers ট্যাবের রো ক্লিক → drawer:
     · v_customer_stats  (orders, spend, AOV, first/last order)
     · customer_tags     (add / remove)
     · customer_notes    (list / add)
     · orders            (email বা phone দিয়ে সাম্প্রতিক অর্ডার)
   ফিল্টার: top spenders / repeat buyers / inactive 30+ days
   বোনাস: Inventory → stock alerts-এ WhatsApp "notify" অ্যাকশন
   ============================================================ */

import { createAdminClient } from "./supabase-client.js";

const TOKEN_KEY = "shopnoz_admin_token";
const SQL_HINT = "supabase/feat-loyalty-crm.sql রান করুন";

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const money = (n) => "৳" + Number(n || 0).toLocaleString("en-US", { maximumFractionDigits: 2 });
const digitsOf = (v) => String(v || "").replace(/\D/g, "").replace(/^88/, "");

const state = {
  db: null,
  actor: "",
  current: null,          // {id, name, phone, email}
  stats: null,
  tags: [],
  notes: [],
  orders: [],
  statsMissing: "",
  tagsMissing: "",
  notesMissing: ""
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

function fmtDate(v) {
  if (!v) return "—";
  const d = new Date(v);
  if (isNaN(d)) return "—";
  return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "2-digit" });
}

function waLink(phone, text) {
  const digits = digitsOf(phone);
  if (!digits) return "";
  return `https://wa.me/88${digits}?text=${encodeURIComponent(text)}`;
}

/* ------------------------- filters ------------------------- */
function bindFilters() {
  $$("[data-crm-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      $$("[data-crm-filter]").forEach((b) => b.classList.toggle("active", b === btn));
      const key = btn.dataset.crmFilter || "all";
      if (window.ShopNozAdminCustomers && typeof window.ShopNozAdminCustomers.setFilter === "function") {
        window.ShopNozAdminCustomers.setFilter(key);
      }
    });
  });
}

/* ------------------------- drawer ------------------------- */
function openDrawer(customer) {
  const modal = $("#crmDrawer");
  if (!modal || !customer) return;
  state.current = customer;
  state.stats = null;
  state.tags = [];
  state.notes = [];
  state.orders = [];
  state.statsMissing = state.tagsMissing = state.notesMissing = "";

  const title = $("#crmDrawerTitle");
  if (title) title.textContent = customer.name || customer.email || "Customer";
  modal.hidden = false;
  renderDrawer();
  loadDrawer();
}

function closeDrawer() {
  const modal = $("#crmDrawer");
  if (modal) modal.hidden = true;
  state.current = null;
}

async function loadDrawer() {
  const db = getDb();
  const c = state.current;
  if (!db || !c) return;

  /* গেস্ট কাস্টমারের id UUID নয় ("guest:01758…") — uuid কলামে পাঠালে
     Postgres এরর দেয়। তাই অস্থায়ী শূন্য-UUID ব্যবহার করি,
     তখন কুয়েরিগুলো খালি ফল দেয়, এরর দেয় না। */
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(c.id || ""));
  const cid = isUuid ? c.id : "00000000-0000-0000-0000-000000000000";

  const jobs = [];

  jobs.push((async () => {
    try {
      const { data, error } = await db
        .from("v_customer_stats")
        .select("user_id,email,full_name,phone,orders_count,total_spend,aov,first_order,last_order")
        .eq("user_id", cid)
        .limit(1);
      if (error) throw error;
      state.stats = (data && data[0]) || null;
      state.statsMissing = "";
    } catch (err) {
      state.stats = null;
      state.statsMissing = isMissing(err) ? (err.message || SQL_HINT) : "";
      if (!state.statsMissing) console.warn("crm stats failed:", err.message);
    }
  })());

  jobs.push((async () => {
    try {
      const { data, error } = await db
        .from("customer_tags")
        .select("tag")
        .eq("user_id", cid)
        .order("tag", { ascending: true });
      if (error) throw error;
      state.tags = (data || []).map((r) => r.tag).filter(Boolean);
      state.tagsMissing = "";
    } catch (err) {
      state.tags = [];
      state.tagsMissing = isMissing(err) ? (err.message || SQL_HINT) : "";
    }
  })());

  jobs.push((async () => {
    try {
      const { data, error } = await db
        .from("customer_notes")
        .select("id,note,author,created_at")
        .eq("user_id", cid)
        .order("created_at", { ascending: false })
        .limit(50);
      if (error) throw error;
      state.notes = data || [];
      state.notesMissing = "";
    } catch (err) {
      state.notes = [];
      state.notesMissing = isMissing(err) ? (err.message || SQL_HINT) : "";
    }
  })());

  jobs.push((async () => {
    try {
      const collected = [];
      if (c.email) {
        const { data, error } = await db
          .from("orders")
          .select("id,order_no,total,status,created_at,order_items(qty)")
          .eq("email", c.email)
          .order("created_at", { ascending: false })
          .limit(10);
        if (error) throw error;
        (data || []).forEach((o) => collected.push(o));
      }
      const phone = digitsOf(c.phone);
      if (phone && phone.length >= 6) {
        const { data, error } = await db
          .from("orders")
          .select("id,order_no,total,status,created_at,order_items(qty)")
          .eq("phone", phone)
          .order("created_at", { ascending: false })
          .limit(10);
        if (error) throw error;
        (data || []).forEach((o) => collected.push(o));
      }
      const seen = new Map();
      collected.forEach((o) => seen.set(o.id, o));
      state.orders = Array.from(seen.values())
        .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
        .slice(0, 10);
    } catch (err) {
      state.orders = [];
      console.warn("crm orders failed:", err.message);
    }
  })());

  await Promise.all(jobs);
  renderDrawer();
}

function itemCountOf(o) {
  const items = Array.isArray(o.order_items) ? o.order_items : [];
  return items.reduce((s, i) => s + (Number(i.qty) || 0), 0);
}

function renderDrawer() {
  const host = $("#crmDrawerBody");
  const c = state.current;
  if (!host || !c) return;

  const local = (window.ShopNozAdminCustomers && window.ShopNozAdminCustomers.list)
    ? window.ShopNozAdminCustomers.list().find((x) => String(x.id) === String(c.id))
    : null;

  const stats = state.stats || {};
  const ordersCount = stats.orders_count != null ? Number(stats.orders_count) : (local ? local.orderCount : 0);
  const spend = stats.total_spend != null ? Number(stats.total_spend) : (local ? local.totalSpent : 0);
  const aov = stats.aov != null ? Number(stats.aov) : (ordersCount ? spend / ordersCount : 0);
  const first = stats.first_order || null;
  const last = stats.last_order || (local && local.lastOrder ? local.lastOrder.toISOString() : null);

  const phone = c.phone || "";
  const wa = waLink(phone, `আসসালামু আলাইকুম ${c.name || ""}! ShopNoz থেকে বলছি। আপনার অর্ডার নিয়ে কোনো সাহায্য লাগলে জানান।`);

  host.innerHTML = `
    <div class="od-head">
      <div>
        <h3>${esc(c.name || "—")}</h3>
        <p class="small">${esc(phone || "—")}${c.email ? " · " + esc(c.email) : ""}</p>
      </div>
      <div class="row-actions">
        ${wa ? `<a class="btn ghost tiny" href="${esc(wa)}" target="_blank" rel="noopener">WhatsApp</a>` : ""}
        ${c.email ? `<a class="btn ghost tiny" href="mailto:${esc(c.email)}">Email</a>` : ""}
      </div>
    </div>

    ${state.statsMissing ? `<div class="setup-note"><b>Setup দরকার:</b> v_customer_stats পাওয়া যায়নি — <code>${esc(SQL_HINT)}</code></div>` : ""}

    <div class="od-grid">
      <div class="od-box">
        <h4>Activity</h4>
        <p>Orders <b>${ordersCount}</b></p>
        <p>First order <b>${esc(fmtDate(first))}</b></p>
        <p>Last order <b>${esc(fmtDate(last))}</b></p>
      </div>
      <div class="od-box">
        <h4>Value</h4>
        <p>Total spend <b>${esc(money(spend))}</b></p>
        <p>AOV <b>${esc(money(aov))}</b></p>
        <p>Profile role <b>${esc(local ? local.role : "customer")}</b></p>
      </div>
    </div>

    <h4 class="od-title">Tags</h4>
    ${state.tagsMissing ? `<p class="small">customer_tags নেই — <code>${esc(SQL_HINT)}</code></p>` : ""}
    <div id="crmTags" class="crm-tags">
      ${state.tags.length
        ? state.tags.map((t) => `<span class="chip">${esc(t)} <button class="crm-tag-x" type="button" data-crm-untag="${esc(t)}" title="Remove">✕</button></span>`).join("")
        : `<span class="small">No tags yet.</span>`}
    </div>
    <form id="crmTagForm" class="crm-inline-form">
      <input id="crmTagInput" placeholder="vip / wholesale / follow-up" maxlength="40">
      <button class="btn ghost tiny" type="submit">Add tag</button>
    </form>

    <h4 class="od-title">Notes</h4>
    ${state.notesMissing ? `<p class="small">customer_notes নেই — <code>${esc(SQL_HINT)}</code></p>` : ""}
    <div id="crmNotes" class="crm-notes">
      ${state.notes.length
        ? state.notes.map((n) => `<article class="crm-note">
            <p>${esc(n.note)}</p>
            <small>${esc(n.author || "admin")} · ${esc(fmtDate(n.created_at))}</small>
          </article>`).join("")
        : `<p class="small">No notes yet.</p>`}
    </div>
    <form id="crmNoteForm" class="crm-note-form">
      <label class="field"><span>New note</span><textarea id="crmNoteInput" rows="3" placeholder="Size preference, delivery instruction…"></textarea></label>
      <button class="btn gold tiny" type="submit">Save note</button>
    </form>

    <h4 class="od-title">Recent orders</h4>
    <div class="table-wrap">
      <table class="table">
        <thead><tr><th>Order</th><th>Date</th><th>Items</th><th>Total</th><th>Status</th></tr></thead>
        <tbody>
          ${state.orders.length
            ? state.orders.map((o) => `<tr>
                <td class="small">${esc(o.order_no || "—")}</td>
                <td class="small">${esc(fmtDate(o.created_at))}</td>
                <td class="num">${itemCountOf(o)}</td>
                <td class="num">${esc(money(o.total))}</td>
                <td class="small">${esc(o.status || "—")}</td>
              </tr>`).join("")
            : `<tr><td colspan="5" class="small">এই কাস্টমারের কোনো অর্ডার পাওয়া যায়নি।</td></tr>`}
        </tbody>
      </table>
    </div>

    <p id="crmMsg" class="msg"></p>
  `;

  bindDrawer();
}

function crmFlash(text, kind) {
  const el = $("#crmMsg");
  if (!el) return;
  el.className = "msg" + (kind ? " " + kind : "");
  el.textContent = text || "";
}

function bindDrawer() {
  $$("[data-crm-untag]").forEach((btn) => {
    btn.addEventListener("click", () => removeTag(btn.dataset.crmUntag));
  });

  $("#crmTagForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    await addTag();
  });

  $("#crmNoteForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    await addNote();
  });
}

async function addTag() {
  const db = getDb();
  const c = state.current;
  const input = $("#crmTagInput");
  if (!db || !c || !input) return;
  const tag = input.value.trim().toLowerCase();
  if (!tag) return;
  try {
    const { error } = await db.from("customer_tags").insert({ user_id: c.id, tag });
    if (error) throw error;
    input.value = "";
    if (!state.tags.includes(tag)) state.tags.push(tag);
    state.tags.sort();
    renderDrawer();
    crmFlash("Tag added.", "ok");
  } catch (err) {
    if (isMissing(err)) { crmFlash("customer_tags নেই — " + SQL_HINT, "err"); return; }
    crmFlash("Tag যোগ হয়নি: " + (err.message || "unknown"), "err");
  }
}

async function removeTag(tag) {
  const db = getDb();
  const c = state.current;
  if (!db || !c || !tag) return;
  try {
    const { error } = await db.from("customer_tags").delete().eq("user_id", cid).eq("tag", tag);
    if (error) throw error;
    state.tags = state.tags.filter((t) => t !== tag);
    renderDrawer();
    crmFlash("Tag removed.", "ok");
  } catch (err) {
    crmFlash("Tag মুছতে ব্যর্থ: " + (err.message || "unknown"), "err");
  }
}

async function addNote() {
  const db = getDb();
  const c = state.current;
  const input = $("#crmNoteInput");
  if (!db || !c || !input) return;
  const note = input.value.trim();
  if (!note) return;
  try {
    const { data, error } = await db
      .from("customer_notes")
      .insert({ user_id: c.id, note, author: state.actor || "admin" })
      .select("id,note,author,created_at")
      .single();
    if (error) throw error;
    if (data) state.notes.unshift(data);
    input.value = "";
    renderDrawer();
    crmFlash("Note saved.", "ok");
  } catch (err) {
    if (isMissing(err)) { crmFlash("customer_notes নেই — " + SQL_HINT, "err"); return; }
    crmFlash("Note সেভ হয়নি: " + (err.message || "unknown"), "err");
  }
}

/* ------------------------- stock alert notify ------------------------- */
function stockNotifyRows() {
  const tbody = $("#ctAlertRows");
  if (!tbody) return;
  $$("tr", tbody).forEach((row) => {
    if (row.querySelector("[data-ct2-alert-notify]")) return;
    const cb = row.querySelector("[data-ct-alert-notified]");
    if (!cb) return;
    const cells = row.querySelectorAll("td");
    if (cells.length < 3) return;
    const product = (cells[0].querySelector(".who") || cells[0]).textContent.trim();
    const contact = cells[1].textContent.trim();
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "btn ghost tiny";
    btn.dataset.ct2AlertNotify = cb.dataset.ctAlertNotified || "";
    btn.dataset.ct2Product = product;
    btn.dataset.ct2Contact = contact;
    btn.textContent = "Notify";
    btn.title = "WhatsApp link + notified_at সেট করুন";
    const lastCell = cells[cells.length - 1];
    lastCell.appendChild(btn);
  });
}

async function notifyStockAlert(btn) {
  const db = getDb();
  if (!db) return;
  const id = btn.dataset.ct2AlertNotify;
  const product = btn.dataset.ct2Product || "পণ্যটি";
  const contact = btn.dataset.ct2Contact || "";

  const message = `আসসালামু আলাইকুম! আপনি অপেক্ষা করছিলেন — "${product}" আবার স্টকে এসেছে। এখনই অর্ডার করুন: ${location.origin}/products.html`;
  const link = waLink(contact, message);

  if (link) window.open(link, "_blank", "noopener");
  else toast("কন্টাক্টে ফোন নম্বর নেই — WhatsApp লিংক বানানো যায়নি।", "err");

  try {
    const { error } = await db
      .from("stock_alerts")
      .update({ notified: true, notified_at: new Date().toISOString(), channel: "whatsapp" })
      .eq("id", id);
    if (error) throw error;
    toast("notified_at সেট হয়েছে (whatsapp)।", "ok");
  } catch (err) {
    if (err && err.code === "PGRST204") {
      try {
        const { error: retryErr } = await db.from("stock_alerts").update({ notified: true }).eq("id", id);
        if (retryErr) throw retryErr;
        toast("notified=true (notified_at/channel কলাম নেই — " + SQL_HINT + ")", "");
        return;
      } catch (e2) { /* fall through */ }
    }
    toast("notified_at সেট হয়নি: " + (err.message || "unknown"), "err");
  }
}

function watchStockAlerts() {
  const tbody = $("#ctAlertRows");
  if (!tbody) return;
  stockNotifyRows();
  const obs = new MutationObserver(() => stockNotifyRows());
  obs.observe(tbody, { childList: true });

  tbody.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-ct2-alert-notify]");
    if (!btn) return;
    e.preventDefault();
    notifyStockAlert(btn);
  });
}

/* ------------------------- wiring ------------------------- */
function bind() {
  $("#customerRows")?.addEventListener("click", (e) => {
    const row = e.target.closest("[data-crm-user]");
    if (!row) return;
    const id = row.dataset.crmUser;
    const list = window.ShopNozAdminCustomers && window.ShopNozAdminCustomers.list
      ? window.ShopNozAdminCustomers.list()
      : [];
    const customer = list.find((c) => String(c.id) === String(id)) || { id };
    openDrawer(customer);
  });

  $("#crmDrawerClose")?.addEventListener("click", closeDrawer);
  $("#crmDrawer")?.addEventListener("click", (e) => {
    if (e.target === $("#crmDrawer")) closeDrawer();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && $("#crmDrawer") && !$("#crmDrawer").hidden) closeDrawer();
  });

  bindFilters();
  watchStockAlerts();
}

document.addEventListener("admin:ready", (e) => {
  state.actor = (e.detail || {}).email || "";
  getDb();
});

bind();
