/* ============================================================
   ShopNoz — smart recommendations
   ------------------------------------------------------------
   তিনটি ব্লক (কনটেইনার products.html-এ):
     #snRecoRelated  → "এই ড্রেসের সাথে"  (same category_label)
     #snRecoBest     → "বেশি বিক্রি হচ্ছে" (order_items aggregate)
     #snRecoForYou    → "আপনার জন্য"      (shopnoz_recent + price band)

   কোনো টেবিল/কলাম না থাকলে বা ডেটা না থাকলে ব্লক সম্পূর্ণ লুকিয়ে
   থাকে — লেআউট শিফট করে না। সব DB স্ট্রিং esc() দিয়ে যায়।
   ============================================================ */

import { supabase, isSupabaseConfigured } from "./supabase-client.js";

const RECENT_KEY = "shopnoz_recent";
const BEST_KEY = "shopnoz_bestsellers_v1";
const CACHE_MS = 5 * 60 * 1000;
const MAX_ITEMS = 6;

let catalog = null;
let catalogAt = 0;
let currentKey = "";
const usedKeys = new Set();

/* ---------- helpers ---------- */
function esc(v) {
  return String(v == null ? "" : v).replace(/[&<>"']/g, (c) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]
  ));
}
function money(n) {
  return "৳" + (Number(n) || 0).toLocaleString("en-US");
}
function keyOf(p) {
  return String((p && (p.id || p.name)) || "").trim().toLowerCase();
}
function num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}
function readJSON(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    const out = raw ? JSON.parse(raw) : fallback;
    return out == null ? fallback : out;
  } catch (e) {
    return fallback;
  }
}

/* ---------- catalog (একবার লোড, ৫ মিনিট ক্যাশ) ---------- */
async function loadCatalog() {
  if (catalog && Date.now() - catalogAt < CACHE_MS) return catalog;
  if (!isSupabaseConfigured) return null;
  try {
    const res = await supabase
      .from("products")
      .select("id,slug,sku,name,category_label,price,old_price,image_url,sizes,badge,featured,new_arrival,description,active,tags")
      .eq("active", true)
      .limit(300);
    if (res.error) return null;
    const rows = (res.data || []).filter((p) => p && p.name);
    catalog = rows;
    catalogAt = Date.now();
    return catalog;
  } catch (e) {
    return null;
  }
}

/* ---------- card markup (existing .product card style) ---------- */
function cardHtml(p) {
  const sizes = Array.isArray(p.sizes) && p.sizes.length ? p.sizes : ["M", "L", "XL"];
  const cat = p.category_label || "Premium Collection";
  const tag = p.badge || (p.new_arrival ? "New Arrival" : (p.featured ? "Premium" : "Limited"));
  const old = p.old_price != null && num(p.old_price) > 0 ? `<del>${money(p.old_price)}</del>` : "";
  return `
    <div class="product sn-smart-card" data-product-id="${esc(p.id || "")}" data-sku="${esc(p.sku || "")}" data-cat="${esc(String(cat).toLowerCase())}">
      <button class="demo-wishlist" type="button" onclick="toggleWishlist(this)">♡</button>
      <div class="photo"><img src="${esc(p.image_url || "")}" alt="${esc(p.name)}" loading="lazy"></div>
      <div class="pbody">
        <div class="tag gold">${esc(tag)}</div>
        <div class="pcat">${esc(cat)}</div>
        <h3>${esc(p.name)}</h3>
        <div class="price"><b>${money(p.price)}</b>${old}</div>
        <div class="pc-variants${(Array.isArray(p.colors) && p.colors.map((c)=>String(c==null?"":c).trim()).filter(Boolean).length) ? "" : " is-single"}">
          <select class="demo-size-select">
            <option>Size</option>
            ${sizes.map((s) => `<option>${esc(s)}</option>`).join("")}
          </select>
          ${(Array.isArray(p.colors) && p.colors.map((c)=>String(c==null?"":c).trim()).filter(Boolean).length) ? `<select class="demo-color-select" aria-label="Color">
            <option>Color</option>
            ${p.colors.map((c)=>String(c==null?"":c).trim()).filter(Boolean).map((c) => `<option>${esc(c)}</option>`).join("")}
          </select>` : ""}
        </div>
        <button class="cart-btn" type="button" onclick="addToCartFromCard(this)">Add to Cart</button>
        <button class="demo-details-btn" type="button" onclick="openProductDemo(this)">Quick Details</button>
      </div>
    </div>`;
}

function renderBlock(sectionId, gridId, items) {
  const section = document.getElementById(sectionId);
  const grid = document.getElementById(gridId);
  if (!section || !grid) return;
  if (!items || !items.length) {
    section.hidden = true;
    grid.innerHTML = "";
    return;
  }
  grid.innerHTML = items.map(cardHtml).join("");
  section.hidden = false;
}

/* ব্লক-এর মধ্যে + ব্লকগুলোর মধ্যে ডুপ্লিকেট বাদ */
function takeUnique(list, limit) {
  const out = [];
  (list || []).forEach((p) => {
    const k = keyOf(p);
    if (!k || usedKeys.has(k)) return;
    usedKeys.add(k);
    out.push(p);
  });
  return out.slice(0, limit || MAX_ITEMS);
}

/* ---------- ১. "এই ড্রেসের সাথে" ---------- */
function resolveCurrent(list) {
  if (!list || !list.length) return null;
  if (currentKey) {
    const hit = list.find((p) => keyOf(p) === currentKey || String(p.slug || "").toLowerCase() === currentKey);
    if (hit) return hit;
  }
  /* fallback: সম্প্রতি দেখা প্রথম প্রোডাক্ট */
  const recent = readJSON(RECENT_KEY, []);
  if (Array.isArray(recent)) {
    for (const r of recent) {
      const name = String((r && (r.name || r.title)) || "").trim().toLowerCase();
      if (!name) continue;
      const hit = list.find((p) => String(p.name || "").trim().toLowerCase() === name || keyOf(p) === String(r.id || "").toLowerCase());
      if (hit) return hit;
    }
  }
  return null;
}

function relatedFor(cur, list) {
  if (!cur) return [];
  const curKey = keyOf(cur);
  const cat = String(cur.category_label || "").trim().toLowerCase();
  const price = num(cur.price);

  let rows = list.filter((p) => keyOf(p) !== curKey &&
    cat && String(p.category_label || "").trim().toLowerCase() === cat);

  /* একই ক্যাটাগরিতে কম থাকলে দাম ±৩০% ফ্যালব্যাক */
  if (rows.length < 3 && price > 0) {
    const extra = list.filter((p) => {
      if (keyOf(p) === curKey) return false;
      if (rows.some((r) => keyOf(r) === keyOf(p))) return false;
      const pp = num(p.price);
      return pp >= price * 0.7 && pp <= price * 1.3;
    });
    rows = rows.concat(extra);
  }
  return rows.slice(0, MAX_ITEMS);
}

/* ---------- ২. "বেশি বিক্রি হচ্ছে" ---------- */
function readBestCache() {
  try {
    const raw = sessionStorage.getItem(BEST_KEY);
    if (!raw) return null;
    const doc = JSON.parse(raw);
    if (!doc || !Array.isArray(doc.ids) || Date.now() - num(doc.at) > CACHE_MS) return null;
    return doc.ids;
  } catch (e) {
    return null;
  }
}
function writeBestCache(ids) {
  try {
    sessionStorage.setItem(BEST_KEY, JSON.stringify({ at: Date.now(), ids }));
  } catch (e) { /* ignore */ }
}

async function bestSellers(list) {
  let ranked = readBestCache();
  if (!ranked && isSupabaseConfigured) {
    try {
      /* order_items থেকে qty যোগ করে টপ প্রোডাক্ট — RLS/টেবিল না থাকলে চুপচাপ [] */
      const res = await supabase
        .from("order_items")
        .select("product_id,product_name,qty")
        .limit(400);
      if (res.error) return [];
      const tally = new Map();
      (res.data || []).forEach((row) => {
        const pid = row && row.product_id ? String(row.product_id) : "";
        const name = String((row && row.product_name) || "").trim();
        const k = pid || name.toLowerCase();
        if (!k) return;
        const cur = tally.get(k) || { id: pid, name, qty: 0 };
        cur.qty += num(row && row.qty) || 1;
        tally.set(k, cur);
      });
      ranked = Array.from(tally.values()).sort((a, b) => b.qty - a.qty).slice(0, 24);
      writeBestCache(ranked);
    } catch (e) {
      return [];
    }
  }
  if (!ranked || !ranked.length) return [];

  const out = [];
  ranked.forEach((row) => {
    const pid = String(row.id || "").toLowerCase();
    const name = String(row.name || "").trim().toLowerCase();
    const hit = list.find((p) => (pid && keyOf(p) === pid) ||
      (name && String(p.name || "").trim().toLowerCase() === name));
    if (hit) out.push(hit);
  });
  return out.slice(0, MAX_ITEMS);
}

/* ---------- ৩. "আপনার জন্য" ---------- */
function recentSignals(list) {
  const recent = readJSON(RECENT_KEY, []);
  const cats = new Map();
  const prices = [];
  let seen = 0;
  if (Array.isArray(recent)) {
    recent.slice(0, 6).forEach((r) => {
      const name = String((r && (r.name || r.title)) || "").trim().toLowerCase();
      const rid = String((r && r.id) || "").toLowerCase();
      const hit = list.find((p) => (rid && keyOf(p) === rid) ||
        (name && String(p.name || "").trim().toLowerCase() === name));
      if (hit) {
        seen += 1;
        const c = String(hit.category_label || "").trim().toLowerCase();
        if (c) cats.set(c, (cats.get(c) || 0) + 1);
        const pr = num(hit.price) || num(r && r.price);
        if (pr > 0) prices.push(pr);
      } else if (num(r && r.price) > 0) {
        seen += 1;
        prices.push(num(r.price));
      }
    });
  }
  prices.sort((a, b) => a - b);
  const mid = prices.length ? prices[Math.floor(prices.length / 2)] : 0;
  return {
    cats,
    mid,
    low: mid ? mid * 0.7 : 0,
    high: mid ? mid * 1.3 : 0,
    seen
  };
}

function forYou(list, relatedSet) {
  const sig = recentSignals(list);
  const viewed = new Set(Array.from(relatedSet));
  if (sig.seen && (sig.cats.size || sig.mid)) {
    const scored = list
      .filter((p) => !viewed.has(keyOf(p)))
      .map((p) => {
        const c = String(p.category_label || "").trim().toLowerCase();
        let score = 0;
        if (c && sig.cats.has(c)) score += 2 * sig.cats.get(c);
        const pr = num(p.price);
        if (sig.low && pr >= sig.low && pr <= sig.high) score += 2;
        if (p.featured) score += 1;
        if (p.new_arrival) score += 0.5;
        return { p, score };
      })
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, MAX_ITEMS)
      .map((x) => x.p);
    if (scored.length) return scored;
  }
  /* fallback: featured, তারপর দামি প্রোডাক্ট */
  const featured = list.filter((p) => p.featured && !viewed.has(keyOf(p)));
  if (featured.length) return featured.slice(0, MAX_ITEMS);
  return list
    .filter((p) => !viewed.has(keyOf(p)))
    .sort((a, b) => num(b.price) - num(a.price))
    .slice(0, MAX_ITEMS);
}

/* ---------- render ---------- */
async function renderAll() {
  const root = document.getElementById("snSmartRoot");
  if (!root || root.dataset.bound !== "1") return;

  const list = await loadCatalog();
  if (!list || !list.length) {
    ["snRecoRelated", "snRecoBest", "snRecoForYou"].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.hidden = true;
    });
    return;
  }

  usedKeys.clear();
  const cur = resolveCurrent(list);
  const related = takeUnique(relatedFor(cur, list), MAX_ITEMS);
  renderBlock("snRecoRelated", "snRecoRelatedGrid", related);

  const best = takeUnique(await bestSellers(list), MAX_ITEMS);
  renderBlock("snRecoBest", "snRecoBestGrid", best);

  const viewed = new Set(usedKeys);
  if (cur) viewed.add(keyOf(cur));
  const personal = takeUnique(forYou(list, viewed), MAX_ITEMS);
  renderBlock("snRecoForYou", "snRecoForYouGrid", personal);
}

function currentFromCard(card) {
  if (!card) return "";
  return String(card.getAttribute("data-product-id") || "").toLowerCase() ||
    String(card.querySelector("h3")?.textContent || "").trim().toLowerCase();
}

function boot() {
  const root = document.getElementById("snSmartRoot");
  if (!root) return;
  root.dataset.bound = "1";

  /* ইউজার কোন ড্রেসে ক্লিক করল — সেই ড্রেসের "সাথে" ব্লক রিফ্রেশ */
  document.addEventListener("click", (event) => {
    const card = event.target && event.target.closest ? event.target.closest(".product") : null;
    if (!card || card.classList.contains("sn-smart-card")) return;
    const key = currentFromCard(card);
    if (!key || key === currentKey) return;
    currentKey = key;
    renderAll();
  }, true);

  renderAll();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", boot);
} else {
  boot();
}
