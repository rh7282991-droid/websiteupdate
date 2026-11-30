/* ============================================================
   ShopNoz — Order system (Supabase)
   আগের order system মডিউলের ড্রপ-ইন রিপ্লেসমেন্ট।
   orders + order_items একই ফ্লো-তে insert হয়, তারপর WhatsApp deep link।
   ============================================================ */

import { supabase, isSupabaseConfigured } from "./supabase-client.js";

const CART_KEY = "shopnoz_cart";
const DIRECT_KEY = "shopnoz_direct_item";
const WHATSAPP_NUMBER = "8801719286390";

let orderCurrentUser = null;

if (isSupabaseConfigured) {
  supabase.auth.getSession().then(({ data }) => {
    orderCurrentUser = (data && data.session && data.session.user) || null;
  });
  supabase.auth.onAuthStateChange((event, session) => {
    orderCurrentUser = (session && session.user) || null;
  });
}

function readCart() {
  try { return JSON.parse(localStorage.getItem(CART_KEY) || "[]"); }
  catch (e) { return []; }
}
function moneyNumber(text) {
  return parseInt(String(text || "").replace(/[^\d]/g, ""), 10) || 0;
}
function calculateTotal(cart) {
  return cart.reduce((sum, item) => sum + moneyNumber(item.price) * (Number(item.qty) || 1), 0);
}
function getInputValue(id) {
  return (document.getElementById(id)?.value || "").trim();
}

async function getProfile(user) {
  if (!user) return {};
  try {
    const { data, error } = await supabase.from("profiles").select("*").eq("id", user.id).maybeSingle();
    if (error) throw error;
    return data || {};
  } catch (e) {
    return {};
  }
}

export async function getDefaultAddress(user) {
  if (!user) return {};
  try {
    const { data, error } = await supabase
      .from("addresses")
      .select("*")
      .eq("user_id", user.id)
      .order("is_default", { ascending: false })
      .order("created_at", { ascending: true })
      .limit(1);
    if (error) throw error;
    return (data && data[0]) || {};
  } catch (e) {
    return {};
  }
}

async function buildOrderItems(rows) {
  const items = rows.map((item) => ({
    product_id: item.productId || null,
    product_name: item.title || "ShopNoz Dress",
    sku: item.sku || null,
    size: item.size && item.size !== "Select Size" ? item.size : null,
    qty: Number(item.qty) || 1,
    unit_price: moneyNumber(item.price),
    line_total: moneyNumber(item.price) * (Number(item.qty) || 1),
    image_url: item.img || null
  }));

  /* product_id না থাকলে (কার্টে পুরনো localStorage আইটেম) নাম দিয়ে মিলিয়ে নেওয়া হয় */
  if (items.some((i) => !i.product_id)) {
    try {
      const { data } = await supabase.from("products").select("id,name").limit(500);
      const map = new Map((data || []).map((p) => [String(p.name || "").trim().toLowerCase(), p.id]));
      items.forEach((i) => {
        if (!i.product_id) i.product_id = map.get(String(i.product_name).trim().toLowerCase()) || null;
      });
    } catch (e) { /* ignore */ }
  }

  /* ডেটাবেসের আসল প্রোডাক্ট ডেটা দিয়ে আইটেম পূরণ করা হয় —
     নাম, SKU, দাম, ছবি সব Supabase থেকে, তাই অর্ডারে পুরো প্রোডাক্ট ডিটেইল থাকে
     আর কার্টে দাম বদলে দিলেও ইনভয়েসে DB-র দামই বসে। */
  const ids = [...new Set(items.map((i) => i.product_id).filter(Boolean))];
  if (ids.length) {
    try {
      const { data } = await supabase
        .from("products")
        .select("id,name,sku,price,image_url")
        .in("id", ids);
      const byId = new Map((data || []).map((p) => [p.id, p]));
      items.forEach((i) => {
        const p = i.product_id ? byId.get(i.product_id) : null;
        if (!p) return;
        i.product_name = p.name || i.product_name;
        i.sku = p.sku || i.sku;
        i.image_url = i.image_url || p.image_url || null;
        const dbPrice = Number(p.price);
        if (Number.isFinite(dbPrice) && dbPrice >= 0) i.unit_price = dbPrice;
        i.line_total = i.unit_price * i.qty;
      });
    } catch (e) { /* DB পড়া না গেলে কার্টের ডেটাই থাকবে */ }
  }

  return items;
}

function buildWhatsAppMessage(order) {
  const lines = order.products.map((item, n) => {
    return `${n + 1}. ${item.title || "ShopNoz Dress"} | ${item.price || ""} | Qty: ${item.qty || 1}${item.size && item.size !== "Select Size" ? " | Size: " + item.size : ""}${item.color && item.color !== "Select Color" ? " | Color: " + item.color : ""}`;
  }).join("\n");

  return `Hello ShopNoz,

I want to place an order.

Order ID: ${order.orderCode}

Customer:
Name: ${order.customerName}
Phone: ${order.customerPhone}
Email: ${order.customerEmail}

Products:
${lines}

Total: ৳${Number(order.total || 0).toLocaleString("en-US")}

Address:
${order.customerAddress || "Not added"}${order.customerArea ? "\nArea: " + order.customerArea : ""}${order.customerCity ? "\nCity: " + order.customerCity : ""}

Please confirm availability.`;
}

function showOrderStatus(text, type = "success") {
  let box = document.getElementById("shopnozOrderStatus");
  if (!box) {
    box = document.createElement("div");
    box.id = "shopnozOrderStatus";
    box.style.cssText = "margin:14px 0;padding:13px 15px;border-radius:16px;font-weight:900;line-height:1.5;";
    const target = document.querySelector(".order-summary,.checkout-box,.auth-card,.page-card,main,.wrap") || document.body;
    target.prepend(box);
  }
  box.textContent = text;
  box.style.background = type === "error" ? "rgba(255,79,123,.12)" : "rgba(35,214,112,.12)";
  box.style.border = type === "error" ? "1px solid rgba(255,79,123,.25)" : "1px solid rgba(35,214,112,.25)";
  box.style.color = type === "error" ? "#ffb4c5" : "#b9ffcf";
}

function openWhatsApp(url) {
  const win = window.open(url, "_blank");
  if (!win) {
    /* popup block হলে fallback link */
    const box = document.getElementById("shopnozOrderStatus");
    if (box) {
      box.innerHTML = "";
      const a = document.createElement("a");
      a.href = url;
      a.target = "_blank";
      a.rel = "noopener";
      a.textContent = "Tap here to open WhatsApp and confirm your order →";
      a.style.cssText = "color:#b9ffcf;text-decoration:underline;font-weight:900";
      box.appendChild(a);
    } else {
      window.location.href = url;
    }
  }
}

function newOrderNo() {
  return "SN-" + Date.now().toString();
}

export async function placeOrder({ items, buyer, note, source }) {
  if (!isSupabaseConfigured) throw new Error("Supabase config missing");

  /* সব হিসাব সার্ভারে হয়: `place_order` RPC নিজেই প্রোডাক্টের আসল দাম টেবিল থেকে
     নিয়ে টোটাল বের করে, ভ্যালিডেশন + স্প্যাম থ্রটলও ওখানেই।
     ক্লায়েন্টের পাঠানো কোনো সংখ্যাকেই (delivery_fee/discount) আমরা বিশ্বাস করি না —
     শুধু zone-এর নাম বা কুপন কোড পাঠাই, বাকিটা সার্ভার ঠিক করে। */

  /* পুরনো localStorage আইটেমে productId না থাকলে নাম দিয়ে মিলিয়ে নেওয়া হয়
     (না মিললে সার্ভারই PRODUCT_NOT_FOUND দেয়)। */
  const resolvedItems = await buildOrderItems(items || []);

  const payload = {
    buyer: {
      name: buyer.name || "",
      phone: buyer.phone || "",
      email: buyer.email || null,
      address: buyer.address || null,
      city: buyer.city || null,
      area: buyer.area || null,
      upazila: buyer.upazila || null,
      alt_phone: buyer.altPhone || null,
      postal_code: buyer.postalCode || null,
      division: buyer.division || null,
      district: buyer.district || null,
      note: note || (source ? "source: " + source : null),
      payment_method: buyer.paymentMethod || "cod",
      user_id: buyer.userId || null
    },
    items: resolvedItems.map((i) => ({
      product_id: i.product_id || null,
      size: i.size && i.size !== "Select Size" ? i.size : null,
      qty: Number(i.qty) || 1
    }))
  };

  /* কুপন কোড (থাকলে) — যাচাই ও ডিসকাউন্ট সার্ভারে */
  const couponCode = String(buyer.couponCode || buyer.coupon_code || "").trim().toUpperCase();
  if (couponCode) payload.coupon_code = couponCode;

  /* লয়্যালটি রিডিম: buyer.points_used, না থাকলে চেকআউটের loyalty UI
     window.SHOPNOZ_POINTS_USED-এ যা রেখেছে। সার্ভারই ২০% ক্যাপ যাচাই করে। */
  const pointsRaw = buyer.points_used != null ? buyer.points_used : window.SHOPNOZ_POINTS_USED;
  const pointsUsed = Math.max(0, Math.floor(Number(pointsRaw) || 0));
  if (pointsUsed > 0) payload.points_used = pointsUsed;

  /* delivery_fee শুধু তখনই পাঠানো হয় যখন কলার নিজে দিয়েছে (legacy),
     নাহলে zone-এর নাম পাঠিয়ে সার্ভারকে কোট করতে দেওয়া হয়। */
  if (buyer.deliveryFee != null && buyer.deliveryFee !== "") {
    payload.delivery_fee = Number(buyer.deliveryFee) || 0;
  } else {
    const zone = String(buyer.deliveryZone || buyer.delivery_zone || "").trim();
    if (zone) payload.delivery_zone = zone;
  }

  const { data, error } = await supabase.rpc("place_order", { payload });

  if (error) {
    const msg = String(error.message || "");
    if (msg.includes("RATE_LIMIT")) {
      const e = new Error("RATE_LIMIT");
      e.friendly = "Too many orders from this number. Please try again in 10 minutes.";
      throw e;
    }
    if (msg.includes("INVALID_PHONE")) {
      const e = new Error("INVALID_PHONE");
      e.friendly = "Enter a valid mobile number (e.g. 01711234567).";
      throw e;
    }
    if (msg.includes("EMPTY_CART")) {
      const e = new Error("EMPTY_CART");
      e.friendly = "Your cart is empty.";
      throw e;
    }
    if (msg.includes("INVALID_ADDRESS")) {
      const e = new Error("INVALID_ADDRESS");
      e.friendly = "Enter your full delivery address.";
      throw e;
    }
    if (msg.includes("PRODUCT_NOT_FOUND")) {
      const e = new Error("PRODUCT_NOT_FOUND");
      e.friendly = "This product is no longer available — please refresh the page.";
      throw e;
    }

    /* ডেটাবেস সেটআপ অসম্পূর্ণ হলে বোধগম্য মেসেজ */
    if (/42703|does not exist/i.test(msg)) {
      const e = new Error("DB_COLUMN_MISSING");
      e.friendly = "The database is missing new columns — run supabase/fix-orders-columns.sql in the SQL Editor, then try again.";
      throw e;
    }
    if (/42P01/.test(msg)) {
      const e = new Error("DB_TABLE_MISSING");
      e.friendly = "Database tables are not set up — run APPLY-ALL-FEATURES.sql.";
      throw e;
    }
    if (/PGRST202|Could not find the function/i.test(msg)) {
      const e = new Error("DB_FUNCTION_MISSING");
      e.friendly = "The order function has not been created yet — run APPLY-ALL-FEATURES.sql.";
      throw e;
    }
    if (msg.includes("TOO_MANY_ITEMS")) {
      const e = new Error("TOO_MANY_ITEMS");
      e.friendly = "You can order up to 10 products at a time.";
      throw e;
    }
    if (msg.includes("INVALID_ZONE")) {
      const e = new Error("INVALID_ZONE");
      e.friendly = "The delivery area is not valid — select division/district again.";
      throw e;
    }
    if (msg.includes("COUPON_EXPIRED")) {
      const e = new Error("COUPON_EXPIRED");
      e.friendly = "This coupon has expired — order without a coupon.";
      throw e;
    }
    if (msg.includes("COUPON_MIN_ORDER")) {
      const e = new Error("COUPON_MIN_ORDER");
      e.friendly = "The order amount is too low for this coupon.";
      throw e;
    }
    if (msg.includes("COUPON_LIMIT")) {
      const e = new Error("COUPON_LIMIT");
      e.friendly = "This coupon has reached its usage limit — order without a coupon.";
      throw e;
    }
    if (msg.includes("INVALID_COUPON")) {
      const e = new Error("INVALID_COUPON");
      e.friendly = "The coupon code is not valid — order without a coupon.";
      throw e;
    }
    throw error;
  }

  if (!data || data.ok !== true) throw new Error("ORDER_FAILED");

  /* total/subtotal/delivery_fee/discount সবই সার্ভারের হিসাব (display-only ট্রাস্ট) */
  const result = {
    id: data.id,
    orderCode: data.order_no,
    createdAt: new Date().toISOString(),
    total: Number(data.total) || 0,
    subtotal: Number(data.subtotal) || 0,
    deliveryFee: Number(data.delivery_fee) || 0,
    discount: Number(data.discount) || 0,
    deliveryZone: data.delivery_zone || null,
    couponCode: data.coupon_code || null,
    couponApplied: Boolean(data.coupon_applied),
    /* loyalty (RPC পুরনো হলে 0-ই থাকে) */
    pointsUsed: Number(data.points_used) || 0,
    pointsDiscount: Number(data.points_discount) || 0,
    pointsEarned: Number(data.points_earned) || 0
  };

  /* চেকআউট UI (loyalty toast, cart recovery) একই ইভেন্টে কাজ করে —
     কোনো UI না থাকলেও কিছুই ভাঙে না। */
  try {
    document.dispatchEvent(new CustomEvent("shopnoz:order-placed", { detail: result }));
  } catch (e) { /* ignore */ }

  return result;
}

window.shopnozPlaceOrder = placeOrder;

/* ------------------------- cart checkout ------------------------- */
window.placeShopNozOrder = async function () {
  const cart = readCart();
  if (!cart.length) {
    alert("Your cart is empty.");
    return;
  }

  if (!isSupabaseConfigured) {
    showOrderStatus("Supabase config missing — add the URL and anon key in js/config.js", "error");
    return;
  }

  const { data: sessionData } = await supabase.auth.getSession();
  const user = (sessionData && sessionData.session && sessionData.session.user) || orderCurrentUser || null;

  const profile = await getProfile(user);
  const saved = await getDefaultAddress(user);

  const customerName = getInputValue("custName") || profile.full_name || (user && user.user_metadata && user.user_metadata.full_name) || "";
  const customerPhone = getInputValue("custPhone") || profile.phone || "";
  const customerEmail = profile.email || (user && user.email) || getInputValue("custEmail") || "";
  const customerAddress = getInputValue("custAddress") || saved.address || "";
  const customerArea = saved.district || "";
  const customerCity = saved.division || "";

  /* guest checkout allowed; নাম + ফোন বাধ্যতামূলক */
  if (!customerName || !customerPhone) {
    alert("Please enter your name and phone number.");
    showOrderStatus("Please enter your name and phone number.", "error");
    return;
  }
  if (!customerAddress) {
    alert("Please enter your delivery address.");
    showOrderStatus("Please enter your delivery address.", "error");
    return;
  }

  showOrderStatus("Saving your order...", "success");

  try {
    const placed = await placeOrder({
      items: cart,
      note: getInputValue("custNote") || null,
      source: "website",
      buyer: {
        userId: user ? user.id : null,
        name: customerName,
        phone: customerPhone,
        email: customerEmail,
        address: customerAddress,
        area: customerArea,
        city: customerCity
      }
    });

    showOrderStatus("Order saved successfully. Opening WhatsApp...", "success");

    const msg = buildWhatsAppMessage({
      orderCode: placed.orderCode,
      customerName,
      customerPhone,
      customerEmail,
      customerAddress,
      customerArea,
      customerCity,
      products: cart,
      total: placed.total
    });
    openWhatsApp("https://wa.me/" + WHATSAPP_NUMBER + "?text=" + encodeURIComponent(msg));

    // keep cart until WhatsApp opens, then clear after a short delay
    setTimeout(function () {
      localStorage.setItem(CART_KEY, "[]");
      if (typeof window.updateCounts === "function") window.updateCounts();
      if (typeof window.renderCartPage === "function") window.renderCartPage();
    }, 900);

  } catch (error) {
    console.error(error);
    const msg = (error && error.friendly) || "Order could not be saved. Please try again.";
    showOrderStatus(msg, "error");
    alert(msg);
  }
};

/* ------------------------------------------------------------
   "WhatsApp-এ অর্ডার পাঠান" বাটন
   ------------------------------------------------------------
   আগে এখানে placeShopNozOrder() ডাকা হত — মানে WhatsApp বাটনে
   চাপ দিলে ডেটাবেসে অর্ডার ঢুকে যেত, আর await-এর পরে window.open
   হওয়ায় ব্রাউজার পপআপ ব্লক করে দিত। ফলে কাস্টমার WhatsApp-এ
   কিছুই পেত না, শুধু সাইটে একটা অর্ডার জমা হয়ে যেত।
   এখন: এই বাটন শুধু WhatsApp খোলে (একই ক্লিকে, তাই পপআপ ব্লক হয় না),
   সাইটে কোনো অর্ডার সেভ করে না। সাইটে অর্ডার চাইলে "অর্ডার কনফার্ম করুন"। */
window.checkoutWhatsApp = function () {
  let direct = null;
  try {
    const raw = sessionStorage.getItem(DIRECT_KEY);
    if (raw) direct = JSON.parse(raw);
  } catch (e) { direct = null; }

  const cart = direct && direct.title ? [direct] : readCart();
  if (!cart.length) {
    alert("Your cart is empty — add items first.");
    return;
  }

  const lines = cart.map((item, n) => {
    const size = item.size && item.size !== "Select Size" ? " | Size: " + item.size : "";
    return `${n + 1}. ${item.title || "ShopNoz Dress"} | ${item.price || ""} | Qty: ${item.qty || 1}${size}`;
  }).join("\n");

  const name = getInputValue("custName");
  const phone = getInputValue("custPhone");
  const altPhone = getInputValue("custAltPhone");
  const email = getInputValue("custEmail");
  const division = getInputValue("custDivision");
  const district = getInputValue("custDistrict");
  const upazila = getInputValue("custUpazila");
  const area = getInputValue("custArea");
  const address = getInputValue("custAddress");
  const postcode = getInputValue("custPostcode");
  const note = getInputValue("custNote");
  const payEl = document.querySelector('input[name="paymentMethod"]:checked');
  const payment = payEl ? payEl.value : "cod";

  const total = calculateTotal(cart);

  const parts = ["Hello ShopNoz,", "", "I want to place an order.", "", "Products:", lines, "", "Total: ৳" + Number(total).toLocaleString("en-US")];
  if (name) parts.push("Name: " + name);
  if (phone) parts.push("Phone: " + phone);
  if (altPhone) parts.push("Alt Phone: " + altPhone);
  if (email) parts.push("Email: " + email);
  if (division || district || upazila) parts.push("Location: " + [division, district, upazila].filter(Boolean).join(", "));
  if (area) parts.push("Area: " + area);
  if (address) parts.push("Address: " + address);
  if (postcode) parts.push("Postal Code: " + postcode);
  parts.push("Payment: " + payment.toUpperCase());
  if (note) parts.push("Note: " + note);
  parts.push("", "Please confirm availability.");

  const url = "https://wa.me/" + WHATSAPP_NUMBER + "?text=" + encodeURIComponent(parts.join("\n"));

  /* একই ক্লিক-স্ট্যাকে খোলা হচ্ছে, তাই পপআপ ব্লক হবে না */
  const win = window.open(url, "_blank");
  if (win) {
    showOrderStatus("WhatsApp is open — press Send there. (This button does not save an order on the site)", "success");
  } else {
    /* তবু ব্লক হলে ট্যাপযোগ্য লিংক দেখানো হয় */
    openWhatsApp(url);
  }
};

/* ------------------------- order history ------------------------- */
const STATUS_LABEL = {
  pending: "Pending",
  confirmed: "Confirmed",
  packed: "Packed",
  shipped: "Shipped",
  delivered: "Delivered",
  cancelled: "Cancelled"
};

function esc(v) {
  return String(v == null ? "" : v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function money(n) {
  return "৳" + Number(n || 0).toLocaleString("en-US");
}
function fmtDate(v) {
  const d = v ? new Date(v) : null;
  if (!d || isNaN(d)) return "—";
  return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short" }) + " · " + d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
}

export async function loadOrderHistory() {
  if (!isSupabaseConfigured) return [];
  const { data: auth } = await supabase.auth.getUser();
  const user = auth && auth.user;
  if (!user) return [];

  const { data: orders, error } = await supabase
    .from("orders")
    .select("id,order_no,status,total,created_at,address,city,area,order_items(product_name,size,qty,line_total)")
    .eq("user_id", user.id)
    .order("created_at", { ascending: false })
    .limit(50);

  if (error) {
    console.warn("[ShopNoz] order history failed:", error.message);
    return [];
  }
  return orders || [];
}

function historyHtml(orders) {
  if (!orders.length) {
    return '<p style="margin:0;opacity:.75">No orders yet. Your ShopNoz orders will appear here.</p>';
  }
  return orders.map((o) => {
    const items = (o.order_items || []).map((i) => `${esc(i.product_name)}${i.size ? " · " + esc(i.size) : ""} × ${Number(i.qty) || 1}`).join("<br>");
    return `<div style="padding:10px 0;border-top:1px solid rgba(255,255,255,.09)">
      <div><b>${esc(o.order_no)}</b> · ${esc(STATUS_LABEL[o.status] || o.status || "Pending")}</div>
      <div style="opacity:.8">${items || "—"}</div>
      <div style="opacity:.8">${money(o.total)} · ${fmtDate(o.created_at)}</div>
    </div>`;
  }).join("");
}

window.shopnozLoadOrderHistory = loadOrderHistory;

window.shopnozRenderOrderHistory = async function (target) {
  const box = typeof target === "string" ? document.getElementById(target) : target;
  if (!box) return [];
  const orders = await loadOrderHistory();
  box.innerHTML = historyHtml(orders);
  return orders;
};

/* profile পেজে লগইন করলে বিদ্যমান delivery-box স্টাইল ব্যবহার করে history দেখানো হয় */
async function mountProfileHistory() {
  const panel = document.getElementById("userPanel");
  if (!panel || !panel.classList.contains("active")) return;
  if (document.getElementById("shopnozOrderHistoryBox")) return;

  const box = document.createElement("div");
  box.className = "delivery-box";
  box.id = "shopnozOrderHistoryBox";
  box.innerHTML = '<h3>My Orders</h3><div id="shopnozOrderHistory"><p style="margin:0;opacity:.75">Loading orders…</p></div>';
  panel.insertBefore(box, panel.querySelector(".auth-btn.dark") || null);

  const orders = await loadOrderHistory();
  const list = document.getElementById("shopnozOrderHistory");
  if (list) list.innerHTML = historyHtml(orders);
}

document.addEventListener("shopnoz:user-ready", () => {
  if (document.getElementById("userPanel")) setTimeout(mountProfileHistory, 400);
});
