/* ============================================================
   ShopNoz Admin — INVENTORY
   ------------------------------------------------------------
   এক ট্যাবে চারটি সাব-সেকশন:
   1) Suppliers      — CRUD (`suppliers`)
   2) Stock movements— form + list (`stock_moves`; trigger products.stock আপডেট করে)
   3) Expenses       — CRUD (`expenses`)
   4) Profit         — date range → RPC `profit_summary({p_from,p_to})`
   প্রতিটি টেবিল আলাদাভাবে গার্ডেড: একটা না থাকলেও বাকিগুলো চলে।
   ============================================================ */

import { createAdminClient } from "./supabase-client.js";

const TOKEN_KEY = "shopnoz_admin_token";
const SQL_HINT = "supabase/feat-inventory.sql রান করুন";
const STAFF_LOCK_TIP = "শুধু owner/manager পারবে";

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const money = (n) => {
  const num = Number(n) || 0;
  return (num < 0 ? "− ৳" : "৳") + Math.abs(num).toLocaleString("en-US", { maximumFractionDigits: 2 });
};

const state = {
  db: null,
  actor: "",
  canManage: true,
  products: [],
  suppliers: [],
  moves: [],
  expenses: [],
  editingSupplierId: null,
  editingExpenseId: null,
  missing: { suppliers: "", moves: "", expenses: "", products: "" },
  loading: false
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
  return code === "PGRST205" || code === "42P01" || code === "PGRST202" ||
    /could not find the table|relation .* does not exist|function .* does not exist|schema cache/i.test(String(err.message || ""));
}

function flash(sel, kind, text) {
  const el = $(sel);
  if (!el) return;
  el.className = "msg" + (kind ? " " + kind : "");
  el.textContent = text || "";
}

function fmtDate(v) {
  if (!v) return "—";
  const d = new Date(v);
  if (isNaN(d)) return "—";
  return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "2-digit" });
}

function fmtDateTime(v) {
  if (!v) return "—";
  const d = new Date(v);
  if (isNaN(d)) return "—";
  return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short" }) + " · " +
    d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
}

const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/* ------------------------- loaders ------------------------- */
async function loadProducts() {
  const db = getDb();
  if (!db) return;
  try {
    const { data, error } = await db.from("products").select("id,name,stock").order("name", { ascending: true }).limit(500);
    if (error) throw error;
    state.products = data || [];
    state.missing.products = "";
  } catch (err) {
    state.products = [];
    state.missing.products = err.message || "load failed";
    console.warn("inventory products load failed:", state.missing.products);
  }
}

async function loadSuppliers() {
  const db = getDb();
  if (!db) return;
  try {
    const { data, error } = await db
      .from("suppliers")
      .select("id,name,phone,email,address,note,active,created_at")
      .order("name", { ascending: true });
    if (error) throw error;
    state.suppliers = data || [];
    state.missing.suppliers = "";
  } catch (err) {
    state.suppliers = [];
    state.missing.suppliers = isMissing(err) ? (err.message || SQL_HINT) : "";
    if (!state.missing.suppliers) console.warn("suppliers load failed:", err.message);
  }
}

async function loadMoves() {
  const db = getDb();
  if (!db) return;
  try {
    const { data, error } = await db
      .from("stock_moves")
      .select("id,product_id,kind,qty,unit_cost,supplier_id,note,created_at,actor")
      .order("created_at", { ascending: false })
      .limit(100);
    if (error) throw error;
    state.moves = data || [];
    state.missing.moves = "";
  } catch (err) {
    state.moves = [];
    state.missing.moves = isMissing(err) ? (err.message || SQL_HINT) : "";
    if (!state.missing.moves) console.warn("stock_moves load failed:", err.message);
  }
}

async function loadExpenses() {
  const db = getDb();
  if (!db) return;
  try {
    const { data, error } = await db
      .from("expenses")
      .select("id,category,amount,note,spent_at,created_at")
      .order("spent_at", { ascending: false })
      .limit(200);
    if (error) throw error;
    state.expenses = data || [];
    state.missing.expenses = "";
  } catch (err) {
    state.expenses = [];
    state.missing.expenses = isMissing(err) ? (err.message || SQL_HINT) : "";
    if (!state.missing.expenses) console.warn("expenses load failed:", err.message);
  }
}

async function loadAll(force) {
  const db = getDb();
  if (!db || state.loading) return;
  state.loading = true;
  try {
    await Promise.all([loadProducts(), loadSuppliers(), loadMoves(), loadExpenses()]);
  } finally {
    state.loading = false;
    renderAll();
  }

  /* first open → show the default 30-day profit numbers */
  if (!state.profitLoaded) {
    state.profitLoaded = true;
    runProfit();
  }
}

/* ------------------------- render ------------------------- */
function renderAll() {
  renderSupplierOptions();
  renderProductOptions();
  renderSuppliers();
  renderMoves();
  renderExpenses();
  setSetup("#invSuppliersSetup", state.missing.suppliers, "suppliers");
  setSetup("#invMovesSetup", state.missing.moves, "stock_moves");
  setSetup("#invExpensesSetup", state.missing.expenses, "expenses");
}

function setSetup(sel, missing, table) {
  const el = $(sel);
  if (!el) return;
  el.hidden = !missing;
  if (missing) el.textContent = `${table} টেবিল পাওয়া যায়নি — ${SQL_HINT}`;
}

function renderProductOptions() {
  const sel = $("#smproduct");
  if (!sel) return;
  const current = sel.value;
  sel.innerHTML = `<option value="">— select product —</option>` + state.products.map((p) =>
    `<option value="${esc(p.id)}">${esc(p.name || "Untitled")}${p.stock != null ? " · stock " + Number(p.stock) : ""}</option>`
  ).join("");
  if (current) sel.value = current;
}

function renderSupplierOptions() {
  const sel = $("#smsupplier");
  if (!sel) return;
  const current = sel.value;
  sel.innerHTML = `<option value="">— none —</option>` + state.suppliers.map((s) =>
    `<option value="${esc(s.id)}">${esc(s.name || "Supplier")}</option>`
  ).join("");
  if (current) sel.value = current;
}

function renderSuppliers() {
  const body = $("#supplierRows");
  if (!body) return;
  body.innerHTML = state.suppliers.map((s) => `<tr>
      <td><span class="who">${esc(s.name || "—")}</span><span class="small">${esc(s.address || "")}</span></td>
      <td class="small">${esc(s.phone || "—")}<br>${esc(s.email || "")}</td>
      <td class="small">${esc(s.note || "—")}</td>
      <td><span class="status ${s.active === false ? "Cancelled" : "Delivered"}">${s.active === false ? "inactive" : "active"}</span></td>
      <td><div class="row-actions">
        <button class="btn ghost tiny" type="button" data-sup-edit="${esc(s.id)}">Edit</button>
        <button class="btn ghost tiny${state.canManage ? "" : " locked"}" type="button" data-sup-del="${esc(s.id)}" ${state.canManage ? 'title="Delete"' : `disabled title="${STAFF_LOCK_TIP}"`}>Delete</button>
      </div></td>
    </tr>`).join("");

  const countEl = $("#supplierCount");
  if (countEl) countEl.textContent = String(state.suppliers.length);
  const empty = $("#suppliersEmpty");
  if (empty) {
    empty.hidden = state.suppliers.length > 0;
    empty.textContent = state.missing.suppliers ? `Suppliers table not ready — ${SQL_HINT}।` : "No suppliers yet.";
  }

  $$("[data-sup-edit]").forEach((btn) => btn.addEventListener("click", () => {
    const s = state.suppliers.find((x) => String(x.id) === btn.dataset.supEdit);
    if (s) enterSupplierEdit(s);
  }));

  $$("[data-sup-del]").forEach((btn) => btn.addEventListener("click", async () => {
    if (!state.canManage) { toast(STAFF_LOCK_TIP, "err"); return; }
    const s = state.suppliers.find((x) => String(x.id) === btn.dataset.supDel);
    if (!s) return;
    if (!confirm(`Delete supplier "${s.name || ""}"? Stock moves will keep running without a supplier.`)) return;
    const db = getDb();
    if (!db) return;
    try {
      const { error } = await db.from("suppliers").delete().eq("id", s.id);
      if (error) throw error;
      if (state.editingSupplierId === s.id) exitSupplierEdit();
      await loadSuppliers(); await loadMoves();
      renderAll();
      flash("#supplierMsg", "ok", "Supplier deleted.");
    } catch (err) {
      flash("#supplierMsg", "err", "Delete failed: " + err.message);
    }
  }));
}

function renderMoves() {
  const body = $("#stockMoveRows");
  if (!body) return;

  const productName = (id) => {
    const p = state.products.find((x) => String(x.id) === String(id));
    return p ? p.name : "—";
  };
  const supplierName = (id) => {
    const s = state.suppliers.find((x) => String(x.id) === String(id));
    return s ? s.name : "—";
  };
  const KIND_CLASS = { in: "Delivered", out: "Confirmed", damage: "Cancelled", adjust: "Shipped" };

  body.innerHTML = state.moves.map((m) => `<tr>
      <td class="small">${fmtDateTime(m.created_at)}</td>
      <td><span class="who">${esc(productName(m.product_id))}</span></td>
      <td><span class="status ${KIND_CLASS[m.kind] || "Pending"}">${esc(m.kind || "—")}</span></td>
      <td class="num">${m.kind === "in" ? "+" : m.kind === "out" || m.kind === "damage" ? "−" : ""}${Math.abs(Number(m.qty) || 0)}</td>
      <td class="num">${m.unit_cost != null ? money(m.unit_cost) : "—"}</td>
      <td class="small">${esc(supplierName(m.supplier_id))}</td>
      <td class="small">${esc(m.note || "—")}</td>
      <td class="small">${esc(m.actor || "system")}</td>
    </tr>`).join("");

  const empty = $("#stockMovesEmpty");
  if (empty) {
    empty.hidden = state.moves.length > 0;
    empty.textContent = state.missing.moves ? `stock_moves table not ready — ${SQL_HINT}।` : "No stock movements yet.";
  }
}

function renderExpenses() {
  const body = $("#expenseRows");
  if (!body) return;
  body.innerHTML = state.expenses.map((e) => `<tr>
      <td class="small">${fmtDate(e.spent_at)}</td>
      <td><span class="who">${esc(e.category || "—")}</span></td>
      <td class="num">${money(e.amount)}</td>
      <td class="small">${esc(e.note || "—")}</td>
      <td><div class="row-actions">
        <button class="btn ghost tiny" type="button" data-ex-edit="${esc(e.id)}">Edit</button>
        <button class="btn ghost tiny${state.canManage ? "" : " locked"}" type="button" data-ex-del="${esc(e.id)}" ${state.canManage ? 'title="Delete"' : `disabled title="${STAFF_LOCK_TIP}"`}>Delete</button>
      </div></td>
    </tr>`).join("");

  const countEl = $("#expenseCount");
  if (countEl) countEl.textContent = String(state.expenses.length);
  const empty = $("#expensesEmpty");
  if (empty) {
    empty.hidden = state.expenses.length > 0;
    empty.textContent = state.missing.expenses ? `expenses table not ready — ${SQL_HINT}।` : "No expenses yet.";
  }

  $$("[data-ex-edit]").forEach((btn) => btn.addEventListener("click", () => {
    const e = state.expenses.find((x) => String(x.id) === btn.dataset.exEdit);
    if (e) enterExpenseEdit(e);
  }));

  $$("[data-ex-del]").forEach((btn) => btn.addEventListener("click", async () => {
    if (!state.canManage) { toast(STAFF_LOCK_TIP, "err"); return; }
    const e = state.expenses.find((x) => String(x.id) === btn.dataset.exDel);
    if (!e) return;
    if (!confirm(`Delete expense "${e.category || ""}" ${money(e.amount)}?`)) return;
    const db = getDb();
    if (!db) return;
    try {
      const { error } = await db.from("expenses").delete().eq("id", e.id);
      if (error) throw error;
      if (state.editingExpenseId === e.id) exitExpenseEdit();
      await loadExpenses();
      renderExpenses();
      flash("#expenseMsg", "ok", "Expense deleted.");
    } catch (err) {
      flash("#expenseMsg", "err", "Delete failed: " + err.message);
    }
  }));
}

/* ------------------------- suppliers form ------------------------- */
function enterSupplierEdit(s) {
  state.editingSupplierId = s.id;
  if ($("#supname")) $("#supname").value = s.name || "";
  if ($("#supphone")) $("#supphone").value = s.phone || "";
  if ($("#supemail")) $("#supemail").value = s.email || "";
  if ($("#supaddress")) $("#supaddress").value = s.address || "";
  if ($("#supnote")) $("#supnote").value = s.note || "";
  if ($("#supactive")) $("#supactive").checked = s.active !== false;
  if ($("#saveSupplier")) $("#saveSupplier").textContent = "Update supplier";
  if ($("#supplierFormTitle")) $("#supplierFormTitle").textContent = "Edit supplier";
  flash("#supplierMsg", "", "Editing: " + (s.name || ""));
}

function exitSupplierEdit() {
  state.editingSupplierId = null;
  $("#supplierForm")?.reset();
  if ($("#supactive")) $("#supactive").checked = true;
  if ($("#saveSupplier")) $("#saveSupplier").textContent = "Add supplier";
  if ($("#supplierFormTitle")) $("#supplierFormTitle").textContent = "Add supplier";
}

async function submitSupplier(e) {
  e.preventDefault();
  const db = getDb();
  if (!db) return;
  const name = $("#supname") ? $("#supname").value.trim() : "";
  if (!name) return;

  const row = {
    name,
    phone: ($("#supphone") ? $("#supphone").value.trim() : "") || null,
    email: ($("#supemail") ? $("#supemail").value.trim() : "") || null,
    address: ($("#supaddress") ? $("#supaddress").value.trim() : "") || null,
    note: ($("#supnote") ? $("#supnote").value.trim() : "") || null,
    active: $("#supactive") ? $("#supactive").checked : true
  };

  flash("#supplierMsg", "", "Saving…");
  try {
    if (state.editingSupplierId) {
      const { error } = await db.from("suppliers").update(row).eq("id", state.editingSupplierId);
      if (error) throw error;
      flash("#supplierMsg", "ok", "Supplier updated.");
      exitSupplierEdit();
    } else {
      const { error } = await db.from("suppliers").insert(row);
      if (error) throw error;
      flash("#supplierMsg", "ok", "Supplier added.");
      $("#supplierForm")?.reset();
      if ($("#supactive")) $("#supactive").checked = true;
    }
    await loadSuppliers();
    renderAll();
  } catch (err) {
    const hint = isMissing(err) ? ` (${SQL_HINT})` : "";
    flash("#supplierMsg", "err", "Save failed: " + err.message + hint);
  }
}

/* ------------------------- stock moves ------------------------- */
async function submitMove(e) {
  e.preventDefault();
  const db = getDb();
  if (!db) return;

  const productId = $("#smproduct") ? $("#smproduct").value : "";
  const kind = $("#smkind") ? $("#smkind").value : "in";
  const qtyRaw = $("#smqty") ? $("#smqty").value.trim() : "";
  const qty = Math.round(Number(qtyRaw));

  if (!productId) { flash("#stockMoveMsg", "err", "প্রোডাক্ট বেছে নিন।"); return; }
  if (!qtyRaw || !Number.isFinite(qty) || qty === 0) {
    flash("#stockMoveMsg", "err", "Qty একটি সংখ্যা হতে হবে (adjust-এ ঋণাত্মকও চলবে)।");
    return;
  }

  const costRaw = $("#smcost") ? $("#smcost").value.trim() : "";
  const row = {
    product_id: productId,
    kind,
    qty,
    unit_cost: costRaw === "" ? null : Number(costRaw) || 0,
    supplier_id: ($("#smsupplier") ? $("#smsupplier").value : "") || null,
    note: ($("#smnote") ? $("#smnote").value.trim() : "") || null,
    actor: state.actor || "admin"
  };

  flash("#stockMoveMsg", "", "Saving…");
  try {
    const { error } = await db.from("stock_moves").insert(row);
    if (error) throw error;

    flash("#stockMoveMsg", "ok", `Stock ${kind} · ${qty} saved. products.stock আপডেট হয়েছে।`);
    if ($("#smqty")) $("#smqty").value = "";
    if ($("#smcost")) $("#smcost").value = "";
    if ($("#smnote")) $("#smnote").value = "";

    await Promise.all([loadMoves(), loadProducts()]);
    renderAll();
    /* admin.js products list + dashboard refresh */
    document.dispatchEvent(new CustomEvent("admin:products-changed"));
  } catch (err) {
    const hint = isMissing(err) ? ` (${SQL_HINT})` : "";
    flash("#stockMoveMsg", "err", "Save failed: " + err.message + hint);
  }
}

/* ------------------------- expenses form ------------------------- */
function enterExpenseEdit(x) {
  state.editingExpenseId = x.id;
  if ($("#excat")) $("#excat").value = x.category || "";
  if ($("#examount")) $("#examount").value = x.amount != null ? Number(x.amount) : "";
  if ($("#exnote")) $("#exnote").value = x.note || "";
  if ($("#exdate")) $("#exdate").value = x.spent_at ? String(x.spent_at).slice(0, 10) : "";
  if ($("#saveExpense")) $("#saveExpense").textContent = "Update expense";
  if ($("#expenseFormTitle")) $("#expenseFormTitle").textContent = "Edit expense";
  flash("#expenseMsg", "", "Editing: " + (x.category || ""));
}

function exitExpenseEdit() {
  state.editingExpenseId = null;
  $("#expenseForm")?.reset();
  if ($("#saveExpense")) $("#saveExpense").textContent = "Add expense";
  if ($("#expenseFormTitle")) $("#expenseFormTitle").textContent = "Add expense";
}

async function submitExpense(e) {
  e.preventDefault();
  const db = getDb();
  if (!db) return;

  const category = $("#excat") ? $("#excat").value.trim() : "";
  const amount = Number($("#examount") ? $("#examount").value : 0);
  if (!category) return;
  if (!Number.isFinite(amount) || amount < 0) { flash("#expenseMsg", "err", "Amount ≥ 0 হতে হবে।"); return; }

  const spentRaw = $("#exdate") ? $("#exdate").value : "";
  const row = {
    category,
    amount,
    note: ($("#exnote") ? $("#exnote").value.trim() : "") || null,
    spent_at: spentRaw || ymd(new Date())
  };

  flash("#expenseMsg", "", "Saving…");
  try {
    if (state.editingExpenseId) {
      const { error } = await db.from("expenses").update(row).eq("id", state.editingExpenseId);
      if (error) throw error;
      flash("#expenseMsg", "ok", "Expense updated.");
      exitExpenseEdit();
    } else {
      const { error } = await db.from("expenses").insert(row);
      if (error) throw error;
      flash("#expenseMsg", "ok", "Expense added.");
      $("#expenseForm")?.reset();
    }
    await loadExpenses();
    renderExpenses();
  } catch (err) {
    const hint = isMissing(err) ? ` (${SQL_HINT})` : "";
    flash("#expenseMsg", "err", "Save failed: " + err.message + hint);
  }
}

/* ------------------------- profit ------------------------- */
async function runProfit(e) {
  if (e) e.preventDefault();
  const db = getDb();
  if (!db) return;

  const from = $("#profitFrom") ? $("#profitFrom").value : "";
  const to = $("#profitTo") ? $("#profitTo").value : "";
  if (!from || !to) { flash("#profitMsg", "err", "From আর To দুটোই দিন।"); return; }
  if (from > to) { flash("#profitMsg", "err", "From, To-এর পরে হতে পারে না।"); return; }

  flash("#profitMsg", "", "Calculating…");
  try {
    const { data, error } = await db.rpc("profit_summary", { p_from: from, p_to: to });
    if (error) throw error;
    if (!data || data.ok !== true) {
      throw new Error((data && data.error) || "PROFIT_FAILED");
    }

    const set = (sel, v) => { const el = $(sel); if (el) el.textContent = money(v); };
    set("#prRevenue", data.revenue);
    set("#prCogs", data.cogs);
    set("#prExpenses", data.expenses);
    set("#prGross", data.gross);
    set("#prNet", data.net);

    const sub = $("#prNetSub");
    if (sub) sub.textContent = `${data.from || from} → ${data.to || to}`;

    flash("#profitMsg", "ok", `Profit summary · ${data.from || from} → ${data.to || to}`);
  } catch (err) {
    if (isMissing(err)) {
      /* missing RPC → inline setup note, not a hard error */
      flash("#profitMsg", "", `profit_summary পাওয়া যায়নি — ${SQL_HINT}`);
      return;
    }
    flash("#profitMsg", "err", "profit_summary failed: " + (err.message || "unknown"));
  }
}

/* ------------------------- bind ------------------------- */
function bind() {
  $("#supplierForm")?.addEventListener("submit", submitSupplier);
  $("#stockMoveForm")?.addEventListener("submit", submitMove);
  $("#expenseForm")?.addEventListener("submit", submitExpense);
  $("#profitForm")?.addEventListener("submit", runProfit);

  /* default profit range: last 30 days */
  if ($("#profitFrom") && !$("#profitFrom").value) {
    const to = new Date();
    const from = new Date();
    from.setDate(from.getDate() - 30);
    $("#profitFrom").value = ymd(from);
    $("#profitTo").value = ymd(to);
  }

  document.addEventListener("admin:tab", (e) => {
    if ((e.detail || {}).tab === "inventory") loadAll();
  });

  document.addEventListener("admin:role", (e) => {
    const d = e.detail || {};
    if (typeof d.canManage === "boolean") state.canManage = d.canManage;
    renderAll();
  });

  document.addEventListener("admin:ready", (e) => {
    const d = e.detail || {};
    if (d.db) state.db = d.db;
    state.actor = d.email || state.actor;
    state.canManage = d.canManage !== false;
    state.profitLoaded = false;   /* re-run the default range on a new session */
    loadAll();
  });
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", bind);
} else {
  bind();
}
