/* ============================================================
   ShopNoz — Cart + Wishlist sync (Supabase)
   আগের cart/wishlist sync মডিউলের ড্রপ-ইন রিপ্লেসমেন্ট।

   • গেস্ট অবস্থায় সব কিছু আগের মতোই localStorage-এ থাকে
     (shopnoz_cart / shopnoz_wishlist — একই key, একই item shape)
   • লগইন করলে cart_items / wishlist_items এর সাথে merge হয়
   ============================================================ */

import { supabase, isSupabaseConfigured } from "./supabase-client.js";

const CART_KEY = "shopnoz_cart";
const WISH_KEY = "shopnoz_wishlist";

let currentUser = null;
let syncReady = false;
let isRemoteLoading = false;
let saveTimer = null;
let productIndex = null;

function readLocal(key) {
  try { return JSON.parse(localStorage.getItem(key) || "[]"); }
  catch (e) { return []; }
}
function writeLocal(key, value) {
  localStorage.setItem(key, JSON.stringify(value || []));
}
function moneyNumber(text) {
  return parseInt(String(text || "").replace(/[^\d]/g, ""), 10) || 0;
}
function priceText(price) {
  return "৳" + moneyNumber(price).toLocaleString("en-US");
}

async function getProductIndex() {
  if (productIndex) return productIndex;
  const map = new Map();
  if (!isSupabaseConfigured) return map;
  const { data, error } = await supabase
    .from("products")
    .select("id,name,slug,sku,price,image_url,sizes")
    .limit(1000);
  if (error) {
    console.warn("[ShopNoz] product index failed:", error.message);
    return map;
  }
  (data || []).forEach((p) => {
    map.set(String(p.name || "").trim().toLowerCase(), p);
  });
  productIndex = map;
  return map;
}

function mergeCart(remote, local) {
  const map = new Map();
  [...(remote || []), ...(local || [])].forEach((item) => {
    if (!item || !item.title) return;
    const key = item.key || (item.title + "|" + (item.size || "Select Size"));
    if (map.has(key)) {
      const old = map.get(key);
      old.qty = Math.max(Number(old.qty) || 1, Number(item.qty) || 1);
      map.set(key, { ...old, ...item, key, qty: old.qty });
    } else {
      map.set(key, { ...item, key, qty: Number(item.qty) || 1 });
    }
  });
  return Array.from(map.values());
}

function mergeWishlist(remote, local) {
  const map = new Map();
  [...(remote || []), ...(local || [])].forEach((item) => {
    if (!item || !item.title) return;
    map.set(item.title, item);
  });
  return Array.from(map.values());
}

function refreshUI() {
  if (typeof window.updateCounts === "function") window.updateCounts();
  if (typeof window.syncWishlistButtons === "function") window.syncWishlistButtons();
  if (typeof window.renderCartPage === "function") window.renderCartPage();
  if (typeof window.renderWishlistPage === "function") window.renderWishlistPage();
}

async function loadRemoteCart(userId) {
  const { data, error } = await supabase
    .from("cart_items")
    .select("product_id,size,qty,products(name,price,image_url)")
    .eq("user_id", userId);
  if (error) throw error;

  return (data || []).map((row) => {
    const p = row.products || {};
    const size = row.size || "Select Size";
    return {
      key: (p.name || "ShopNoz Dress") + "|" + size,
      title: p.name || "ShopNoz Dress",
      price: priceText(p.price),
      img: p.image_url || "",
      size,
      qty: Number(row.qty) || 1,
      productId: row.product_id
    };
  });
}

async function loadRemoteWishlist(userId) {
  const { data, error } = await supabase
    .from("wishlist_items")
    .select("product_id,products(name,price,image_url)")
    .eq("user_id", userId);
  if (error) throw error;

  return (data || []).map((row) => {
    const p = row.products || {};
    return {
      title: p.name || "ShopNoz Dress",
      price: priceText(p.price),
      img: p.image_url || "",
      size: "Select Size",
      productId: row.product_id
    };
  });
}

async function saveRemoteNow() {
  if (!currentUser || isRemoteLoading || !isSupabaseConfigured) return;

  const cart = readLocal(CART_KEY);
  const wishlist = readLocal(WISH_KEY);
  const index = await getProductIndex();
  const userId = currentUser.id;

  const cartRows = [];
  cart.forEach((item) => {
    const p = index.get(String(item.title || "").trim().toLowerCase());
    const productId = item.productId || (p && p.id) || null;
    if (!productId) return;
    cartRows.push({
      user_id: userId,
      product_id: productId,
      size: item.size || "Select Size",
      qty: Number(item.qty) || 1
    });
  });

  const wishRows = [];
  wishlist.forEach((item) => {
    const p = index.get(String(item.title || "").trim().toLowerCase());
    const productId = item.productId || (p && p.id) || null;
    if (!productId) return;
    wishRows.push({ user_id: userId, product_id: productId });
  });

  /* simple + idempotent: প্রতিবার নিজের rows রিপ্লেস করা হয় */
  const { error: cartDelError } = await supabase.from("cart_items").delete().eq("user_id", userId);
  if (cartDelError) throw cartDelError;
  if (cartRows.length) {
    const { error } = await supabase.from("cart_items").insert(cartRows);
    if (error) throw error;
  }

  const { error: wishDelError } = await supabase.from("wishlist_items").delete().eq("user_id", userId);
  if (wishDelError) throw wishDelError;
  if (wishRows.length) {
    const { error } = await supabase.from("wishlist_items").insert(wishRows);
    if (error) throw error;
  }
}

function scheduleSave() {
  if (!syncReady || !currentUser || isRemoteLoading) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => saveRemoteNow().catch((e) => console.warn("[ShopNoz] cart sync failed:", e.message)), 450);
}

/* পুরনো hook নামের Supabase সংস্করণ */
window.shopnozScheduleSupabaseSync = scheduleSave;
window.shopnozSyncNow = () => saveRemoteNow().catch(() => {});

async function onUser(user) {
  currentUser = user || null;
  syncReady = false;

  if (!user) {
    refreshUI();
    return;
  }
  if (!isSupabaseConfigured) {
    refreshUI();
    return;
  }

  isRemoteLoading = true;
  try {
    const [remoteCart, remoteWish] = await Promise.all([
      loadRemoteCart(user.id).catch(() => []),
      loadRemoteWishlist(user.id).catch(() => [])
    ]);

    const localCart = readLocal(CART_KEY);
    const localWish = readLocal(WISH_KEY);

    const finalCart = mergeCart(remoteCart, localCart);
    const finalWish = mergeWishlist(remoteWish, localWish);

    writeLocal(CART_KEY, finalCart);
    writeLocal(WISH_KEY, finalWish);

    await saveRemoteNow();
  } catch (e) {
    console.warn("[ShopNoz] sync load failed", e);
  } finally {
    isRemoteLoading = false;
    syncReady = true;
    refreshUI();
  }
}

if (isSupabaseConfigured) {
  supabase.auth.getSession().then(({ data }) => {
    onUser(data && data.session ? data.session.user : null);
  });
  supabase.auth.onAuthStateChange((event, session) => {
    if (event === "TOKEN_REFRESHED") return;
    /* defer: auth callback-এর ভিতরে await করলে Supabase client lock-এ আটকাতে পারে */
    setTimeout(() => onUser(session ? session.user : null), 0);
  });
} else {
  refreshUI();
}

document.addEventListener("DOMContentLoaded", refreshUI);
