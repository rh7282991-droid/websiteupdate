/* ============================================================
   ShopNoz — dedicated search results page  (search.html)
   ------------------------------------------------------------
   • ?q= থেকে কোয়েরি পড়ে প্রোডাক্ট গ্রিড ফিল্টার করে
   • কিছু না মিললে "কিছু পাওয়া যায়নি" ব্লক দেখায় (আগে থেকেই
     লুকানো থাকে, তাই কখনো ফাঁকা গ্রিড দেখাবে না)
   • প্রোডাক্টগুলো supabase-products-public.js দিয়ে আসে;
     সেটা দেরি করলে DOM-এ কার্ড আসা পর্যন্ত অপেক্ষা করে
   ============================================================ */

(function () {
  "use strict";

  var MAX_WAIT_MS = 12000;
  var POLL_MS = 250;

  /* কিছু সাধারণ সমার্থক শব্দ — গ্রাহক যেভাবে খোঁজে সেভাবেই যাতে মেলে */
  var SYNONYMS = {
    "party": ["party", "festive", "glam"],
    "bridal": ["bridal", "lehenga", "wedding", "gharara"],
    "wedding": ["bridal", "lehenga", "wedding", "gharara"],
    "daily": ["daily", "casual", "co-ord", "coord"],
    "casual": ["daily", "casual", "co-ord", "coord"],
    "formal": ["formal", "luxury", "office"],
    "saree": ["saree", "sari"],
    "sari": ["saree", "sari"],
    "frock": ["frock", "gown"],
    "gown": ["frock", "gown"]
  };

  var q = "";
  var filtered = false;

  function $(id) { return document.getElementById(id); }

  function normalize(text) {
    return String(text == null ? "" : text)
      .toLowerCase()
      .replace(/[’'`]/g, "")
      .replace(/[^\p{L}\p{N}\s-]+/gu, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  /** "SN-016" / "sn016" — হাইফেন-স্পেস বাদ দিয়ে মিলিয়ে দেখার জন্য */
  function compact(text) {
    return String(text == null ? "" : text).replace(/[\s\-_/.]+/g, "");
  }

  /** প্রতিটা শব্দের জন্য সম্ভাব্য রূপগুলোর গ্রুপ (OR within group, AND across groups) */
  function tokenGroups(query) {
    var base = normalize(query).split(" ").filter(Boolean);
    return base.map(function (token) {
      var group = [token];
      if (token.length > 3 && token.slice(-1) === "s") group.push(token.slice(0, -1));
      (SYNONYMS[token] || []).forEach(function (syn) {
        if (group.indexOf(syn) === -1) group.push(syn);
      });
      return group;
    });
  }

  function cardText(card) {
    if (!card) return "";
    if (!card.__snText) {
      var name = card.querySelector("h3");
      var cat = card.querySelector(".pcat");
      var desc = card.querySelector(".pdesc");
      card.__snText = normalize([
        name ? name.textContent : "",
        cat ? cat.textContent : "",
        desc ? desc.textContent : "",
        card.getAttribute("data-cat") || "",
        card.getAttribute("data-sku") || ""
      ].join(" "));
    }
    return card.__snText;
  }

  /** প্রতিটা শব্দ-গ্রুপের অন্তত একটা রূপ মিললেই কার্ড থাকবে */
  function matches(text, groups) {
    if (!groups.length) return true;
    var flat = compact(text);
    return groups.every(function (group) {
      return group.some(function (variant) {
        return text.indexOf(variant) !== -1 || (variant.length > 3 && flat.indexOf(compact(variant)) !== -1);
      });
    });
  }

  function applyFilter() {
    var grid = $("searchResults");
    if (!grid) return false;
    var cards = Array.prototype.slice.call(grid.querySelectorAll(".product"));
    if (!cards.length) return false;

    var groups = tokenGroups(q);
    var shown = 0;

    cards.forEach(function (card) {
      var cat = normalize(card.getAttribute("data-cat") || "");
      var ok = !groups.length || matches(cardText(card), groups) || matches(cat, groups);
      card.classList.toggle("hide-product", !ok);
      if (ok) shown += 1;
    });

    var status = $("searchStatus");
    var empty = $("searchEmpty");
    var loading = $("searchLoading");

    if (loading) loading.hidden = true;

    if (status) {
      if (q) {
        status.innerHTML = "“<b></b>” — <span class=\"sn-search-count\">" +
          (shown ? shown + " products found" : "No products found") + "</span>";
        var b = status.querySelector("b");
        if (b) b.textContent = q;
        status.hidden = false;
      } else {
        status.innerHTML = "Showing all products <span class=\"sn-search-count\">(" +
          shown + " items)</span>";
        status.hidden = false;
      }
    }

    if (empty) {
      if (!shown && q) {
        var text = $("searchEmptyText");
        var title = $("searchEmptyTitle");
        if (title) title.textContent = "“" + q + "” — No results found";
        if (text) {
          text.textContent = "Try another keyword (e.g. chiffon, bridal, party), or pick a collection below.";
        }
        empty.hidden = false;
      } else {
        empty.hidden = true;
      }
    }

    document.title = q ? ("“" + q + "” — Search | ShopNoz") : "Search | ShopNoz";
    filtered = true;
    return true;
  }

  /** প্রোডাক্ট কার্ড না আসা পর্যন্ত অপেক্ষা, তারপর ফিল্টার */
  function waitForCards() {
    /* কার্ড আগেই DOM-এ থাকলে (ক্যাশ / দ্রুত রেন্ডার) সাথে সাথে ফিল্টার */
    if (applyFilter()) return true;
    var started = Date.now();
    var timer = setInterval(function () {
      if (applyFilter()) {
        clearInterval(timer);
        return;
      }
      if (Date.now() - started > MAX_WAIT_MS) {
        clearInterval(timer);
        var loading = $("searchLoading");
        if (loading) loading.hidden = true;
        var status = $("searchStatus");
        if (status) {
          status.textContent = "Could not load products — please check your internet and try again.";
          status.hidden = false;
        }
        var empty = $("searchEmpty");
        if (empty) empty.hidden = false;
      }
    }, POLL_MS);

    /* DB থেকে প্রোডাক্ট লোড হওয়া শেষ হলে সাথে সাথে ফিল্টার */
    if (typeof window.shopnozLoadPublicProducts === "function" && !window.__snSearchLoadHooked) {
      window.__snSearchLoadHooked = true;
      Promise.resolve(window.shopnozLoadPublicProducts()).then(function () {
        setTimeout(applyFilter, 30);
      }).catch(function () { /* polling handle করবে */ });
    }
  }

  function readQuery() {
    var params = new URLSearchParams(window.location.search);
    return (params.get("q") || "").trim();
  }

  function onSubmit(event) {
    var input = $("searchQ");
    var value = input ? input.value.trim() : "";
    if (!value) {
      if (event) event.preventDefault();
      input && input.focus();
      return;
    }
    /* স্বাভাবিক form submit-ই search.html?q=... এ নিয়ে যায় (new page) */
  }

  function init() {
    q = readQuery();
    var input = $("searchQ");
    if (input) {
      input.value = q;
      input.addEventListener("keydown", function (event) {
        if (event.key === "Enter") {
          var value = input.value.trim();
          if (!value) {
            event.preventDefault();
            return;
          }
        }
      });
    }
    var form = $("searchForm");
    if (form) form.addEventListener("submit", onSubmit);

    if (q) document.title = "“" + q + "” — Search | ShopNoz";
    waitForCards();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true });
  } else {
    init();
  }

  window.SHOPNOZ_SEARCH = {
    reapply: applyFilter,
    query: function () { return q; }
  };
})();
