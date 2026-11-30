/* ============================================================
   ShopNoz Admin — NOTIFICATION MANAGER
   ------------------------------------------------------------
   • notifications CRUD: title / body / kind / audience / link / active
   • কাস্টমার profile.html-এর ইনবক্সে দেখবে (is_active = true)
   • টেবিল না থাকলে (PGRST205) setup note — প্যানেল ভাঙে না
   ============================================================ */

import { createAdminClient } from "./supabase-client.js";

const TOKEN_KEY = "shopnoz_admin_token";
const SQL_HINT = "supabase/feat-notifications.sql রান করুন";

const $ = (s, r = document) => r.querySelector(s);
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const state = { db: null, rows: [], editingId: null, canManage: true, loadedOnce: false, missing: false };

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

function setMsg(text, kind) {
  const el = $("#ntfMsg");
  if (!el) return;
  el.textContent = text || "";
  el.className = "msg span2" + (kind ? " " + kind : "");
}

function fmtDate(iso) {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
  } catch (e) { return String(iso).slice(0, 16); }
}

const KIND_LABEL = { info: "Info", offer: "Offer", order: "Order", stock: "Stock" };

function render() {
  const body = $("#ntfBodyRows");
  const count = $("#ntfCount");
  const setup = $("#ntfSetup");
  if (!body) return;

  if (state.missing) {
    if (setup) { setup.hidden = false; setup.textContent = "Notifications টেবিল পাওয়া যায়নি — " + SQL_HINT; }
    body.innerHTML = `<tr><td colspan="5" class="small">টেবিল নেই (${esc(SQL_HINT)})</td></tr>`;
    return;
  }
  if (setup) setup.hidden = true;

  if (count) count.textContent = state.rows.length + " টি";

  if (!state.rows.length) {
    body.innerHTML = `<tr><td colspan="5" class="small">এখনো কোনো নোটিফিকেশন নেই।</td></tr>`;
    return;
  }

  body.innerHTML = state.rows.map((row) => {
    const kind = String(row.kind || "info");
    return `<tr>
      <td><b>${esc(row.title)}</b><br><span class="small">${esc(String(row.body || "").slice(0, 70))}${String(row.body || "").length > 70 ? "…" : ""}</span></td>
      <td>${esc(KIND_LABEL[kind] || kind)}</td>
      <td>${row.is_active ? '<span class="chip ok">live</span>' : '<span class="chip">off</span>'}</td>
      <td class="small">${esc(fmtDate(row.created_at))}</td>
      <td class="row-actions">
        <button class="icon-btn" data-act="edit" data-id="${esc(row.id)}" title="Edit">✎</button>
        <button class="icon-btn" data-act="toggle" data-id="${esc(row.id)}" title="Publish / unpublish">${row.is_active ? "⏸" : "▶"}</button>
        <button class="icon-btn danger" data-act="del" data-id="${esc(row.id)}" title="Delete">🗑</button>
      </td>
    </tr>`;
  }).join("");

  body.querySelectorAll("button[data-act]").forEach((btn) => {
    btn.addEventListener("click", () => action(btn.dataset.act, btn.dataset.id));
  });
}

async function load() {
  const db = getDb();
  if (!db) return;

  const { data, error } = await db
    .from("notifications")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(200);

  if (error) {
    state.missing = /does not exist|relation|PGRST205|42P01/i.test(error.message || "");
    if (!state.missing) setMsg("লোড করা যায়নি: " + error.message, "error");
    render();
    return;
  }

  state.missing = false;
  state.rows = Array.isArray(data) ? data : [];
  state.loadedOnce = true;
  render();
}

function resetForm() {
  state.editingId = null;
  const title = $("#ntfFormTitle");
  if (title) title.textContent = "নতুন নোটিফিকেশন";
  ["#ntfTitle", "#ntfBody", "#ntfLink"].forEach((s) => { const el = $(s); if (el) el.value = ""; });
  const kind = $("#ntfKind"); if (kind) kind.value = "info";
  const aud = $("#ntfAudience"); if (aud) aud.value = "all";
  const active = $("#ntfActive"); if (active) active.checked = true;
}

async function submit(event) {
  event.preventDefault();
  const db = getDb();
  if (!db) { setMsg("লগইন সেশন নেই — আবার লগইন করুন।", "error"); return; }
  if (!state.canManage) { setMsg("শুধু owner/manager পারবে।", "error"); return; }

  const payload = {
    title: ($("#ntfTitle")?.value || "").trim(),
    body: ($("#ntfBody")?.value || "").trim(),
    kind: ($("#ntfKind")?.value || "info"),
    audience: ($("#ntfAudience")?.value || "all"),
    link: ($("#ntfLink")?.value || "").trim() || null,
    is_active: Boolean($("#ntfActive")?.checked)
  };

  if (payload.title.length < 2) { setMsg("শিরোনাম দিন।", "error"); return; }
  if (payload.body.length < 2) { setMsg("বার্তা লিখুন।", "error"); return; }

  const btn = $("#ntfForm button[type=submit]");
  if (btn) btn.disabled = true;
  setMsg("সেভ হচ্ছে…", "info");

  try {
    if (state.editingId) {
      const { error } = await db.from("notifications").update(payload).eq("id", state.editingId);
      if (error) throw error;
      setMsg("আপডেট হয়েছে।", "success");
    } else {
      const { error } = await db.from("notifications").insert(payload);
      if (error) throw error;
      setMsg("পাঠানো হয়েছে — কাস্টমার প্রোফাইলে দেখাবে।", "success");
    }
    resetForm();
    await load();
    toast("নোটিফিকেশন সেভ হয়েছে", "success");
  } catch (error) {
    setMsg("সেভ হয়নি: " + (error.message || error), "error");
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function action(kind, id) {
  const db = getDb();
  const row = state.rows.find((r) => String(r.id) === String(id));
  if (!db || !row) return;

  if (kind === "edit") {
    state.editingId = row.id;
    const title = $("#ntfFormTitle");
    if (title) title.textContent = "এডিট করুন";
    if ($("#ntfTitle")) $("#ntfTitle").value = row.title || "";
    if ($("#ntfBody")) $("#ntfBody").value = row.body || "";
    if ($("#ntfLink")) $("#ntfLink").value = row.link || "";
    if ($("#ntfKind")) $("#ntfKind").value = row.kind || "info";
    if ($("#ntfAudience")) $("#ntfAudience").value = row.audience || "all";
    if ($("#ntfActive")) $("#ntfActive").checked = Boolean(row.is_active);
    setMsg("এডিট মোড — সেভ করুন।", "info");
    return;
  }

  if (kind === "toggle") {
    const { error } = await db.from("notifications").update({ is_active: !row.is_active }).eq("id", row.id);
    if (error) { setMsg("বদলানো যায়নি: " + error.message, "error"); return; }
    await load();
    return;
  }

  if (kind === "del") {
    if (!window.confirm("এই নোটিফিকেশনটা ডিলিট করবেন?")) return;
    const { error } = await db.from("notifications").delete().eq("id", row.id);
    if (error) { setMsg("ডিলিট হয়নি: " + error.message, "error"); return; }
    await load();
    toast("ডিলিট হয়েছে");
  }
}

function bind() {
  $("#ntfForm")?.addEventListener("submit", submit);
  $("#ntfReset")?.addEventListener("click", resetForm);

  document.addEventListener("admin:tab", (e) => {
    if ((e.detail || {}).tab === "notifications") load();
  });

  document.addEventListener("admin:role", (e) => {
    const d = e.detail || {};
    if (typeof d.canManage === "boolean") state.canManage = d.canManage;
  });

  document.addEventListener("admin:ready", (e) => {
    const d = e.detail || {};
    if (d.db) state.db = d.db;
    state.canManage = d.canManage !== false;
    render();
  });
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", bind);
} else {
  bind();
}
