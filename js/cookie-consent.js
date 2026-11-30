/* ============================================================
   ShopNoz — cookie consent (granular · bottom banner)
   ------------------------------------------------------------
   localStorage['shopnoz_consent'] = {
     necessary: true, analytics: bool, marketing: bool, ts: ms
   }
   Legacy values 'granted' / 'essential' migrate automatically.

   Public API:
     window.ShopNozConsent.enabled('analytics'|'marketing'|'necessary')
     window.ShopNozConsent.set({analytics:true, marketing:false})
     window.ShopNozConsent.show()  ·  .reset()

   fires a 'shopnoz:consent' event once decided:
     detail = {necessary, analytics, marketing, value}
   Banner is fixed to the bottom — no layout shift, respects safe-area insets.
   ============================================================ */

(function () {
  "use strict";

  var KEY = "shopnoz_consent";
  var w = window;
  var d = document;

  /* one banner only, even if loaded twice in the same document */
  if (w.__shopnozConsentLoaded) return;
  w.__shopnozConsentLoaded = true;

  var banner = null;
  var prefsOpen = false;

  var EMPTY = { necessary: true, analytics: false, marketing: false, ts: 0 };

  function normalize(raw) {
    if (!raw) return null;
    if (typeof raw === "string") {
      /* legacy format */
      if (raw === "granted") return { necessary: true, analytics: true, marketing: true, ts: 0 };
      if (raw === "essential") return { necessary: true, analytics: false, marketing: false, ts: 0 };
      try { raw = JSON.parse(raw); } catch (e) { return null; }
    }
    if (!raw || typeof raw !== "object") return null;
    return {
      necessary: true,
      analytics: raw.analytics === true,
      marketing: raw.marketing === true,
      ts: Number(raw.ts) || 0
    };
  }

  function read() {
    try { return normalize(w.localStorage.getItem(KEY)); } catch (e) { return null; }
  }

  function persist(next) {
    var value = {
      necessary: true,
      analytics: next.analytics === true,
      marketing: next.marketing === true,
      ts: Date.now()
    };
    try { w.localStorage.setItem(KEY, JSON.stringify(value)); } catch (e) { /* private mode */ }
    return value;
  }

  function emit(value) {
    try {
      d.dispatchEvent(new CustomEvent("shopnoz:consent", {
        detail: {
          necessary: true,
          analytics: value.analytics,
          marketing: value.marketing,
          value: value.analytics && value.marketing ? "granted" : "custom"
        }
      }));
    } catch (e) { /* ignore */ }
  }

  function enabled(kind) {
    var state = read();
    if (kind === "necessary") return true;
    if (!state) return false;
    if (kind === "marketing") return state.marketing === true;
    if (kind === "analytics") return state.analytics === true;
    /* no argument means analytics (keeps old callers working) */
    return state.analytics === true;
  }

  function set(partial) {
    var current = read() || EMPTY;
    var next = persist({
      analytics: partial && typeof partial.analytics === "boolean" ? partial.analytics : current.analytics,
      marketing: partial && typeof partial.marketing === "boolean" ? partial.marketing : current.marketing
    });
    hide();
    emit(next);
    return next;
  }

  /* ---------------------------------------------------------- styles */

  function injectStyle() {
    if (d.getElementById("sn-cookie-style")) return;
    var style = d.createElement("style");
    style.id = "sn-cookie-style";
    style.textContent = [
      ".sn-cookie{",
      "  position:fixed;left:0;right:0;bottom:0;z-index:2147483000;",
      "  display:flex;justify-content:center;",
      "  padding:.65rem .8rem calc(.65rem + env(safe-area-inset-bottom,0rem));",
      "  pointer-events:none;",
      "}",
      ".sn-cookie__box{",
      "  pointer-events:auto;width:100%;max-width:56rem;",
      "  display:grid;gap:.7rem;align-items:center;",
      "  padding:.9rem 1rem;border-radius:1.1rem;",
      "  border:.0625rem solid rgba(216,178,92,.34);",
      "  background:linear-gradient(180deg,rgba(24,24,27,.98),rgba(10,10,12,.98));",
      "  box-shadow:0 1.1rem 2.6rem rgba(0,0,0,.55);",
      "  color:#f2f2f6;font-family:Inter,\"Noto Sans Bengali\",\"Hind Siliguri\",Arial,sans-serif;",
      "  animation:sn-cookie-in .28s ease-out both;",
      "  max-height:min(88vh,42rem);overflow:auto;",
      "}",
      "@media(min-width:48rem){",
      "  .sn-cookie__box{grid-template-columns:minmax(0,1fr) auto;gap:1rem;padding:1rem 1.15rem}",
      "}",
      "@keyframes sn-cookie-in{from{opacity:0;transform:translateY(.7rem)}to{opacity:1;transform:translateY(0)}}",
      ".sn-cookie__text{display:grid;gap:.22rem;min-width:0}",
      ".sn-cookie__title{margin:0;font-size:.86rem;font-weight:900;letter-spacing:.01em;color:#f4d987}",
      ".sn-cookie__desc{margin:0;font-size:.76rem;line-height:1.6;color:#b9b9c4}",
      ".sn-cookie__actions{display:flex;gap:.5rem;flex-wrap:wrap}",
      ".sn-cookie__btn{",
      "  flex:1 1 8rem;min-height:2.6rem;padding:.55rem .9rem;border-radius:.8rem;",
      "  border:.0625rem solid transparent;font-family:inherit;font-size:.78rem;font-weight:900;",
      "  cursor:pointer;transition:transform .15s ease,box-shadow .15s ease;",
      "}",
      ".sn-cookie__btn:active{transform:translateY(.0625rem)}",
      ".sn-cookie__btn--accept{",
      "  background:linear-gradient(180deg,#f2d78f,#d8b25c);color:#191104;",
      "  border-color:rgba(255,236,190,.5);box-shadow:0 .5rem 1.2rem rgba(216,178,92,.22);",
      "}",
      ".sn-cookie__btn--essential{",
      "  background:rgba(255,255,255,.04);color:#e6e6ee;border-color:rgba(255,255,255,.16);",
      "}",
      ".sn-cookie__btn--ghost{",
      "  background:transparent;color:#f4d987;border-color:rgba(216,178,92,.42);flex:0 0 auto;",
      "}",
      ".sn-cookie__btn:focus-visible{outline:.125rem solid rgba(216,178,92,.75);outline-offset:.125rem}",
      ".sn-cookie__foot{grid-column:1 / -1;display:flex;justify-content:space-between;gap:.6rem;flex-wrap:wrap;align-items:center}",
      ".sn-cookie__link{font-size:.7rem;color:#9fa0ad;text-decoration:underline;text-underline-offset:.14rem}",
      ".sn-cookie__link:hover{color:#f4d987}",
      ".sn-cookie__prefs{grid-column:1 / -1;display:grid;gap:.55rem;padding-top:.15rem}",
      ".sn-cookie__prefs[hidden]{display:none}",
      ".sn-cookie__opt{display:flex;gap:.6rem;align-items:flex-start;padding:.55rem .65rem;border-radius:.7rem;border:.0625rem solid rgba(255,255,255,.12);background:rgba(255,255,255,.03)}",
      ".sn-cookie__opt input{margin-top:.15rem;accent-color:#d8b25c;width:1.05rem;height:1.05rem;flex:0 0 auto}",
      ".sn-cookie__opt b{display:block;font-size:.78rem;color:#f0e6cd;font-weight:900}",
      ".sn-cookie__opt span.sn-cookie__hint{display:block;font-size:.7rem;color:#a9aab6;line-height:1.5}",
      "body.light-mode .sn-cookie__box{background:#fffdf7;color:#17171a;border-color:rgba(169,126,31,.35)}",
      "body.light-mode .sn-cookie__desc{color:#55555f}",
      "body.light-mode .sn-cookie__btn--essential{background:#f4f1e9;color:#222;border-color:rgba(0,0,0,.12)}",
      "body.light-mode .sn-cookie__btn--ghost{color:#7a5512;border-color:rgba(169,126,31,.45)}",
      "body.light-mode .sn-cookie__opt{background:#faf6ec;border-color:rgba(0,0,0,.1)}",
      "body.light-mode .sn-cookie__opt b{color:#3a2410}",
      "body.light-mode .sn-cookie__opt span.sn-cookie__hint{color:#5b5b66}",
      "body.light-mode .sn-cookie__link{color:#6b6b76}"
    ].join("\n");
    (d.head || d.documentElement).appendChild(style);
  }

  /* ----------------------------------------------------------- banner */

  function hide() {
    if (banner && banner.parentNode) {
      try { banner.parentNode.removeChild(banner); } catch (e) { /* ignore */ }
    }
    banner = null;
    prefsOpen = false;
  }

  function el(tag, cls, text) {
    var node = d.createElement(tag);
    if (cls) node.className = cls;
    if (text) node.textContent = text;
    return node;
  }

  function optionRow(id, label, hint, checked) {
    var labelEl = el("label", "sn-cookie__opt");
    var input = d.createElement("input");
    input.type = "checkbox";
    input.id = id;
    input.checked = checked === true;
    var body = el("span");
    body.appendChild(el("b", null, label));
    body.appendChild(el("span", "sn-cookie__hint", hint));
    labelEl.appendChild(input);
    labelEl.appendChild(body);
    return { row: labelEl, input: input };
  }

  function render() {
    if (banner) return;
    injectStyle();

    var current = read() || EMPTY;

    banner = el("div", "sn-cookie");
    banner.setAttribute("role", "region");
    banner.setAttribute("aria-label", "Cookie consent");

    var box = el("div", "sn-cookie__box");
    var text = el("div", "sn-cookie__text");

    text.appendChild(el("p", "sn-cookie__title", "We use cookies"));
    text.appendChild(el("p", "sn-cookie__desc",
      "Essential cookies keep the store running. Analytics and marketing cookies are optional — they only start once you allow them."));

    var actions = el("div", "sn-cookie__actions");

    var accept = el("button", "sn-cookie__btn sn-cookie__btn--accept", "Accept all");
    accept.type = "button";

    var prefs = el("button", "sn-cookie__btn sn-cookie__btn--ghost", "Preferences");
    prefs.type = "button";
    prefs.setAttribute("aria-expanded", "false");
    prefs.setAttribute("aria-controls", "snCookiePrefs");

    var essential = el("button", "sn-cookie__btn sn-cookie__btn--essential", "Essential only");
    essential.type = "button";

    var prefsPanel = el("div", "sn-cookie__prefs");
    prefsPanel.id = "snCookiePrefs";
    prefsPanel.hidden = true;

    var analytics = optionRow("snConsentAnalytics", "Analytics",
      "GA4 / GTM — measures visits, page views and events.", current.analytics);
    var marketing = optionRow("snConsentMarketing", "Marketing",
      "Meta Pixel / CAPI — ad measurement and remarketing.", current.marketing);

    var save = el("button", "sn-cookie__btn sn-cookie__btn--accept", "Save preferences");
    save.type = "button";

    prefsPanel.appendChild(analytics.row);
    prefsPanel.appendChild(marketing.row);
    prefsPanel.appendChild(save);

    accept.addEventListener("click", function () { set({ analytics: true, marketing: true }); });
    essential.addEventListener("click", function () { set({ analytics: false, marketing: false }); });
    save.addEventListener("click", function () {
      set({ analytics: analytics.input.checked, marketing: marketing.input.checked });
    });
    prefs.addEventListener("click", function () {
      prefsOpen = !prefsOpen;
      prefsPanel.hidden = !prefsOpen;
      prefs.setAttribute("aria-expanded", prefsOpen ? "true" : "false");
    });

    actions.appendChild(accept);
    actions.appendChild(prefs);
    actions.appendChild(essential);

    var foot = el("div", "sn-cookie__foot");
    var privacy = el("a", "sn-cookie__link", "Privacy policy");
    privacy.href = "page.html?slug=policy";
    foot.appendChild(privacy);
    foot.appendChild(el("span", "sn-cookie__link", "You can change your choice anytime"));

    box.appendChild(text);
    box.appendChild(actions);
    box.appendChild(prefsPanel);
    box.appendChild(foot);
    banner.appendChild(box);
    (d.body || d.documentElement).appendChild(banner);
  }

  /* ------------------------------------------------------- public API */

  w.ShopNozConsent = {
    key: KEY,
    enabled: enabled,
    set: set,
    value: function () { return read(); },
    essentialOnly: function () {
      var s = read();
      return !!s && !s.analytics && !s.marketing;
    },
    show: render,
    reset: function () {
      try { w.localStorage.removeItem(KEY); } catch (e) { /* ignore */ }
      hide();
      render();
    }
  };

  function start() {
    if (read()) return; /* already decided — skip the banner */
    render();
  }

  if (d.readyState === "loading") {
    d.addEventListener("DOMContentLoaded", start, { once: true });
  } else {
    start();
  }
})();
