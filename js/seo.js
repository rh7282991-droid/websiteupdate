/* ============================================================
   ShopNoz — SEO layer (settings-driven)
   ------------------------------------------------------------
   • site_settings(key='seo') থেকে title/description/OG/canonical/
     robots/theme-color/google-site-verification পড়ে প্রয়োগ করে
   • canonical সবসময় clean URL (কোনো .html নেই)
   • JSON-LD: Organization + WebSite(SearchAction) +
     products-এ ItemList, একক প্রোডাক্টে Product + offers
   • সব ট্যাগ idempotent — data-sn-seo দিয়ে চিহ্নিত, duplicate নেই
   • product <img> alt + loading="lazy" ঠিক করে (layout বদলায় না)
   ============================================================ */

(function () {
  "use strict";

  if (window.__shopnozSeoLoaded) return;
  window.__shopnozSeoLoaded = true;

  var w = window;
  var d = document;

  var SITE_NAME = "ShopNoz";
  var WHATSAPP = "https://wa.me/8801719286390";
  var LOGO_PATH = "/assets/img/shopnoz-logo.png";
  var OG_IMAGE_PATH = "/assets/img/shopnoz-premium-banner-1.webp";
  var FALLBACK_ORIGIN = "https://shopnoz.example";

  /* public read-only project values (anon key) */
  var SB_URL = "https://uqldklfumjopjzizdijb.supabase.co";
  var SB_KEY = "sb_publishable_9FLkLHxDXRgC11ajwqUSJA_M_JgkYO8";

  var settings = null;
  var infoLogged = false;

  function originOf() {
    try {
      if (/^https?:$/i.test(location.protocol) && location.origin) return location.origin;
    } catch (e) { /* ignore */ }
    return FALLBACK_ORIGIN;
  }

  var origin = originOf();

  var path = (function () {
    try { return location.pathname || "/"; } catch (e) { return "/"; }
  })();

  var file = (function () {
    var raw = (path.split("/").pop() || "").toLowerCase();
    if (!raw) return "index.html";
    if (raw.indexOf(".") === -1) return raw + ".html"; /* clean URL */
    return raw;
  })();

  var params = (function () {
    try { return new URLSearchParams(location.search); } catch (e) { return null; }
  })();

  var slugParam = (function () {
    if (!params) return "";
    return String(params.get("slug") || "").trim().toLowerCase();
  })();

  /* ---------------------------------------------------------- titles */

  var PAGE_META = {
    "index.html": {
      title: "ShopNoz | Premium Pakistani & Indian Dress Collection",
      description: "ShopNoz — a curated Collection of premium Pakistani three-piece suits, chiffon, party and bridal dresses in Bangladesh. Cash on Delivery and Order on WhatsApp."
    },
    "products.html": {
      title: "All Products & Collections | ShopNoz",
      description: "The full ShopNoz Collection — Pakistani three-piece suits, chiffon, festive and bridal dresses. Check price, size and Delivery, then Order directly."
    },
    "cart.html": {
      title: "Cart | ShopNoz",
      description: "Review the items in your ShopNoz Cart, adjust quantities, then confirm your Order securely."
    },
    "checkout.html": {
      title: "Checkout | ShopNoz",
      description: "Complete your ShopNoz Order with your Delivery address and payment details — Cash on Delivery available."
    },
    "wishlist.html": {
      title: "Wishlist | ShopNoz",
      description: "Save your favourite ShopNoz dresses to your Wishlist and Order them later."
    },
    "profile.html": {
      title: "My Account | ShopNoz",
      description: "Your ShopNoz account — Profile, Order history and Delivery details in one place."
    },
    "track.html": {
      title: "Order Tracking | ShopNoz",
      description: "Use your Order ID to check the latest status and Delivery progress of your ShopNoz Order."
    },
    "page.html": {
      title: "Information | ShopNoz",
      description: "About ShopNoz, FAQs, Contact and Return policy — everything in one place."
    },
    "reset.html": {
      title: "Password Reset | ShopNoz",
      description: "Reset your ShopNoz account password — use the link sent to your email to set a new password."
    }
  };

  var PAGE_SLUG_META = {
    about: { title: "About Us | ShopNoz", description: "Who ShopNoz is, how we work, and how our premium Pakistani and Indian dresses are chosen." },
    faq: { title: "FAQ | ShopNoz", description: "Answers to common questions about ShopNoz orders, Delivery, sizing, payment and returns." },
    contact: { title: "Contact Us | ShopNoz", description: "Get in touch with ShopNoz — WhatsApp, phone and email support details." },
    policy: { title: "Return & Privacy Policy | ShopNoz", description: "ShopNoz return, exchange, Delivery and Privacy policies in one place." }
  };

  /* ------------------------------------------------------------ utils */

  function abs(value, base) {
    var v = String(value || "").trim();
    if (!v) return (base || origin) + "/";
    if (/^data:|^blob:/i.test(v)) return v;
    if (/^https?:\/\//i.test(v)) return v;
    var host = String(base || origin).replace(/\/+$/, "");
    return host + (v.charAt(0) === "/" ? v : "/" + v);
  }

  function siteBase() {
    var base = settings && settings.canonical_base ? String(settings.canonical_base).trim() : "";
    if (base && /^https?:\/\//i.test(base)) return base.replace(/\/+$/, "");
    return origin;
  }

  function cleanUrl(pathname, query) {
    var base = siteBase();
    var p = String(pathname || "/");
    if (p.charAt(0) !== "/") p = "/" + p;
    return base + p + (query ? "?" + query : "");
  }

  function pagePathname() {
    if (file === "index.html") return "/";
    if (file === "page.html") return "/page";
    return "/" + file.replace(/\.html$/, "");
  }

  function slugify(value) {
    return String(value == null ? "" : value).trim().toLowerCase()
      .replace(/['’"]/g, "")
      .replace(/[^a-z0-9\u0980-\u09FF]+/g, "-")
      .replace(/^-+|-+$/g, "");
  }

  function numberFrom(text) {
    var digits = String(text || "").replace(/[^0-9.]/g, "");
    var n = parseFloat(digits);
    return isFinite(n) ? n : null;
  }

  function setAttr(el, name, value) {
    if (!el || value === undefined || value === null || value === "") return;
    if (el.getAttribute(name) !== String(value)) el.setAttribute(name, String(value));
  }

  function upsertMetaName(name, content) {
    if (!content) return null;
    var list = d.head.querySelectorAll('meta[name="' + name + '"]');
    var el = list[0];
    if (!el) {
      el = d.createElement("meta");
      el.setAttribute("name", name);
      el.setAttribute("data-sn-seo", "1");
      d.head.appendChild(el);
    }
    for (var i = 1; i < list.length; i += 1) {
      try { list[i].parentNode.removeChild(list[i]); } catch (e) { /* ignore */ }
    }
    setAttr(el, "content", content);
    return el;
  }

  function upsertMetaProperty(property, content) {
    if (!content) return null;
    var list = d.head.querySelectorAll('meta[property="' + property + '"]');
    var el = list[0];
    if (!el) {
      el = d.createElement("meta");
      el.setAttribute("property", property);
      el.setAttribute("data-sn-seo", "1");
      d.head.appendChild(el);
    }
    for (var i = 1; i < list.length; i += 1) {
      try { list[i].parentNode.removeChild(list[i]); } catch (e) { /* ignore */ }
    }
    setAttr(el, "content", content);
    return el;
  }

  function upsertCanonical(url) {
    var list = d.head.querySelectorAll('link[rel="canonical"]');
    var el = list[0];
    if (!el) {
      el = d.createElement("link");
      el.setAttribute("rel", "canonical");
      el.setAttribute("data-sn-seo", "1");
      d.head.appendChild(el);
    }
    for (var i = 1; i < list.length; i += 1) {
      try { list[i].parentNode.removeChild(list[i]); } catch (e) { /* ignore */ }
    }
    setAttr(el, "href", url);
  }

  function ld(id, data) {
    var existing = d.getElementById(id);
    var json = JSON.stringify(data).replace(/</g, "\\u003c");
    if (existing) {
      existing.textContent = json;
      existing.setAttribute("data-sn-seo", "1");
      return;
    }
    var script = d.createElement("script");
    script.type = "application/ld+json";
    script.id = id;
    script.setAttribute("data-sn-seo", "1");
    script.textContent = json;
    d.head.appendChild(script);
  }

  /* --------------------------------------------------------- products */

  function cardData(card) {
    if (!card) return null;
    var nameEl = card.querySelector("h3");
    var name = nameEl ? String(nameEl.textContent || "").trim() : "";
    if (!name) return null;

    var priceEl = card.querySelector(".price b");
    var oldEl = card.querySelector(".price del");
    var imgEl = card.querySelector(".photo img") || card.querySelector("img");
    var descEl = card.querySelector(".pdesc");
    var catEl = card.querySelector(".pcat");

    var stock = String(card.getAttribute("data-stock") || "").toLowerCase();
    var outOfStock = /^(0|no|false|out)$/.test(stock) ||
      !!card.querySelector(".sold-out,.out-of-stock,.stock-out") ||
      /stock\s*out|sold\s*out|স্টক নেই/i.test(String(card.textContent || "").slice(0, 400));

    return {
      name: name,
      slug: card.getAttribute("data-slug") || slugify(name),
      id: card.getAttribute("data-product-id") || card.getAttribute("data-sku") || "",
      url: cleanUrl("/products", "p=" + encodeURIComponent(card.getAttribute("data-slug") || slugify(name))),
      image: imgEl ? abs(imgEl.getAttribute("src"), siteBase()) : abs(OG_IMAGE_PATH, siteBase()),
      price: priceEl ? numberFrom(priceEl.textContent) : null,
      oldPrice: oldEl ? numberFrom(oldEl.textContent) : null,
      description: descEl ? String(descEl.textContent || "").trim() : "",
      category: catEl ? String(catEl.textContent || "").trim() : "",
      sku: card.getAttribute("data-sku") || "",
      inStock: !outOfStock
    };
  }

  function allCards() {
    var nodes = d.querySelectorAll(".products .product");
    var out = [];
    for (var i = 0; i < nodes.length; i += 1) {
      var item = cardData(nodes[i]);
      if (item) out.push(item);
    }
    return out;
  }

  function findProduct(wanted) {
    var key = String(wanted || "").trim().toLowerCase();
    if (!key) return null;
    var cards = allCards();
    for (var i = 0; i < cards.length; i += 1) {
      var c = cards[i];
      if (c.slug.toLowerCase() === key) return c;
      if (c.id && String(c.id).toLowerCase() === key) return c;
      if (c.sku && String(c.sku).toLowerCase() === key) return c;
      if (c.name.toLowerCase() === key) return c;
    }
    return null;
  }

  /* ----------------------------------------------------------- images */

  function fixProductImages() {
    var scope = [".products .product img", ".page-item img", ".wishlist-item img", ".cart-item img"];
    var nodes = d.querySelectorAll(scope.join(","));

    for (var i = 0; i < nodes.length; i += 1) {
      var img = nodes[i];
      if (!img || img.tagName !== "IMG") continue;

      var card = img.closest(".product") || img.closest(".page-item") || img.parentNode;
      var name = "";
      if (card) {
        var titleEl = card.querySelector("h3");
        name = titleEl ? String(titleEl.textContent || "").trim() : "";
      }
      if (!name) name = String(img.getAttribute("data-name") || "").trim();

      var alt = String(img.getAttribute("alt") || "").trim();
      var generic = !alt || alt.length < 3 || /^(product|image|dress|photo|preview|shopnoz)$/i.test(alt) || alt === name;
      if (name && generic) setAttr(img, "alt", name + " — ShopNoz");
      else if (!alt) setAttr(img, "alt", "ShopNoz product photo");

      if (!img.hasAttribute("loading")) img.setAttribute("loading", "lazy");
      if (!img.hasAttribute("decoding")) img.setAttribute("decoding", "async");
    }
  }

  function watchImageHosts() {
    if (typeof MutationObserver !== "function") return;
    ["cartPageItems", "wishlistPageItems"].forEach(function (id) {
      var host = d.getElementById(id);
      if (!host) return;
      var pending = null;
      var observer = new MutationObserver(function () {
        if (pending) clearTimeout(pending);
        pending = setTimeout(fixProductImages, 120);
      });
      observer.observe(host, { childList: true, subtree: true });
    });
  }

  /* ---------------------------------------------------------- applying */

  var currentProduct = null;

  function resolvePageMeta() {
    var info = PAGE_META[file] || {
      title: "ShopNoz | Premium Fashion",
      description: "ShopNoz — the online Collection of premium Pakistani and Indian dresses."
    };

    if (file === "page.html" && PAGE_SLUG_META[slugParam]) {
      info = PAGE_SLUG_META[slugParam];
    }

    if (file === "profile.html" && params && (params.get("reset") === "1" || params.get("type") === "recovery")) {
      info = PAGE_META["reset.html"];
    }

    if (file === "index.html" && settings && settings.site_title) {
      info = { title: String(settings.site_title), description: info.description };
    }

    if (file === "index.html" && settings && settings.meta_description) {
      info = { title: info.title, description: String(settings.meta_description) };
    }

    var canonical = cleanUrl(pagePathname(), file === "page.html" && slugParam ? "slug=" + encodeURIComponent(slugParam) : "");

    if (file === "products.html" && params) {
      var wanted = String(params.get("p") || params.get("product") || "").trim();
      if (wanted) {
        var match = findProduct(wanted);
        if (match) {
          currentProduct = match;
          info = {
            title: match.name + (match.price ? " — ৳" + match.price : "") + " | ShopNoz",
            description: (match.description || match.name) +
              (match.price ? " Price ৳" + match.price + "." : "") +
              " Order from ShopNoz with Cash on Delivery."
          };
          canonical = match.url;
        }
      }
    }

    return { info: info, canonical: canonical };
  }

  function applyDefaultImage() {
    var og = settings && settings.og_image ? String(settings.og_image).trim() : OG_IMAGE_PATH;
    return abs(og || OG_IMAGE_PATH, siteBase());
  }

  function applyPage(result, overrideTitle) {
    var info = result.info;

    if (!d.documentElement.getAttribute("data-shopnoz-manual-meta")) {
      d.title = overrideTitle || info.title;
    }

    var descNode = d.head.querySelector('meta[name="description"]');
    if (!descNode || descNode.getAttribute("data-shopnoz-manual") !== "1") {
      upsertMetaName("description", info.description);
    }
    var descValue = (descNode && descNode.getAttribute("content")) || info.description;

    var ogImage = currentProduct ? currentProduct.image : applyDefaultImage();
    var titleNow = d.title || info.title;

    upsertMetaProperty("og:site_name", SITE_NAME);
    upsertMetaProperty("og:type", currentProduct ? "product" : "website");
    upsertMetaProperty("og:locale", "bn_BD");
    upsertMetaProperty("og:title", titleNow);
    upsertMetaProperty("og:description", descValue);
    upsertMetaProperty("og:url", result.canonical);
    upsertMetaProperty("og:image", ogImage);
    upsertMetaProperty("og:image:alt", currentProduct ? currentProduct.name : "ShopNoz Premium Collection");

    upsertMetaName("twitter:card", "summary_large_image");
    upsertMetaName("twitter:title", titleNow);
    upsertMetaName("twitter:description", descValue);
    upsertMetaName("twitter:image", ogImage);

    upsertCanonical(result.canonical);
    upsertMetaName("theme-color", (settings && settings.theme_color) || "#1b0d16");
    upsertMetaName("application-name", SITE_NAME);
  }

  /* এই পেজগুলো কখনো index হবে না — সেটিংসে index,follow থাকলেও */
  var NOINDEX_FILES = [
    "cart.html", "checkout.html", "profile.html", "wishlist.html",
    "admin.html", "offline.html"
  ];

  function applyRobots() {
    if (NOINDEX_FILES.indexOf(file) !== -1) {
      upsertMetaName("robots", "noindex,nofollow");
      return;
    }
    var value = settings && settings.robots ? String(settings.robots).trim() : "";
    var isError = /^(404|500)$/.test(String(d.body && d.body.getAttribute("data-status")));
    if (value) upsertMetaName("robots", value);
    else if (isError) upsertMetaName("robots", "noindex,follow");
  }

  function applySearchConsole() {
    var code = settings && settings.search_console ? String(settings.search_console).trim() : "";
    if (!code) return;
    /* পুরো meta ট্যাগ পেস্ট করা থাকলেও শুধু content নেওয়া হয় */
    var match = code.match(/content\s*=\s*["']([^"']+)["']/i);
    upsertMetaName("google-site-verification", match ? match[1] : code);
  }

  function buildJsonLd() {
    var base = siteBase();

    ld("sn-ld-org", {
      "@context": "https://schema.org",
      "@type": "Organization",
      "@id": base + "/#organization",
      name: SITE_NAME,
      url: base + "/",
      logo: abs(LOGO_PATH, base),
      image: applyDefaultImage(),
      description: "ShopNoz — the online Collection of premium Pakistani and Indian dresses in Bangladesh.",
      contactPoint: [{
        "@type": "ContactPoint",
        telephone: "+8801719286390",
        contactType: "customer support",
        areaServed: "BD",
        availableLanguage: ["bn", "en"]
      }],
      sameAs: [WHATSAPP]
    });

    ld("sn-ld-website", {
      "@context": "https://schema.org",
      "@type": "WebSite",
      "@id": base + "/#website",
      name: SITE_NAME,
      url: base + "/",
      inLanguage: "bn",
      publisher: { "@id": base + "/#organization" },
      potentialAction: {
        "@type": "SearchAction",
        target: {
          "@type": "EntryPoint",
          urlTemplate: base + "/search.html?q={search_term_string}"
        },
        "query-input": "required name=search_term_string"
      }
    });
  }

  function buildItemList() {
    if (file !== "products.html" && file !== "index.html") return;
    var cards = allCards();
    if (!cards.length) return;

    var items = cards.slice(0, 40).map(function (item, index) {
      var li = {
        "@type": "ListItem",
        position: index + 1,
        url: item.url,
        name: item.name
      };
      if (item.image) li.image = item.image;
      return li;
    });

    ld("sn-ld-itemlist", {
      "@context": "https://schema.org",
      "@type": "ItemList",
      name: "ShopNoz Collection",
      numberOfItems: items.length,
      itemListElement: items
    });
  }

  function buildProduct() {
    if (!currentProduct) return;
    var p = currentProduct;

    var offers = {
      "@type": "Offer",
      priceCurrency: "BDT",
      availability: p.inStock ? "https://schema.org/InStock" : "https://schema.org/OutOfStock",
      url: p.url,
      itemCondition: "https://schema.org/NewCondition",
      seller: { "@type": "Organization", name: SITE_NAME }
    };
    if (p.price) offers.price = p.price;

    var product = {
      "@context": "https://schema.org",
      "@type": "Product",
      name: p.name,
      description: p.description || p.name,
      image: [p.image],
      category: p.category || "Fashion",
      brand: { "@type": "Brand", name: SITE_NAME },
      sku: p.sku || p.id || p.slug,
      url: p.url,
      offers: offers
    };

    ld("sn-ld-product", product);
  }

  function run() {
    var result = resolvePageMeta();
    applyPage(result);
    applyRobots();
    applySearchConsole();
    buildJsonLd();
    buildItemList();
    buildProduct();
    fixProductImages();
  }

  /* --------------------------------------------------------- settings */

  function fetchSettings() {
    if (!SB_URL || !SB_KEY) return;
    var endpoint = SB_URL.replace(/\/+$/, "") + "/rest/v1/site_settings?select=value&key=eq.seo&limit=1";
    var controller = typeof AbortController === "function" ? new AbortController() : null;
    var timer = controller ? setTimeout(function () { try { controller.abort(); } catch (e) { /* ignore */ } }, 4500) : null;

    fetch(endpoint, {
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
          if (!infoLogged) {
            infoLogged = true;
            try {
              if (w.console && w.console.info) {
                w.console.info("[ShopNoz SEO] site_settings.seo not found — using default meta.");
              }
            } catch (e) { /* ignore */ }
          }
          return null;
        }
        var rows;
        try { rows = JSON.parse(body); } catch (e) { return null; }
        var value = rows && rows[0] && rows[0].value;
        return value && typeof value === "object" ? value : null;
      });
    }).catch(function () {
      return null;
    }).then(function (value) {
      if (timer) clearTimeout(timer);
      if (!value) return;
      settings = value;
      try { run(); } catch (e) { /* never break the page */ }
    });
  }

  /* ---------------------------------------------------------- public */

  w.ShopNozSeo = {
    origin: origin,
    abs: function (p) { return abs(p, siteBase()); },
    setPage: function (opts) {
      opts = opts || {};
      d.documentElement.setAttribute("data-shopnoz-manual-meta", "1");
      if (opts.title) {
        d.title = opts.title;
        upsertMetaProperty("og:title", opts.title);
        upsertMetaName("twitter:title", opts.title);
      }
      if (opts.description) {
        var descNode = upsertMetaName("description", opts.description);
        if (descNode) descNode.setAttribute("data-shopnoz-manual", "1");
        upsertMetaProperty("og:description", opts.description);
        upsertMetaName("twitter:description", opts.description);
      }
      if (opts.url) {
        var url = /^https?:\/\//i.test(opts.url) ? opts.url : cleanUrl(opts.url);
        upsertCanonical(url);
        upsertMetaProperty("og:url", url);
      }
    }
  };

  /* ------------------------------------------------------- bootstrap */

  try {
    run();
  } catch (e) { /* never throw */ }

  if (d.readyState === "loading") {
    d.addEventListener("DOMContentLoaded", function () {
      try { run(); watchImageHosts(); } catch (e) { /* ignore */ }
    }, { once: true });
  } else {
    try { watchImageHosts(); } catch (e) { /* ignore */ }
  }

  try {
    w.addEventListener("load", function () {
      try {
        /* CMS/লাইভ কার্ড মাউন্ট হলে ItemList আবার তৈরি হয় (idempotent) */
        if (file === "products.html" || file === "index.html") buildItemList();
        fixProductImages();
      } catch (e) { /* ignore */ }
    }, { once: true });
  } catch (e) { /* ignore */ }

  fetchSettings();
})();
