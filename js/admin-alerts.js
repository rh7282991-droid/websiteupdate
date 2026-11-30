/* ============================================================
   ShopNoz Admin — ORDER ALERT BELL 🔔
   ------------------------------------------------------------
   • নতুন অর্ডার এলে admin_alerts-এ row তৈরি হয় (DB trigger)
   • হেডারে unread কাউন্ট + ড্রপডাউন লিস্ট
   • আইটেমে ক্লিক → অর্ডার খুলে যায় + অ্যালার্ট read (badge কমে)
   • অর্ডার ড্রয়ার নিজে খুললেও ওই অর্ডারের অ্যালার্ট read হয়ে যায়
   ============================================================ */

import { createAdminClient } from "./supabase-client.js";

const TOKEN_KEY = "shopnoz_admin_token";
const POLL_MS = 45000;

let db = null;
let items = [];
let open = false;
let timer = null;

const $ = (id) => document.getElementById(id);
const money = (n) => "৳" + Number(n || 0).toLocaleString("en-US");

function timeAgo(iso) {
  const t = new Date(iso).getTime();
  if (!t) return "";
  const diff = Math.max(0, Date.now() - t);
  const m = Math.floor(diff / 60000);
  if (m < 1) return "just now";
  if (m < 60) return m + "m";
  const h = Math.floor(m / 60);
  if (h < 24) return h + "h";
  return Math.floor(h / 24) + "d";
}

function buildBell() {
  /* বেল আইকন আর দেখানো হয় না — বন্ধ */
  if (true) return;
  if ($("adminAlertBell")) return;

  const host = document.querySelector(".top-actions");
  if (!host) return;

  const wrap = document.createElement("div");
  wrap.className = "alert-bell";
  wrap.style.position = "relative";
  wrap.innerHTML = `
    <button class="btn ghost" id="adminAlertBell" type="button" title="নতুন অর্ডার" style="position:relative">
      <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor">
        <path d="M12 22a2 2 0 002-2h-4a2 2 0 002 2zm6-6v-5a6 6 0 10-12 0v5l-2 2h16l-2-2z"/>
      </svg>
      <span id="adminAlertCount" hidden
        style="position:absolute;top:-6px;right:-6px;min-width:18px;height:18px;border-radius:999px;background:#e0483f;color:#fff;font-size:11px;line-height:18px;text-align:center;padding:0 4px">0</span>
    </button>
    <div id="adminAlertPanel" hidden
      style="position:absolute;right:0;top:44px;width:340px;max-height:420px;overflow:auto;z-index:60;background:#1b1714;border:1px solid #3a322b;border-radius:14px;box-shadow:0 18px 40px rgba(0,0,0,.5)">
      <div style="display:flex;align-items:center;justify-content:space-between;padding:12px 14px;border-bottom:1px solid #2c2621">
        <b style="font-size:13px">নতুন অর্ডার</b>
        <button id="adminAlertReadAll" class="btn ghost tiny" type="button" style="font-size:11px">সব পড়া হয়েছে</button>
      </div>
      <div id="adminAlertList" style="padding:6px"></div>
    </div>`;
  wrap.hidden = !sessionStorage.getItem(TOKEN_KEY);
  host.insertBefore(wrap, host.firstChild);

  $("adminAlertBell").addEventListener("click", (e) => {
    e.stopPropagation();
    togglePanel();
  });
  $("adminAlertReadAll").addEventListener("click", (e) => {
    e.stopPropagation();
    markAllRead();
  });
  document.addEventListener("click", (e) => {
    const panel = $("adminAlertPanel");
    if (!panel || panel.hidden) return;
    if (!e.target.closest("#adminAlertPanel") && !e.target.closest("#adminAlertBell")) {
      panel.hidden = true;
      open = false;
    }
  });
}

function renderList() {
  const list = $("adminAlertList");
  const count = $("adminAlertCount");
  if (!list || !count) return;

  const unread = items.filter((a) => !a.read_at).length;
  count.textContent = String(unread);
  count.hidden = unread === 0;

  if (!items.length) {
    list.innerHTML = `<p style="padding:14px;color:#9c9187;font-size:12px">এখনো কোনো অ্যালার্ট নেই।</p>`;
    return;
  }

  list.innerHTML = items.slice(0, 20).map((a) => `
    <button type="button" data-alert="${a.id}" data-order="${a.order_no || ""}"
      style="display:block;width:100%;text-align:left;padding:10px 12px;border:0;border-radius:10px;background:${a.read_at ? "transparent" : "rgba(212,175,55,.10)"};color:inherit;cursor:pointer">
      <span style="display:block;font-size:12.5px;font-weight:600">${a.title}</span>
      <span style="display:block;font-size:11.5px;color:#9c9187;margin-top:2px">${a.body || ""}</span>
      <span style="display:block;font-size:10.5px;color:#7c7269;margin-top:3px">${timeAgo(a.created_at)} আগে · ক্লিক করে অর্ডার দেখুন</span>
    </button>`).join("");

  list.querySelectorAll("[data-alert]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.getAttribute("data-alert");
      const orderNo = btn.getAttribute("data-order");
      markRead(id);
      closePanel();
      if (orderNo) {
        document.dispatchEvent(new CustomEvent("admin:open-order", { detail: { orderNo } }));
      }
    });
  });
}

function togglePanel() {
  const panel = $("adminAlertPanel");
  if (!panel) return;
  open = !open;
  panel.hidden = !open;
  if (open) load();
}

function closePanel() {
  const panel = $("adminAlertPanel");
  if (panel) panel.hidden = true;
  open = false;
}

async function load() {
  if (!db) return;
  try {
    const { data, error } = await db
      .from("admin_alerts")
      .select("id,title,body,order_no,created_at,read_at")
      .order("created_at", { ascending: false })
      .limit(20);
    if (error) throw error;
    items = Array.isArray(data) ? data : [];
    renderList();
  } catch (e) {
    /* টেবিল না থাকলে (feat-admin-alerts.sql চালানো হয়নি) — চুপচাপ থামি */
    const list = $("adminAlertList");
    if (list) {
      list.innerHTML = `<p style="padding:14px;color:#ffb4c5;font-size:12px">
        অ্যালার্ট চালু করতে <b>supabase/feat-admin-alerts.sql</b> রান করুন।</p>`;
    }
  }
}

async function markRead(id) {
  if (!db || !id) return;
  try {
    await db.from("admin_alerts").update({ read_at: new Date().toISOString() }).eq("id", id);
    const row = items.find((a) => a.id === id);
    if (row) row.read_at = new Date().toISOString();
    renderList();
    window.dispatchEvent(new Event("shopnoz:alerts-changed"));
  } catch (e) { /* ignore */ }
}

async function markAllRead() {
  if (!db) return;
  try {
    await db.from("admin_alerts").update({ read_at: new Date().toISOString() }).is("read_at", null);
    items = items.map((a) => ({ ...a, read_at: a.read_at || new Date().toISOString() }));
    renderList();
    window.dispatchEvent(new Event("shopnoz:alerts-changed"));
  } catch (e) { /* ignore */ }
}

/* অর্ডার ড্রয়ার খুললেই ওই অর্ডারের অ্যালার্ট read */
document.addEventListener("admin:order-drawer", async (e) => {
  if (!db) return;
  const orderNo = String(((e.detail || {}).order || {}).orderCode || "").trim();
  if (!orderNo) return;
  try {
    await db.from("admin_alerts").update({ read_at: new Date().toISOString() })
      .eq("order_no", orderNo).is("read_at", null);
    items = items.map((a) => (a.order_no === orderNo && !a.read_at ? { ...a, read_at: new Date().toISOString() } : a));
    renderList();
  } catch (err) { /* ignore */ }
});

document.addEventListener("admin:ready", (e) => {
  const token = sessionStorage.getItem(TOKEN_KEY);
  if (!token) return;
  db = createAdminClient(token);
  buildBell();
  const wrap = $("adminAlertBell") && $("adminAlertBell").parentElement;
  if (wrap) wrap.hidden = false;
  load();
  clearInterval(timer);
  timer = setInterval(load, POLL_MS);
});

document.addEventListener("admin:tab", () => {
  buildBell();
  load();
});

/* অ্যাডমিন লগইনের আগেই DOM থাকলে বেল বসিয়ে দিই, পরে client যোগ হবে */
if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", buildBell);
} else {
  buildBell();
}
