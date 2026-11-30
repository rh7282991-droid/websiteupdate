/* ============================================================
   ShopNoz Admin — CLIENT ERROR VIEWER
   ------------------------------------------------------------
   `client_errors` টেবিলের সর্বশেষ ২০০টি এরর (select শুধু অ্যাডমিন)।
   • টেক্সট ফিল্টার (message / url / user agent)
   • message-এ ক্লিক → সম্পূর্ণ stack খোলে
   • Delete all (শুধু owner/manager)
   • টেবিল না থাকলে setup note — বাকি ট্যাব অক্ষত
   ============================================================ */

import { createAdminClient } from "./supabase-client.js";

const TOKEN_KEY = "shopnoz_admin_token";
const SQL_HINT = "supabase/feat-ops-2.sql রান করুন";
const STAFF_LOCK_TIP = "শুধু owner/manager পারবে";

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmtDate = (v) => {
  const d = v ? new Date(v) : null;
  if (!d || isNaN(d)) return "—";
  return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short" }) + " · " +
    d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
};

const state = {
  db: null,
  canManage: true,
  rows: [],
  filter: "",
  missing: "",
  loaded: false,
  busy: false
};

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

function isMissing(err) {
  if (!err) return false;
  const code = String(err.code || "");
  return code === "PGRST205" || code === "42P01" ||
    /could not find the table|relation .* does not exist|schema cache/i.test(String(err.message || ""));
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", bind);
} else {
  bind();
}

function bind() {
  document.addEventListener("admin:ready", (e) => {
    const d = e.detail || {};
    if (d.db) state.db = d.db;
    state.canManage = d.canManage !== false;
    applyRole();
  });
  document.addEventListener("admin:role", (e) => {
    state.canManage = (e.detail || {}).canManage !== false;
    applyRole();
  });
  document.addEventListener("admin:tab", (e) => {
    if ((e.detail || {}).tab === "errors") loadErrors();
  });

  $("#errorSearch")?.addEventListener("input", (e) => {
    state.filter = String(e.target.value || "").toLowerCase().trim();
    renderErrors();
  });
  $("#errorsDeleteAll")?.addEventListener("click", deleteAllErrors);

  /* message click → expand stack; safe under re-renders */
  $("#errorRows")?.addEventListener("click", (e) => {
    const trigger = e.target.closest("[data-error-toggle]");
    if (!trigger) return;
    const detail = trigger.closest("tr")?.nextElementSibling;
    if (detail) detail.hidden = !detail.hidden;
  });

  applyRole();
}

function applyRole() {
  const btn = $("#errorsDeleteAll");
  if (btn) {
    btn.hidden = !state.canManage;
    btn.disabled = !state.canManage;
    btn.title = state.canManage ? "" : STAFF_LOCK_TIP;
  }
}

async function loadErrors() {
  const db = getDb();
  if (!db) return;
  const setup = $("#errorsSetup");
  if (state.busy) return;
  state.busy = true;

  try {
    const { data, error } = await db
      .from("client_errors")
      .select("id,message,stack,url,user_agent,created_at")
      .order("created_at", { ascending: false })
      .limit(200);
    if (error) throw error;

    state.rows = data || [];
    state.missing = "";
    if (setup) setup.hidden = true;
  } catch (err) {
    state.rows = [];
    state.missing = isMissing(err) ? (err.message || "table missing") : "";
    if (setup) {
      if (state.missing) {
        setup.hidden = false;
        setup.innerHTML = `<b>client_errors টেবিল পাওয়া যায়নি।</b> ${esc(SQL_HINT)} রান করুন। <span class="muted-sm">(${esc(state.missing)})</span>`;
      } else {
        setup.hidden = false;
        setup.innerHTML = `<b>এরর লোড করা যায়নি।</b> <span class="muted-sm">${esc(err.message || "")}</span>`;
      }
    }
    console.warn("client_errors load failed:", err.message);
  } finally {
    state.loaded = true;
    state.busy = false;
    renderErrors();
  }
}

function truncated(text, max) {
  const s = String(text || "");
  return s.length > max ? s.slice(0, max) + "…" : s;
}

function matches(row) {
  if (!state.filter) return true;
  return [row.message, row.url, row.user_agent].join(" ").toLowerCase().includes(state.filter);
}

function renderErrors() {
  const body = $("#errorRows");
  if (!body) return;

  const rows = state.rows.filter(matches);

  body.innerHTML = rows.map((r) => {
    const msg = String(r.message || "(no message)");
    const ua = truncated(String(r.user_agent || "—"), 60);
    return `<tr>
      <td class="small">${fmtDate(r.created_at)}</td>
      <td><button class="link ops-err-msg" type="button" data-error-toggle title="${esc(msg)}">${esc(truncated(msg, 90))}</button></td>
      <td class="small">${esc(truncated(String(r.url || "—"), 60))}</td>
      <td class="small">${esc(ua)}</td>
    </tr>
    <tr class="ops-stack-row" hidden><td colspan="4"><pre class="ops-stack">${esc(r.stack || "(no stack)")}\n\nURL: ${esc(r.url || "—")}\nUA: ${esc(r.user_agent || "—")}</pre></td></tr>`;
  }).join("");

  const empty = $("#errorsEmpty");
  if (empty) {
    empty.hidden = rows.length > 0;
    empty.textContent = state.missing
      ? "client_errors টেবিল নেই — " + SQL_HINT + " রান করুন।"
      : (state.rows.length ? "এই ফিল্টারে কিছু নেই।" : "No client errors logged.");
  }
  const count = $("#errorCount");
  if (count) count.textContent = String(rows.length);

  const del = $("#errorsDeleteAll");
  if (del) del.disabled = !state.canManage || !!state.missing;
}

async function deleteAllErrors() {
  const db = getDb();
  if (!db) return;
  if (!state.canManage) { toast(STAFF_LOCK_TIP, "err"); return; }
  if (!confirm("সব client error মুছে ফেলবেন? এটি ফেরানো যাবে না।")) return;

  const btn = $("#errorsDeleteAll");
  if (btn) { btn.disabled = true; btn.textContent = "মুছছে…"; }
  try {
    const { data, error } = await db.from("client_errors").delete().gte("id", 0).select("id");
    if (error) throw error;

    const deleted = (data || []).length;
    if (!deleted && state.rows.length) {
      toast("ডিলিট করা যায়নি — client_errors-এ delete policy নেই (" + SQL_HINT + ")।", "err");
      return;
    }

    state.rows = [];
    renderErrors();
    toast(deleted + " client error মুছে ফেলা হয়েছে।", "ok");
  } catch (err) {
    toast("Delete failed: " + err.message, "err");
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = "Delete all"; }
  }
}
