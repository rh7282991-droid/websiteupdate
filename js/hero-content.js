/* ============================================================
   ShopNoz — Homepage HERO টেক্সট (Admin Settings থেকে)
   ------------------------------------------------------------
   site_settings.key = 'hero'
     { badge, title, highlight, subtitle }

   Admin → Settings → Homepage hero এ যা সেভ হয়, সেটাই এখানে বসে।
   কিছু না থাকলে HTML-এর ডিফল্ট লেখাই থেকে যায়।
   ============================================================ */

import { SUPABASE_URL, SUPABASE_ANON_KEY } from "./config.js";

const CACHE_KEY = "shopnoz_hero_cache_v1";
const CACHE_TTL = 5 * 60 * 1000;

function readCache() {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const p = JSON.parse(raw);
    if (!p || !p.at || Date.now() - p.at > CACHE_TTL) return null;
    return p.value;
  } catch (e) { return null; }
}

function writeCache(value) {
  try { localStorage.setItem(CACHE_KEY, JSON.stringify({ at: Date.now(), value })); } catch (e) { /* ignore */ }
}

async function fetchHero() {
  const cached = readCache();
  if (cached) return cached;

  const url = SUPABASE_URL.replace(/\/+$/, "") +
    "/rest/v1/site_settings?select=value&key=eq.hero&limit=1";

  const res = await fetch(url, {
    headers: { apikey: SUPABASE_ANON_KEY, Authorization: "Bearer " + SUPABASE_ANON_KEY },
    cache: "no-store"
  });
  if (!res.ok) throw new Error("hero fetch " + res.status);

  const rows = await res.json();
  const value = (Array.isArray(rows) && rows[0] && rows[0].value) || null;
  writeCache(value);
  return value;
}

/* "show*" false হলে ওই অংশটা সাইট থেকে সরে যায় (delete/remove) */
function toggle(el, show) {
  if (!el) return;
  el.style.display = show === false ? "none" : "";
}

function apply(value) {
  if (!value || typeof value !== "object") return;

  const badge = document.getElementById("heroBadge");
  const titleText = document.getElementById("heroTitleText");
  const title = document.getElementById("heroTitle");
  const highlight = document.getElementById("heroHighlight");
  const sub = document.getElementById("heroSub");

  const clean = (v) => String(v == null ? "" : v).trim();
  const shown = (flag) => value[flag] !== false && value[flag] !== "false";

  const b = clean(value.badge);
  const t = clean(value.title);
  const h = clean(value.highlight);
  const s = clean(value.subtitle);

  /* ---- ব্যাজ ---- */
  if (badge) {
    if (b) badge.textContent = b;
    toggle(badge, shown("showBadge"));
  }

  /* ---- শিরোনাম (সাদা অংশ) ---- */
  if (titleText && t) titleText.textContent = t;
  toggle(titleText, shown("showTitle"));

  /* ---- হাইলাইট (সোনালি অংশ) ---- */
  if (highlight && h) highlight.textContent = h;
  toggle(highlight, shown("showHighlight"));

  /* সাদা ও সোনালি দুটোই বন্ধ হলে পুরো h1-ই লুকাই */
  if (title) {
    const bothHidden = !shown("showTitle") && !shown("showHighlight");
    title.style.display = bothHidden ? "none" : "";
  }

  /* ---- সাবটাইটেল ---- */
  if (sub) {
    if (s) sub.textContent = s;
    toggle(sub, shown("showSubtitle"));
  }
}

async function boot() {
  if (!document.getElementById("heroTitle")) return;   /* হোমপেজ নয় */
  try {
    const value = await fetchHero();
    apply(value);
  } catch (err) {
    console.info("[ShopNoz] hero content skipped:", err && err.message);
  }
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", boot);
} else {
  boot();
}

/* অ্যাডমিন সেভ করার পর একই ব্রাউজারে সাথে সাথে দেখতে */
window.shopnozRefreshHero = function () {
  try { localStorage.removeItem(CACHE_KEY); } catch (e) { /* ignore */ }
  boot();
};
