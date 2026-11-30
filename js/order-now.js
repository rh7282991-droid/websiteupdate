/* ============================================================
   ShopNoz — "Order Now" (সরাসরি অর্ডার)
   ------------------------------------------------------------
   কার্টে না ঢুকিয়ে এক প্রোডাক্টের অর্ডার। দুটো ধাপ:
     1. orderSingleProductShopNoz থাকলে সেটাই (লগইন/সেভ ঠিকানা
        থাকলে এক ক্লিকে অর্ডার, নাহলে checkout)
     2. না থাকলে / এরর হলে — এই ফাইলের নিজের fallback: প্রোডাক্টটা
        sessionStorage-এ রেখে checkout.html-এ পাঠায়

   আগে module load ব্যর্থ হলে বাটনে ক্লিক করলে কিছুই হত না —
   তখন ইউজার ভাবত "আগে কার্টে যোগ করতে হবে"। এখন সবসময় কাজ করবে।
   ============================================================ */

(function () {
  "use strict";

  var DIRECT_KEY = "shopnoz_direct_item";
  var pending = false;

  function txt(v) { return String(v == null ? "" : v).trim(); }

  function feedback(msg, type) {
    if (window.SNFeedback) {
      if (type === "err") window.SNFeedback.error(msg);
      else if (type === "ok") window.SNFeedback.success(msg);
      else window.SNFeedback.info(msg);
    }
  }

  /* মোডাল থেকে খোলা কার্ডটা মনে রাখি — Order Now তাতে কাজে লাগে */
  document.addEventListener("click", function (e) {
    var trigger = e.target.closest && e.target.closest(".demo-details-btn, .product .photo img, .product .photo");
    if (!trigger) return;
    var card = trigger.closest(".product");
    if (card) window.__snDetailCard = card;
  }, true);

  function cardOf(btn) {
    if (btn && btn.closest) return btn.closest(".product") || window.__snDetailCard || null;
    return window.__snDetailCard || null;
  }

  function colorOf(card) {
    var sel = card && card.querySelector(".demo-color-select");
    if (!sel) return "Select Color";
    return txt(sel.value) || "Select Color";
  }

  function sizeOf(card) {
    var sel = card && card.querySelector(".demo-size-select");
    if (!sel) return "Select Size";
    return txt(sel.value) || "Select Size";
  }

  /* ------------------------------------------------------------
     সাইজ বাধ্যতামূলক — কিন্তু ব্রাউজারের alert নয়
     ------------------------------------------------------------
     ডিফল্ট থাকে "Select Size"। ইউজার না বেছে Order Now চাপলে
     প্রিমিয়াম পপ-আপ + সিলেক্টে গ্লো + স্ক্রল করে দেখানো হয়।
     প্রোডাক্টে কোনো সাইজই না থাকলে অর্ডার আটকাবে না।
     ------------------------------------------------------------ */
  function ensureSize(card) {
    var sel = card && card.querySelector(".demo-size-select");
    if (!sel) return true;

    var value = txt(sel.value);
    if (value && !/^(select\s*)?size$/i.test(value)) return true;

    try {
      sel.classList.add("size-required");
      if (sel.scrollIntoView) sel.scrollIntoView({ behavior: "smooth", block: "center" });
      if (sel.focus) sel.focus({ preventScroll: true });
      setTimeout(function () { sel.classList.remove("size-required"); }, 2200);
    } catch (e) { /* ignore */ }

    feedback("Select Size first, then tap Order Now", "err");
    return false;
  }

  function itemFromCard(card) {
    if (!card) return null;
    var title = txt((card.querySelector("h3") || {}).textContent) || "ShopNoz Dress";
    var price = txt((card.querySelector(".price b") || {}).textContent);
    var img = card.querySelector(".photo img");
    return {
      productId: card.getAttribute("data-product-id") || "",
      sku: card.getAttribute("data-sku") || "",
      key: title + "|" + sizeOf(card) + "|" + colorOf(card),
      title: title,
      price: price,
      img: img ? (img.currentSrc || img.getAttribute("src") || "") : "",
      size: sizeOf(card),
      color: colorOf(card),
      qty: 1,
      direct: true
    };
  }

  function toCheckout(item) {
    if (!item) { feedback("Product not found", "err"); return; }
    try {
      sessionStorage.setItem(DIRECT_KEY, JSON.stringify(item));
    } catch (e) {
      feedback("Browser storage is blocked — please order from the Cart", "err");
      return;
    }
    feedback("Taking you to the order form…", "info");
    window.location.href = "checkout.html";
  }

  /* ---------------- public ---------------- */
  window.orderNowShopNoz = function (btn) {
    if (pending) return;
    var card = cardOf(btn);

    if (!ensureSize(card)) return;

    /* module-এর আসল ফাংশন থাকলে সেটাই আগে */
    if (typeof window.orderSingleProductShopNoz === "function") {
      pending = true;
      try {
        var out = window.orderSingleProductShopNoz(btn);
        if (out && typeof out.catch === "function") {
          out.catch(function () {
            pending = false;
            toCheckout(itemFromCard(card));
          });
        }
      } catch (e) {
        pending = false;
        toCheckout(itemFromCard(card));
        return;
      }
      setTimeout(function () { pending = false; }, 1500);
      return;
    }

    toCheckout(itemFromCard(card));
  };

  /* Quick Details মোডালের "Order Now" */
  window.orderNowFromModal = function () {
    var card = window.__snDetailCard;
    if (card && !ensureSize(card)) return;
    var item = itemFromCard(card);

    if (!item) {
      var titleEl = document.getElementById("demoModalTitle");
      var priceEl = document.getElementById("demoModalPrice");
      var imgEl = document.getElementById("demoModalImg");
      item = {
        productId: "",
        title: txt(titleEl && titleEl.textContent) || "ShopNoz Dress",
        price: txt(priceEl && priceEl.textContent),
        img: imgEl ? (imgEl.currentSrc || imgEl.getAttribute("src") || "") : "",
        size: "Select Size",
        qty: 1,
        direct: true
      };
      item.key = item.title + "|" + item.size;
    }

    if (window.closeProductDemo) window.closeProductDemo();
    toCheckout(item);
  };
})();
