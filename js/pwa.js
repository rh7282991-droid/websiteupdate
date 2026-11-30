/* ============================================================
   ShopNoz — PWA bootstrap
   ------------------------------------------------------------
   • <link rel="manifest"> না থাকলে যোগ করে
   • শুধু https অথবা localhost-এ /sw.js register করে
   • একবারই log করে, কোনো registration unregister করে না
   ============================================================ */
(function () {
  "use strict";

  if (window.__shopnozPwaLoaded) return;
  window.__shopnozPwaLoaded = true;

  var LOG_PREFIX = "[ShopNoz PWA]";
  var logged = false;

  function logOnce(message) {
    if (logged) return;
    logged = true;
    try { console.info(LOG_PREFIX + " " + message); } catch (e) { /* ignore */ }
  }

  /* ---------- 1. manifest link ---------- */
  function ensureManifest() {
    if (document.head.querySelector('link[rel="manifest"]')) return;
    var link = document.createElement("link");
    link.rel = "manifest";
    link.href = "manifest.webmanifest";
    document.head.appendChild(link);
  }

  /* ---------- 2. service worker ---------- */
  function isSecureContextAllowed() {
    var host = String(location.hostname || "");
    var isLocal = host === "localhost" || host === "127.0.0.1" || host === "::1" || /\.localhost$/.test(host);
    return location.protocol === "https:" || isLocal;
  }

  var hadController = !!(navigator.serviceWorker && navigator.serviceWorker.controller);

  function register() {
    if (!("serviceWorker" in navigator)) return;
    if (!isSecureContextAllowed()) return;
    navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" })
      .then(function (reg) {
        logOnce("service worker registered (scope: " + (reg.scope || "/") + ")");
        /* নতুন ভার্সন এলেই সাথে সাথে আনতে বলি */
        try { reg.update(); } catch (e) { /* ignore */ }
      })
      .catch(function (err) {
        logOnce("service worker registration skipped: " + (err && err.message ? err.message : "unknown error"));
      });
  }

  /* পুরনো (সম্ভবত ভাঙা) ক্যাশ আটকে থাকলে একবার অটো-রিলোড —
     নতুন SW নিয়ন্ত্রণ নিলেই ফ্রেশ ফাইল আসবে। লুপ হবে না। */
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.addEventListener("controllerchange", function () {
      if (!hadController) return;                       /* প্রথম ইনস্টল */
      try {
        if (sessionStorage.getItem("sn-sw-reloaded")) return;
        sessionStorage.setItem("sn-sw-reloaded", "1");
      } catch (e) { return; }
      location.reload();
    });
  }

  ensureManifest();

  if (document.readyState === "complete") {
    register();
  } else {
    window.addEventListener("load", register, { once: true });
  }
})();
