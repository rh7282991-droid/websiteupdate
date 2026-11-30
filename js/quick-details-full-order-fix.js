/* ============================================================
   ShopNoz — Quick Details full order (Supabase)
   আগের quick-details-full-order-fix.js এর রিপ্লেসমেন্ট।
   Public API আগের মতোই: window.placeQuickDetailsOrderShopNoz(),
   window.openProductDemo() override সহ।
   ============================================================ */

import { supabase, isSupabaseConfigured } from "./supabase-client.js";
import { placeOrder, getDefaultAddress } from "./supabase-order-system.js";

const WHATSAPP_NUMBER = "8801719286390";
const DIRECT_KEY = "shopnoz_direct_item";

let lastQuickProduct = null;

function moneyNumber(text) { return parseInt(String(text || "").replace(/[^\d]/g, ""), 10) || 0; }
function txt(v) { return String(v || "").trim(); }


/* ============================================================
   সাইজ সবসময় লাইভ ডেটাবেস থেকে
   ------------------------------------------------------------
   কার্ডে সাইজ না থাকলেও মডাল খোলার পর Supabase থেকে প্রোডাক্টের
   আসল `sizes` এনে ড্রপডাউনে বসানো হয় (কোনো ডেমো/হার্ডকোড নয়)।
   ============================================================ */
let lastQuickCard = null;

function activeProductKeys() {
  const card = lastQuickCard;
  return {
    id: (lastQuickProduct && lastQuickProduct.id) ||
        (card && card.getAttribute && card.getAttribute("data-product-id")) || "",
    sku: (lastQuickProduct && lastQuickProduct.sku) ||
         (card && card.getAttribute && card.getAttribute("data-sku")) || ""
  };
}

function waitForSupabase(timeout = 4000) {
  return new Promise((resolve) => {
    const started = Date.now();
    (function poll() {
      if (window.shopnozSupabase && window.shopnozSupabaseReady !== false) return resolve(window.shopnozSupabase);
      if (Date.now() - started > timeout) return resolve(null);
      setTimeout(poll, 120);
    })();
  });
}

async function hydrateSizesFromDb() {
  const select = document.getElementById("quickDetailsSizeSelect");
  if (!select) return;
  const keys = activeProductKeys();
  if (!keys.id && !keys.sku) return;

  const sb = await waitForSupabase();
  if (!sb) return;

  try {
    let query = sb.from("products").select("sizes,colors,sku");
    query = keys.id ? query.eq("id", keys.id) : query.eq("sku", keys.sku);
    const { data, error } = await query.limit(1);
    if (error) return;
    const row = data && data[0];
    if (!row || !Array.isArray(row.sizes) || !row.sizes.length) return;
    fillSizeOptions(document.getElementById("quickDetailsSizeSelect"), row.sizes);
  } catch (e) {
    console.warn("[ShopNoz] size hydrate failed:", e && e.message);
  }
}

async function getProfile(user) {
  if (!user) return {};
  try {
    const { data } = await supabase.from("profiles").select("*").eq("id", user.id).maybeSingle();
    return data || {};
  } catch (e) { return {}; }
}

/* কার্ডে size select না থাকলে (যেমন Recently Viewed) কিছু ধরে নেওয়া হয় না —
   আসল সাইজ Supabase row থেকে product-extras.js বসায়। */
function productFromCard(card) {
  if (!card) return null;
  const select = card.querySelector(".demo-size-select");
  const sizes = select
    ? Array.from(select.options).map(o => txt(o.textContent)).filter(s => s && s.toLowerCase() !== "select size" && s.toLowerCase() !== "size")
    : [];
  return {
    title: txt(card.querySelector("h3")?.textContent) || "ShopNoz Dress",
    price: txt(card.querySelector(".price b")?.textContent || card.querySelector(".price")?.textContent) || "",
    img: card.querySelector(".photo img")?.getAttribute("src") || card.querySelector("img")?.getAttribute("src") || "",
    desc: txt(card.querySelector(".pdesc")?.textContent) || "",
    cat: txt(card.querySelector(".pcat")?.textContent) || "Premium Collection",
    sizes: sizes,
    size: select ? txt(select.value) : "Select Size",
    sku: (card.getAttribute && card.getAttribute("data-sku")) || ""
  };
}

function findModal() {
  return document.querySelector(".modal.active,.product-modal.active,.details-modal.active,.quick-modal.active,[id*='modal' i].active,[class*='modal' i].active") || document.querySelector(".modal,.product-modal,.details-modal,.quick-modal,[id*='modal' i],[class*='modal' i]") || document.body;
}

function getProduct() {
  if (lastQuickProduct) return Object.assign({}, lastQuickProduct);
  const modal = findModal();
  return {
    title: txt(modal.querySelector("h1,h2,h3,.modal-title,.details-title")?.textContent) || "ShopNoz Dress",
    price: txt(modal.querySelector(".price b,.price,.details-price,.modal-price")?.textContent) || "",
    img: modal.querySelector("img")?.getAttribute("src") || "",
    sizes: [],
    size: "Select Size"
  };
}

const SIZE_PLACEHOLDER = "Select Size";

function fillSizeOptions(select, sizes) {
  if (!select) return;
  const list = Array.from(new Set((sizes || []).map(s => txt(s)).filter(Boolean)));
  if (!list.length) return;
  const previous = txt(select.value);
  select.innerHTML = '<option>' + SIZE_PLACEHOLDER + '</option>' +
    list.map(s => '<option>' + s + '</option>').join("");
  select.value = list.indexOf(previous) !== -1 ? previous : SIZE_PLACEHOLDER;
}

/* product-extras.js row.sizes পেলে event দেয় → এখানে বসিয়ে দেওয়া হয় */
window.addEventListener("shopnoz:quickdetails-sizes", (e) => {
  const sizes = (e && e.detail && e.detail.sizes) || [];
  fillSizeOptions(document.getElementById("quickDetailsSizeSelect"), sizes);
});

function ensureSizeSelect() {
  const modal = findModal();
  const product = getProduct();
  let select = modal.querySelector("#quickDetailsSizeSelect");
  if (select) {
    /* select আগেই বসানো থাকলে সেটার ভুল (হার্ডকোড) অপশন থাকতে পারে */
    if (product.sizes && product.sizes.length) fillSizeOptions(select, product.sizes);
    return select;
  }

  const box = document.createElement("div");
  box.className = "quick-size-box";
  box.innerHTML = '<label>Select Size</label><select class="quick-size-select" id="quickDetailsSizeSelect">' +
    '<option>' + SIZE_PLACEHOLDER + '</option>' +
    (product.sizes || []).map(s => '<option>' + s + '</option>').join("") +
    '</select>';

  const btn = Array.from(modal.querySelectorAll("a,button")).find(el => /order|whatsapp/i.test(el.textContent || ""));
  if (btn) btn.insertAdjacentElement("beforebegin", box);
  else modal.appendChild(box);

  select = box.querySelector("select");
  if (product.size && product.size !== "Select Size") select.value = product.size;
  return select;
}

function warn(select) {
  select.classList.add("size-required");
  select.focus();
  let w = select.parentElement.querySelector(".quick-warning");
  if (!w) {
    w = document.createElement("div");
    w.className = "quick-warning";
    w.textContent = "Please select a size first.";
    select.insertAdjacentElement("afterend", w);
  }
  setTimeout(() => select.classList.remove("size-required"), 1600);
}

function validateSize() {
  const select = ensureSizeSelect();
  const size = txt(select.value);
  if (!size || size.toLowerCase() === "select size" || size.toLowerCase() === "size") {
    warn(select);
    return null;
  }
  return size;
}

function buildMsg(order) {
  const item = order.products[0] || {};
  return `Hello ShopNoz,

I want to place an order.

Order ID: ${order.orderCode}

Customer:
Name: ${order.customerName}
Phone: ${order.customerPhone}
Email: ${order.customerEmail}

Products:
1. ${item.title || "ShopNoz Dress"} | ${item.price || ""} | Qty: 1${item.size && item.size !== "Select Size" ? " | Size: " + item.size : ""}${item.color && item.color !== "Select Color" ? " | Color: " + item.color : ""}

Total: ৳${Number(order.total || 0).toLocaleString("en-US")}

Address:
${order.customerAddress || "Not added"}${order.customerArea ? "\nArea: " + order.customerArea : ""}${order.customerCity ? "\nCity: " + order.customerCity : ""}

Please confirm availability.`;
}

/* গেস্ট / ঠিকানা-হীন কাস্টমার → checkout পেজে সরাসরি অর্ডার মোডে (লগইন ছাড়া) */
function goToGuestCheckout(product, size) {
  try {
    var colorSel = document.getElementById("quickDetailsColorSelect");
    var colorVal = colorSel ? txt(colorSel.value) : "Select Color";
    sessionStorage.setItem(DIRECT_KEY, JSON.stringify({
      title: product.title,
      price: product.price,
      img: product.img || "",
      size: size || "Select Size",
      color: colorVal || "Select Color",
      sku: product.sku || "",
      qty: 1
    }));
  } catch (e) { /* private mode — checkout page-এ খালি কার্ট দেখাবে */ }
  window.location.href = "checkout.html";
}

window.placeQuickDetailsOrderShopNoz = async function () {
  const size = validateSize();
  if (!size) return;

  /* Supabase কনফিগার না থাকলেও কাস্টমার আটকে যায় না */
  if (!isSupabaseConfigured) {
    goToGuestCheckout(getProduct(), size);
    return;
  }

  const { data: sessionData } = await supabase.auth.getSession();
  const user = (sessionData && sessionData.session && sessionData.session.user) || null;

  /* লগইন নেই → লগইন চাওয়া হয় না, গেস্ট হিসেবে চেকআউটে যায় */
  if (!user) {
    goToGuestCheckout(getProduct(), size);
    return;
  }

  try {
    const profile = await getProfile(user);
    const saved = await getDefaultAddress(user);

    /* সেভ করা ঠিকানা নেই → profile-এ জোর না করে প্রিফিল সহ চেকআউট */
    if (!saved.address || !saved.district || !saved.division) {
      goToGuestCheckout(getProduct(), size);
      return;
    }

    const product = getProduct();
    const finalProduct = { title: product.title, price: product.price, img: product.img || "", size, qty: 1, sku: product.sku || "" };

    const placed = await placeOrder({
      items: [finalProduct],
      source: "quick-details",
      buyer: {
        userId: user.id,
        name: profile.full_name || (user.user_metadata && user.user_metadata.full_name) || "ShopNoz Customer",
        phone: profile.phone || "",
        email: profile.email || user.email || "",
        address: saved.address,
        area: saved.district,
        city: saved.division
      }
    });

    const msg = buildMsg({
      orderCode: placed.orderCode,
      customerName: profile.full_name || "ShopNoz Customer",
      customerPhone: profile.phone || "",
      customerEmail: profile.email || user.email || "",
      customerAddress: saved.address,
      customerArea: saved.district,
      customerCity: saved.division,
      products: [finalProduct],
      total: placed.total
    });

    window.open("https://wa.me/" + WHATSAPP_NUMBER + "?text=" + encodeURIComponent(msg), "_blank");
  } catch (e) {
    console.error(e);
    /* অর্ডার সেভ না হলেও কাস্টমার আটকে যায় না — চেকআউটে গিয়ে আবার চেষ্টা */
    goToGuestCheckout(getProduct(), size);
  }
};

const oldOpenProductDemo = window.openProductDemo;
window.openProductDemo = function (btn) {
  lastQuickCard = btn && btn.closest ? btn.closest(".product") : null;
  lastQuickProduct = productFromCard(lastQuickCard);
  lastQuickProduct.id = lastQuickCard && lastQuickCard.getAttribute ? lastQuickCard.getAttribute("data-product-id") : "";
  const result = typeof oldOpenProductDemo === "function" ? oldOpenProductDemo(btn) : undefined;
  setTimeout(function () {
    ensureSizeSelect();
    hydrateSizesFromDb();
    const modal = findModal();
    Array.from(modal.querySelectorAll("a,button")).forEach(el => {
      if (/order|whatsapp/i.test(el.textContent || "") && !el.closest(".product")) {
        el.removeAttribute("href");
        el.setAttribute("type", "button");
        el.onclick = function (e) {
          if (e) e.preventDefault();
          window.placeQuickDetailsOrderShopNoz();
          return false;
        };
      }
    });
  }, 160);
  return result;
};

document.addEventListener("click", function (e) {
  const el = e.target.closest && e.target.closest("a,button");
  if (!el || el.closest(".product")) return;
  const href = el.getAttribute("href") || "";
  const text = (el.textContent || "").toLowerCase();
  if (href.includes("wa.me") || /order|whatsapp/.test(text)) {
    const modal = findModal();
    if (modal && modal !== document.body && (modal.contains(el) || el.closest("[class*='modal' i],[id*='modal' i]"))) {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      window.placeQuickDetailsOrderShopNoz();
      return false;
    }
  }
}, true);

document.addEventListener("change", function (e) {
  if (e.target && e.target.id === "quickDetailsSizeSelect") {
    e.target.classList.remove("size-required");
    const w = e.target.parentElement.querySelector(".quick-warning");
    if (w) w.remove();
  }
});

/* moneyNumber kept for parity with previous helpers */
void moneyNumber;
