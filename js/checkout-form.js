/* ============================================================
   ShopNoz — checkout form
   ------------------------------------------------------------
   গেস্ট চেকআউট: ঠিকানা (বিভাগ/জেলা/উপজেলা), লাইভ ডেলিভারি চার্জ,
   কুপন, পেমেন্ট মেথড এবং COD অগ্রিম চার্জের হ্যান্ডঅফ।

   সব টাকার হিসাব শুধু ডিসপ্লের জন্য — আসল সাবটোটাল, ডেলিভারি ফি,
   ডিসকাউন্ট ও টোটাল সার্ভারের `place_order` RPC ঠিক করে।
   ============================================================ */

import { supabase, isSupabaseConfigured } from "./supabase-client.js";
import { placeOrder } from "./supabase-order-system.js";
import { initCodPayment, openCodStep } from "./cod-payment.js";

const CART_KEY = "shopnoz_cart";
const DIRECT_KEY = "shopnoz_direct_item";
const QUOTE_DEBOUNCE_MS = 350;

/* ৮ বিভাগ + ৬৪ জেলা — delivery_quote-এর p_division/p_district এ যাবে */
export const DIVISION_DISTRICTS = {
  Dhaka: ["Dhaka", "Faridpur", "Gazipur", "Gopalganj", "Kishoreganj", "Madaripur", "Manikganj", "Munshiganj", "Narayanganj", "Narsingdi", "Rajbari", "Shariatpur", "Tangail"],
  Chattogram: ["Bandarban", "Brahmanbaria", "Chandpur", "Chattogram", "Cox's Bazar", "Cumilla", "Feni", "Khagrachhari", "Lakshmipur", "Noakhali", "Rangamati"],
  Rajshahi: ["Bogura", "Chapainawabganj", "Joypurhat", "Naogaon", "Natore", "Pabna", "Rajshahi", "Sirajganj"],
  Khulna: ["Bagerhat", "Chuadanga", "Jashore", "Jhenaidah", "Khulna", "Kushtia", "Magura", "Meherpur", "Narail", "Satkhira"],
  Barishal: ["Barguna", "Barishal", "Bhola", "Jhalokati", "Patuakhali", "Pirojpur"],
  Sylhet: ["Habiganj", "Moulvibazar", "Sunamganj", "Sylhet"],
  Rangpur: ["Dinajpur", "Gaibandha", "Kurigram", "Lalmonirhat", "Nilphamari", "Panchagarh", "Rangpur", "Thakurgaon"],
  Mymensingh: ["Jamalpur", "Mymensingh", "Netrokona", "Sherpur"]
};

const state = {
  cart: [],
  subtotal: 0,
  division: "",
  district: "",
  zone: "",
  fee: 0,
  feeKnown: false,
  quoteSupported: true,
  freeApplied: false,
  coupon: "",
  couponDiscount: 0,
  couponBasis: -1,
  insideFee: null,      /* Settings-এর inside_dhaka */
  outsideFee: null,     /* Settings-এর outside_dhaka */
  freeOver: 0,
  placed: false,
  quoteSeq: 0
};

const $ = (id) => document.getElementById(id);

/* ---------- helpers ---------- */
function money(n) {
  return "৳" + (Number(n) || 0).toLocaleString("en-US");
}

function moneyNumber(text) {
  return parseInt(String(text || "").replace(/[^\d]/g, ""), 10) || 0;
}

/* প্রোডাক্ট কার্ডের "Order" বা Quick Details থেকে সরাসরি অর্ডার করলে
   আইটেমটা sessionStorage-এ আসে — তখন কার্টের বদলে শুধু ওই আইটেমই অর্ডার হয়
   (কার্টে আগের পণ্য থাকলেও সেগুলো ক্লিয়ার বা মিক্স হয় না)। */
function readDirectItem() {
  try {
    const raw = sessionStorage.getItem(DIRECT_KEY);
    if (!raw) return null;
    const it = JSON.parse(raw);
    if (!it || !String(it.title || "").trim()) return null;
    return {
      productId: it.productId || it.product_id || "",
      key: it.key || (String(it.title).trim() + "|" + String(it.size || "")),
      title: String(it.title).trim(),
      price: it.price || "",
      img: it.img || "",
      size: it.size || "Select Size",
      color: it.color || "Select Color",
      qty: Math.max(1, Number(it.qty) || 1),
      direct: true
    };
  } catch (e) {
    return null;
  }
}

function readCart() {
  const direct = readDirectItem();
  if (direct) return [direct];
  try {
    const rows = JSON.parse(localStorage.getItem(CART_KEY) || "[]");
    return Array.isArray(rows) ? rows : [];
  } catch (e) {
    return [];
  }
}

function esc(v) {
  return String(v == null ? "" : v).replace(/[&<>"']/g, (c) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]
  ));
}

function normPhone(v) {
  const digits = String(v || "").replace(/[^\d]/g, "");
  return digits.startsWith("88") && digits.length > 11 ? digits.slice(2) : digits;
}

function isBdPhone(v) {
  return /^01[3-9]\d{8}$/.test(normPhone(v));
}

function debounce(fn, wait) {
  let timer = null;
  return function debounced(...args) {
    clearTimeout(timer);
    timer = setTimeout(() => fn.apply(null, args), wait);
  };
}

/* RPC না থাকলে Supabase সাধারণত PGRST202 / 404 / "does not exist" দেয় */
function isMissingRpc(err) {
  if (!err) return false;
  const code = String(err.code || "");
  const status = Number(err.status || 0);
  const msg = String(err.message || "");
  return code === "PGRST202" || code === "404" || status === 404 ||
    /could not find the function|function .* does not exist|no function matches|schema cache|undefined function/i.test(msg);
}

function setError(fieldId, errId, text) {
  const input = $(fieldId);
  const box = $(errId);
  if (box) box.textContent = text || "";
  if (input) {
    if (text) input.setAttribute("aria-invalid", "true");
    else input.removeAttribute("aria-invalid");
  }
}

function clearFormMessage() {
  const box = $("checkoutFormMsg");
  if (!box) return;
  box.textContent = "";
  box.className = "co-msg";
}

function setFormMessage(text, type = "info") {
  const box = $("checkoutFormMsg");
  if (!box) return;
  box.textContent = text;
  box.className = "co-msg is-" + type;
}

/* ---------- summary ---------- */
function renderSummary() {
  const list = $("checkoutItems");
  state.cart = readCart();
  state.subtotal = state.cart.reduce((sum, item) => sum + moneyNumber(item.price) * (Number(item.qty) || 1), 0);

  if (list) {
    if (!state.cart.length) {
      list.innerHTML = '<div class="notice">Your cart is empty. <a href="products.html" style="color:inherit">Browse the collection</a>.</div>';
    } else {
      list.innerHTML = state.cart.map((item) => {
        const qty = Number(item.qty) || 1;
        const line = moneyNumber(item.price) * qty;
        return `<div class="co-summary-item">
          <img src="${esc(item.img || "")}" alt="${esc(item.title || "ShopNoz Dress")}" loading="lazy">
          <div>
            <h4>${esc(item.title || "ShopNoz Dress")}</h4>
            <small>${item.size && item.size !== "Select Size" ? "Size: " + esc(item.size) + " · " : ""}${item.color && item.color !== "Select Color" ? "Color: " + esc(item.color) + " · " : ""}Quantity: ${qty}</small>
          </div>
          <b>${money(line)}</b>
        </div>`;
      }).join("");
    }
  }

  const subEl = $("summarySubtotal");
  if (subEl) subEl.textContent = money(state.subtotal);

  /* কার্ট/সাবটোটাল বদলালে কুপনের ছাড়ও আবার যাচাই হবে */
  const couponInput = $("couponInput");
  const liveCode = couponInput ? couponInput.value.trim().toUpperCase() : "";
  if (liveCode && !state.placed) {
    const snapshot = state.subtotal;
    if (snapshot !== state.couponBasis) {
      state.couponBasis = snapshot;
      if (state.coupon) checkCoupon(state.coupon);
    }
  }

  updateTotals();

  if (!state.placed) {
    const notice = $("summaryNotice");
    if (notice) {
      notice.textContent = readDirectItem()
        ? "Direct order — placing the order will include only this product; other cart items stay unchanged."
        : "";
    }
  }
}

function updateTotals() {
  const discount = Math.min(
    Math.max(Number(state.couponDiscount) || 0, 0),
    state.subtotal
  );
  const total = Math.max(state.subtotal + (state.feeKnown ? state.fee : 0) - discount, 0);
  const totalEl = $("summaryTotal");
  const feeEl = $("summaryDelivery");
  const row = $("deliveryRow");
  const label = $("deliveryZoneLabel");
  const hint = $("deliveryHint");
  const codAmount = $("codAdvanceAmount");
  const discRow = $("discountRow");
  const discEl = $("summaryDiscount");

  if (row) row.hidden = !state.quoteSupported;
  if (feeEl) {
    feeEl.textContent = state.feeKnown ? money(state.fee) : feePreviewText();
    feeEl.classList.toggle("is-pending", !state.feeKnown && state.insideFee !== null);
  }
  if (label) {
    label.textContent = state.zone
      ? "Delivery charge (" + state.zone + ")"
      : state.freeApplied
        ? "Delivery charge (free)"
        : "Delivery charge";
  }
  if (discRow) discRow.hidden = discount <= 0;
  if (discEl) discEl.textContent = "-" + money(discount);
  if (totalEl) totalEl.textContent = money(total);

  /* কনফার্ম বাটনের গায়ে মোট টাকা — ক্লিকের আগেই যেন পরিষ্কার থাকে */
  const submitTotal = $("coSubmitTotal");
  if (submitTotal) submitTotal.textContent = money(total);

  if (typeof syncPaymentUi === "function") syncPaymentUi();

  if (hint) {
    let hintText = "";
    if (state.quoteSupported) {
      if (state.freeApplied) {
        hintText = "Free delivery applies to this address.";
      } else if (state.feeKnown) {
        /* চার্জ নির্দিষ্ট হয়ে গেলে কোনো বাড়তি লেখা দেখাই না */
        hintText = "";
      } else if (state.division) {
        hintText = "Select a district — delivery charge will be added automatically.";
      } else {
        hintText = "Select division and district — delivery charge will be added automatically.";
      }
    }
    hint.textContent = hintText;
    hint.hidden = !hintText;      /* খালি হলে জায়গাও না নেয় */
  }
}

/* ---------- division / district ---------- */
function fillDivisions() {
  const sel = $("custDivision");
  if (!sel) return;
  sel.innerHTML = '<option value="">Select division</option>' +
    Object.keys(DIVISION_DISTRICTS).map((d) => `<option value="${esc(d)}">${esc(d)}</option>`).join("");
}

function fillDistricts(division) {
  const sel = $("custDistrict");
  if (!sel) return;
  const rows = DIVISION_DISTRICTS[division] || [];
  if (!rows.length) {
    sel.innerHTML = '<option value="">Select division first</option>';
    sel.disabled = true;
    return;
  }
  sel.disabled = false;
  sel.innerHTML = '<option value="">Select district</option>' +
    rows.map((d) => `<option value="${esc(d)}">${esc(d)}</option>`).join("");
}

/* ------------------------------------------------------------
   Settings → Delivery & charges থেকে সেভ করা চার্জ।
   বিভাগ বাছার আগেও এগুলো দেখাই — নাহলে "যাচাই হয়নি" দেখে মনে হয়
   কিছুই সেভ হয়নি।
   ------------------------------------------------------------ */
async function loadDeliveryDefaults() {
  if (!isSupabaseConfigured) return;
  try {
    const { data, error } = await supabase
      .from("site_settings")
      .select("value")
      .eq("key", "delivery")
      .maybeSingle();
    if (error || !data || !data.value) return;

    const v = data.value;
    const num = (x) => (x === null || x === undefined || x === "" ? null : Number(x));
    state.insideFee = num(v.inside_dhaka);
    state.outsideFee = num(v.outside_dhaka);
    state.freeOver = Number(v.free_over) || 0;

    updateTotals();
    syncPaymentUi();
  } catch (e) {
    /* চুপ — ডিফল্ট না পেলেও চেকআউট চলবে */
  }
}

/* বিভাগ বাছার আগে যা দেখানো হবে */
function feePreviewText() {
  /* ডিভিশন/ঠিকানা বাছার আগে কোনো চার্জ দেখানো হয় না */
  return "—";
}

/* ------------------------------------------------------------
   পেমেন্ট মেথড কার্ড — যেসব মেথডে আসলে অ্যাকাউন্ট আছে শুধু সেগুলোই
   (Settings → Payments-এ Nagad নম্বর না থাকলে Nagad কার্ড দেখাবে না)
   ------------------------------------------------------------ */
async function loadPaymentMethods() {
  if (!isSupabaseConfigured) return;
  try {
    const { data, error } = await supabase
      .from("payment_accounts")
      .select("method,number,active")
      .eq("active", true);
    if (error) return;

    const have = new Set(
      (data || [])
        .filter((a) => a && a.number && String(a.number).trim())
        .map((a) => String(a.method || "").toLowerCase())
    );

    document.querySelectorAll("[data-pm-card]").forEach((card) => {
      const m = String(card.dataset.pmCard || "").toLowerCase();
      const ok = have.has(m);
      card.hidden = !ok;
      const input = card.querySelector("input");
      if (input) {
        input.disabled = !ok;
        if (!ok) input.checked = false;
      }
    });

    /* বাছা মেথডটা যদি আর না থাকে → ক্যাশ অন ডেলিভারিতে ফিরি */
    const checked = document.querySelector('input[name="paymentMethod"]:checked');
    if (checked && checked.value !== "cod" && !have.has(String(checked.value).toLowerCase())) {
      const cod = document.getElementById("payCod");
      if (cod) {
        cod.checked = true;
        cod.dispatchEvent(new Event("change", { bubbles: true }));
      }
    }

    syncPaymentUi();
  } catch (e) {
    /* চুপ — তালিকা না পেলেও চেকআউট চলবে */
  }
}

/* ---------- delivery quote ---------- */
async function quoteDelivery() {
  const seq = ++state.quoteSeq;

  if (!state.division) {
    state.zone = "";
    state.fee = 0;
    state.feeKnown = false;
    state.freeApplied = false;
    updateTotals();
    return;
  }

  if (!state.quoteSupported || !isSupabaseConfigured) {
    state.zone = "";
    state.fee = 0;
    state.feeKnown = false;
    updateTotals();
    return;
  }

  try {
    const { data, error } = await supabase.rpc("delivery_quote", {
      p_division: state.division,
      p_district: state.district || null,
      p_subtotal: state.subtotal
    });

    if (seq !== state.quoteSeq) return; /* পুরনো রেসপন্স উপেক্ষা */
    if (error) throw error;

    if (!data || data.ok !== true) {
      state.zone = "";
      state.fee = 0;
      state.feeKnown = false;
      state.freeApplied = false;
      updateTotals();
      if (data && data.error === "ZONE_NOT_FOUND") {
        const hint = $("deliveryHint");
        if (hint) hint.textContent = "Delivery charge for this area is not set yet — please confirm on WhatsApp.";
      }
      return;
    }

    state.zone = data.zone || state.division;
    state.fee = Math.max(Number(data.fee) || 0, 0);
    state.feeKnown = true;
    state.freeApplied = Boolean(data.free_applied);
    updateTotals();
  } catch (err) {
    if (seq !== state.quoteSeq) return;
    if (isMissingRpc(err)) {
      /* RPC নেই → ডেলিভারি ব্লক লুকিয়ে fee 0, পেজ কখনো ভাঙবে না */
      state.quoteSupported = false;
      state.zone = "";
      state.fee = 0;
      state.feeKnown = false;
      state.freeApplied = false;
      updateTotals();
      return;
    }
    state.fee = 0;
    state.feeKnown = false;
    state.freeApplied = false;
    updateTotals();
    const hint = $("deliveryHint");
    if (hint) hint.textContent = "Delivery charge is unavailable right now — please try again later.";
    console.warn("[ShopNoz] delivery_quote failed:", err && err.message);
  }
}

const requestQuote = debounce(quoteDelivery, QUOTE_DEBOUNCE_MS);

/* ------------------------------------------------------------
   কুপন — স্বয়ংক্রিয় যাচাই
   ------------------------------------------------------------
   কোড টাইপ করা মাত্র (৫০০ms debounce) সার্ভারে coupon_validate
   RPC যায়, ছাড় এখানেই হিসাব হয়ে সামারিতে দেখায়। আলাদা
   "অ্যাপ্লাই" বাটন লাগে না। কোড ভুল/মেয়াদোত্তীর্ণ হলে সাথে সাথে
   লাল মেসেজ, আর ছাড় শূন্য।

   ⚠️ এখানে যা দেখানো হয় সেটা শুধু ডিসপ্লে — আসল ডিসকাউন্ট
   place_order RPC নিজেই আবার হিসাব করে।
   ------------------------------------------------------------ */
const COUPON_DEBOUNCE_MS = 500;
let couponTimer = null;
let couponSeq = 0;

function setCouponStatus(text, kind) {
  const status = $("couponStatus");
  if (!status) return;
  status.textContent = text || "";
  status.classList.toggle("is-ok", kind === "ok");
  status.classList.toggle("is-err", kind === "err");
  status.classList.toggle("is-busy", kind === "busy");
  applyCouponLayout();
}

/* খালি মেসেজের জন্য যেন ফাঁকা জায়গা না পড়ে থাকে */
function applyCouponLayout() {
  const box = $("couponBox");
  const status = $("couponStatus");
  const removeBtn = $("couponRemove");
  const input = $("couponInput");
  const hasText = !!(status && status.textContent.trim());

  if (box) box.classList.toggle("has-msg", hasText);
  if (box) box.classList.toggle("is-valid", !!(state.coupon && state.couponDiscount > 0));
  if (status) status.hidden = !hasText;
  if (removeBtn) removeBtn.hidden = !(input && input.value.trim());
}

function resetCouponCheck() {
  couponSeq++;               /* পুরনো রেসপন্স বাতিল */
  clearTimeout(couponTimer);
  state.coupon = "";
  state.couponDiscount = 0;
  setCouponStatus("", "");
  updateTotals();
}

function scheduleCouponCheck() {
  clearTimeout(couponTimer);
  const input = $("couponInput");
  const code = input ? input.value.trim().toUpperCase() : "";

  if (!code) {
    resetCouponCheck();
    return;
  }

  setCouponStatus("Checking…", "busy");
  applyCouponLayout();
  state.couponDiscount = 0;
  updateTotals();

  couponTimer = setTimeout(() => checkCoupon(code), COUPON_DEBOUNCE_MS);
}

async function checkCoupon(code) {
  const seq = ++couponSeq;

  if (!isSupabaseConfigured) {
    setCouponStatus("Coupon cannot be checked — configuration missing.", "err");
    return;
  }

  let res;
  try {
    res = await supabase.rpc("coupon_validate", {
      p_code: code,
      p_subtotal: state.subtotal
    });
  } catch (err) {
    res = { error: err };
  }

  if (seq !== couponSeq) return;   /* এর মধ্যেই আরও টাইপ হয়েছে */

  const data = res && res.data;
  const err = res && res.error;

  if (err) {
    const missing = String(err.code || "") === "PGRST202" ||
                    String(err.code || "") === "PGRST205" ||
                    Number(err.status || 0) === 404;
    setCouponStatus(
      missing
        ? "Coupon validation is not enabled — run supabase/feat-coupon-validate.sql."
        : "Coupon cannot be checked — please try again.",
      "err"
    );
    state.coupon = "";
    state.couponDiscount = 0;
    updateTotals();
    return;
  }

  if (!data || data.valid !== true) {
    state.coupon = "";
    state.couponDiscount = 0;
    setCouponStatus((data && data.message) || "This coupon is not valid.", "err");
    updateTotals();
    return;
  }

  const discount = Math.max(Number(data.discount) || 0, 0);
  state.coupon = String(data.code || code).toUpperCase();
  state.couponDiscount = discount;

  const pct = String(data.type || "").toLowerCase() === "percent"
    ? " (" + (Number(data.value) || 0) + "%)"
    : "";
  setCouponStatus("✓ " + state.coupon + pct + " applied — " + money(discount) + " off", "ok");
  updateTotals();
}

function removeCoupon(keepValue) {
  const input = $("couponInput");
  if (input && !keepValue) input.value = "";
  resetCouponCheck();
  applyCouponLayout();
  setCouponStatus("", "");
}

/* ---------- payment method ---------- */
function currentPaymentMethod() {
  const checked = document.querySelector('input[name="paymentMethod"]:checked');
  return checked ? checked.value : "cod";
}

function syncPaymentUi() {
  const notice = $("codAdvanceNotice");
  if (!notice) return;

  const method = currentPaymentMethod();
  const total = state.subtotal + (state.feeKnown ? state.fee : 0);
  notice.hidden = false;

  if (method === "cod") {
    /* COD: শুধু ডেলিভারি চার্জ অগ্রিম —
       এলাকা/ঠিকানা বাছার পরেই টাকার অঙ্ক দেখানো হয় */
    notice.innerHTML = state.feeKnown
      ? 'Delivery charge must be paid in advance — <b id="codAdvanceAmount">' + money(state.fee) + '</b>'
      : 'Delivery charge must be paid in advance';
    return;
  }

  /* bKash / Nagad: পুরো টাকা (প্রোডাক্ট + ডেলিভারি) অগ্রিম */
  notice.innerHTML = state.feeKnown
    ? 'Pay the full <b id="codAdvanceAmount">' + money(total) + '</b> (product + delivery) in advance — ' + (method === "bkash" ? "bKash" : "Nagad")
    : 'Pay the full amount (product + delivery) in advance — ' + (method === "bkash" ? "bKash" : "Nagad");
}

/* ---------- validation ---------- */
function collectValues() {
  return {
    name: ($("custName")?.value || "").trim(),
    phone: ($("custPhone")?.value || "").trim(),
    altPhone: ($("custAltPhone")?.value || "").trim(),
    email: ($("custEmail")?.value || "").trim(),
    division: $("custDivision")?.value || "",
    district: $("custDistrict")?.value || "",
    upazila: ($("custUpazila")?.value || "").trim(),
    area: ($("custArea")?.value || "").trim(),
    postalCode: ($("custPostcode")?.value || "").trim(),
    address: ($("custAddress")?.value || "").trim(),
    note: ($("custNote")?.value || "").trim()
  };
}

function validate(values) {
  let firstBad = null;

  const checks = [
    ["custName", "errCustName", values.name.length >= 2, "Enter your full name (at least 2 characters)."],
    ["custPhone", "errCustPhone", isBdPhone(values.phone), "Enter a valid 11-digit mobile number (e.g. 01711234567)."],
    ["custAltPhone", "errCustAltPhone", !values.altPhone || isBdPhone(values.altPhone), "Alternate number must be a valid 11-digit number."],
    ["custEmail", "errCustEmail", !values.email || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email), "Enter a valid email address."],
    ["custDivision", "errCustDivision", Boolean(values.division), "Select a division."],
    ["custDistrict", "errCustDistrict", Boolean(values.district), "Select a district."],
    ["custUpazila", "errCustUpazila", values.upazila.length >= 2, "Enter upazila / thana."],
    ["custPostcode", "errCustPostcode", !values.postalCode || /^\d{4}$/.test(values.postalCode), "Postal code must be 4 digits."],
    ["custAddress", "errCustAddress", values.address.length >= 8, "Enter your full delivery address (at least 8 characters)."]
  ];

  checks.forEach(([field, errId, ok, message]) => {
    setError(field, errId, ok ? "" : message);
    if (!ok && !firstBad) firstBad = $(field);
  });

  if (firstBad) firstBad.focus();
  return !firstBad;
}

/* ---------- order placement ---------- */
function composeNote(values) {
  const parts = [];
  if (values.note) parts.push(values.note);
  if (values.altPhone) parts.push("Alternate phone: " + values.altPhone);
  if (values.postalCode) parts.push("Postal code: " + values.postalCode);
  if (values.area) parts.push("Area: " + values.area);
  return parts.join(" | ");
}

function renderServerTotals(placed) {
  if (placed.subtotal != null) {
    state.subtotal = Number(placed.subtotal) || state.subtotal;
    const subEl = $("summarySubtotal");
    if (subEl) subEl.textContent = money(state.subtotal);
  }
  if (placed.deliveryFee != null) {
    state.fee = Number(placed.deliveryFee) || 0;
    state.feeKnown = true;
    if (placed.deliveryZone) state.zone = placed.deliveryZone;
  }
  const discount = Number(placed.discount) || 0;
  const discRow = $("discountRow");
  const discEl = $("summaryDiscount");
  if (discRow) discRow.hidden = discount <= 0;
  if (discEl) discEl.textContent = "-" + money(discount);

  if (placed.total != null) {
    const totalEl = $("summaryTotal");
    if (totalEl) totalEl.textContent = money(placed.total);
  } else {
    updateTotals();
  }
  const feeEl = $("summaryDelivery");
  if (feeEl) feeEl.textContent = money(state.fee);
  const label = $("deliveryZoneLabel");
  if (label) label.textContent = state.zone ? "Delivery charge (" + state.zone + ")" : "Delivery charge";
  const codAmount = $("codAdvanceAmount");
  if (codAmount) codAmount.textContent = money(state.fee);

  if (discount > 0) {
    setCouponStatus("✓ Coupon applied — " + money(discount) + " off.", "ok");
  } else if (state.coupon) {
    setCouponStatus("Coupon was not applied, but your order was saved.", "err");
  }
}

function clearCartAfterOrder() {
  try {
    if (readDirectItem()) sessionStorage.removeItem(DIRECT_KEY);
    else localStorage.setItem(CART_KEY, "[]");
  } catch (e) { /* ignore */ }
  if (typeof window.updateCounts === "function") window.updateCounts();
}

function orderFailureMessage(err) {
  const code = String((err && err.message) || "");
  if (!isSupabaseConfigured) {
    return "Server is not configured — you can send your order on WhatsApp.";
  }
  if (code === "ORDER_FAILED") {
    return "Order could not be saved — try again or send it on WhatsApp.";
  }
  return (err && err.friendly) || "Order could not be saved — please try again.";
}

async function handleOrderError(err, submitBtn, originalLabel) {
  const code = String((err && err.message) || "");
  console.warn("[ShopNoz] place_order failed:", code || err);

  if (/^COUPON_|^INVALID_COUPON$/.test(code)) {
    removeCoupon(true);
    setCouponStatus("Coupon did not work — submit again without a coupon.", "err");
  }

  setFormMessage(orderFailureMessage(err), "error");

  if (code === "EMPTY_CART") {
    state.cart = readCart();
    renderSummary();
  }
  if (submitBtn) {
    submitBtn.disabled = false;
    submitBtn.textContent = originalLabel;
  }
}

async function onSubmit(event) {
  event.preventDefault();
  clearFormMessage();

  if (state.placed) {
    setFormMessage("This order has already been saved.", "info");
    return;
  }

  const submitBtn = $("placeOrderBtn");
  const originalLabel = submitBtn ? submitBtn.textContent : "Place Order";

  const values = collectValues();
  if (!validate(values)) {
    setFormMessage("Some details are incorrect — please fix the fields marked in red.", "error");
    return;
  }

  state.cart = readCart();
  if (!state.cart.length) {
    setFormMessage("Your cart is empty — add items first.", "error");
    return;
  }

  if (!isSupabaseConfigured) {
    setFormMessage("Server is not configured — you can send your order on WhatsApp.", "error");
    return;
  }

  const paymentMethod = currentPaymentMethod();

  if (submitBtn) {
    submitBtn.disabled = true;
    submitBtn.textContent = "Saving order…";
  }
  setFormMessage("Saving order…", "info");

  /* লগইন করা কাস্টমার হলে অর্ডারটা তাঁর অ্যাকাউন্টের সাথে বাঁধা হয় —
     নাহলে অর্ডার হিস্ট্রি/প্রোফাইলে অর্ডারটা দেখাই যেত না। */
  let buyerUserId = null;
  try {
    const { data: sessionData } = await supabase.auth.getSession();
    buyerUserId = (sessionData && sessionData.session && sessionData.session.user && sessionData.session.user.id) || null;
  } catch (e) {
    buyerUserId = null;
  }

  try {
    const placed = await placeOrder({
      items: state.cart,
      note: composeNote(values) || null,
      source: "checkout",
      buyer: {
        userId: buyerUserId,
        name: values.name,
        phone: normPhone(values.phone),
        email: values.email || null,
        address: values.address,
        division: values.division,
        district: values.district,
        area: values.area || values.upazila,
        upazila: values.upazila,
        altPhone: values.altPhone || null,
        postalCode: values.postalCode || null,
        city: values.district,
        paymentMethod,
        /* শুধু যাচাই করা কোট থাকলেই zone পাঠানো হয় */
        deliveryZone: state.feeKnown ? (state.zone || values.division) : null,
        coupon_code: state.coupon || null
      }
    });

    state.placed = true;
    document.dispatchEvent(new CustomEvent("shopnoz:purchase", { detail: { order_no: placed.orderCode, total: Number(placed.total) || 0, items: state.cart, email: values.email || "", phone: normPhone(values.phone) } }));
    renderServerTotals(placed);
    await maybeCreateAccountAfterOrder(values);
    clearCartAfterOrder();

    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = "Order Complete";
    }

    setFormMessage(
      "Order saved — order number " + placed.orderCode +
      ". Total " + money(placed.total) + ".",
      "success"
    );

    const orderTotal = Number(placed.total) || 0;

    /* ------------------------------------------------------------
       পেমেন্ট স্টেপ আগে, সাকসেস পপ-আপ পরে
       ------------------------------------------------------------
       আগে পপ-আপটা আগে আসত — অথচ bKash/Nagad-এর TrxID বা COD
       অগ্রিম তখনো দেওয়াই হয়নি। এখন পেমেন্ট সাবমিট (বা "পরে দেব")
       হওয়ার পরেই প্রিমিয়াম কনফার্মেশন কার্ড আসে।
       ------------------------------------------------------------ */
    const advanceDue = paymentMethod === "cod" ? (Number(placed.deliveryFee) || 0) : 0;
    let payState = "none";      /* none | submitted | skipped | timeout | failed */

    if (paymentMethod === "cod" && advanceDue <= 0) {
      setFormMessage(
         "Order saved — order number " + placed.orderCode +
         ". No advance delivery charge for this order.",
        "success"
      );
    } else {
      const waitPay = waitForPaymentStep();

      if (paymentMethod === "cod") {
        /* COD: শুধু ডেলিভারি চার্জ অগ্রিম, বাকিটা ডেলিভারির সময় */
        try {
          await openCodStep({
            orderNo: placed.orderCode,
            amount: advanceDue,
            method: "bkash",
            mode: "advance",
            dueOnDelivery: Math.max(orderTotal - advanceDue, 0)
          });
        } catch (codErr) {
          payState = "failed";
          console.warn("[ShopNoz] COD step failed:", codErr && codErr.message);
        }
      } else {
        /* bKash / Nagad = সম্পূর্ণ প্রিপেইড (প্রোডাক্ট + ডেলিভারি) */
        try {
          await openCodStep({
            orderNo: placed.orderCode,
            amount: orderTotal,
            method: paymentMethod,
            mode: "full",
            dueOnDelivery: 0
          });
        } catch (payErr) {
          payState = "failed";
          console.warn("[ShopNoz] prepaid step failed:", payErr && payErr.message);
          const note = $("summaryNotice");
          if (note) note.textContent = "Payment section did not load — send your Transaction ID on WhatsApp to confirm the order.";
        }
      }

      if (payState !== "failed") payState = await waitPay;
    }

    await showOrderSuccess({
      orderCode: placed.orderCode,
      total: orderTotal,
      method: paymentMethod,
      advance: paymentMethod === "cod" ? advanceDue : orderTotal,
      payState: payState,
      dueOnDelivery: Math.max(orderTotal - (paymentMethod === "cod" ? advanceDue : orderTotal), 0)
    });
  } catch (err) {
    await handleOrderError(err, submitBtn, originalLabel);
    return;
  }

  if (submitBtn && !state.placed) {
    submitBtn.disabled = false;
    submitBtn.textContent = originalLabel;
  }
}


/* ------------------------------------------------------------
   অর্ডার সাকসেস — পেমেন্ট স্টেপ শেষ হওয়ার অপেক্ষা
   ------------------------------------------------------------
   cod-payment.js দুটো ইভেন্ট দেয়:
     shopnoz:cod-submitted  → TrxID জমা হয়েছে
     shopnoz:cod-skipped    → "পরে দেব" চাপা হয়েছে
   ------------------------------------------------------------ */
function waitForPaymentStep() {
  return new Promise((resolve) => {
    let timer = null;
    let done = false;

    const finish = (how) => {
      if (done) return;
      done = true;
      document.removeEventListener("shopnoz:cod-submitted", onSubmitted);
      document.removeEventListener("shopnoz:cod-skipped", onSkipped);
      if (timer) clearTimeout(timer);
      resolve(how);
    };

    const onSubmitted = () => finish("submitted");
    const onSkipped = () => finish("skipped");

    document.addEventListener("shopnoz:cod-submitted", onSubmitted);
    document.addEventListener("shopnoz:cod-skipped", onSkipped);

    /* ইউজার কিছু না করলে পপ-আপ জোর করে আসবে না */
    timer = setTimeout(() => finish("timeout"), 15 * 60 * 1000);
  });
}

async function showOrderSuccess(info) {
  if (!window.SNOrderSuccess || typeof window.SNOrderSuccess.show !== "function") return;
  try {
    await window.SNOrderSuccess.show(info);
  } catch (err) {
    console.warn("[ShopNoz] order popup skipped:", err && err.message);
  }
}

/* ---------- wire up ---------- */
function bindEvents() {
  const division = $("custDivision");
  const district = $("custDistrict");
  const form = $("checkoutForm");

  if (division) {
    division.addEventListener("change", () => {
      state.division = division.value;
      state.district = "";
      state.zone = "";
      state.fee = 0;
      state.feeKnown = false;
      state.freeApplied = false;
      fillDistricts(state.division);
      setError("custDivision", "errCustDivision", "");
      setError("custDistrict", "errCustDistrict", "");
      updateTotals();
      quoteDelivery();
    });
  }

  if (district) {
    district.addEventListener("change", () => {
      state.district = district.value;
      setError("custDistrict", "errCustDistrict", "");
      quoteDelivery();
    });
  }

  /* অ্যাপ্লাই বাটন আর নেই — টাইপ করলেই যাচাই শুরু */
  const couponApply = $("couponApply");
  if (couponApply) couponApply.hidden = true;

  const couponInput = $("couponInput");
  if (couponInput) {
    couponInput.addEventListener("input", () => {
      /* ছোট হাতের অক্ষর লিখলেও বড় হাতের কোড দেখাবে */
      const pos = couponInput.selectionStart;
      const upper = couponInput.value.toUpperCase();
      if (upper !== couponInput.value) {
        couponInput.value = upper;
        try { couponInput.setSelectionRange(pos, pos); } catch (e) { /* ignore */ }
      }
      scheduleCouponCheck();
    });

    couponInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();     /* Enter চাপলে ফর্ম সাবমিট হবে না */
        clearTimeout(couponTimer);
        const code = couponInput.value.trim().toUpperCase();
        if (code) checkCoupon(code);
      }
    });

    couponInput.addEventListener("blur", () => {
      /* টাইপ শেষ করে বাইরে ক্লিক করলে সাথে সাথে যাচাই */
      if (couponTimer) {
        clearTimeout(couponTimer);
        couponTimer = null;
        const code = couponInput.value.trim().toUpperCase();
        if (code && !state.coupon) checkCoupon(code);
      }
    });
  }

  const couponRemove = $("couponRemove");
  if (couponRemove) couponRemove.addEventListener("click", () => removeCoupon(false));

  document.querySelectorAll('input[name="paymentMethod"]').forEach((radio) => {
    radio.addEventListener("change", syncPaymentUi);
  });

  ["custPhone", "custAltPhone", "custPostcode", "custName", "custAddress", "custUpazila"].forEach((id) => {
    const input = $(id);
    if (!input) return;
    input.addEventListener("input", () => {
      const map = {
        custName: "errCustName",
        custPhone: "errCustPhone",
        custAltPhone: "errCustAltPhone",
        custPostcode: "errCustPostcode",
        custAddress: "errCustAddress",
        custUpazila: "errCustUpazila"
      };
      if (input.getAttribute("aria-invalid") === "true") setError(id, map[id], "");
    });
  });

  if (form) form.addEventListener("submit", onSubmit);

  /* অন্য ট্যাবে কার্ট বদলালে সাবটোটাল রিফ্রেশ */
  window.addEventListener("storage", (e) => {
    if (e.key === CART_KEY && !state.placed) {
      renderSummary();
      requestQuote();
    }
  });

  /* একই ট্যাবে cart sync/localStorage hook কার্ট বদলালে */
  document.addEventListener("shopnoz:cart-updated", () => {
    if (state.placed) return;
    renderSummary();
    requestQuote();
  });
}

/* ---------- লগইন করা কাস্টমারের তথ্য আগেই বসানো ----------
   গেস্ট হলে কিছুই হয় না (ফর্ম খালি থাকে)।
   আগে এই ফাংশনটা কল করা হয়েছিল কিন্তু কোথাও ডিফাইন ছিল না —
   ফলে init() এখানেই ReferenceError দিয়ে থেমে যেত, COD ধাপ আর
   প্রিফিল কোনোটাই কাজ করত না। */
async function prefillSavedInfo() {
  if (!isSupabaseConfigured) return;

  let user = null;
  try {
    const { data } = await supabase.auth.getSession();
    user = (data && data.session && data.session.user) || null;
  } catch (e) {
    return;
  }
  if (!user) return; /* গেস্ট — কোনো প্রিফিল নেই, অ্যাকাউন্ট তৈরির অপশনও থাকবে */

  /* লগইন করা কাস্টমারের "অ্যাকাউন্ট খুলুন" ব্লক দেখানোর দরকার নেই */
  const createBlock = $("createAccountBlock");
  if (createBlock) createBlock.hidden = true;

  const setIfEmpty = (id, value) => {
    const el = $(id);
    const val = String(value || "").trim();
    if (!el || !val) return;
    if (!String(el.value || "").trim()) el.value = val;
  };

  /* প্রোফাইল: নাম / ফোন / ইমেইল */
  try {
    const { data: profile } = await supabase
      .from("profiles")
      .select("full_name,phone,email")
      .eq("id", user.id)
      .maybeSingle();
    const meta = user.user_metadata || {};
    setIfEmpty("custName", (profile && profile.full_name) || meta.full_name || "");
    setIfEmpty("custPhone", (profile && profile.phone) || meta.phone || "");
    setIfEmpty("custEmail", (profile && profile.email) || user.email || "");
  } catch (e) { /* প্রোফাইল না পড়া গেলেও চলবে */ }

  /* ডিফল্ট ঠিকানা: নাম/ফোন/ঠিকানা + বিভাগ-জেলা */
  try {
    const { data: rows } = await supabase
      .from("addresses")
      .select("*")
      .eq("user_id", user.id)
      .order("is_default", { ascending: false })
      .order("created_at", { ascending: true })
      .limit(1);

    const addr = (rows && rows[0]) || null;
    if (!addr) return;

    setIfEmpty("custName", addr.full_name || "");
    setIfEmpty("custPhone", addr.phone || "");
    setIfEmpty("custAddress", addr.address || "");

    const divisionEl = $("custDivision");
    if (divisionEl && !divisionEl.value && DIVISION_DISTRICTS[addr.division]) {
      divisionEl.value = addr.division;
      state.division = addr.division;
      fillDistricts(addr.division);

      const districtEl = $("custDistrict");
      const wanted = String(addr.district || "").trim().toLowerCase();
      if (districtEl && wanted) {
        const match = Array.from(districtEl.options)
          .find((o) => String(o.value || "").trim().toLowerCase() === wanted);
        if (match) {
          districtEl.value = match.value;
          state.district = match.value;
        }
      }

      updateTotals();
      quoteDelivery();
    }
  } catch (e) { /* ঠিকানা না পড়া গেলেও চলবে */ }
}

/* ============================================================
   পেমেন্ট অপশন — শুধু ড্যাশবোর্ডে অ্যাকাউন্ট যোগ করা মেথডই দেখাবে
   (public_payment_accounts RPC থেকে আসা তালিকা ধরে)
   ============================================================ */
const PAY_CARD_METHODS = ["bkash", "nagad"];

function applyPaymentAvailability(accounts) {
  const list = Array.isArray(accounts) ? accounts : [];
  const available = Object.create(null);
  list.forEach((row) => {
    const m = String((row && row.method) || "").toLowerCase().trim();
    if (m) available[m] = true;
  });

  PAY_CARD_METHODS.forEach((method) => {
    const input = document.getElementById(method === "bkash" ? "payBkash" : "payNagad");
    const card = document.querySelector('[data-pm-card="' + method + '"]') ||
      (input && input.closest(".co-pay-card"));
    const ok = !!available[method];
    if (card) card.style.display = ok ? "" : "none";
    if (input) {
      input.disabled = !ok;
      if (!ok) input.checked = false;
    }
  });

  /* নির্বাচিত মেথড যদি লুকিয়ে যায় → Cash on Delivery-তে ফিরে আসে */
  const checked = document.querySelector('input[name="paymentMethod"]:checked');
  const cod = document.getElementById("payCod");
  if ((!checked || checked.disabled) && cod) {
    cod.checked = true;
    cod.dispatchEvent(new Event("change", { bubbles: true }));
  }
  syncPaymentUi();
}

function init() {
  fillDivisions();
  fillDistricts("");
  syncPaymentUi();
  bindEvents();
  renderSummary();
  loadDeliveryDefaults();
  loadPaymentMethods();
  applyCouponLayout();      /* খালি অবস্থায় কোনো ফাঁকা মেসেজ-জায়গা থাকবে না */
  initCreateAccountUi();
  prefillSavedInfo();

  /* payment accounts আগেভাগে আনা হয়, RPC না থাকলে চুপচাপ বাদ */
  Promise.resolve()
    .then(() => initCodPayment())
    .then((accounts) => applyPaymentAvailability(accounts))
    .catch((err) => console.warn("[ShopNoz] COD init skipped:", err && err.message));
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init);
} else {
  init();
}

/* ---------- অর্ডারের পরে ঐচ্ছিক অ্যাকাউন্ট তৈরি ---------- */
async function maybeCreateAccountAfterOrder(values) {
  const toggle = $("createAccountToggle");
  if (!toggle || !toggle.checked) return;

  const pw = ($("createAccountPassword")?.value || "").trim();
  const email = (values.email || "").trim();
  const err = $("errCreateAccountPassword");

  if (!email) {
    if (err) err.textContent = "Enter your email to create an account.";
    return;
  }
  if (pw.length < 8) {
    if (err) err.textContent = "Password must be at least 8 characters.";
    return;
  }

  try {
    const { data, error } = await supabase.auth.signUp({
      email,
      password: pw,
      options: { data: { full_name: values.name, phone: normPhone(values.phone) } }
    });
    if (error) throw error;

    if (data?.user) {
      await supabase.from("profiles").upsert(
        {
          id: data.user.id,
          full_name: values.name,
          phone: normPhone(values.phone),
          email
        },
        { onConflict: "id" }
      );
    }
    if (err) {
      err.textContent = data?.session
        ? "Account created — you are now logged in."
        : "Account created. Go to /profile to log in.";
      err.style.color = "var(--ok, #4ade80)";
    }
  } catch (e) {
    const raw = String(e?.message || "");
    if (err) {
      const wait = raw.match(/after (\d+) seconds?/i);
      if (wait) {
        err.textContent = `Please wait ${wait[1]} seconds and try again — your order was successful.`;
      } else if (/already/i.test(raw)) {
        err.textContent = "An account already exists for this email — log in from /profile.";
      } else {
        err.textContent = "Account was not created, but your order was successful.";
      }
    }
  }
}

/* অ্যাকাউন্ট-তৈরি ব্লক: লগইন থাকলে লুকানো, ইমেইল দিলে পাসওয়ার্ড দেখানো */
function initCreateAccountUi() {
  const toggle = $("createAccountToggle");
  const fields = $("createAccountFields");
  if (!toggle || !fields) return;

  const emailInput = $("custEmail");

  const sync = () => {
    fields.hidden = !toggle.checked;
    if (!toggle.checked) {
      const pw = $("createAccountPassword");
      if (pw) pw.value = "";
    }
  };

  toggle.addEventListener("change", sync);
  sync();

  if (emailInput) {
    emailInput.addEventListener("blur", () => {
      if (!emailInput.value && toggle.checked) {
        toggle.checked = false;
        sync();
      }
    });
  }
}
