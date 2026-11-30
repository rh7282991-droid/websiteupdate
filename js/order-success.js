/* ============================================================
   ShopNoz — Order confirmed popup
   ------------------------------------------------------------
   অর্ডার কনফার্ম হওয়ার পর পুরো স্ক্রিন জুড়ে প্রিমিয়াম সাকসেস
   কার্ড। Promise রিটার্ন করে — বন্ধ হলে resolve হয়, তাই পেমেন্ট
   স্টেপ (COD / bKash) তারপরেই খোলে, দুটো মডাল একসাথে আসে না।

   ব্যবহার:
     await SNOrderSuccess.show({ orderCode, total, method, advance, due })
   ============================================================ */

(function () {
  "use strict";

  var TICK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.8 12.6 9.6 17.4 19.2 6.8"/></svg>';
  var el = null;
  var resolver = null;

  function money(n) {
    return "৳" + (Number(n) || 0).toLocaleString("en-US");
  }

  function methodLabel(m) {
    var k = String(m || "").toLowerCase();
    if (k === "cod") return "Cash on Delivery";
    if (k === "bkash") return "bKash";
    if (k === "nagad") return "Nagad";
    if (k === "rocket") return "Rocket";
    return "Online payment";
  }

  function esc(v) {
    return String(v == null ? "" : v).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function build() {
    var box = document.createElement("div");
    box.className = "sn-ord";
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-modal", "true");
    box.setAttribute("aria-labelledby", "snOrdTitle");
    box.innerHTML =
      '<div class="sn-ord-backdrop" data-sn-ord-close></div>' +
      '<div class="sn-ord-card" role="document">' +
        '<div class="sn-ord-seal">' +
          '<span class="sn-ord-ring"></span><span class="sn-ord-ring"></span>' +
          '<span class="sn-ord-disc">' + TICK + "</span>" +
        "</div>" +
        '<p class="sn-ord-kicker" data-sn-kicker>Order Confirmed</p>' +
        '<h2 class="sn-ord-title" id="snOrdTitle">Order Confirmed</h2>' +
        '<p class="sn-ord-sub" data-sn-sub>Thank you! We will call you shortly to confirm your order.</p>' +
        '<div class="sn-ord-facts">' +
          '<div class="sn-ord-row"><span>Order number</span>' +
            '<button class="sn-ord-code" type="button" data-sn-copy title="Copy"><span data-sn-code></span></button>' +
          "</div>" +
          '<div class="sn-ord-row"><span>Payment</span><b data-sn-method></b></div>' +
          '<div class="sn-ord-row" data-sn-advance-row hidden><span data-sn-advance-label>Advance</span><b data-sn-advance></b></div>' +
          '<div class="sn-ord-row" data-sn-due-row hidden><span>Due on delivery</span><b data-sn-due></b></div>' +
          '<div class="sn-ord-row"><span>Total</span><b class="sn-ord-total" data-sn-total></b></div>' +
        "</div>" +
        '<div class="sn-ord-actions">' +
          '<button class="sn-ord-btn primary" type="button" data-sn-track>📦 Track Order</button>' +
          '<button class="sn-ord-btn" type="button" data-sn-ord-close>Continue Shopping</button>' +
        "</div>" +
        '<p class="sn-ord-note">Keep your order number — you will need it for tracking and support.</p>' +
      "</div>";
    document.body.appendChild(box);
    return box;
  }

  function close() {
    if (!el) return;
    el.classList.remove("is-open");
    document.body.classList.remove("sn-ord-open");
    var node = el;
    el = null;
    setTimeout(function () {
      if (node && node.parentNode) node.parentNode.removeChild(node);
    }, 300);
    if (resolver) { var r = resolver; resolver = null; r(true); }
  }

  function show(opts) {
    var o = opts || {};
    if (!document.body) return Promise.resolve(false);

    if (el) close();
    el = build();

    var code = String(o.orderCode || "").trim();
    el.querySelector("[data-sn-code]").textContent = code || "—";
    el.querySelector("[data-sn-method]").textContent = methodLabel(o.method);
    el.querySelector("[data-sn-total]").textContent = money(o.total);

    /* ---- পেমেন্ট অবস্থা ---- */
    var payState = String(o.payState || "none");
    var subEl = el.querySelector("[data-sn-sub]");
    var kickerEl = el.querySelector("[data-sn-kicker]");

    if (payState === "submitted") {
      if (kickerEl) kickerEl.textContent = "Payment Submitted";
      if (subEl) subEl.textContent = "Your payment details have been submitted. We will verify them and confirm your order shortly.";
    } else if (payState === "skipped") {
      if (kickerEl) kickerEl.textContent = "Order Received";
      if (subEl) subEl.textContent = "Your order has been saved. The advance delivery charge can be paid on delivery.";
    } else if (payState === "failed") {
      if (kickerEl) kickerEl.textContent = "Order Received";
      if (subEl) subEl.textContent = "The payment section did not load — send your Transaction ID on WhatsApp to confirm the order.";
    } else if (payState === "none") {
      if (subEl) subEl.textContent = "There is nothing to pay in advance on this order — pay when you receive the items.";
    }

    var advance = Number(o.advance) || 0;
    if (advance > 0) {
      el.querySelector("[data-sn-advance]").textContent = money(advance);
      el.querySelector("[data-sn-advance-row]").hidden = false;

      var label = el.querySelector("[data-sn-advance-label]");
      if (label) {
        label.textContent = payState === "submitted" ? "Advance (submitted)"
          : payState === "skipped" ? "Advance (pending)"
          : "Advance";
      }
    }

    var due = Number(o.dueOnDelivery) || 0;
    if (due > 0) {
      el.querySelector("[data-sn-due]").textContent = money(due);
      el.querySelector("[data-sn-due-row]").hidden = false;
    }

    var track = el.querySelector("[data-sn-track]");
    if (track) {
      track.addEventListener("click", function () {
        if (!code) { close(); return; }
        window.location.href = "track.html?order=" + encodeURIComponent(code);
      });
    }

    el.querySelectorAll("[data-sn-ord-close]").forEach(function (b) {
      b.addEventListener("click", close);
    });

    var copyBtn = el.querySelector("[data-sn-copy]");
    if (copyBtn && code) {
      copyBtn.addEventListener("click", function () {
        var done = function () {
          if (window.SNFeedback) window.SNFeedback.success("Order number copied");
        };
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(code).then(done, done);
        } else {
          try {
            var t = document.createElement("textarea");
            t.value = code;
            t.style.position = "fixed";
            t.style.opacity = "0";
            document.body.appendChild(t);
            t.select();
            document.execCommand("copy");
            document.body.removeChild(t);
          } catch (e) { /* ignore */ }
          done();
        }
      });
    }

    document.body.classList.add("sn-ord-open");

    requestAnimationFrame(function () { el.classList.add("is-open"); });

    return new Promise(function (resolve) {
      resolver = resolve;
    });
  }

  function onKey(e) {
    if (e.key === "Escape") close();
  }

  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && el) onKey(e);
  });

  window.SNOrderSuccess = { show: show, close: close };
})();
