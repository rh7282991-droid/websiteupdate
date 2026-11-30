/* ============================================================
   ShopNoz Admin — Security surface
   ------------------------------------------------------------
   • Settings → Two-factor authentication (TOTP, admin_mfa)
   • Settings → Admin accounts (admins + admin_roles)
   • Settings → Backup instructions card (static)
   ব্যাকএন্ড: supabase/feat-2fa.sql (mfa_status / mfa_enroll /
   mfa_confirm / mfa_disable)। SQL না চললে শুধু এই কার্ডগুলো
   একটি hint দেখায় — Settings-এর বাকি কার্ড অপরিবর্তিত থাকে।
   সিক্রেট (TOTP) ব্রাউজারেই তৈরি হয়, কোনো বাইরের সার্ভিসে যায় না।
   ============================================================ */

import { createAdminClient, isSupabaseConfigured } from "./supabase-client.js";

/* অ্যাডমিন RPC এখন টোকেন ছাড়া চলে না — SECURITY-lock-admin-rpc.sql */
function adminTok() {
  try {
    return sessionStorage.getItem("shopnoz_admin_token")
        || localStorage.getItem("shopnoz_admin_token")
        || "";
  } catch (e) { return ""; }
}


const TOKEN_KEY = "shopnoz_admin_token";
const SETUP_HINT = "supabase/feat-2fa.sql রান করুন";
const ROLES = ["owner", "manager", "staff"];

let db = null;
let me = "";
let loaded = false;

/* pending TOTP enrollment secret — memory only, never storage/console */
let tfaSecret = "";
let admins = [];
let roleMap = new Map();
let mfaMap = new Map();

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const esc = (v) =>
  String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const fmtStamp = (v) => {
  if (!v) return "—";
  const d = new Date(v);
  if (isNaN(d)) return "—";
  return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "2-digit" }) +
    " · " + d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
};

function ensureClient() {
  if (db) return db;
  let token = "";
  try { token = sessionStorage.getItem(TOKEN_KEY) || ""; } catch (e) {}
  if (!isSupabaseConfigured || !token) return null;
  db = createAdminClient(token);
  return db;
}

function toast(text, kind) {
  document.dispatchEvent(new CustomEvent("admin:toast", { detail: { text, kind: kind || "" } }));
}

function isMissing(error) {
  if (!error) return false;
  const code = String(error.code || "");
  const text = String(error.message || "");
  return /PGRST20[25]|PGRST116|404/.test(code) || /PGRST20[25]|Could not find the function|does not exist|schema cache/i.test(text);
}

function setupNote(el, extra) {
  if (!el) return;
  el.hidden = false;
  el.innerHTML = `⚠️ <b>${esc(SETUP_HINT)}</b> — SQL Editor-এ চালালেই এই কার্ড সক্রিয় হবে। Settings-এর বাকি কার্ড আগের মতোই কাজ করে।` +
    (extra ? ` <span class="muted-sm">${esc(extra)}</span>` : "");
}

function msg(el, text, kind) {
  if (!el) return;
  el.className = "msg" + (kind ? " " + kind : "");
  el.textContent = text || "";
}

/* ------------------------------------------------------------
   boot — admin.js `admin:ready` পাঠায় লগইনের পর
   ------------------------------------------------------------ */
document.addEventListener("admin:ready", (e) => {
  const d = e.detail || {};
  if (d.db) db = d.db;
  if (d.email) me = d.email;
  init();
});

document.addEventListener("admin:tab", (e) => {
  if ((e.detail || {}).tab !== "settings") return;
  if (!ensureClient()) return;
  if (!loaded) {
    init();
    return;
  }
  /* ট্যাব আবার খুললে রিফ্রেশ — SQL নতুন করে চালালেও আপডেট দেখা যাবে */
  loadTfa();
  loadAdmins();
});

function init() {
  if (loaded) return;
  if (!ensureClient()) return;
  if (!$("#secTfaPanel")) return;
  if (!me) me = ($("#adminEmail")?.textContent || "").trim();
  loaded = true;
  bindTfa();
  bindAdmins();
  loadTfa();
  loadAdmins();
}

/* ------------------------------------------------------------
   base32 (RFC 4648) — ব্রাউজারেই তৈরি, 160-bit → 32 chars
   ------------------------------------------------------------ */
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

function randomBytes(n) {
  const out = new Uint8Array(n);
  crypto.getRandomValues(out);
  return out;
}

function base32(bytes) {
  let bits = 0;
  let value = 0;
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    value = (value << 8) | bytes[i];
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

function otpauth(secret, email) {
  const label = encodeURIComponent("ShopNoz:" + (email || "admin"));
  return "otpauth://totp/" + label + "?secret=" + encodeURIComponent(secret) + "&issuer=ShopNoz";
}

const onlyDigits = (el) => { el.value = String(el.value || "").replace(/\D/g, "").slice(0, 6); };

async function copyText(text) {
  const value = String(text || "");
  if (!value) return false;
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(value);
      return true;
    }
  } catch (e) { /* fallback নিচে */ }
  try {
    const ta = document.createElement("textarea");
    ta.value = value;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  } catch (e) {
    return false;
  }
}

/* ------------------------------------------------------------
   2FA card
   ------------------------------------------------------------ */
function bindTfa() {
  $("#secTfaEnable")?.addEventListener("click", enableTfa);
  $("#secTfaConfirm")?.addEventListener("click", confirmTfa);
  $("#secTfaDisable")?.addEventListener("click", disableTfa);

  ["#secTfaCode", "#secTfaDisableCode"].forEach((sel) => {
    const el = $(sel);
    if (!el) return;
    el.addEventListener("input", () => onlyDigits(el));
    el.addEventListener("paste", () => setTimeout(() => onlyDigits(el), 0));
  });

  $("#secTfaCode")?.addEventListener("keydown", (e) => { if (e.key === "Enter") confirmTfa(); });
  $("#secTfaDisableCode")?.addEventListener("keydown", (e) => { if (e.key === "Enter") disableTfa(); });

  $("#secTfaCopySecret")?.addEventListener("click", async () => {
    const ok = await copyText($("#secTfaSecret")?.value || "");
    msg($("#secTfaMsg"), ok ? "সিক্রেট কপি হয়েছে।" : "কপি করা যায়নি — হাতে সিলেক্ট করে কপি করুন।", ok ? "ok" : "err");
  });
  $("#secTfaCopyUri")?.addEventListener("click", async () => {
    const ok = await copyText($("#secTfaUri")?.value || "");
    msg($("#secTfaMsg"), ok ? "otpauth URI কপি হয়েছে।" : "কপি করা যায়নি — হাতে সিলেক্ট করে কপি করুন।", ok ? "ok" : "err");
  });
}

function showTfa(mode) {
  const off = $("#secTfaOff");
  const enroll = $("#secTfaEnroll");
  const on = $("#secTfaOn");
  if (off) off.hidden = mode !== "off";
  if (enroll) enroll.hidden = mode !== "enroll";
  if (on) on.hidden = mode !== "on";
}

async function loadTfa() {
  const status = $("#secTfaStatus");
  const note = $("#secTfaSetup");
  if (!db) return;
  if (status) status.textContent = "লোড হচ্ছে…";

  const { data, error } = await db.rpc("mfa_status");
  if (error) {
    if (isMissing(error)) {
      setupNote(note);
      if (status) status.textContent = "2FA এখনো সেটআপ হয়নি।";
      showTfa("");
      return;
    }
    if (status) status.textContent = "স্ট্যাটাস পড়া যায়নি।";
    msg($("#secTfaMsg"), error.message || "mfa_status ব্যর্থ", "err");
    return;
  }

  if (!data || data.ok !== true) {
    if (status) status.textContent = data && data.error === "NOT_ADMIN" ? "শুধু অ্যাডমিন নিজের 2FA দেখতে পারেন।" : "স্ট্যাটাস পাওয়া যায়নি।";
    showTfa("");
    return;
  }

  if (data.enabled) {
    secretBoxHide();
    if (status) status.innerHTML = `অবস্থা: <span class="chip up">সক্রিয়</span> — লগইনে ৬ সংখ্যার কোড লাগবে।`;
    showTfa("on");
    return;
  }

  if (status) status.innerHTML = `অবস্থা: <span class="chip warn">নিষ্ক্রিয়</span>`;
  showTfa("off");

  /* অসম্পূর্ণ enrollment থাকলে (secret আছে, confirm হয়নি) সেটাই দেখাও */
  if (data.secret) {
    tfaSecret = String(data.secret).toUpperCase();
    fillEnroll(tfaSecret);
    showTfa("enroll");
    msg($("#secTfaMsg"), "আগের সেটআপ অসম্পূর্ণ — কোড দিয়ে যাচাই করে চালু করুন।", "");
  }
}

function fillEnroll(secret) {
  const secretInput = $("#secTfaSecret");
  const uriInput = $("#secTfaUri");
  if (secretInput) secretInput.value = secret;
  if (uriInput) uriInput.value = otpauth(secret, me);
}

async function enableTfa() {
  const btn = $("#secTfaEnable");
  msg($("#secTfaMsg"), "");
  if (btn) { btn.disabled = true; btn.textContent = "সিক্রেট তৈরি হচ্ছে…"; }

  try {
    const secret = base32(randomBytes(20)); // 32 chars, never leaves the device
    const { data, error } = await db.rpc("mfa_enroll", { p_secret: secret });
    if (error) {
      if (isMissing(error)) {
        setupNote($("#secTfaSetup"));
        msg($("#secTfaMsg"), SETUP_HINT + " — তারপর আবার চেষ্টা করুন।", "err");
      } else {
        msg($("#secTfaMsg"), "এনরোল করা যায়নি: " + (error.message || "unknown"), "err");
      }
      return;
    }
    if (!data || data.ok !== true) {
      const code = data && data.error;
      msg($("#secTfaMsg"), code === "NOT_ADMIN" ? "শুধু অ্যাডমিন 2FA চালু করতে পারেন।" : "এনরোল ব্যর্থ: " + (code || "unknown"), "err");
      return;
    }

    tfaSecret = String(data.secret || secret).toUpperCase();
    fillEnroll(tfaSecret);
    showTfa("enroll");
    msg($("#secTfaMsg"), "সিক্রেট অ্যাপে যোগ করে অ্যাপে দেখানো ৬ সংখ্যার কোড দিন।", "ok");
    $("#secTfaCode")?.focus();
  } catch (err) {
    msg($("#secTfaMsg"), (err && err.message) || "এনরোল ব্যর্থ", "err");
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = "2FA চালু করুন"; }
  }
}

function secretBoxHide() {
  tfaSecret = "";
  const s = $("#secTfaSecret");
  const u = $("#secTfaUri");
  const c = $("#secTfaCode");
  if (s) s.value = "";
  if (u) u.value = "";
  if (c) c.value = "";
}

async function confirmTfa() {
  const codeEl = $("#secTfaCode");
  const btn = $("#secTfaConfirm");
  if (!codeEl) return;
  onlyDigits(codeEl);
  const code = codeEl.value;
  if (!/^\d{6}$/.test(code)) {
    msg($("#secTfaMsg"), "৬ সংখ্যার কোড দিন।", "err");
    codeEl.focus();
    return;
  }

  if (btn) { btn.disabled = true; btn.textContent = "যাচাই হচ্ছে…"; }
  try {
    const { data, error } = await db.rpc("mfa_confirm", { p_code: code });
    if (error) {
      if (isMissing(error)) setupNote($("#secTfaSetup"));
      msg($("#secTfaMsg"), (error.message || "mfa_confirm ব্যর্থ"), "err");
      return;
    }
    if (!data || data.ok !== true) {
      const errCode = data && data.error;
      msg($("#secTfaMsg"),
        errCode === "INVALID_CODE"
          ? "কোড মেলেনি — অ্যাপের নতুন কোড দিন।"
          : errCode === "NOT_ENROLLED"
            ? "আগে '2FA চালু করুন' চাপুন।"
            : "কনফার্ম ব্যর্থ: " + (errCode || "unknown"),
        "err");
      return;
    }

    secretBoxHide();
    $("#secTfaStatus").innerHTML = `অবস্থা: <span class="chip up">সক্রিয়</span> — লগইনে ৬ সংখ্যার কোড লাগবে।`;
    showTfa("on");
    if ($("#secTfaCode")) $("#secTfaCode").value = "";
    if ($("#secTfaDisableCode")) $("#secTfaDisableCode").value = "";
    msg($("#secTfaMsg"), "2FA চালু হয়েছে। পরের লগইন থেকে কোড লাগবে।", "ok");
    toast("2FA চালু হয়েছে", "ok");
    /* Admin accounts টেবিলের 2FA কলাম সাথে সাথে আপডেট */
    try { await loadTfa(); } catch (e) {}
    try { loadAdmins(); } catch (e) {}
  } catch (err) {
    msg($("#secTfaMsg"), (err && err.message) || "কনফার্ম ব্যর্থ", "err");
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = "যাচাই করে চালু করুন"; }
  }
}

async function disableTfa() {
  const codeEl = $("#secTfaDisableCode");
  const btn = $("#secTfaDisable");
  if (!codeEl) return;
  onlyDigits(codeEl);
  const code = codeEl.value;
  if (!/^\d{6}$/.test(code)) {
    msg($("#secTfaMsg"), "বর্তমান ৬ সংখ্যার কোড দিন।", "err");
    codeEl.focus();
    return;
  }

  if (btn) { btn.disabled = true; btn.textContent = "বন্ধ করা হচ্ছে…"; }
  try {
    const { data, error } = await db.rpc("mfa_disable", { p_code: code });
    if (error) {
      if (isMissing(error)) setupNote($("#secTfaSetup"));
      msg($("#secTfaMsg"), (error.message || "mfa_disable ব্যর্থ"), "err");
      return;
    }
    if (!data || data.ok !== true) {
      msg($("#secTfaMsg"),
        data && data.error === "INVALID_CODE" ? "কোড মেলেনি — আবার চেষ্টা করুন।" : "বন্ধ করা যায়নি।",
        "err");
      return;
    }

    codeEl.value = "";
    secretBoxHide();
    $("#secTfaStatus").innerHTML = `অবস্থা: <span class="chip warn">নিষ্ক্রিয়</span>`;
    showTfa("off");
    if ($("#secTfaDisableCode")) $("#secTfaDisableCode").value = "";
    if ($("#secTfaCode")) $("#secTfaCode").value = "";
    msg($("#secTfaMsg"), "2FA বন্ধ হয়েছে।", "ok");
    toast("2FA বন্ধ হয়েছে", "");
    try { await loadTfa(); } catch (e) {}
    try { loadAdmins(); } catch (e) {}
  } catch (err) {
    msg($("#secTfaMsg"), (err && err.message) || "বন্ধ করা যায়নি", "err");
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = "2FA বন্ধ করুন"; }
  }
}

/* ------------------------------------------------------------
   Admin accounts card
   ------------------------------------------------------------ */
function bindAdmins() {
  $("#secAdminAddForm")?.addEventListener("submit", addAdmin);
  $("#secAdminRows")?.addEventListener("click", onAdminRowClick);
  $("#secAdminRows")?.addEventListener("change", onAdminRowChange);
}

async function loadAdmins() {
  const tbody = $("#secAdminRows");
  const note = $("#secAdminsSetup");
  if (!db || !tbody) return;
  tbody.innerHTML = `<tr><td colspan="5" class="small">লোড হচ্ছে…</td></tr>`;

  const { data, error } = await db.rpc("admin_list_admins", { p_token: adminTok() });
  if (error) {
    if (isMissing(error)) {
      setupNote(note, "admin account helper ফাংশনও দরকার (add_admin / list_admin_accounts)।");
      tbody.innerHTML = `<tr><td colspan="5" class="small">${SETUP_HINT} — তারপর রিফ্রেশ করুন।</td></tr>`;
    } else if (/42501|permission denied/i.test(String(error.code || "") + " " + String(error.message || ""))) {
      setupNote(note, "list_admin_accounts ফাংশনে anon/authenticated-এর GRANT দরকার।");
      tbody.innerHTML = `<tr><td colspan="5" class="small">অনুমতি নেই — ডেটাবেসে GRANT যোগ করুন।</td></tr>`;
    } else if (/NOT_ADMIN/i.test(String(error.message || ""))) {
      tbody.innerHTML = `<tr><td colspan="5" class="small">অ্যাডমিন সেশন শেষ — আবার লগইন করুন।</td></tr>`;
    } else {
      tbody.innerHTML = `<tr><td colspan="5" class="small">তালিকা পড়া যায়নি: ${esc(error.message || "")}</td></tr>`;
    }
    return;
  }

  admins = Array.isArray(data) ? data : [];
  roleMap = new Map();
  mfaMap = new Map();

  /* admin_roles — RLS is_admin() টোকেন দেখে; ব্যর্থ হলে role গুলো "—" */
  try {
    const { data: rows, error: e1 } = await db.from("admin_roles").select("email,role");
    if (!e1 && Array.isArray(rows)) rows.forEach((r) => r && r.email && roleMap.set(String(r.email).toLowerCase(), r.role));
  } catch (e) {}

  /* admin_mfa — টেবিলটা RLS-এ বন্ধ (secret), তাই RPC দিয়ে শুধু email + enabled */
  try {
    let rows = null;
    const flags = await db.rpc("admin_mfa_flags");
    if (!flags.error && Array.isArray(flags.data)) {
      rows = flags.data;
    } else {
      const direct = await db.from("admin_mfa").select("email,enabled");
      if (!direct.error && Array.isArray(direct.data)) rows = direct.data;
    }
    if (Array.isArray(rows)) {
      rows.forEach((r) => r && r.email && mfaMap.set(String(r.email).toLowerCase(), !!r.enabled));
    }
  } catch (e) {}

  renderAdmins();
}

function renderAdmins() {
  const tbody = $("#secAdminRows");
  if (!tbody) return;

  if (!admins.length) {
    tbody.innerHTML = `<tr><td colspan="5" class="small">কোনো অ্যাডমিন নেই — নিচের ফর্মে যোগ করুন।</td></tr>`;
    return;
  }

  tbody.innerHTML = admins.map((a) => {
    const email = String(a.email || "");
    const key = email.toLowerCase();
    const role = roleMap.get(key) || "—";
    const isMe = me && key === String(me).toLowerCase();
    const mfaKnown = mfaMap.has(key);
    const mfaOn = mfaMap.get(key) === true;
    const mfaCell = mfaKnown
      ? (mfaOn ? `<span class="chip up">on</span>` : `<span class="chip warn">off</span>`)
      : "—";
    const roleCell = role === "—"
      ? `<span class="muted-sm">—</span>`
      : `<select class="sec-role-select" data-role-for="${esc(email)}" title="রোল বদলান">
           ${ROLES.map((r) => `<option value="${r}"${r === role ? " selected" : ""}>${r}</option>`).join("")}
         </select>`;

    return `<tr data-email="${esc(email)}">
      <td><span class="who">${esc(email)}</span>${isMe ? `<span class="small">আপনি (লগইন করা অ্যাকাউন্ট)</span>` : ""}</td>
      <td>${roleCell}</td>
      <td class="sec-mfa">${mfaCell}</td>
      <td class="small">${fmtStamp(a.last_sign_in_at)}</td>
      <td class="sec-row-actions">
        <button class="btn ghost tiny" type="button" data-act="pw">পাসওয়ার্ড বদলান</button>
        <button class="btn ghost tiny" type="button" data-act="del"${isMe ? ` disabled title="নিজের অ্যাকাউন্ট সরানো যাবে না"` : ""}>সরান</button>
        <div class="sec-inline" data-pw-box hidden>
          <input type="password" data-pw-input autocomplete="new-password" placeholder="নতুন পাসওয়ার্ড (min 8)" aria-label="New password for ${esc(email)}">
          <button class="btn gold tiny" type="button" data-act="pw-save">সেভ</button>
          <button class="btn ghost tiny" type="button" data-act="pw-cancel">×</button>
        </div>
      </td>
    </tr>`;
  }).join("");
}

function rowEmail(tr) {
  return String(tr?.getAttribute("data-email") || "").toLowerCase();
}

async function onAdminRowClick(e) {
  const btn = e.target.closest("[data-act]");
  if (!btn) return;
  const tr = btn.closest("tr");
  if (!tr) return;
  const email = rowEmail(tr);
  const act = btn.dataset.act;
  const out = $("#secAdminsMsg");

  if (act === "pw") {
    const box = tr.querySelector("[data-pw-box]");
    if (!box) return;
    box.hidden = !box.hidden;
    if (!box.hidden) box.querySelector("[data-pw-input]")?.focus();
    return;
  }

  if (act === "pw-cancel") {
    const box = tr.querySelector("[data-pw-box]");
    if (box) {
      box.hidden = true;
      const input = box.querySelector("[data-pw-input]");
      if (input) input.value = "";
    }
    return;
  }

  if (act === "pw-save") {
    const input = tr.querySelector("[data-pw-input]");
    const password = input ? input.value : "";
    if (password.length < 8) {
      msg(out, "পাসওয়ার্ড কমপক্ষে ৮ অক্ষরের হতে হবে।", "err");
      input?.focus();
      return;
    }
    btn.disabled = true;
    try {
      const { data, error } = await db.rpc("admin_set_password", { p_token: adminTok(), p_email: email, p_password: password });
      if (input) input.value = "";
      if (error) {
        if (isMissing(error)) setupNote($("#secAdminsSetup"));
        msg(out, (error.message || "পাসওয়ার্ড বদলানো যায়নি"), "err");
        return;
      }
      const text = String(data || "");
      if (/^(ERROR|NOT FOUND)/i.test(text)) {
        msg(out, text, "err");
        return;
      }
      const box = tr.querySelector("[data-pw-box]");
      if (box) box.hidden = true;
      msg(out, `পাসওয়ার্ড বদলানো হয়েছে — ${email}`, "ok");
      toast("পাসওয়ার্ড আপডেট হয়েছে", "ok");
    } catch (err) {
      msg(out, (err && err.message) || "পাসওয়ার্ড বদলানো যায়নি", "err");
    } finally {
      btn.disabled = false;
    }
    return;
  }

  if (act === "del") {
    if (email && me && email === String(me).toLowerCase()) {
      msg(out, "নিজের লগইন করা অ্যাকাউন্ট সরানো যাবে না।", "err");
      return;
    }
    if (!window.confirm(`${email} কে অ্যাডমিন থেকে সরাবেন? (Auth অ্যাকাউন্ট থাকবে, শুধু ড্যাশবোর্ড বন্ধ হবে।)`)) return;
    btn.disabled = true;
    try {
      const { data, error } = await db.rpc("admin_remove_admin", { p_token: adminTok(), p_email: email });
      if (error) {
        if (isMissing(error)) setupNote($("#secAdminsSetup"));
        msg(out, (error.message || "সরানো যায়নি"), "err");
        return;
      }
      const text = String(data || "");
      if (/^(ERROR|NOT FOUND)/i.test(text)) {
        msg(out, text, "err");
        return;
      }
      msg(out, `সরানো হয়েছে — ${email}`, "ok");
      toast("অ্যাডমিন সরানো হয়েছে", "");
      await loadAdmins();
    } catch (err) {
      msg(out, (err && err.message) || "সরানো যায়নি", "err");
    } finally {
      btn.disabled = false;
    }
  }
}

async function onAdminRowChange(e) {
  const sel = e.target.closest(".sec-role-select");
  if (!sel) return;
  const email = String(sel.getAttribute("data-role-for") || "").toLowerCase();
  const role = String(sel.value || "");
  const out = $("#secAdminsMsg");
  if (!email || !ROLES.includes(role)) return;

  sel.disabled = true;
  try {
    const { error } = await db.from("admin_roles").upsert({ email, role }, { onConflict: "email" });
    if (error) {
      if (isMissing(error)) setupNote($("#secAdminsSetup"));
      msg(out, "রোল সেভ হয়নি: " + (error.message || "unknown"), "err");
      sel.value = roleMap.get(email) || sel.value;
      return;
    }
    roleMap.set(email, role);
    msg(out, `রোল আপডেট — ${email} → ${role}`, "ok");
    toast("রোল আপডেট হয়েছে", "ok");
  } catch (err) {
    msg(out, (err && err.message) || "রোল সেভ হয়নি", "err");
  } finally {
    sel.disabled = false;
  }
}

async function addAdmin(e) {
  e.preventDefault();
  const out = $("#secAdminAddMsg");
  const emailEl = $("#secAdminEmail");
  const passEl = $("#secAdminPassword");
  const roleEl = $("#secAdminRole");
  const btn = $("#secAdminAddForm button[type=submit]");
  if (!emailEl || !passEl) return;

  const email = emailEl.value.trim().toLowerCase();
  const password = passEl.value;
  const role = roleEl ? roleEl.value : "staff";

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    msg(out, "সঠিক ইমেইল দিন।", "err");
    emailEl.focus();
    return;
  }
  if (password.length < 8) {
    msg(out, "পাসওয়ার্ড কমপক্ষে ৮ অক্ষরের হতে হবে।", "err");
    passEl.focus();
    return;
  }
  if (!ROLES.includes(role)) {
    msg(out, "রোল বেছে নিন।", "err");
    return;
  }
  if (admins.some((a) => String(a.email || "").toLowerCase() === email)) {
    msg(out, "এই ইমেইল আগেই অ্যাডমিন হিসেবে আছে — পাসওয়ার্ড বদলাতে সারির বাটন ব্যবহার করুন।", "err");
    return;
  }

  if (btn) btn.disabled = true;
  msg(out, "যোগ করা হচ্ছে…", "");
  try {
    const { data, error } = await db.rpc("admin_add_admin", { p_token: adminTok(), p_email: email, p_password: password });
    passEl.value = "";
    if (error) {
      if (isMissing(error)) setupNote($("#secAdminsSetup"));
      msg(out, (error.message || "অ্যাডমিন যোগ করা যায়নি"), "err");
      return;
    }
    const text = String(data || "");
    if (/^(ERROR|NOT FOUND)/i.test(text)) {
      msg(out, text, "err");
      return;
    }

    /* রোল আলাদা টেবিলে — ব্যর্থ হলেও অ্যাডমিন তৈরি হয়েছে */
    const { error: roleErr } = await db.from("admin_roles").upsert({ email, role }, { onConflict: "email" });
    if (roleErr) {
      msg(out, `${email} যোগ হয়েছে, কিন্তু রোল সেভ হয়নি: ${roleErr.message || "unknown"}`, "err");
    } else {
      msg(out, `${email} অ্যাডমিন হিসেবে যোগ হয়েছে (${role})।`, "ok");
      toast("নতুন অ্যাডমিন যোগ হয়েছে", "ok");
    }

    emailEl.value = "";
    if (roleEl) roleEl.value = "manager";
    await loadAdmins();
  } catch (err) {
    msg(out, (err && err.message) || "অ্যাডমিন যোগ করা যায়নি", "err");
  } finally {
    if (btn) btn.disabled = false;
  }
}
