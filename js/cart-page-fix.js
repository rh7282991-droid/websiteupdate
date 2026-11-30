/* ============================================================
   ShopNoz — CART PAGE FIX (authoritative renderer)
   ------------------------------------------------------------
   আগের একাধিক স্ক্রিপ্ট (toggletheme-2.js, cart-wishlist-final-fix.js)
   একই ফাংশন দুইবার লেখে — কোনটা আগে চলে তার ওপর ভরসা করা যায় না।
   এই ফাইলটা cart.html-এ সবার শেষে লোড হয়, তাই এটাই শেষ কথা।

   যা করে:
     • localStorage-এর যেকোনো শেপ (array / {items:[]}) থেকে কার্ট পড়ে
     • নিজেই রেন্ডার করে, নিজের +/-/remove হ্যান্ডল করে
     • অন্য ট্যাবে কার্ট বদলালেও সাথে সাথে আপডেট হয়
   ============================================================ */

(function () {
  const CART_KEY = "shopnoz_cart";

  function getCart() {
    let raw = null;
    try { raw = JSON.parse(localStorage.getItem(CART_KEY) || "[]"); } catch (e) { raw = []; }

    let rows = raw;
    if (rows && !Array.isArray(rows) && Array.isArray(rows.items)) rows = rows.items;
    if (!Array.isArray(rows)) rows = [];

    return rows.filter(Boolean).map((it) => {
      const title = String(it.title || it.name || "ShopNoz Dress");
      const price = it.price == null ? 0 : Number(String(it.price).replace(/[^0-9.]/g, "")) || 0;
      const qty = Math.max(1, Number(it.qty) || 1);
      const size = it.size && it.size !== "Select Size" ? String(it.size) : "";
      const color = it.color && it.color !== "Select Color" ? String(it.color) : "";
      return {
        key: it.key || title + "|" + (size || "Select Size") + "|" + (color || "Select Color"),
        title,
        price,
        rawPrice: it.price,
        img: String(it.img || it.image || ""),
        size,
        color,
        qty
      };
    });
  }

  function saveCart(items) {
    const out = items.map((i) => ({
      key: i.key,
      title: i.title,
      price: "৳" + Number(i.price || 0).toLocaleString("en-US"),
      img: i.img,
      size: i.size || "Select Size",
      color: i.color || "Select Color",
      qty: i.qty
    }));
    try { localStorage.setItem(CART_KEY, JSON.stringify(out)); } catch (e) { /* ignore */ }
    if (typeof window.updateCounts === "function") window.updateCounts();
    if (typeof window.syncCounts === "function") window.syncCounts();
    render();
  }

  function money(n) {
    return "৳" + Number(n || 0).toLocaleString("en-US");
  }

  function render() {
    const box = document.getElementById("cartPageItems");
    if (!box) return;

    const items = getCart();
    const totalEl = document.getElementById("cartPageTotal");
    const countEl = document.querySelector("[data-cart-items-count]");

    if (!items.length) {
      box.innerHTML = '<div class="notice">Your cart is empty. Go to products page and add dresses.</div>';
      if (totalEl) totalEl.textContent = "৳0";
      if (countEl) countEl.textContent = "0";
      return;
    }

    let total = 0;
    let count = 0;

    box.innerHTML = items.map((it, idx) => {
      total += it.price * it.qty;
      count += it.qty;
      return `<div class="page-item" data-idx="${idx}">
        ${it.img ? `<img src="${it.img}" alt="${escapeAttr(it.title)}" loading="lazy">` : ""}
        <div>
          <h3>${escapeAttr(it.title)}</h3>
          <p>${money(it.price)}${it.size ? " • " + escapeAttr(it.size) : ""}${it.color && it.color !== "Select Color" ? " • " + escapeAttr(it.color) : ""}</p>
        </div>
        <div class="page-actions">
          <button class="outline-btn" type="button" data-qty="-1" data-idx="${idx}" aria-label="Decrease quantity">−</button>
          <button class="outline-btn" type="button" disabled>${it.qty}</button>
          <button class="outline-btn" type="button" data-qty="1" data-idx="${idx}" aria-label="Increase quantity">+</button>
          <button class="danger-btn" type="button" data-remove="${idx}">Remove</button>
        </div>
      </div>`;
    }).join("");

    if (totalEl) totalEl.textContent = money(total);
    if (countEl) countEl.textContent = String(count);
  }

  function escapeAttr(s) {
    return String(s || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  /* একবারই বাঁধি — inline onclick-এর ওপর ভরসা নয় */
  document.addEventListener("click", function (e) {
    const box = document.getElementById("cartPageItems");
    if (!box || !box.contains(e.target)) return;

    const removeBtn = e.target.closest("[data-remove]");
    if (removeBtn) {
      const items = getCart();
      items.splice(Number(removeBtn.dataset.remove), 1);
      saveCart(items);
      return;
    }

    const qtyBtn = e.target.closest("[data-qty]");
    if (qtyBtn) {
      const items = getCart();
      const i = Number(qtyBtn.dataset.idx);
      if (!items[i]) return;
      items[i].qty = Math.max(1, items[i].qty + Number(qtyBtn.dataset.qty));
      saveCart(items);
    }
  });

  /* অন্য ট্যাবে বদলালে */
  window.addEventListener("storage", function (e) {
    if (e.key === CART_KEY) render();
  });

  /* বাইরের স্ক্রিপ্ট কার্ট লিখলে */
  document.addEventListener("shopnoz:cart-updated", render);
  document.addEventListener("shopnoz:cart-rendered", render);

  window.renderCartPage = render;
  window.__shopnozCartFix = true;

  function boot() {
    render();
    /* দেরিতে আসা ডেটার জন্য দুবার */
    setTimeout(render, 250);
    setTimeout(render, 900);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
