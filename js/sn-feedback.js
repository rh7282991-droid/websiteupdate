/* ============================================================
   ShopNoz — Premium feedback popup
   ------------------------------------------------------------
   window.SNFeedback.success("অর্ডার সফল হয়েছে")
   window.SNFeedback.error("স্টক শেষ")
   window.SNFeedback.info("সাইজ বাছুন")

   • পুরনো toast ফাংশনগুলো (ShopNozToast, sn-toast, px-toast)
     এখন এখান দিয়েই যায়
   • window.alert() ও এখানে রুট করা — তাই ব্রাউজারের নরমাল
     পপ-আপ আর আসবে না (confirm() অপরিবর্তিত)
   ============================================================ */

(function () {
  "use strict";

  var DURATION = { ok: 3400, err: 4200, info: 3000 };
  var MAX = 3;

  var ICONS = {
    ok: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.8 9.4 17 19 7"/></svg>',
    err: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7 7 17"/></svg>',
    info: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 11v6"/><circle cx="12" cy="7.6" r="1.1"/></svg>'
  };

  var TITLES = { ok: "Success", err: "Failed", info: "Notice" };

  function wrap() {
    var w = document.getElementById("snFbWrap");
    if (w) return w;
    w = document.createElement("div");
    w.id = "snFbWrap";
    w.className = "sn-fb-wrap";
    w.setAttribute("role", "region");
    w.setAttribute("aria-live", "polite");
    w.setAttribute("aria-label", "Notifications");
    document.body.appendChild(w);
    return w;
  }

  function kind(type) {
    var t = String(type || "").toLowerCase();
    if (t === "ok" || t === "success" || t === "done") return "ok";
    if (t === "err" || t === "error" || t === "fail" || t === "failed") return "err";
    return "info";
  }

  /* ------------------------------------------------------------
     বার্তা থেকে ধরন অনুমান
     ------------------------------------------------------------
     পুরনো কোড শুধু টেক্সট দেয় (যেমন "কার্টে যোগ হয়েছে")। সেটা
     দেখে success / failed / info বেছে নিই, যাতে কনজিউমার কোড
     না বদলেও সঠিক রঙের পপ-আপ আসে।
     ------------------------------------------------------------ */
  function guess(message) {
    var s = String(message || "").toLowerCase();
    if (/fail|failed|error|error:|সমস্যা|ব্যর্থ|হয়নি|হয়নি।|পাওয়া যাচ্ছে না|not found|invalid|denied|required|বাছুন|নেই|শেষ|out of stock|cannot|can not|unable/.test(s)) return "err";
    if (/success|successful|সফল|যোগ হয়েছে|কার্টে|সংরক্ষিত|saved|done|confirmed|কনফার্ম|পাঠানো হয়েছে|added|updated|removed|কপি/.test(s)) return "ok";
    return "info";
  }

  function show(message, type, opts) {
    if (!document.body) return null;

    var options = opts || {};
    var text = String(message == null ? "" : message).replace(/<[^>]*>/g, "").trim();
    if (!text) return null;

    var k = type ? kind(type) : guess(text);
    var host = wrap();

    /* একসাথে বেশি হলে পুরনোটা সরিয়ে দিই */
    while (host.children.length >= MAX) remove(host.firstElementChild, true);

    var card = document.createElement("div");
    card.className = "sn-fb is-" + k;
    card.setAttribute("role", k === "err" ? "alert" : "status");

    var title = options.title || TITLES[k];
    var life = options.duration || DURATION[k];

    card.innerHTML =
      '<span class="sn-fb-ico">' + (ICONS[k] || ICONS.info) + "</span>" +
      '<div class="sn-fb-body">' +
        '<div class="sn-fb-title">' + title + "</div>" +
        '<div class="sn-fb-msg"></div>' +
      "</div>" +
      '<button class="sn-fb-x" type="button" aria-label="Close">×</button>' +
      '<span class="sn-fb-bar" style="animation-duration:' + life + "ms\"></span>";

    /* টেক্সট textContent দিয়ে — কোনো HTML ইনজেকশন নয় */
    card.querySelector(".sn-fb-msg").textContent = text;

    card.querySelector(".sn-fb-x").addEventListener("click", function () {
      remove(card, false);
    });

    host.appendChild(card);
    void card.offsetWidth;              /* reflow → transition */
    card.classList.add("is-in");

    card._snTimer = setTimeout(function () { remove(card, false); }, life);
    return card;
  }

  function remove(card, instant) {
    if (!card || !card.parentNode) return;
    if (card._snTimer) { clearTimeout(card._snTimer); card._snTimer = null; }
    if (instant) { card.parentNode.removeChild(card); return; }
    card.classList.add("is-out");
    card.classList.remove("is-in");
    setTimeout(function () {
      if (card.parentNode) card.parentNode.removeChild(card);
    }, 260);
  }

  function hideAll() {
    var host = document.getElementById("snFbWrap");
    if (!host) return;
    Array.prototype.slice.call(host.children).forEach(function (c) { remove(c, true); });
  }

  var API = {
    show: show,
    success: function (m, o) { return show(m, "ok", o); },
    error: function (m, o) { return show(m, "err", o); },
    info: function (m, o) { return show(m, "info", o); },
    hide: hideAll,
    guess: guess
  };

  window.SNFeedback = API;

  /* পুরনো নাম — সব জায়গায় একই দেখাবে */
  window.SNToast = function (m) { return show(m, null, null); };

  /* ------------------------------------------------------------
     ব্রাউজারের alert() → প্রিমিয়াম পপ-আপ
     ------------------------------------------------------------
     confirm() ইচ্ছে করেই ছোঁয়া হয়নি — সেখানে ইউজারের সিদ্ধান্ত
     দরকার হয়।
     ------------------------------------------------------------ */
  var nativeAlert = window.alert;
  window.alert = function (message) {
    var text = String(message == null ? "" : message);
    if (!text.trim()) return;
    show(text, null, { title: guess(text) === "err" ? "Sorry" : "Notice", duration: 4200 });
    /* একেবারে খালি পেজে (যেমন সেটআপ ভাঙা) পুরনো আচরণ ধরে রাখি */
    if (!document.body) { try { nativeAlert.call(window, message); } catch (e) {} }
  };
})();
