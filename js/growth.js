/* ============================================================
   ShopNoz — growth / marketing UI
   ------------------------------------------------------------
   • ফ্ল্যাশ সেল স্ট্রিপ + লাইভ কাউন্টডাউন (index)
   • শিডিউলড পপআপ (index + products)
   • স্টক শেষ — জানান (products)
   • সম্প্রতি দেখা স্ট্রিপ (products)
   • ফ্ল্যাশ সেল ডিসকাউন্ট চিপ (প্রোডাক্ট কার্ড)

   সব RPC/টেবিল কল try/catch-এ মোড়া। RPC/টেবিল না থাকলে
   (PGRST202 / PGRST205 / 404) ফিচারটি চুপচাপ বাদ যায় —
   শুধু একটি console.info, কোনো error নয়।
   ============================================================ */
(function () {
  "use strict";

  var PAGE = (location.pathname.split("/").pop() || "index.html").toLowerCase();
  var IS_CHECKOUT = /checkout/i.test(location.pathname);
  var RECENT_KEY = "shopnoz_recent";
  var INFO_SEEN = {};

  var flash = { ids: [], off: 0, timer: 0 };
  var clientPromise = null;

  /* ---------------- helpers ---------------- */

  function esc(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, function (m) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" }[m];
    });
  }

  function safeUrl(value) {
    var s = String(value == null ? "" : value).trim();
    if (!s) return "";
    if (/[\u0000-\u001F\u007F]/.test(s)) return "";
    /* scheme থাকলে শুধু নিরাপদ scheme গুলোই */
    if (/^[a-z][a-z0-9+.-]*:/i.test(s)) {
      return /^(https?:|tel:|mailto:)/i.test(s) ? esc(s) : "";
    }
    /* protocol-relative //host বাদ, বাকি relative path চলবে */
    if (s.indexOf("//") === 0) return "";
    return esc(s);
  }

  function infoOnce(tag, message) {
    if (INFO_SEEN[tag]) return;
    INFO_SEEN[tag] = true;
    try { console.info("[ShopNoz growth] " + message); } catch (e) {}
  }

  function isMissing(error) {
    if (!error) return false;
    var code = String(error.code || "");
    var status = Number(error.status || 0);
    if (code === "PGRST202" || code === "PGRST205" || code === "404" || code === "42703" || code === "42P01") return true;
    if (status === 404) return true;
    var msg = String(error.message || "") + " " + String(error.details || "");
    return /could not find the function|does not exist|schema cache|relation .* does not exist/i.test(msg);
  }

  function reduceMotion() {
    try {
      return window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    } catch (e) { return false; }
  }

  function pad2(n) {
    n = Math.max(0, Math.floor(n));
    return n < 10 ? "0" + n : String(n);
  }

  function priceText(value) {
    return "৳" + (Number(value) || 0).toLocaleString("en-US");
  }

  function pctText(value) {
    var n = Number(value);
    if (!isFinite(n) || n <= 0) return "";
    var rounded = Math.round(n * 100) / 100;
    return "−" + String(rounded).replace(/\.0+$/, "") + "%";
  }

  /* ---------------- supabase (lazy, silent) ---------------- */

  function getClient() {
    if (clientPromise) return clientPromise;

    /* supabase-client.js module আগেই লোড থাকলে সেটাই ব্যবহার হয় */
    if (window.shopnozSupabase && window.shopnozSupabaseReady) {
      clientPromise = Promise.resolve(window.shopnozSupabase);
      return clientPromise;
    }

    clientPromise = new Promise(function (resolve) {
      var loading;
      try {
        loading = import("./supabase-client.js");
      } catch (e) {
        resolve(null);
        return;
      }
      loading.then(function (mod) {
        if (!mod || !mod.isSupabaseConfigured) return null;
        return mod.supabase || null;
      }).then(resolve).catch(function () {
        resolve(null);
      });
    });

    return clientPromise;
  }

  function callRpc(name, args) {
    return getClient().then(function (client) {
      if (!client || typeof client.rpc !== "function") {
        return { data: null, missing: true, error: null };
      }
      return client.rpc(name, args || {}).then(function (res) {
        if (res && res.error) {
          return { data: null, missing: isMissing(res.error), error: res.error };
        }
        return { data: res ? res.data : null, missing: false, error: null };
      });
    }).catch(function (error) {
      return { data: null, missing: isMissing(error), error: error };
    });
  }

  function firstRow(data) {
    if (!data) return null;
    if (Array.isArray(data)) return data.length ? data[0] : null;
    if (typeof data === "object") return data;
    return null;
  }

  /* ============================================================
     ১. ফ্ল্যাশ সেল
     ============================================================ */

  function renderFlashStrip(row, endsAt) {
    var slot = document.getElementById("snFlashSlot");
    if (!slot || slot.getAttribute("data-sn-flash") === "1") return;
    slot.setAttribute("data-sn-flash", "1");

    var off = pctText(row.discount_percent);
    var title = esc(row.title || "Flash Sale");

    slot.innerHTML =
      '<div class="sn-flash" role="status">' +
        '<div class="sn-flash-main">' +
          '<span class="sn-flash-bolt" aria-hidden="true">⚡</span>' +
          '<span class="sn-flash-title">' + title + "</span>" +
          (off ? '<span class="sn-flash-off">' + esc(off) + "</span>" : "") +
        "</div>" +
        '<div class="sn-flash-side">' +
          (endsAt ? '<span class="sn-flash-clock" id="snFlashClock" aria-label="Countdown">' +
            pad2(Math.max(0, Math.floor((endsAt - Date.now()) / 3600000))) + ":00:00</span>" : "") +
          '<button class="sn-flash-btn" type="button" id="snFlashGo">View</button>' +
        "</div>" +
      "</div>";

    var go = document.getElementById("snFlashGo");
    if (go) {
      go.addEventListener("click", function () {
        var grid = document.querySelector(".all-products") || document.querySelector(".cms-live-grid");
        if (!grid) return;
        try {
          grid.scrollIntoView({ behavior: reduceMotion() ? "auto" : "smooth", block: "start" });
        } catch (e) {
          grid.scrollIntoView();
        }
      });
    }

    var clock = document.getElementById("snFlashClock");
    if (clock && endsAt) startCountdown(clock, endsAt);
  }

  function startCountdown(el, endsAt) {
    if (flash.timer) {
      clearInterval(flash.timer);
      flash.timer = 0;
    }

    function tick() {
      var left = endsAt - Date.now();
      if (left <= 0) {
        el.textContent = "00:00:00";
        if (flash.timer) {
          clearInterval(flash.timer);
          flash.timer = 0;
        }
        /* স্ট্রিপ নিজেকে লুকায় — স্লটও খালি হয়, কোনো ফাঁকা জায়গা থাকে না */
        window.setTimeout(function () {
          var strip = el.closest ? el.closest(".sn-flash") : null;
          if (strip && strip.parentNode) strip.parentNode.removeChild(strip);
          var slot = document.getElementById("snFlashSlot");
          if (slot) {
            slot.innerHTML = "";
            slot.removeAttribute("data-sn-flash");
          }
          flash.ids = [];
          Array.prototype.forEach.call(document.querySelectorAll(".sn-off"), function (chip) {
            if (chip.parentNode) chip.parentNode.removeChild(chip);
          });
        }, 800);
        return;
      }
      var total = Math.floor(left / 1000);
      el.textContent = pad2(Math.floor(total / 3600)) + ":" + pad2(Math.floor((total % 3600) / 60)) + ":" + pad2(total % 60);
    }

    tick();
    flash.timer = window.setInterval(tick, 1000);
  }

  function applyBadges() {
    if (!flash.ids.length) return;
    var label = pctText(flash.off);
    if (!label) return;

    var cards = document.querySelectorAll(".product[data-product-id], .sn-recent-card[data-product-id]");
    Array.prototype.forEach.call(cards, function (card) {
      var id = String(card.getAttribute("data-product-id") || "");
      if (!id || flash.ids.indexOf(id) === -1) return;
      if (card.querySelector(".sn-off")) return;
      var host = card.querySelector(".photo") || (card.classList.contains("sn-recent-card") ? card : null);
      if (!host) return;
      if (host.querySelector(".sn-off")) return;
      var chip = document.createElement("span");
      chip.className = "sn-off";
      chip.textContent = label;
      host.appendChild(chip);
    });
  }

  function watchCards() {
    if (!("MutationObserver" in window) || !flash.ids.length) return;
    var pending = 0;
    var obs = new MutationObserver(function () {
      if (pending) clearTimeout(pending);
      pending = window.setTimeout(applyBadges, 150);
    });
    try {
      obs.observe(document.body, { childList: true, subtree: true });
    } catch (e) { return; }
    window.setTimeout(function () {
      if (pending) clearTimeout(pending);
      applyBadges();
      obs.disconnect();
    }, 12000);
  }

  function initFlashSale() {
    return callRpc("active_flash_sale", {}).then(function (res) {
      if (res.missing) {
        infoOnce("flash", "active_flash_sale RPC unavailable — flash sale strip/badges disabled");
        return;
      }
      if (res.error) {
        infoOnce("flash-error", "active_flash_sale failed — feature skipped");
        return;
      }

      var row = firstRow(res.data);
      if (!row || typeof row !== "object") return;

      var endsAt = row.ends_at ? Date.parse(row.ends_at) : NaN;
      if (isFinite(endsAt) && endsAt <= Date.now()) return; /* মেয়াদ শেষ — কিছুই দেখাব না */

      flash.ids = (Array.isArray(row.product_ids) ? row.product_ids : []).map(function (id) {
        return String(id);
      });
      flash.off = Number(row.discount_percent) || 0;

      if (PAGE === "index.html" || PAGE === "" || PAGE === "/") {
        renderFlashStrip(row, isFinite(endsAt) ? endsAt : 0);
      }
      applyBadges();
      watchCards();
    });
  }

  /* ============================================================
     ২. শিডিউলড পপআপ
     ============================================================ */

  function popupSeenKey(id) {
    return "shopnoz_popup_" + id;
  }

  function popupAlreadySeen(id, frequency) {
    var key = popupSeenKey(id);
    try {
      if (frequency === "once") return !!localStorage.getItem(key);
      if (frequency === "session") return !!sessionStorage.getItem(key);
    } catch (e) {}
    return false;
  }

  function markPopupSeen(id, frequency) {
    var key = popupSeenKey(id);
    try {
      if (frequency === "once") localStorage.setItem(key, "1");
      else if (frequency === "session") sessionStorage.setItem(key, "1");
    } catch (e) {}
  }

  function openPopup(row) {
    if (document.getElementById("snPopupOverlay")) return;

    var titleId = "snPopupTitle";
    var media = safeUrl(row.image_url);
    var ctaUrl = safeUrl(row.cta_url);
    var ctaText = String(row.cta_text || "").trim();

    var overlay = document.createElement("div");
    overlay.className = "sn-pop-overlay";
    overlay.id = "snPopupOverlay";

    var html = '<div class="sn-pop" role="dialog" aria-modal="true" aria-labelledby="' + titleId + '">' +
      '<button class="sn-pop-x" type="button" aria-label="Close">×</button>';

    if (media) {
      html += '<img class="sn-pop-media" src="' + media + '" alt="' + esc(row.title || "") + '">';
    }
    html += '<div class="sn-pop-body">' +
      '<h3 class="sn-pop-title" id="' + titleId + '">' + esc(row.title || "") + "</h3>" +
      (row.body ? '<p class="sn-pop-text">' + esc(row.body) + "</p>" : "") +
      (ctaUrl && ctaText ? '<a class="btn blue sn-pop-cta" href="' + ctaUrl + '">' + esc(ctaText) + "</a>" : "") +
      "</div></div>";

    overlay.innerHTML = html;
    document.body.appendChild(overlay);

    var box = overlay.querySelector(".sn-pop");
    var closeBtn = overlay.querySelector(".sn-pop-x");
    var previousFocus = document.activeElement;
    var prevOverflow = document.documentElement.style.overflow;

    document.documentElement.classList.add("sn-lock");
    document.body.classList.add("sn-lock");

    function focusables() {
      if (!box) return [];
      return Array.prototype.filter.call(
        box.querySelectorAll('a[href],button:not([disabled]),input,select,textarea,[tabindex]:not([tabindex="-1"])'),
        function (el) { return el.offsetParent !== null || el === document.activeElement; }
      );
    }

    function onKey(ev) {
      if (ev.key === "Escape") {
        ev.preventDefault();
        close();
        return;
      }
      if (ev.key !== "Tab") return;
      var list = focusables();
      if (!list.length) {
        ev.preventDefault();
        return;
      }
      var first = list[0];
      var last = list[list.length - 1];
      if (ev.shiftKey && document.activeElement === first) {
        ev.preventDefault();
        last.focus();
      } else if (!ev.shiftKey && document.activeElement === last) {
        ev.preventDefault();
        first.focus();
      }
    }

    function close() {
      document.removeEventListener("keydown", onKey, true);
      document.documentElement.classList.remove("sn-lock");
      document.body.classList.remove("sn-lock");
      document.documentElement.style.overflow = prevOverflow;
      if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
      try {
        if (previousFocus && typeof previousFocus.focus === "function") previousFocus.focus();
      } catch (e) {}
    }

    closeBtn.addEventListener("click", close);
    overlay.addEventListener("mousedown", function (ev) {
      if (ev.target === overlay) close();
    });
    document.addEventListener("keydown", onKey, true);

    try { closeBtn.focus({ preventScroll: true }); } catch (e) { closeBtn.focus(); }
  }

  function initPopup() {
    if (IS_CHECKOUT) return Promise.resolve();

    return callRpc("active_popup", {}).then(function (res) {
      if (res.missing) {
        infoOnce("popup", "active_popup RPC unavailable — popup disabled");
        return;
      }
      if (res.error) {
        infoOnce("popup-error", "active_popup failed — popup skipped");
        return;
      }

      var row = firstRow(res.data);
      if (!row || !row.id) return;

      var frequency = String(row.frequency || "once");
      if (frequency !== "once" && frequency !== "session" && frequency !== "always") frequency = "once";
      if (popupAlreadySeen(row.id, frequency)) return;

      var shown = false;
      var delay = 0;
      var fired = false;

      function cleanup() {
        if (delay) clearTimeout(delay);
        window.removeEventListener("scroll", onScroll);
        window.removeEventListener("resize", onScroll);
      }

      function trigger() {
        if (shown) return;
        shown = true;
        cleanup();
        markPopupSeen(row.id, frequency);
        openPopup(row);
      }

      function onScroll() {
        if (fired) return;
        var doc = document.documentElement;
        var max = Math.max(doc.scrollHeight - window.innerHeight, 0);
        var y = window.pageYOffset || doc.scrollTop || 0;
        var ratio = max > 0 ? y / max : 0;
        if (ratio >= 0.6) {
          fired = true;
          trigger();
        }
      }

      delay = window.setTimeout(trigger, 8000);
      window.addEventListener("scroll", onScroll, { passive: true });
      window.addEventListener("resize", onScroll, { passive: true });
    });
  }

  /* ============================================================
     ৩. স্টক শেষ — জানান (products)
     ============================================================ */

  function stockIsZero(value) {
    if (value === null || value === undefined || value === "") return false;
    return Number(value) === 0;
  }

  function collectStockOutCards() {
    var out = [];
    var cards = document.querySelectorAll(".product");
    Array.prototype.forEach.call(cards, function (card) {
      if (card.getAttribute("data-sn-stock") === "1") return;
      if (stockIsZero(card.getAttribute("data-stock"))) out.push(card);
    });
    return out;
  }

  function fetchStockRows() {
    return getClient().then(function (client) {
      if (!client || typeof client.from !== "function") return { rows: null, missing: true };
      return client
        .from("products")
        .select("id,stock")
        .then(function (res) {
          if (res && res.error) {
            return { rows: null, missing: isMissing(res.error), error: res.error };
          }
          return { rows: (res && res.data) || [], missing: false, error: null };
        });
    }).catch(function (error) {
      return { rows: null, missing: isMissing(error), error: error };
    });
  }

  /* RPC আছে কি না দেখা: খালি contact দিলে ফাংশনটি insert না করেই
     INVALID_CONTACT ফেরত দেয় — তাই নিরাপদ প্রোব। */
  function probeStockAlert() {
    return callRpc("request_stock_alert", {
      p_product_id: "00000000-0000-0000-0000-000000000000",
      p_contact: ""
    }).then(function (res) {
      if (res.missing) return false;
      if (res.error) return false;
      return true;
    });
  }

  function enhanceStockOut(card) {
    if (!card || card.getAttribute("data-sn-stock") === "1") return;
    var productId = String(card.getAttribute("data-product-id") || "");
    if (!productId) return;

    var cartBtn = card.querySelector(".cart-btn");
    if (!cartBtn || !cartBtn.parentNode) return;

    card.setAttribute("data-sn-stock", "1");

    var wrap = document.createElement("div");
    wrap.className = "sn-stock-wrap";

    var trigger = document.createElement("button");
    trigger.type = "button";
    trigger.className = "sn-stock-btn";
    trigger.textContent = "Out of stock — Notify me";
    trigger.setAttribute("aria-expanded", "false");

    var form = document.createElement("form");
    form.className = "sn-stock-form";
    form.hidden = true;
    form.noValidate = true;
    form.innerHTML =
      '<input class="sn-stock-input" type="text" name="contact" autocomplete="email" ' +
        'inputmode="email" placeholder="Email or mobile number" aria-label="Email or mobile number">' +
      '<button class="sn-stock-send" type="submit">Notify</button>' +
      '<p class="sn-stock-note" role="status" hidden></p>';

    wrap.appendChild(trigger);
    wrap.appendChild(form);

    /* আসল Add to Cart বাটনটি সরিয়ে নতুন ব্লক বসানো হয় */
    cartBtn.hidden = true;
    if (cartBtn.style) cartBtn.style.display = "none";
    if (cartBtn.parentNode) {
      cartBtn.parentNode.insertBefore(wrap, cartBtn.nextSibling);
    } else {
      return;
    }

    function note(text) {
      var el = form.querySelector(".sn-stock-note");
      if (!el) return;
      if (text) {
        el.textContent = text;
        el.hidden = false;
      } else {
        el.textContent = "";
        el.hidden = true;
      }
    }

    function restore() {
      if (wrap.parentNode) wrap.parentNode.removeChild(wrap);
      cartBtn.hidden = false;
      if (cartBtn.style) cartBtn.style.display = "";
      card.removeAttribute("data-sn-stock");
    }

    trigger.addEventListener("click", function () {
      var opening = form.hidden;
      form.hidden = !opening;
      trigger.setAttribute("aria-expanded", opening ? "true" : "false");
      if (opening) {
        var input = form.querySelector(".sn-stock-input");
        if (input) {
          try { input.focus({ preventScroll: true }); } catch (e) { input.focus(); }
        }
      }
    });

    form.addEventListener("submit", function (ev) {
      ev.preventDefault();
      var input = form.querySelector(".sn-stock-input");
      var send = form.querySelector(".sn-stock-send");
      var contact = String((input && input.value) || "").trim();

      if (contact.replace(/\s+/g, "").length < 6) {
        note("Enter a valid email or mobile number");
        return;
      }

      note("");
      if (send) send.disabled = true;

      callRpc("request_stock_alert", { p_product_id: productId, p_contact: contact }).then(function (res) {
        if (send) send.disabled = false;

        if (res.missing) {
          infoOnce("stock", "request_stock_alert RPC unavailable — keeping default Add to Cart button");
          restore();
          return;
        }
        if (res.error) {
          note("Something went wrong — please try again");
          return;
        }

        var data = res.data;
        if (typeof data === "string") {
          try { data = JSON.parse(data); } catch (e) {}
        }
        data = data || {};

        if (data.ok === false) {
          note(data.error === "INVALID_CONTACT" ? "Enter a valid email or mobile number" : "Something went wrong — please try again");
          return;
        }

        wrap.innerHTML = "";
        var done = document.createElement("p");
        done.className = "sn-stock-done";
        done.setAttribute("role", "status");
        done.textContent = "We'll let you know when it's back in stock";
        wrap.appendChild(done);
      }).catch(function () {
        if (send) send.disabled = false;
        note("Something went wrong — please try again");
      });
    });
  }

  function initStockAlerts() {
    if (PAGE !== "products.html") return Promise.resolve();

    var stockMap = null;
    var availability = null;
    var running = false;
    var queued = false;

    function loadStockMap() {
      if (stockMap) return stockMap;
      stockMap = fetchStockRows().then(function (res) {
        var map = Object.create(null);
        if (res.missing) {
          infoOnce("stock-table", "products.stock unavailable — stock-out UI skipped");
          return map;
        }
        if (res.error) {
          infoOnce("stock-table-error", "products stock lookup failed — stock-out UI skipped");
          return map;
        }
        (res.rows || []).forEach(function (row) {
          if (row && row.id && stockIsZero(row.stock)) map[String(row.id)] = true;
        });
        return map;
      });
      return stockMap;
    }

    function checkAvailability() {
      if (!availability) {
        availability = probeStockAlert().then(function (ok) {
          if (!ok) infoOnce("stock", "request_stock_alert RPC unavailable — keeping default Add to Cart button");
          return ok;
        });
      }
      return availability;
    }

    function scan() {
      if (running) {
        queued = true;
        return;
      }
      running = true;

      var targets = collectStockOutCards();

      loadStockMap().then(function (map) {
        var cards = document.querySelectorAll(".product[data-product-id]");
        Array.prototype.forEach.call(cards, function (card) {
          if (card.getAttribute("data-sn-stock") === "1") return;
          var id = String(card.getAttribute("data-product-id") || "");
          if (id && map[id] && targets.indexOf(card) === -1) targets.push(card);
        });

        if (!targets.length) return null;

        return checkAvailability().then(function (ok) {
          if (!ok) return;
          targets.forEach(enhanceStockOut);
        });
      }).catch(function () {
        /* silently absent */
      }).then(function () {
        running = false;
        if (queued) {
          queued = false;
          scan();
        }
      });
    }

    /* live DB কার্ড load+800ms-এ আসে, তাই একটু পরে প্রথম স্ক্যান */
    window.setTimeout(scan, 1200);

    if ("MutationObserver" in window) {
      var t = 0;
      var obs = new MutationObserver(function () {
        if (t) clearTimeout(t);
        t = window.setTimeout(scan, 250);
      });
      try {
        obs.observe(document.body, { childList: true, subtree: true });
      } catch (e) {}
      window.setTimeout(function () {
        if (t) clearTimeout(t);
        obs.disconnect();
      }, 8000);
    }

    return Promise.resolve();
  }

  /* ============================================================
     ৪. সম্প্রতি দেখা
     ============================================================ */

  function normalizeRecent(item) {
    if (!item || typeof item !== "object") return null;
    var name = String(item.name || item.title || "").trim();
    if (!name) return null;
    return {
      id: item.id ? String(item.id) : "",
      name: name,
      price: Number(item.price) || 0,
      img: String(item.img || item.image || ""),
      slug: item.slug ? String(item.slug) : ""
    };
  }

  function readRecent() {
    var raw = null;
    try { raw = localStorage.getItem(RECENT_KEY); } catch (e) { return []; }
    if (!raw) return [];
    var list;
    try { list = JSON.parse(raw); } catch (e) { return []; }
    if (!Array.isArray(list)) return [];
    var seen = Object.create(null);
    var out = [];
    list.forEach(function (item) {
      var norm = normalizeRecent(item);
      if (!norm) return;
      var key = norm.id || norm.name;
      if (seen[key]) return;
      seen[key] = true;
      if (out.length < 6) out.push(norm);
    });
    return out;
  }

  function saveRecent(list) {
    var payload = list.slice(0, 6).map(function (item) {
      /* legacy renderer (filterproducts-2.js) title/img পড়ে — দুটোই রাখা হয় */
      return {
        id: item.id,
        name: item.name,
        title: item.name,
        price: item.price,
        img: item.img,
        slug: item.slug
      };
    });
    try { localStorage.setItem(RECENT_KEY, JSON.stringify(payload)); } catch (e) {}
  }

  function renderRecent() {
    var section = document.getElementById("snRecent");
    var list = document.getElementById("snRecentList");
    if (!section || !list) return;

    var items = readRecent();
    if (!items.length) {
      section.classList.remove("is-on");
      list.innerHTML = "";
      return;
    }

    section.classList.add("is-on");
    list.innerHTML = items.map(function (item) {
      var href = item.slug ? "products.html?p=" + encodeURIComponent(item.slug) : "products.html";
      var img = safeUrl(item.img);
      return '<a class="sn-recent-card" href="' + href + '" data-product-id="' + esc(item.id) + '">' +
        (img ? '<div class="photo"><img src="' + img + '" alt="' + esc(item.name) + '" loading="lazy"></div>' : "") +
        '<div class="sn-recent-body">' +
          '<div class="sn-recent-name">' + esc(item.name) + "</div>" +
          '<div class="sn-recent-price">' + esc(priceText(item.price)) + "</div>" +
        "</div></a>";
    }).join("");

    applyBadges();
  }

  function pushRecent(item) {
    var norm = normalizeRecent(item);
    if (!norm) return;

    var key = norm.id || norm.name;
    var list = readRecent().filter(function (existing) {
      return (existing.id || existing.name) !== key;
    });
    list.unshift(norm);
    saveRecent(list.slice(0, 6));
    renderRecent();
  }

  function pushFromCard(card) {
    if (!card) return;
    var heading = card.querySelector("h3");
    var img = card.querySelector(".photo img");
    var priceEl = card.querySelector(".price b");
    var priceRaw = priceEl ? String(priceEl.textContent || "").replace(/[^0-9.]/g, "") : "";
    var name = heading ? String(heading.textContent || "").trim() : "";
    if (!name) return;

    pushRecent({
      id: card.getAttribute("data-product-id") || "",
      name: name,
      price: Number(priceRaw) || 0,
      img: img ? (img.getAttribute("src") || "") : "",
      slug: ""
    });
  }

  function initRecentlyViewed() {
    window.ShopNozRecent = {
      key: RECENT_KEY,
      push: pushRecent,
      render: renderRecent,
      get: readRecent
    };

    renderRecent();

    /* existing product modal hook নেই — তাই কার্ড ক্লিক নিজেই ধরা হয়।
       legacy saveRecent আগে চলে, তাই এক tick পরে লেখা হয়। */
    document.addEventListener("click", function (ev) {
      var target = ev.target;
      if (!target || !target.closest) return;
      var card = target.closest(".product");
      if (!card) return;
      window.setTimeout(function () { pushFromCard(card); }, 0);
    }, true);
  }

  /* ---------------- boot ---------------- */

  function boot() {
    try { initRecentlyViewed(); } catch (e) {}

    initFlashSale().catch(function () {});
    initPopup().catch(function () {});
    initStockAlerts().catch(function () {});
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
