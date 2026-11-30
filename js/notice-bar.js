/* ============================================================
   ShopNoz — Storefront NOTICE BAR
   ------------------------------------------------------------
   Admin → Settings → Storefront → Notice bar এ যা সেভ হয়
   (site_settings.key = 'notice', value = { enabled, text })
   সেটা সাইটের উপরে দেখায়।

   আগে এই ফাইলটা ছিল না — তাই সেভ হলেও সাইটে কিছু দেখাত না।
   ============================================================ */

import { SUPABASE_URL, SUPABASE_ANON_KEY } from "./config.js";

const CACHE_KEY = "shopnoz_notice_cache_v1";
const CACHE_TTL_ON = 5 * 60 * 1000;   /* চালু থাকলে ৫ মিনিট ক্যাশ */
/* বন্ধ থাকলে ক্যাশ করি না — নাহলে Owner চালু করার পরেও পুরনো
   "বন্ধ" তথ্য দেখিয়ে বারটা আসে না (ঠিক এই সমস্যাটাই হয়েছিল)। */
const DISMISS_KEY = "shopnoz_notice_dismissed";
const BAR_ID = "snNoticeBar";

function readCache() {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !parsed.at) return null;

    const v = parsed.value;
    const isOn = !!(v && (v.enabled === true || v.enabled === "true") && String(v.text || "").trim());
    if (!isOn) return null;                       /* বন্ধ/খালি কখনো ক্যাশ থেকে নয় */
    if (Date.now() - parsed.at > CACHE_TTL_ON) return null;
    return v;
  } catch (e) {
    return null;
  }
}

function writeCache(value) {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify({ at: Date.now(), value }));
  } catch (e) { /* ignore */ }
}

async function fetchNotice() {
  const cached = readCache();
  if (cached !== null) return cached;

  const url = SUPABASE_URL.replace(/\/+$/, "") +
    "/rest/v1/site_settings?select=value&key=eq.notice&limit=1";

  const res = await fetch(url, {
    headers: {
      apikey: SUPABASE_ANON_KEY,
      Authorization: "Bearer " + SUPABASE_ANON_KEY
    },
    cache: "no-store"
  });

  if (!res.ok) throw new Error("notice fetch " + res.status);
  const rows = await res.json();
  const value = (Array.isArray(rows) && rows[0] && rows[0].value) || null;
  writeCache(value);
  return value;
}

/* নোটিশের লেখার সাথে মিলে গেলে dismissal সরে যায় —
   মানে Owner টেক্সট বদলালে সবাই আবার দেখবে */
function dismissKey(text) {
  let hash = 0;
  for (let i = 0; i < text.length; i++) hash = (hash * 31 + text.charCodeAt(i)) | 0;
  return DISMISS_KEY + ":" + hash;
}

function isDismissed(text) {
  try { return sessionStorage.getItem(dismissKey(text)) === "1"; } catch (e) { return false; }
}

function markDismissed(text) {
  try { sessionStorage.setItem(dismissKey(text), "1"); } catch (e) { /* ignore */ }
}

function injectStyles() {
  if (document.getElementById("snNoticeStyles")) return;
  const style = document.createElement("style");
  style.id = "snNoticeStyles";
  style.textContent = `
#${BAR_ID}{
  position:relative;z-index:25;
  width:100%;
  padding:0;
  background:linear-gradient(90deg,rgba(216,178,92,.22),rgba(216,178,92,.10) 60%,rgba(216,178,92,.20));
  border-bottom:1px solid rgba(216,178,92,.38);
  color:#f6e7c4;
  font:600 13.5px/1.45 Inter,Arial,sans-serif;
  animation:snNoticeIn .28s ease;
}
#${BAR_ID} .sn-nb-inner{
  max-width:1120px;margin:0 auto;
  display:flex;align-items:center;gap:10px;
  padding:11px 18px;
}
@keyframes snNoticeIn{from{opacity:0;transform:translateY(-6px)}to{opacity:1;transform:none}}
#${BAR_ID} .sn-nb-dot{
  flex:0 0 7px;width:7px;height:7px;border-radius:50%;
  background:#f2c96a;box-shadow:0 0 0 3px rgba(242,201,106,.22);
}
#${BAR_ID} .sn-nb-text{flex:1 1 auto;min-width:0;overflow-wrap:anywhere}
#${BAR_ID} .sn-nb-x{
  flex:0 0 auto;width:24px;height:24px;display:grid;place-items:center;
  border:0;border-radius:50%;padding:0;cursor:pointer;
  background:rgba(255,255,255,.10);color:inherit;
  font:400 15px/1 Inter,Arial,sans-serif;
  transition:background .15s ease;
}
#${BAR_ID} .sn-nb-x:hover{background:rgba(255,255,255,.22)}

/* হালকা থিমে পড়ার উপযোগী রঙ */
body.light-mode #${BAR_ID}{
  background:linear-gradient(90deg,rgba(216,178,92,.34),rgba(255,248,232,.92) 60%,rgba(216,178,92,.30));
  color:#5c4212;
  border-bottom-color:rgba(184,138,50,.45);
}
body.light-mode #${BAR_ID} .sn-nb-dot{background:#b8871f;box-shadow:0 0 0 3px rgba(184,135,31,.18)}
body.light-mode #${BAR_ID} .sn-nb-x{background:rgba(92,66,18,.12)}
body.light-mode #${BAR_ID} .sn-nb-x:hover{background:rgba(92,66,18,.22)}

@media (max-width:520px){
  #${BAR_ID}{font-size:12.5px}
  #${BAR_ID} .sn-nb-inner{padding:10px 14px}
}
`;
  document.head.appendChild(style);
}

function renderBar(text) {
  if (document.getElementById(BAR_ID)) return;

  const bar = document.createElement("div");
  bar.id = BAR_ID;
  bar.setAttribute("role", "status");

  const dot = document.createElement("span");
  dot.className = "sn-nb-dot";

  const body = document.createElement("span");
  body.className = "sn-nb-text";
  body.textContent = text;              /* কখনো HTML হিসেবে বসে না — XSS নিরাপদ */

  const close = document.createElement("button");
  close.className = "sn-nb-x";
  close.type = "button";
  close.setAttribute("aria-label", "Dismiss notice");
  close.innerHTML = "&times;";
  close.addEventListener("click", () => {
    markDismissed(text);
    bar.remove();
  });

  const inner = document.createElement("div");
  inner.className = "sn-nb-inner";
  inner.appendChild(dot);
  inner.appendChild(body);
  inner.appendChild(close);
  bar.appendChild(inner);

  /* body-র একদম শুরুতে বসাই — কোনো পেজ নিজের কনটেইনার
     আবার রেন্ডার করলেও বারটা মুছে যাবে না */
  const first = document.body.firstChild;
  if (first) document.body.insertBefore(bar, first);
  else document.body.appendChild(bar);
}

/* ------------------------------------------------------------
   DEMO মোড — ডেটাবেসে কিছু না লিখেই বারটা দেখার উপায়
   ব্যবহার: index.html?notice_demo=1
   ------------------------------------------------------------ */
const DEMO_TEXT = "Demo notice ✨ — your announcement text appears here";

function demoText() {
  try {
    const q = new URLSearchParams(location.search);
    if (q.get("notice_demo") !== "1" && location.hash !== "#notice-demo") return "";
    const custom = q.get("text");
    return (custom ? decodeURIComponent(custom) : DEMO_TEXT).slice(0, 300);
  } catch (e) {
    return location.hash === "#notice-demo" ? DEMO_TEXT : "";
  }
}

async function boot() {
  const demo = demoText();
  if (demo) {
    injectStyles();
    renderBar(demo);
    document.documentElement.setAttribute("data-notice-demo", "1");
    return;
  }

  try {
    const value = await fetchNotice();
    if (!value) return;

    const enabled = value.enabled === true || value.enabled === "true";
    const text = String(value.text || "").trim();
    if (!enabled || !text) return;
    if (isDismissed(text)) return;

    injectStyles();
    renderBar(text);
  } catch (err) {
    /* চুপ — নোটিশ না দেখালেও সাইট চলবে */
    console.info("[ShopNoz] notice bar skipped:", err && err.message);
  }
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", boot);
} else {
  boot();
}

/* অ্যাডমিন থেকে সেভ করার পর একই ট্যাবে থাকলে সাথে সাথে দেখাবে */
window.shopnozRefreshNotice = function () {
  try { localStorage.removeItem(CACHE_KEY); } catch (e) { /* ignore */ }
  const old = document.getElementById(BAR_ID);
  if (old) old.remove();
  boot();
};
