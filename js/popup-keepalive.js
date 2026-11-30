/* ============================================================
   ShopNoz — POPUP KEEP-ALIVE
   ------------------------------------------------------------
   সমস্যা: স্ক্রিনশট নেওয়ার জন্য উইন্ডো/ট্যাব বদলালে, স্ক্রিন
   রেকর্ডার বা স্ক্রিনশট এক্সটেনশন পেজ রিলোড করলে খোলা পপআপ
   (Search by Image / ☰ মেনু / Quick Details) হারিয়ে যেত।

   সমাধান:
     • পেজ হাইড/আনলোড হওয়ার ঠিক আগে কোন পপআপ খোলা ছিল তা মনে রাখে
       (sessionStorage — শুধু এই ট্যাবের জন্য)
     • ফিরে এসে পেজ রিলোড হলেও ১০ মিনিটের মধ্যে সেই পপআপটা
       নিজে থেকেই আবার খুলে দেয়
     • কোনো পপআপ ফোকাস হারালে/উইন্ডো blur হলে বন্ধ করা হয় না
   ============================================================ */
(function () {
  "use strict";

  var KEY = "shopnoz_popup_keep_v1";
  var MAX_AGE = 10 * 60 * 1000; /* ১০ মিনিট */

  function byId(id) { return document.getElementById(id); }

  function demoModal() {
    return byId("productDemoModal") || document.querySelector(".demo-modal");
  }

  /* এখন কোন পপআপ খোলা আছে? */
  function activeState() {
    var img = byId("imageSearchModal");
    if (img && img.classList.contains("active")) return { type: "image" };

    var menu = byId("premiumMenu");
    if (menu && menu.classList.contains("active")) return { type: "menu" };

    var demo = demoModal();
    if (demo && demo.classList.contains("active")) {
      var card = window.__snDetailCard || null;
      var pid = card && card.getAttribute ? card.getAttribute("data-product-id") || "" : "";
      return { type: "details", pid: pid };
    }
    return null;
  }

  function save() {
    try {
      var st = activeState();
      if (st) sessionStorage.setItem(KEY, JSON.stringify({ at: Date.now(), state: st }));
      else sessionStorage.removeItem(KEY);
    } catch (e) { /* private mode — চুপচাপ বাদ */ }
  }

  function clear() {
    try { sessionStorage.removeItem(KEY); } catch (e) {}
  }

  function restore() {
    var raw = "";
    try { raw = sessionStorage.getItem(KEY) || ""; } catch (e) { return; }
    if (!raw) return;

    var data = null;
    try { data = JSON.parse(raw); } catch (e) { clear(); return; }
    if (!data || !data.state) { clear(); return; }
    if (Date.now() - Number(data.at || 0) > MAX_AGE) { clear(); return; }

    var st = data.state;

    setTimeout(function () {
      try {
        if (st.type === "image" && typeof window.openImageSearch === "function") {
          window.openImageSearch();
        } else if (st.type === "menu" && typeof window.openPremiumMenu === "function") {
          window.openPremiumMenu();
        } else if (st.type === "details") {
          var card = st.pid
            ? document.querySelector('.product[data-product-id="' + String(st.pid).replace(/"/g, "") + '"]')
            : null;
          var img = card ? card.querySelector("img") : null;
          if (img) img.click();
          else if (typeof window.openProductDemo === "function" && card) window.openProductDemo(card);
        }
      } catch (e) { /* restore ব্যর্থ হলেও পেজ ঠিক থাকে */ }
    }, 900);
  }

  /* পেজ ছাড়ার/লুকানোর মুহূর্তে অবস্থা জমা রাখি */
  window.addEventListener("pagehide", save);
  window.addEventListener("beforeunload", save);
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "hidden") save();
  });

  /* ফিরে এলে (রিলোড / bfcache) আবার খুলে দিই */
  window.addEventListener("pageshow", function (ev) {
    if (ev && ev.persisted) setTimeout(restore, 300);
  });

  if (document.readyState === "complete") setTimeout(restore, 900);
  else window.addEventListener("load", function () { setTimeout(restore, 900); });
})();
