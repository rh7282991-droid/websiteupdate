/* ============================================================
   ShopNoz — e-commerce event bridge (GA4 / GTM / Meta)
   ------------------------------------------------------------
   সব ইভেন্ট window.ShopNozTrack(event, params, meta) দিয়ে যায়।
   currency: BDT · items: [{item_id, item_name, price, quantity}]

   DOM hook map:
     quick-view modal (#productDemoModal.active) → view_item
     #demoProductSearch (input)                 → search (800ms debounce)
     .cart-btn / [data-add-cart] / [data-px-add] → add_to_cart
     checkout.html (cart থাকলে, প্রতি লোডে ১বার) → begin_checkout
     document 'shopnoz:purchase'                 → purchase
     products.html (.products .product)          → view_item_list (১বার)
   ============================================================ */

(function () {
  "use strict";

  if (window.__shopnozEcomLoaded) return;
  window.__shopnozEcomLoaded = true;

  var w = window;
  var d = document;
  var CART_KEY = "shopnoz_cart";
  var fired = { list: false, checkout: false };
  var buffer = [];

  function pageFile() {
    try {
      var file = (location.pathname || "/").split("/").pop().toLowerCase();
      if (!file || file.indexOf(".") === -1) {
        /* clean URL: /products, /checkout … */
        file = (file || "index") + ".html";
      }
      return file;
    } catch (e) {
      return "index.html";
    }
  }

  var FILE = pageFile();
  var IS_PRODUCTS = FILE === "products.html" || FILE === "index.html";
  var IS_LIST = FILE === "products.html";
  var IS_CHECKOUT = FILE === "checkout.html";

  /* ------------------------------------------------------------ utils */

  function track(name, params, meta) {
    try {
      if (typeof w.ShopNozTrack === "function") {
        w.ShopNozTrack(name, params, meta);
      } else if (buffer.length < 20) {
        buffer.push([name, params, meta]);
      }
    } catch (e) { /* never throw */ }
  }

  function flush() {
    if (typeof w.ShopNozTrack !== "function") return;
    var queue = buffer.splice(0, buffer.length);
    queue.forEach(function (args) {
      try { w.ShopNozTrack(args[0], args[1], args[2]); } catch (e) { /* ignore */ }
    });
  }

  function text(node, selector) {
    if (!node) return "";
    var el = node.querySelector(selector);
    return el ? String(el.textContent || "").trim() : "";
  }

  function money(value) {
    var n = Number(String(value === undefined || value === null ? "" : value).replace(/[^0-9.\-]/g, ""));
    return isFinite(n) ? n : 0;
  }

  function slug(value) {
    return String(value || "").trim().toLowerCase()
      .replace(/['’"]/g, "")
      .replace(/[^a-z0-9\u0980-\u09FF]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 80);
  }

  function readCart() {
    try {
      var rows = JSON.parse(w.localStorage.getItem(CART_KEY) || "[]");
      return Array.isArray(rows) ? rows : [];
    } catch (e) { return []; }
  }

  function cardProduct(card) {
    if (!card) return null;
    var name = text(card, "h3") || text(card, ".pname") || card.getAttribute("data-name") || "";
    if (!name) return null;
    var priceEl = card.querySelector(".price b") || card.querySelector(".price");
    var id = card.getAttribute("data-product-id") || card.getAttribute("data-sku") ||
      card.getAttribute("data-id") || card.getAttribute("data-slug") || slug(name);
    var variant = "";
    var sizeEl = card.querySelector(".demo-size-select");
    if (sizeEl) variant = String(sizeEl.value || "").trim();
    var item = {
      item_id: id || slug(name),
      item_name: name.slice(0, 160),
      price: money(priceEl ? priceEl.textContent : card.getAttribute("data-price")),
      quantity: 1
    };
    if (variant && variant !== "Select Size") item.item_variant = variant;
    return item;
  }

  function cartItem(row, qty) {
    if (!row) return null;
    var name = String(row.title || row.item_name || row.name || "").trim();
    if (!name) return null;
    var item = {
      item_id: String(row.id || row.product_id || row.sku || slug(name)),
      item_name: name.slice(0, 160),
      price: money(row.price),
      quantity: Number(qty || row.qty || row.quantity || 1) || 1
    };
    if (row.size && row.size !== "Select Size") item.item_variant = String(row.size).slice(0, 40);
    return item;
  }

  function cartSnapshot() {
    var rows = readCart();
    var items = [];
    var total = 0;
    rows.forEach(function (row) {
      var item = cartItem(row);
      if (!item) return;
      items.push(item);
      total += item.price * item.quantity;
    });
    return { items: items, value: Math.round(total * 100) / 100 };
  }

  function cartCount() {
    return readCart().reduce(function (sum, row) { return sum + (Number(row.qty || row.quantity) || 1); }, 0);
  }

  /* -------------------------------------------------------- view_item */

  var lastViewKey = "";
  var lastViewAt = 0;

  function modalItem() {
    var modal = d.getElementById("productDemoModal");
    if (!modal || !modal.classList.contains("active")) return null;

    var name = text(modal, "#demoModalTitle") || text(modal, ".demo-info h2");
    if (!name || /^Product Name$/i.test(name)) return null;

    var priceEl = modal.querySelector("#demoModalPrice") || modal.querySelector(".price b");
    var img = modal.querySelector("#demoModalImg");
    var id = "";

    try {
      var extras = w.ShopNozProductExtras && w.ShopNozProductExtras.state ? w.ShopNozProductExtras.state() : null;
      var row = extras && extras.row ? extras.row : null;
      if (row) id = row.id || row.sku || "";
    } catch (e) { /* ignore */ }

    if (!id) {
      /* modal-এর প্রোডাক্ট কার্ড খুঁজে বের করা হয় (নাম মিলিয়ে) */
      var cards = d.querySelectorAll(".product");
      for (var i = 0; i < cards.length; i += 1) {
        if (text(cards[i], "h3") === name) {
          id = cards[i].getAttribute("data-product-id") || cards[i].getAttribute("data-sku") ||
            cards[i].getAttribute("data-slug") || slug(name);
          break;
        }
      }
    }

    return {
      item_id: id || slug(name),
      item_name: name.slice(0, 160),
      price: money(priceEl ? priceEl.textContent : ""),
      quantity: 1,
      image: img ? String(img.getAttribute("src") || "") : ""
    };
  }

  function fireView() {
    var item = modalItem();
    if (!item) return;
    var key = item.item_id;
    var now = Date.now();
    if (key === lastViewKey && now - lastViewAt < 1200) return; /* একই খোলা দুইবার নয় */
    lastViewKey = key;
    lastViewAt = now;
    track("view_item", {
      currency: "BDT",
      value: item.price,
      items: [item]
    });
  }

  function watchModal() {
    var modal = d.getElementById("productDemoModal");
    if (!modal || typeof MutationObserver !== "function") return;
    var lastActive = modal.classList.contains("active");

    var observer = new MutationObserver(function () {
      var active = modal.classList.contains("active");
      if (active && !lastActive) {
        lastActive = true;
        setTimeout(fireView, 60); /* modal কনটেন্ট ভরার পরে */
      } else if (!active && lastActive) {
        lastActive = false;
      }
    });

    observer.observe(modal, { attributes: true, attributeFilter: ["class"] });
  }

  /* ------------------------------------------------------------ search */

  function bindSearch() {
    var inputs = [];
    var primary = d.getElementById("demoProductSearch");
    if (primary) inputs.push(primary);
    Array.prototype.forEach.call(d.querySelectorAll('input[type="search"]'), function (el) {
      if (inputs.indexOf(el) === -1) inputs.push(el);
    });

    inputs.forEach(function (input) {
      var timer = null;
      input.addEventListener("input", function () {
        if (timer) clearTimeout(timer);
        timer = setTimeout(function () {
          var term = String(input.value || "").trim();
          if (!term) return;
          track("search", { currency: "BDT", search_term: term.slice(0, 120) });
        }, 800);
      });
      input.addEventListener("keydown", function (event) {
        if (event.key !== "Enter") return;
        if (timer) clearTimeout(timer);
        var term = String(input.value || "").trim();
        if (term) track("search", { currency: "BDT", search_term: term.slice(0, 120) });
      });
    });
  }

  /* -------------------------------------------------------- add_to_cart */

  var ADD_SELECTOR = [
    "[data-add-cart]",
    ".cart-btn",
    "[data-px-add]",
    "[onclick*='addToCartFromCard']",
    "[onclick*='addProductToCart']"
  ].join(",");

  var lastAdd = { key: "", at: 0 };

  function fireAdd(item) {
    if (!item) return;
    var key = item.item_id + "|" + (item.item_variant || "");
    var now = Date.now();
    if (key === lastAdd.key && now - lastAdd.at < 700) return;
    lastAdd = { key: key, at: now };
    track("add_to_cart", {
      currency: "BDT",
      value: item.price * (item.quantity || 1),
      items: [item]
    });
  }

  function bindAddToCart() {
    d.addEventListener("click", function (event) {
      var target = event.target && event.target.closest ? event.target.closest(ADD_SELECTOR) : null;
      if (!target) return;

      var card = target.closest(".product");
      var item = cardProduct(card);

      /* quick-view modal-এর Add to Cart (কার্ডের বাইরে) */
      if (!item && target.closest("#productDemoModal")) {
        var modal = d.getElementById("productDemoModal");
        var modalName = text(modal, "#demoModalTitle");
        if (modalName && !/^Product Name$/i.test(modalName)) {
          var modalPrice = modal.querySelector("#demoModalPrice") || modal.querySelector(".price b");
          item = {
            item_id: slug(modalName),
            item_name: modalName.slice(0, 160),
            price: money(modalPrice ? modalPrice.textContent : ""),
            quantity: 1
          };
        }
      }

      if (!item) {
        /* wishlist/checkout-এর মতো কার্ডবিহীন বাটন — data-* থেকে */
        var name = target.getAttribute("data-name") || target.getAttribute("data-title") || "";
        if (name) {
          item = {
            item_id: target.getAttribute("data-id") || target.getAttribute("data-sku") || slug(name),
            item_name: String(name).slice(0, 160),
            price: money(target.getAttribute("data-price")),
            quantity: Number(target.getAttribute("data-qty") || 1) || 1
          };
        }
      }

      if (!item) return;

      /* সাইজ-ভ্যালিডেশন fail করলে কার্ট বদলায় না → add_to_cart পাঠানো হয় না */
      setTimeout(function () {
        var rows = readCart();
        var added = rows.some(function (row) {
          var title = String(row.title || row.item_name || row.name || "").trim();
          return title && title === item.item_name;
        });
        if (added) fireAdd(item);
      }, 0);
    }, true);

    /* অন্য স্ক্রিপ্ট custom event পাঠালে সেটাও ধরা হয় */
    d.addEventListener("shopnoz:addtocart", function (event) {
      var detail = event && event.detail && typeof event.detail === "object" ? event.detail : {};
      var raw = detail.item || detail;
      var item = raw && (raw.item_name || raw.name || raw.title)
        ? {
            item_id: String(raw.item_id || raw.id || raw.product_id || raw.sku || slug(raw.item_name || raw.name || raw.title)),
            item_name: String(raw.item_name || raw.name || raw.title).slice(0, 160),
            price: money(raw.price || raw.unit_price || raw.value),
            quantity: Number(raw.quantity || raw.qty || 1) || 1
          }
        : null;
      if (item) fireAdd(item);
    });
  }

  /* ----------------------------------------------------- begin_checkout */

  function fireBeginCheckout() {
    if (!IS_CHECKOUT || fired.checkout) return;
    var snap = cartSnapshot();
    if (!snap.items.length) return; /* কার্টে কিছু না থাকলে নয় */
    fired.checkout = true;

    var coupon = "";
    try {
      var couponInput = d.getElementById("couponInput") || d.querySelector("[name='coupon']");
      if (couponInput) coupon = String(couponInput.value || "").trim();
    } catch (e) { /* ignore */ }

    var params = {
      currency: "BDT",
      value: snap.value,
      items: snap.items,
      num_items: snap.items.reduce(function (s, i) { return s + i.quantity; }, 0)
    };
    if (coupon) params.coupon = coupon.slice(0, 60);
    track("begin_checkout", params);
  }

  /* ----------------------------------------------------------- purchase */

  function bindPurchase() {
    d.addEventListener("shopnoz:purchase", function (event) {
      try {
        var detail = event && event.detail && typeof event.detail === "object" ? event.detail : {};
        var orderNo = String(detail.order_no || detail.orderNo || detail.transaction_id || detail.orderCode || "");
        if (orderNo) {
          var guardKey = "shopnoz_purchase_" + orderNo;
          try {
            if (w.sessionStorage.getItem(guardKey) === "1") return; /* একই অর্ডার দুইবার নয় */
            w.sessionStorage.setItem(guardKey, "1");
          } catch (e) { /* private mode */ }
        }

        var rows = Array.isArray(detail.items) ? detail.items : [];
        var items = [];
        var computed = 0;
        rows.forEach(function (row) {
          var item = cartItem(row);
          if (!item) return;
          items.push(item);
          computed += item.price * item.quantity;
        });

        var value = money(detail.total || detail.value);
        if (!value && computed) value = computed;

        track("purchase", {
          currency: "BDT",
          transaction_id: orderNo || undefined,
          value: value,
          shipping: detail.shipping !== undefined ? money(detail.shipping) : undefined,
          items: items.length ? items : undefined
        }, {
          email: String(detail.email || "").trim() || undefined,
          phone: String(detail.phone || "").trim() || undefined
        });
      } catch (e) { /* never throw */ }
    });
  }

  /* ------------------------------------------------------ view_item_list */

  function visibleItems() {
    var cards = d.querySelectorAll(".products .product");
    var items = [];
    for (var i = 0; i < cards.length; i += 1) {
      if (cards[i].classList.contains("hide-product")) continue;
      if (cards[i].style && cards[i].style.display === "none") continue;
      var item = cardProduct(cards[i]);
      if (item) items.push(item);
      if (items.length >= 40) break;
    }
    return items;
  }

  function fireList() {
    if (!IS_LIST || fired.list) return;
    var items = visibleItems();
    if (!items.length) return;
    fired.list = true;
    track("view_item_list", {
      currency: "BDT",
      item_list_name: "ShopNoz Collection",
      items: items
    });
  }

  /* --------------------------------------------------------- bootstrap */

  function start() {
    bindSearch();
    bindAddToCart();
    bindPurchase();
    watchModal();

    if (IS_LIST) {
      setTimeout(fireList, 700);
      if (typeof MutationObserver === "function") {
        var host = d.querySelector(".products");
        if (host) {
          var pending = null;
          var observer = new MutationObserver(function () {
            if (fired.list) return;
            if (pending) clearTimeout(pending);
            pending = setTimeout(fireList, 900); /* CMS কার্ড মাউন্ট হলে একবার */
          });
          observer.observe(host, { childList: true });
        }
      }
    }

    if (IS_CHECKOUT) setTimeout(fireBeginCheckout, 900);
    setTimeout(flush, 0);
    setTimeout(flush, 1200); /* analytics defer দেরিতে এলে বাফার পাঠানো হয় */
  }

  if (d.readyState === "loading") {
    d.addEventListener("DOMContentLoaded", start, { once: true });
  } else {
    start();
  }
})();
