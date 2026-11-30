/* ============================================================
   ShopNoz — Direct product order + saved address (Supabase)
   আগের direct-product-order-address-fix.js এর রিপ্লেসমেন্ট।
   Public API আগের মতোই: window.orderSingleProductShopNoz(btn)

   Guest-first: লগইন ছাড়াও অর্ডার করা যায়।
   • লগইন করা + সেভ করা ঠিকানা থাকলে → আগের মতোই সাথে সাথে অর্ডার
   • না থাকলে → প্রোডাক্টটা direct-order হিসেবে নিয়ে checkout.html-এ
     পাঠানো হয়, যেখানে গেস্ট হিসেবে নাম/ফোন/ঠিকানা দিয়েই অর্ডার হয়
   ============================================================ */

import { supabase, isSupabaseConfigured } from "./supabase-client.js";
import { placeOrder, getDefaultAddress } from "./supabase-order-system.js";

const WHATSAPP_NUMBER = "8801719286390";
const DIRECT_KEY = "shopnoz_direct_item";

function moneyNumber(text) {
  return parseInt(String(text || "").replace(/[^\d]/g, ""), 10) || 0;
}

async function getProfile(user) {
  if (!user) return {};
  try {
    const { data } = await supabase.from("profiles").select("*").eq("id", user.id).maybeSingle();
    return data || {};
  } catch (e) { return {}; }
}

function productFromCard(btn) {
  const card = btn.closest(".product");
  if (!card) return null;
  const title = (card.querySelector("h3")?.textContent || "ShopNoz Dress").trim();
  const price = (card.querySelector(".price b")?.textContent || "").trim();
  const img = card.querySelector(".photo img")?.getAttribute("src") || card.querySelector("img")?.getAttribute("src") || "";
  const size = (card.querySelector(".demo-size-select")?.value || "Select Size").trim();
  const color = (card.querySelector(".demo-color-select")?.value || "Select Color").trim();
  const sku = card.getAttribute("data-sku") || "";
  return { title, price, img, size, color, sku, qty: 1 };
}

function buildSingleMessage(order) {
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

/* গেস্ট / ঠিকানা-হীন কাস্টমার → checkout পেজে সরাসরি অর্ডার মোডে */
function goToGuestCheckout(product) {
  try {
    sessionStorage.setItem(DIRECT_KEY, JSON.stringify({
      title: product.title,
      price: product.price,
      img: product.img || "",
      size: product.size || "Select Size",
      color: product.color || "Select Color",
      sku: product.sku || "",
      qty: 1
    }));
  } catch (e) { /* private mode — checkout page-এ খালি কার্ট দেখাবে */ }
  window.location.href = "checkout.html";
}

window.orderSingleProductShopNoz = async function (btn) {
  const product = productFromCard(btn);
  if (!product) return;

  /* ------------------------------------------------------------
     সাইজ — ব্লক না করে প্রথমটা ধরে নিই
     ------------------------------------------------------------
     আগে "Select Size" থাকলেই alert দিয়ে থামিয়ে দেওয়া হত, ফলে
     সরাসরি অর্ডার করা যেত না — ইউজার ভাবত আগে কার্টে দিতে হবে।
     এখন কার্ডে প্রথম সাইজ আগেই সিলেক্ট করা থাকে; কোনো কারণে না
     থাকলে এখানেই প্রথমটা ধরে নেওয়া হয়।
     ------------------------------------------------------------ */
  if (!product.size || /^select size$/i.test(product.size)) {
    const card = btn.closest(".product");
    const select = card && card.querySelector(".demo-size-select");

    /* সাইজ আছে কিন্তু বাছা হয়নি → গ্লো + পপ-আপ, অর্ডার আটকাবে */
    if (select) {
      select.classList.add("size-required");
      try {
        select.scrollIntoView({ behavior: "smooth", block: "center" });
        select.focus({ preventScroll: true });
      } catch (e) { /* ignore */ }
      setTimeout(() => select.classList.remove("size-required"), 2200);
      if (window.SNFeedback) {
        window.SNFeedback.error("Select Size first, then tap Order Now");
      }
      return;
    }

    /* সাইজ সেটাই নেই → অর্ডার আটকানোর দরকার নেই */
    if (window.SNFeedback) window.SNFeedback.info("No Size is set for this Product");
  }

  /* Supabase কনফিগার না থাকলে সরাসরি চেকআউটে — WhatsApp অপশন ওখানেই আছে */
  if (!isSupabaseConfigured) {
    goToGuestCheckout(product);
    return;
  }

  let user = null;
  try {
    const { data: sessionData } = await supabase.auth.getSession();
    user = (sessionData && sessionData.session && sessionData.session.user) || null;
  } catch (e) { user = null; }

  /* লগইন নেই → লগইন চাওয়া হয় না, গেস্ট চেকআউটে যাওয়া হয় */
  if (!user) {
    goToGuestCheckout(product);
    return;
  }

  /* লগইন করা কাস্টমার: সেভ করা ঠিকানা থাকলে আগের মতোই এক ক্লিকে অর্ডার */
  try {
    const profile = await getProfile(user);
    const saved = await getDefaultAddress(user);

    const address = saved.address || "";
    const area = saved.district || "";
    const city = saved.division || "";

    if (!address || !area || !city) {
      /* ঠিকানা নেই → profile-এ জোর করে পাঠানোর বদলে checkout-এ প্রিফিল সহ */
      goToGuestCheckout(product);
      return;
    }

    const placed = await placeOrder({
      items: [product],
      source: "direct-product",
      buyer: {
        userId: user.id,
        name: profile.full_name || (user.user_metadata && user.user_metadata.full_name) || "ShopNoz Customer",
        phone: profile.phone || "",
        email: profile.email || user.email || "",
        address,
        area,
        city
      }
    });

    const msg = buildSingleMessage({
      orderCode: placed.orderCode,
      customerName: profile.full_name || "ShopNoz Customer",
      customerPhone: profile.phone || "",
      customerEmail: profile.email || user.email || "",
      customerAddress: address,
      customerArea: area,
      customerCity: city,
      products: [product],
      total: placed.total
    });

    window.open("https://wa.me/" + WHATSAPP_NUMBER + "?text=" + encodeURIComponent(msg), "_blank");

  } catch (error) {
    console.error(error);
    /* অর্ডার সেভ না হলেও কাস্টমার আটকে যায় না — চেকআউটে গিয়ে আবার চেষ্টা করতে পারে */
    goToGuestCheckout(product);
  }
};

/* পুরনো হেল্পার — অন্য কোথাও ব্যবহার হলে ভাঙবে না */
void moneyNumber;
