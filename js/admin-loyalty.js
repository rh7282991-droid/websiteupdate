/* ============================================================
   ShopNoz Admin — LOYALTY
   ------------------------------------------------------------
   #tab-loyalty
     KPI  → total points issued / active members / redeemed / tier 2+
     list → loyalty_accounts (email, points, tier, lifetime, updated)
     act  → RPC loyalty_apply(p_user, p_points, p_reason)
   টেবিল/RPC না থাকলে শুধু setup note — কিছুই throw করে না।
   ============================================================ */

import { createAdminClient } from "./supabase-client.js";

const TOKEN_KEY = "shopnoz_admin_token";
const SQL_HINT = "supabase/feat-loyalty-crm.sql রান করুন";

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const num = (n) => Number(n || 0).toLocaleString("en-US");

const state = {
  db: null,
  actor: "",
  accounts: [],
  ledger: [],
  search: "",
  missing: { accounts: "", ledger: "" },
  loaded: false,
  loading: false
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

function fmtDateTime(v) {
  if (!v) return "—";
  const d = new Date(v);
  if (isNaN(d)) return "—";
  return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "2-digit" }) + " · " +
    d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
}

function setupNote(sel, text) {
  const el = $(sel);
  if (!el) return;
  if (!text) { el.hidden = true; el.innerHTML = ""; return; }
  el.hidden = false;
  el.innerHTML = `<b>Setup দরকার:</b> ${esc(text)} — <code>${esc(SQL_HINT)}</code>`;
}

function memberLabel(userId) {
  const acc = state.accounts.find((a) => String(a.user_id) === String(userId));
  return acc && acc.email ? acc.email : String(userId || "—").slice(0, 8);
}

/* ------------------------- load ------------------------- */
async function loadLoyalty() {
  const db = getDb();
  if (!db) return;
  state.loading = true;

  try {
    const { data, error } = await db
      .from("loyalty_accounts")
      .select("user_id,email,points,lifetime_points,tier,updated_at")
      .order("updated_at", { ascending: false })
      .limit(500);
    if (error) throw error;
    state.accounts = data || [];
    state.missing.accounts = "";
    setupNote("#lySetup", "");
  } catch (err) {
    state.accounts = [];
    state.missing.accounts = isMissing(err) ? (err.message || SQL_HINT) : "";
    if (state.missing.accounts) setupNote("#lySetup", "loyalty_accounts টেবিল পাওয়া যায়নি");
    else toast("লয়্যালটি লোড ব্যর্থ: " + (err.message || "unknown"), "err");
  }

  try {
    const { data, error } = await db
      .from("loyalty_ledger")
      .select("id,user_id,delta,reason,created_at")
      .order("created_at", { ascending: false })
      .limit(60);
    if (error) throw error;
    state.ledger = data || [];
    state.missing.ledger = "";
  } catch (err) {
    state.ledger = [];
    state.missing.ledger = isMissing(err) ? (err.message || SQL_HINT) : "";
    if (state.missing.ledger && !state.missing.accounts) {
      setupNote("#lySetup", "loyalty_ledger টেবিল পাওয়া যায়নি");
    }
  }

  state.loaded = true;
  state.loading = false;
  renderLoyalty();
}

/* ------------------------- render ------------------------- */
function renderLoyalty() {
  const q = state.search;
  const rows = state.accounts.filter((a) => {
    if (!q) return true;
    return String(a.email || "").toLowerCase().includes(q) || String(a.user_id || "").includes(q);
  });

  const lifetimeIssued = state.accounts.reduce((s, a) => s + (Number(a.lifetime_points) || 0), 0);
  const balance = state.accounts.reduce((s, a) => s + (Number(a.points) || 0), 0);
  const redeemed = Math.max(lifetimeIssued - balance, 0);

  const setText = (sel, text) => { const el = $(sel); if (el) el.textContent = text; };
  setText("#lyKpiIssued", num(lifetimeIssued));
  setText("#lyKpiMembers", num(state.accounts.filter((a) => (Number(a.points) || 0) > 0).length));
  setText("#lyKpiRedeemed", num(redeemed));
  setText("#lyKpiTiers", num(state.accounts.filter((a) => ["gold", "platinum"].includes(String(a.tier || "").toLowerCase())).length));
  setText("#lyMemberCount", String(rows.length));

  const body = $("#lyRows");
  if (body) {
    body.innerHTML = rows.length
      ? rows.map((a) => `<tr>
          <td><span class="who">${esc(a.email || "—")}</span><span class="small">${esc(String(a.user_id || "").slice(0, 8))}</span></td>
          <td class="num">${num(a.points)}</td>
          <td><span class="status">${esc(a.tier || "silver")}</span></td>
          <td class="num">${num(a.lifetime_points)}</td>
          <td class="small">${esc(fmtDateTime(a.updated_at))}</td>
          <td><div class="row-actions">
            <button class="btn ghost tiny" type="button" data-ly-adjust="${esc(a.user_id)}">Adjust</button>
          </div></td>
        </tr>`).join("")
      : `<tr><td colspan="6" class="small">কোনো লয়্যালটি মেম্বার নেই।</td></tr>`;
  }
  const empty = $("#lyEmpty");
  if (empty) empty.hidden = rows.length > 0;

  const lbody = $("#lyLedgerRows");
  if (lbody) {
    lbody.innerHTML = state.ledger.length
      ? state.ledger.map((l) => {
          const delta = Number(l.delta) || 0;
          return `<tr>
            <td class="small">${esc(fmtDateTime(l.created_at))}</td>
            <td class="small">${esc(memberLabel(l.user_id))}</td>
            <td class="num" style="color:${delta < 0 ? "var(--bad)" : "var(--ok)"}">${delta > 0 ? "+" : ""}${num(delta)}</td>
            <td class="small">${esc(l.reason || "—")}</td>
          </tr>`;
        }).join("")
      : `<tr><td colspan="4" class="small">এখনো কোনো লেজার এন্ট্রি নেই।</td></tr>`;
  }
  const lempty = $("#lyLedgerEmpty");
  if (lempty) lempty.hidden = state.ledger.length > 0;

  $$("[data-ly-adjust]").forEach((btn) => {
    btn.addEventListener("click", () => adjustPoints(btn.dataset.lyAdjust));
  });
}

/* ------------------------- actions ------------------------- */
async function adjustPoints(userId) {
  const db = getDb();
  if (!db || !userId) return;

  const raw = window.prompt("কত পয়েন্ট যোগ/বিয়োগ করবেন? (যেমন +100 বা -50)", "100");
  if (raw === null) return;
  const delta = Math.trunc(Number(String(raw).replace(/[^0-9+-]/g, "")));
  if (!Number.isFinite(delta) || delta === 0) {
    toast("সঠিক পয়েন্ট দিন (0 নয়)।", "err");
    return;
  }

  const reason = window.prompt("কারণ (ledger-এ সেভ হবে)", "admin adjust");
  if (reason === null) return;

  try {
    const { data, error } = await db.rpc("loyalty_apply", {
      p_user: userId,
      p_points: delta,
      p_reason: String(reason || "").trim() || "admin_adjust"
    });
    if (error) throw error;
    if (data && data.ok === false) {
      toast("অ্যাডজাস্ট হয়নি: " + (data.error || "unknown"), "err");
      return;
    }
    const msg = $("#lyMsg");
    if (msg) {
      msg.className = "msg ok";
      msg.textContent = `Applied ${delta > 0 ? "+" : ""}${delta} → new balance ${num(data && data.points)}`;
    }
    await loadLoyalty();
  } catch (err) {
    if (isMissing(err)) {
      setupNote("#lySetup", "loyalty_apply() পাওয়া যায়নি");
      toast(SQL_HINT, "err");
    } else {
      toast("অ্যাডজাস্ট ব্যর্থ: " + (err.message || "unknown"), "err");
    }
  }
}

/* ------------------------- wiring ------------------------- */
function bind() {
  $("#lySearch")?.addEventListener("input", (e) => {
    state.search = e.target.value.toLowerCase().trim();
    renderLoyalty();
  });
}

document.addEventListener("admin:ready", (e) => {
  const d = e.detail || {};
  state.actor = d.email || "";
  getDb();
  if (state.loaded) loadLoyalty();
});

document.addEventListener("admin:tab", (e) => {
  const tab = String((e.detail || {}).tab || "");
  if (tab !== "loyalty") return;
  if (!getDb()) return;
  if (!state.loaded) loadLoyalty();
  else renderLoyalty();
});

bind();
