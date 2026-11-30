/* ============================================================
   ShopNoz — settings-driven analytics loader
   ------------------------------------------------------------
   Priority:
     1) window.SHOPNOZ_ANALYTICS (কোনো বৈধ ID থাকলে)
     2) site_settings(key='seo') → ga4_id / gtm_id / pixel_id
     3) কিছুই নেই → no-op (শূন্য নেটওয়ার্ক কল)

   Consent (window.ShopNozConsent):
     • GA4 + GTM → 'analytics'
     • Meta Pixel → 'marketing'

   window.ShopNozTrack(event, params, meta?)
     → gtag + dataLayer(GTM) + fbq
     → meta = {email, phone} থাকলে queue_meta_event RPC (একই event_id,
       তাই Meta pixel আর CAPI ডুপ্লিকেট গুণে না)

   কখনো throw করে না। প্রতিটা provider একবারই inject হয়।
   ============================================================ */

(function () {
  "use strict";

  var w = window;
  var d = document;

  /* একই ডকুমেন্টে দুইবার লোড হলেও provider একবারই inject হয় */
  if (w.__shopnozAnalyticsLoaded) return;
  w.__shopnozAnalyticsLoaded = true;

  /* public project values — anon key, শুধু read-only public data */
  var SB_URL = "https://uqldklfumjopjzizdijb.supabase.co";
  var SB_KEY = "sb_publishable_9FLkLHxDXRgC11ajwqUSJA_M_JgkYO8";

  var ids = { ga4: "", gtm: "", pixel: "" };
  var resolved = false;
  var resolving = false;
  var debug = false;
  var pending = [];
  var logOnce = {};

  var loaded = { ga4: false, gtm: false, pixel: false };
  var warned = {};

  /* ------------------------------------------------------------ utils */

  function consoleOk() {
    return w.console && typeof w.console.info === "function";
  }

  function infoOnce(key, message) {
    if (logOnce[key]) return;
    logOnce[key] = true;
    try { if (consoleOk()) w.console.info("[ShopNoz analytics] " + message); } catch (e) { /* ignore */ }
  }

  function warnOnce(key, message) {
    if (warned[key]) return;
    warned[key] = true;
    try {
      if (w.console && typeof w.console.warn === "function") w.console.warn("[ShopNoz analytics] " + message);
    } catch (e) { /* ignore */ }
  }

  function log() {
    if (!debug) return;
    try {
      if (consoleOk()) w.console.info.apply(w.console, ["[ShopNoz analytics]"].concat(Array.prototype.slice.call(arguments)));
    } catch (e) { /* ignore */ }
  }

  function cleanId(value, pattern) {
    var raw = typeof value === "string" ? value.trim() : "";
    if (!raw) return "";
    if (/XXXX|YOUR_|PASTE|CHANGEME|example/i.test(raw)) return "";
    return pattern.test(raw) ? raw : "";
  }

  function toText(value, max) {
    if (value === undefined || value === null) return undefined;
    var s = String(value).replace(/\s+/g, " ").trim();
    return s ? s.slice(0, max || 200) : undefined;
  }

  function toNumber(value) {
    if (value === undefined || value === null || value === "") return undefined;
    if (typeof value === "number") return isFinite(value) ? value : undefined;
    var n = Number(String(value).replace(/[^0-9.\-]/g, ""));
    return isFinite(n) ? n : undefined;
  }

  function pick(obj, keys) {
    if (!obj || typeof obj !== "object") return undefined;
    for (var i = 0; i < keys.length; i += 1) {
      var v = obj[keys[i]];
      if (v !== undefined && v !== null && v !== "") return v;
    }
    return undefined;
  }

  function consent(kind) {
    try {
      if (w.ShopNozConsent && typeof w.ShopNozConsent.enabled === "function") {
        return w.ShopNozConsent.enabled(kind) === true;
      }
    } catch (e) { /* ignore */ }
    /* consent স্ক্রিপ্ট না থাকলে localStorage সরাসরি পড়া হয় */
    try {
      var raw = w.localStorage.getItem("shopnoz_consent");
      if (!raw) return false;
      if (raw === "granted") return true;
      if (raw === "essential") return false;
      var parsed = JSON.parse(raw);
      return parsed && parsed[kind] === true;
    } catch (e) { return false; }
  }

  function dataLayer() {
    w.dataLayer = w.dataLayer || [];
    return w.dataLayer;
  }

  function appendScript(src, kind, label) {
    try {
      var s = d.createElement("script");
      s.async = true;
      s.src = src;
      s.onerror = function () { warnOnce(kind, label); };
      (d.head || d.documentElement).appendChild(s);
      return s;
    } catch (e) {
      warnOnce(kind, label);
      return null;
    }
  }

  function hasIds() {
    return !!(ids.ga4 || ids.gtm || ids.pixel);
  }

  /* ------------------------------------------------------- settings */

  function fromWindow() {
    var cfg = w.SHOPNOZ_ANALYTICS;
    if (!cfg || typeof cfg !== "object") return null;
    if (cfg.debug === true) debug = true;

    var out = {
      ga4: cleanId(cfg.ga4, /^G-[A-Z0-9]{4,}$/i),
      gtm: cleanId(cfg.gtm, /^GTM-[A-Z0-9]{4,}$/i),
      pixel: cleanId(cfg.metaPixel || cfg.pixel || cfg.pixelId, /^\d{6,}$/)
    };
    /* সব খালি হলে "set করা নেই" ধরা হয়, যাতে DB সেটিংস ব্যবহার হয় */
    return (out.ga4 || out.gtm || out.pixel) ? out : null;
  }

  function isMissingStatus(status, body) {
    if (status === 404 || status === 406 || status === 400) return true;
    return /PGRST20[0-9]|site_settings/i.test(String(body || ""));
  }

  function readSettings() {
    if (!SB_URL || !SB_KEY) return Promise.resolve(null);

    var endpoint = SB_URL.replace(/\/+$/, "") +
      "/rest/v1/site_settings?select=value&key=eq.seo&limit=1";
    var controller = typeof AbortController === "function" ? new AbortController() : null;
    var timer = controller ? setTimeout(function () { try { controller.abort(); } catch (e) { /* ignore */ } }, 4500) : null;

    return fetch(endpoint, {
      headers: {
        apikey: SB_KEY,
        Authorization: "Bearer " + SB_KEY,
        Accept: "application/json"
      },
      signal: controller ? controller.signal : undefined,
      cache: "no-store"
    }).then(function (res) {
      return res.text().then(function (body) {
        if (!res.ok) {
          if (isMissingStatus(res.status, body)) {
            infoOnce("missing-settings", "site_settings.seo not found — tracking disabled (check supabase/feat-marketing.sql).");
          } else {
            infoOnce("settings-http", "Settings failed to load (HTTP " + res.status + ") — tracking disabled.");
          }
          return null;
        }
        var rows;
        try { rows = JSON.parse(body); } catch (e) { return null; }
        var value = rows && rows[0] && rows[0].value;
        return value && typeof value === "object" ? value : null;
      });
    }).catch(function () {
      infoOnce("settings-net", "Could not reach settings — tracking disabled.");
      return null;
    }).then(function (value) {
      if (timer) clearTimeout(timer);
      return value;
    });
  }

  function applySettings(value) {
    if (!value) return;
    ids.ga4 = cleanId(value.ga4_id, /^G-[A-Z0-9]{4,}$/i);
    ids.gtm = cleanId(value.gtm_id, /^GTM-[A-Z0-9]{4,}$/i);
    ids.pixel = cleanId(value.pixel_id, /^\d{6,}$/);
  }

  function resolve() {
    if (resolved || resolving) return;
    resolving = true;

    var local = fromWindow();
    if (local) {
      ids = local;
      finish();
      return;
    }

    readSettings().then(function (value) {
      applySettings(value);
      finish();
    }).catch(function () {
      finish();
    });
  }

  function finish() {
    resolved = true;
    resolving = false;
    if (debug && hasIds()) log("ids", ids);
    if (!hasIds()) {
      infoOnce("no-ids", "No tracking ID configured — Analytics/GTM/Pixel not loaded.");
      pending = [];
      return;
    }
    boot();
    replay();
  }

  /* ------------------------------------------------------- providers */

  function loadGA4() {
    if (!ids.ga4 || loaded.ga4) return;
    loaded.ga4 = true;
    dataLayer();
    w.gtag = w.gtag || function () { w.dataLayer.push(arguments); };
    w.gtag("js", new Date());
    w.gtag("config", ids.ga4, { anonymize_ip: true, send_page_view: true });
    appendScript("https://www.googletagmanager.com/gtag/js?id=" + encodeURIComponent(ids.ga4),
      "ga4", "GA4 gtag.js failed to load (" + ids.ga4 + ") — an ad blocker may be active.");
    log("GA4 injected", ids.ga4);
  }

  function loadGTM() {
    if (!ids.gtm || loaded.gtm) return;
    loaded.gtm = true;
    dataLayer().push({ "gtm.start": new Date().getTime(), event: "gtm.js" });
    appendScript("https://www.googletagmanager.com/gtm.js?id=" + encodeURIComponent(ids.gtm),
      "gtm", "GTM failed to load (" + ids.gtm + ") — an ad blocker may be active.");

    try {
      var ns = d.createElement("noscript");
      var frame = d.createElement("iframe");
      frame.src = "https://www.googletagmanager.com/ns.html?id=" + encodeURIComponent(ids.gtm);
      frame.height = "0";
      frame.width = "0";
      frame.style.display = "none";
      frame.style.visibility = "hidden";
      frame.title = "GTM";
      ns.appendChild(frame);
      (d.body || d.documentElement).appendChild(ns);
    } catch (e) { /* ignore */ }

    log("GTM injected", ids.gtm);
  }

  function loadPixel() {
    if (!ids.pixel || loaded.pixel) return;
    loaded.pixel = true;

    if (!w.fbq) {
      var fbq = function () {
        if (fbq.callMethod) fbq.callMethod.apply(fbq, arguments);
        else fbq.queue.push(arguments);
      };
      fbq.push = fbq;
      fbq.loaded = true;
      fbq.version = "2.0";
      fbq.queue = [];
      w.fbq = fbq;
      w._fbq = fbq;
    }

    w.fbq("init", ids.pixel);
    w.fbq("track", "PageView");
    appendScript("https://connect.facebook.net/en_US/fbevents.js",
      "meta", "Meta Pixel failed to load (" + ids.pixel + ") — an ad blocker may be active.");
    log("Meta Pixel injected", ids.pixel);
  }

  function boot() {
    try { if (ids.ga4 && consent("analytics")) loadGA4(); } catch (e) { warnOnce("ga4", "GA4 init failed"); }
    try { if (ids.gtm && consent("analytics")) loadGTM(); } catch (e) { warnOnce("gtm", "GTM init failed"); }
    try { if (ids.pixel && consent("marketing")) loadPixel(); } catch (e) { warnOnce("meta", "Pixel init failed"); }
  }

  /* ------------------------------------------------------------ events */

  var FB_NAMES = {
    view_item: "ViewContent",
    view_item_list: "ViewContent",
    add_to_cart: "AddToCart",
    begin_checkout: "InitiateCheckout",
    purchase: "Purchase",
    search: "Search"
  };

  function normalizeItems(items) {
    if (!Array.isArray(items)) return undefined;
    var out = items.slice(0, 30).map(function (raw) {
      var it = raw && typeof raw === "object" ? raw : {};
      var item = {
        item_id: toText(pick(it, ["item_id", "id", "product_id", "sku"]), 120),
        item_name: toText(pick(it, ["item_name", "name", "title", "product_name"]), 160),
        price: toNumber(pick(it, ["price", "unit_price", "value"])),
        quantity: toNumber(pick(it, ["quantity", "qty"])) || 1
      };
      var variant = toText(pick(it, ["item_variant", "size", "variant"]), 60);
      if (variant && variant !== "Select Size") item.item_variant = variant;
      Object.keys(item).forEach(function (k) { if (item[k] === undefined) delete item[k]; });
      return item;
    }).filter(function (it) { return it.item_id || it.item_name; });
    return out.length ? out : undefined;
  }

  function sanitize(params) {
    var src = params && typeof params === "object" ? params : {};
    var out = {};

    ["currency", "transaction_id", "search_term", "coupon", "payment_type", "item_list_name", "item_list_id"]
      .forEach(function (k) {
        var v = toText(src[k], 120);
        if (v !== undefined) out[k] = v;
      });
    ["value", "shipping", "tax", "discount", "num_items"].forEach(function (k) {
      var v = toNumber(src[k]);
      if (v !== undefined) out[k] = v;
    });

    var items = normalizeItems(src.items);
    if (items) out.items = items;

    if (out.num_items === undefined && out.items) out.num_items = out.items.length;
    if (!out.currency) out.currency = "BDT";
    return out;
  }

  function fbParams(name, params) {
    var fb = { currency: params.currency || "BDT" };
    if (params.value !== undefined) fb.value = params.value;
    if (params.transaction_id) fb.order_id = params.transaction_id;
    var q = params.search_term;
    if (q) fb.search_string = q;
    if (params.items) {
      fb.content_type = "product";
      fb.content_ids = params.items.map(function (it) { return it.item_id || it.item_name; });
      fb.contents = params.items.map(function (it) {
        return { id: it.item_id || it.item_name, quantity: it.quantity || 1, item_price: it.price };
      });
      fb.num_items = params.num_items || params.items.length;
    }
    if (name === "Purchase" && fb.value === undefined) fb.value = 0;
    return fb;
  }

  function cookie(name) {
    try {
      var match = d.cookie.match(new RegExp("(?:^|; )" + name + "=([^;]*)"));
      return match ? decodeURIComponent(match[1]) : "";
    } catch (e) { return ""; }
  }

  function makeEventId(name) {
    var rand = Math.random().toString(36).slice(2, 10);
    return "sn-" + name.replace(/[^a-z0-9_]/gi, "") + "-" + Date.now().toString(36) + "-" + rand;
  }

  function queueCapi(metaName, eventId, payload, meta) {
    if (!ids.pixel || !SB_URL || !SB_KEY) return;
    var email = toText(pick(meta, ["email", "em"]), 200);
    var phone = toText(pick(meta, ["phone", "ph", "mobile"]), 40);
    if (!email && !phone) return;

    var body = {
      p_event_name: metaName,
      p_event_id: eventId,
      p_payload: {
        email: email || "",
        phone: phone || "",
        url: (function () { try { return location.href; } catch (e) { return ""; } })(),
        ua: (function () { try { return navigator.userAgent; } catch (e) { return ""; } })(),
        fbp: cookie("_fbp"),
        fbc: cookie("_fbc"),
        custom_data: payload
      }
    };

    try {
      fetch(SB_URL.replace(/\/+$/, "") + "/rest/v1/rpc/queue_meta_event", {
        method: "POST",
        headers: {
          apikey: SB_KEY,
          Authorization: "Bearer " + SB_KEY,
          "Content-Type": "application/json",
          Accept: "application/json"
        },
        body: JSON.stringify(body),
        keepalive: true
      }).then(function (res) {
        if (!res.ok) {
          if (res.status === 404 || res.status === 400) {
            infoOnce("no-rpc", "queue_meta_event RPC not found — CAPI queue disabled (supabase/feat-marketing.sql).");
          } else {
            warnOnce("capi", "CAPI queue failed (HTTP " + res.status + ").");
          }
        }
      }).catch(function () { warnOnce("capi", "CAPI queue network failure."); });
    } catch (e) {
      warnOnce("capi", "Could not start the CAPI queue.");
    }
  }

  function fire(name, params, meta) {
    var metaName = FB_NAMES[name] || name;
    var eventId = meta && (meta.email || meta.phone) ? makeEventId(name) : "";

    if (consent("analytics")) {
      if (ids.ga4 && typeof w.gtag === "function") {
        try { w.gtag("event", name, params); } catch (e) { warnOnce("ga4", "gtag event failed"); }
      } else if (ids.gtm && w.dataLayer) {
        try { w.dataLayer.push(Object.assign({ event: name }, params)); } catch (e) { warnOnce("gtm", "dataLayer push failed"); }
      } else if (ids.ga4 && !loaded.ga4) {
        /* provider এখনো লোড হয়নি — pending এ রাখা হয়নি, চুপচাপ বাদ */
      }
    }

    if (consent("marketing") && ids.pixel && typeof w.fbq === "function") {
      try {
        if (eventId) w.fbq("track", metaName, fbParams(metaName, params), { eventID: eventId });
        else w.fbq("track", metaName, fbParams(metaName, params));
      } catch (e) { warnOnce("meta", "fbq track failed"); }
      if (eventId) queueCapi(metaName, eventId, params, meta);
    }
  }

  function replay() {
    if (!resolved || !hasIds() || !pending.length) return;
    /* consent না থাকলে কিউ সংরক্ষিত থাকে — consent-এ আবার replay হয় */
    if (!consent("analytics") && !consent("marketing")) return;
    var queue = pending.slice(0, 40);
    pending = [];
    queue.forEach(function (ev) {
      try { fire(ev.name, ev.params, ev.meta); } catch (e) { /* ignore */ }
    });
  }

  function track(event, params, meta) {
    try {
      var name = toText(event, 60);
      if (!name) return;
      var cleanMeta = meta && typeof meta === "object" ? meta : null;

      if (!resolved) {
        pending.push({ name: name, params: params, meta: cleanMeta, ts: Date.now() });
        if (pending.length > 40) pending.shift();
        resolve();
        return;
      }

      if (!hasIds()) return; /* শূন্য provider — কিছুই করা হয় না */
      if (!consent("analytics") && !consent("marketing")) {
        log("event dropped (no consent)", name);
        return;
      }

      boot();
      fire(name, sanitize(params), cleanMeta);
      log("track", name);
    } catch (e) {
      warnOnce("track", "ShopNozTrack failed");
    }
  }

  /* --------------------------------------------------------- public */

  w.ShopNozTrack = track;
  w.ShopNozTrack.ids = function () { return { ga4: ids.ga4, gtm: ids.gtm, pixel: ids.pixel, resolved: resolved }; };

  /* ------------------------------------------------------- bootstrap */

  try {
    resolve();

    d.addEventListener("shopnoz:consent", function () {
      try {
        boot();
        replay();
      } catch (e) { warnOnce("consent", "consent handler failed"); }
    });

    d.addEventListener("DOMContentLoaded", function () {
      try { boot(); replay(); } catch (e) { /* ignore */ }
    }, { once: true });
  } catch (e) {
    warnOnce("boot", "analytics bootstrap failed");
  }
})();
